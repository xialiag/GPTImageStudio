/**
 * 零依赖 headless 测试脚手架。
 *
 * 背景: 项目此前没有任何自动化测试, 每次改动都靠临时写 CDP 脚本手工验证,
 * 每个脚本都要重复实现「起静态服务 + 起 chromium + 连 WebSocket + 发 CDP 命令」。
 * 这里把这套样板固化下来, 让每个用例只写"要验证什么"。
 *
 * 用法:
 *   const { runSuite } = require('./harness');
 *   runSuite('我的用例', async (page) => {
 *     await page.goto('/index.html');
 *     console.log(await page.eval('1+1'));
 *   });
 *
 * 依赖: 系统 node(>=22, 内置 WebSocket/fetch/child_process) + 已下载的 playwright chromium。
 * 不引入 npm 包, 保持与 Android 构建环境解耦。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(PROJECT_ROOT, 'app/src/main/assets');
const DEFAULT_CHROME = '/root/.cache/ms-playwright/chromium-1234/chrome-linux/chrome';
const ASSET_FILES = ['app.js', 'app.css', 'index.html', 'batch-mode.js', 'canvas-editor.js', 'fenjue.json'];

// ---------- 断言 ----------
const assert = {
  equal(actual, expected, msg) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${msg || '断言失败'}: 期望 ${e}, 实际 ${a}`);
  },
  ok(v, msg) {
    if (!v) throw new Error(`${msg || '断言失败'}: 期望真值, 实际 ${JSON.stringify(v)}`);
  },
  match(str, re, msg) {
    if (!re.test(String(str))) throw new Error(`${msg || '断言失败'}: ${JSON.stringify(str)} 不匹配 ${re}`);
  },
};

// ---------- 工具 ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = require('net').createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitPort(port, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const s = require('net').connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => resolve(false));
      s.setTimeout(500, () => { s.destroy(); resolve(false); });
    });
    if (ok) return true;
    await sleep(100);
  }
  return false;
}

/** 准备一个可服务的临时目录: 复制 assets 并注入 mock.js */
/** 清理历史遗留的临时目录(cleanup 偶发失败 + chrome 迟到写入会留下空目录) */
function sweepStaleDirs(maxAgeMs = 5 * 60 * 1000) {
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!name.startsWith('gptimg-')) continue;
      const full = path.join(os.tmpdir(), name);
      try {
        if (Date.now() - fs.statSync(full).mtimeMs > maxAgeMs) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}

function prepareSite(mockCode, intoDir) {
  // 没有显式 mock 时也要注入一个最小桥: 否则 http:// 下 window.NativeBridge 不存在,
  // app.js 里大量 hasNativeBridge() 分支会走浏览器兜底路径, 与真机行为不一致
  const effectiveMock = mockCode || require('./mock-bridge').buildMock();
  const dir = intoDir || fs.mkdtempSync(path.join(os.tmpdir(), 'gptimg-test-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ASSET_FILES) {
    const src = path.join(ASSETS_DIR, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
  }
  fs.writeFileSync(path.join(dir, 'mock.js'), effectiveMock);
  // 把 mock.js 插到 batch-mode.js 之前(确保 window.NativeBridge 在 app.js 初始化前就位)
  const idxPath = path.join(dir, 'index.html');
  let html = fs.readFileSync(idxPath, 'utf8');
  if (html.includes('<script src="batch-mode.js">')) {
    html = html.replace('<script src="batch-mode.js">', '<script src="mock.js"></script>\n<script src="batch-mode.js">');
    fs.writeFileSync(idxPath, html);
  }
  return dir;
}

// ---------- 页面句柄 ----------
class Page {
  constructor(ws, baseUrl) {
    this.ws = ws;
    this.baseUrl = baseUrl;
    this._id = 0;
    this._pending = new Map();
    this.errors = [];
    // 被代码显式 catch 后只 console.error 的异常(例如 switchTab 的渲染回调):
    // 不进 exceptionThrown, 但用户看到的是空白页, 必须能被断言抓住
    this.consoleErrors = [];
    ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && this._pending.has(m.id)) {
        const { resolve } = this._pending.get(m.id);
        this._pending.delete(m.id);
        resolve(m);
        return;
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params && m.params.exceptionDetails;
        this.errors.push((d && d.exception && d.exception.description) || (d && d.text) || '未知异常');
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params && m.params.type === 'error') {
        const args = (m.params.args || []).map((a) => {
          if (a.value !== undefined) return String(a.value);
          if (a.description) return a.description;
          return a.type || '';
        }).join(' ');
        this.consoleErrors.push(args || '(empty console.error)');
      }
    });
  }

  _send(method, params = {}) {
    const id = ++this._id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`CDP 超时: ${method}`));
      }, 30000);
      this._pending.set(id, {
        resolve: (m) => { clearTimeout(timer); resolve(m); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async enable() {
    await this._send('Runtime.enable');
    await this._send('Page.enable');
  }

  /** 打开页面(相对路径会拼到测试服务器上) */
  async goto(relUrl, { cacheBust = true } = {}) {
    const url = relUrl.startsWith('http') ? relUrl : this.baseUrl + relUrl;
    const sep = url.includes('?') ? '&' : '?';
    const full = cacheBust ? url + sep + '_t=' + Date.now() : url;
    // 只认"目标路径"这一段做校验: 共享同一个 tab 时, navigate 之后旧文档还会短暂
    // 报告 readyState==='complete', 只看 readyState 会让用例跑在上一页上
    const marker = relUrl.split('?')[0];
    await this._send('Page.navigate', { url: full });
    for (let i = 0; i < 150; i++) {
      try {
        const ok = await this.eval(
          `(location.href.indexOf(${JSON.stringify(marker)}) >= 0) && document.readyState === 'complete'`
        );
        if (ok) return;
      } catch {}
      await sleep(100);
    }
    throw new Error('页面加载超时: ' + full);
  }

  /** 在页面里求值; 抛出的异常会带回错误信息 */
  async eval(expression) {
    const r = await this._send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    const ex = r.result && r.result.exceptionDetails;
    if (ex) {
      throw new Error('页面求值抛错: ' + ((ex.exception && ex.exception.description) || ex.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }

  /** 模拟设备尺寸(含 dpr) */
  async viewport(width, height, deviceScaleFactor = 1) {
    await this._send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor, mobile: deviceScaleFactor > 1,
    });
  }

  wait(ms) { return sleep(ms); }

  /** 断言期间没有未捕获的页面异常 */
  assertNoPageErrors() {
    if (this.errors.length) throw new Error('页面有未捕获异常: ' + this.errors.join(' | '));
  }

  /** 断言期间没有 console.error(抓那些被 try/catch 吞掉、只打日志的失败) */
  assertNoConsoleErrors() {
    if (this.consoleErrors.length) throw new Error('页面有 console.error: ' + this.consoleErrors.join(' | '));
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

// ---------- 套件运行 ----------
/**
 * @param {string} name 用例名
 * @param {(page: Page, ctx: {dir: string, baseUrl: string}) => Promise<void>} fn
 * @param {{mock?: string, viewport?: [number, number, number]}} opts
 */
async function runSuite(name, fn, opts = {}) {
  const chromeBin = process.env.CHROME_BIN || DEFAULT_CHROME;
  if (!fs.existsSync(chromeBin)) {
    console.error(`[跳过] 找不到 chromium: ${chromeBin}`);
    process.exitCode = 1;
    return;
  }
  sweepStaleDirs();
  const siteDir = prepareSite(opts.mock);
  const httpPort = await freePort();
  const cdpPort = await freePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gptimg-profile-'));

  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(siteDir, rel);
    if (!file.startsWith(siteDir)) { res.statusCode = 403; return res.end('forbidden'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.statusCode = 404; return res.end('not found'); }
      const ext = path.extname(file);
      const type = ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css'
        : ext === '.json' ? 'application/json' : ext === '.html' ? 'text/html'
        : ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : 'application/octet-stream';
      res.setHeader('Content-Type', type);
      // 禁用缓存: 共享同一个 chromium 时, 改了 assets 后浏览器仍可能用旧 app.css/app.js,
      // 导致变异验证假绿(改了源码但用例仍用旧样式)
      res.setHeader('Cache-Control', 'no-store');
      res.end(buf);
    });
  });
  await new Promise((r) => server.listen(httpPort, '127.0.0.1', r));

  const chromeArgs = (port) => [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    // headless 页面默认会被当成后台标签页限流: 不可见页的 timer 最小 1s,
    // 长时间后台还会进入 intensive throttling(1 分钟最多 1 次) ——
    // 表现为「内部只等 6.8s 的用例跑了 69s」。这三个 flag 关掉节流。
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank',
  ];

  // chrome 被 SIGKILL 后, profile 目录仍可能被内核短暂占用; 直接 rmSync 会失败并留下
  // /tmp/gptimg-profile-* 垃圾(97 轮里手工清理过多次)。这里带间隔重试。
  const rmWithRetry = (dir) => {
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); return; }
      catch { spawnSync('sleep', ['0.1']); }
    }
  };
  const killChromeTree = (proc) => {
    if (!proc || !proc.pid) return;
    try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
  };
  const cleanup = () => {
    killChromeTree(chrome);
    try { server.close(); } catch {}
    rmWithRetry(siteDir);
    rmWithRetry(userDataDir);
  };

  let page = null;
  let chrome = null;
  try {
    // 启动 chrome; 端口未就绪或进程已退出时换端口重试一次(偶发 EADDRINUSE/启动失败)
    let port = cdpPort;
    for (let attempt = 1; attempt <= 2; attempt++) {
      // detached: 让 chrome 及其 renderer/gpu 子进程组成独立进程组。
      // 只 kill 主进程会留下孤儿子进程, 累积几十个之后新的实例会被系统拖慢
      // (表现: 单独跑 7.6s 的用例, 跑到套件中段变成 72s)
      chrome = spawn(chromeBin, chromeArgs(port), { stdio: 'ignore', detached: true });
      const ready = await waitPort(port, 8000);
      if (ready && chrome.exitCode === null) break;
      killChromeTree(chrome);
      await sleep(300);
      if (attempt === 2) {
        throw new Error(`chromium 启动失败(端口 ${port}, exitCode=${chrome.exitCode})`);
      }
      port = await freePort();
    }
    const cdpPortActual = port;
    // chrome 刚起时 /json/list 可能还没有 page target(或返回空), 短暂重试
    let target = null;
    for (let i = 0; i < 30 && !target; i++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${cdpPortActual}/json/list`)).json();
        target = targets.find((t) => t.type === 'page');
      } catch {}
      if (!target) await sleep(200);
    }
    if (!target) throw new Error('找不到 page target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
    });
    page = new Page(ws, `http://127.0.0.1:${httpPort}`);
    await page.enable();
    if (opts.viewport) await page.viewport(...opts.viewport);

    const t0 = Date.now();
    await fn(page, { dir: siteDir, baseUrl: `http://127.0.0.1:${httpPort}` });
    console.log(`[通过] ${name} (${Date.now() - t0}ms)`);
  } catch (e) {
    console.error(`[失败] ${name}: ${e.message}`);
    if (page && page.errors.length) console.error('  页面异常: ' + page.errors.join(' | '));
    process.exitCode = 1;
  } finally {
    if (page) page.close();
    cleanup();
  }
}

/** 顺序跑多个用例, 任一失败不影响后续 */
/**
 * 跑全部用例, 共享一个 http server 与一个 chromium 实例。
 * 逐用例起停 chrome 太贵(每次要初始化的 profile 目录), 插件式累加后
 * 单条用例的耗时会被放大到十几倍; 这里只启动一次。
 * mock 通过 Page.addScriptToEvaluateOnNewDocument 注入(每个用例的新文档都会执行),
 * 因此不同用例可以有完全不同的初始数据。
 */
async function runAll(cases) {
  const chromeBin = process.env.CHROME_BIN || DEFAULT_CHROME;
  if (!fs.existsSync(chromeBin)) {
    console.error(`[跳过] 找不到 chromium: ${chromeBin}`);
    process.exitCode = 1;
    return;
  }
  sweepStaleDirs();
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gptimg-test-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gptimg-profile-'));
  const httpPort = await freePort();
  // 用例里写的是 goto('/index.html') 这类根路径, 而每个用例的文件在 case-N/ 下。
  // 这里让根路径解析到"当前用例目录", 用例不必知道自己是第几个。
  let currentCaseDir = siteRoot;
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const base = rel.startsWith('case-') ? siteRoot : currentCaseDir;
    const file = path.join(base, rel);
    if (!file.startsWith(siteRoot)) { res.statusCode = 403; return res.end('forbidden'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.statusCode = 404; return res.end('not found'); }
      const ext = path.extname(file);
      const type = ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css'
        : ext === '.json' ? 'application/json' : ext === '.html' ? 'text/html'
        : ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : 'application/octet-stream';
      res.setHeader('Content-Type', type);
      // 禁用缓存: 共享同一个 chromium 时, 改了 assets 后浏览器仍可能用旧 app.css/app.js,
      // 导致变异验证假绿(改了源码但用例仍用旧样式)
      res.setHeader('Cache-Control', 'no-store');
      res.end(buf);
    });
  });
  await new Promise((r) => server.listen(httpPort, '127.0.0.1', r));

  let chrome = null;
  let page = null;
  const killChromeTree = () => {
    if (!chrome || !chrome.pid) return;
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
  };
  try {
    // 偶发 EADDRINUSE / 启动失败: 换端口重试一次
    let port = 0;
    let ready = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      port = await freePort();
      chrome = spawn(chromeBin, [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        // 109+ 的 intensive throttling: 不可见页面 5 分钟后 timer 每次至少等 1 分钟,
        // 表现为"内部只等 700ms 的用例跑 15s"。flag + CDP 双管齐下。
        '--disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion',
        `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank',
      ], { stdio: 'ignore', detached: true });
      ready = await waitPort(port, 10000) && chrome.exitCode === null;
      if (ready) break;
      killChromeTree();
      await sleep(300);
    }
    if (!ready) throw new Error('chromium CDP 端口未就绪(已重试)');
    let target = null;
    for (let i = 0; i < 30 && !target; i++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = targets.find((t) => t.type === 'page');
      } catch {}
      if (!target) await sleep(200);
    }
    if (!target) throw new Error('找不到 page target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
    });
    page = new Page(ws, `http://127.0.0.1:${httpPort}`);
    await page.enable();
    // headless 页面默认被当作不可见后台页, setTimeout 会被节流到 1s~1min 粒度。
    // 这两个 CDP 命令让页面认为自己有焦点且处于 active 生命周期。
    try { await page._send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch {}
    try { await page._send('Page.setWebLifecycleState', { state: 'active' }); } catch {}

    for (let i = 0; i < cases.length; i++) {
      const [name, fn, opts = {}] = cases[i];
      const caseDir = path.join(siteRoot, 'case-' + i);
      const mockCode = opts.mock || require('./mock-bridge').buildMock();
      prepareSite(mockCode, caseDir);
      currentCaseDir = caseDir;
      const t0 = Date.now();
      try {
        if (opts.viewport) await page.viewport(...opts.viewport);
        else await page.viewport(390, 844, 1);
        page.errors.length = 0;
        page.consoleErrors.length = 0;
        await page.goto('/case-' + i + '/index.html');
        await fn(page, { dir: caseDir, baseUrl: `http://127.0.0.1:${httpPort}` });
        console.log(`[通过] ${name} (${Date.now() - t0}ms)`);
      } catch (e) {
        console.error(`[失败] ${name}: ${e.message}`);
        if (page.errors.length) console.error('  页面异常: ' + page.errors.join(' | '));
        process.exitCode = 1;
      } finally {
      }
    }
  } catch (e) {
    console.error(`[环境失败] ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (page) page.close();
    killChromeTree();
    try { server.close(); } catch {}
    try { fs.rmSync(siteRoot, { recursive: true, force: true }); } catch {}
    const rmRetry = (d) => { for (let i = 0; i < 20; i++) { try { fs.rmSync(d, { recursive: true, force: true }); return; } catch { spawnSync('sleep', ['0.1']); } } };
    rmRetry(userDataDir);
  }
}

module.exports = { runSuite, runAll, assert, sleep, Page };
