/**
 * 生成注入用的 NativeBridge mock 脚本。
 *
 * 页面在 file:// / http:// 下都会把 window.NativeBridge 当作原生桥, 所以测试只需要
 * 在加载 app.js 之前塞一个同名对象即可。每个桥方法都要有默认实现(成功但空数据),
 * 用例只覆盖自己关心的那几个。
 *
 * 用法:
 *   const code = buildMock({
 *     profiles: [{ name: 't', baseUrl: 'https://x.ai', apiKey: 'k', model: 'gpt-image-1', apiMode: 'responses' }],
 *     history: [{ timestamp: 1, prompt: 'a', savedPath: '/f/a.png', format: 'png', mime: 'image/png' }],
 *     handlers: {
 *       httpRequest: "reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [] }) })",
 *     },
 *   });
 *   runSuite('名字', fn, { mock: code });
 */
'use strict';

/** 1x1 透明 PNG 的 dataURL(当作"读到的图片") */
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_B64 = TINY_PNG_DATA_URL.split(',')[1];

const DEFAULT_PROFILES = [{
  name: '测试配置',
  baseUrl: 'https://api.example.com',
  apiKey: 'test-key',
  model: 'gpt-image-1',
  apiMode: 'responses',
}];

/**
 * @param {object} o
 * @param {object[]} [o.profiles] 写入 gpt_profiles
 * @param {number} [o.activeProfile] 写入 gpt_activeProfile
 * @param {object[]} [o.history] 写入 gpt_history
 * @param {object[]} [o.refHistory] 写入 gpt_refHistory
 * @param {object[]} [o.customPrompts] 写入 gpt_customPrompts
 * @param {object} [o.prefs] 额外的 localStorage 键值(值会被 JSON.stringify)
 * @param {object} [o.handlers] 覆盖桥方法体: { 方法名: '返回 JS 代码' }
 * @param {string} [o.setup] 额外 JS(在桥对象创建后执行, 可直接改 window.NativeBridge)
 */
function buildMock(o = {}) {
  const profiles = o.profiles || DEFAULT_PROFILES;
  const prefs = {
    gpt_profiles: JSON.stringify(profiles),
    gpt_activeProfile: String(o.activeProfile == null ? 0 : o.activeProfile),
    gpt_history: JSON.stringify(o.history || []),
    gpt_refHistory: JSON.stringify(o.refHistory || []),
    gpt_customPrompts: JSON.stringify(o.customPrompts || []),
    ...(o.prefs || {}),
  };

  const prefLines = Object.entries(prefs)
    .map(([k, v]) => `    localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
    .join('\n');

  const defaults = {
    // 读图: 与 ImageBridge.readSavedFileAsync 对齐 —— 只认应用自己的三个根目录,
    // 越界/不存在一律回空串。原来无脑回 1x1 png, 让"路径拼错/穿越/文件被清理"
    // 这类 bug 在测试里永远是绿的。
    readSavedFileAsync: `{ var p = arguments[1] || ''; var okp = /GPTImageStudio\\//.test(p) || /\\/cache\\//.test(p); if (p.indexOf('..') >= 0) okp = false; reply(id, { result: okp ? ${JSON.stringify(TINY_PNG_DATA_URL)} : '' }); }`,
    // 落盘: 路径唯一(真实实现按时间戳+随机后缀命名), 扩展名跟随传入文件名
    saveToPrivateDirAsync: `{ var nm = arguments[2] || 'x.png'; var m = String(nm).match(/\\.[a-z0-9]+$/i); var ext = m ? m[0] : '.png'; reply(id, { result: '/files/GPTImageStudio/' + (window.__saveSeq = (window.__saveSeq || 0) + 1) + ext }); }`,
    saveImageAsync: `reply(id, { result: true });`,
    saveImageFromUrlAsync: `reply(id, { result: true });`,
    saveVideoFromUrlAsync: `reply(id, { result: true });`,
    saveVideoToPrivateDirAsync: `reply(id, { result: '/files/v.mp4' });`,
    saveUrlToDirAsync: `reply(id, { result: true });`,
    copyImageFromUrlToClipboardAsync: `reply(id, { result: true });`,
    // HTTP: 默认 200 + 空 data, 用例通常要覆盖
    httpRequest: `reply(id, { status: 200, headers: {}, body: '{"data":[]}' });`,
    httpRequestMultipart: `reply(id, { status: 200, headers: {}, body: '{"data":[]}' });`,
  };
  const bodies = { ...defaults, ...(o.handlers || {}) };

  // 用 arguments 转发: 自定义 handler 里既能用 id, 也能用 arguments[1..] 拿到
  // url/method/headers/body 等真实入参(端到端用例需要断言请求体)
  const bridgeMethods = Object.entries(bodies)
    .map(([name, body]) => `    ${name}() { const id = arguments[0]; ${body} },`)
    .join('\n');

  return `(function(){
  // 同一 chrome 实例会跑多个用例(同源), 不清空会继承上一个用例的键
  try { localStorage.clear(); } catch (e) {}
  // 初始数据
${prefLines}
  window.__toasts = [];
  window.__errs = [];
  function reply(id, obj) {
    setTimeout(function () {
      if (window._nativeBridge && window._nativeBridge.onResult) {
        window._nativeBridge.onResult(id, JSON.stringify(obj));
      }
    }, 1);
  }
  function fail(id, msg) {
    setTimeout(function () {
      if (window._nativeBridge && window._nativeBridge.onError) window._nativeBridge.onError(id, msg);
    }, 1);
  }
  window.__reply = reply;
  window.__fail = fail;
  window.NativeBridge = {
${bridgeMethods}
    // 同步方法
    deleteSavedFile() { return true; },
    loadFenjuePresets() { return '[]'; },
    getApiKey() { return 'test-key'; },
    setApiKey() {}, deleteApiKey() {},
    cancelRequest() {},
    vibrate() {},
    copyToClipboard() { return true; },
    copyImageToClipboard() { return true; },
    copyImageFromUrlToClipboard() { return true; },
    hasAllFilesAccess() { return true; },
    saveImage() { return true; },
    saveImageFromUrl() { return true; },
    saveToDir() { return true; },
    saveUrlToDir() { return true; },
    saveVideoFromUrl() { return true; },
    saveVideoToPrivateDir() { return '/files/v.mp4'; },
    getPref() { return ''; },
    setPref() {},
    toggleDebugServer() { return true; },
    isDebugServerRunning() { return false; },
    getDebugServerUrl() { return ''; },
    requestAllFilesAccess() {},
    getSaveDir() { return 'Pictures/GPTImageStudio'; },
    setSaveDir() {},
    getAppVersion() { return 'test'; }
  };
  window.__bridgeReady = true;
${o.setup ? '  ' + o.setup + '\n' : ''}})();`;
}

module.exports = { buildMock, TINY_PNG_DATA_URL, TINY_PNG_B64, DEFAULT_PROFILES };
