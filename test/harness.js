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
function prepareSite(mockCode) {
  // 没有显式 mock 时也要注入一个最小桥: 否则 http:// 下 window.NativeBridge 不存在,
  // app.js 里大量 hasNativeBridge() 分支会走浏览器兜底路径, 与真机行为不一致
  const effectiveMock = mockCode || require('./mock-bridge').buildMock();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gptimg-test-'));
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
    await this._send('Page.navigate', { url: full });
    // 等 DOM 就绪: 轮询 document.readyState
    for (let i = 0; i < 100; i++) {
      const state = await this.eval('document.readyState');
      if (state === 'complete') return;
      await sleep(100);
    }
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
      res.end(buf);
    });
  });
  await new Promise((r) => server.listen(httpPort, '127.0.0.1', r));

  const chrome = spawn(chromeBin, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { stdio: 'ignore' });

  // chrome 被 SIGKILL 后, profile 目录仍可能被内核短暂占用; 直接 rmSync 会失败并留下
  // /tmp/gptimg-profile-* 垃圾(97 轮里手工清理过多次)。这里带间隔重试。
  const rmWithRetry = (dir) => {
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); return; }
      catch { spawnSync('sleep', ['0.1']); }
    }
  };
  const cleanup = () => {
    try { chrome.kill('SIGKILL'); } catch {}
    try { server.close(); } catch {}
    rmWithRetry(siteDir);
    rmWithRetry(userDataDir);
  };

  let page = null;
  try {
    if (!(await waitPort(cdpPort))) throw new Error('chromium CDP 端口未就绪');
    // chrome 刚起时 /json/list 可能还没有 page target(或返回空), 短暂重试
    let target = null;
    for (let i = 0; i < 30 && !target; i++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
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
async function runAll(cases) {
  for (const [name, fn, opts] of cases) {
    await runSuite(name, fn, opts);
  }
}

module.exports = { runSuite, runAll, assert, sleep, Page };
