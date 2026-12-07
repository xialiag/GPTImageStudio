/* ==========================================================================
   GPTImage Studio — 核心逻辑
   ========================================================================== */

// ===== 状态 =====
const state = {
  // 多 API 配置 (profiles)
  profiles: [],
  activeProfile: 0,
  // 便捷访问（指向当前 profile）
  // 注意: 不能用 || 兜底 —— 空字符串是用户「清空」的显式表达, 用 || 会静默回退到官方地址,
  // 导致请求打到 api.openai.com(把 key 发给官方端点)。只在字段不存在时才用默认值。
  get baseUrl() { const v = this.profiles[this.activeProfile]?.baseUrl; return v == null ? 'https://api.openai.com' : v; },
  get apiKey() { return this.profiles[this.activeProfile]?.apiKey || ''; },
  get model() { return this.profiles[this.activeProfile]?.model || 'gpt-image-1'; },
  get apiMode() { return this.profiles[this.activeProfile]?.apiMode || 'responses'; },
  set baseUrl(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].baseUrl = v; },
  set apiKey(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].apiKey = v; },
  set model(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].model = v; },
  set apiMode(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].apiMode = v; },
  // LLM (焚决生成) 独立配置 — 永远不复用图像生成的 API
  get llmBaseUrl() { const v = this.profiles[this.activeProfile]?.llmBaseUrl; return v == null ? 'https://api.deepseek.com' : v; },
  get llmApiKey() { return this.profiles[this.activeProfile]?.llmApiKey || ''; },
  get llmModel() { return this.profiles[this.activeProfile]?.llmModel || 'deepseek-chat'; },
  // 视觉模型 (图片反推提示词) — 独立配置，不复用 LLM
  get visionBaseUrl() { const v = this.profiles[this.activeProfile]?.visionBaseUrl; return v == null ? 'https://api.deepseek.com' : v; },
  get visionApiKey() { return this.profiles[this.activeProfile]?.visionApiKey || ''; },
  get visionModel() { return this.profiles[this.activeProfile]?.visionModel || ''; },
  set llmBaseUrl(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].llmBaseUrl = v; },
  set llmApiKey(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].llmApiKey = v; },
  set llmModel(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].llmModel = v; },
  set visionBaseUrl(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].visionBaseUrl = v; },
  set visionApiKey(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].visionApiKey = v; },
  set visionModel(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].visionModel = v; },
  // 视频端点也是"按服务商隔离"的配置(各家中转路径不同), 不能全局共享
  get videoEndpoint() { const v = this.profiles[this.activeProfile]?.videoEndpoint; return v == null ? '' : v; },
  set videoEndpoint(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].videoEndpoint = (v || ''); },
  // 参数策略(是否发送 seed/negative_prompt/style 这类 relay 扩展)同样是按中转站的行为差异
  get requestPolicy() { const v = this.profiles[this.activeProfile]?.requestPolicy; return (v === 'relay' || v === 'standard') ? v : 'standard'; },
  set requestPolicy(v) { if (this.profiles[this.activeProfile]) this.profiles[this.activeProfile].requestPolicy = (v === 'relay' ? 'relay' : 'standard'); },
  // AI 生成焚决预设提示词 (可编辑)
  aiPresetPrompt: '',
  // AI 优化提示词预设 (可编辑)
  aiOptimizePrompt: '',
  // 图片反推预设提示词 (可编辑)
  reversePresetPrompt: '',
  // 反推预设模式: detail(细节版) | simple(简洁版)
  reversePresetMode: 'detail',
  // 本次临时反推要求(仅一次生效, 不持久化, 反推后自动清空)
  tempReversePrompt: '',
  tempPosePrompt: '',
  // 完善提示词选中的生成图(src 数组)
  refineSelected: [],
  // 上一次反推提示词(用于迭代完善, 不改预设)
  lastReversePrompt: '',
  // 上次反推用的参考图标识(只有参考图不变才迭代)
  lastReverseRef: '',
  // 收藏焚决 ids
  favPrompts: [],
  // 焚决库"只看收藏"筛选
  promptFavOnly: false,
  // 收藏的历史图片 (timestamp 数组)
  favHistory: [],
  // 收藏的历史提示词 (提示词字符串数组)
  favPromptHistory: [],
  // 焚决管理模式 (当前是否为多选管理态)
  manageMode: false,
  // 历史对比基准图 (A)
  historyCompareA: null,
  // 参考图历史: 批量管理模式与已选 savedPath
  refHistManage: false,
  refHistSel: [],
  // 历史按模型筛选('' = 全部)
  historyModelFilter: '',
  // 图像模型列表 (动态从 API 拉取)
  imageModels: [],
  // 视频模型列表 (动态从 API 拉取, 按 taskType 分流)
  videoModels: [],
  // 模型元数据 (id -> {model_type, supported_endpoint_types, tags}, 供分类/driver 识别)
  modelMeta: {},
  // 生成任务类型: image | video
  taskType: 'image',
  // 视频生成参数
  video: { duration: 5, ratio: '16:9', fps: '' },
  // LLM 模型列表 (动态从 API 拉取)
  llmModels: [],
  // 视觉模型列表 (动态从 API 拉取; 原来没在这里初始化, 首次读到的是 undefined)
  visionModels: [],
  // 多选选中的焚决 ids
  selectedIds: [],
  // 生成参数（全局共享）
  size: '1024x1024',
  quality: 'medium',
  format: 'png',
  n: 1,
  seed: '',
  negativePrompt: '',
  style: '',
  background: 'auto',
  moderation: 'auto',
  inputFidelity: 'auto',
  outputCompression: '',
  userIdentifier: '',
  refImageB64: null,
  refImageName: null,
  // 多参考图数组 [{b64,name}]
  references: [],
  maskB64: null,
  generating: false,
  currentRequestId: null,
  theme: 'dark',
  previewItem: null,

  promptHistory: [],
  presets: [],
  customSizes: [],
  historyFilter: '',
  historyModeFilter: 'all',
  promptCat: 'all',
  promptSearch: '',   // 焚决页搜索关键词(不持久化)
  customPrompts: [],
  // 预设焚决 (从 NativeBridge 的 fenjue.json 加载, 不硬编码在 JS)
  presetPrompts: [],
  // 焚决库视图: preset(预设库) | mine(我的库)
  promptLibView: 'mine',
  // 输出目录（Android 相册保存由系统决定，此项仅记录/透传）
  outputDir: '',
  // 参数策略由上面的 getter/setter 提供(按 profile 隔离)
  // 当前激活 workspace id
  activeWorkspaceId: 'w0',
  // 工作区标签列表
  workspaces: [{ id: 'w0', name: '默认' }],
};

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', () => {
  loadSettings();
  loadHistory();
  updateApiStatus();
  initTheme();
  initCharCount();
  initHistorySearch();
  initPromptHistory();
  initPresets();

  initPrompts();
  // 加载图像模型 (无 key 时显示提示)
  loadImageModels();
  // 批处理模式 (BatchMode 自建 UI 并插入参考图区下方)
  if (typeof BatchMode !== 'undefined') {
    BatchMode.init();
  }
  // 分辨率宽高输入 (blur 时应用)
  var sw = document.getElementById('sizeW');
  var sh = document.getElementById('sizeH');
  if (sw) sw.addEventListener('blur', setSizeFromInput);
  if (sh) sh.addEventListener('blur', setSizeFromInput);
  // 初始页是生成页, 吸底生成条要显式展示(其余页由 switchTab 控制)
  const initDock = document.getElementById('actionDock');
  if (initDock) initDock.classList.add('show');
  // 初始无参考图 → 反推工具收起
  if (typeof renderRefList === 'function') renderRefList();
  // 初始化为完成 → 隐藏启动蒙层 (替代 WebView 默认白屏)
  const bl = document.getElementById('bootLoading');
  if (bl) { bl.classList.add('hidden'); setTimeout(function(){ if (bl && bl.parentNode) bl.parentNode.removeChild(bl); }, 400); }
});

// ===== 原生桥接 =====
window._nativeBridge = {
  pendingRequests: {},

  // 原生侧以 JSON 字符串传参(JSONObject.quote), 这里解析成对象
  onResult(requestId, dataStr) {
    const req = this.pendingRequests[requestId];
    if (!req) return;
    delete this.pendingRequests[requestId];
    let data;
    try { data = JSON.parse(dataStr); } catch (e) { data = dataStr; }
    req.resolve(data);
  },

  onError(requestId, message) {
    const req = this.pendingRequests[requestId];
    if (req) { req.reject(new Error(message)); delete this.pendingRequests[requestId]; }
  },

  openPicker() {
    // 完整链路: pickImage() → NativeBridge.openImagePicker()(只回调本函数) →
    //   这里 input.click() → WebChromeClient.onShowFileChooser → MainActivity.openImagePicker()(真正弹系统选择器)
    // 所以这里必须 click, 不能提前 return, 否则永远弹不出选择器。
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;      // 与 UI 文案"支持多图"一致
    input.onchange = (e) => handleFileSelect(e);
    input.click();
  },

  onImageSaved(msg) { showToast(msg); },
  onImageError(msg) { showToast(msg, 'error'); },
};

// ===== 检测是否有原生桥 =====
function hasNativeBridge() {
  return typeof NativeBridge !== 'undefined';
}
// ===== 通用异步桥调用 (大 payload 桥方法用异步版, 避免同步桥阻塞 JS 主线程) =====
function bridgeInvoke(method, ...args) {
  return new Promise((resolve, reject) => {
    if (!hasNativeBridge() || typeof NativeBridge[method] !== 'function') {
      reject(new Error('no async bridge: ' + method));
      return;
    }
    const requestId = 'br_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    // 桥方法存在但永不回调(原生异常被吞/Activity 已销毁)时不能让调用方永久挂起
    const timer = setTimeout(() => {
      if (window._nativeBridge.pendingRequests[requestId]) {
        delete window._nativeBridge.pendingRequests[requestId];
        reject(new Error('bridge timeout: ' + method));
      }
    }, 60000);
    window._nativeBridge.pendingRequests[requestId] = {
      // 兼容两种回包: {result: x} 与直接对象
      resolve: (data) => {
        clearTimeout(timer);
        resolve(data && typeof data === 'object' && 'result' in data ? data.result : data);
      },
      reject: (e) => { clearTimeout(timer); reject(e); },
    };
    try {
      NativeBridge[method](requestId, ...args);
    } catch (e) {
      clearTimeout(timer);
      delete window._nativeBridge.pendingRequests[requestId];
      reject(e);
    }
  });
}
/**
 * 读本地图片文件为纯 base64(不带 data: 前缀)。
 * 走 readSavedFileAsync(异步桥, 不阻塞 JS 线程), 返回的通常是 dataURL, 这里剥前缀。
 * 用于历史导出内嵌图片 —— 原来的导出只写 savedPath, 换机后全变空壳。
 */
async function readImageB64(path) {
  if (!path || !hasNativeBridge()) return null;
  let raw = await bridgeInvoke('readSavedFileAsync', path);
  if (!raw || typeof raw !== 'string') return null;
  const ci = raw.indexOf(',');
  if (raw.indexOf('data:') === 0 && ci > 0) raw = raw.slice(ci + 1);
  return raw;
}

// ===== 读图缓存: path -> dataURL (避免历史/参考图历史每次切页全量重读大图) =====
// 必须有上限: 一张 3MB 的 PNG 转 dataURL 约 4MB 字符串, 缓存全部 116 张 = 460MB+
// JS 堆, 触发 OOM 杀进程(表现为闪退/切页长时间卡死)。按总字节数 LRU 淘汰。
const _fileImageCache = new Map();
let _fileImageCacheBytes = 0;
const FILE_CACHE_MAX_BYTES = 32 * 1024 * 1024; // 32MB, 约容纳 8~10 张原图
const _fileImageInflight = new Map();
function _fileImageCacheSet(path, dataUrl) {
  if (!path || typeof dataUrl !== 'string' || !dataUrl) return;
  const prev = _fileImageCache.get(path);
  if (prev) { _fileImageCache.delete(path); _fileImageCacheBytes -= prev.length; }
  // 单张就超上限(视频/超大图): 不入缓存, 由 <img> 自行持有, 避免反复换出仍有峰值堆积
  if (dataUrl.length > FILE_CACHE_MAX_BYTES) return;
  _fileImageCache.set(path, dataUrl);
  _fileImageCacheBytes += dataUrl.length;
  while (_fileImageCacheBytes > FILE_CACHE_MAX_BYTES && _fileImageCache.size > 0) {
    const oldest = _fileImageCache.keys().next().value;
    _fileImageCacheBytes -= _fileImageCache.get(oldest).length;
    _fileImageCache.delete(oldest);
  }
}
function cachedReadFile(path) {
  if (!path) return Promise.resolve('');
  const hit = _fileImageCache.get(path);
  if (hit) { // LRU: 命中即移到队尾
    _fileImageCache.delete(path);
    _fileImageCache.set(path, hit);
    return Promise.resolve(hit);
  }
  // 同一路径并发读(历史页 + 预览 + 参考图同时请求)只发一次桥调用, 否则会并发解码多份副本
  const inflight = _fileImageInflight.get(path);
  if (inflight) return inflight;
  const p = bridgeInvoke('readSavedFileAsync', path).then(function(read) {
    // 原生异常时可能返回 null/对象, 直接当字符串用会让 .length/slice 抛错
    const s = typeof read === 'string' ? read : '';
    if (s) _fileImageCacheSet(path, s);
    return s;
  }).catch(function() { return ''; }).finally(function() {
    _fileImageInflight.delete(path);
  });
  _fileImageInflight.set(path, p);
  return p;
}
function invalidateFileCache(path) {
  if (!path) return;
  const prev = _fileImageCache.get(path);
  if (prev) { _fileImageCache.delete(path); _fileImageCacheBytes -= prev.length; }
}

// ===== 浏览器环境 HTTP 请求 =====
async function browserFetch(url, method, headers, body) {
  const resp = await fetch(url, {
    method,
    headers,
    body: method === 'POST' ? body : undefined,
  });
  const text = await resp.text();
  return { status: resp.status, headers: Object.fromEntries(resp.headers), body: text };
}

// ===== 统一 HTTP 层 =====
// 智能拼接 API URL：兼容 OpenAI(带 /v1) 与 DeepSeek(不带 /v1，且兼容 /v1)
// 行为：baseUrl 已含 /v1 则不重复；否则统一补 /v1（DeepSeek 等兼容 OpenAI 的中转均接受 /v1）
function apiUrl(baseUrl, path) {
  // path 已是完整 URL(视频端点可由用户填绝对地址/任务返回绝对地址)时直接用,
  // 否则会拼成 https://base/v1/https://other/... 必然失败
  if (/^https?:\/\//i.test(path || '')) return path;
  const base = (baseUrl || '').replace(/\/+$/, '');
  let p = path.startsWith('/') ? path : '/' + path;
  const baseHasVer = /\/v\d+$/i.test(base) || /\/v\d+\//.test(base);
  // 若 path 已带版本段(/v1/...)，则直接用(避免重复)；若 base 含版本段也直接用
  if (baseHasVer || /^\/v\d+\//.test(p)) return base + p;
  return base + '/v1' + p;
}

// 进行中的原生请求登记表: 取消时能一次中断全部(n=4 并发时旧实现只记录最后一个),
// 且超时后能清掉定时器(旧实现每个请求都留一个 120s 空转定时器)
const _activeRequests = new Set();
function _newRequestId() {
  return 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}
// 出图比出文本慢得多: 图像/视频给足时间, 避免"明明出图了却提示超时"
function _requestTimeoutMs(url) {
  // 视频端点完全可以被用户配成任意路径(如 https://relay.ai/v1/generate),
  // 只按 URL 关键字判断会漏掉这类端点 → 落 120s, 而视频要轮询数分钟 → 中途超时
  if (typeof state !== 'undefined' && state.taskType === 'video') return 300000;
  if (/\/images\/|\/responses|\/videos|\/video|\/chat\/completions/.test(url)) return 300000;
  return 120000;
}
function cancelAllRequests(reason) {
  const ids = Array.from(_activeRequests);
  ids.forEach(function (rid) {
    if (hasNativeBridge() && NativeBridge.cancelRequest) {
      try { NativeBridge.cancelRequest(rid); } catch (e) {}
    }
    const req = window._nativeBridge.pendingRequests[rid];
    if (req) {
      delete window._nativeBridge.pendingRequests[rid];
      try { req.reject(new Error(reason || 'cancel: 用户取消')); } catch (e) {}
    }
  });
  _activeRequests.clear();
}

// ===== 生成期间的进程保活 =====
// 出图/出视频要跑几十秒到几分钟, 用户切后台等结果是最常见的用法。原实现只靠一个
// WebView 内的 Promise: App 一进后台, 国产 ROM 直接冻结/杀进程, 回来后"什么都没发生",
// 已经生成好的图也停留在一个不存在的请求上。
// 原生侧起前台服务 + PARTIAL_WAKE_LOCK(见 KeepAliveService), 任务结束立刻停。
let _keepAliveOn = false;
function startKeepAlive(text) {
  _keepAliveOn = true;
  if (!hasNativeBridge() || !NativeBridge.startKeepAlive) return;
  try { NativeBridge.startKeepAlive(text || '正在生成，切到后台也会继续'); } catch (e) {
    jsLog('W', 'KeepAlive', '启动失败: ' + formatErr(e));
  }
}
function stopKeepAlive() {
  if (!_keepAliveOn) return;      // 没开就别白发一次跨桥调用
  _keepAliveOn = false;
  if (!hasNativeBridge() || !NativeBridge.stopKeepAlive) return;
  try { NativeBridge.stopKeepAlive(); } catch (e) {
    jsLog('W', 'KeepAlive', '停止失败: ' + formatErr(e));
  }
}

/** 安全解析响应体: 中转/网关返回非 JSON(HTML 错误页/纯文本)时给出可读错误, 而不是 "Unexpected token '<'" */
function parseRespJSON(resp, label) {
  try {
    return JSON.parse(resp.body);
  } catch (e) {
    const raw = String(resp && resp.body || '');
    const status = resp && resp.status;
    // 返回 HTML 页(常见于 404 打到了错的路径/网关错误页): 把整段 <!DOCTYPE html>...
    // 拼进错误消息毫无意义 —— 用户看到的是一屏标签, 真正有用的"HTTP 404"被淹没。
    if (/^\s*<(!doctype|html|head|body)/i.test(raw)) {
      throw new Error((label ? label + ': ' : '') + '接口返回的是网页而不是接口数据（HTTP ' + status + '）'
        + '，通常是 Base URL 或「API 形态」填错了：请到设置页确认地址末尾是 /v1 这类 API 根路径，'
        + '并检查「实际请求」那一行指向的端点是否正确');
    }
    const snippet = raw.slice(0, 160).replace(/\s+/g, ' ').trim();
    throw new Error((label ? label + ': ' : '') + '返回的不是 JSON (HTTP ' + status + ')' +
      (snippet ? ' — ' + snippet : ''));
  }
}

/** 从各家错误体里挖出可读的错误信息(OpenAI / 中转 / 纯文本) */
function errorMessageOf(data, resp) {
  if (data && typeof data === 'object') {
    const e = data.error;
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object') {
      if (e.message) return e.message;
      if (e.msg) return e.msg;
      if (e.code) return '错误码 ' + e.code;
    }
    if (data.message) return typeof data.message === 'string' ? data.message : JSON.stringify(data.message);
    if (data.msg) return String(data.msg);
    if (data.detail) return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
  }
  const status = resp && resp.status ? 'HTTP ' + resp.status : '请求失败';
  const snippet = String(resp && resp.body || '').slice(0, 120).replace(/\s+/g, ' ').trim();
  return snippet ? status + ' — ' + snippet : status;
}

/**
 * 给常见 HTTP 状态补一条"该做什么"的提示。
 * 上游原始文案(invalid_api_key / insufficient_quota ...)对用户没有可操作性,
 * 直接展示等于让用户自己猜; 这里把最常见几种翻译成明确的下一步动作。
 */
function actionableHintOf(resp, rawMsg) {
  const code = resp && resp.status;
  const m = String(rawMsg || '').toLowerCase();
  if (code === 401 || /invalid.?api.?key|unauthor|invalid.?token/.test(m)) {
    return 'API Key 无效或已过期 —— 请到设置页重新填写';
  }
  if (code === 403 || /insufficient.?quota|billing|balance|余额|欠费/.test(m)) {
    return '权限不足或余额不足 —— 请检查账户余额与该 Key 的模型权限';
  }
  if (code === 429 || /rate.?limit|too many requests|quota exceeded/.test(m)) {
    return '请求过于频繁或已达配额 —— 请稍等再试，或降低生成张数 n';
  }
  if (code === 404 || /model.?not.?found|does not exist|no such model/.test(m)) {
    return '模型不存在 —— 当前配置下没有该模型，请重新选择模型';
  }
  if (code === 400 || /invalid.?parameter|unknown_parameter|unsupported/.test(m)) {
    return '请求参数不被该中转支持 —— 可尝试在设置里切换"参数策略"，或改用更基础的参数';
  }
  if (code === 413) return '请求体过大 —— 参考图/蒙版太大了，请减少数量或压缩图片';
  if (code >= 500) return '上游服务异常 —— 稍后重试；若持续失败请换个中转或模型';
  return '';
}

/** 把任意"错误来源"转成一句人能看懂的话。
 *
 *  真实缺陷: 探测模型 / 测试连接 / 反推失败时, 用户看到的是字面量 "[object Object]"。
 *  原因是这么多处 `'xxx失败: ' + e.message` 里, e.message 可能不是字符串 ——
 *  原生桥回包被 JSON 解析成对象、fetch 层的 Error 被包了一层、中转站返回 error 对象。
 *  字符串化后就是 [object Object], 用户拿不到任何可操作信息。
 *  统一从这里过一遍: 字符串原样返回, 对象挖 message/msg/error/detail, 兜底 JSON.stringify。 */
function formatErr(e) {
  if (e === null || e === undefined) return '未知错误';
  if (typeof e === 'string') return e;
  if (typeof e !== 'object') return String(e);
  if (typeof e.message === 'string' && e.message) return e.message;
  if (typeof e.msg === 'string' && e.msg) return e.msg;
  if (typeof e.error === 'string' && e.error) return e.error;
  if (e.error && typeof e.error === 'object') return formatErr(e.error);
  if (typeof e.detail === 'string' && e.detail) return e.detail;
  if (e.httpStatus) return 'HTTP ' + e.httpStatus;
  try {
    const s = JSON.stringify(e);
    if (s && s !== '{}') return s.length > 300 ? s.slice(0, 300) + '…' : s;
  } catch (_) {}
  return '未知错误';
}

/** 统一的"非 200 就抛错"入口: 原始文案 + 可操作建议 */
function throwIfNotOk(resp, data) {
  if (resp.status === 200) return;
  const raw = errorMessageOf(data, resp);
  const hint = actionableHintOf(resp, raw);
  throw new Error(hint ? (raw + '\n→ ' + hint) : raw);
}

async function apiRequest(url, method, headers, body) {
  console.log('[API] ' + method + ' ' + url);
  if (hasNativeBridge()) {
    const requestId = _newRequestId();
    const timeoutMs = _requestTimeoutMs(url);
    _activeRequests.add(requestId);
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = function (fn, v) {
        if (timer) { clearTimeout(timer); timer = null; }
        _activeRequests.delete(requestId);
        fn(v);
      };
      window._nativeBridge.pendingRequests[requestId] = {
        resolve: function (v) { done(resolve, v); },
        reject: function (e) { done(reject, e); },
      };
      try {
        NativeBridge.httpRequest(requestId, url, method,
          JSON.stringify(headers), JSON.stringify(body || {}));
      } catch (e) {
        // 原生桥可能在同步阶段就抛(例如 URL scheme 校验失败): 此时 Promise 会自动 reject,
        // 但 pendingRequests/_activeRequests 里已留下的登记不会自动清 → 泄漏
        delete window._nativeBridge.pendingRequests[requestId];
        _activeRequests.delete(requestId);
        reject(e);
        return;
      }
      timer = setTimeout(function() {
        if (window._nativeBridge.pendingRequests[requestId]) {
          delete window._nativeBridge.pendingRequests[requestId];
          _activeRequests.delete(requestId);
          if (hasNativeBridge() && NativeBridge.cancelRequest) {
            try { NativeBridge.cancelRequest(requestId); } catch (e) {}
          }
          reject(new Error('请求超时（' + Math.round(timeoutMs / 1000) + 's）'));
        }
      }, timeoutMs);
    }).then(function(resp) {
      console.log('[API] < ' + resp.status + ' ' + String(resp.body).slice(0, 500));
      if (resp.status >= 400) console.log('[API-ERR] ' + String(resp.body).slice(0, 2000));
      return resp;
    });
  }
  return browserFetch(url, method, headers, body).then(function(resp) {
    console.log('[API] < ' + resp.status);
    if (resp.status >= 400) console.log('[API-ERR] body: ' + String(resp.body).slice(0, 2000));
    return resp;
  });
}

// multipart 请求(edits 图生图, WebView fetch CORS 限制, 走原生)
async function apiRequestMultipart(url, method, headers, fields, files) {
  if (hasNativeBridge() && NativeBridge.httpRequestMultipart) {
    const requestId = _newRequestId();
    const timeoutMs = _requestTimeoutMs(url);
    const payload = JSON.stringify({ fields: fields || {}, files: files || [] });
    _activeRequests.add(requestId);
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = function (fn, v) {
        if (timer) { clearTimeout(timer); timer = null; }
        _activeRequests.delete(requestId);
        fn(v);
      };
      window._nativeBridge.pendingRequests[requestId] = {
        resolve: function (v) { done(resolve, v); },
        reject: function (e) { done(reject, e); },
      };
      try {
        NativeBridge.httpRequestMultipart(requestId, url, method, JSON.stringify(headers), payload);
      } catch (e) {
        delete window._nativeBridge.pendingRequests[requestId];
        _activeRequests.delete(requestId);
        reject(e);
        return;
      }
      timer = setTimeout(function() {
        if (window._nativeBridge.pendingRequests[requestId]) {
          delete window._nativeBridge.pendingRequests[requestId];
          _activeRequests.delete(requestId);
          if (hasNativeBridge() && NativeBridge.cancelRequest) {
            try { NativeBridge.cancelRequest(requestId); } catch (e) {}
          }
          reject(new Error('请求超时（' + Math.round(timeoutMs / 1000) + 's）'));
        }
      }, timeoutMs);
    });
  }
  // fallback: 浏览器 multipart(可能有 CORS,但尽力)
  const formData = new FormData();
  Object.keys(fields || {}).forEach(k => formData.append(k, fields[k]));
  (files || []).forEach(f => {
    const blob = b64ToBlob(f.b64, f.mime || 'image/png');
    formData.append(f.name, blob, f.filename || f.name + '.png');
  });
  return fetch(url, { method, headers, body: formData }).then(async r => ({ status: r.status, body: await r.text() }));
}

// ===== 主题 =====
function initTheme() {
  const saved = localStorage.getItem('gpt_theme') || 'dark';
  state.theme = saved;
  applyTheme();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  const toggle = document.getElementById('darkModeToggle');
  if (toggle) toggle.checked = state.theme === 'dark';
}

// 设置页开关(checkbox 驱动): 以开关的勾选状态为准
function toggleTheme() {
  const toggle = document.getElementById('darkModeToggle');
  if (toggle) state.theme = toggle.checked ? 'dark' : 'light';
  else state.theme = state.theme === 'light' ? 'dark' : 'light';
  safeSetItem('gpt_theme', state.theme);
  applyTheme();
}

// 顶栏按钮(纯切换, 不依赖设置页 checkbox 是否存在)
function cycleTheme() {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  safeSetItem('gpt_theme', state.theme);
  applyTheme();
  animateThemeIcon();
}
function animateThemeIcon() {
  const btn = document.getElementById('themeBtn');
  if (!btn) return;
  btn.classList.remove('spin');
  void btn.offsetWidth; // 强制重排以重启动画
  btn.classList.add('spin');
}

// ===== 状态清单（单一事实来源）=====
// 历史上"快照/重置漏字段"造成过 4 次真实缺陷:
//   · 批处理完全没有参数快照 → 历史记录成批处理结束时的值
//   · snapshotGenParams 漏视频参数 → 时长记成没生效过的数
//   · resetSessionImages 漏反推记忆 → 换配置后拿旧 prompt 当基线
//   · workspaceSnapshot 漏 6 组参数 → 切工作区后沿用上一个工作区的值
// 根因是每个函数都手写一份字段清单。这里把它们收成一份, 新增参数只改这里。
// (测试里有断言: snapshotGenParams() 的键必须与这两组清单严格一致)

/** 生成参数(顶层扁平字段, 直接同名读写) */
const GEN_PARAM_KEYS = [
  'size', 'quality', 'model', 'format', 'n', 'seed', 'style',
  'negativePrompt', 'background', 'moderation', 'inputFidelity', 'outputCompression',
  'userIdentifier',
];

/** 视频参数嵌在 state.video 里; 快照时用 videoXxx 作为键(历史记录沿用这套命名) */
const VIDEO_PARAM_MAP = { videoDuration: 'duration', videoRatio: 'ratio', videoFps: 'fps' };

/** 会话级状态: 换配置 / 换工作区后必须恢复出厂值 */
const SESSION_STATE_DEFAULTS = {
  references: () => [],
  maskB64: () => null,
  refImageB64: () => null,
  refImageName: () => null,
  refineSelected: () => [],
  lastGeneratePrompt: () => '',
  lastEditRefSavedPath: () => null,
  previewItem: () => null,
  lastReversePrompt: () => '',
  lastReverseRef: () => '',
};

/** 把一份参数快照写回 state(工作区切换 / 复用记录); 只覆盖快照里确实存在的键 */
function applyGenParams(p) {
  if (!p || typeof p !== 'object') return;
  GEN_PARAM_KEYS.forEach(function (k) {
    if (p[k] !== undefined) state[k] = p[k];
  });
  Object.keys(VIDEO_PARAM_MAP).forEach(function (snapKey) {
    const v = p[snapKey];
    if (v !== undefined) state.video[VIDEO_PARAM_MAP[snapKey]] = v;
  });
}

/** 会话状态恢复出厂(不负责重绘) */
function resetSessionState() {
  Object.keys(SESSION_STATE_DEFAULTS).forEach(function (k) {
    state[k] = SESSION_STATE_DEFAULTS[k]();
  });
}

// ===== Profile 管理（多 API 配置）=====
function loadProfiles() {
  const saved = localStorage.getItem('gpt_profiles');
  // 必须校验是数组: 若被写成对象, 下面的 .length 是 undefined, push/filter 会抛错,
  // 整个 DOMContentLoaded 中断 → 白屏
  if (saved) {
    try {
      const arr = JSON.parse(saved);
      state.profiles = Array.isArray(arr) ? arr : [];
    } catch { state.profiles = []; }
  }
  // 逐条规整: apiMode 是枚举(非法值会走错 API 分支), baseUrl/apiKey/model 必须是字符串
  // (数字/对象会让后续 .replace/.trim 直接抛错)
  state.profiles = state.profiles.filter(function (p) { return p && typeof p === 'object'; })
    .map(function (p) {
      return {
        ...p,
        name: typeof p.name === 'string' && p.name ? p.name : '配置',
        baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
        apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
        model: typeof p.model === 'string' && p.model ? p.model : 'gpt-image-1',
        apiMode: (p.apiMode === 'responses' || p.apiMode === 'images' || p.apiMode === 'chat') ? p.apiMode : 'responses',
        llmBaseUrl: typeof p.llmBaseUrl === 'string' ? p.llmBaseUrl : undefined,
        llmApiKey: typeof p.llmApiKey === 'string' ? p.llmApiKey : undefined,
        llmModel: typeof p.llmModel === 'string' ? p.llmModel : undefined,
        visionBaseUrl: typeof p.visionBaseUrl === 'string' ? p.visionBaseUrl : undefined,
        visionApiKey: typeof p.visionApiKey === 'string' ? p.visionApiKey : undefined,
        visionModel: typeof p.visionModel === 'string' ? p.visionModel : undefined,
      };
    });
  const _ap = parseInt(localStorage.getItem('gpt_activeProfile') || '0', 10);
  state.activeProfile = isNaN(_ap) || _ap < 0 ? 0 : _ap;
  // Migration from old single-config
  if (state.profiles.length === 0) {
    const oldUrl = localStorage.getItem('gpt_baseUrl');
    const oldKey = localStorage.getItem('gpt_apiKey');
    const oldModel = localStorage.getItem('gpt_model');
    state.profiles.push({
      name: '默认',
      baseUrl: oldUrl || 'https://api.openai.com',
      apiKey: oldKey || '',
      model: oldModel || 'gpt-image-1',
      apiMode: 'responses',
    });
    saveProfiles();
  }
  if (state.activeProfile >= state.profiles.length) state.activeProfile = 0;
}

function saveProfiles() {
  safeSetItem('gpt_profiles', JSON.stringify(state.profiles));
  safeSetItem('gpt_activeProfile', String(state.activeProfile));
}

function setApiMode(mode) {
  state.apiMode = mode;
  saveProfiles();
  syncCustomSelect('csApiMode', 'apiMode', mode);   // 同步下拉 label(否则一直显示旧模式)
  updateUrlPreview();
  showToast(mode === 'responses' ? '已切换为 Responses API'
    : (mode === 'chat' ? '已切换为 Chat Completions API' : '已切换为 Images API'));
}

// ===== 自定义下拉 =====
function toggleCustomSelect(btn) {
  const wrap = btn.closest('.cs-select');
  // 模型选择走全屏抽屉(页内下拉会被软键盘顶出可视区); 其它下拉维持原样
  if (wrap && wrap.id === 'csModel' && typeof wrap._onMenuOpen === 'function') {
    wrap._onMenuOpen();
    return;
  }
  document.querySelectorAll('.cs-select.open').forEach(el => {
    if (el !== wrap) el.classList.remove('open');
  });
  wrap.classList.toggle('open');
}

function pickCustomSelect(opt, type) {
  // 模型菜单在抽屉里时被移到 body 下, closest('.cs-select') 会返回 null → 用宿主兜底
  const wrap = opt.closest('.cs-select') || document.getElementById('csModel');
  if (!wrap) return;
  wrap.querySelectorAll('.cs-option').forEach(o => o.classList.remove('active'));
  opt.classList.add('active');
  const label = wrap.querySelector('.cs-label');
  const value = opt.dataset.value;
  // 不能用 textContent: 选项里含能力徽标与 ✓, 会拼成 "2.6-sunburst图生图✓"
  if (label) {
    label.textContent = type === 'model' ? modelLabelText(value) : opt.textContent.trim();
  }
  wrap.classList.remove('open');
  // commit=true: 用户已经做出选择, 打开抽屉的那次编辑要提交而不是回滚
  closeModelSheet(true);
  if (type === 'model') {
    jsLog('I', 'Model', '选择模型: ' + value + ', activeProfile=' + state.activeProfile);
    state.model = value;
    safeSetItem('gpt_model', value);
    saveProfiles();
    applyModelCapabilities();
    var drvSel = driverOf(state.modelMeta[value]);
    if (drvSel === 'mj_async') showToast('Midjourney 为异步任务模型，本项目不支持直接出图', 'warn');
    // 按模型自动切到正确的 API 形态: nano banana 走 chat、imagen 走 images、gpt-image 走 responses。
    // 不切的话用户选了 Gemini 模型却停在 responses 上, 请求必然打错端点。
    var _sug = suggestedApiMode(value);
    if (_sug && _sug !== state.apiMode) {
      state.apiMode = _sug;
      saveProfiles();
      syncCustomSelect('csApiMode', 'apiMode', _sug);
      updateUrlPreview();
      showToast('已自动切换为 ' + (_sug === 'chat' ? 'Chat Completions' : (_sug === 'images' ? 'Images' : 'Responses')) + ' API（该模型要求的端点）', 'ok');
    }
    jsLog('I', 'Model', '设置后 state.model=' + state.model + ' driver=' + drvSel);
  } else if (type === 'apiMode') {
    setApiMode(value);
  }
}

// 点击外部关闭下拉 (LLM/视觉模型已改为底部抽屉, 由抽屉自己的遮罩处理关闭)
document.addEventListener('click', (e) => {
  if (!e.target.closest('.cs-select')) {
    document.querySelectorAll('.cs-select.open').forEach(el => el.classList.remove('open'));
  }
});

// 同步自定义下拉显示 (加载设置时调用)
function syncCustomSelect(id, type, value) {
  const wrap = document.getElementById(id);
  if (!wrap) return;
  const label = wrap.querySelector('.cs-label');
  const options = wrap.querySelectorAll('.cs-option');
  options.forEach(o => o.classList.toggle('active', o.dataset.value === value));
  if (label && id === 'csModel') {
    label.textContent = modelLabelText(value);
  } else if (label) {
    // 非模型下拉(如 API 形态)也要同步 label: 原来只有 csModel 会更新,
    // apiMode 的 label 永远停在 HTML 里写死的"Responses API", 与实际模式不符(严重误导)
    const active = Array.prototype.find.call(options, function (o) { return o.dataset.value === value; });
    if (active) label.textContent = active.textContent.trim();
  }
  const trigger = wrap.querySelector('.cs-trigger');
  if (trigger) trigger.dataset.value = value;
}

// ===== 模型动态加载 (不硬编码) =====
// 从 API 拉取模型列表，渲染到指定下拉菜单
// 模型类型识别: 优先用中转元数据(model_type/tags), 缺省用 id 关键词
function isVideoModelMeta(m) {
  const hay = ((m.id || '') + '|' + (m.tags || '')).toLowerCase();
  return /视频|t2v|i2v|seedance|veo|kling|cogvideo|hailuo|wan2|viu|vidu|grok-imagine-video|happyhorse|pixverse|sora|video|首尾帧|参考生视频|图生视频|文生视频/.test(hay);
}
function isImageModelMeta(m) {
  const hay = ((m.id || '') + '|' + (m.tags || '')).toLowerCase();
  if (m.model_type === '图像') return true;
  return /image|img|gpt-image|dall-e|flux|seedream|imagen|nano-banana|t2i|i2i|wanx|wan2.*-image|cogview|sdxl|kolors|hunyuan-image|qwen-image|绘画|photo/.test(hay);
}
// 分类: image | video | other
function classifyModelMeta(m) {
  const mt = m.model_type || '';
  const hay = ((m.id || '') + '|' + (m.tags || '')).toLowerCase();
  if (mt === '对话' || mt === '检索') return 'other';
  if (mt === '图像') return 'image';
  if (mt === '音视频') {
    // 音频/实时语音优先排除, 其余(含视频特征)归视频
    if (/tts|speech|audio|transcribe|suno|music|音效|音频|实时|对话|realtime|voice/.test(hay)) return 'other';
    if (isVideoModelMeta(m)) return 'video';
    return 'video';
  }
  if (isVideoModelMeta(m)) return 'video';
  if (isImageModelMeta(m)) return 'image';
  return 'other';
}
// 端点协议 → 驱动名 (决定 请求端点/body/轮询 方式)
/** 按模型推断该用哪种 apiMode(依据实际端点能力, 不是猜):
 *  · new-api 的 ConvertImageRequest 只给 imagen* 放行 /v1/images/generations
 *  · Gemini 系(nano-banana / gemini-*-image) 走 /v1/chat/completions
 *  · OpenAI gpt-image 走 /v1/responses
 *  · 中转若给了端点标签(image-generation / openai-response / gemini) 则优先按标签
 * 返回 null 表示无法判断, 调用方保持用户当前选择。 */
function suggestedApiMode(id) {
  const meta = state.modelMeta[id] || {};
  const eps = ((meta.supported_endpoint_types || []).join('|')).toLowerCase();
  const tags = String(meta.tags || '').toLowerCase();
  const hay = (String(id || '') + '|' + eps + '|' + tags).toLowerCase();
  // 视频模型根本不读 apiMode(走 submitVideoTask), 先排除 —— 否则中转给 veo/sora/kling
  // 标了 openai-response/gemini 端点时, 会把该配置的 apiMode 改成 responses 并落盘,
  // 污染之后所有图像任务, 还会弹一条"已自动切换"的误导提示。
  if (/video|i2v|t2v|seedance|veo|sora|kling|wan|vidu|hailuo|pixverse|muse-video/i.test(hay)) return null;
  if (/image-generation/.test(eps)) return 'images';
  if (/openai-response/.test(eps)) return 'responses';
  if (/^imagen/i.test(id)) return 'images';
  if (/nano-banana|gemini[-_ .]*\d|gemini.*image|imagen.*image/i.test(hay)) return 'chat';
  if (/^gpt-image|dall-e|dall·e/i.test(hay)) return 'responses';
  if (/seedream|flux|qwen-image|qwen_image|wanx|cogview|sdxl|kolors|hunyuan-image|krea|z-image|midjourney|^mj/i.test(hay)) return 'images';
  // 端点标签里只有对话类协议 → chat; 但必须排除图像/视频, 否则会把视频模型误判
  if (/(^|\|)(openai|gemini|anthropic)(\||$)/.test(eps) && !/video|image|绘画|图像/i.test(hay)) return 'chat';
  return null;
}

function driverOf(m) {
  const s = ((m && m.supported_endpoint_types) || []).join(',');
  const id = ((m && m.id) || '');
  if (/OpenAI video format/.test(s)) return 'openai_video';
  if (/doubao/i.test(s)) return 'doubao_video';
  if (/hailuo/i.test(s)) return 'hailuo_video';
  if (/wan/i.test(s)) return 'wan_video';
  if (/vidu/i.test(s)) return 'vidu_video';
  if (/happyhorse/i.test(s)) return 'happyhorse_video';
  if (/kling|lip-sync|motion|digital|omni-video|extend|avatar|effects|custom-elements|multi-elements/i.test(s)) return 'kling_video';
  if (/grok|官方格式/.test(s)) return 'grok_video';
  if (/pix/i.test(s)) return 'pix_video';
  // 端点标签缺失/未收录时按 model id 兜底(实测中转站有 16 个视频模型 supported_endpoint_types 为空)
  if (/veo|sora/i.test(id)) return 'openai_video';
  if (/seedance/i.test(id)) return 'doubao_video';
  if (/kling/i.test(id)) return 'kling_video';
  if (/^wan/i.test(id)) return 'wan_video';
  if (/^vidu/i.test(id)) return 'vidu_video';
  if (/hailuo|happyhorse/i.test(id)) return 'happyhorse_video';
  if (/^pixverse/i.test(id)) return 'pix_video';
  if (/grok-imagine-video/i.test(id)) return 'grok_video';
  if (/muse-video/i.test(id)) return 'openai_video';
  // MJ: 元数据缺失时按 id 前缀识别(子命令全部以 mj_/mj- 开头)
  if (/^mj[_-]/i.test(id)) return 'mj_async';
  if (/image-generation|dall-e-3|images-generations/i.test(s)) return 'openai_images';
  if (/image-edit|OpenAI image edit/i.test(s)) return 'openai_image_edit';
  if (/gemini/i.test(s)) return 'gemini_image';
  if (/MJ/i.test(s)) return 'mj_async';
  if (/aigc-image|omni-image|openai-绘图/i.test(s)) return 'openai_images';
  return 'unknown';
}

// 从 API 拉取模型列表: 保留元数据, 分类后填充 imageModels/videoModels/modelMeta
async function fetchModels(baseUrl, apiKey, isCurrent) {
  if (!apiKey) return [];
  try {
    const resp = await apiRequest(apiUrl(baseUrl, '/models'), 'GET', {
      'Authorization': 'Bearer ' + apiKey,
    });
    const data = parseRespJSON(resp);
    if (resp.status === 200 && Array.isArray(data.data)) {
      const metas = data.data.map(m => ({
        id: m.id, model_type: m.model_type || '',
        supported_endpoint_types: m.supported_endpoint_types || [],
        tags: m.tags || '',
      })).filter(m => m.id);
      // 拉取期间用户可能已切换配置: 慢的旧响应不能覆盖新配置的模型列表/modelMeta,
      // 否则下拉里显示的是别家的模型, 选中后上游直接 404(model not found)
      if (typeof isCurrent === 'function' && !isCurrent()) return metas;
      const img = [], vid = [];
      metas.forEach(m => {
        const t = classifyModelMeta(m);
        state.modelMeta[m.id] = m;
        if (t === 'image') img.push(m.id);
        else if (t === 'video') vid.push(m.id);
      });
      state.imageModels = img;
      state.videoModels = vid;
      return metas;
    }
    // 非 200: 把状态码带出去, 调用方据此提示(原来静默返回 [], 用户只看到空列表)
    const err = new Error('模型列表获取失败 HTTP ' + resp.status);
    err.httpStatus = resp.status;
    throw err;
  } catch (e) {
    if (e && e.httpStatus) throw e;
    const err = new Error('模型列表请求失败: ' + (e && e.message ? e.message : '网络错误'));
    err.network = true;
    throw err;
  }
}

// ===== 模型家族 / 能力 =====
// 中转站常返回 100+ 个模型(实测 openlux 324 个, 其中图像 53 + 视频 51), 平铺列表无法使用。
// 按厂商家族分组 + 搜索 + 能力徽标, 让用户能快速定位"要 krea 还是 gpt-image"。
const MODEL_FAMILIES = [
  { key: 'gpt-image', label: 'GPT Image', re: /^gpt-image/i, desc: 'OpenAI 官方' },
  { key: 'mj', label: 'Midjourney', re: /^mj[_-]/, desc: 'MJ 子命令' },
  { key: 'gemini', label: 'Gemini / Nano Banana', re: /^(gemini|nano-banana)/i, desc: 'Google' },
  { key: 'seedream', label: 'Seedream (即梦)', re: /seedream/i, desc: '字节' },
  { key: 'qwen-image', label: 'Qwen Image', re: /^qwen-image/i, desc: '通义' },
  { key: 'flux', label: 'FLUX', re: /flux/i, desc: 'BFL' },
  { key: 'krea', label: 'Krea', re: /krea/i, desc: 'Krea' },
  { key: 'grok', label: 'Grok Imagine', re: /^grok-imagine/i, desc: 'xAI' },
  { key: 'seedance', label: 'Seedance (即梦)', re: /seedance/i, desc: '字节 视频' },
  { key: 'kling', label: 'Kling (可灵)', re: /^(kling|aigc-(image|video)-kling)/i, desc: '快手' },
  { key: 'veo', label: 'Veo', re: /^veo/i, desc: 'Google 视频' },
  { key: 'sora', label: 'Sora', re: /sora/i, desc: 'OpenAI 视频' },
  { key: 'wan', label: 'Wan (通义万相)', re: /^wan/i, desc: '通义 视频' },
  { key: 'vidu', label: 'Vidu', re: /^vidu/i, desc: '生数' },
  { key: 'hailuo', label: 'Hailuo (海螺)', re: /^(aigc-video-hailuo|hailuo|happyhorse)/i, desc: 'MiniMax' },
  { key: 'pixverse', label: 'PixVerse', re: /^pixverse/i, desc: '爱诗' },
  { key: 'muse', label: 'Muse', re: /^muse/i, desc: '' },
  { key: 'z-image', label: 'Z-Image', re: /^z-image/i, desc: '' },
];

/** 模型在触发器上显示的文案: 家族名 + 短名, 例 "GPT Image 2" / "Midjourney imagine"。
 *  绝不能用选项元素的 textContent —— 那里含能力徽标与 ✓。 */
function modelLabelText(id) {
  if (!id) return '选择模型';
  const fam = modelFamily(id);
  return fam.key === 'other' ? id : fam.label + ' ' + modelShortName(id, fam);
}

function modelFamily(id) {
  for (const f of MODEL_FAMILIES) if (f.re.test(id)) return f;
  return { key: 'other', label: '其他', desc: '' };
}

/** 能力徽标: 从 supported_endpoint_types / tags 推断用户关心的能力 */
function modelBadges(id) {
  const m = state.modelMeta[id] || {};
  const eps = (m.supported_endpoint_types || []).join('|');
  const tags = (m.tags || '');
  const out = [];
  const supportsEdit = /image.?edit|编辑|inpaint|edit/i.test(eps) || /mj_inpaint|mj_blend|kling-omni/.test(id);
  if (supportsEdit) out.push({ t: '图生图', k: 'edit' });
  if (/异步/.test(tags) || /MJ/.test(eps) || /异步/.test(eps)) out.push({ t: '异步', k: 'async' });
  if (/i2v|image2video/i.test(id) || /i2v/.test(id)) out.push({ t: '图生视频', k: 'i2v' });
  if (/t2v/i.test(id)) out.push({ t: '文生视频', k: 't2v' });
  if (/fast|flash|turbo|lite/i.test(id)) out.push({ t: '快', k: 'fast' });
  if (/pro|max|ultra/i.test(id)) out.push({ t: '旗舰', k: 'pro' });
  // 纯文生图: 明确标注, 避免用户上传参考图后才发现不支持(放最后, 不与其它徽标抢位)
  const isVideoish = /video|i2v|t2v|seedance|veo|sora|kling|wan|vidu|hailuo|pixverse/.test(eps + '|' + id);
  if (!supportsEdit && !isVideoish && /绘画|image/i.test(tags + '|' + eps)) {
    out.push({ t: '仅文生图', k: 'no-edit' });
  }
  return out.slice(0, 3);
}

/** 该模型是否无法在本项目直接使用(返回原因字符串, null 表示可用) */
function unsupportedReason(id) {
  const drv = driverOf(state.modelMeta[id] || { id: id });
  if (drv === 'mj_async') return 'MJ 异步任务，本项目不支持直接出图';
  return null;
}

/** 模型能力画像: 决定参数区显示哪些项。
 *  不同模型支持面差异很大 —— gpt-image 支持 quality/background/input_fidelity,
 *  MJ 是异步子命令, veo/seedance 只认固定比例, kling 支持首尾帧/续写。
 *  根据 supported_endpoint_types + tags + id 推断, 避免把不支持的参数发给上游报错。 */
function modelCapabilities(id) {
  const m = state.modelMeta[id] || {};
  const eps = ((m.supported_endpoint_types || []).join('|') + '|' + id).toLowerCase();
  const tags = (m.tags || '');
  const isVideo = state.taskType === 'video' ||
    /video|i2v|t2v|seedance|veo|sora|kling|wan|vidu|hailuo|pixverse|happyhorse/.test(eps);
  const cap = {
    isVideo: isVideo,
    // 尺寸: 只有 OpenAI 风格 images API 接受任意尺寸; 其余模型多只认比例
    // 正则与 driverOf() 对齐: 端点标签在不同中转上可能写成 image-generation / images-generations / dall-e-3
    flexibleSize: /image-generation|images-generations|dall-e-3|openai-绘图/.test(eps) && !/mj/.test(eps),
    quality: /gpt-image|image-generation|images-generations/.test(eps) && !/mj|doubao-seedream/i.test(id),
    background: /gpt-image/.test(eps),
    moderation: /gpt-image/.test(eps),
    inputFidelity: /gpt-image/.test(eps),
    outputCompression: /gpt-image/.test(eps),
    user: true,
    style: /dall/i.test(id),
    n: !/mj|gemini|veo|seedance|kling|wan|vidu|hailuo/i.test(id),
    async: /异步/.test(tags) || /mj/.test(eps),
    supportsEdit: /image.?edit|编辑|inpaint|openai-编辑/.test(eps),
    supportsI2V: /i2v|image2video|image to video|首尾帧|参考生视频|multi-image/i.test(eps + '|' + tags + '|' + id),
    supportsT2V: /t2v|text to video|文生视频/.test(eps + '|' + tags + '|' + id),
    audioGen: /audio|音效/.test(tags + '|' + (m.description || '')),
  };
  return cap;
}

/** 按当前模型能力调整参数区的显隐与可用性(用户不该看到对它无效的开关) */
function applyModelCapabilities() {
  const cap = modelCapabilities(state.model);
  const setHidden = (id, hidden) => {
    const el = document.getElementById(id);
    if (!el) return;
    const row = el.closest('.param-row');
    if (row) row.classList.toggle('hidden', !!hidden);
  };
  if (cap.isVideo) {
    // 视频: 只留比例/时长/帧率, 图生视频提示按模型是否支持 i2v/t2v 调整
    const hint = document.querySelector('#videoParams .param-row:last-child .input-hint');
    if (hint) {
      if (cap.supportsI2V) hint.textContent = '上传参考图：第1张为首帧，第2张为尾帧';
      else if (cap.supportsT2V) hint.textContent = '此模型为纯文生视频，参考图不会生效';
    }
  } else {
    setHidden('qualityGroup', !cap.quality);
    setHidden('bgGroup', !cap.background);
    setHidden('modGroup', !cap.moderation);
    setHidden('fidGroup', !cap.inputFidelity);
    setHidden('compressionInput', !cap.outputCompression);
    setHidden('nGroup', !cap.n);
    setHidden('styleGroup', !cap.style);
    // 尺寸: 非 OpenAI 风格模型不提供自由宽高输入(多数只认比例)
    const sizeRow = document.querySelector('#sizeBtns') ? document.querySelector('#sizeBtns').closest('.param-row') : null;
    if (sizeRow) sizeRow.classList.toggle('is-ratio-only', !cap.flexibleSize);
  }
  // 模型能力提示条: 让用户一眼知道这个模型能做什么
  const chip = document.getElementById('modelCapChip');
  if (chip) {
    const bs = modelBadges(state.model);
    const extra = [];
    // 徽标已覆盖"图生图/异步"等基础能力, 这里只补徽标没有的信息
    if (cap.isVideo && !cap.supportsI2V && cap.supportsT2V) extra.push('纯文生视频');
    if (cap.isVideo && cap.supportsI2V) extra.push('支持首尾帧');
    if (cap.audioGen) extra.push('带音效');
    // 去重: 徽标(图生图/异步/旗舰...)与能力项常有重叠, 否则会显示成"异步异步任务"
    const seen = new Set();
    const all = bs.map(b => b.t).concat(extra).filter(t => {
      if (!t || seen.has(t)) return false;
      seen.add(t);
      return true;
    });
    chip.innerHTML = all.length ? all.map(t => '<span class="cs-badge">' + escapeHtml(t) + '</span>').join('') : '';
    chip.classList.toggle('hidden', all.length === 0);
  }
}

/** 模型友好短名: 去掉家族前缀保留可区分部分 (gpt-image-2.6-sunburst → 2.6-sunburst) */
function modelShortName(id, fam) {
  if (fam.key === 'other') return id;
  // 家族正则在 id 中间也可能命中(doubao-seedream-3 / bytedance-seedream),
  // 朴素剥除会留下 "doubao--3" / "bytedance-" 这种残缺串 → 剥除后折叠并清理首尾分隔符
  let stripped = id.replace(fam.re, '')
    .replace(/[_-]{2,}/g, '-')      // 折叠连续分隔符
    .replace(/^[\s_-]+|[\s_-]+$/g, ''); // 去首尾残留
  // 剥离后太短(gpt-image-1 → "1" / veo_3_1 → "3_1")会失去辨识度 → 保留完整 id
  return stripped.length >= 3 ? stripped : id;
}

/** 渲染模型选择菜单: 搜索框 + 按家族分组 + 能力徽标; 只渲染当前分类(图像/视频) */
function renderImageModelMenu() {
  const menu = document.getElementById('csModelMenu');
  if (!menu) return;
  // 重渲染会清空 menu 内容: 若此时抽屉开着, 已捕获的 input/listEl 会脱离 DOM。
  // 先收起抽屉, 渲染完由用户再次打开(或调用方显式重开)。
  if (typeof _modelSheet !== 'undefined' && _modelSheet && _modelSheet.classList.contains('open')) {
    closeModelSheet();
  }
  const wrap = document.getElementById('csModel');
  const label = wrap && wrap.querySelector('.cs-label');
  const models = state.taskType === 'video' ? state.videoModels : state.imageModels;
  if (models.length === 0) {
    menu.innerHTML = '<div class="cs-empty">暂未加载到模型，请检查 API 配置</div>';
    if (label) label.textContent = '选择模型';
    // 模型列表异步加载中时点触发器: 给出可点击的重试入口, 否则用户只会看到一个空下拉。
    // 这个分支原来把抽屉结构(✕/遮罩关闭)整个换成手写 HTML, 点 ✕ 没有任何反应,
    // 全屏遮罩于是无法关闭 —— 统一走 openModelSheet, 只换 body 内容。
    wrap._onMenuOpen = () => {
      const body = document.createElement('div');
      body.innerHTML = '<div class="cs-empty">' + (state.apiKey
        ? '正在加载模型列表…<div class="cs-empty-alt"><button class="btn-sm btn-accent" type="button" id="csReload">重新加载</button></div>'
        : '尚未配置 API Key') + '</div>';
      openModelSheet(null, null, () => {}, null);
      const host = document.getElementById('modelSheetBody');
      if (host) host.appendChild(body);
      const rb = body.querySelector('#csReload');
      if (rb) rb.onclick = () => { closeModelSheet(); loadImageModels(); };
    };
    return;
  }
  // 当前模型不在本分类列表里(如从图像切到视频) → 回落到第一个, 避免显示不存在的模型
  if (!models.includes(state.model)) {
    state.model = models[0];
    if (label) label.textContent = modelLabelText(models[0]);
  }

  // 分组: 家族 → [ids]
  const groups = new Map();
  models.forEach(id => {
    const fam = modelFamily(id);
    if (!groups.has(fam.key)) groups.set(fam.key, { fam: fam, ids: [] });
    groups.get(fam.key).ids.push(id);
  });
  // 组的显示顺序跟随 MODEL_FAMILIES 声明顺序, 其他排最后
  const orderedKeys = MODEL_FAMILIES.map(f => f.key).filter(k => groups.has(k));
  if (groups.has('other')) orderedKeys.push('other');

  menu.innerHTML = '';
  // 搜索框(模型多时必需)
  const searchWrap = document.createElement('div');
  searchWrap.className = 'cs-search';
  searchWrap.innerHTML = '<input type="text" class="cs-search-input" placeholder="搜索模型…" autocomplete="off" spellcheck="false">';
  menu.appendChild(searchWrap);
  const input = searchWrap.querySelector('input');

  const listEl = document.createElement('div');
  listEl.className = 'cs-list';
  menu.appendChild(listEl);

  const renderList = (q) => {
    listEl.innerHTML = '';
    const query = (q || '').trim().toLowerCase();
    let shown = 0;
    orderedKeys.forEach(key => {
      const g = groups.get(key);
      const ids = query
        ? g.ids.filter(id => id.toLowerCase().includes(query) || (state.modelMeta[id] && (state.modelMeta[id].description || '').toLowerCase().includes(query)))
        : g.ids;
      if (!ids.length) return;
      shown += ids.length;
      const head = document.createElement('div');
      head.className = 'cs-group-head';
      head.innerHTML = '<span>' + escapeHtml(g.fam.label) + '</span>' +
        (g.fam.desc ? '<span class="cs-group-desc">' + escapeHtml(g.fam.desc) + '</span>' : '') +
        '<span class="cs-group-count">' + ids.length + '</span>';
      listEl.appendChild(head);
      ids.forEach(id => {
        const active = id === state.model;
        const btn = document.createElement('button');
        const un = unsupportedReason(id);
        btn.className = 'cs-option' + (active ? ' active' : '') + (un ? ' unsupported' : '');
        btn.dataset.value = id;
        const badges = modelBadges(id).map(b => '<span class="cs-badge cs-badge-' + b.k + '">' + b.t + '</span>').join('');
        btn.innerHTML = '<span class="cs-opt-name">' + escapeHtml(modelShortName(id, g.fam)) + '</span>' + badges +
          (un ? '<span class="cs-badge cs-badge-no">不支持</span>' : '') +
          '<span class="cs-opt-check">' + (active ? '✓' : '') + '</span>';
        btn.title = (un ? un + '\n' : '') + id + (state.modelMeta[id] && state.modelMeta[id].description ? '\n' + state.modelMeta[id].description : '');
        btn.onclick = () => pickCustomSelect(btn, 'model');
        listEl.appendChild(btn);
      });
    });
    if (!shown) {
      // 提示用户可能搜的是另一类模型(例如在图像分类里搜视频模型), 给一键切换入口
      const other = state.taskType === 'video' ? state.imageModels : state.videoModels;
      const otherName = state.taskType === 'video' ? '图像' : '视频';
      const inOther = query && other.some(id => id.toLowerCase().includes(query));
      listEl.innerHTML = '<div class="cs-empty">没有匹配「' + escapeHtml(q) + '」的模型' +
        (inOther ? '<div class="cs-empty-alt"><button class="btn-sm btn-accent" type="button" id="csAltSwitch">在' + otherName + '模型中找到，去切换</button></div>' : '') +
        '</div>';
      const alt = listEl.querySelector('#csAltSwitch');
      if (alt) alt.onclick = () => {
        closeModelSheet();
        setTaskType(state.taskType === 'video' ? 'image' : 'video');
        // setTaskType 会重建菜单闭包, 这里重新走一遍完整的菜单渲染与抽屉打开
        setTimeout(() => { renderImageModelMenu(); const w = document.getElementById('csModel'); if (w && w._onMenuOpen) w._onMenuOpen(); }, 120);
      };
    }
  };
  renderList('');
  // 防抖: 中转站常有 300+ 模型, renderList 会整段重建分组 DOM, 每敲一个字符都重建很卡
  let _mlTimer = null;
  input.addEventListener('input', () => {
    clearTimeout(_mlTimer);
    const v = input.value;
    _mlTimer = setTimeout(() => renderList(v), 120);
  });

  applyModelCapabilities();
  // 打开为全屏抽屉: 页内 absolute 下拉在键盘弹出时会被整块顶出可视区(实测完全不可用),
  // 且上百个模型需要更大的展示空间。
  wrap._onMenuOpen = () => openModelSheet(menu, input, renderList, listEl);
}

/** 把模型菜单以底部全屏抽屉呈现: 键盘弹出、上百模型、滚动都天然可用。
 *  抽屉关闭时把菜单节点放回原来的 cs-select 内(节点复用, 不重建)。 */
let _modelSheet = null;
/** 抽屉的关闭回调: 抽屉可能遮住别的弹层(设置页的输入对话框就在它下面,
 *  抽屉 z-index 600 > 对话框 400), 不明来源地关闭会把用户正在编辑的内容一起带走。
 *  这里登记"因关闭抽屉而必须回滚"的动作, 由 closeModelSheet 统一执行。 */
let _sheetOnClose = null;

function openModelSheet(menu, input, renderList, listEl, onClose) {
  if (!_modelSheet) {
    // 不用 innerHTML 拼结构: 标签少写一个 "/" 会让后续节点全部沉进按钮里,
    // 表现就是"点 ✕ 没反应"(点到了内层 div 而非按钮), 且全屏遮罩把界面卡死。
    const sheet = document.createElement('div');
    sheet.className = 'model-sheet-mask';
    const card = document.createElement('div');
    card.className = 'model-sheet';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    const head = document.createElement('div');
    head.className = 'model-sheet-head';
    const title = document.createElement('span');
    title.className = 'model-sheet-title';
    title.textContent = '选择模型';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'model-sheet-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '✕';
    head.appendChild(title);
    head.appendChild(closeBtn);
    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'model-sheet-body';
    bodyWrap.id = 'modelSheetBody';
    card.appendChild(head);
    card.appendChild(bodyWrap);
    sheet.appendChild(card);
    document.body.appendChild(sheet);
    _modelSheet = sheet;
    // 点遮罩关闭; 点卡片内部不关
    sheet.addEventListener('click', e => { if (e.target === sheet) closeModelSheet(); });
    closeBtn.addEventListener('click', closeModelSheet);
  }
  _sheetOnClose = (typeof onClose === 'function') ? onClose : null;
  const body = _modelSheet.querySelector('#modelSheetBody');
  body.innerHTML = '';
  if (menu) body.appendChild(menu);   // 菜单节点移入抽屉
  _modelSheet.classList.add('open');
  document.body.classList.add('model-sheet-open');
  // input/listEl 可能为 null(空列表占位场景)或已脱离 DOM(重入重建), 全部守卫
  if (input && input.isConnected !== false) { try { input.value = ''; } catch (e) {} }
  if (typeof renderList === 'function') renderList('');
  setTimeout(() => {
    if (input && document.contains(input)) { try { input.focus(); } catch (e) {} }
    const act = listEl && listEl.isConnected ? listEl.querySelector('.cs-option.active') : null;
    if (act) { try { act.scrollIntoView({ block: 'center' }); } catch (e) {} }
  }, 60);
}
function closeModelSheet(commit) {
  if (!_modelSheet) return;
  _modelSheet.classList.remove('open');
  document.body.classList.remove('model-sheet-open');
  // 菜单节点放回原下拉容器(下次仍复用)
  const menu = _modelSheet.querySelector('.cs-menu');
  if (menu) {
    const host = document.getElementById('csModel');
    if (host) host.appendChild(menu);
  }
  // 抽屉是关掉了, 但"打开它的那次操作"可能留下了未提交的状态(设置页的编辑对话框):
  // 不 commit 就必须回滚, 否则输入框停在一个永远不会提交的对话框里, 下次点同一项还是它。
  const rollback = _sheetOnClose;
  _sheetOnClose = null;
  if (!commit && rollback) { try { rollback(); } catch (e) { jsLog('E', 'Model', '抽屉回滚失败: ' + e.message); } }
}

// 加载图像模型 (图像 API)
async function loadImageModels() {
  const key = (state.baseUrl || '') + '|' + (state.apiKey || '');
  // 配置未变且已加载 → 不重复网络请求, 只渲染(避免切 tab 每次都拉 /v1/models 造成延迟)
  if (key === state._modelsKey && state.imageModels && (state.imageModels.length || state.videoModels.length)) {
    ensureModelUsable();
    renderImageModelMenu();
    syncCustomSelect('csModel', 'model', state.model);
    return;
  }
  state._modelsKey = key;
  const stillCurrent = function () {
    return ((state.baseUrl || '') + '|' + (state.apiKey || '')) === key;
  };
  try {
    await fetchModels(state.baseUrl, state.apiKey, stillCurrent);
  } catch (e) {
    // 失败必须清掉缓存键: 否则 key 已记录, 下次进入直接走缓存分支, 永远停在一个空/旧的列表上。
    // 但只有"当前配置"的失败才清 —— 旧配置的失败不能把新配置刚记下的 key 抹掉。
    if (stillCurrent()) {
      state._modelsKey = '';
      showToast(formatErr(e) || '模型列表获取失败', 'error');
    }
  }
  ensureModelUsable();
  renderImageModelMenu();
  syncCustomSelect('csModel', 'model', state.model);
}

/**
 * 保证 state.model 在当前配置的模型列表里; 不在就回落到同类第一个。
 * 切换配置后 p.model 仍是旧配置的模型名, 直接发出去上游会 404(model not found),
 * 而错误信息常常只说"模型不存在", 用户不会想到是配置切换导致的。
 */
function ensureModelUsable() {
  const list = state.taskType === 'video' ? state.videoModels : state.imageModels;
  if (!list || !list.length) return;          // 列表为空(getModels 失败)时不动, 保留用户手填的模型
  if (list.indexOf(state.model) >= 0) return;
  const old = state.model;
  state.model = list[0];
  saveProfiles();                              // 回落结果要持久化, 否则重载后仍指向不存在的模型
  jsLog('W', 'Model', '模型 ' + old + ' 不在当前配置的列表中, 已回落为 ' + state.model);
}

// ==== LLM / 视觉模型列表: 与图像模型共用同一个底部抽屉 ====
// 原来用的是页内绝对定位 .llm-menu: 软键盘一弹就把列表顶出可视区, 上百个模型挤在
// 200px 高的框里。改成抽屉后还有个更重要的好处 —— 手动输入能叠在抽屉之上,
// 用户在对话框里改完立刻看到探测结果, 而不是"填完就直接关掉对话框、什么都没发生"。

/** 探测失败的原因文案。原来失败被静默吞掉, 用户只看到"未探测到模型",
 *  永远不知道是没填 Key、Key 错了、还是中转站根本没这个端点。 */
function probeResultText(list, apiKey, label) {
  if (!apiKey) return '尚未配置 ' + label + ' API Key';
  if (list && list.length) return null;
  return '未探测到模型 · 检查 Base URL / API Key 后点「重新探测」';
}

function fillSheetBody(html) {
  const host = document.getElementById('modelSheetBody');
  if (!host) return null;
  // 先清空: render() 会被调用多次(打开时、探测中、探测完成、失败重试),
  // 只 append 会叠加出 3 份重复列表 —— 真机上表现为同一个模型出现三次、提示语重复。
  host.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'sheet-empty';
  box.innerHTML = html;
  host.appendChild(box);
  return box;
}

/** LLM / 视觉模型列表的抽屉内容。getList 每次读取最新列表(探测完成后重渲染要用)。 */
function openSimpleModelSheet(o) {
  const render = () => {
    const list = o.getList() || [];
    const tip = probeResultText(list, o.getKey(), o.label);
    const parts = [];
    parts.push('<button class="sheet-row sheet-row-manual" type="button" data-act="manual">✎ 手动输入模型…</button>');
    if (o.loading) {
      parts.push('<div class="sheet-tip">正在探测模型…</div>');
    } else if (tip) {
      parts.push('<div class="sheet-tip">' + escapeHtml(tip) + '</div>' +
        (o.getKey() ? '<div class="sheet-tip-actions"><button class="btn-sm btn-accent" type="button" data-act="reload">重新探测</button></div>' : ''));
    } else {
      list.forEach(id => {
        parts.push('<button class="sheet-row' + (id === o.getValue() ? ' active' : '') + '" type="button" data-id="' +
          escapeHtml(id) + '"><span class="sheet-row-name">' + escapeHtml(id) + '</span>' +
          (id === o.getValue() ? '<span class="sheet-row-check">✓</span>' : '') + '</button>');
      });
    }
    const box = fillSheetBody(parts.join(''));
    if (!box) return;
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.act === 'manual') { closeModelSheet(); o.onManual(); return; }
      if (btn.dataset.act === 'reload') {
        o.loading = true;
        render();
        o.reload().then(() => { o.loading = false; if (_modelSheet && _modelSheet.classList.contains('open')) render(); });
        return;
      }
      if (btn.dataset.id) { closeModelSheet(true); endEditDialog(); o.onPick(btn.dataset.id); render(); }
    });
  };
  // 抽屉从"设置项编辑对话框"里打开时要收尾: 选中模型 / 关掉抽屉都结束这次编辑,
  // 否则底下的输入框会一直留在屏幕上, 用户以为还没保存完。
  openModelSheet(null, null, () => {}, null, endEditDialog);
  render();
  // 没配 Key 时没什么可探测的, 别再发一次必然失败的请求
  if (o.loading || !o.getKey() || (o.getList() || []).length) return;
  o.loading = true;
  render();
  o.reload().then(() => { o.loading = false; if (_modelSheet && _modelSheet.classList.contains('open')) render(); });
}

function openLlmModelSheet() {
  openSimpleModelSheet({
    label: 'LLM',
    getList: () => state.llmModels,
    getKey: () => state.llmApiKey,
    getValue: () => state.llmModel,
    reload: loadLlmModels,
    onPick: (id) => { setLlmConfig('model', id); showToast('LLM 模型: ' + id); },
    onManual: () => editLlmField('model'),
    loading: false,
  });
}

function openVisionModelSheet() {
  openSimpleModelSheet({
    label: '视觉模型',
    getList: () => state.visionModels,
    getKey: () => state.visionApiKey,
    getValue: () => state.visionModel,
    reload: loadVisionModels,
    onPick: (id) => { setVisionField('model', id); showToast('视觉模型: ' + id); },
    onManual: () => editVisionField('model'),
    loading: false,
  });
}

// HTML 里的 onclick 入口(旧的"页内下拉"名称保留, 行为已改为打开底部抽屉)
function toggleLlmModelMenu() { openLlmModelSheet(); }
function toggleVisionModelMenu() { openVisionModelSheet(); }

// 加载 LLM 模型 (LLM API)
async function loadLlmModels() {
  const llmKey = (state.llmBaseUrl || '') + '|' + (state.llmApiKey || '');
  const llmCurrent = function () {
    return ((state.llmBaseUrl || '') + '|' + (state.llmApiKey || '')) === llmKey;
  };
  try {
    const metas = await fetchModels(state.llmBaseUrl, state.llmApiKey, llmCurrent);
    if (!llmCurrent()) return;   // 过期响应: 别覆盖新配置的列表
    state.llmModels = metas;
  } catch (e) {
    // 失败原因必须留下来: 抽屉据此显示"HTTP 401 / 网络错误", 而不是一句"未探测到模型"
    if (llmCurrent()) { state.llmModels = []; state.llmModelsError = (e && e.message) || '探测失败'; }
    try { jsLog('W', 'Llm', 'LLM 模型加载失败: ' + (e && e.message)); } catch (_) {}
  }
}


// ===== 视觉模型 (自动探测) =====
async function loadVisionModels() {
  const visKey = (state.visionBaseUrl || '') + '|' + (state.visionApiKey || '');
  const visCurrent = function () {
    return ((state.visionBaseUrl || '') + '|' + (state.visionApiKey || '')) === visKey;
  };
  try {
    const metas = await fetchModels(state.visionBaseUrl, state.visionApiKey, visCurrent);
    if (!visCurrent()) return;
    state.visionModels = metas;
  } catch (e) {
    if (visCurrent()) { state.visionModels = []; state.visionModelsError = (e && e.message) || '探测失败'; }
    try { jsLog('W', 'Vision', '视觉模型加载失败: ' + (e && e.message)); } catch (_) {}
  }
}

// 设置视觉字段(统一) — 复用 editVisionField 内部逻辑
function setVisionField(field, value) {
  if (field === 'baseUrl') state.visionBaseUrl = value;
  else if (field === 'apiKey') state.visionApiKey = value;
  else state.visionModel = value;
  saveProfiles();
  renderLlmConfig();
}


/** 重置与"当前会话"绑定的图像状态。
 *  切换/新建 API 配置时必须清空: 否则上家配置挂载的参考图会被带进新 baseUrl 的请求
 *  (跨配置数据串号, 且用户以为已经切干净)。 */
function resetSessionImages() {
  resetSessionState();   // 字段清单见 SESSION_STATE_DEFAULTS
  if (typeof renderRefList === 'function') renderRefList();
}

/** profile 变更后需要刷新的全部"按配置隔离"的 UI 与数据(三个模型列表 + 配置展示) */
function refreshProfileScopedUI() {
  renderLlmConfig();
  // modelMeta 是全局累积的模型元数据(model_type/driver 分类依据); 不同配置的同名模型
  // 类型可能不同, 不清空会让新配置沿用旧配置的 driver 判定 → 发错请求格式
  state.modelMeta = {};
  loadImageModels();
  loadLlmModels();
  loadVisionModels();
}

function switchProfile(idx) {
  // 防御: 传进来的索引可能已被删除/越界, 否则下面 state.profiles[idx].name 会抛 TypeError 中断切换
  if (!state.profiles[idx]) return;
  state.activeProfile = idx;
  saveProfiles();
  loadSettings();
  resetSessionImages();
  renderProfileList();
  updateApiStatus();
  showToast('已切换: ' + state.profiles[idx].name);
  // 三个模型列表都随 profile 走: 只刷图像模型会让 LLM/视觉下拉保留上一个配置的模型,
  // 用户选中后请求打到不匹配的 key 上(反推/焚决生成直接失败)
  refreshProfileScopedUI();
}

function addProfile() {
  const MAX_PROFILES = 8;   // 无上限会让 localStorage 无界增长, 设置页也无限变长
  if (state.profiles.length >= MAX_PROFILES) {
    showToast('最多 ' + MAX_PROFILES + ' 个配置，请先删除一个', 'warn');
    return;
  }
  showInputDialog('配置名称', '配置 ' + (state.profiles.length + 1), '输入配置名称', (name) => {
    if (!name) return;
    const cleanName = String(name).trim().slice(0, 40);   // 限长, 避免超长名字撑坏列表布局
    if (!cleanName) return;
    state.profiles.push({ name: cleanName, baseUrl: 'https://api.openai.com', apiKey: '', model: 'gpt-image-1', apiMode: 'responses' });
    state.activeProfile = state.profiles.length - 1;
    saveProfiles();
    loadSettings();
    resetSessionImages();
    renderProfileList();
    refreshProfileScopedUI();   // 新配置的模型列表必须重新探测(否则沿用上一个配置的)
    showToast('配置已添加');
  });
}

function deleteProfile(idx) {
  if (state.profiles.length <= 1) { showToast('至少保留一个配置', 'error'); return; }
  const activeBefore = state.activeProfile;
  showConfirmDialog('删除配置', '确定删除配置 "' + state.profiles[idx].name + '"？此操作不可撤销。', () => {
    state.profiles.splice(idx, 1);
    // 索引修正: 删掉的在当前激活之前 → 激活索引要 -1(否则会指向错误的配置);
    // 删掉的就是激活 → 落到同一个位置(或最后一个)
    if (idx < state.activeProfile) state.activeProfile -= 1;
    else if (idx === state.activeProfile) state.activeProfile = Math.min(state.activeProfile, state.profiles.length - 1);
    if (state.activeProfile < 0) state.activeProfile = 0;
    saveProfiles();
    loadSettings();
    renderProfileList();
    updateApiStatus();
    // 删掉的是当前激活时, 语义等同切换配置: 上一个配置的会话图/模型列表不能继续用
    if (idx === activeBefore) {
      resetSessionImages();
      refreshProfileScopedUI();
    }
  });
}

function renameProfile(idx) {
  showInputDialog('重命名配置', state.profiles[idx].name, '输入新名称', (name) => {
    if (!name) return;
    state.profiles[idx].name = name;
    saveProfiles();
    renderProfileList();
  });
}

function renderProfileList() {
  const c = document.getElementById('profileList');
  if (!c) return;
  c.innerHTML = '';
  state.profiles.forEach(function(p, i) {
    const div = document.createElement('div');
    div.className = 'profile-item' + (i === state.activeProfile ? ' active' : '');
    const hasKey = !!(p.apiKey && String(p.apiKey).trim());
    div.innerHTML = '<span class="profile-name">' + escapeHtml(p.name) + '</span>'
      + '<span class="profile-url">' + escapeHtml(p.baseUrl) + '</span>'
      // 显示是否已配置 Key: 多个配置时不看这个就分不清哪个能用
      + (hasKey ? '<span class="profile-key-ok" title="已配置 API Key">●</span>'
                : '<span class="profile-key-missing" title="未配置 API Key">!</span>')
      + '<div class="profile-actions">'
      + '<button class="icon-btn-sm" onclick="event.stopPropagation();renameProfile(' + i + ')" title="重命名"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>'
      + '<button class="icon-btn-sm" onclick="event.stopPropagation();deleteProfile(' + i + ')" title="删除" style="color:var(--error)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>'
      + '</div>';
    // 整行可切换: 样式上早就是 cursor:pointer + hover 高亮, 但只有名字绑了 onclick,
    // 点 URL/空白处无反应(误导)。操作按钮已 stopPropagation。
    if (i !== state.activeProfile) div.onclick = function () { switchProfile(i); };
    c.appendChild(div);
  });
}

// ===== 设置 =====
// 枚举白名单: 存量数据(旧版本/手工改/迁移错误)里的非法值会原样发给上游,
// 表现为 400 或"参数被忽略"(例如 format='jpg' 上游不认, 静默按 png 返回)
const ENUM_QUALITY = ['auto', 'low', 'medium', 'high'];
const ENUM_FORMAT = ['png', 'jpeg', 'webp'];
const ENUM_STYLE = ['', 'vivid', 'natural', 'anime', 'watercolor', 'oil-painting', '3d-render'];
const ENUM_BG = ['auto', 'opaque', 'transparent'];
const ENUM_MOD = ['auto', 'low'];
const ENUM_FID = ['auto', 'low', 'high'];

function pickEnum(val, allowed, fallback) {
  return allowed.indexOf(val) >= 0 ? val : fallback;
}

/**
 * 数据层: 只负责 localStorage → state(含类型收敛、条目校验、旧键迁移), 不渲染任何 UI。
 * 与 renderSettingsUI() 分离后, 可以单独断言"存了脏数据时 state 被规整成什么"。
 */
function loadPersistedSettings() {
  loadProfiles();

  const _sizeRaw = localStorage.getItem('gpt_size') || '1024x1024';
  state.size = /^\d{1,4}x\d{1,4}$/.test(_sizeRaw) ? _sizeRaw : '1024x1024';
  state.quality = pickEnum(localStorage.getItem('gpt_quality') || 'medium', ENUM_QUALITY, 'medium');
  state.format = pickEnum(localStorage.getItem('gpt_format') || 'png', ENUM_FORMAT, 'png');
  // n 只应有 1/2/4(UI 只有这三个按钮), 但 localStorage 可能被旧版本或手工改污染:
  // 一旦读到 100 就会一次性发起 100 次计费请求 —— 这里收敛到最近一级
  const _savedN = parseInt(localStorage.getItem('gpt_n') || '1', 10);
  state.n = [1, 2, 4].indexOf(_savedN) >= 0 ? _savedN : 1;
  state.seed = localStorage.getItem('gpt_seed') || '';
  state.negativePrompt = localStorage.getItem('gpt_negPrompt') || '';
  state.style = pickEnum(localStorage.getItem('gpt_style') || '', ENUM_STYLE, '');
  state.background = pickEnum(localStorage.getItem('gpt_background') || 'auto', ENUM_BG, 'auto');
  state.moderation = pickEnum(localStorage.getItem('gpt_moderation') || 'auto', ENUM_MOD, 'auto');
  state.inputFidelity = pickEnum(localStorage.getItem('gpt_inputFidelity') || 'auto', ENUM_FID, 'auto');
  // 压缩率必须是 0~100 的整数串, 非法值一律清空(不传该参数)
  const _compRaw = localStorage.getItem('gpt_outputCompression') || '';
  const _compN = parseInt(_compRaw, 10);
  state.outputCompression = (_compRaw !== '' && !isNaN(_compN)) ? String(Math.max(0, Math.min(100, _compN))) : '';
  state.userIdentifier = localStorage.getItem('gpt_userIdentifier') || '';

  // 裸 JSON.parse 遇到损坏数据会抛错并中断整个 DOMContentLoaded → 白屏, 统一兜底;
  // 条目级校验: 数组类型对不代表条目合法, null/缺字段会在 render* 里直接抛错
  state.customSizes = safeParseJSON('gpt_customSizes', []).filter(function (s) {
    return s && typeof s === 'object' && isFinite(s.w) && isFinite(s.h) && s.w > 0 && s.h > 0;
  }).map(function (s) {
    return { w: Number(s.w), h: Number(s.h), ratio: typeof s.ratio === 'string' && s.ratio ? s.ratio : (s.w + 'x' + s.h) };
  });
  // 条目级校验: 不只是"是对象且 name 是字符串"—— size/quality/model/style 都会被
  // 拼进 innerHTML, 非字符串值(对象/数组)会让渲染层拿到意外内容, 这里统一拍平成字符串
  state.presets = safeParseJSON('gpt_presets', []).filter(function (p) {
    return p && typeof p === 'object' && typeof p.name === 'string';
  }).map(function (p) {
    const str = function (v) { return (typeof v === 'string' || typeof v === 'number') ? String(v) : ''; };
    return Object.assign({}, p, {
      size: str(p.size), quality: str(p.quality), model: str(p.model), style: str(p.style),
    });
  });
  state.promptHistory = safeParseJSON('gpt_promptHistory', []).filter(function (p) {
    return typeof p === 'string' && p;
  });
  state.aiPresetPrompt = localStorage.getItem('gpt_aiPresetPrompt') || '';
  state.aiOptimizePrompt = localStorage.getItem('gpt_aiOptimizePrompt') || '';
  state.reversePresetPrompt = localStorage.getItem('gpt_reversePresetPrompt') || '';
  state.reversePresetMode = localStorage.getItem('gpt_reversePresetMode') || 'detail';
  state.posePresetPrompt = localStorage.getItem('gpt_posePresetPrompt') || '';
  // 收藏类数组同理: 必须是数组, 且元素类型要对(否则 includes/indexOf 比较会莫名失效)
  state.favPrompts = parseArray('gpt_favPrompts').filter(function (x) { return typeof x === 'string'; });
  state.promptFavOnly = localStorage.getItem('gpt_promptFavOnly') === '1';
  state.favHistory = parseArray('gpt_favHistory').filter(function (x) { return typeof x === 'number' || typeof x === 'string'; });
  state.favPromptHistory = parseArray('gpt_favPromptHistory').filter(function (x) { return typeof x === 'string'; });

  // 参数策略: 兼容旧版全局键, 一次性迁移到当前 profile
  try {
    const legacyPolicy = localStorage.getItem('gpt_requestPolicy');
    if (legacyPolicy != null) {
      if (!state.profiles[state.activeProfile]?.requestPolicy) state.requestPolicy = legacyPolicy;
      localStorage.removeItem('gpt_requestPolicy');
      saveProfiles();
    }
  } catch (e) {}
  // 视频端点: 同样的旧全局键迁移
  try {
    const legacyVep = localStorage.getItem('gpt_videoEndpoint');
    if (legacyVep != null) {
      if (!state.videoEndpoint) state.videoEndpoint = legacyVep;
      localStorage.removeItem('gpt_videoEndpoint');
      saveProfiles();
    }
  } catch (e) {}

  // 工作区: 必须过滤畸形条目, 否则下面 .some(w => w.id) 遇到 null 会 TypeError → 白屏
  try {
    var ws = JSON.parse(localStorage.getItem('gpt_workspaces') || 'null');
    if (Array.isArray(ws)) {
      var cleanWs = ws.filter(function (w) { return w && typeof w === 'object' && typeof w.id === 'string' && w.id; })
        .map(function (w) { return { id: w.id, name: typeof w.name === 'string' && w.name ? w.name : '工作区', snapshot: (w.snapshot && typeof w.snapshot === 'object') ? w.snapshot : null }; });
      if (cleanWs.length) state.workspaces = cleanWs;
    }
  } catch { /* 忽略 */ }
  state.activeWorkspaceId = localStorage.getItem('gpt_activeWorkspace') || 'w0';
  if (!state.workspaces.some(function(w) { return w.id === state.activeWorkspaceId; })) {
    state.activeWorkspaceId = state.workspaces.length ? state.workspaces[0].id : (state.workspaces.push({id:'w0',name:'默认'}), 'w0');
    // 回落结果要写回: 否则每次启动都重复走一遍失败匹配, 且用户永远不知道自己的工作区被换掉了
    try { localStorage.setItem('gpt_activeWorkspace', state.activeWorkspaceId); } catch (e) {}
  }

  // 历史瘦身(一次性): 旧记录可能把整张图的 b64 存在 localStorage 里, 已落盘的直接删 b64,
  // 否则几条历史就能把 5MB 配额塞满, 之后所有保存都会静默失败
  try {
    const raw = localStorage.getItem('gpt_history');
    if (raw && raw.length > 400 * 1024 && /"b64"/.test(raw)) {
      const hist = JSON.parse(raw);
      if (!Array.isArray(hist)) throw new Error('gpt_history 不是数组');
      let changed = false;
      hist.forEach(function (h) { if (h && h.savedPath && h.b64) { delete h.b64; changed = true; } });
      if (changed) {
        safeSetItem('gpt_history', JSON.stringify(hist));
        jsLog('I', 'History', '历史瘦身: 已清除仍带 b64 的落盘记录');
      }
    }
  } catch (e) { jsLog('W', 'History', '历史瘦身失败: ' + e.message); }

  // 清理历史遗留的失效收藏(收藏的图已不存在时会一直占存储并在 UI 上显示空白收藏)
  try {
    const h = getHistory();
    // 新记录用 id 收藏, 老记录用 timestamp: 两种键都算有效
    const keySet = new Set();
    h.forEach(function (x) { keySet.add(x.id || x.timestamp); keySet.add(x.timestamp); });
    const before = state.favHistory.length;
    state.favHistory = state.favHistory.filter(function (t) { return keySet.has(t); });
    if (state.favHistory.length !== before) safeSetItem('gpt_favHistory', JSON.stringify(state.favHistory));
  } catch (e) {}

  // 输出目录 (从 NativeBridge prefs 读)
  state.outputDir = getOutputDir();
  // 上次的任务类型(图像/视频): 不恢复的话重启后永远回到图像, 而视频参数却还是上次的
  const savedTaskType = localStorage.getItem('gpt_taskType');
  if (savedTaskType === 'video' || savedTaskType === 'image') state.taskType = savedTaskType;
}

/**
 * 渲染层: 把 state 反映到 DOM(输入框回填 / pill 高亮 / 各区块渲染 / 状态徽标)。
 * 不读 localStorage —— 数据必须已经由 loadPersistedSettings() 准备好。
 */
function renderSettingsUI() {
  const setVal = function (id, v) {
    const el = document.getElementById(id);
    if (el) el.value = v == null ? '' : v;
  };
  setVal('baseUrlInput', state.baseUrl);
  setVal('apiKeyInput', state.apiKey);
  setVal('seedInput', state.seed);
  setVal('negPromptInput', state.negativePrompt);
  setVal('compressionInput', state.outputCompression);
  setVal('userIdentifierInput', state.userIdentifier);
  setVal('outputDirInput', state.outputDir);
  setVal('videoEndpointInput', state.videoEndpoint);

  syncReversePresetBtns();
  syncCustomSelect('csModel', 'model', state.model);
  syncCustomSelect('csApiMode', 'apiMode', state.apiMode);
  updateUrlPreview();

  // 参数策略 / 尺寸 / 各 pill 组高亮
  document.querySelectorAll('.req-policy-btn').forEach(function (b) {
    b.classList.toggle('active', b.dataset.val === state.requestPolicy);
  });
  document.querySelectorAll('.size-btn').forEach(function (btn) {
    btn.classList.toggle('active', btn.dataset.size === state.size);
  });
  syncSizeInput(state.size);
  [
    ['#qualityGroup .pill', state.quality],
    ['#formatGroup .pill', state.format],
    ['#nGroup .pill', String(state.n)],
    ['#styleGroup .pill', state.style],
    ['#bgGroup .pill', state.background],
    ['#modGroup .pill', state.moderation],
    ['#fidGroup .pill', state.inputFidelity],
  ].forEach(function (pair) {
    document.querySelectorAll(pair[0]).forEach(function (p) {
      p.classList.toggle('active', p.dataset.val === pair[1]);
    });
  });

  renderCustomSizes();
  renderPresets();
  renderPromptHistory();
  renderProfileList();
  renderLlmConfig();
  renderAiPreset();
  renderWsBar();
  restoreVideoParams();   // 视频参数 pill 高亮(数据部分在 state.video)

  // 模型选择位于「参数设置」折叠区内, 冷启动若不展开用户看不到当前模型 → 默认展开
  const ip0 = document.getElementById('imageParams');
  if (ip0 && !localStorage.getItem('gpt_paramsCollapsed')) ip0.classList.add('open');
  const ph0 = document.querySelector('.param-header');
  if (ph0 && ip0 && ip0.classList.contains('open')) ph0.classList.add('open');

  restoreHistoryMode();
  // 任务类型最终生效(它会按分类回落模型并重绘模型菜单, 所以放在最后)
  try { setTaskType(state.taskType, false); } catch (e) {}

  var dbg = document.getElementById('debugServerToggle');
  if (dbg && hasNativeBridge() && NativeBridge.isDebugServerRunning) {
    dbg.checked = !!NativeBridge.isDebugServerRunning();
  }
  // 版本号以原生实际安装的为准(防止关于页与 build.gradle 漂移)
  var verEl = document.getElementById('aboutVer');
  if (verEl && hasNativeBridge() && NativeBridge.getAppVersion) {
    try { var v = NativeBridge.getAppVersion(); if (v) verEl.textContent = 'v' + v; } catch (e) {}
  }
  var surl = document.getElementById('debugServerUrl');
  if (surl && hasNativeBridge() && NativeBridge.getDebugServerUrl) {
    surl.textContent = NativeBridge.getDebugServerUrl();
  }
  checkPermStatus();
}

/** 对外入口: 先读数据(含迁移/清理), 再统一渲染。顺序不能颠倒。 */
function loadSettings() {
  loadPersistedSettings();
  renderSettingsUI();
}

// 返回 app(从系统设置回来)时刷新权限状态
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') checkPermStatus();
});

function saveSettings() {
  var baseUrlEl = document.getElementById('baseUrlInput');
  var apiKeyEl = document.getElementById('apiKeyInput');
  if (baseUrlEl) state.baseUrl = baseUrlEl.value.replace(/\/+$/, '');
  if (apiKeyEl) state.apiKey = apiKeyEl.value.trim();
  // model 由自定义下拉控制,无需从 select 读
  state.seed = document.getElementById('seedInput') ? document.getElementById('seedInput').value : '';
  // seed 超 int32 范围时给出明确提示并清空: 静默丢弃会让用户以为设了种子却复现不出同一张图
  if (state.seed !== '') {
    const _sd = parseInt(state.seed, 10);
    if (isNaN(_sd) || _sd < 0 || _sd > 2147483647) {
      state.seed = '';
      const _se = document.getElementById('seedInput');
      if (_se) _se.value = '';
      showToast('种子需为 0~2147483647 的整数，已清空', 'warn');
    }
  }
  state.negativePrompt = document.getElementById('negPromptInput') ? document.getElementById('negPromptInput').value : '';

  saveProfiles();
  safeSetItem('gpt_size', state.size);
  safeSetItem('gpt_quality', state.quality);
  safeSetItem('gpt_format', state.format);
  safeSetItem('gpt_n', String(state.n));
  safeSetItem('gpt_seed', state.seed);
  safeSetItem('gpt_negPrompt', state.negativePrompt);
  safeSetItem('gpt_style', state.style);
  updateApiStatus();
  updateUrlPreview();
}

// 兜底: 移动端用返回键/Home 键退出时不一定触发 focusout, 会导致刚输入的 API Key/BaseURL 丢失。
// visibilitychange 与 pagehide 都挂(前者在切后台时触发, 后者在页面销毁前触发, WebView 里两者时机不同)
function flushPendingSettings() {
  try {
    const el = document.getElementById('baseUrlInput');
    const key = document.getElementById('apiKeyInput');
    if (el && key && (el.value.trim() !== state.baseUrl || key.value.trim() !== state.apiKey)) saveSettings();
  } catch (e) {}
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') flushPendingSettings();
});
window.addEventListener('pagehide', flushPendingSettings);

// BaseURL 输入时实时刷新"实际请求地址"预览, 让用户在保存前就能看出拼错了
document.addEventListener('input', function (e) {
  if (!e.target) return;
  if (e.target.id === 'baseUrlInput') {
    state.baseUrl = e.target.value.replace(/\/+$/, '');
    updateUrlPreview();
  } else if (e.target.id === 'apiKeyInput') {
    // 必须实时同步: 原来只靠 focusout 落盘, 用户填完 key 直接点生成(不触发 blur)
    // 会拿旧 key 发请求 → 401 或打到别的账号, 且用户完全看不出原因
    state.apiKey = e.target.value.trim();
  }
});

// Save settings on blur
document.addEventListener('focusout', function(e) {
  if (['baseUrlInput', 'apiKeyInput', 'seedInput', 'negPromptInput'].indexOf(e.target.id) !== -1) {
    saveSettings();
  }
  if (e.target.id === 'outputDirInput') {
    setOutputDir(e.target.value.trim());
  }
  if (e.target.id === 'compressionInput') {
    setOutputCompression(e.target.value.trim());
  }
  if (e.target.id === 'userIdentifierInput') {
    setUserIdentifier(e.target.value.trim());
  }
});

// 更新「实际请求地址」预览(baseUrl 输入/切换配置/API 形态时调用)
function updateUrlPreview() {
  const el = document.getElementById('urlPreview');
  if (!el) return;
  const base = (state.baseUrl || '').trim();
  if (!base) { el.textContent = ''; return; }
  const modelsUrl = apiUrl(base, '/models');
  // 三种形态各自对应不同端点 —— 用户靠这行确认自己配得对不对, 漏掉 chat 会显示成
  // /v1/responses, 选 nano banana 时看到的地址是错的。
  const genUrl = state.apiMode === 'images'
    ? apiUrl(base, '/images/generations')
    : (state.apiMode === 'chat' ? apiUrl(base, '/chat/completions') : apiUrl(base, '/responses'));
  el.innerHTML = '<span class="up-label">实际请求</span>'
    + '<code>' + escapeHtml(modelsUrl) + '</code>'
    + '<span class="up-sep">·</span>'
    + '<code>' + escapeHtml(genUrl) + '</code>'
    // 明文 http 会把 API Key 原样发出去(usesCleartextTraffic=true 允许这类地址,
    // 是为了支持自建/局域网中转), 但用户必须知道风险, 否则等于静默降级
    + (/^http:\/\//i.test(base)
        ? '<div class="up-warn" style="margin-top:6px;color:var(--error);font-size:12px;">'
          + '⚠ 当前使用 http 明文传输，API Key 可能被同一网络内的他人截获；建议改用 https</div>'
        : '');
}

// ===== API 状态 =====

function updateApiStatus() {
  const dot = document.querySelector('.api-dot');
  const text = document.querySelector('.api-text');
  const btn = document.querySelector('.btn-generate');
  if (!dot || !text) return;
  if (state.apiKey) {
    dot.classList.add('ok');
    text.textContent = `已配置 · ${state.baseUrl.replace(/^https?:\/\//, '').split('/')[0]}`;
    if (btn) btn.disabled = false;
  } else {
    dot.classList.remove('ok');
    text.textContent = '未配置 API Key（点击生成可直接前往配置）';
    // 不禁用: 禁用后点击毫无反馈, 首次使用的用户不知道要去哪里配置。
    // 由 generate() 里的守卫负责跳转(见 gotoConfigForMissingKey)
    if (btn) btn.disabled = false;
  }
}

// ===== API Key 可见性 =====
function toggleKeyVisibility() {
  const input = document.getElementById('apiKeyInput');
  if (!input) return;
  const eye = document.querySelector('.icon-eye');
  const eyeOff = document.querySelector('.icon-eye-off');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  if (eye) eye.classList.toggle('hidden', show);
  if (eyeOff) eyeOff.classList.toggle('hidden', !show);
}

// ===== 连接测试 =====
async function testConnection() {
  const btn = document.getElementById('testBtn');
  const result = document.getElementById('testResult');
  btn.disabled = true;
  btn.textContent = '测试中...';
  result.classList.add('hidden');

  try {
    saveSettings();
    if (!state.baseUrl) { result.textContent = '请先填写 Base URL'; result.className = 'test-result fail'; result.classList.remove('hidden'); return; }
    if (!state.apiKey) { result.textContent = '请先填写 API Key'; result.className = 'test-result fail'; result.classList.remove('hidden'); return; }
    const resp = await apiRequest(apiUrl(state.baseUrl, '/models'), 'GET', {
      'Authorization': `Bearer ${state.apiKey}`,
    });
    const data = parseRespJSON(resp);
    if (resp.status === 200 && data.data) {
      result.textContent = '连接成功 · ' + data.data.length + ' 个模型可用';
      result.className = 'test-result ok';
      loadImageModels();
    } else {
      const _raw = errorMessageOf(data, resp);
      const _hint = actionableHintOf(resp, _raw);
      result.textContent = '失败: ' + _raw + (_hint ? '\n→ ' + _hint : '');
      result.className = 'test-result fail';
    }
  } catch (e) {
    result.textContent = '失败: ' + formatErr(e);
    result.className = 'test-result fail';
  } finally {
    // 必须放 finally: saveSettings/解析抛错时按钮原本会永久停在"测试中..."
    result.classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = '测试连接';
  }
}

// ===== Tab 切换 =====
function switchTab(page) {
  document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  const target = document.getElementById('page-' + page);
  const btn = document.querySelector(`.nav-btn[data-page="${page}"]`);
  if (target) target.classList.add('active');
  if (btn) btn.classList.add('active');
  // 生成按钮只属于生成页; 但生成进行中必须在任何页面都能看到「取消」,
  // 否则用户切到历史页后就无法中断正在跑的请求(可能持续数分钟并计费)
  const dock = document.getElementById('actionDock');
  if (dock) {
    const busy = !!state.generating;
    dock.classList.toggle('show', page === 'generate' || busy);
    dock.classList.toggle('dock-busy', busy && page !== 'generate');
  }
  // 离开日志页就停掉自动刷新
  if (page !== 'logs' && typeof stopLogAutoRefresh === 'function') stopLogAutoRefresh();
  // 离开历史页时清掉"A/B 对比"的半选状态: 否则用户在别处待一会儿回来,
  // 长按第一张就直接弹对比(已经忘了之前选过 A)
  if (page !== 'history' && state.historyCompareA) {
    state.historyCompareA = null;
    document.querySelectorAll('.history-item.compare-a').forEach(function (el) { el.classList.remove('compare-a'); });
  }
  // 切页时关闭模型抽屉(否则会浮在新页面上)
  if (typeof closeModelSheet === 'function') closeModelSheet();
  // 离开当前页时暂停该页内所有 <video>(历史卡片里的视频会随页面隐藏但仍在播放)
  document.querySelectorAll('.tab-page:not(.active) video').forEach(function (v) {
    try { if (!v.paused) v.pause(); } catch (e) {}
  });
  // 参考图历史页归属"历史"tab(底部高亮 history)
  if (page === 'refhistory') {
    const hb = document.querySelector('.nav-btn[data-page="history"]');
    if (hb) hb.classList.add('active');
  }
  // 切 tab 立即响应(切 active class), 重活(渲染历史/焚决/模型)延后一帧, 避免同步阻塞造成切换延迟
  setTimeout(function() {
    try {
      if (page === 'history') loadHistory();
      if (page === 'refhistory') renderRefHistory();
      if (page === 'prompts') renderPrompts();
      if (page === 'generate') loadImageModels();
    } catch (e) {
      console.error('switchTab render error', e);
      // 只打日志的话用户看到的就是一块空白页, 分不清是没数据还是渲染失败
      if (typeof showToast === 'function') {
        showToast('页面渲染失败: ' + formatErr(e), 'error');
      }
    }
  }, 0);
}

// ===== 参数面板 =====
function toggleParams() {
  const grid = document.getElementById('imageParams');
  const header = document.querySelector('.param-header');
  if (!grid) return;
  const open = grid.classList.toggle('open');
  if (header) {
    header.classList.toggle('open', open);
    header.setAttribute('aria-expanded', String(open));
  }
  // 记住折叠意图: 用户主动收起后, 下次启动不再强制展开
  if (open) localStorage.removeItem('gpt_paramsCollapsed');
  else safeSetItem('gpt_paramsCollapsed', '1');
}

function setSize(btn) {
  document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  state.size = btn.dataset.size;
  safeSetItem('gpt_size', state.size);
  syncSizeInput(btn.dataset.size);
}

// 从宽/高输入框应用分辨率
function setSizeFromInput() {
  const w = document.getElementById('sizeW');
  const h = document.getElementById('sizeH');
  const width = parseInt(w && w.value, 10);
  const height = parseInt(h && h.value, 10);
  const MIN = 128, MAX = 4096;   // 多数上游对超大尺寸直接 400, 也有内存风险
  if (isNaN(width) || isNaN(height)) { showToast('请输入有效分辨率', 'error'); return; }
  if (width < MIN || height < MIN) { showToast('分辨率不能小于 ' + MIN, 'error'); return; }
  if (width > MAX || height > MAX) { showToast('分辨率不能大于 ' + MAX, 'error'); return; }
  state.size = width + 'x' + height;
  safeSetItem('gpt_size', state.size);
  document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
  showToast('分辨率: ' + width + '×' + height);
}

// 同步宽高输入框显示 (传入 size 或读当前)
function syncSizeInput(size) {
  const s = size || state.size;
  const m = String(s).toLowerCase().split('x');
  const w = document.getElementById('sizeW');
  const h = document.getElementById('sizeH');
  if (w && m[0]) w.value = m[0];
  if (h && m[1]) h.value = m[1];
}

function setQuality(btn) {
  document.querySelectorAll('#qualityGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.quality = btn.dataset.val;
  safeSetItem('gpt_quality', state.quality);
}

function setFormat(btn) {
  document.querySelectorAll('#formatGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.format = btn.dataset.val;
  safeSetItem('gpt_format', state.format);
}

function setN(btn) {
  document.querySelectorAll('#nGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.n = parseInt(btn.dataset.val);
  safeSetItem('gpt_n', String(state.n));
}

// style 仅对 DALL·E 3 有效; gpt-image 系列不支持(传了会被中转拒绝 unknown_parameter)
function setStyle(btn) {
  if (state.model && !/dall/i.test(state.model)) {
    showToast('当前模型不支持 style(仅 DALL·E 3 有效)', 'warn');
    return;
  }
  document.querySelectorAll('#styleGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.style = btn.dataset.val;
  safeSetItem('gpt_style', state.style);
}

// ===== 高级参数 =====
function setBg(btn) {
  document.querySelectorAll('#bgGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.background = btn.dataset.val;
  safeSetItem('gpt_background', state.background);
}

function setModeration(btn) {
  document.querySelectorAll('#modGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.moderation = btn.dataset.val;
  safeSetItem('gpt_moderation', state.moderation);
}

function setFidelity(btn) {
  document.querySelectorAll('#fidGroup .pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  state.inputFidelity = btn.dataset.val;
  safeSetItem('gpt_inputFidelity', state.inputFidelity);
}

function setOutputCompression(val) {
  // 0-100 整数; 非法值清空(不传该参数), 避免 parseInt('abc')=NaN 发给上游
  const raw = String(val || '').trim();
  let v = '';
  if (raw !== '') {
    const n = parseInt(raw, 10);
    if (!isNaN(n)) v = String(Math.max(0, Math.min(100, n)));
  }
  state.outputCompression = v;
  safeSetItem('gpt_outputCompression', v);
  const el = document.getElementById('compressionInput');
  if (el && el.value !== v) el.value = v;   // 回写规范化后的值, 让用户看到实际生效的数值
}

function setUserIdentifier(val) {
  state.userIdentifier = val;
  safeSetItem('gpt_userIdentifier', val);
}

// ===== 自定义尺寸 =====
function addCustomSize() {
  showInputDialog('自定义分辨率', '1024x1024', '输入宽x高，如 1024x1024 或 1024x1536', (val) => {
    if (!val) return;
    const parts = val.toLowerCase().split('x');
    if (parts.length !== 2) { showToast('格式应为 宽x高', 'error'); return; }
    const width = parseInt(parts[0]), height = parseInt(parts[1]);
    if (isNaN(width) || isNaN(height) || width < 128 || height < 128) { showToast('尺寸无效 (需≥128)', 'error'); return; }
    // 上限与 setSizeFromInput 保持一致: 只判下限时用户能存 10000x10000,
    // 上游会 400, WebView 侧还可能因超大画布 OOM
    if (width > 4096 || height > 4096) { showToast('尺寸不能大于 4096', 'error'); return; }
    const ratio = simplifyRatio(width, height);
    // 已存在则不重复添加
    const exists = state.customSizes.some(s => s.w === width && s.h === height);
    if (!exists) {
      const MAX_CUSTOM_SIZES = 8;   // 尺寸栏容量有限, 过多会把布局撑坏
      if (state.customSizes.length >= MAX_CUSTOM_SIZES) {
        showToast('自定义尺寸最多 ' + MAX_CUSTOM_SIZES + ' 个，请先删除一个', 'warn');
        return;
      }
      state.customSizes.push({ w: width, h: height, ratio: ratio });
      safeSetItem('gpt_customSizes', JSON.stringify(state.customSizes));
    }
    renderCustomSizes();
    setCustomSize(width, height);
    showToast('已应用分辨率 ' + width + '×' + height);
  });
}

function removeCustomSize(idx) {
  state.customSizes.splice(idx, 1);
  safeSetItem('gpt_customSizes', JSON.stringify(state.customSizes));
  renderCustomSizes();
}

function setCustomSize(w, h) {
  state.size = w + 'x' + h;
  safeSetItem('gpt_size', state.size);
  document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
  // 给对应的自定义尺寸按钮加高亮(原来全清掉 active, 用户看不出当前选的是哪个)
  const target = w + 'x' + h;
  document.querySelectorAll('#customSizes .size-btn').forEach(function (b) {
    b.classList.toggle('active', b.dataset.size === target);
  });
  syncSizeInput(target);
  showToast('尺寸: ' + w + '×' + h);
}

function renderCustomSizes() {
  const container = document.getElementById('customSizes');
  if (!container) return;
  container.innerHTML = '';
  state.customSizes.forEach((s, i) => {
    const btn = document.createElement('button');
    btn.className = 'size-btn' + (state.size === (s.w + 'x' + s.h) ? ' active' : '');
    btn.dataset.size = s.w + 'x' + s.h;   // 供 setCustomSize/syncParamControls 判断高亮
    btn.textContent = s.ratio;
    btn.title = s.w + '×' + s.h;
    btn.onclick = function() { setCustomSize(s.w, s.h); };
    const del = document.createElement('span');
    del.className = 'custom-size-del';
    del.textContent = '×';
    del.onclick = function(e) { e.stopPropagation(); removeCustomSize(i); };
    btn.appendChild(del);
    container.appendChild(btn);
  });
}

function simplifyRatio(w, h) {
  const g = gcd(w, h);
  return (w / g) + ':' + (h / g);
}

function gcd(a, b) { return b ? gcd(b, a % b) : a; }

// ===== AI 优化提示词 (使用焚决生成的独立 LLM 配置) =====
// ===== AI 辅助任务的统一守卫 =====
// 这些任务(优化/反推/姿态/焚烧)都要调外部 LLM, 耗时 5-30s。
// 没有守卫时用户会连点多次 → 重复请求、重复计费、结果互相覆盖。
let _aiTaskRunning = null;
/**
 * @param {string} name 任务中文名(用于提示)
 * @param {Function} fn 实际工作函数
 */
async function runAiTask(name, fn) {
  if (_aiTaskRunning) {
    showToast('「' + _aiTaskRunning + '」正在进行中，请稍候', 'warn');
    return null;
  }
  _aiTaskRunning = name;
  document.body.classList.add('ai-busy');
  try {
    return await fn();
  } finally {
    _aiTaskRunning = null;
    document.body.classList.remove('ai-busy');
  }
}

async function optimizePrompt() {
  const el = document.getElementById('promptInput');
  const prompt = el.value.trim();
  if (!prompt) { showToast('请输入提示词', 'error'); return; }
  const cfg = getLlmConfig();
  if (!cfg.apiKey) { showToast('请先配置焚决生成的 LLM API Key', 'error'); return; }
  return runAiTask('AI 优化提示词', async function () {
  showToast('正在优化提示词...');
  try {
    const url = apiUrl(cfg.baseUrl, '/chat/completions');
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + cfg.apiKey,
      'Content-Type': 'application/json',
    }, {
      model: cfg.model,
      messages: [
        { role: 'system', content: state.aiOptimizePrompt || AI_OPTIMIZE_DEFAULT },
        { role: 'user', content: prompt },
      ],
      max_tokens: 500,
    });
    const data = parseRespJSON(resp);
    if (resp.status === 200 && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) {
      const optimized = data.choices[0].message.content.trim();
      el.value = optimized;
      document.getElementById('charCount').textContent = optimized.length;
      showToast('提示词已优化');
    } else {
      const _raw2 = errorMessageOf(data, resp);
      const _hint2 = actionableHintOf(resp, _raw2);
      showToast('优化失败: ' + _raw2 + (_hint2 ? ' → ' + _hint2 : ''), 'error');
    }
  } catch (e) {
    showToast('优化失败: ' + formatErr(e), 'error');
  }
  });
}

// ===== 提示词历史 =====
function initPromptHistory() { renderPromptHistory(); }

function savePromptHistory(prompt) {
  if (!prompt || prompt.length < 5) return;
  state.promptHistory = state.promptHistory.filter(p => p !== prompt);
  state.promptHistory.unshift(prompt);
  if (state.promptHistory.length > 50) state.promptHistory.length = 50;
  safeSetItem('gpt_promptHistory', JSON.stringify(state.promptHistory));
  renderPromptHistory();
}

// 历史提示词折叠: 默认收起, 只用一行标题占据首屏
function togglePromptHistory() {
  const sec = document.getElementById('promptHistorySection');
  if (!sec) return;
  const collapsed = sec.classList.toggle('collapsed');
  safeSetItem('gpt_promptHistoryCollapsed', collapsed ? '1' : '0');
}

function renderPromptHistory() {
  const container = document.getElementById('promptHistoryList');
  if (!container) return;
  // 计数徽标: 收起时也能知道有多少条
  const cnt = document.getElementById('promptHistoryCount');
  if (cnt) cnt.textContent = state.promptHistory.length ? '· ' + state.promptHistory.length : '';
  const sec = document.getElementById('promptHistorySection');
  if (sec && localStorage.getItem('gpt_promptHistoryCollapsed') === '0') sec.classList.remove('collapsed');
  container.innerHTML = '';
  // 容器本身是滚动区(.prompt-history-list 有 max-height:120px + overflow-y:auto),
  // 原来只放前 10 条导致第 11~50 条永远看不到, 而计数徽标显示的是总数(自相矛盾)。
  // 全量渲染既不会撑高首屏, 又能让用户滚动访问全部。
  state.promptHistory.forEach(p => {
    const isFav = state.favPromptHistory.includes(p);
    const div = document.createElement('div');
    div.className = 'prompt-history-item' + (isFav ? ' faved' : '');
    const favIcon = isFav
      ? '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    div.innerHTML = '<span class="phi-text">' + escapeHtml(p.length > 40 ? p.slice(0, 40) + '...' : p) + '</span>'
      + '<span class="phi-fav ' + (isFav ? 'faved' : '') + '">' + favIcon + '</span>';
    // title 只在被截断时给全量提示, 否则长提示词会弹出巨大 tooltip 遮挡界面
    div.title = p.length > 40 ? (p.slice(0, 200) + (p.length > 200 ? '…' : '')) : p;
    div.onclick = function(e) {
      if (e.target.closest('.phi-fav')) return;
      document.getElementById('promptInput').value = p;
      document.getElementById('charCount').textContent = p.length;
      // 选中即用: 自动收起折叠区, 把空间还给提示词输入框
      const sec = document.getElementById('promptHistorySection');
      if (sec && !sec.classList.contains('collapsed')) {
        sec.classList.add('collapsed');
        safeSetItem('gpt_promptHistoryCollapsed', '1');
      }
    };
    div.querySelector('.phi-fav').onclick = function(e) {
      e.stopPropagation();
      toggleFavPromptHistory(p);
    };
    container.appendChild(div);
  });
}

// 收藏 / 取消收藏提示词历史
function toggleFavPromptHistory(p) {
  const idx = state.favPromptHistory.indexOf(p);
  if (idx >= 0) {
    state.favPromptHistory.splice(idx, 1);
    showToast('已取消收藏提示词');
  } else {
    state.favPromptHistory.push(p);
    showToast('已收藏提示词，可供 AI 参考');
  }
  safeSetItem('gpt_favPromptHistory', JSON.stringify(state.favPromptHistory));
  renderPromptHistory();
}

function clearPromptHistory() {
  // 与其它删除操作保持一致: 先确认(原来点了立即清空, 误触无法恢复)
  if (!state.promptHistory.length) { showToast('没有可清空的提示词历史'); return; }
  showConfirmDialog('清空历史提示词', '确定清空全部 ' + state.promptHistory.length + ' 条历史提示词？', () => {
    state.promptHistory = [];
    state.favPromptHistory = [];
    safeSetItem('gpt_favPromptHistory', '[]');
    localStorage.removeItem('gpt_promptHistory');
    renderPromptHistory();
    showToast('提示词历史已清空');
  });
}

// ===== 参数预设 =====
function initPresets() { renderPresets(); }

function saveCurrentAsPreset() {
  showInputDialog('保存预设', '我的预设', '输入预设名称', (name) => {
    if (!name) return;
    // 高级参数(能力驱动后可见的那几项)也要存, 否则"复现历史/预设"时结果不一致
    const preset = { name: name, size: state.size, quality: state.quality, format: state.format,
      n: state.n, model: state.model, style: state.style, seed: state.seed, negativePrompt: state.negativePrompt,
      background: state.background, moderation: state.moderation, inputFidelity: state.inputFidelity,
      outputCompression: state.outputCompression,
      taskType: state.taskType };
    // 同名则覆盖(避免列表里堆一堆同名预设分不清)
    const dupIdx = state.presets.findIndex(function (x) { return x.name === name; });
    const MAX_PRESETS = 20;
    if (dupIdx >= 0) {
      state.presets[dupIdx] = preset;
      showToast('已覆盖同名预设「' + name + '」');
    } else if (state.presets.length >= MAX_PRESETS) {
      showToast('预设最多 ' + MAX_PRESETS + ' 个，请先删除一个', 'warn');
      return;
    } else {
      state.presets.push(preset);
      showToast('预设已保存');
    }
    safeSetItem('gpt_presets', JSON.stringify(state.presets));
    renderPresets();
  });
}

function applyPreset(idx) {
  const p = state.presets[idx];
  if (!p) return;
  state.size = p.size; state.quality = p.quality; state.format = p.format;
  state.n = p.n; state.style = p.style || '';
  state.seed = p.seed || ''; state.negativePrompt = p.negativePrompt || '';
  // 高级参数(老预设没有这些字段 → 保持当前值不动)
  if (p.background !== undefined) state.background = p.background;
  if (p.moderation !== undefined) state.moderation = p.moderation;
  if (p.inputFidelity !== undefined) state.inputFidelity = p.inputFidelity;
  if (p.outputCompression !== undefined) state.outputCompression = p.outputCompression;
  if (p.background !== undefined) safeSetItem('gpt_background', state.background);
  if (p.moderation !== undefined) safeSetItem('gpt_moderation', state.moderation);
  if (p.inputFidelity !== undefined) safeSetItem('gpt_inputFidelity', state.inputFidelity);
  if (p.outputCompression !== undefined) safeSetItem('gpt_outputCompression', state.outputCompression);
  // 先切任务类型(它会把 model 回落到新分类的合法值), 再写回预设的 model, 否则会被覆盖
  if (p.taskType && p.taskType !== state.taskType) setTaskType(p.taskType, false);
  if (p.model) state.model = p.model;
  // 预设的模型可能不在当前分类列表里(跨分类切换) → 回落到该分类第一个, 避免发给上游报错
  const usable = state.taskType === 'video' ? state.videoModels : state.imageModels;
  if (usable.length && !usable.includes(state.model)) state.model = usable[0];
  safeSetItem('gpt_size', state.size);
  safeSetItem('gpt_quality', state.quality);
  safeSetItem('gpt_format', state.format);
  safeSetItem('gpt_n', String(state.n));
  safeSetItem('gpt_model', state.model);
  safeSetItem('gpt_style', state.style);
  safeSetItem('gpt_seed', state.seed);
  safeSetItem('gpt_negPrompt', state.negativePrompt);
  // 只刷新与预设相关的 UI: 直接 loadSettings() 会重跑 loadProfiles/setTaskType,
  // 把当前展开的模型抽屉、批处理开关等一起重置掉, 交互上很突兀
  syncCustomSelect('csModel', 'model', state.model);
  applyModelCapabilities();
  syncControlsFromState();
  showToast('已应用预设: ' + p.name);
}

/** 把 state 中的尺寸/质量/格式/数量/风格同步到控件选中态(applyPreset 用) */
function syncControlsFromState() {
  document.querySelectorAll('#sizeBtns .size-btn[data-size]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.size === state.size);
  });
  document.querySelectorAll('#qualityGroup .pill').forEach(function (b) {
    b.classList.toggle('active', b.dataset.val === state.quality);
  });
  document.querySelectorAll('#formatGroup .pill').forEach(function (b) {
    b.classList.toggle('active', b.dataset.val === state.format);
  });
  document.querySelectorAll('#nGroup .pill').forEach(function (b) {
    b.classList.toggle('active', String(state.n) === b.dataset.val);
  });
  document.querySelectorAll('#styleGroup .pill').forEach(function (b) {
    b.classList.toggle('active', (b.dataset.val || '') === (state.style || ''));
  });
  var sW = document.getElementById('sizeW'), sH = document.getElementById('sizeH');
  if (sW && sH && /^\d+x\d+$/.test(state.size || '')) {
    var parts = state.size.split('x');
    sW.value = parts[0]; sH.value = parts[1];
  }
  var seedEl = document.getElementById('seedInput');
  if (seedEl) seedEl.value = state.seed || '';
  var negEl = document.getElementById('negPromptInput');
  if (negEl) negEl.value = state.negativePrompt || '';
}

function deletePreset(idx) {
  const p = state.presets[idx];
  if (!p) return;
  // 与其它删除操作一致: 先确认(参数预设重建成本高, 误删要重新调配)
  showConfirmDialog('删除预设', '确定删除预设「' + p.name + '」？', () => {
    state.presets.splice(idx, 1);
    safeSetItem('gpt_presets', JSON.stringify(state.presets));
    renderPresets();
    showToast('预设已删除');
  });
}

function renderPresets() {
  const container = document.getElementById('presetList');
  if (!container) return;
  container.innerHTML = '';
  if (state.presets.length === 0) {
    container.innerHTML = '<span style="color:var(--fg-dim);font-size:12px">暂无预设，点击上方按钮保存当前参数</span>';
    return;
  }
  state.presets.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'preset-item';
    // size/quality/model 也必须转义: 它们来自 state 快照, 而 preset 数据是存在
    // localStorage 里的(可被手工改/旧版本污染), 直接拼进 innerHTML 就是属性注入点
    div.innerHTML = '<span class="preset-name" onclick="applyPreset(' + i + ')">' + escapeHtml(p.name) + '</span>'
      + '<span class="preset-info">' + escapeHtml(p.size) + ' · ' + escapeHtml(p.quality) + ' · ' + escapeHtml(p.model) + '</span>'
      + '<button class="btn-sm" onclick="deletePreset(' + i + ')" style="color:var(--error)">删除</button>';
    container.appendChild(div);
  });
}

// ===== 输出目录 (对齐 BBDownAndroid, 经 NativeBridge 存 prefs save_dir) =====
function setOutputDir(val) {
  state.outputDir = val || '';
  // 同步到输入框: 快捷按钮点完后输入框要保持一致, 否则用户看到的是旧路径
  const el = document.getElementById('outputDirInput');
  if (el) el.value = state.outputDir;
  if (hasNativeBridge() && NativeBridge.setSaveDir) {
    NativeBridge.setSaveDir(state.outputDir);
  }
  // 选了公共目录但没拿到「所有文件访问权限」→ 实际会静默回退到私有目录, 必须提示
  const isPublic = /^(Pictures|DCIM|Download|Movies|Documents|Music)\//.test(state.outputDir);
  if (isPublic && !hasAllFilesAccess()) {
    showToast('已选公共目录「' + state.outputDir + '」，但未授予「所有文件访问权限」，实际仍存应用私有目录', 'warn');
  } else {
    showToast(state.outputDir ? '输出目录: ' + state.outputDir : '已恢复为应用私有目录');
  }
}

function getOutputDir() {
  if (hasNativeBridge() && NativeBridge.getSaveDir) {
    return NativeBridge.getSaveDir() || '';
  }
  return state.outputDir;
}

// ===== 所有文件访问授权 (对齐 BBDownAndroid) =====
function requestAllFilesAccess() {
  if (hasNativeBridge() && NativeBridge.requestAllFilesAccess) {
    NativeBridge.requestAllFilesAccess();
    showToast('请在系统设置中开启「所有文件访问」权限');
  } else {
    showToast('此设备无需授权', 'error');
  }
}

function hasAllFilesAccess() {
  if (hasNativeBridge() && NativeBridge.hasAllFilesAccess) {
    return !!NativeBridge.hasAllFilesAccess();
  }
  return true;
}

// 权限状态检测(BBDown 风格: 动态显示)
function checkPermStatus() {
  var el = document.getElementById('permStatusText');
  if (!el) return;
  var ok = hasAllFilesAccess();
  if (ok) {
    el.textContent = '已授予所有文件访问';
    el.className = 'perm-status ok';
  } else {
    el.textContent = '未授予（保存到公共目录需授权）';
    el.className = 'perm-status no';
  }
}

// ===== 调试服务器 =====
function toggleDebugServer() {
  var toggle = document.getElementById('debugServerToggle');
  var on = toggle && toggle.checked;
  if (hasNativeBridge() && NativeBridge.setDebugServer) {
    NativeBridge.setDebugServer(on);
  }
  // 回读真实状态再提示: 端口被占(常见于另一个调试 app 也监听 19866)时
  // start() 会静默失败, 无条件提示"已开启"会让用户拿着不可用的地址去排错。
  var actual = on;
  try {
    if (hasNativeBridge() && NativeBridge.isDebugServerRunning) {
      actual = !!NativeBridge.isDebugServerRunning();
    }
  } catch (e) {}
  if (on && !actual) {
    showToast('调试服务器启动失败(端口 19866 可能被占用)', 'error');
    if (toggle) toggle.checked = false;
    return;
  }
  // 地址文案同步刷新: 原来只在初始化时写一次, 开关后仍是旧值
  var urlEl = document.getElementById('debugServerUrl');
  if (urlEl && actual) {
    try {
      var u = NativeBridge.getDebugServerUrl ? NativeBridge.getDebugServerUrl() : '';
      if (u) urlEl.textContent = u;
    } catch (e) {}
  }
  showToast(actual ? '调试服务器已开启' : '调试服务器已关闭', actual ? 'ok' : 'ok');
}

// ===== 日志页面 =====
// 日志页自动刷新(2s): 排查生成问题时需要看实时日志, 原来只有手动"刷新"按钮。
// 只在日志页可见时跑, 切走立即停, 避免无谓开销。
let _logAutoTimer = null;
function startLogAutoRefresh() {
  stopLogAutoRefresh();
  _logAutoTimer = setInterval(function () {
    const page = document.getElementById('page-logs');
    if (!page || !page.classList.contains('active')) { stopLogAutoRefresh(); return; }
    loadDebugLogs();
  }, 2000);
}
function stopLogAutoRefresh() {
  if (_logAutoTimer) { clearInterval(_logAutoTimer); _logAutoTimer = null; }
}

function openLogPage() {
  switchTab('logs');
  loadDebugLogs();
  startLogAutoRefresh();
}

function loadDebugLogs() {
  var pre = document.getElementById('debugLogView');
  if (!pre) return;
  if (hasNativeBridge() && NativeBridge.getDebugLogs) {
    try {
      var logs = NativeBridge.getDebugLogs() || '';
      // 只在用户本来就在底部时才自动跟随; 用户往上翻看历史日志时不要被每 2s 拽回底部
      var atBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
      pre.textContent = logs || '(无日志)';
      if (atBottom) pre.scrollTop = pre.scrollHeight;
      return;
    } catch (e) {}
  }
  pre.textContent = '(日志不可用)';
}

function clearDebugLogs() {
  if (hasNativeBridge() && NativeBridge.clearDebugLogs) {
    try { NativeBridge.clearDebugLogs(); } catch (e) {}
  }
  loadDebugLogs();
  showToast('日志已清空');
}

// ===== 参数策略 =====
function setRequestPolicy(val) {
  state.requestPolicy = val;
  saveProfiles();   // 策略跟随配置, 不写全局
  document.querySelectorAll('.req-policy-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.val === val);
  });
  showToast(val === 'relay' ? '已切换为兼容中转扩展' : '已切换为 OpenAI 标准');
}

// ===== 历史搜索/筛选 =====
/** 从当前历史记录里提取用过的模型, 渲染成可点的 chip(只有一个模型时不显示) */
function renderHistoryModelFilter(history) {
  const host = document.getElementById('historyFilterGroup');
  if (!host) return;
  host.querySelectorAll('.hmf-chip').forEach(function (n) { n.remove(); });
  const models = Array.from(new Set((history || []).map(function (h) { return h.model; }).filter(Boolean)));
  if (models.length <= 1) {
    // 只有一个模型时筛选没意义; 顺手把残留的筛选值清掉, 免得看起来"少了记录"
    if (state.historyModelFilter) state.historyModelFilter = '';
    syncFilterOverflow();   // 没有模型 chip 时也要更新(可能不再溢出)
    return;
  }
  if (state.historyModelFilter && models.indexOf(state.historyModelFilter) < 0) state.historyModelFilter = '';
  const mk = function (label, val) {
    const b = document.createElement('button');
    b.className = 'history-filter-btn hmf-chip' + (state.historyModelFilter === val ? ' active' : '');
    b.textContent = label;
    b.title = val || '不按模型筛选';
    b.onclick = function () { setHistoryModel(val); };
    host.appendChild(b);
  };
  mk('模型: 全部', '');
  // 直接用完整模型名(它们本来就很短); modelShortName 需要家族对象, 这里没有
  models.slice(0, 6).forEach(function (m) { mk(m, m); });
  syncFilterOverflow();
}

/**
 * 筛选组是否横向溢出: 溢出时给右侧加渐隐, 提示还能右滑。
 * 必须延后到布局完成再量 —— chip 刚 append 时 scrollWidth 还是旧值,
 * 立即测会得到"不溢出", 渐隐永远不出现。
 */
function syncFilterOverflow() {
  const tb = document.querySelector('.history-toolbar');
  const g = document.getElementById('historyFilterGroup');
  if (!tb || !g) return;
  const apply = function () {
    tb.classList.toggle('is-overflowing', g.scrollWidth - g.clientWidth > 4);
  };
  apply();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
}

function setHistoryModel(m) {
  state.historyModelFilter = m || '';
  loadHistory();
}

function setHistoryMode(mode) {
  state.historyModeFilter = mode;
  safeSetItem('gpt_historyMode', mode);   // 记住筛选, 切页/重启后不重置
  document.querySelectorAll('.history-filter-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
  loadHistory();
}

/** 启动时恢复历史筛选(仅恢复状态与按钮高亮, 不触发渲染) */
function restoreHistoryMode() {
  const m = localStorage.getItem('gpt_historyMode');
  if (!m) return;
  state.historyModeFilter = m;
  document.querySelectorAll('.history-filter-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === m);
  });
}

// ===== 历史导入/导出 =====
/**
 * 导出历史。
 * 原来只导元数据(prompt/params/savedPath), 换机/重装后 savedPath 指向旧设备路径,
 * 导入回来全是"图已丢失"的空壳卡片 —— 用户以为备份过其实是空的。
 * 现在把每张图的字节读成 base64 内嵌进 JSON(带图备份), 导入时落盘还原。
 * 图多时文件会较大, 所以边读边计数, 读失败的单条用 savedPath 保留原样(降级, 不阻断)。
 */
async function exportHistory() {
  const history = getHistory();
  const name = 'GPTImage_history_' + Date.now() + '.json';
  // 历史本身上限 120 条, 空列表再打包只会得到一个 [] 文件, 用户以为备份成功。
  if (!history.length) {
    showToast('没有可导出的记录', 'warn');
    return;
  }
  showToast('正在打包 ' + history.length + ' 条记录(含图片)…', 'ok');
  // 峰值内存保护: 120 张 × 3MB 原图 → base64 后约 480MB。
  // 旧实现把所有条目塞进数组再一次性 JSON.stringify, 内存里同时存在
  // "base64 数组 + 拼好的大字符串" 两份 ≈ 1GB, WebView 直接 OOM 白屏。
  // 现在改成逐条拼接(读完就丢), 并对累计体积设硬上限, 超了降级为仅元数据。
  // 按字符串长度计: base64 全是 ASCII, 与实际字节近似; 中文提示词略少算,
  // 所以超限只会让导出比 150MB 稍小/稍大一点点, 不会再回到 1GB 量级。
  const MAX_EXPORT_BYTES = 150 * 1024 * 1024;
  let withImage = 0;
  let droppedForSize = 0;
  const parts = [];
  let accLen = 0;
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    const copy = Object.assign({}, h);
    // 单条不要带 showcase 之类的大冗余; b64 只在读成功时写
    delete copy._b64;
    if (h.savedPath && hasNativeBridge() && accLen < MAX_EXPORT_BYTES) {
      try {
        const b64 = await readImageB64(h.savedPath);
        if (b64 && b64.length > 100) {
          // 读完才知道真实大小: 加进去会顶穿上限就丢弃这张(只保留元数据),
          // 而不是先按平均值预估 —— 单张图可能从 100KB 到 10MB, 预估必然错。
          if (accLen + b64.length > MAX_EXPORT_BYTES) {
            droppedForSize++;
          } else {
            copy.b64 = b64;
            copy.mime = h.mime || ('image/' + (h.format || state.format));
            withImage++;
          }
        }
      } catch (e) {
        // 单个图读失败不影响整体导出
      }
    } else if (h.savedPath) {
      droppedForSize++;   // 已超上限: 后续条目一律只导元数据
    }
    const piece = JSON.stringify(copy);
    accLen += piece.length;
    parts.push(piece);
  }
  const json = '[' + parts.join(',\n') + ']';
  parts.length = 0;   // 释放分段数组, 只留最终字符串
  const meta = { exportedAt: Date.now(), count: history.length, withImage: withImage };
  try { jsLog('I', 'Export', '历史导出 ' + meta.count + ' 条, 含图 ' + meta.withImage + ' 条, ' + Math.round(json.length / 1024) + 'KB'); } catch (e) {}
  const doSave = function (payload, fname) {
    if (hasNativeBridge() && NativeBridge.exportTextFile) {
      let path = '';
      try { path = NativeBridge.exportTextFile(fname, payload, 'application/json') || ''; } catch (e) {}
      const sizeNote = droppedForSize > 0
        ? ('；' + droppedForSize + ' 条因超出体积上限只导了文字')
        : '';
      showToast(path ? ('已导出 ' + meta.withImage + '/' + meta.count + ' 条含图' + sizeNote + ' → ' + path) : '导出失败',
        path ? (droppedForSize > 0 ? 'warn' : 'ok') : 'error');
      return true;
    }
    return false;
  };
  if (doSave(json, name)) return;
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
  showToast('历史已导出(含 ' + meta.withImage + ' 张图)', 'ok');
  return;
}

/** 旧的同步导出(仅元数据), 保留供“快速导出清单”使用 */
function exportHistoryMetaOnly() {
  const history = getHistory();
  const json = JSON.stringify(history, null, 2);
  const name = 'GPTImage_history_meta_' + Date.now() + '.json';
  if (hasNativeBridge() && NativeBridge.exportTextFile) {
    let path = '';
    try { path = NativeBridge.exportTextFile(name, json, 'application/json') || ''; } catch (e) {}
    showToast(path ? '已导出清单到 ' + path : '导出失败', path ? 'ok' : 'error');
    return;
  }
  // 浏览器环境: 原方案
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  showToast('历史已导出');
}

// 导入上限按 file.size(字节)判断。导出上限是 150MB **字符**, 中文字符比字节少,
// 所以自己导出的文件字节数会略高于 150MB —— 留 50MB 余量, 否则自己的备份会被自己拒掉。
const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

/** 导入前置校验: 返回用户可读的错误文案, 通过则返回 ''。 */
function checkImportFile(file) {
  if (!file) return '没有选择文件';
  if (!file.size) return '备份文件是空的';
  if (file.size > MAX_IMPORT_BYTES) {
    const mb = Math.round(file.size / 1024 / 1024);
    return '备份文件过大（' + mb + 'MB），导入可能因内存不足失败。请分批导出后再导入';
  }
  return '';
}

function importHistory() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const why = checkImportFile(file);
    if (why) { showToast(why, 'error'); return; }
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target.result);
        if (!Array.isArray(data)) throw new Error('格式错误');
        // 带图备份: 每条若内嵌了 b64, 先落盘成本机文件再把 savedPath 换成新路径。
        // 否则换机导入后 savedPath 指向旧设备, 卡片全显示"图已丢失"。
        let restored = 0;
        let b64Count = 0;
        for (let i = 0; i < data.length; i++) {
          const h = data[i];
          if (!h || typeof h !== 'object') continue;
          const b64 = h.b64;
          delete h.b64;   // 不要把 base64 存进 localStorage(几百 MB 直接爆配额)
          if (!b64 || typeof b64 !== 'string' || b64.length < 100) continue;
          b64Count++;
          try {
            const fname = 'imported_' + (h.timestamp || Date.now()) + '_' + i + '.png';
            const newPath = await bridgeInvoke('saveToPrivateDirAsync', b64, fname);
            if (newPath && typeof newPath === 'string' && newPath.length > 4) {
              // 新路径是 string; 桥可能返回 JSON 包装
              h.savedPath = newPath;
              h.mime = h.mime || 'image/png';
              restored++;
            }
          } catch (e) {
            try { jsLog('W', 'Import', '第 ' + i + ' 条图片落盘失败: ' + (e && e.message)); } catch (_) {}
          }
        }
        const existing = getHistory();
        // 去重键: 有 id 用 id, 否则用 timestamp(老数据)。
        // 只用 timestamp 会把"同一毫秒生成的几张图"误判成重复, 导入时直接丢掉。
        // 导入进来的记录补一个 id, 后续删除/收藏才有稳定键。
        const keyOf = function (h) { return h && h.id ? h.id : 't' + (h && h.timestamp); };
        const seen = new Set();
        const deduped = [];
        data.concat(existing).forEach(h => {
          if (!h) return;
          const k = keyOf(h);
          if (seen.has(k)) return;
          seen.add(k);
          if (!h.id && typeof h.timestamp === 'number') h.id = newHistoryId();
          deduped.push(h);
        });
        // 上限与 saveToHistory 一致(120): 存 500 条会让 localStorage 更快超配额
        const trimmed = deduped.slice(0, 120);
        if (!safeSetItem('gpt_history', JSON.stringify(trimmed))) {
          showToast('导入失败：存储空间不足', 'error');
          return;
        }
        // 实际新进历史条数(去重 + 截断后)
        const beforeTs = new Set(existing.map(keyOf));
        const added = trimmed.filter(h => !beforeTs.has(keyOf(h))).length;
        const overflow = deduped.length > 120;
        loadHistory();
        const imgNote = b64Count > 0 ? ('，其中 ' + restored + '/' + b64Count + ' 张图已还原') : '';
        showToast('已导入 ' + added + ' 条记录' + imgNote + (overflow ? '（超出上限部分已丢弃）' : ''));
      } catch (err) {
        showToast('导入失败: ' + formatErr(err), 'error');
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

// ===== 提示词操作 =====
function clearPrompt() {
  const el = document.getElementById('promptInput');
  el.value = '';
  document.getElementById('charCount').textContent = '0';
}

// ===== 参考图 (多图 + 剪贴板) =====
function pickImage() {
  if (hasNativeBridge()) {
    NativeBridge.openImagePicker();
  } else {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = (e) => handleFileSelect(e);
    input.click();
  }
}

/** 添加参考图的统一入口: 一个按钮, 弹出三个来源(相册/用过的图/文件夹)。
 *  之前把两个按钮直接摆在虚线框里, 图标没有尺寸约束被撑满, 视觉上很丑。 */
function openAddImageSheet() {
  const body = document.createElement('div');
  body.className = 'src-list';
  const mk = function (icon, title, desc, onClick) {
    const b = document.createElement('button');
    b.className = 'src-item';
    b.innerHTML = '<span class="src-ico">' + icon + '</span>'
      + '<span class="src-txt"><b></b><i></i></span>'
      + '<span class="src-arrow">›</span>';
    b.querySelector('b').textContent = title;
    b.querySelector('i').textContent = desc;
    b.onclick = function () { closeReusePicker(); onClick(); };
    return b;
  };
  const I = {
    album: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  };
  body.appendChild(mk(I.history, '用过的图', '生成结果与上传过的参考图', openReusePicker));
  body.appendChild(mk(I.folder, '按文件夹选', '选一个目录，列出里面的图片', pickImageFromDirectory));
  body.appendChild(mk(I.album, '系统相册', '从手机相册选择（多选）', pickImage));
  _openReusePicker(body, '添加参考图');
}

// ===== 复用选择器: 从"生成结果 + 用过的参考图"里挑, 不用在系统相册翻 =====
// 系统相册几千张图里找一张要复用的图非常难, 而用户真正想复用的几乎都是自己生成过/上传过的。
function _reuseSources() {
  const out = [];
  const seen = new Set();
  const push = function (path, name, ts, tag) {
    if (!path || seen.has(path) || out.length >= 120) return;
    seen.add(path);
    out.push({ path: path, name: name || path.split('/').pop(), ts: ts || 0, tag: tag });
  };
  // 1. 生成历史(最新的在前)。也把"最近一次当参考图用过"的时间算进排序键,
  //    这样刚用过的图会排在前面, 连续迭代时不用每次往下翻。
  const recentlyUsed = (function () {
    const m = {};
    parseArray('gpt_recentRef').forEach(function (p, i) { m[p] = 1e15 - i; });
    return m;
  })();
  const hist = getHistory().slice().sort(function (a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
  hist.forEach(function (h) {
    if (h.savedPath) push(h.savedPath, h.name, h.timestamp, '生成');
    if (h.refSavedPath) push(h.refSavedPath, null, h.timestamp, '参考');
    (h.refSavedPaths || []).forEach(function (p) { push(p, null, h.timestamp, '参考'); });
  });
  // 2. 参考图历史(上传过但可能没用于生成) —— "用过的图"也包括这些
  parseArray('gpt_refHistory').forEach(function (r) {
    if (r && r.savedPath) push(r.savedPath, r.name, r.ts, '参考');
  });
  // 最近当参考图用过的排最前(稳定排序: 其余保持生成的倒序)
  out.sort(function (a, b) {
    const ra = recentlyUsed[a.path] || 0;
    const rb = recentlyUsed[b.path] || 0;
    if (ra === rb) return 0;
    return rb - ra;
  });
  return out;
}

function openReusePicker() {
  const items = _reuseSources();
  if (!items.length) {
    showToast('还没有生成或上传过的图片，可从相册或文件夹选择', 'warn');
    return;
  }
  const body = document.createElement('div');
  body.className = 'reuse-grid';
  items.forEach(function (it) {
    const cell = document.createElement('button');
    cell.className = 'reuse-cell';
    cell.title = it.name;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    cell.appendChild(img);
    const tag = document.createElement('span');
    tag.className = 'reuse-tag';
    tag.textContent = it.tag;
    cell.appendChild(tag);
    // 便捷性: 点击即加入并打勾, 面板不关 —— 连续挑多张不用反复打开;
    // 长按看大图确认是不是要的那张。
    let lpTimer = null, lpFired = false;
    cell.addEventListener('touchstart', function () {
      lpFired = false;
      lpTimer = setTimeout(function () { lpFired = true; _peekImage(it.path); }, 500);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
      cell.addEventListener(ev, function () { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } });
    });
    cell.onclick = function () {
      if (lpFired) { lpFired = false; return; }
      if (cell.classList.contains('picked')) return;
      cell.classList.add('picked');
      cachedReadFile(it.path).then(function (dataUrl) {
        const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
        if (!m) { cell.classList.remove('picked'); showToast('这张图已不在了', 'error'); return; }
        return addRefImage(m[2], it.name, m[1]).then(function () {
          _bumpReuseCount(1);
          _markRecentRef(it.path);
        }).catch(function (e) {
          cell.classList.remove('picked');
          showToast('添加失败: ' + formatErr(e), 'error');
        });
      });
    };
    body.appendChild(cell);
    // 缩略图按需读, 逐张填充(避免一次性读 120 张原图); 读不到要给占位, 否则是一个空框
    const markLost = function () {
      if (!cell.isConnected || img.getAttribute('src')) return;
      cell.classList.add('lost');
      img.remove();
      const ph = document.createElement('span');
      ph.className = 'reuse-lost';
      ph.textContent = '已失效';
      cell.appendChild(ph);
    };
    cachedReadFile(it.path).then(function (u) {
      if (!u) return markLost();
      if (cell.isConnected) img.src = u;
    }).catch(markLost);
  });
  _openReusePicker(body, '选择用过的图片');
}

// ===== 按目录选图: SAF 选文件夹 → 原生列图片 → 网格选择 =====
function pickImageFromDirectory() {
  if (!hasNativeBridge() || !NativeBridge.pickImageDirectory) {
    showToast('当前版本不支持文件夹选择', 'warn');
    return;
  }
  bridgeInvoke('pickImageDirectory').then(function (treeUri) {
    if (!treeUri) return;   // 用户取消
    showToast('正在读取文件夹...');
    safeSetItem('gpt_lastDir', treeUri);
    return bridgeInvoke('listImagesInDirectory', treeUri).then(function (list) {
      const arr = Array.isArray(list) ? list : [];
      if (!arr.length) { showToast('这个文件夹里没有图片', 'warn'); return; }
      _openDirImageGrid(arr, treeUri);
    });
  }).catch(function (e) { showToast('读取文件夹失败: ' + formatErr(e), 'error'); });
}

function _openDirImageGrid(list, treeUri) {
  const body = document.createElement('div');
  body.className = 'reuse-grid';
  const head = document.createElement('div');
  head.className = 'reuse-head';
  head.textContent = '共 ' + list.length + ' 张，点选加入参考图';
  body.appendChild(head);
  list.forEach(function (f) {
    const cell = document.createElement('button');
    cell.className = 'reuse-cell';
    cell.title = f.name + (f.size ? ' · ' + Math.round(f.size / 1024) + 'KB' : '');
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    cell.appendChild(img);
    const tag = document.createElement('span');
    tag.className = 'reuse-tag';
    tag.textContent = f.name.length > 12 ? f.name.slice(0, 10) + '…' : f.name;
    cell.appendChild(tag);
    cell.onclick = function () {
      if (cell.classList.contains('picked')) return;
      cell.classList.add('picked');
      bridgeInvoke('readImageUriAsync', f.uri).then(function (dataUrl) {
        const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
        if (!m) { cell.classList.remove('picked'); showToast('读取失败（可能超过 10MB）', 'error'); return; }
        return addRefImage(m[2], f.name, m[1]).then(function () { _bumpReuseCount(1); })
          .catch(function (e) { cell.classList.remove('picked'); showToast('添加失败: ' + formatErr(e), 'error'); });
      }).catch(function () { cell.classList.remove('picked'); });
    };
    body.appendChild(cell);
    // 缩略图惰性加载: 进入视口再读
    const io = new IntersectionObserver(function (es) {
      if (!es.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      bridgeInvoke('readImageUriAsync', f.uri).then(function (u) {
        if (u && cell.isConnected) img.src = u;
      }).catch(function () {});
    });
    io.observe(cell);
  });
  _openReusePicker(body, '文件夹图片');
}

// 轻量全屏抽屉(自建, 不与 dialog/modelSheet 抢 DOM)
let _reusePickerEl = null;
function _openReusePicker(body, title) {
  closeReusePicker();
  _reuseCount = 0;
  const mask = document.createElement('div');
  mask.className = 'reuse-mask';
  const panel = document.createElement('div');
  panel.className = 'reuse-panel';
  const head = document.createElement('div');
  head.className = 'reuse-panel-head';
  const t = document.createElement('span');
  t.textContent = title;
  const x = document.createElement('button');
  x.className = 'reuse-close';
  x.textContent = '✕';
  x.onclick = closeReusePicker;
  head.appendChild(t);
  const hint = document.createElement('span');
  hint.id = 'reuseCountHint';
  hint.className = 'reuse-count';
  hint.textContent = _reuseCount > 0 ? ('已选 ' + _reuseCount + ' 张') : '';
  head.appendChild(hint);
  head.appendChild(x);
  panel.appendChild(head);
  const scroll = document.createElement('div');
  scroll.className = 'reuse-panel-body';
  scroll.appendChild(body);
  panel.appendChild(scroll);
  mask.appendChild(panel);
  mask.onclick = function (e) { if (e.target === mask) closeReusePicker(); };
  document.body.appendChild(mask);
  _reusePickerEl = mask;
}

let _reuseCount = 0;
function _bumpReuseCount(n) {
  _reuseCount += n;
  const el = document.getElementById('reuseCountHint');
  if (el) el.textContent = '已选 ' + _reuseCount + ' 张';
  if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
}

/** 长按看大图: 挑图时最常见的需求是"确认是不是这张" */
let _peekMask = null;
function _peekImage(src) {
  if (!src) return;
  if (_peekMask) { _peekMask.remove(); _peekMask = null; }
  const mask = document.createElement('div');
  mask.className = 'peek-mask';
  const img = document.createElement('img');
  img.src = src;
  mask.appendChild(img);
  mask.onclick = function () { mask.remove(); if (_peekMask === mask) _peekMask = null; };
  document.body.appendChild(mask);
  _peekMask = mask;
}

/** 记录最近被当作参考图用过的路径(最多 30 条), 供复用选择器排序 */
function _markRecentRef(path) {
  if (!path) return;
  const arr = parseArray('gpt_recentRef').filter(function (p) { return typeof p === 'string' && p !== path; });
  arr.unshift(path);
  safeSetItem('gpt_recentRef', JSON.stringify(arr.slice(0, 30)));
}

/** 历史卡片的"更多"菜单: 收藏 / 删除。
 *  原来这两个按钮常驻在信息条里, 150px 宽的卡片上把提示词挤成 "赛…" 一个字。 */
/** 焚决页的"更多": 导入 / 导出 这类低频操作, 从工具栏收进来, 一行只留高频项 */
function openPromptMore() {
  const body = document.createElement('div');
  body.className = 'src-list';
  const mk = function (label, desc, onClick) {
    const b = document.createElement('button');
    b.className = 'src-item';
    b.innerHTML = '<span class="src-txt"><b></b><i></i></span><span class="src-arrow">›</span>';
    b.querySelector('b').textContent = label;
    b.querySelector('i').textContent = desc;
    b.onclick = function () { closeReusePicker(); onClick(); };
    return b;
  };
  body.appendChild(mk('导入焚决', '从 JSON 文件合并到当前库', importPrompts));
  body.appendChild(mk('导出焚决', '把当前库导出为 JSON 文件', exportPrompts));
  _openReusePicker(body, '焚决库');
}

function openHistoryActions(key) {
  const history = getHistory();
  const item = history.find(function (h) { return historyKey(h) === key || String(h.timestamp) === String(key); });
  if (!item) { showToast('记录已不存在', 'warn'); return; }
  const isFav = state.favHistory.includes(historyKey(item));
  const body = document.createElement('div');
  body.className = 'src-list';
  const mk = function (label, danger, onClick) {
    const b = document.createElement('button');
    b.className = 'src-item' + (danger ? ' danger' : '');
    const t = document.createElement('span');
    t.className = 'src-txt';
    const bb = document.createElement('b');
    bb.textContent = label;
    t.appendChild(bb);
    b.appendChild(t);
    b.onclick = function () { closeReusePicker(); onClick(); };
    return b;
  };
  body.appendChild(mk(isFav ? '取消收藏' : '收藏', false, function () { toggleFavHistory(historyKey(item)); }));
  body.appendChild(mk('填入生成页', false, function () { reuseHistoryItem(historyKey(item)); }));
  body.appendChild(mk('预览大图', false, function () { openPreview(item, ''); }));
  body.appendChild(mk('删除', true, function () { confirmDeleteHistory(historyKey(item)); }));
  _openReusePicker(body, '这张图');
}

function closeReusePicker() {
  if (_reusePickerEl && _reusePickerEl.parentNode) _reusePickerEl.parentNode.removeChild(_reusePickerEl);
  _reusePickerEl = null;
  if (_peekMask) { _peekMask.remove(); _peekMask = null; }
}

function handleFileSelect(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) { return; }
  files.forEach(f => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const b64 = ev.target.result.split(',')[1];
      addRefImage(b64, f.name, f.type).catch(function(e){ jsLog('W','Ref','参考图落盘失败: '+e.message); });
    };
    reader.readAsDataURL(f);
  });
  e.target.value = '';
}

// 参考图上限(数量 + 单张字节): 只限数量的时代, 6 张 × 几十 MB 就能 OOM
const REF_MAX_COUNT = 6;
const REF_MAX_BYTES = Math.round(10 * 1024 * 1024 * 1.37);   // base64 字符数上限

/** 过滤掉超限的参考图, 返回可用数组(用于历史复用/画布保存等绕过 addRefImage 的路径) */
function sanitizeRefs(refs, sourceLabel) {
  const arr = Array.isArray(refs) ? refs : [];
  const out = [];
  let tooBig = 0, overflow = 0;
  for (let i = 0; i < arr.length; i++) {
    const r = arr[i];
    if (!r || !r.b64) continue;
    if (r.b64.length > REF_MAX_BYTES) { tooBig++; continue; }
    if (out.length >= REF_MAX_COUNT) { overflow++; continue; }
    out.push(r);
  }
  if (tooBig) showToast((sourceLabel || '参考图') + '中有 ' + tooBig + ' 张超过 10MB, 已跳过', 'warn');
  if (overflow) showToast('最多 ' + REF_MAX_COUNT + ' 张参考图, ' + overflow + ' 张已忽略', 'warn');
  return out;
}

// 添加一张参考图 (b64 不带前缀)
async function addRefImage(b64, name, mime) {
  if (!b64) return;
  const MAX_REF = REF_MAX_COUNT;   // 图生视频只用第 1/2 张, 图生图模型通常也吃不下更多; 给了上限避免误传几十张
  if (state.references.length >= MAX_REF) {
    showToast('最多支持 ' + MAX_REF + ' 张参考图，已忽略「' + (name || '新图片') + '」', 'warn');
    return;
  }
  // 只限数量不够: 参考图以原始 base64 常驻内存(6 张 × 数十 MB 可直接 OOM),
  // 且每张还要再乘一次发送时的 data URL 拼接开销
  const MAX_REF_BYTES = REF_MAX_BYTES;
  if (b64.length > MAX_REF_BYTES) {
    showToast('图片过大（超过 10MB），请压缩后再作为参考图', 'error');
    return;
  }
  state.references.push({ b64, name: name || ('ref_' + state.references.length + '.png'), mime: mime || 'image/png' });
  state.refImageB64 = state.references[0].b64;
  state.refImageName = state.references[0].name;
  renderRefList();
  // 视频模式只认第 1(首帧)/第 2(尾帧)张, 多传的要明确告知, 否则用户以为都生效了
  if (state.taskType === 'video' && state.references.length > 2) {
    showToast('图生视频只使用前 2 张参考图（首帧/尾帧），其余 ' + (state.references.length - 2) + ' 张会被忽略', 'warn');
  }
  // 落盘参考图到私有目录 + 记录到参考图历史(供历史页管理/对比原图用)
  await saveRefToHistoryAndDisk(b64, name, mime);
}

/** 把参考图落盘到私有目录并记入参考图历史(异步桥: 同步版会卡 JS 线程)。
 *  addRefImage 与画板导出共用。 */
// 参考图历史的读-改-写必须串行: 多选图片/paste 与画布保存可能并发,
// 各读各写会互相覆盖(后写的把先写的那条冲掉, 而文件已在磁盘上 → 孤儿文件)
let _refHistoryWriteQueue = Promise.resolve();

async function saveRefToHistoryAndDisk(b64, name, mime) {
  if (!b64 || !hasNativeBridge() || !NativeBridge.saveToPrivateDirAsync) return;
  const ext = mime === 'image/jpeg' ? 'jpg' : (mime === 'image/webp' ? 'webp' : (mime === 'image/gif' ? 'gif' : 'png'));
  const refName = 'ref_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) + '.' + ext;
  let saved = '';
  try {
    saved = await bridgeInvoke('saveToPrivateDirAsync', b64, refName).catch(() => '');
  } catch (e) {
    jsLog('W', 'Ref', '参考图落盘失败: ' + (e && e.message));
    return;
  }
  if (!saved) return;
  const hash = simpleHash(b64);
  _refHistoryWriteQueue = _refHistoryWriteQueue.then(function () {
    const rh = parseArray('gpt_refHistory').filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; });
    // 同张参考图(按内容指纹)去重: 重复则删除旧文件并移到最前, 不重复落盘
    const dup = rh.findIndex(function (x) { return x.hash === hash; });
    if (dup >= 0) {
      const old = rh[dup];
      if (old && old.savedPath && NativeBridge.deleteSavedFile) {
        try { NativeBridge.deleteSavedFile(old.savedPath); } catch (e) {}
        invalidateFileCache(old.savedPath);   // 删了文件必须同时清读图缓存, 否则缓存里的旧图会一直命中
      }
      rh.splice(dup, 1);
    }
    rh.unshift({ savedPath: saved, name: name || '参考图', mime: mime || 'image/png', ts: Date.now(), hash: hash });
    // 参考图历史上限(默认 60 张)。页面文案写的是"不自动删除", 所以超限时只把最旧的
    // 记录移出列表, **不删磁盘文件** —— 原实现会 deleteSavedFile, 用户上传第 61 张时
    // 最早那张连图一起消失, 与页面上"不自动删除"的承诺直接矛盾。
    const MAX_REF_HIST = 60;
    let overflowN = 0;
    while (rh.length > MAX_REF_HIST) {
      rh.pop();
      overflowN++;
    }
    if (overflowN > 0) {
      showToast('参考图历史已达上限 60 条，最早 ' + overflowN + ' 条已移出列表（原图仍保留在保存目录）', 'warn');
    }
    safeSetItem('gpt_refHistory', JSON.stringify(rh));
  }).catch(function (e) {
    // 同 _historyWriteQueue: 链条不能因一次异常永久变 rejected
    try { jsLog('E', 'Ref', '参考图历史写入失败: ' + (e && e.message)); } catch (_) {}
  });
  return _refHistoryWriteQueue;
}

// 简单内容指纹(参考图去重)
function simpleHash(str) {
  var h = 5381;
  for (var i = 0; i < str.length; i++) { h = ((h << 5) + h + str.charCodeAt(i)) | 0; }
  return String(h);
}

// 移除某张参考图
function removeRefImage(idx) {
  if (typeof idx === 'number') {
    state.references.splice(idx, 1);
  } else {
    state.references = [];
  }
  state.refImageB64 = state.references.length ? state.references[0].b64 : null;
  state.refImageName = state.references.length ? state.references[0].name : null;
  // 蒙版是画板针对某一张图画的, 参考图变了蒙版必然不再对应 → 清掉, 否则下一张图会被局部编辑
  state.maskB64 = null;
  if (typeof renderRefList === 'function') renderRefList();
}

// 渲染参考图网格
/** 生成参考图缩略图(<=200px 边长): 列表里显示原图 base64 会让 6 张图占十几 MB DOM,
 *  且每次重渲染都重新解码。缩略图只有几十 KB。失败时回退原图。 */
const _refThumbCache = new Map();   // b64 前 64 字符 → dataURL
// path → 缩略图 dataURL。_refThumbCache 的 key 是图片内容指纹, 而切页重建 DOM 时手里
// 只有 path, 按内容指纹查不到 → 每次切回历史页都会先把 3.2MB 原图读一遍(~171ms/张)
// 才发现缩略图其实早就有, 这是"每次切历史页都要重新加载"的直接原因。
const _pathThumbCache = new Map();
const _PATH_THUMB_MAX = 200;
function _pathThumbSet(path, url) {
  if (!path || typeof url !== 'string' || !url) return;
  if (_pathThumbCache.has(path)) _pathThumbCache.delete(path);   // 命中即移到队尾(近似 LRU)
  _pathThumbCache.set(path, url);
  while (_pathThumbCache.size > _PATH_THUMB_MAX) {
    _pathThumbCache.delete(_pathThumbCache.keys().next().value);
  }
}
function makeRefThumb(b64, mime, cb) {
  // 支持传入完整 dataURL(路径读图的结果)或纯 base64
  const B = b64 || '';
  const isDataUrl = B.startsWith('data:');
  const key = B.length + '|' + B.slice(0, 32) + '|' + B.slice(-32);
  if (_refThumbCache.has(key)) { cb(_refThumbCache.get(key)); return; }
  const img = new Image();
  const full = isDataUrl ? B : ('data:' + (mime || 'image/png') + ';base64,' + B);

  // 临时 Image 的解码位图挂在 img 上, 不清 src/不摘回调就一直不可回收:
  // 单张 1024x1792 的位图是 7.3MB, 真机实测滚到 42 张时堆已到 496MB,
  // 滚满 120 张时会把 1078MB 的堆上限顶穿 —— 这是历史页"越滚越卡最后闪退"的直接原因。
  const releaseImg = function () {
    try { img.onload = null; img.onerror = null; img.src = ''; } catch (e) {}
  };
  const put = function (url) {
    // 上限要覆盖历史页条目数(120) + 参考图历史(60), 否则滚动到底再回来缩略图会全部重算
    // (每张都要重新解码原图再缩放, 是历史页滚动卡顿的主因)。
    if (_refThumbCache.size > 200) {
      const first = _refThumbCache.keys().next().value;
      const old = _refThumbCache.get(first);
      // blob: URL 不 revoke 会一直占着底层 Blob(每张约 30KB)
      if (typeof old === 'string' && old.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(old); } catch (e) {}
      }
      _refThumbCache.delete(first);
    }
    _refThumbCache.set(key, url);
    releaseImg();
    cb(url);
  };

  img.onload = function () {
    // 缩略图尺寸必须按 devicePixelRatio 算: 固定 200px 在 dpr 2.75 的手机上,
    // 历史卡片(约 176 CSS px, 需要约 484 物理像素)会被放大 2.4 倍显示 → 明显发糊。
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const MAX = Math.min(512, Math.max(200, Math.round(180 * dpr)));
    const k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));

    // 曾经试过 createImageBitmap(img, {resizeWidth}) + OffscreenCanvas.convertToBlob,
    // 想借浏览器内部线程把解码/缩放到主线程外。实测反而更差: 它要求 img 先完整解码,
    // 26 张 1024x1792 的位图同时驻留把堆从 10MB 推到 368MB, GC 停顿造出 444ms 的长任务,
    // 比原来的 127ms 还长。这条路径要成立必须先有 Blob(而不是 dataURL + Image 元素),
    // 属于桥契约级别的改动, 不在本次范围。保持 canvas 同步路径。
    (function legacyCanvasThumb() {
      try {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        // 缩小图片时开启高质量重采样, 默认的 low 会让细节糊成一片
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        let url = c.toDataURL('image/webp', 0.85);
        if (!url || url.indexOf('image/webp') < 0) url = c.toDataURL('image/jpeg', 0.85);
        put(url);
      } catch (e) { releaseImg(); cb(full); }
    })();
  };
  img.onerror = function () { releaseImg(); cb(full); };
  img.src = full;
}

function renderRefList() {
  const list = document.getElementById('refList');
  const area = document.querySelector('.ref-image-area');
  if (!list) return;
  list.innerHTML = '';
  const isVideoMode = state.taskType === 'video';
  const n = state.references.length;
  state.references.forEach((r, i) => {
    const div = document.createElement('div');
    div.className = 'ref-item';
    // 图生视频: 前两张有明确语义(首帧/尾帧), 标出来否则用户不知道顺序意味着什么
    const roleBadge = (isVideoMode && i === 0) ? '<span class="ref-role">首帧</span>'
      : (isVideoMode && i === 1) ? '<span class="ref-role">尾帧</span>' : '';
    // 重排序: 多张时给左右移动按钮(首/尾只显示可用的那一侧)
    const moveHtml = (n > 1)
      ? ((i > 0 ? '<button class="ref-move ref-move-l" onclick="event.stopPropagation();moveRefImage(' + i + ',-1)" aria-label="前移">‹</button>' : '')
        + (i < n - 1 ? '<button class="ref-move ref-move-r" onclick="event.stopPropagation();moveRefImage(' + i + ',1)" aria-label="后移">›</button>' : ''))
      : '';
    div.innerHTML = '<img alt="参考图">' + roleBadge + moveHtml
      + '<button class="ref-remove" onclick="event.stopPropagation();removeRefImage(' + i + ')" aria-label="移除参考图">✕</button>';
    list.appendChild(div);
    const im = div.querySelector('img');
    // 用缩略图填充(原图 base64 会让 DOM 常驻十几 MB, 且每次重渲染都重新解码)
    makeRefThumb(r.b64, r.mime, function (url) {
      if (im && im.isConnected) im.src = url;
    });
  });
  if (area) area.style.borderStyle = state.references.length ? 'solid' : 'dashed';
  // 反推工具需要有图才有意义: 无参考图时收起, 避免首屏被 4 个大按钮占满
  const tools = document.getElementById('refTools');
  if (tools) tools.classList.toggle('hidden', state.references.length === 0);
}

/**
 * 参考图重排序。图生视频里第 1/2 张分别是首帧/尾帧, 顺序有实际意义;
 * 图生图的首张也会被当作主参考图, 所以顺序同样重要。
 */
function moveRefImage(i, dir) {
  const arr = state.references;
  const j = i + dir;
  if (j < 0 || j >= arr.length) return;
  const tmp = arr[i];
  arr[i] = arr[j];
  arr[j] = tmp;
  // 第 1 张变了 → 这三个"主参考"字段要跟着走
  state.refImageB64 = arr.length ? arr[0].b64 : null;
  state.refImageName = arr.length ? arr[0].name : null;
  // 蒙版是画板针对原来那张首图画的, 顺序变了必然不再对应
  state.maskB64 = null;
  renderRefList();
  if (typeof vibrate === 'function') vibrate(15);
}

// 剪切板粘贴图片作参考图 (Ctrl+V / 长按粘贴)
function pasteRefFromClipboard(e) {
  const items = (e.clipboardData || e.srcElement?.clipboardData || window.clipboardData)?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      const blob = item.getAsFile();
      if (!blob) continue;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const b64 = ev.target.result.split(',')[1];
        addRefImage(b64, 'pasted.png', blob.type).catch(function(e){ jsLog('W','Ref','参考图落盘失败: '+e.message); });
        showToast('已粘贴剪贴板图片作参考图');
      };
      reader.readAsDataURL(blob);
      break;
    }
  }
}

// ===== 图片反推提示词 (视觉模型) — 独立选图, 结合当前提示词反推完整提示词 =====
function reversePromptFromRef() {
  if (!state.visionModel) { showToast('请先在设置中配置视觉模型', 'error'); return; }
  if (!state.visionApiKey) { showToast('请先配置视觉模型 API Key', 'error'); return; }
  showToast('请选择一张图片');
  pickSingleImage(function(img) { reversePromptFromImage(img); });
}

// 以上 4 个 AI 任务的守卫入口(防止连点重复请求、重复计费)
function reversePromptFromImage(img) {
  return runAiTask('反推提示词', function () { return __impl_reversePromptFromImage(img); });
}
function fillFeaturesFromRef() {
  return runAiTask('填充特征', function () { return __impl_fillFeaturesFromRef(); });
}
function reversePoseFromImage(img) {
  return runAiTask('姿态反推', function () { return __impl_reversePoseFromImage(img); });
}
function refinePromptWithImage(btn) {
  return runAiTask('完善提示词', function () { return __impl_refinePromptWithImage(btn); });
}

/**
 * 视觉类请求(反推/填充/姿态/完善)回来时安全写回提示词。
 * 这类请求最长 180s, 期间用户很可能继续在输入框里写东西 —— 无条件覆盖会把新写的内容
 * 直接冲掉, 且无从恢复。所以: 输入框没变才直接写; 变了就只提示, 由用户点按钮决定。
 * @param {string} baseline 请求发起时的输入框内容
 * @param {string} value    要写入的新内容
 * @param {string} okMsg    正常写入时的提示
 */
function _applyVisionResult(baseline, value, okMsg) {
  const input = document.getElementById('promptInput');
  const counter = document.getElementById('charCount');
  if (!input) return;
  const now = input.value;
  if (baseline && now !== baseline) {
    showToast('已完成，但你已编辑提示词，未覆盖', 'warn', {
      label: '用新结果',
      onClick: function () {
        input.value = value;
        if (counter) counter.textContent = value.length;
        showToast('已填入新结果');
      },
    });
    return;
  }
  input.value = value;
  if (counter) counter.textContent = value.length;
  showToast(okMsg);
}

async function __impl_reversePromptFromImage(img) {
  if (!img || !img.b64) { showToast('未选择图片', 'error'); return; }
  const promptInput = document.getElementById('promptInput');
  const cur = promptInput ? promptInput.value.trim() : '';
  jsLog('I', 'Vision', '反推提示词开始, model=' + state.visionModel + ', img_len=' + img.b64.length + ', prompt_len=' + cur.length);
  showToast('正在反推提示词...');
  // 迭代完善: 只有"同一张图"且"没生成"再次点反推时, 才带上上次反推提示词让 LLM 完善它(不改预设)
  const lastPrompt = state.lastReversePrompt;
  // 用内容指纹比较而非整串 base64: 4MB 字符串逐字符比较既慢, lastReverseRef 又会常驻一份副本
  const isIterate = !!lastPrompt && !!img.b64 && state.lastReverseRef === simpleHash(img.b64);
  // 记下请求发起时的输入框内容: 反推最长 180s, 期间用户完全可能继续写提示词。
  // 回来时若输入框已变, 不能无条件覆盖(会把用户新写的内容冲掉)。
  const _inputAtStart = promptInput ? promptInput.value : '';
  try {
    const url = apiUrl(state.visionBaseUrl, '/chat/completions');
    const messages = [
      // 本次临时反推要求优先(仅一次), 否则用持久化默认
      { role: 'system', content: state.tempReversePrompt || getReverseDefault() },
    ];
    if (isIterate) {
      messages.push({ role: 'assistant', content: lastPrompt });
      messages.push({ role: 'user', content: [
        { type: 'text', text: '这是我上一次反推的提示词，请对照这张图片完善它（在原有基础上补充/修正，不要推翻重写，用中文输出，只输出完善后的提示词）。' },
        { type: 'image_url', image_url: { url: 'data:' + (img.mime || 'image/png') + ';base64,' + img.b64, detail: 'auto' } },
      ] });
    } else {
      const baseText = cur ? ('这是我当前生图提示词：\n' + cur + '\n\n') : '';
      messages.push({ role: 'user', content: [
        { type: 'text', text: baseText + '请结合这张图片反推一份可用于 AI 生图的完整中文提示词（覆盖人物外貌/服饰/瞳色/发色/发饰/表情/姿态/光线/背景/环境氛围/画面风格等细节，能判断的都写进去）。只输出提示词本身，不要任何解释。' },
        { type: 'image_url', image_url: { url: 'data:' + (img.mime || 'image/png') + ';base64,' + img.b64, detail: 'auto' } },
      ] });
    }
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + state.visionApiKey,
      'Content-Type': 'application/json',
    }, {
      model: state.visionModel,
      messages: messages,
      // DeepSeek 推理模型: 禁用 thinking 让最终答案直接输出到 content
      thinking: { type: 'disabled' },
      max_tokens: 1200,
    });
    jsLog('I', 'Vision', '反推响应 status=' + resp.status);
    const data = parseRespJSON(resp);
    if (resp.status !== 200) {
      jsLog('E', 'Vision', '反推HTTP错误 ' + resp.status + ': ' + String(resp.body).slice(0, 600));
      throwIfNotOk(resp, data);
    }
    // 兼容 content 为字符串或数组(OpenAI/DeepSeek 风格)
    let content = '';
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (msg) {
      if (typeof msg.content === 'string') content = msg.content;
      else if (Array.isArray(msg.content)) {
        content = msg.content.map(function(b) { return b.text || b.content || ''; }).join('');
      }
      // DeepSeek 推理模型把最终输出放 reasoning_content
      if (!content && msg.reasoning_content) content = msg.reasoning_content;
    }
    if (!content && data.output_text) content = data.output_text;
    if (!content && data.message && typeof data.message === 'string') content = data.message;
    if (!content && data.result && typeof data.result === 'string') content = data.result;
    if (!content && data.output) {
      content = JSON.stringify(data.output).replace(/[\[\]{}\"]/g, '');
    }
    // 仍为空则记录响应到日志便于排查
    if (!content) {
      jsLog('E', 'Vision', '反推无内容, resp=' + String(resp.body).slice(0, 800));
      throw new Error('视觉模型未返回结果');
    }
    jsLog('I', 'Vision', '反推成功, 长度=' + content.length);
    const finalPrompt = content.trim();
    // 记录为"上一次反推提示词"供下次迭代完善
    state.lastReversePrompt = finalPrompt;
    state.lastReverseRef = img.b64 ? simpleHash(img.b64) : '';
    _applyVisionResult(_inputAtStart, finalPrompt, isIterate ? '已基于上次完善反推提示词' : '反推完成，已填入提示词');
    // 本次临时反推要求用完即清, 下次恢复默认
    state.tempReversePrompt = '';
  } catch (e) {
    jsLog('E', 'Vision', '反推失败: ' + e.message);
    showToast('反推失败: ' + formatErr(e), 'error');
  }
}

// 切换生成图是否选中用于完善
function toggleRefineSelect(el, srcArg) {
  // refineSelected 存结果区索引(存完整 base64 会让每勾一张就复制一份 ~4MB 字符串)
  const ri = el && el.dataset ? parseInt(el.dataset.ri, 10) : -1;
  const key = (!isNaN(ri) && ri >= 0) ? ri : (srcArg || (el && el.dataset ? el.dataset.src : null));
  if (key === null || key === undefined) return;
  const idx = state.refineSelected.indexOf(key);
  let on;
  if (idx >= 0) { state.refineSelected.splice(idx, 1); on = false; }
  else { state.refineSelected.push(key); on = true; }
  if (el && el.classList) el.classList.toggle('on', on);
  const item = el && el.closest ? el.closest('.result-item') : null;
  if (item) item.classList.toggle('refine-selected', on);
  updateRefineCount();
}

/** 把 refineSelected(索引或旧版 src) 统一解析成 src 数组 */
function selectedResultSrcs() {
  return state.refineSelected.map(function (k) {
    if (typeof k === 'number') {
      const img = _resultImages[k];
      if (!img) return null;
      const _im = (img.mime || ('image/' + (img.format || state.format)));
    return img.b64 ? ('data:' + _im + ';base64,' + img.b64) : img.url;
    }
    return k;   // 兼容旧数据(直接存了 src)
  }).filter(Boolean);
}

// ===== 填充人物特征: 根据参考图, 补/填充人物特征进现有提示词 =====
async function __impl_fillFeaturesFromRef() {
  if (!state.references.length) { showToast('请先上传参考图', 'error'); return; }
  if (!state.visionModel) { showToast('请先在设置中配置视觉模型', 'error'); return; }
  if (!state.visionApiKey) { showToast('请先配置视觉模型 API Key', 'error'); return; }
  const promptInput = document.getElementById('promptInput');
  const curPrompt = promptInput ? promptInput.value.trim() : '';
  if (!curPrompt) { showToast('请先填入提示词（预设/复制）', 'error'); return; }
  showToast('正在填充人物特征...');
  const _inputAtStart = promptInput ? promptInput.value : '';
  try {
    // 多张参考图全部分析，综合提取人物特征
    const contentParts = [
      { type: 'text', text: '我的提示词：\n' + curPrompt },
    ];
    state.references.forEach(function(r, i) {
      contentParts.push({ type: 'image_url', image_url: { url: 'data:' + (r.mime || 'image/png') + ';base64,' + r.b64, detail: 'auto' } });
    });
    contentParts.push({ type: 'text', text: '以上是 ' + state.references.length + ' 张参考图（可能含不同角度/全身/细节）。请综合全部参考图提取准确的人物特征（外貌/瞳色/发色/发饰/服饰/表情/姿态等），把人物部分整体替换原提示词中的相关描写并融合为一条完整新提示词；非人物部分（风格/光线/背景/氛围/画面构成）保留原提示词。禁止在末尾追加补充。' });
    jsLog('I', 'Vision', '填充: refs=' + state.references.length + ', prompt_len=' + curPrompt.length);
    const url = apiUrl(state.visionBaseUrl, '/chat/completions');
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + state.visionApiKey,
      'Content-Type': 'application/json',
    }, {
      model: state.visionModel,
      messages: [
        { role: 'system', content: '你是人物特征填充专家。用户给若干张参考图（可能多张，含不同角度/全身/细节）和一段提示词，你综合所有参考图提取人物特征（外貌/瞳色/发色/发饰/服饰/表情/姿态等），把这些特征整体融入并重写原提示词，输出一条全新的完整提示词。关键要求：① 原提示词中描写人物的部分（容貌、发型、服饰、体态等）一律以参考图提取的准确特征整体替换，不是简单在末尾追加一句；② 非人物部分（风格、光线、背景、氛围、画面构成、镜头/画质等）原样保留；③ 最终输出是融合后的一条完整提示词（覆盖原提示词全部要点加参考图人物特征），自成一句/一段，不要出现「原提示词+补充」的拼接痕迹。必须用中文输出，只输出融合后的完整提示词，不要任何解释、标题、编号或格式标记。' },
        { role: 'user', content: contentParts },
      ],
      thinking: { type: 'disabled' },
      max_tokens: 1200,
    });
    const data = parseRespJSON(resp);
    if (resp.status !== 200) { jsLog('E', 'Vision', '填充失败 ' + resp.status + ': ' + String(resp.body).slice(0, 500)); throwIfNotOk(resp, data); }
    let content = '';
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (msg) {
      if (typeof msg.content === 'string') content = msg.content;
      else if (Array.isArray(msg.content)) content = msg.content.map(function(b) { return b.text || b.content || ''; }).join('');
      if (!content && msg.reasoning_content) content = msg.reasoning_content;
    }
    if (!content) throw new Error('视觉模型未返回结果');
    const filled = content.trim();
    _applyVisionResult(_inputAtStart, filled, '人物特征已填充进提示词');
  } catch (e) {
    jsLog('E', 'Vision', '填充失败: ' + e.message);
    showToast('填充失败: ' + formatErr(e), 'error');
  }
}

// ===== 姿态反推: 选一张图片(不加入参考图), 结合当前提示词反推人物姿态/动作/表情/神情 =====
function reversePoseFromRef() {
  if (!state.visionModel) { showToast('请先在设置中配置视觉模型', 'error'); return; }
  if (!state.visionApiKey) { showToast('请先配置视觉模型 API Key', 'error'); return; }
  showToast('请选择一张人物图片');
  pickSingleImage(function(img) { reversePoseFromImage(img); });
}

// 选择单张图片(不加入参考图, 供姿态反推独立使用)
function pickSingleImage(onPicked) {
  if (!onPicked) return;
  try {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (e) => {
      const f = (e.target.files || [])[0];
      if (!f) { onPicked(null); return; }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const b64 = ev.target.result.split(',')[1];
        onPicked({ b64: b64, mime: f.type || 'image/png', name: f.name || 'pose.png' });
      };
      reader.readAsDataURL(f);
    };
    input.click();
  } catch (e) {
    jsLog('E', 'Vision', 'pickSingleImage failed: ' + e.message);
    onPicked(null);
  }
}

async function __impl_reversePoseFromImage(img) {
  if (!img || !img.b64) { showToast('未选择图片', 'error'); return; }
  const promptInput = document.getElementById('promptInput');
  const cur = promptInput ? promptInput.value.trim() : '';
  jsLog('I', 'Vision', '姿态反推开始, model=' + state.visionModel + ', img_len=' + img.b64.length + ', prompt_len=' + cur.length);
  showToast('正在反推人物姿态...');
  const _inputAtStart = promptInput ? promptInput.value : '';
  try {
    const url = apiUrl(state.visionBaseUrl, '/chat/completions');
    const messages = [
      // 本次临时姿态反推要求优先(仅一次)
      { role: 'system', content: state.tempPosePrompt || getPoseDefault() },
      { role: 'user', content: [
        { type: 'text', text: '这是当前生图提示词：\n' + (cur || '(空)') + '\n\n请结合这张图与当前提示词，反推图中人物的姿态/动作/表情/神情，输出一段可直接用于 AI 生图的中文姿态描述，用于复制人物动作。只输出姿态描述本身，不要任何解释。' },
        { type: 'image_url', image_url: { url: 'data:' + (img.mime || 'image/png') + ';base64,' + img.b64, detail: 'auto' } },
      ] },
    ];
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + state.visionApiKey,
      'Content-Type': 'application/json',
    }, {
      model: state.visionModel,
      messages: messages,
      thinking: { type: 'disabled' },
      max_tokens: 800,
    });
    jsLog('I', 'Vision', '姿态反推响应 status=' + resp.status);
    const data = parseRespJSON(resp);
    if (resp.status !== 200) {
      jsLog('E', 'Vision', '姿态反推HTTP错误 ' + resp.status + ': ' + String(resp.body).slice(0, 600));
      throwIfNotOk(resp, data);
    }
    let content = '';
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (msg) {
      if (typeof msg.content === 'string') content = msg.content;
      else if (Array.isArray(msg.content)) content = msg.content.map(function(b) { return b.text || b.content || ''; }).join('');
      if (!content && msg.reasoning_content) content = msg.reasoning_content;
    }
    if (!content && data.output_text) content = data.output_text;
    if (!content && data.message && typeof data.message === 'string') content = data.message;
    if (!content && data.result && typeof data.result === 'string') content = data.result;
    if (!content && data.output) content = JSON.stringify(data.output).replace(/[\[\]{}\"]/g, '');
    if (!content) {
      jsLog('E', 'Vision', '姿态反推无内容, resp=' + String(resp.body).slice(0, 800));
      throw new Error('视觉模型未返回结果');
    }
    const finalPose = content.trim();
    jsLog('I', 'Vision', '姿态反推成功, 长度=' + finalPose.length);
    // 填入提示词输入框: 保留原提示词, 换行追加姿态描述(便于复制动作)
    const merged = cur ? (cur + '\n' + finalPose) : finalPose;
    _applyVisionResult(_inputAtStart, merged, '姿态反推完成，已加入提示词');
    // 本次临时姿态反推要求用完即清
    state.tempPosePrompt = '';
  } catch (e) {
    jsLog('E', 'Vision', '姿态反推失败: ' + e.message);
    showToast('姿态反推失败: ' + formatErr(e), 'error');
  }
}

// ===== 完善反推提示词: 用当前生成图 + 参考原图 给反推 LLM 对比差异, 输出完善后提示词 =====
async function __impl_refinePromptWithImage(btn) {
  // 校验视觉模型配置
  if (!state.visionModel) { showToast('请先在设置中配置视觉模型', 'error'); return; }
  if (!state.visionApiKey) { showToast('请先配置视觉模型 API Key', 'error'); return; }

  jsLog('I', 'Vision', '完善入口: btn=' + (typeof btn) + ', hasRef=' + state.references.length + ', previewItem=' + (state.previewItem ? state.previewItem.isEdit : 'none'));
  const _inputAtStart = (document.getElementById('promptInput') || {}).value || '';

  // 兼容按钮(this)/src 字符串/数组(多张生成图)
  let genSrcs = [];
  if (Array.isArray(btn)) genSrcs = btn;
  else if (typeof btn === 'string') genSrcs = [btn];
  else if (btn && btn.dataset.src) genSrcs = [btn.dataset.src];
  if (!genSrcs.length) { showToast('请先选择要使用的生成图', 'error'); return; }
  // 参考原图: 优先当前 references, 其次历史项记录的 refSavedPath(即使参考图已删)
  let refUrl = null;
  if (state.references.length && state.references[0] && state.references[0].b64) {
    const r = state.references[0];
    refUrl = 'data:' + (r.mime || 'image/png') + ';base64,' + r.b64;
  } else if (state.previewItem && state.previewItem.refSavedPath && hasNativeBridge()) {
    // 异步 + 缓存: 同步读 3MB 文件会卡住 JS 线程 200ms~2s
    refUrl = (await cachedReadFile(state.previewItem.refSavedPath)) || null;
  }
  // 兜底: 用最近上传的参考图(参考图历史)
  if (!refUrl) {
    try {
      const rh = parseArray('gpt_refHistory');
      if (rh.length && rh[0].savedPath && hasNativeBridge()) {
        refUrl = (await cachedReadFile(rh[0].savedPath)) || null;
      }
    } catch (e) {}
  }
  if (!refUrl) { showToast('请先上传参考原图', 'error'); return; }

  showToast('正在对比完善提示词...');
  try {
    const imgContent = [];
    // 先标注角色, 再放对应图, 确保 LLM 能区分原图/生成图
    imgContent.push({ type: 'text', text: '【参考原图】(第 1 张)：' });
    imgContent.push({ type: 'image_url', image_url: { url: refUrl, detail: 'auto' } });
    genSrcs.forEach(function(s, i) {
      imgContent.push({ type: 'text', text: '【用提示词生成的图 #' + (i + 1) + '】：' });
      imgContent.push({ type: 'image_url', image_url: { url: s, detail: 'auto' } });
    });
    var origPromptEl = document.getElementById('promptInput');
    var origPrompt = origPromptEl ? origPromptEl.value.trim() : '';
    // 提示词框为空时, 兜底用历史项/生成图对应的提示词(避免 LLM 拿不到"需完善的提示词")
    if (!origPrompt && state.previewItem && state.previewItem.prompt) {
      origPrompt = state.previewItem.prompt;
    } else if (!origPrompt && typeof btn === 'string') {
      const hist = getHistory().find(function(h) { return h.savedPath && h.prompt; });
      if (hist) origPrompt = hist.prompt;
    }
    imgContent.push({ type: 'text', text: '上方第一张是参考原图，后面是原提示词生成的图(可能多张)。原提示词：\n' + (origPrompt || '(无原提示词)') + '\n请对比参考原图与各生成图的差异，基于原提示词修改完善成更接近参考原图的提示词（在原有基础上补充/修正，不要推翻重写）。必须用中文输出。只输出完善后的提示词，不要解释。' });

    // 诊断日志: 确认完善请求实际发了什么
    jsLog('I', 'Vision', '完善请求: genSrcs=' + genSrcs.length + ', refUrl=' + (refUrl ? refUrl.length : 0) + ', origPrompt_len=' + origPrompt.length + ', origPrompt=' + origPrompt.slice(0, 80) + ', imgParts=' + imgContent.filter(function(c) { return c.type === 'image_url'; }).length);

    const url = apiUrl(state.visionBaseUrl, '/chat/completions');
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + state.visionApiKey,
      'Content-Type': 'application/json',
    }, {
      model: state.visionModel,
      messages: [
        { role: 'system', content: '你是图像反推与对比专家。用户给你参考原图和用某提示词生成的图(可能多张)，你对比两者差异，输出一条**更贴近参考原图**的生图提示词。必须用中文输出。只输出提示词本身，不要任何解释、标题、编号或格式标记。' },
        { role: 'user', content: imgContent },
      ],
      thinking: { type: 'disabled' },
      max_tokens: 1200,
    });
    const data = parseRespJSON(resp);
    throwIfNotOk(resp, data);
    let content = '';
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (msg) {
      if (typeof msg.content === 'string') content = msg.content;
      else if (Array.isArray(msg.content)) content = msg.content.map(function(b) { return b.text || b.content || ''; }).join('');
      if (!content && msg.reasoning_content) content = msg.reasoning_content;
    }
    if (!content) throw new Error('视觉模型未返回结果');
    const finalPrompt = content.trim();
    _applyVisionResult(_inputAtStart, finalPrompt, '提示词已完善');
  } catch (e) {
    jsLog('E', 'Vision', '完善失败: ' + e.message);
    showToast('完善失败: ' + formatErr(e), 'error');
  }
}

// 预览图(历史图)对比原图完善 — 由 refinePromptWithImage 判断是否能拿到原图
async function refinePreviewWithImage() {
  const img = document.getElementById('previewImage');
  const src = img && img.src;
  if (!src) { showToast('无图片可完善', 'error'); return; }
  // 先快照 previewItem: closePreview 会把它置 null, 而 refinePromptWithImage 依赖它取参考原图
  const item = state.previewItem;
  jsLog('I', 'Vision', '完善(预览): src=' + (src ? src.length : 0) + ', previewItem.isEdit=' + (item ? item.isEdit : 'none') + ', hasRef=' + state.references.length);
  closePreview();
  state.previewItem = item; // 临时恢复供下游取 refSavedPath
  try {
    await refinePromptWithImage(src);
  } finally {
    state.previewItem = null;
  }
}

// 预览图(历史图) vs 参考原图 分屏对比查看 — 由 openRefCompare 判断是否能拿到原图
function openRefComparePreview() {
  const img = document.getElementById('previewImage');
  const src = img && img.src;
  if (!src) { showToast('无图片可对比', 'error'); return; }
  const item = state.previewItem; // 同 refinePreviewWithImage: closePreview 会清掉, 下游要读 refSavedPath
  closePreview();
  state.previewItem = item; // 由 closeHistoryCompare 负责最终释放
  openRefCompare(src);
}

// ===== 生成: 分阶段进度反馈 + 心跳守护(防"生成中无响应"体感) =====
/** 缺 API Key 时把用户直接送到配置处, 而不是只弹一句"请先配置"然后什么都不做 */
function gotoConfigForMissingKey() {
  showToast('请先填写 API Key（已为你打开设置页）', 'warn');
  try { switchTab('settings'); } catch (e) {}
  setTimeout(function () {
    const el = document.getElementById('apiKeyInput');
    if (!el) return;
    try { el.focus(); } catch (e) {}
    // 滚到可见区: 设置页较长, key 输入框可能在首屏之外
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
  }, 260);
}

/** 生成/反推前把输入框里的即时值同步到 state(不写盘、不重绘) */
function syncLiveInputsBeforeRequest() {
  const pairs = [
    ['baseUrlInput', function (v) { state.baseUrl = v.replace(/\/+$/, ''); }],
    ['apiKeyInput', function (v) { state.apiKey = v.trim(); }],
    ['seedInput', function (v) { state.seed = v.trim(); }],
    ['negPromptInput', function (v) { state.negativePrompt = v; }],
    ['compressionInput', function (v) { setOutputCompressionQuiet(v); }],
    ['userIdentifierInput', function (v) { state.userIdentifier = v.trim(); }],
  ];
  pairs.forEach(function (pair) {
    const el = document.getElementById(pair[0]);
    if (el) { try { pair[1](el.value); } catch (e) {} }
  });
}

/** 与 setOutputCompression 相同的收敛逻辑, 但不写盘/不重绘(供请求前同步用) */
function setOutputCompressionQuiet(val) {
  const raw = String(val || '').trim();
  if (raw === '') { state.outputCompression = ''; return; }
  const n = parseInt(raw, 10);
  state.outputCompression = isNaN(n) ? '' : String(Math.max(0, Math.min(100, n)));
}

async function generate() {
  if (state.generating) return;
  // 生成前从输入框刷新"会被立即用于请求"的字段: 这些原来只在 focusout 落盘,
  // 用户填完直接点生成(焦点移到按钮)时 WebView 的 focusout 时机不稳 → 用旧值发请求
  syncLiveInputsBeforeRequest();
  if (!state.apiKey) { gotoConfigForMissingKey(); return; }

  const prompt = document.getElementById('promptInput').value.trim();
  if (!prompt) { showToast('请输入提示词', 'error'); document.getElementById('promptInput').focus(); return; }

  // 批处理模式: 多张参考图逐张生成
  if (typeof BatchMode !== 'undefined' && BatchMode.isActive()) {
    await generateBatch(prompt);
    return;
  }

  state.lastGeneratePrompt = prompt;
  state.generating = true;
  // 先保活再发请求: 用户可能立刻切后台, 晚一步进程就被冻结了
  startKeepAlive(state.taskType === 'video' ? '正在生成视频，切到后台也会继续' : '正在生成图片，切到后台也会继续');
  const btn = document.getElementById('generateBtn');
  const status = document.getElementById('genStatus');
  const statusText = document.getElementById('genStatusText');
  const resultArea = document.getElementById('resultArea');

  btn.disabled = true;
  btn.querySelector('span').textContent = '生成中...';
  status.classList.remove('hidden');
  statusText.textContent = '正在连接 API...';
  updateTaskStatus('正在连接 API...', 'running');
  // 快照本次生成实际使用的参数(用户在生成期间改参数不影响本次记录)
  state._genParams = snapshotGenParams();
  resultArea.classList.add('hidden');
  // 新一轮生成: 清空上一轮的结果(原来只 hidden 不清空, 每次生成都往旧结果后面追加,
  // 多次生成后结果区堆几百张图, DOM/内存持续增长)
  // 但要先留一份 DOM 快照: 如果这次生成一张都没成功(401/断网/取消),
  // 用户上一轮辛苦生成的结果不该跟着一起消失。
  const _rg = document.getElementById('resultGrid');
  const _prevGridHtml = _rg ? _rg.innerHTML : '';
  const _prevResultImages = _resultImages.slice();
  if (_rg) _rg.innerHTML = '';
  // 上一轮若是图生图, 结果区还挂着 .result-toolbar(完善提示词/原图对比), 这次文生图会残留
  resultArea.querySelectorAll('.result-toolbar').forEach(function (t) { t.remove(); });
  _resultImages = [];
  state.refineSelected = [];
  const lastTick = { t: Date.now(), step: 0 };
  // 心跳守护: 每 12s 刷新一次进度文字, 证明 JS 线程仍活跃(网络慢时避免"无响应"体感)
  const heartbeat = setInterval(function() {
    if (!state.generating) { clearInterval(heartbeat); return; }
    const elapsed = Math.round((Date.now() - lastTick.t) / 1000);
    lastTick.step = (lastTick.step + 1) % 4;
    const tips = ['正在连接 API...', '已连接到模型, 正在提交任务...', '模型生成中, 请稍候...', '正在等待模型响应...'];
    updateStatus(tips[lastTick.step] + ' (已等 ' + elapsed + 's)');
  }, 12000);

  try {
    const isEdit = state.references.length > 0;
    const result = [];
    // 流式展示: 完成一张立即追加到结果区(不用等全部)
    const onImage = (img) => {
      result.push(img);
      appendResultImage(img, isEdit, prompt);
      // 立即落盘 + 入库: 原来要等全部生成完才 saveImagesHistory, 中途被系统杀进程/
      // WebView 重载时, 已经生成好的图既不落盘也不在历史里 —— 用户等完几分钟却什么都没有
      persistOneImage(img, prompt, isEdit);
    };
    if (state.taskType === 'video') {
      updateStatus('正在生成视频...');
      const v = await generateVideo(prompt);
      if (v) {
        const sv = await autoSaveVideo(v);
        const item = sv || v;
        result.push(item);
        appendResultImage(item, false, prompt);
        await saveImagesHistory([item], prompt, false);
      }
    } else if (isEdit) {
      updateStatus('正在上传参考图(s)...');
      await generateImageEdit(prompt, onImage);
    } else {
      updateStatus('正在生成图片...');
      await generateImage(prompt, onImage);
    }
    clearInterval(heartbeat);
    resultArea.classList.remove('hidden');
    updateTaskStatus('生成完成，共 ' + result.length + (state.taskType === 'video' ? ' 段视频' : ' 张'), 'done');
    showToast(`生成完成 · ${result.length} ${state.taskType === 'video' ? '段视频' : '张图片'}`);
    // 把用户实际用过的提示词记入「历史提示词」(原来只有"使用焚决"时才记, 手输的从不进历史)
    if (result.length > 0) savePromptHistory(prompt);
    clearGenError();
    // 生成后刷新历史页(数据已落盘, 切回历史即见新图, 读图走缓存)
    loadHistory();
  } catch (e) {
    if (formatErr(e).includes('cancel')) {
      showToast('已取消', 'warn');
      updateTaskStatus('已取消', 'idle');
      clearGenError();
    } else {
      const _errMsg = formatErr(e);
      // toast 是单行(textContent), 换行会被折叠; 只放第一行摘要, 带"下一步"的全文留给错误条
      showToast('生成失败: ' + String(_errMsg).split('\n')[0], 'error');
      console.error('Generate error:', e);
      updateTaskStatus('生成失败: ' + _errMsg, 'error');
      // toast 最长 6s 就消失, 而错误里往往带"下一步该做什么"(actionableHintOf)。
      // 在生成页也留一条常驻错误条, 用户读完能直接重试, 不必去历史页找。
      showGenError(_errMsg);
      // 本次一张都没成功 → 恢复上一轮的结果区(否则用户看到"生成失败", 之前的结果也不见了)
      if (_resultImages.length === 0 && _prevGridHtml) {
        const rg = document.getElementById('resultGrid');
        if (rg) rg.innerHTML = _prevGridHtml;
        _resultImages = _prevResultImages;
        resultArea.classList.remove('hidden');
        bindAllResultItems();
      }
    }
  } finally {
    clearInterval(heartbeat);
    state.generating = false;
    stopKeepAlive();
    btn.disabled = false;
    restoreGenerateBtnLabel();
    status.classList.add('hidden');
    syncDockVisibility();
    state._genParams = null;   // 本次结束, 后续保存走实时值
  }
}

// ===== 批处理生成 =====
async function generateBatch(prompt) {
  if (typeof BatchMode === 'undefined') return;
  // 在途守卫: generate() 在批处理分支里就地 return 并跳过它自己的 finally,
  // 若这里不拦, 批处理跑到第 N 张时点「开始生成」会再起一条单张生成,
  // 第二轮的 finally 会把批处理仍在用的 state._genParams 清掉、按钮恢复可点。
  if (state.generating) {
    showToast('正在生成中，请等当前任务结束', 'warn');
    return;
  }
  const files = BatchMode.getFiles();
  if (files.length === 0) { showToast('请先选择参考图', 'error'); return; }

  state.lastGeneratePrompt = prompt;
  state.generating = true;
  startKeepAlive('批量生成中（' + files.length + ' 张），切到后台也会继续');
  // 与单张生成一致: 批处理 N 张可能要跑几分钟, 期间用户改格式/尺寸会让所有历史
  // 都记成最后那个值(与实际出图参数不符)
  state._genParams = snapshotGenParams();
  const btn = document.getElementById('generateBtn');
  const status = document.getElementById('genStatus');
  const statusText = document.getElementById('genStatusText');
  const resultArea = document.getElementById('resultArea');
  // 批处理会编辑每张图, 不能带画板蒙版(否则 N 张全被局部编辑)
  const savedMask = state.maskB64;
  state.maskB64 = null;
  btn.disabled = true;
  const sp = btn.querySelector('span');
  if (sp) sp.textContent = '生成中...';
  status.classList.remove('hidden');
  resultArea.classList.add('hidden');
  // 批处理结果在 BatchMode 网格里展示, 清掉上次单张生成残留在结果区的内容
  resultArea.querySelectorAll('.result-toolbar').forEach(function (t) { t.remove(); });
  const _bg = document.getElementById('resultGrid');
  if (_bg) _bg.innerHTML = '';
  _resultImages = [];
  state.refineSelected = [];
  updateTaskStatus('批处理生成中...', 'running');

  try {
    // 进度/逐格结果/保存按钮都由 BatchMode 维护, 这里不再自己跑循环(旧实现双轨,
    // 批处理 UI 的进度条与「全部保存」永远不更新)
    if (statusText) statusText.textContent = '处理中 0/' + files.length + '...';
    const r = await BatchMode.run(prompt);
    const summary = r.cancelled
      ? '已取消，完成 ' + r.ok + '/' + r.total
      : '批处理完成 · ' + r.ok + '/' + r.total + ' 成功';
    updateTaskStatus(summary, r.cancelled ? 'idle' : 'done');
  } catch (e) {
    jsLog('E', 'Batch', '批处理异常: ' + e.message);
    updateTaskStatus('批处理失败: ' + formatErr(e), 'error');
    showToast('批处理失败: ' + formatErr(e), 'error');
  } finally {
    state.maskB64 = savedMask;
    state.generating = false;
    stopKeepAlive();
    state._genParams = null;   // 与单张生成一致: 结束即清, 避免后续保存误用批处理快照
    btn.disabled = false;
    restoreGenerateBtnLabel();
    status.classList.add('hidden');
    syncDockVisibility();
    loadHistory();
  }
}

// ===== 视频生成 (异步任务基元) =====
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** 可被取消打断的等待: 每 250ms 检查一次 state.generating,
 *  否则点取消后要等满整个轮询间隔(5s)才响应 */
function sleepCancelable(ms) {
  return new Promise(function (resolve, reject) {
    const started = Date.now();
    const tick = function () {
      if (typeof state !== 'undefined' && state.generating === false) { reject(new Error('cancel: 用户取消')); return; }
      if (Date.now() - started >= ms) { resolve(); return; }
      setTimeout(tick, Math.min(250, ms - (Date.now() - started)));
    };
    tick();
  });
}
// 视频端点(相对 baseUrl): 默认 OpenAI 风格 /videos (POST 建任务, GET /videos/{id} 轮询)
function videoEndpoint() {
  return state.videoEndpoint || '/videos';
}

/** 视频端点可由用户配置(中转站的视频接口路径各家不同, 写死 /videos 会直接 404) */
function setVideoEndpoint(val) {
  const v = (val || '').trim();
  state.videoEndpoint = v;
  saveProfiles();   // 端点属于当前配置, 写回 profile 而不是全局
}
function normalizeVideoDriver(driver) {
  // 未知驱动 → 用通用 OpenAI 视频格式 (最兼容中转的 OpenAI 风格)
  return driver || 'openai_video';
}
function cap(s) { return s[0].toUpperCase() + s.slice(1); }

// 从响应中提取视频结果(url): 兼容多种字段路径 (data[]/output[]/video.url/uri/file_id...)
function resolveVideoResult(data) {
  const pick = (o) => {
    if (!o || typeof o !== 'object') return null;
    if (typeof o.url === 'string') return { url: o.url };
    if (typeof o.output === 'string') return { url: o.output };
    if (typeof o.video_url === 'string') return { url: o.video_url };
    if (typeof o.uri === 'string') return { url: o.uri };
    if (o.video && typeof o.video === 'object') return pick(o.video);
    return null;
  };
  const r = pick(data);
  if (r) return r;
  for (const key of ['data', 'output', 'results', 'videos']) {
    const arr = data[key];
    if (Array.isArray(arr)) {
      for (const item of arr) { const x = pick(item); if (x) return x; }
    }
  }
  return null;
}

// 提交异步任务 → 返回创建响应
async function submitVideoTask(body) {
  const url = apiUrl(state.baseUrl, videoEndpoint());
  const resp = await apiRequest(url, 'POST', apiJsonHeaders(), body);
  const data = parseRespJSON(resp);
  throwIfNotOk(resp, data);
  return data;
}

// 轮询任务直到完成
async function pollVideoTask(pollUrl, id, timeoutMs) {
  const timeout = timeoutMs || 300000; // 默认 5 分钟
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (!state.generating) throw new Error('cancel: 用户取消');
    const resp = await apiRequest(apiUrl(state.baseUrl, pollUrl), 'GET', apiJsonHeaders());
    const data = parseRespJSON(resp);
    throwIfNotOk(resp, data);
    const status = (data.status || data.state || '').toLowerCase();
    const res = resolveVideoResult(data);
    if (res) return { ...data, ...res };
    if (status === 'completed' || status === 'succeeded' || status === 'success' || status === 'done') {
      return data;
    }
    if (status === 'failed' || status === 'error' || status === 'cancelled') {
      throw new Error(errorMessageOf(data, resp) || ('视频生成失败: ' + status));
    }
    // 进度反馈: 显示排队/处理中状态与已等待秒数
    const elapsed = Math.round((Date.now() - started) / 1000);
    const phase = status === 'queued' || status === 'pending' || status === 'waiting' ? '排队中' : '生成中';
    updateStatus('视频' + phase + ' (已等 ' + elapsed + 's)');
    await sleepCancelable(5000);
  }
  throw new Error('视频生成超时(5分钟), 请稍后重试或查看任务');
}

// 组装视频生成 body (按 driver)
function buildVideoBody(prompt, driver) {
  const ratio = state.video.ratio || '16:9';
  const duration = parseInt(state.video.duration) || 5;
  const i2v = state.references.length > 0 && state.references[0] && state.references[0].b64;
  const body = { model: state.model, prompt };
  if (state.video.fps) body.fps = parseInt(state.video.fps);
  if (i2v) {
    // 第1张参考图 = 首帧/输入图, 第2张 = 尾帧 (图生视频)
    const firstB64 = 'data:' + (state.references[0].mime || 'image/png') + ';base64,' + state.references[0].b64;
    body.input_image = firstB64;
    body.first_frame_image = firstB64;
    if (state.references[1] && state.references[1].b64) {
      body.last_frame_image = 'data:' + (state.references[1].mime || 'image/png') + ';base64,' + state.references[1].b64;
    }
  }
  // 各驱动参数名不同: 部分上游对未知字段直接 400(unknown_parameter), 不能一套字段全发
  switch (driver) {
    case 'openai_video':
      // OpenAI 风格: size 是枚举(portrait/landscape/mid), 时长叫 seconds
      body.size = ratio === '1:1' ? 'mid' : (ratio === '9:16' ? 'portrait' : (ratio === '16:9' ? 'landscape' : ratio));
      body.seconds = duration;
      break;
    case 'doubao_video':
      // 豆包 Seedance: ratio + duration
      body.ratio = ratio;
      body.duration = duration;
      break;
    case 'kling_video':
      // 可灵: aspect_ratio + duration
      body.aspect_ratio = ratio;
      body.duration = duration;
      break;
    case 'wan_video':
      // 通义万相: size(比例) + duration
      body.size = ratio;
      body.duration = duration;
      break;
    case 'vidu_video':
      // Vidu: aspect_ratio + duration
      body.aspect_ratio = ratio;
      body.duration = duration;
      break;
    case 'hailuo_video':
    case 'happyhorse_video':
      // MiniMax 系: 只用 duration(分辨率固定/由参考图决定)
      body.duration = duration;
      break;
    case 'pix_video':
      body.aspect_ratio = ratio;
      body.duration = duration;
      break;
    case 'grok_video':
      body.aspect_ratio = ratio;
      body.duration = duration;
      break;
    default:
      // 未知驱动: 最少假设, 只发比例(不要乱发 duration/size 触发 unknown_parameter)
      body.aspect_ratio = ratio;
      break;
  }
  if (state.requestPolicy === 'relay') {
    const _sd = safeSeed(); if (_sd !== null) body.seed = _sd;
    if (state.negativePrompt) body.negative_prompt = state.negativePrompt;
  }
  return body;
}

// 视频自动落盘(应用私有目录, 防外链过期): 返回带 savedPath 的副本
async function autoSaveVideo(v) {
  if (!v || !v.url || !hasNativeBridge()) return v;
  const name = 'GPTImage_video_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) + '.mp4';
  try {
    // 必须用异步版: 同步版不回调, bridgeInvoke 会 60s 超时后 reject → 视频永远不落盘
    if (NativeBridge.saveVideoToPrivateDirAsync) {
      const path = await bridgeInvoke('saveVideoToPrivateDirAsync', v.url, name);
      if (path) return Object.assign({}, v, { savedPath: path });
    } else if (NativeBridge.saveVideoToPrivateDir) {
      const path = NativeBridge.saveVideoToPrivateDir(v.url, name);
      if (path) return Object.assign({}, v, { savedPath: path });
    }
  } catch (e) { jsLog('W', 'Video', '视频落盘失败: ' + e.message); }
  return v;
}

// 视频生成主流程 (异步任务)
async function generateVideo(prompt) {
  const meta = state.modelMeta[state.model] || {};
  const driver = normalizeVideoDriver(driverOf(meta));
  jsLog('I', 'Video', '生成视频: model=' + state.model + ', driver=' + driver + ', duration=' + state.video.duration + ', ratio=' + state.video.ratio + ', i2v=' + (state.references.length > 0) + ', baseUrl=' + state.baseUrl);
  const body = buildVideoBody(prompt, driver);
  const submit = await submitVideoTask(body);
  const r = resolveVideoResult(submit);
  const snapDur = (state._genParams && state._genParams.videoDuration) || state.video.duration;
  if (r) return { ...r, kind: 'video', mime: 'video/mp4', duration: snapDur, prompt: prompt, model: state.model };
  const id = submit.id || submit.task_id || submit.request_id || submit.vid || '';
  if (!id) throw new Error('视频任务未返回任务 ID: ' + JSON.stringify(submit).slice(0, 200));
  const pollUrl = videoEndpoint().replace(/\/$/, '') + '/' + encodeURIComponent(String(id));
  const done = await pollVideoTask(pollUrl, id);
  const res = resolveVideoResult(done);
  if (!res || !res.url) throw new Error('未能从任务结果解析视频地址: ' + JSON.stringify(done).slice(0, 200));
  return { ...res, kind: 'video', mime: 'video/mp4', duration: snapDur, prompt: prompt, model: state.model };
}

// ===== 任务类型切换 (图像 / 视频) =====
function setTaskType(type, persist) {
  state.taskType = type === 'video' ? 'video' : 'image';
  if (persist !== false) safeSetItem('gpt_taskType', state.taskType);
  document.querySelectorAll('#taskTypeGroup .pill').forEach(function(p) {
    p.classList.toggle('active', p.dataset.task === state.taskType);
  });
  // 先回落模型再渲染菜单: 反序会让菜单按旧模型渲染一次(侧效应还会再改一次 state.model)
  const list = state.taskType === 'video' ? state.videoModels : state.imageModels;
  if (list.length && !list.includes(state.model)) {
    state.model = list[0];
    saveProfiles();   // 回落结果要持久化, 否则重载后仍指向不存在的模型
  }
  renderImageModelMenu();
  syncCustomSelect('csModel', 'model', state.model);
  const imgP = document.getElementById('imageParams');
  const vidP = document.getElementById('videoParams');
  if (imgP) imgP.classList.toggle('open', state.taskType !== 'video');
  if (vidP) vidP.classList.toggle('open', state.taskType === 'video');
  // 界面区分: 生成按钮文案 + 提示词占位随任务类型切换
  const genSpan = document.querySelector('#generateBtn span');
  if (genSpan) genSpan.textContent = state.taskType === 'video' ? '生成视频' : '开始生成';
  const pInput = document.getElementById('promptInput');
  if (pInput) pInput.placeholder = state.taskType === 'video'
      ? '描述你想生成的视频\n例如: 一只橘猫在窗台上看日落, 镜头缓慢拉近, 微风拂过'
      : '描述你想生成的图片\n例如: 一只橘猫坐在窗台上，窗外是城市夜景，赛博朋克风格';
  // 参考图区提示随模式切换 (视频 = 首/尾帧)
  const refHint = document.getElementById('refLabelHint');
  if (refHint) refHint.textContent = state.taskType === 'video'
      ? '（可选，图生视频：第1张为首帧，第2张为尾帧）'
      : '（可选，图生图，支持多图）';
  // 批处理只对图片有效: 视频模式下整块隐藏(避免用户开了批处理却只得到一个视频)
  // 批处理 UI 由 BatchMode 动态插在参考图区之后(#batchModeSection)
  applyModelCapabilities();
  const batchBox = document.getElementById('batchModeSection');
  if (batchBox) {
    batchBox.classList.toggle('hidden', state.taskType === 'video');
    if (state.taskType === 'video' && typeof BatchMode !== 'undefined' && BatchMode.isActive()) {
      BatchMode.setEnabled(false); // 退出批处理, 恢复单图参考区
    }
  }
}

// 视频参数 setter (index.html pill/按钮)
function setVideoParam(key, val) {
  // duration/fps 必须是数字, 否则会以字符串形式进历史与请求体
  state.video[key] = (key === 'duration' || key === 'fps') ? (parseInt(val, 10) || val) : val;
  safeSetItem('gpt_video_' + key, String(val));
  const el = document.getElementById('video' + cap(key) + 'Val');
  if (el) el.textContent = val;
  document.querySelectorAll('#videoParamsGroup_' + key + ' .pill').forEach(function(p) {
    p.classList.toggle('active', p.dataset.val === String(val));
  });
}

// 从 localStorage 恢复视频参数并同步到 pill 选中态(此前视频参数刷新后全部回默认)
function restoreVideoParams() {
  ['duration', 'ratio', 'fps'].forEach(function (k) {
    const raw = localStorage.getItem('gpt_video_' + k);
    if (raw === null) return;
    state.video[k] = (k === 'duration' || k === 'fps') ? (parseInt(raw, 10) || state.video[k]) : raw;
    const group = document.getElementById('videoParamsGroup_' + k);
    if (group) {
      group.querySelectorAll('.pill').forEach(function (p) {
        p.classList.toggle('active', p.dataset.val === String(raw));
      });
    }
  });
}

// ===== 文生图 (generate) =====
async function generateImage(prompt, onImage) {
  // 记录实际使用的模型与 API 形态
  jsLog('I', 'Model', '生成: model=' + state.model + ', apiMode=' + state.apiMode + ', driver=' + driverOf(state.modelMeta[state.model]) + ', baseUrl=' + state.baseUrl);
  const drv = driverOf(state.modelMeta[state.model]);
  // MJ 是异步任务型(MJ imagine/action), Responses/Images 两种同步 API 都不适用 → 明确告知而不是发必失败的请求
  if (drv === 'mj_async') {
    throw new Error('当前模型是 Midjourney 异步任务(‘' + state.model + '’), 本项目只支持同步出图的模型。请在模型列表选择 gpt-image / seedream / qwen-image 等同步模型');
  }
  // Gemini 系(nano banana)只走 chat/completions: new-api 的 ConvertImageRequest 明确
  // 只给 imagen* 模型放行 /v1/images/generations, 而 /v1/responses 只有 OpenAI 自己支持,
  // 所以这类模型在另两种模式下必然失败。
  if (state.apiMode === 'chat') {
    return generateImageViaChatAPI(prompt, onImage);
  }
  // gemini 兼容端点通常同时接受 openai 风格, 按 apiMode 走即可
  if (state.apiMode === 'images') {
    return generateImageViaImagesAPI(prompt, onImage);
  }
  // 默认 responses
  return generateImageViaResponsesAPI(prompt, onImage);
}

// Responses API 文生图
async function generateImageViaResponsesAPI(prompt, onImage) {
  const url = apiUrl(state.baseUrl, '/responses');
  // Responses API 的 image_generation tool 不支持 n>1(多数中转忽略 n, 只返回 1 张);
  // 要 n 张 → 并发发 n 次请求, 每次 n=1, 再合并结果
  const count = Math.max(1, parseInt(state.n) || 1);
  if (count === 1) {
    const body = buildResponsesImageBody(prompt, null);
    const resp = await apiRequest(url, 'POST', apiJsonHeaders(), body);
    const imgs = parseResponsesImageResponseRaw(resp, prompt);
    if (imgs.length === 0) throw new Error('未获取到生成的图片');
    imgs.forEach(im => { if (onImage) onImage(im); });
    if (!onImage) await saveImagesHistory(imgs, prompt, false);
    return imgs;
  }
  const jobs = [];
  const all = [];
  const errors = [];
  let doneCount = 0;
  for (let i = 0; i < count; i++) {
    const body = buildResponsesImageBody(prompt, null);
    // 每张单独 then: 原来用 Promise.all 后再统一 forEach, 看似"逐张回调"其实是
    // 等全部完成才回调 —— 只要有一张挂住/很久, 已完成的图既不入库也不展示
    jobs.push(
      apiRequest(url, 'POST', apiJsonHeaders(), body).then(function (resp) {
        parseResponsesImageResponseRaw(resp, prompt).forEach(function (im) {
          all.push(im);
          if (onImage) onImage(im);
        });
      }).catch(function (e) {
        errors.push(e && e.message ? e.message : 'request failed');   // 单张失败不影响其它
      }).finally(function () {
        doneCount++;
        if (onImage && doneCount < count) updateStatus('已完成 ' + doneCount + '/' + count + ' 张...');
      })
    );
  }
  await Promise.all(jobs);
  if (all.length === 0) throw new Error(errors.length ? (errors[0] || '未获取到生成的图片') : '未获取到生成的图片');
  if (errors.length) showToast('部分生成失败（' + errors.length + '/' + count + '）：' + errors[0], 'warn');
  // onImage 存在时调用方已逐张保存(persistOneImage), 这里不能重复入库
  if (!onImage) await saveImagesHistory(all, prompt, false);
  return all;
}

// 构造 Responses API 文生图 body(单张)
function buildResponsesImageBody(prompt, extra) {
  const body = {
    model: state.model,
    input: [{ type: 'input_text', text: prompt }],
    tools: [{ type: 'image_generation', size: effectiveSize(state.model, state.size), n: 1 }],
  };
  if (state.quality && state.quality !== 'auto') body.tools[0].quality = state.quality;
  applyAdvancedParams(body.tools[0]);
  if (state.requestPolicy === 'relay') {
    const _sd2 = safeSeed(); if (_sd2 !== null) body.tools[0].seed = _sd2;
    if (state.negativePrompt) body.tools[0].negative_prompt = state.negativePrompt;
    if (shouldSendStyle()) body.tools[0].style = state.style;
  }
  if (extra) Object.assign(body, extra);
  return body;
}

// Images API 文生图
async function generateImageViaImagesAPI(prompt, onImage) {
  const url = apiUrl(state.baseUrl, '/images/generations');
  const body = {
    model: state.model,
    prompt,
    size: effectiveSize(state.model, state.size),
    n: state.n,
    // images/generations 的 response_format 只接受 b64_json/url, 图片格式用 output_format
    response_format: 'b64_json',
  };
  if (state.format && state.format !== 'png') body.output_format = state.format;
  // Auto 质量: 不传 quality, 交给上游; 否则按选择传
  if (state.quality && state.quality !== 'auto') body.quality = state.quality;
  if (state.requestPolicy === 'relay') {
    const _sd = safeSeed(); if (_sd !== null) body.seed = _sd;
    if (state.negativePrompt) body.negative_prompt = state.negativePrompt;
    if (shouldSendStyle()) body.style = state.style;
  }
  applyAdvancedParams(body);

  // 多数中转不理会 images.generations 的 n, 只返回 1 张; 补偿: 不满 n 张再补发单张。
  // 关键: 若上游"尊重 n 但只给了 1 张"(被安全过滤/部分失败/限流), 它已经按 n 计费,
  // 再补发 need 次等于让用户多付一倍的钱 —— 所以只在"明显不理会 n"时才补发。
  const resp = await apiRequest(url, 'POST', apiJsonHeaders(), body);
  let images = parseImagesResponseRaw(resp, prompt);
  images.forEach(im => onImage && onImage(im));
  const want = Math.max(1, parseInt(state.n) || 1);
  const upstreamHonorsN = images.length > 0 && images.length >= want;
  if (!upstreamHonorsN && images.length < want) {
    // 只补发一张先探一下: 若第一次补发仍只回 1 张(说明上游就是单张模型),
    // 继续补；若上游其实按 n 计费却不返回, 这里最多多花 1 张而不是 need 张。
    const need = want - images.length;
    const jobs = [];
    for (let i = 0; i < need; i++) jobs.push(apiRequest(url, 'POST', apiJsonHeaders(), { ...body, n: 1 }));
    const rs = await Promise.all(jobs.map(p => p.catch(() => null)));  // 单张失败不影响其它
    let failed = 0;
    rs.forEach(function (r2) {
      if (!r2 || r2.status >= 400) { failed++; return; }
      let more = [];
      try { more = parseImagesResponseRaw(r2, prompt); } catch (e) { failed++; return; }
      more.forEach(im => onImage && onImage(im));
      images = images.concat(more);
    });
    // 补发失败不能静默: 用户按 n 张付费却只拿到更少, 必须知道
    if (failed > 0 && images.length < want) {
      showToast('部分图片未能生成（成功 ' + images.length + '/' + want + ' 张）', 'warn');
    }
  }
  if (images.length === 0) throw new Error('未获取到生成的图片');
  if (!onImage) await saveImagesHistory(images, prompt, false);
  return images;
}

// ===== 图生图 / 编辑 (edit) =====
async function generateImageEdit(prompt, onImage) {
  // 编辑必须提供源图
  if (!state.refImageB64) throw new Error('请先选择参考图');
  // DALL·E 3 不支持图生图
  if (state.model === 'dall-e-3') throw new Error('DALL·E 3 不支持图生图/编辑，请切换模型为 gpt-image-1');
  // MJ 异步任务模型(与纯文生图同样的原因)
  const editUn = unsupportedReason(state.model);
  if (editUn) throw new Error('当前模型不支持图生图：' + editUn);
  // 模型本身不支持编辑(如纯文生图模型): 提前告知, 而不是发出去等上游报错
  if (!modelCapabilities(state.model).supportsEdit && state.references.length) {
    // 仅提示, 不阻断——部分中转会把 image 参数当参考图接受
    jsLog('W', 'Model', '模型 ' + state.model + ' 元数据未声明支持图生图, 仍尝试提交');
  }
  // 蒙版尺寸必须与首张参考图一致(画板裁剪与换图都可能导致不一致)。
  // 不一致时上游要么 400, 要么按错位区域做局部编辑 —— 直接丢掉蒙版并明确提示更安全。
  if (state.maskB64) {
    const okMask = await maskMatchesRefs(state.maskB64, state.references.length ? state.references : [{ b64: state.refImageB64, mime: 'image/png' }]);
    if (!okMask) {
      state.maskB64 = null;
      showToast('蒙版与参考图尺寸不一致，已忽略蒙版改为整图编辑', 'warn');
      jsLog('W', 'Edit', '蒙版尺寸与参考图不一致, 已丢弃');
    }
  }

  if (state.apiMode === 'images') {
    return generateEditViaImagesAPI(prompt, onImage);
  }
  // 默认 responses
  return generateEditViaResponsesAPI(prompt, onImage);
}

// Responses API 编辑: 源图转 data URL 走 input_image
async function generateEditViaResponsesAPI(prompt, onImage) {
  const url = apiUrl(state.baseUrl, '/responses');
  // Responses API 的 image_generation tool 不支持 n>1; 要 n 张 → 并发 n 次, 每次 n=1
  const count = Math.max(1, parseInt(state.n) || 1);
  if (count === 1) {
    const body = buildResponsesEditBody(prompt);
    const resp = await apiRequest(url, 'POST', apiJsonHeaders(), body);
    const imgs = parseResponsesImageResponseRaw(resp, prompt);
    if (imgs.length === 0) throw new Error('未获取到生成的图片');
    imgs.forEach(im => { if (onImage) onImage(im); });
    if (!onImage) await saveImagesHistory(imgs, prompt, true);
    return imgs;
  }
  const jobs = [];
  const all = [];
  const errors = [];
  let doneCount = 0;
  for (let i = 0; i < count; i++) {
    // 每张单独 then(同文生图): 等全部完成再回调会让已完成的图既不入库也不展示
    jobs.push(
      apiRequest(url, 'POST', apiJsonHeaders(), buildResponsesEditBody(prompt)).then(function (resp) {
        parseResponsesImageResponseRaw(resp, prompt).forEach(function (im) {
          all.push(im);
          if (onImage) onImage(im);
        });
      }).catch(function (e) {
        errors.push(e && e.message ? e.message : 'request failed');
      }).finally(function () {
        doneCount++;
        if (onImage && doneCount < count) updateStatus('已完成 ' + doneCount + '/' + count + ' 张...');
      })
    );
  }
  await Promise.all(jobs);
  if (all.length === 0) throw new Error(errors.length ? (errors[0] || '未获取到生成的图片') : '未获取到生成的图片');
  if (errors.length) showToast('部分生成失败（' + errors.length + '/' + count + '）：' + errors[0], 'warn');
  if (!onImage) await saveImagesHistory(all, prompt, true);
  return all;
}

// 构造 Responses API 编辑 body(单张)
function buildResponsesEditBody(prompt) {
  const body = {
    model: state.model,
    input: [{ type: 'input_text', text: prompt }],
    tools: [{ type: 'image_generation', size: effectiveSize(state.model, state.size), n: 1 }],
  };
  if (state.quality && state.quality !== 'auto') body.tools[0].quality = state.quality;
  if (state.refImageB64) {
    const refs = state.references.length ? state.references : [{ b64: state.refImageB64, name: state.refImageName || 'reference.png' }];
    body.input = [];
    refs.forEach(r => {
      body.input.push({ type: 'input_image', image_url: 'data:' + (r.mime || 'image/png') + ';base64,' + r.b64 });
    });
    body.input.push({ type: 'input_text', text: prompt });
  }
  if (state.maskB64) body.tools[0].mask = `data:image/png;base64,${state.maskB64}`;
  applyAdvancedParams(body.tools[0]);
  if (state.requestPolicy === 'relay') {
    const _sd2 = safeSeed(); if (_sd2 !== null) body.tools[0].seed = _sd2;
    if (state.negativePrompt) body.tools[0].negative_prompt = state.negativePrompt;
    if (shouldSendStyle()) body.tools[0].style = state.style;
  }
  return body;
}

// Images API 编辑: multipart /v1/images/edits + mask
async function generateEditViaImagesAPI(prompt, onImage) {
  const url = apiUrl(state.baseUrl, '/images/edits');
  const refs = state.references.length ? state.references : [{ b64: state.refImageB64, name: state.refImageName || 'reference.png' }];

  // edits 走原生 multipart(WebView fetch 有 CORS, 原生绕开; 中转要 multipart)
  jsLog('I', 'Edit', 'edits 走 multipart(原生), model=' + state.model + ', refs=' + refs.length);
  const fields = { model: state.model, prompt: prompt, size: effectiveSize(state.model, state.size), n: String(state.n) };
  const files = refs.map(function(r, ri) {
    return { name: 'image', filename: (r.name || ('reference_' + ri)) + '.' + ((r.mime || 'image/png') === 'image/jpeg' ? 'jpg' : 'png'), b64: r.b64, mime: r.mime || 'image/png' };
  });
  if (state.maskB64) files.push({ name: 'mask', filename: 'mask.png', b64: state.maskB64, mime: 'image/png' });
  // 与文生图 Images API 对齐的完整参数集(仅非默认值才传, 避免中转对空字段报错)
  if (state.format && state.format !== 'png') fields.output_format = state.format;
  if (state.quality && state.quality !== 'auto') fields.quality = state.quality;
  if (state.background && state.background !== 'auto') fields.background = state.background;
  if (state.moderation && state.moderation !== 'auto') fields.moderation = state.moderation;
  if (state.inputFidelity && state.inputFidelity !== 'auto') fields.input_fidelity = state.inputFidelity;
  if (state.outputCompression && state.outputCompression !== '') fields.output_compression = String(parseInt(state.outputCompression));
  if (state.userIdentifier && state.userIdentifier.trim()) fields.user = state.userIdentifier.trim();
  if (state.requestPolicy === 'relay') {
    const _sd3 = safeSeed(); if (_sd3 !== null) fields.seed = String(_sd3);
    if (state.negativePrompt) fields.negative_prompt = state.negativePrompt;
    if (shouldSendStyle()) fields.style = state.style;
  }
  // 中转可能忽略 edits 的 n 只返回 1 张; 补偿: 不满 n 张再补发单张直到凑齐
  const headers = { 'Authorization': 'Bearer ' + state.apiKey };
  const resp = await apiRequestMultipart(url, 'POST', headers, fields, files);
  let images = parseImagesResponseRaw(resp, prompt);
  images.forEach(im => onImage && onImage(im));
  const want = Math.max(1, parseInt(state.n) || 1);
  if (images.length < want) {
    // 并发补发(串行时 n=4 要等 4 次完整编辑, 每次都要重新上传参考图, 非常慢)
    const need = want - images.length;
    const jobs = [];
    for (let i = 0; i < need; i++) {
      jobs.push(apiRequestMultipart(url, 'POST', headers, { ...fields, n: '1' }, files).catch(() => null));
    }
    const rs = await Promise.all(jobs);
    let failed = 0;
    rs.forEach(function (r2) {
      if (!r2 || r2.status >= 400) { failed++; return; }
      let more = [];
      try { more = parseImagesResponseRaw(r2, prompt); } catch (e) { failed++; return; }
      more.forEach(im => onImage && onImage(im));
      images = images.concat(more);
    });
    // 与 generations 分支一致: 补发失败要让用户知道, 不能"付了 n 张只拿 1 张"还显示完成
    if (failed > 0 && images.length < want) {
      showToast('部分图片未能生成（成功 ' + images.length + '/' + want + ' 张）', 'warn');
    }
  }
  if (images.length === 0) throw new Error('未获取到生成的图片');
  if (!onImage) await saveImagesHistory(images, prompt, true);
  return images;
}

// ===== 公共工具 =====
/** 当前输出格式 → 文件扩展名(jpeg 用 jpg), 统一入口避免多处写法漂移 */
function curExt() {
  const f = state.format || 'png';
  return f === 'jpeg' ? 'jpg' : f;
}

/** 解析种子: 非法/空返回 null(调用方据此决定是否发送), 合法返回整数 */
function safeSeed() {
  if (state.seed === '' || state.seed === null || state.seed === undefined) return null;
  const n = parseInt(state.seed, 10);
  if (isNaN(n)) return null;
  // 多数上游把 seed 当 32 位有符号整数: 超出范围会 400 或被静默截断成另一个种子
  // (用户按 seed 复现图片时会莫名得不到同一张图)
  if (n < 0 || n > 2147483647) return null;
  return n;
}


/** 按模型规整尺寸: dall-e-3 只接受 3 个固定枚举, 其它模型原样返回用户选择。
 *  不做这层会把 1024x1536 发给 dall-e-3 → 400 */
/**
 * 读取 data URL/base64 图片的宽高(不解码到画布, 用 Image 的 naturalWidth)。
 * 编辑接口要求 mask 与 image 尺寸一致, 不一致时上游会 400 或局部编辑错位。
 */
function imageSizeOf(dataUrlOrB64, mime) {
  return new Promise(function (resolve) {
    const src = dataUrlOrB64.startsWith('data:') ? dataUrlOrB64
      : ('data:' + (mime || 'image/png') + ';base64,' + dataUrlOrB64);
    const im = new Image();
    im.onload = function () { resolve({ w: im.naturalWidth, h: im.naturalHeight }); };
    im.onerror = function () { resolve(null); };
    im.src = src;
  });
}

/** 蒙版必须在尺寸上与首张参考图一致; 不一致就丢弃蒙版并提示, 而不是让上游报错 */
async function maskMatchesRefs(maskB64, refs) {
  if (!maskB64 || !refs || !refs.length || !refs[0] || !refs[0].b64) return false;
  const m = await imageSizeOf(maskB64, 'image/png');
  const r = await imageSizeOf(refs[0].b64, refs[0].mime);
  if (!m || !r) return false;
  return m.w === r.w && m.h === r.h;
}

function effectiveSize(model, size) {
  const s = size || '1024x1024';
  if (/^dall-e-3$/i.test(model || '')) {
    const allowed = { '1024x1024': '1024x1024', '1792x1024': '1792x1024', '1024x1792': '1024x1792' };
    if (allowed[s]) return s;
    // 按宽高比挑最接近的合法值
    const m = /^(\d+)x(\d+)$/.exec(s);
    const w = m ? parseInt(m[1], 10) : 1024;
    const h = m ? parseInt(m[2], 10) : 1024;
    const r = w / h;
    if (r > 1.2) return '1792x1024';
    if (r < 0.83) return '1024x1792';
    return '1024x1024';
  }
  return s;
}

function apiJsonHeaders() {
  return { 'Authorization': `Bearer ${state.apiKey}`, 'Content-Type': 'application/json' };
}
// 给参数对象附加高级字段(仅非默认值才传, 避免中转报错)
function applyAdvancedParams(body) {
  if (state.background && state.background !== 'auto') body.background = state.background;
  if (state.moderation && state.moderation !== 'auto') body.moderation = state.moderation;
  if (state.inputFidelity && state.inputFidelity !== 'auto') body.input_fidelity = state.inputFidelity;
  if (state.outputCompression && state.outputCompression !== '') body.output_compression = parseInt(state.outputCompression);
  if (state.userIdentifier && state.userIdentifier.trim()) body.user = state.userIdentifier.trim();
}

// 给 body 附加高级参数字段(非默认值才传, 避免中转报错)
// style 参数只对 DALL·E 3 有效; gpt-image 系列不支持, 传了会被中转拒绝(unknown_parameter)
function shouldSendStyle() {
  return !!(state.style && state.model && /dall/i.test(state.model));
}

// 纯解析 Responses API 响应(不保存历史)
function parseResponsesImageResponseRaw(resp, prompt) {
  const data = parseRespJSON(resp);
  throwIfNotOk(resp, data);
  const images = [];
  // 必须是数组: 中转返回 {"output":{...}} 或 {"output":"str"} 时 for...of 会直接 TypeError,
  // 用户看到的是"生成失败: data.output is not iterable"这种无法理解的报错
  if (Array.isArray(data.output)) {
    const respMime = respMimeOf(data, resp);
    for (const item of data.output) {
      if (!item || typeof item !== 'object') continue;
      if (item.type !== 'image_generation_call' || !item.result) continue;
      // item.result 可能是字符串(单张 b64/url) 或 数组(n 张, 每项可能是字符串或 {b64_json,url})
      const vals = Array.isArray(item.result) ? item.result : [item.result];
      for (const v of vals) {
        if (!v) continue;
        if (typeof v === 'string') {
          images.push({ b64: v, url: null, mime: respMime, revised_prompt: item.revised_prompt || prompt });
        } else {
          // 对象: { b64_json|url }
          images.push({ b64: v.b64_json || null, url: v.url || null, mime: respMime, revised_prompt: item.revised_prompt || prompt });
        }
      }
    }
  }
  if (images.length === 0) throw new Error('未获取到生成的图片');
  return images;
}

/** 从响应里推断图片 mime: 优先 output_format 字段, 其次兜底当前设置 */
function respMimeOf(data, resp) {
  try {
    const f = (data && (data.output_format || data.format))
      || (resp && resp.headers && (resp.headers['content-type'] || resp.headers['Content-Type']));
    if (typeof f === 'string') {
      if (/jpe?g/i.test(f)) return 'image/jpeg';
      if (/webp/i.test(f)) return 'image/webp';
      if (/png/i.test(f)) return 'image/png';
    }
  } catch (e) {}
  return 'image/' + (state.format || 'png');
}

// 纯解析 Images API 响应(不保存历史)
function parseImagesResponseRaw(resp, prompt) {
  const data = parseRespJSON(resp);
  throwIfNotOk(resp, data);
  const images = [];
  const respMime = respMimeOf(data, resp);
  // 同 parseResponsesImageResponseRaw: 非数组时 .forEach 抛 "is not a function"
  if (Array.isArray(data.data)) {
    data.data.forEach(item => {
      if (!item || typeof item !== 'object') return;
      // 一项可能是单张(b64_json/url) 或 多张数组(部分中转把 n 张折叠进一项)
      const b64s = Array.isArray(item.b64_json) ? item.b64_json : [item.b64_json];
      const urls = Array.isArray(item.url) ? item.url : [item.url];
      // 取该项能贡献的最大张数: 优先 b64, 否则 url
      const max = Math.max(b64s.length, urls.length);
      for (let i = 0; i < max; i++) {
        images.push({ b64: b64s[i] || null, url: urls[i] || null, mime: respMime, revised_prompt: item.revised_prompt || prompt });
      }
    });
  }
  if (images.length === 0) throw new Error('未获取到生成的图片');
  return images;
}

// ===== Chat Completions 出图 (Gemini / nano banana / 部分中转的 gpt-image) =====
async function generateImageViaChatAPI(prompt, onImage) {
  const url = apiUrl(state.baseUrl, '/chat/completions');
  const body = {
    model: state.model,
    messages: [{ role: 'user', content: prompt }],
    // OpenAI gpt-image-1 走 chat 时必须声明 modalities, 否则不返图;
    // Gemini 系会忽略这个字段, 留着不影响
    modalities: ['image', 'text'],
  };
  const want = Math.max(1, parseInt(state.n) || 1);
  if (want > 1) body.n = want;
  const resp = await apiRequest(url, 'POST', apiJsonHeaders(), body);
  const images = parseChatImageResponse(resp, prompt);
  images.forEach(im => { if (onImage) onImage(im); });
  return images;
}

/** 解析 Chat Completions 响应里的图片。各家格式差异很大, 全部兜底:
 *  · OpenAI: choices[0].message.images[{image_url:{url}}]
 *  · Gemini 原生: parts[].inlineData{mimeType,data}
 *  · 多数中转把图塞进 content 的 markdown: ![](data:image/png;base64,...)
 *  · 少数直接复用 images 的 data[] 结构 */
function parseChatImageResponse(resp, prompt) {
  const data = parseRespJSON(resp);
  throwIfNotOk(resp, data);
  const images = [];
  const respMime = respMimeOf(data, resp);
  const pushUrl = (u) => {
    if (!u || typeof u !== 'string') return;
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(u);
    if (m) { images.push({ b64: m[2], mime: m[1], revised_prompt: prompt }); return; }
    if (/^https?:\/\//i.test(u)) images.push({ url: u, mime: respMime, revised_prompt: prompt });
  };
  const pushB64 = (b, mime) => {
    if (b && typeof b === 'string') images.push({ b64: b, mime: mime || respMime, revised_prompt: prompt });
  };
  const walk = (v) => {
    if (!v) return;
    if (typeof v === 'string') {
      const re = /data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/gi;
      let m, found = false;
      while ((m = re.exec(v))) { pushB64(m[2], m[1]); found = true; }
      if (found) return;
      const t = v.trim();
      if (/^https?:\/\/\S+\.(png|jpe?g|webp)/i.test(t)) pushUrl(t);
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') {
      if (v.image_url) { pushUrl(typeof v.image_url === 'string' ? v.image_url : v.image_url.url); return; }
      const inl = v.inline_data || v.inlineData;
      if (inl) { pushB64(inl.data, inl.mime_type || inl.mimeType); return; }
      if (v.b64_json) { pushB64(v.b64_json, v.mime || v.mime_type); return; }
      if (v.url) { pushUrl(v.url); return; }
      // 有的中转把裸 base64 放 data 字段; 用长度做个下限, 避免把短文本当图片
      if (typeof v.data === 'string' && v.data.length > 1000) { pushB64(v.data, v.mime_type || v.mimeType); return; }
      // Gemini: candidate.content.parts[] / content.parts[]
      if (v.parts) { walk(v.parts); return; }
      if (v.content) { walk(v.content); return; }
    }
  };
  const choice = (data.choices && data.choices[0]) || {};
  const msg = choice.message || choice.delta || {};
  if (msg.images) walk(msg.images);
  if (msg.content) walk(msg.content);
  if (!images.length && data.data) walk(data.data);
  if (!images.length && data.output) walk(data.output);
  // 直连 Gemini 原生格式(没经过 OpenAI 兼容层的中转)
  if (!images.length && data.candidates) walk(data.candidates);
  if (!images.length) {
    throw new Error('Chat 接口未返回图片（该模型可能不支持 chat 出图，或中转未开启）: '
      + String(resp.body || '').slice(0, 200));
  }
  return images;
}

// 统一保存生成历史 (异步落盘, 不阻塞 UI)
// 生成开始时快照参数: 否则用户在生成期间改了尺寸/模型, 历史里记的就是"新值"而非本次真实参数
function snapshotGenParams() {
  const o = {};
  GEN_PARAM_KEYS.forEach(function (k) { o[k] = state[k]; });
  // 视频参数同样要快照: 原来 duration 是在生成完成时读 state.video.duration,
  // 用户中途改了时长, 历史里记的就是没生效过的那个值
  Object.keys(VIDEO_PARAM_MAP).forEach(function (snapKey) {
    o[snapKey] = state.video[VIDEO_PARAM_MAP[snapKey]];
  });
  return o;
}

/** 构造一条历史记录(供逐张保存与批量保存共用, 避免字段清单两处漂移) */
/** 历史记录的稳定唯一键。
 *  timestamp 用 Date.now() 生成, 并发生成(n>1)时多张图会落在同一毫秒 ——
 *  回填落盘路径时按 timestamp 查找会命中别人的记录, 把别的图覆盖成带 b64 的旧副本
 *  (实测并发 10 张有 8 张的 b64 清不掉、savedPath 也没回填)。 */
let _historySeq = 0;
function newHistoryId() {
  return 'h' + Date.now().toString(36) + '_' + (++_historySeq) + '_' + Math.random().toString(36).slice(2, 6);
}

function historyItemOf(img, prompt, isEdit, paramSnap) {
  // 优先用生成开始时快照的参数(state._genParams), 避免生成期间用户改参数导致历史失真
  const p = paramSnap || state._genParams || snapshotGenParams();
  return {
    prompt, revisedPrompt: img.revised_prompt, b64: img.b64, url: img.url,
    // mime 必须落进历史: 渲染历史/预览时用它拼 data URL, 否则用当前设置会拼出坏图
    mime: img.mime || null,
    kind: img.kind || 'image', duration: img.duration,
    size: p.size, quality: p.quality, model: p.model,
    format: p.format, seed: p.seed, style: p.style,
    n: p.n, negativePrompt: p.negativePrompt,
    background: p.background, moderation: p.moderation,
    inputFidelity: p.inputFidelity, outputCompression: p.outputCompression,
    // 视频参数(键名沿用 VIDEO_PARAM_MAP 的 videoXxx): 不记的话复用这条视频记录时
    // 比例/时长/fps 还停在当前值, 生成结果跟当初那条不是一回事
    videoDuration: p.videoDuration, videoRatio: p.videoRatio, videoFps: p.videoFps,
    timestamp: Date.now(), isEdit: !!isEdit,
    id: newHistoryId(),
  };
}

/** 逐张即时落盘+入库: 进程/WebView 中途被杀时, 已完成的图不会凭空消失 */
function persistOneImage(img, prompt, isEdit, paramSnap) {
  return saveToHistory(historyItemOf(img, prompt, isEdit, paramSnap)).catch(function (e) {
    try { jsLog('W', 'History', '逐张落盘失败: ' + (e && e.message)); } catch (_) {}
  });
}

async function saveImagesHistory(images, prompt, isEdit, paramSnap) {
  for (const img of (images || [])) {
    await saveToHistory(historyItemOf(img, prompt, isEdit, paramSnap));
  }
}

// b64 → Blob
function b64ToBlob(b64, type) {
  const byteString = atob(b64);
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
  return new Blob([ab], { type: type || 'image/png' });
}

/** 生成页的常驻错误条: toast 会消失, 这条一直留着直到下次生成 */
function showGenError(msg) {
  let bar = document.getElementById('genErrorBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'genErrorBar';
    bar.className = 'gen-error-bar';
    const txt = document.createElement('div');
    txt.className = 'ge-text';
    const btns = document.createElement('div');
    btns.className = 'ge-btns';
    const retry = document.createElement('button');
    retry.className = 'btn-sm btn-accent';
    retry.textContent = '重试';
    retry.onclick = function () { clearGenError(); generate(); };
    const close = document.createElement('button');
    close.className = 'btn-sm';
    close.textContent = '关闭';
    close.onclick = clearGenError;
    btns.appendChild(retry);
    btns.appendChild(close);
    bar.appendChild(txt);
    bar.appendChild(btns);
    const area = document.getElementById('resultArea');
    if (area && area.parentNode) area.parentNode.insertBefore(bar, area);
    else document.querySelector('#page-generate .page-scroll').appendChild(bar);
  }
  bar.querySelector('.ge-text').textContent = msg;
  bar.style.display = 'block';
}

function clearGenError() {
  const bar = document.getElementById('genErrorBar');
  if (bar) bar.style.display = 'none';
}

function updateStatus(text) {
  document.getElementById('genStatusText').textContent = text;
  updateTaskStatus(text, 'running');
}

// 历史页当前任务状态
function updateTaskStatus(text, type) {
  const card = document.getElementById('taskStatusCard');
  const badge = document.getElementById('taskStatusBadge');
  const body = document.getElementById('taskStatusBody');
  if (!card) return;
  // 单行/多行由这里统一决定: 失败态要塞错误详情 + 两个按钮, 必须换行
  card.classList.toggle('is-multiline', type === 'error');
  if (type === 'idle') {
    badge.textContent = '空闲'; badge.className = 'task-status-badge idle';
    body.textContent = '暂无进行中的任务';
    // 空闲态把整卡隐藏: 原来常驻一条 68px 的"暂无进行中的任务", 历史页首屏被白白吃掉
    // 一截, 用户第一眼看到的是"没事发生"而不是自己的作品。
    card.classList.add('hidden');
    return;
  }
  // 一有任务/失败/取消, 卡片重新出现
  card.classList.remove('hidden');
  if (type === 'error') {
    badge.textContent = '失败'; badge.className = 'task-status-badge error';
    // 失败时给重试入口: toast 几秒就消失, 长错误详情读不完也无从操作
    body.innerHTML = '<span class="task-err-text">' + escapeHtml(text || '生成失败') + '</span>' +
      '<button class="btn-sm task-retry" type="button">重试</button>' +
      '<button class="btn-sm task-dismiss" type="button" title="关闭提示">忽略</button>';
    const rb = body.querySelector('.task-retry');
    if (rb) rb.onclick = function () { if (typeof generate === 'function') generate(); };
    // 失败提示是持久的(toast 会消失), 但用户应当能主动清掉, 否则卡片一直停在"失败"
    const db = body.querySelector('.task-dismiss');
    if (db) db.onclick = function () { updateTaskStatus('', 'idle'); };
    return;
  }
  if (type === 'done') {
    badge.textContent = '完成'; badge.className = 'task-status-badge done';
    body.textContent = text || '生成完成'; return;
  }
  badge.textContent = '进行中'; badge.className = 'task-status-badge running';
  body.textContent = text || '正在处理...';
}


/** 同步吸底条的显示状态(生成中跨页可见; 空闲时仅生成页可见) */
function syncDockVisibility() {
  const dock = document.getElementById('actionDock');
  if (!dock) return;
  const onGenerate = !!document.querySelector('.tab-page.active#page-generate');
  const busy = !!state.generating;
  dock.classList.toggle('show', onGenerate || busy);
  dock.classList.toggle('dock-busy', busy && !onGenerate);
}

/** 生成按钮空闲态文案: 必须跟随任务类型, 否则视频模式生成完会错显示"开始生成" */
function restoreGenerateBtnLabel() {
  const sp = document.querySelector('#generateBtn span');
  if (!sp) return;
  sp.textContent = state.taskType === 'video' ? '生成视频' : '开始生成';
}

function cancelGeneration() {
  state.generating = false;
  stopKeepAlive();
  state.currentRequestId = null;
  // 中断所有进行中的请求(含 n>1 并发与视频轮询), 并让 await 抛错走 generate() 的 catch/finally
  cancelAllRequests('cancel: 用户取消');
  const btn = document.getElementById('generateBtn');
  if (btn) {
    btn.disabled = false;
    const sp = btn.querySelector('span');
    restoreGenerateBtnLabel();
  }
  const st = document.getElementById('genStatus');
  if (st) st.classList.add('hidden');
  updateTaskStatus('已取消', 'idle');
  syncDockVisibility();
  showToast('已取消');
}

// ===== 自动落盘(应用私有目录, 免权限; 生成即存) — 异步桥, 避免大 base64 同步解码阻塞 JS 主线程 =====
function autoSaveImage(img) {
  if (!img) return Promise.resolve();
  if (!hasNativeBridge()) return Promise.resolve();
  const ext = curExt();
  const name = 'GPTImage_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6) + '.' + ext;
  // 只拿到 url 的响应(中转忽略了 response_format: b64_json, 直接给外链)也要落盘,
  // 否则"生成即自动保存"静默失效, 历史里只剩一条可能过期的外链。
  if (!img.b64) {
    if (!img.url || !NativeBridge.saveImageFromUrlAsync) return Promise.resolve();
    return bridgeInvoke('saveImageFromUrlAsync', img.url, name).then(path => {
      if (path) img.savedPath = path;
    }).catch(() => {});
  }
  if (!NativeBridge.saveToPrivateDirAsync) return Promise.resolve();
  return bridgeInvoke('saveToPrivateDirAsync', img.b64, name).then(path => {
    if (path) img.savedPath = path;
  }).catch(() => {});
}

// ===== 结果展示 =====
// 结果图存这里, DOM 只放索引。原实现把同一张图的 base64(~4MB) 复制进 7 个 data-src 属性,
// n=4 时 ≈112MB 纯字符串, 是"生成完卡顿/闪退"的重要来源。
// 该数组由 appendResultImage 维护; 读图/保存/编辑等操作一律通过索引取。
let _resultImages = [];

/** 结果区按钮统一入口: 从 data-ri 索引取图, 再按 action 分派 */
function resultAction(el, action) {
  const i = parseInt(el && el.dataset ? el.dataset.ri : '-1', 10);
  const img = _resultImages[i];
  if (!img) { showToast('图片数据已失效', 'error'); return; }
  const _im = (img.mime || ('image/' + (img.format || state.format)));
  const src = img.b64 ? ('data:' + _im + ';base64,' + img.b64) : img.url;
  switch (action) {
    case 'copy': copyImageSrc(src); break;
    case 'edit': openEditor(src, img.prompt || state.lastGeneratePrompt || ''); break;
    case 'saveGallery': saveResultImage({ dataset: { src: src, target: 'gallery', kind: img.kind || 'image', ref: img.refSavedPath || (img.isEdit ? state.lastEditRefSavedPath : '') || '' } }); break;
    case 'saveDir': saveResultImage({ dataset: { src: src, target: 'dir', kind: img.kind || 'image' } }); break;
    case 'refine': refinePromptWithImage(src); break;
    case 'compare': openRefCompare({ dataset: { src: src, ref: img.refSavedPath || (img.isEdit ? state.lastEditRefSavedPath : '') || '' } }); break;
    case 'refineSelect': toggleRefineSelect(el, src); break;
    case 'useAsRef': useResultAsReference(img); break;
    case 'variant': regenerateVariant(img); break;
  }
}

/**
 * 把结果图直接设为参考图(继续微调 / 生成变体的核心入口)。
 * 原来要: 点"编辑"→打开画板→保存→回生成页, 四步; 现在一步到位。
 * 同时会写进参考图历史, 之后能反复取用。
 */
/**
 * 预览里把当前图设为参考图(历史图 / 结果图都适用)。
 * 历史项可能只存了 savedPath(b64 已删以省空间), 这时从磁盘读一次。
 */
async function previewUseAsRef() {
  const item = state.previewItem;
  if (!item) { showToast('没有可用的图片', 'error'); return; }
  let b64 = item.b64 || null;
  let mime = item.mime || null;
  if (!b64 && item.savedPath) {
    const dataUrl = await cachedReadFile(item.savedPath);
    const m = /^data:([^;]+);base64,([\s\S]*)$/.exec(dataUrl || '');
    if (m) { mime = mime || m[1]; b64 = m[2]; }
  }
  if (!b64) { showToast('原图已丢失，无法设为参考图', 'error'); return; }
  const ext = (mime === 'image/jpeg') ? 'jpg' : (mime === 'image/webp' ? 'webp' : 'png');
  await addRefImage(b64, 'ref_' + Date.now() + '.' + ext, mime || 'image/png');
  closePreview();
  switchTab('generate');
  const p = document.getElementById('promptInput');
  if (p) { try { p.focus(); } catch (e) {} }
}

/**
 * 生成变体: 用这张图当时的参数 + 同一提示词再生成一批, 种子随机。
 * 这是"看到满意的图想再来几张类似"的直接入口。
 */
async function regenerateVariant(img) {
  const p = img && img._params;
  const prompt = (img && img.prompt) || state.lastGeneratePrompt || '';
  if (!prompt) { showToast('缺少提示词，无法生成变体', 'error'); return; }
  if (!p) { showToast('缺少生成参数，请重新生成一次', 'warn'); return; }
  // 必须在改 state 之前判: 原来改完 size/model/seed 再 await generate(),
  // 而 generate() 开头就有 state.generating 守卫会直接 return ——
  // 用户的当前参数已经被悄悄换成这张图的历史参数, 却没有新图产出。
  if (state.generating) {
    showToast('正在生成中，请等当前任务结束再试变体', 'warn');
    return;
  }

  // 先切任务类型(它会把模型回落到新分类的合法值), 再写回原模型
  const wantTask = p.taskType === 'video' ? 'video' : 'image';
  if (wantTask !== state.taskType) setTaskType(wantTask, false);

  state.size = p.size || state.size;
  state.quality = p.quality || state.quality;
  state.format = p.format || state.format;
  state.n = p.n || state.n;
  state.style = p.style || '';
  state.negativePrompt = p.negativePrompt || '';
  if (p.background !== undefined) state.background = p.background;
  if (p.moderation !== undefined) state.moderation = p.moderation;
  if (p.inputFidelity !== undefined) state.inputFidelity = p.inputFidelity;
  if (p.outputCompression !== undefined) state.outputCompression = p.outputCompression;
  if (p.model) state.model = p.model;
  ensureModelUsable();
  // 关键: 换种子。留空 = 让上游随机, 才能得到"同一提示词的不同版本"。
  // 必须同时清空输入框: generate() 开头会 syncLiveInputsBeforeRequest() 从 DOM 回读,
  // 用户之前填过的 seed 会被顶回来, 变体就变成"完全相同的参数再跑一次"
  state.seed = '';
  const _seedEl = document.getElementById('seedInput');
  if (_seedEl) _seedEl.value = '';

  document.getElementById('promptInput').value = prompt;
  const cc = document.getElementById('charCount');
  if (cc) cc.textContent = prompt.length;
  syncParamControls();
  syncCustomSelect('csModel', 'model', state.model);
  applyModelCapabilities();
  switchTab('generate');
  showToast('已按原参数重新生成（种子随机）');
  await generate();
}

async function useResultAsReference(img) {
  if (!img || !img.b64) {
    showToast('这张图没有内联数据，请先保存到相册再从相册选用', 'warn');
    return;
  }
  const ext = (img.mime === 'image/jpeg') ? 'jpg' : (img.mime === 'image/webp' ? 'webp' : 'png');
  await addRefImage(img.b64, 'gen_' + Date.now() + '.' + ext, img.mime || 'image/png');
  switchTab('generate');
  const p = document.getElementById('promptInput');
  if (p) { try { p.focus(); } catch (e) {} }
}

/** 点击结果图 → 打开预览(结果区 img 有 cursor:pointer 但此前没有任何点击行为) */
function bindResultItemClick(div, idx) {
  div.onclick = function (e) {
    // 操作按钮/勾选/视频控件各自有行为, 不拦截
    if (e.target.closest('button, .refine-check, video')) return;
    const img = _resultImages[idx];
    if (!img) return;
    // openPreview 本身已按 kind 切图片/视频, 这里不用重复分支
    const _im = (img.mime || ('image/' + (img.format || state.format)));
    const src = img.b64 ? ('data:' + _im + ';base64,' + img.b64) : img.url;
    openPreview(itemForPreview(idx), src);
  };
}

/** 恢复结果区 DOM 后, 按顺序给每个 .result-item 重新绑定点击 */
function bindAllResultItems() {
  const grid = document.getElementById('resultGrid');
  if (!grid) return;
  const items = grid.querySelectorAll('.result-item');
  items.forEach(function (div, idx) { bindResultItemClick(div, idx); });
}

/** 把 _resultImages[idx] 包成 openPreview 期望的历史项形状 */
function itemForPreview(idx) {
  const img = _resultImages[idx] || {};
  return {
    timestamp: Date.now(), prompt: img.prompt || state.lastGeneratePrompt || '',
    kind: img.kind || 'image', isEdit: !!img.isEdit,
    url: img.url, savedPath: img.savedPath, b64: img.b64, format: img.format,
    revisedPrompt: img.revised_prompt,
    // 只有图生图结果才可能有参考原图: 文生图套上 lastEditRefSavedPath 会把上一轮图生图的
    // 参考图当成"本次原图", 预览里的对比滑块直接错配
    refSavedPath: img.refSavedPath || (img.isEdit ? state.lastEditRefSavedPath : null),
  };
}

function resultItemHTML(img, isEdit, idx) {
  const isVideo = img.kind === 'video';
  // 必须用这张图自己的 mime: 用户生成后如果把格式设置改掉, 用当前 state.format 会拼出
  // 与实际字节不符的 data URL → 图片直接显示不出来(浏览器按错误类型解码)
  const imgMime = img.mime || ('image/' + state.format);
  // src 里含 API 返回的 url, 不转义的话 url 中的 " 可闭合属性注入 onerror=
  const rawSrc = isVideo ? (img.url || '') : (img.b64 ? ('data:' + imgMime + ';base64,' + img.b64) : (img.url || ''));
  const src = escapeHtml(rawSrc);   // escapeHtml 同时转义 " ' < > &, 在属性里也安全
  const isSel = state.refineSelected.indexOf(idx) >= 0;
  const ri = idx;
  const mediaEl = isVideo
    ? `<video src="${src}" controls playsinline preload="metadata"></video>`
    : `<img src="${src}" alt="生成结果" loading="lazy">`;
  const imgOnlyActions = isVideo ? '' : `
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'copy')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <rect x="9" y="9" width="13" height="13" rx="2"/>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
        </button>
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'edit')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'variant')" title="按这张图的参数再生成一批（种子随机）">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/>
            <path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>
          </svg>
        </button>
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'useAsRef')" title="把这张结果图作为参考图，继续微调">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/>
            <line x1="16" y1="5" x2="22" y2="5"/><line x1="19" y1="2" x2="19" y2="8"/>
            <circle cx="9" cy="9" r="2"/><path d="M21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
          </svg>
        </button>`;
  return `
      ${mediaEl}
      ${isEdit ? `<button class="refine-check ${isSel ? 'on' : ''}" data-ri="${ri}" onclick="resultAction(this,'refineSelect')" title="勾选用于「完善提示词」">✓</button>` : ''}
      <div class="result-actions">
        <button class="btn-sm btn-accent" data-ri="${ri}" onclick="resultAction(this,'saveGallery')" title="保存到相册">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </button>
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'saveDir')" title="保存到指定目录">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
        </button>
        ${imgOnlyActions}
        ${isEdit ? `<button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'refine')" title="用此图与原图对比，完善反推提示词">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="13" height="13"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
        </button>
        <button class="btn-sm" data-ri="${ri}" onclick="resultAction(this,'compare')" title="生成图与原图分屏对比查看">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="13" height="13"><path d="M12 3v18"/><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
          原图对比
        </button>` : ''}
      </div>`;
}

// 向结果区追加一张(流式: 完成一张显示一张)
function appendResultImage(img, isEdit, prompt) {
  const grid = document.getElementById('resultGrid');
  const area = document.getElementById('resultArea');
  if (!grid) return;
  // 把本次生成用的 prompt 钉在这张结果图上: 否则预览/编辑只能回落到全局
  // state.lastGeneratePrompt, 跨轮次或用户改了输入框时就会张冠李戴
  if (prompt && !img.prompt) img.prompt = prompt;
  // 同理把本次生成的参数钉在这张图上 —— "生成变体"要用它复现同样的尺寸/质量/模型,
  // 只靠 state._genParams 不行(它在 generate 结束时就被清空了)
  if (!img._params) {
    const _p = state._genParams || snapshotGenParams();
    img._params = {
      size: _p.size, quality: _p.quality, format: _p.format, n: _p.n, style: _p.style,
      model: _p.model, negativePrompt: _p.negativePrompt, background: _p.background,
      moderation: _p.moderation, inputFidelity: _p.inputFidelity,
      outputCompression: _p.outputCompression, apiMode: state.apiMode, taskType: state.taskType,
    };
  }
  const idx = _resultImages.length;
  _resultImages.push(img);
  const isSel = state.refineSelected.indexOf(idx) >= 0;
  const div = document.createElement('div');
  div.className = 'result-item' + (isSel ? ' refine-selected' : '');
  div.innerHTML = resultItemHTML(img, isEdit, idx);
  bindResultItemClick(div, idx);
  grid.appendChild(div);
  // 图生图结果区加 tool bar(勾选完善/原图对比)
  if (isEdit) ensureResultToolbar();
  if (area) {
    const wasHidden = area.classList.contains('hidden');
    area.classList.remove('hidden');
    // 第一张结果出现时滚到结果区: 用户点生成后通常停在页面上方(提示词/参考图),
    // 不滚动的话根本看不到结果已经出来了
    if (wasHidden) setTimeout(function () {
      try { area.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
    }, 60);
  }
}

// 确保结果区操作栏存在(仅图生图)
function ensureResultToolbar() {
  const area = document.getElementById('resultArea');
  if (!area || area.querySelector('.result-toolbar')) return;
  const bar = document.createElement('div');
  bar.className = 'result-toolbar';
  bar.innerHTML = `
      <button class="btn-sm btn-accent" onclick="refinePromptWithImage(selectedResultSrcs())" style="flex:1">用选中图完善提示词 (<span id="refineCount">0</span>)</button>
      <button class="btn-sm" onclick="openRefCompareAll()" style="flex:1">原图对比</button>`;
  area.appendChild(bar);
  updateRefineCount();
}

// 更新已勾选完善的数量
function updateRefineCount() {
  const c = document.getElementById('refineCount');
  if (c) c.textContent = state.refineSelected.length;
}

// 结果区多张图 与 原图 分屏对比(用第一张生成图)
function openRefCompareAll() {
  const s = selectedResultSrcs()[0];
  if (!s) { const first = document.querySelector('.result-item img'); if (first) openRefCompare(first.src); else showToast('暂无生成图', 'error'); return; }
  openRefCompare(s);
}

// ===== 画板编辑入口 =====
function openEditor(btnOrSrc, prompt) {
  if (typeof CanvasEditor === 'undefined' || !CanvasEditor.open) {
    showToast('画板模块未加载', 'error');
    return;
  }
  const src = typeof btnOrSrc === 'string' ? btnOrSrc : btnOrSrc.dataset.src;
  if (!src) { showToast('图片数据缺失', 'error'); return; }
  // 该图对应的提示词(结果区 data-prompt / 预览传入 / 上次生成 prompt)
  const editPrompt = (typeof prompt === 'string' ? prompt : '')
    || ((btnOrSrc && btnOrSrc.dataset && btnOrSrc.dataset.prompt) || '')
    || state.lastGeneratePrompt || '';
  CanvasEditor.open(src, (b64, maskB64) => {
    applyEditedImageToGenerate(b64, maskB64, editPrompt);
  });
}

// 画板编辑结果 → 覆盖参考图 + 覆盖提示词, 回生成页
function applyEditedImageToGenerate(rawB64, maskB64, prompt) {
  const raw = (rawB64 || '').split(',')[1] || rawB64;
  if (!raw) { showToast('画板导出失败，未改动参考图', 'error'); return; }
  // 覆盖参考图: 先清空再直接写入(不走 addRefImage 的数量上限判断,
  // 否则上限已满时它 return, 而 references 已被清空 → 用户编辑完反而丢了参考图)
  // 画布导出同样要过大小/数量守卫(4096² 的 PNG 可以有几十 MB)
  const _san = sanitizeRefs([{ b64: raw, name: 'edited.png', mime: 'image/png' }], '画板导出');
  if (!_san.length) { showToast('画板导出图片过大, 未设为参考图', 'error'); return; }
  state.references = _san;
  state.refImageB64 = raw;
  state.refImageName = 'edited.png';
  // 蒙版必须在参考图确认可用之后再写: 提前写的话, 上面守卫拒绝时蒙版已污染,
  // 下一次生成会用"旧参考图 + 新蒙版"这种必然不匹配的组合
  state.maskB64 = maskB64 ? (maskB64.split(',')[1] || maskB64) : null;
  renderRefList();
  // 落盘 + 记入参考图历史(异步, 失败不影响本次编辑结果)
  saveRefToHistoryAndDisk(raw, 'edited.png', 'image/png');
  // 覆盖提示词
  if (typeof prompt === 'string' && prompt) {
    const promptInput = document.getElementById('promptInput');
    if (promptInput) promptInput.value = prompt;
    const charCount = document.getElementById('charCount');
    if (charCount) charCount.textContent = prompt.length;
  }
  switchTab('generate');
  showToast(maskB64 ? '画板编辑已保存（含蒙版），点击生成进行局部编辑'
                    : '画板编辑已保存，已设为参考图，点击生成进行图生图');
}

// ===== 保存图片 =====
// 权限感知保存: 有权限存指定目录, 无权限存相册(公共可见)
function saveWithPermission(b64, name, src, isUrl) {
  if (hasAllFilesAccess()) {
    // 有权限 → 存指定目录
    if (isUrl) {
      // 异步下载: 视频/大图走同步版会冻结 JS 线程(可达数分钟)
      if (NativeBridge.saveUrlToDirAsync) {
        showToast('保存中，请稍候…');
        bridgeInvoke('saveUrlToDirAsync', src, name, state.outputDir)
          .then(function (ok) { showToast(ok ? '已保存到目录' : '保存到目录失败', ok ? 'ok' : 'error'); })
          .catch(function (e) { showToast('保存失败: ' + formatErr(e), 'error'); });
      } else {
        const ok = NativeBridge.saveUrlToDir(src, name, state.outputDir);
        showToast(ok ? '已保存到目录' : '保存到目录失败', ok ? 'ok' : 'error');
      }
    } else {
      const ok = NativeBridge.saveToDir(b64, name, state.outputDir);
      showToast(ok ? '已保存到目录' : '保存到目录失败', ok ? 'ok' : 'error');
    }
  } else {
    // 无权限 → 存相册(MediaStore, 免权限, 系统相册可见)
    if (isUrl) {
      saveImageFromUrlAsync(src, name).then(function (ok) { showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error'); });
    } else if (NativeBridge.saveImageAsync) {
      showToast('保存中，请稍候…');
      bridgeInvoke('saveImageAsync', b64, name)
        .then(function (ok) { showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error'); })
        .catch(function (e) { showToast('保存失败: ' + formatErr(e), 'error'); });
    } else {
      const ok = NativeBridge.saveImage(b64, name);
      showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error');
    }
  }
}

/** 保存 URL 图片到相册: 优先异步桥(同步版在主线程整段下载会冻结 JS 数分钟) */
function saveImageFromUrlAsync(url, name) {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && NativeBridge.saveImageFromUrlAsync) {
      showToast('保存中，请稍候…');
      bridgeInvoke('saveImageFromUrlAsync', url, name)
        .then(function (ok) { resolve(!!ok); })
        .catch(function () { resolve(false); });
    } else if (hasNativeBridge() && NativeBridge.saveImageFromUrl) {
      resolve(!!NativeBridge.saveImageFromUrl(url, name));   // 旧路径: 会阻塞
    } else {
      const a = document.createElement('a'); a.href = url; a.download = name; a.target = '_blank'; a.click();
      resolve(true);
    }
  });
}

/** 保存视频到相册: 优先异步桥(避免主线程冻结数分钟导致 ANR), 没有则退回同步(会卡) */
function saveVideoToGalleryAsync(url, name) {
  return new Promise(function (resolve) {
    if (hasNativeBridge() && NativeBridge.saveVideoFromUrlAsync) {
      showToast('视频保存中，请稍候…');
      bridgeInvoke('saveVideoFromUrlAsync', url, name)
        .then(function (ok) { resolve(!!ok); })
        .catch(function () { resolve(false); });
    } else if (hasNativeBridge() && NativeBridge.saveVideoFromUrl) {
      resolve(!!NativeBridge.saveVideoFromUrl(url, name));   // 旧路径: 会阻塞
    } else {
      const a = document.createElement('a'); a.href = url; a.download = name; a.target = '_blank'; a.click();
      resolve(true);
    }
  });
}

// btnOrSrc: 按钮(this) 或 src 字符串; target: 'gallery'(相册) | 'dir'(指定目录)
async function saveResultImage(btnOrSrc, ts) {
  const src = typeof btnOrSrc === 'string' ? btnOrSrc : (btnOrSrc && btnOrSrc.dataset && btnOrSrc.dataset.src);
  const target = (btnOrSrc && btnOrSrc.dataset && btnOrSrc.dataset.target) || 'gallery';
  // 记录媒体类型(图片/视频), 决定保存方式与扩展名
  const kind = (btnOrSrc && btnOrSrc.dataset && btnOrSrc.dataset.kind) || 'image';
  // 规范化时间戳(只留数字), 防止传入含扩展名的字符串导致 .xxx.png.png
  if (typeof ts === 'string' && !/^\d+$/.test(ts)) {
    const m = ts.match(/\d+/);
    ts = m ? m[0] : Date.now();
  }
  ts = ts || Date.now();
  if (!src) return;
  if (src.startsWith('data:')) {
    const b64 = src.split(',')[1];
    // 扩展名取 data URL 头里的真实 mime: 用 state.format 会在"生成后用户又改了格式"时存错扩展名
    const dm = /^data:image\/([a-z]+)/i.exec(src);
    const ext = dm ? (dm[1].toLowerCase() === 'jpeg' ? 'jpg' : dm[1].toLowerCase()) : curExt();
    const name = `GPTImage_${ts}.${ext}`;
    if (hasNativeBridge()) {
      if (target === 'dir') {
        saveWithPermission(b64, name, src, false);
      } else if (NativeBridge.saveImageAsync) {
        // 异步: 主线程 Base64 解码 + 写盘会卡 200-500ms
        showToast('保存中，请稍候…');
        bridgeInvoke('saveImageAsync', b64, name)
          .then(function (ok) { showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error'); })
          .catch(function (e) { showToast('保存失败: ' + formatErr(e), 'error'); });
      } else {
        const ok = NativeBridge.saveImage(b64, name);
        showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error');
      }
    } else {
      const a = document.createElement('a'); a.href = src; a.download = name; a.click();
      showToast('已下载');
    }
  } else if (src.startsWith('http')) {
    const name = kind === 'video' ? `GPTImage_${ts}.mp4` : `GPTImage_${ts}.png`;   // URL 结果: 按 kind 取扩展名
    if (hasNativeBridge()) {
      if (target === 'dir') {
        saveWithPermission('', name, src, true);
      } else if (kind === 'video') {
        saveVideoToGalleryAsync(src, name).then(function (ok) {
          showToast(ok ? '视频已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error');
        });
      } else {
        saveImageFromUrlAsync(src, name).then(function (ok) { showToast(ok ? '已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error'); });
      }
    } else {
      const a = document.createElement('a'); a.href = src; a.download = name; a.target = '_blank'; a.click();
      showToast('已下载');
    }
  }
}

// 统一图片复制: WebView 是 file:// 来源(非安全上下文), navigator.clipboard.write 图片必然失败,
// 必须优先走原生桥(落 cache + FileProvider + ClipData.newUri)
function copyImageSrc(src, onDone) {
  const done = function (ok) {
    if (typeof onDone === 'function') onDone(ok);
    showToast(ok ? '已复制到剪贴板' : '复制失败', ok ? 'ok' : 'error');
  };
  if (!src) { done(false); return; }
  // base64 可能含换行(部分接口会折行), 用 [\s\S]* 而不是 .
  const m = /^data:([^;]+);base64,([\s\S]*)$/.exec(src || '');
  if (m && hasNativeBridge() && NativeBridge.copyImageToClipboard) {
    try { done(!!NativeBridge.copyImageToClipboard(m[2].replace(/\s/g, ''), m[1])); return; } catch (e) {}
  }
  // 远程 http 链接: WebView(file://) 里 fetch 跨域必失败 → 走原生下载后复制
  // 优先异步版: 同步下载大图会冻结 JS 线程
  if (!m && hasNativeBridge() && NativeBridge.copyImageFromUrlToClipboardAsync) {
    bridgeInvoke('copyImageFromUrlToClipboardAsync', src, 'image/png')
      .then(function (ok) { done(!!ok); })
      .catch(function () { done(false); });
    return;
  }
  if (!m && hasNativeBridge() && NativeBridge.copyImageFromUrlToClipboard) {
    try { done(!!NativeBridge.copyImageFromUrlToClipboard(src, 'image/png')); return; } catch (e) { done(false); return; }
  }
  // 浏览器环境: 尽力走浏览器 API
  (async function () {
    try {
      const resp = await fetch(src);
      const blob = await resp.blob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      done(true);
    } catch (e) { done(false); }
  })();
}

async function copyImageToClipboard(btn) {
  copyImageSrc(btn && btn.dataset ? btn.dataset.src : btn);
}

// ===== 历史管理 =====
// localStorage 读改写串行化(见 saveToHistory)
let _historyWriteQueue = Promise.resolve();
/** 安全写入 localStorage: 配额满/隐私模式下 setItem 会抛 QuotaExceededError,
 *  未捕获时会中断调用方后续逻辑(例如设置参数、切主题)。返回是否写入成功。 */
// 配额失败只提示一次(30s 内), 否则连续写入会把 toast 刷屏
let _lastStorageWarnAt = 0;

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    jsLog('E', 'Storage', '写入失败 ' + key + ': ' + e.message);
    // 86 处调用里绝大多数不检查返回值; 不在这里统一提示的话, 配额满时所有保存
    // 都会静默失效, 用户看到"已保存"却什么都没留下
    const now = Date.now();
    if (now - _lastStorageWarnAt > 30000) {
      _lastStorageWarnAt = now;
      try {
        showToast('存储空间不足，部分设置可能未能保存。请清理历史记录或焚决库', 'error');
      } catch (_) {}
    }
    return false;
  }
}

function safeParseJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    if (v === null || v === undefined) return fallback;
    // 类型必须与 fallback 一致: 存成对象 {} 时. length/forEach 会抛错 → 白屏,
    // 而调用方全都按数组用(forEach/push/filter)
    if (Array.isArray(fallback) && !Array.isArray(v)) {
      jsLog('W', 'Storage', key + ' 不是数组, 已重置');
      return fallback;
    }
    return v;
  } catch (e) {
    jsLog('W', 'Storage', '数据损坏已重置: ' + key);
    return fallback;
  }
}
/** 读 localStorage 数组并保证类型: 存成对象时 .forEach/.splice 会抛错 → 白屏 */
function parseArray(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem('gpt_history') || '[]');
  } catch {
    return [];
  }
}

async function saveToHistory(item) {
  // 参考图必须在第一个 await 之前同步快照: 批处理每张图会临时改 state.references 并在
  // finally 里还原, 一旦在这里 await 过, 读到的就是下一张(或空)的参考图 → 历史"对比原图"全部错配。
  // 多参考图要全量快照: 原来只取 [0], 图生图用了 3 张参考图, 复用这条历史时只恢复第一张。
  const refSnapshots = (state.references || []).filter(r => r && r.b64);
  const refSnapshot = refSnapshots[0] || null;   // 兼容老字段: 首张仍写 refSavedPath

  // ★ 先同步入库, 再落盘。
  //   原顺序是 await autoSaveImage(几 MB base64 写文件) 之后才写历史: 这段时间里
  //   进程被杀 / WebView 重载, 图虽然已经拿到但历史里什么都没有 —— 用户看到的
  //   正是"意外中断时即使获取到了图也不会出现在历史页面"。
  //   localStorage 的写入是同步的, 放在最前面就能保证"拿到图 = 历史里有记录"。
  //   代价是这条记录暂时只有 b64 没有 savedPath, 落盘成功后回填路径(见下)。
  _historyWriteQueue = _historyWriteQueue.then(function () {
    const history = getHistory();
    history.unshift(item);
    // 原来超过 120 条直接 history.length = 120 静默截断: 用户当成图库用, 第 121 张起
    // 最早的记录无声消失, 而对应落盘文件还留在私有目录里变成孤儿。
    // 改成"超出时明确告知 + 保留文件", 用户至少知道发生了什么、能去相册或目录里找。
    if (history.length > 120) {
      const dropped = history.splice(120);
      const kept = dropped.filter(function (h) { return h && h.savedPath; }).length;
      showToast('历史已达上限 120 条，最早 ' + dropped.length + ' 条已移出列表'
        + (kept ? '（其中 ' + kept + ' 张原图仍保留在保存目录）' : ''), 'warn');
    }
    // safeSetItem 返回 false 表示配额不足 → 优先丢最旧的带内联 b64 的记录, 保住新记录
    if (!safeSetItem('gpt_history', JSON.stringify(history))) {
      const pruned = history.filter(h => h.savedPath || !h.b64);
      const keep = pruned.length ? pruned : history.slice(0, 20);
      if (safeSetItem('gpt_history', JSON.stringify(keep))) {
        showToast('存储空间不足，已自动清理旧记录');
      } else {
        showToast('历史保存失败：存储空间不足', 'error');
      }
    }
  }).catch(function (e) {
    // 必须兜底: 链条上任何一步抛异常都会让 _historyWriteQueue 变成 rejected 状态,
    // 之后所有 .then 都不再执行 —— 表现是"生成成功但历史再也不记录", 极难排查
    try { jsLog('E', 'History', '历史写入失败: ' + (e && e.message)); } catch (_) {}
  });
  // 记录此刻已进历史; 后续落盘失败也不影响它出现在列表里(b64 兜底渲染)
  const queued = _historyWriteQueue;

  // 生成即自动落盘到应用私有目录(免权限, 一直保留; 用户删历史才删) — 异步, 不阻塞 UI
  await autoSaveImage(item);

  // 编辑(图生图)时记录用到的参考原图, 供历史页"对比原图"用(即使参考图之后被删)
  if (item.isEdit && refSnapshots.length && hasNativeBridge() && NativeBridge.saveToPrivateDirAsync) {
    item.refSavedPaths = [];
    for (let i = 0; i < refSnapshots.length; i++) {
      const snap = refSnapshots[i];
      try {
        const refName = 'ref_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '_' + i + '.' +
          (snap.mime === 'image/jpeg' ? 'jpg' : 'png');
        const refPath = await bridgeInvoke('saveToPrivateDirAsync', snap.b64, refName).catch(() => '');
        if (refPath) item.refSavedPaths.push(refPath);
      } catch (e) {}
    }
    if (item.refSavedPaths.length) {
      item.refSavedPath = item.refSavedPaths[0];   // 旧字段保持可用
      state.lastEditRefSavedPath = item.refSavedPath;
    }
  }
  // 落盘成功 → 把 base64 填入读图缓存(生成后切历史页立即显示, 无需重读文件)
  if (item.savedPath && item.b64) {
    _fileImageCacheSet(item.savedPath, 'data:' + (item.mime || ('image/' + (item.format || 'png'))) + ';base64,' + item.b64);
  }
  // 图生图参考原图同样填缓存(供"原图对比"快速显示)
  if (item.refSavedPath && refSnapshot) {
    _fileImageCacheSet(item.refSavedPath, 'data:' + (refSnapshot.mime || 'image/png') + ';base64,' + refSnapshot.b64);
  }
  // 已有落盘文件则不存大 base64(只存路径), 避免 localStorage 超配额。
  // 这里是"就地更新同一条记录": 只改这一条, 不动其它记录, 且同样串到写队列上,
  // 否则并发 n>1 时这里的读-改-写会把别的记录覆盖掉。
  if (item.savedPath || item.refSavedPaths) {
    const hadB64 = !!item.b64;
    if (hadB64) delete item.b64;
    _historyWriteQueue = _historyWriteQueue.then(function () {
      const history = getHistory();
      // 按 id 精确定位: 并发时多条记录 timestamp 相同, 按 timestamp 会改错条目
      const idx = item.id
        ? history.findIndex(h => h.id === item.id)
        : history.findIndex(h => h.timestamp === item.timestamp && !h.id);
      if (idx < 0) return;                     // 已被用户删掉, 不必复活
      history[idx] = item;                     // 用最新字段(含 savedPath)覆盖同一条
      safeSetItem('gpt_history', JSON.stringify(history));
    }).catch(function (e) {
      try { jsLog('E', 'History', '历史回填落盘路径失败: ' + (e && e.message)); } catch (_) {}
    });
  }
  await queued;
  return _historyWriteQueue;
}

function loadHistory() {
  const history = getHistory();
  const grid = document.getElementById('historyGrid');
  const empty = document.getElementById('historyEmpty');
  const count = document.getElementById('historyCount');

  // 搜索 + 模式筛选 (修复: 之前设置了 state 但未生效)
  renderHistoryModelFilter(history);
  let filtered = history;
  if (state.historyFilter) {
    const q = state.historyFilter.toLowerCase();
    filtered = filtered.filter(h => (h.prompt || '').toLowerCase().includes(q));
  }
  if (state.historyModelFilter) filtered = filtered.filter(h => (h.model || '') === state.historyModelFilter);
  if (state.historyModeFilter === 'gen') filtered = filtered.filter(h => !h.isEdit && h.kind !== 'video');
  else if (state.historyModeFilter === 'edit') filtered = filtered.filter(h => h.isEdit && h.kind !== 'video');
  else if (state.historyModeFilter === 'video') filtered = filtered.filter(h => h.kind === 'video');
  // 收藏筛选: 之前收藏了却没有任何入口能筛出来(只能从头翻), 收藏这个动作等于白做
  else if (state.historyModeFilter === 'fav') {
    // 与 toggleFavHistory 用同一个键函数, 否则收藏了却筛不出来(两边各算各的键)
    const favSet = new Set((state.favHistory || []).map(String));
    filtered = filtered.filter(h => favSet.has(String(historyKey(h))));
  }

  // 计数按实际内容类型给, 不要一律说"张图片"
  if (state.historyModeFilter === 'video') {
    count.textContent = filtered.length + ' 段视频';
  } else if (state.historyModeFilter === 'fav') {
    count.textContent = filtered.length + ' 条收藏';
  } else {
    const vidCount = filtered.filter(h => h.kind === 'video').length;
    const imgCount = filtered.length - vidCount;
    count.textContent = vidCount && imgCount
      ? imgCount + ' 张图片 · ' + vidCount + ' 段视频'
      : (vidCount ? vidCount + ' 段视频' : imgCount + ' 张图片');
  }

  if (filtered.length === 0) {
    if (history.length === 0) {
      // 完全没生成过: 显示带引导按钮的全局空状态(#historyEmpty)
      grid.innerHTML = '';
      empty.classList.remove('hidden');
    } else {
      // 有历史但当前筛选无匹配: 只显示筛选空态, 且文案随筛选变化
      empty.classList.add('hidden');
      const modeLabel = { video: '视频', gen: '文生图', edit: '图生图' }[state.historyModeFilter];
      const tip = modeLabel ? ('还没有' + modeLabel + '记录') : (state.historyFilter ? '没有匹配「' + escapeHtml(state.historyFilter) + '」的记录' : '没有符合条件的记录');
      grid.innerHTML = '<div class="history-empty"><span>' + tip + '</span>' +
        (state.historyModeFilter !== 'all' ? '<button class="btn-sm" onclick="setHistoryMode(\'all\')">查看全部</button>' : '') + '</div>';
    }
    return;
  }

  empty.classList.add('hidden');
  // 刷新时复用已有卡片节点: 之前每次 loadHistory 都 innerHTML='' 全量重建, 已经加载好
  // 的缩略图 <img> 被丢弃再重建, 即使缩略图缓存命中也要重新解码绘制 —— 用户看到的是
  // "整页闪一下、图片重新出现"。按 key 复用节点后, 未变化的卡片原地不动。
  const prevNodes = new Map();
  Array.prototype.forEach.call(grid.children, function (el) {
    const k = el.getAttribute && (el.getAttribute('data-id') || el.getAttribute('data-ts'));
    if (k) prevNodes.set(k, el);
  });
  const keepKeys = new Set();

  filtered.forEach((item, idx) => {
    const isVideo = item.kind === 'video';
    // 视频: 有落盘路径优先读本地(防外链过期), 无则用 url; 图片走现有 b64/url
    // 优先走落盘文件懒加载: item.b64 是整张图的 base64, 直接内联进 innerHTML 会让
    // 120 张图在同一帧全部解码常驻(卡顿 + OOM 闪退)
    let src;
    if (isVideo) {
      // 视频必须用落盘的本地文件(外链会过期); 原来有 savedPath 时被置空 → <video src="">
      // 历史里的视频根本播不了。WebView 已开 allowFileAccess, file:// 可以直接加载。
      src = item.savedPath ? ('file://' + item.savedPath) : (item.url || '');
    } else if (item.b64) {
      src = 'data:' + (item.mime || ('image/' + (item.format || 'png'))) + ';base64,' + item.b64;
    } else if (item.savedPath) {
      src = '';          // 图片走懒加载(省内存)
    } else {
      src = item.url || '';
    }
    // 有落盘路径但无 base64(省内存): 从磁盘读(参考 Image Studio, 历史不存大图)
    let pendingRead = false;
    if (!src && !isVideo && item.savedPath && hasNativeBridge() && NativeBridge.readSavedFileAsync) {
      pendingRead = true;   // 只对图片: 视频不走"读成 dataURL"这条路
    }
    if (!src && !pendingRead) return;

    const favKey = historyKey(item);
    const isFav = state.favHistory.includes(favKey);
    // 「更多」按钮原来用星形图标(favIcon): 看上去就是"收藏"按钮, 点下去却弹菜单,
    // 用户以为在取消收藏。改成⋯, 收藏态只用颜色(faved 类)表达。
    const moreIcon = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

    // 卡片图片区按作品真实比例显示: 原来固定 aspect-ratio:1 + object-fit:cover,
    // 3:4 或 16:9 的图会被裁掉大半, 用户在历史里看不到作品全貌。
    // size 形如 "1024x1536"; 解析失败则退回 1:1。
    const _cardRatio = (function () {
      // 图片: size 形如 "1024x1536"; 视频: ratio 形如 "16:9" / "9:16"
      let w = 0, h = 0;
      const m = /^(\d+)\s*[xX*]\s*(\d+)$/.exec(String(item.size || ''));
      if (m) { w = parseInt(m[1], 10); h = parseInt(m[2], 10); }
      if (!w || !h) {
        const v = /^(\d+)\s*[:：]\s*(\d+)$/.exec(String(item.ratio || (item.params && item.params.videoRatio) || ''));
        if (v) { w = parseInt(v[1], 10); h = parseInt(v[2], 10); }
      }
      if (!w || !h) return null;
      // 极端长宽比(全景图/长截图)夹到 1:2.2 ~ 2.2:1, 免得一张图占满整屏
      const r = w / h;
      return Math.min(2.2, Math.max(1 / 2.2, r));
    })();

    const div = document.createElement('div');
    // 内容签名: 决定能否复用旧节点(提示词/收藏/类型/时间任一变化都要重建)
    // 签名必须涵盖所有影响渲染的字段: 漏了 size 时改了比例也不会重建节点,
    // 卡片会一直保持旧宽高比(实测第二步验证时 3:4 的图仍是 1:1)
    const _sig = [item.timestamp, item.id || '', item.prompt || '', item.isEdit ? 1 : 0,
      item.kind || 'image', isFav ? 1 : 0, item.mime || '', item.size || ''].join('|');
    div.className = 'history-item' + (isFav ? ' faved' : '');
    div.setAttribute('data-ts', item.timestamp);
    if (item.id) div.setAttribute('data-id', item.id);
    // 未读到图前不写空 src(空 src 会让浏览器把当前页面 URL 当成图片去加载)
    // 必须转义: src 可能来自 API 返回的 url, 未转义时 url 里的 " 可闭合属性注入 onerror=
    const mediaSrc = escapeHtml(src || '');
    // 结构: 图片区 + 信息条(提示词一行 + 操作一行)。
    // 旧实现把收藏/删除/填入全部浮在图片上并各占一个半透明圆, 一张图被 4 个控件切成碎片,
    // 提示词只能截断成 "Beautiful young wo…"。现在图片干净, 信息条承载全部操作。
    div.innerHTML = `
      <div class="hi-media"${_cardRatio ? ' style="aspect-ratio:' + _cardRatio.toFixed(4) + '"' : ''}>
        ${isVideo ? '<video src="' + mediaSrc + '" controls playsinline preload="metadata"></video>' : '<img' + (mediaSrc ? ' src="' + mediaSrc + '"' : '') + ' alt="" loading="lazy">'}
        <span class="hi-badge ${item.isEdit ? 'edit' : (isVideo ? 'video' : 'gen')}">${isVideo ? '视频' : (item.isEdit ? '图生图' : '文生图')}</span>
        <button class="hi-more ${isFav ? 'faved' : ''}" onclick="event.stopPropagation();openHistoryActions(${JSON.stringify(favKey)})" title="${isFav ? '更多（已收藏）' : '更多'}">${moreIcon}</button>
      </div>
      <div class="hi-info">
        <div class="hi-prompt-row">
          <div class="hi-prompt${item.prompt ? '' : ' empty'}" title="${escapeHtml(item.prompt || '')}">${item.prompt ? escapeHtml(item.prompt) : '(无提示词)'}</div>
          <span class="hi-time">${escapeHtml(fmtCardTime(item.timestamp))}</span>
        </div>
        <div class="hi-actions">
          <button class="hi-reuse" onclick="event.stopPropagation();reuseHistoryItem(${JSON.stringify(favKey)})" title="把提示词/参数/参考图填回生成页">填入</button>
        </div>
      </div>`;
    // 视频封面: 没 poster 时 <video> 显示纯黑, 用户以为生成失败
    if (isVideo && src) {
      const _vd = div.querySelector('video');
      makeVideoPoster(src, function (poster) {
        if (poster && _vd && _vd.isConnected) {
          _vd.poster = poster;
          _vd.setAttribute('preload', 'none');   // 有封面后不必预取, 用户点播放再加载
        }
      });
    }
    // 触屏没有 Shift 键: 用长按(600ms)进入"A/B 左右对比", 单击仍是预览。
    // 原实现只认 e.shiftKey → 手机上该功能完全不可用。
    let _lpTimer = null, _lpFired = false;
    // 卡片里的 <img> 现在显示的是缩略图, 预览/对比需要原图:
    // 优先取读图缓存里的原图; 没有则回退(openPreview 内部会从 savedPath 再读一次)
    const curSrcOf = () => {
      if (item.savedPath) {
        const cached = _fileImageCache.get(item.savedPath);
        if (cached) return cached;
        return '';   // 交给 openPreview 用 savedPath 读原图
      }
      const im = div.querySelector('img');
      return im ? im.src : src;
    };
    div.addEventListener('touchstart', function () {
      _lpFired = false;
      _lpTimer = setTimeout(function () {
        _lpFired = true;
        vibrate(15);
        openHistoryCompare(item, curSrcOf());
      }, 600);
    }, { passive: true });
    const cancelLongPress = function () { if (_lpTimer) { clearTimeout(_lpTimer); _lpTimer = null; } };
    div.addEventListener('touchend', cancelLongPress);
    div.addEventListener('touchmove', cancelLongPress);
    div.addEventListener('touchcancel', cancelLongPress);
    // 右键(桌面)也走对比
    div.addEventListener('contextmenu', function (e) { e.preventDefault(); openHistoryCompare(item, curSrcOf()); });
    div.onclick = (e) => {
      if (_lpFired) { _lpFired = false; return; }   // 长按已处理, 别再弹预览
      if (e.shiftKey) { openHistoryCompare(item, curSrcOf()); return; }
      openPreview(item, curSrcOf());
    };
    // 复用已有节点(见上面 prevNodes): 只对新增/内容变化的卡片重建
    const _key = item.id || String(item.timestamp);
    const _old = prevNodes.get(_key) || prevNodes.get(String(item.timestamp));
    keepKeys.add(_key);
    // 复用前提: 节点内容没变 **且** 它当前还在 grid 里。
    // 删除动画会把节点从 DOM 移除(但对象仍被 prevNodes 持有), 撤销删除时若不校验
    // 就会把一个已摘除的节点 append 回来 —— 实测表现为"撤销后卡片数不对"。
    if (_old && !_old._removing && _old._sig === _sig && _old.parentNode === grid) {
      grid.appendChild(_old);   // 内容没变: 原地移动, 缩略图不重新加载
      return;
    }
    if (_old && _old.parentNode) _old.parentNode.removeChild(_old);
    div._sig = _sig;
    grid.appendChild(div);
    // 落盘历史图(无 b64 缺省内存): 缓存读文件填充
    // 关键: 120 张 × 3MB PNG 全量解码常驻会把 WebView 渲染进程内存打爆(闪退) + 主线程连续 big image decode(卡顿)
    // → 只在进入视口时才读, 且全局最多 3 路并发
    if (pendingRead) {
      const im = div.querySelector('img');
      if (im) {
        lazyLoadImage(div, item.savedPath, im);
      } else {
        // 视频没有 <img>, 用 onLoaded 回调写入 <video>.src, 否则视频历史缩略图永久黑块
        const vd = div.querySelector('video');
        if (vd) lazyLoadImage(div, item.savedPath, null, function (src) { if (src && vd.isConnected) vd.src = src; });
      }
    }
  });
  // 清掉本次筛选里不再存在的旧卡片(删除/筛选变化)
  prevNodes.forEach(function (el, k) {
    if (!keepKeys.has(k) && el.parentNode === grid) grid.removeChild(el);
  });
  renderRefHistory();
}

/** 历史卡片的时间戳文案: 今天显示 HH:MM, 更早显示 MM-DD。
 *  没有它, 同一提示词多次生成的卡片长得一模一样, 用户分不清哪张是哪次。 */
function fmtCardTime(ts) {
  const n = Number(ts);
  if (!n) return '';
  const d = new Date(n);
  if (isNaN(d.getTime())) return '';
  const pad = function (v) { return (v < 10 ? '0' : '') + v; };
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? (pad(d.getHours()) + ':' + pad(d.getMinutes()))
                 : (pad(d.getMonth() + 1) + '-' + pad(d.getDate()));
}

// 视频封面缓存: 历史里的 <video> 只有 preload=metadata, 不设 poster 时显示黑块
const _videoPosterCache = new Map();

/** 从视频头部截一帧做封面(失败返回 null, 保持黑块但不报错) */
function makeVideoPoster(url, cb) {
  if (!url) { cb(null); return; }
  if (_videoPosterCache.has(url)) { cb(_videoPosterCache.get(url)); return; }
  const v = document.createElement('video');
  v.preload = 'auto';
  v.muted = true;
  v.playsInline = true;
  let done = false;
  const finish = function (data) {
    if (done) return;
    done = true;
    try { _videoPosterCache.set(url, data); } catch (e) {}
    if (_videoPosterCache.size > 40) _videoPosterCache.delete(_videoPosterCache.keys().next().value);
    cb(data);
  };
  v.onloadeddata = function () { try { v.currentTime = 0.1; } catch (e) { finish(null); } };
  v.onseeked = function () {
    try {
      const w = 320;
      const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
      const h = Math.max(1, Math.round(w * vh / vw));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(v, 0, 0, w, h);
      finish(c.toDataURL('image/jpeg', 0.82));
    } catch (e) { finish(null); }
  };
  v.onerror = function () { finish(null); };
  // 兜底: 解码卡住(编码不支持/文件损坏)时不要把回调永久挂住
  setTimeout(function () { finish(null); }, 4000);
  v.src = url;
}

// 图片懒加载器: 进入视口 + 全局并发 <=3 才发桥调用
// 120 张 × 3MB PNG 全量解码常驻会把 WebView 渲染进程内存打爆(闪退) + 主线程连续大图解码(卡顿)
const _histImgIO = { active: 0, queue: [], io: null };
// 滚动期间暂停加载: 每张缩略图要读 3MB 盘(约 170ms)再造缩略图, 连续做会把滚动压到 20fps。
// 滚动停止 180ms 后恢复, 用户体验是"滚动顺滑, 停下后图片逐个补齐"。
let _histPumpPaused = false;
let _histScrollTimer = null;
function _watchHistoryScroll() {
  // 历史页与参考图历史页共用同一个懒加载 pump, 两个滚动容器都要暂停,
  // 只绑其中一个等于只修一半(参考图历史页滚动照样每张 300ms 地卡)。
  ['page-history', 'page-refhistory'].forEach(function (id) {
    const box = document.getElementById(id);
    if (!box || box._histBound) return;
    box._histBound = true;
    box.addEventListener('scroll', function () {
      _histPumpPaused = true;
      if (_histScrollTimer) clearTimeout(_histScrollTimer);
      _histScrollTimer = setTimeout(function () {
        _histPumpPaused = false;
        _histPump();
      }, 180);
    }, { passive: true });
  });
}
function _histPump() {
  if (_histPumpPaused) return;
  // 并发 3 -> 2: 每个 job 都是一次大图读盘+解码, 3 个同时收尾会在同一帧堆出长任务
  while (_histImgIO.active < 2 && _histImgIO.queue.length) {
    const job = _histImgIO.queue.shift();
    _histImgIO.active++;
    // 列表批量加载不走 cachedReadFile: 历史最多 120 张 × 3MB 会把 32MB 的原图缓存瞬间冲满,
    // 把预览/对比真正需要的原图挤出去, 导致列表和预览都反复重读盘。
    // 列表只需缩略图, 缩略图有独立的 _refThumbCache(200 条)接管复用。
    // 读不到图时给出明确占位: 文件可能已被系统清理/用户删除。原来静默 return,
    // 卡片会留下一个纯背景色空块, 用户分不清是"还在加载""图丢了"还是"坏了"
    const _markLost = function () {
      if (!job.el.isConnected) return;
      if (job.onLoaded) { try { job.onLoaded(''); } catch (e) {} return; }
      if (job.img && job.img.isConnected) {
        job.img.removeAttribute('src');
        job.img.style.display = 'none';
        // 占位必须放进图片区(.hi-media), 不能挂卡片根节点:
        // 根节点是 column 布局, 占位会被当成第二个区块塞在图片区下面,
        // 把卡片撑高一整块, 徽标也浮在一片空白上。
        job.el.classList.add('is-lost');   // 卡片变矮: 图丢了不该继续占一个正方形
        const host = job.el.querySelector('.hi-media') || job.el;
        if (!host.querySelector('.img-lost')) {
          const ph = document.createElement('div');
          ph.className = 'img-lost';
          ph.textContent = '图已丢失';
          // 给一个直接的清理入口: 否则用户要自己找到这张卡片再点删除
          const clean = document.createElement('button');
          clean.className = 'img-lost-clean';
          clean.textContent = '移除这条';
          clean.onclick = function (e) {
            e.stopPropagation();
            const key = job.el.getAttribute('data-id') || job.el.getAttribute('data-ts');
            if (key) confirmDeleteHistory(key);
          };
          ph.appendChild(clean);
          host.appendChild(ph);
        }
      }
    };
    bridgeInvoke('readSavedFileAsync', job.path).then(function(read) {
      if (!job.el.isConnected) return;
      if (typeof read !== 'string' || !read) { _markLost(); return; }
      // 回调抛错不能让槽位泄漏(否则并发数永久卡死, 之后所有图都不加载)
      try {
        if (job.onLoaded) { job.onLoaded(read || ''); }
        else if (read && job.img && job.img.isConnected) {
          // 历史卡片只需小图: 直接放 3MB 原图会让每张解码后常驻十几 MB 位图
          makeRefThumb(read, 'image/png', function (thumb) {
            if (thumb) _pathThumbSet(job.path, thumb);
            if (job.img && job.img.isConnected) job.img.src = thumb || read;
          });
        }
      } catch (e) { console.error('lazy image paint error', e); }
    }).catch(function() { _markLost(); }).finally(function() {
      _histImgIO.active--;
      _histPump();
    });
  }
}
function _ensureHistObserver() {
  _watchHistoryScroll();
  if (_histImgIO.io) return _histImgIO.io;
  _histImgIO.io = new IntersectionObserver(function(entries) {
    entries.forEach(function(en) {
      if (!en.isIntersecting) return;
      _histImgIO.io.unobserve(en.target);
      const p = en.target.dataset.imgPath;
      if (!p) return;
      const job = { el: en.target, path: p, img: en.target.querySelector('img') };
      if (en.target._onImgLoaded) job.onLoaded = en.target._onImgLoaded;
      _histImgIO.queue.push(job);
      _histPump();
    });
  }, { root: null, rootMargin: '300px' });
  return _histImgIO.io;
}
// onLoaded(read): 自定义渲染回调; 不传则直接填 img.src
function lazyLoadImage(el, path, img, onLoaded) {
  if (!path || !el) return;
  // 只有图片卡片能用缩略图: 视频卡片的 onLoaded 要拿到原图去做封面/播放
  if (!onLoaded && img) {
    const thumb = _pathThumbCache.get(path);
    if (thumb) { img.src = thumb; return; }
  }
  const cached = _fileImageCache.get(path);
  if (cached) { onLoaded ? onLoaded(cached) : (img && (img.src = cached)); return; }
  el.dataset.imgPath = path;
  el._onImgLoaded = onLoaded || null;
  _ensureHistObserver().observe(el);
}

// ===== 参考图历史 (用户管理, 不自动删) =====
function renderRefHistory() {
  const grid = document.getElementById('refHistoryGrid');
  const count = document.getElementById('refHistoryCount');
  if (!grid) return;
  const rh = parseArray('gpt_refHistory').filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; });
  if (count) count.textContent = rh.length + ' 张';
  grid.innerHTML = '';
  // 显示全部(存储上限 MAX_REF_HIST=60): 原来限 20 张是懒加载上线前的保护, 现在有
  // IntersectionObserver 懒加载 + 并发上限 3 + 缩略图缓存, 全部渲染也不会同时解码。
  // 只显示前 20 条会让后 40 条用户既看不到也用不上/删不掉, 而计数却显示"60 张"自相矛盾。
  const manage = !!state.refHistManage;
  const selSet = new Set(state.refHistSel);
  rh.forEach((item, i) => {
    const div = document.createElement('div');
    const path = item && item.savedPath;
    const isSel = manage && selSet.has(path);
    div.className = 'ref-history-item' + (manage ? ' manage' : '') + (isSel ? ' selected' : '');
    // 管理态: 整卡点击切换选中(用 savedPath 作标识 —— 索引会随删除变化)
    if (manage) {
      div.onclick = function () { toggleSelectRefHist(path); };
    }
    const checkHtml = manage ? ('<span class="ref-check">' + (isSel ? '✓' : '') + '</span>') : '';
    // 用 savedPath 作删除标识(不是下标): 下标是渲染时的快照, 而 _refHistoryWriteQueue
    // 可能在这之后 unshift 了新图, 再按下标 splice 就会删掉别的图(实测"删 A 掉 B")。
    const delKey = JSON.stringify(String(path || ''));
    const delHtml = manage ? '' : ('<button class="hi-del" onclick="event.stopPropagation();deleteRefHistoryItem(' + delKey + ')" aria-label="删除参考图">✕</button>');
    const paint = function(src) {
      if (!div.isConnected) return;
      if (!src) {
        div.innerHTML = '<div class="ref-history-placeholder">无图</div>' + checkHtml + delHtml;
        return;
      }
      // 先缩略再进 DOM: 原图 dataURL 有数 MB, 全部渲染会占几十 MB
      makeRefThumb(src, 'image/png', function (thumb) {
        if (!div.isConnected) return;
        div.innerHTML = '<img src="' + escapeHtml(thumb) + '" alt="参考图">' + checkHtml + delHtml;
      });
    };
    div.innerHTML = '<div class="ref-history-placeholder">加载中…</div>' + checkHtml + delHtml;
    grid.appendChild(div);
    if (!path) { paint(''); return; }
    if (hasNativeBridge() && NativeBridge.readSavedFileAsync) {
      lazyLoadImage(div, path, null, paint);
    } else {
      paint('');
    }
  });
  renderRefHistBar();
}

/** 批量管理: 进入/退出、勾选、全选、批量删除 */
function renderRefHistBar() {
  const bar = document.getElementById('refHistBar');
  const btn = document.getElementById('refHistManageBtn');
  const info = document.getElementById('refHistSelInfo');
  const selAll = document.getElementById('refHistSelAll');
  const delSel = document.getElementById('refHistDelSel');
  const manage = !!state.refHistManage;
  if (bar) bar.classList.toggle('hidden', !manage);
  if (btn) btn.textContent = manage ? '完成' : '管理';
  if (!manage) return;
  const total = parseArray('gpt_refHistory').filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; }).length;
  const n = state.refHistSel.length;
  if (info) info.textContent = '已选 ' + n + ' / ' + total + ' 张';
  if (selAll) selAll.textContent = (n > 0 && n >= total) ? '取消全选' : '全选';
  if (delSel) delSel.disabled = n === 0;
}

function toggleRefHistManage() {
  state.refHistManage = !state.refHistManage;
  state.refHistSel = [];
  renderRefHistory();
}

function toggleSelectRefHist(path) {
  if (!path) return;
  const idx = state.refHistSel.indexOf(path);
  if (idx >= 0) state.refHistSel.splice(idx, 1);
  else state.refHistSel.push(path);
  renderRefHistory();
}

function toggleSelectAllRefHist() {
  const all = parseArray('gpt_refHistory')
    .filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; })
    .map(function (x) { return x.savedPath; });
  state.refHistSel = (state.refHistSel.length >= all.length) ? [] : all;
  renderRefHistory();
}

function deleteSelectedRefHistory() {
  const n = state.refHistSel.length;
  if (!n) return;
  showConfirmDialog('删除参考图', '确定删除选中的 ' + n + ' 张参考图？此操作不可撤销。', () => {
    const set = new Set(state.refHistSel);
    const rh = parseArray('gpt_refHistory');
    rh.forEach(function (item) {
      if (!item || !set.has(item.savedPath)) return;
      if (item.savedPath && hasNativeBridge() && NativeBridge.deleteSavedFile) {
        try { NativeBridge.deleteSavedFile(item.savedPath); } catch (e) {}
        invalidateFileCache(item.savedPath);
      }
    });
    const kept = rh.filter(function (item) { return !item || !set.has(item.savedPath); });
    safeSetItem('gpt_refHistory', JSON.stringify(kept));
    state.refHistSel = [];
    renderRefHistory();
    showToast('已删除 ' + n + ' 张参考图');
  });
}

// 待确认删除的参考图: 与历史删除同一套思路 —— 先从列表摘掉, 6 秒后才删文件, 期间可撤销。
// 原来点 ✕ 就立刻删文件, 而参考图最多 60 张、每张都是用户上传/生成的原图, 误触即永久丢失。
let _pendingRefDelete = null;

/**
 * 删除一张参考图历史。
 * @param key savedPath 字符串(新调用); 兼容传数字下标(旧调用/外部脚本)。
 * 必须按 savedPath 定位: 渲染后数组可能被新增/去重 unshift 改变, 按下标会删错条目。
 */
function deleteRefHistoryItem(key) {
  const rh = parseArray('gpt_refHistory').filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; });
  let idx = -1;
  if (typeof key === 'number') {
    idx = key;   // 兼容旧下标调用
  } else {
    const target = String(key || '');
    if (!target) return;
    idx = rh.findIndex(function (x) { return x.savedPath === target; });
  }
  if (idx < 0 || idx >= rh.length) return;
  const item = rh[idx];
  const i = idx;
  rh.splice(idx, 1);
  safeSetItem('gpt_refHistory', JSON.stringify(rh));
  renderRefHistory();
  // 上一笔尚未提交就删下一张 → 立即提交上一笔, 不累积待删项
  if (_pendingRefDelete) {
    clearTimeout(_pendingRefDelete.timer);
    commitFileDelete(_pendingRefDelete.item);
    _pendingRefDelete = null;
  }
  const timer = setTimeout(function () {
    commitFileDelete(item);
    _pendingRefDelete = null;
  }, 6000);
  // 记锚点: 撤销时插回"原前一张"之后, 不依赖会漂移的下标
  const prevItem = i > 0 ? rh[i - 1] : null;
  _pendingRefDelete = { item: item, index: i, prevPath: prevItem ? prevItem.savedPath : null, timer: timer };
  showToast('已删除，点此撤销', 'warn', { label: '撤销', onClick: undoLastRefDelete });
}

function undoLastRefDelete() {
  if (!_pendingRefDelete) return;
  clearTimeout(_pendingRefDelete.timer);
  const item = _pendingRefDelete.item;
  const index = _pendingRefDelete.index;
  const prevPath = _pendingRefDelete.prevPath;
  _pendingRefDelete = null;
  const rh = parseArray('gpt_refHistory');
  // 期间可能又新增/删除了别的, 按下标插回会落到错误位置。
  // 用删除时记录的"原前一张"作锚点: 插回它后面; 锚点已不在(也被删了)时退回原下标。
  let at = -1;
  if (prevPath) {
    const pi = rh.findIndex(function (x) { return x && x.savedPath === prevPath; });
    if (pi >= 0) at = pi + 1;
  }
  if (at < 0) at = Math.max(0, Math.min(index, rh.length));
  rh.splice(at, 0, item);
  safeSetItem('gpt_refHistory', JSON.stringify(rh));
  renderRefHistory();
  showToast('已撤销删除');
}

function clearRefHistory() {
  showConfirmDialog('清空参考图历史', '确定清空全部参考图历史？此操作不可撤销。', () => {
    const rh = parseArray('gpt_refHistory').filter(function (x) { return x && typeof x === 'object' && typeof x.savedPath === 'string'; });
    rh.forEach(function(item) {
      if (item.savedPath && hasNativeBridge() && NativeBridge.deleteSavedFile) {
        try { NativeBridge.deleteSavedFile(item.savedPath); } catch (e) {}
        invalidateFileCache(item.savedPath);
      }
    });
    localStorage.removeItem('gpt_refHistory');
    renderRefHistory();
    showToast('参考图历史已清空');
  });
}

// 确认后删除历史项（防误点）
function confirmDeleteHistory(key) {
  showConfirmDialog('删除历史', '确定删除这条历史记录？此操作不可撤销。', () => {
    deleteHistoryByTs(key);
  });
}

// 按 timestamp 删除历史项 (避免筛选后索引错位)
// 待确认删除的记录: 先从列表里摘掉(UI 立刻响应), 6 秒后才真删文件, 期间可撤销。
// 历史删除会连带删掉落盘文件, 属于不可逆损失 —— 误触一次图就没了。
let _pendingDelete = null;

/** 一条历史记录占用的全部落盘文件: 结果图 + 所有参考原图。
 *  原来只算 refSavedPath 一张 → 多参考图的历史删除后, 其余参考图文件永久留在私有目录。 */
function historyFilePaths(item) {
  if (!item) return [];
  const out = [];
  if (item.savedPath) out.push(item.savedPath);
  if (Array.isArray(item.refSavedPaths)) out.push.apply(out, item.refSavedPaths);
  else if (item.refSavedPath) out.push(item.refSavedPath);
  return out.filter(Boolean);
}

/** 真正删文件(撤销窗口结束后) */
function commitFileDelete(item) {
  if (!item || !hasNativeBridge() || !NativeBridge.deleteSavedFile) return;
  historyFilePaths(item).forEach(function (pth) {
    try { NativeBridge.deleteSavedFile(pth); } catch (e) {}
    invalidateFileCache(pth);
  });
}

function deleteHistoryByTs(key) {
  const history = getHistory();
  // 按 id 精确定位(并发时 timestamp 会撞); 老记录没有 id 才回退 timestamp
  let idx = -1;
  if (typeof key === 'string') idx = history.findIndex(h => h.id === key);
  if (idx < 0) idx = history.findIndex(h => String(h.timestamp) === String(key));
  if (idx < 0) return;
  const item = history[idx];
  history.splice(idx, 1);
  // 同步清掉收藏里的这条(否则收藏列表永远指向已删记录, 且长期占用存储)
  [historyKey(item), item.timestamp].forEach(function (k) {
    const fi = state.favHistory.indexOf(k);
    if (fi >= 0) state.favHistory.splice(fi, 1);
  });
  safeSetItem('gpt_favHistory', JSON.stringify(state.favHistory));
  safeSetItem('gpt_history', JSON.stringify(history));
  animateRemoveHistory(item.id || item.timestamp);
  vibrate(30);
  scheduleFileDelete(item, item.id || item.timestamp);
}

/** 推迟删文件并给一次撤销机会; 期间再删别的 → 上一笔立即提交, 不累积待删项 */
const _revokedPaths = new Set();   // 已通过撤销救回的文件路径(本会话内不再删)

function scheduleFileDelete(item, ts) {
  // 撤销过的记录: 文件已经从待删队列里救回来了, 6s 内再删同一条不能真的把文件删掉,
  // 否则用户"删除→撤销→再删除→撤销"会拿到一条 savedPath 已失效的记录(显示"图已丢失")。
  if (item && item.savedPath && _revokedPaths.has(item.savedPath)) {
    // 只跑 UI 删除(记录已 splice), 不再安排文件删除
    return;
  }
  if (_pendingDelete) {
    clearTimeout(_pendingDelete.timer);
    commitFileDelete(_pendingDelete.item);
    _pendingDelete = null;
  }
  const timer = setTimeout(function () {
    commitFileDelete(item);
    _pendingDelete = null;
  }, 6000);
  _pendingDelete = { item: item, ts: ts, timer: timer };
  showToast('已删除，点此撤销', 'warn', { label: '撤销', onClick: undoLastHistoryDelete });
}

function undoLastHistoryDelete() {
  if (!_pendingDelete) return;
  clearTimeout(_pendingDelete.timer);
  const item = _pendingDelete.item;
  if (item && item.savedPath) _revokedPaths.add(item.savedPath);   // 这条文件不能真的删
  const ts = _pendingDelete.ts;
  _pendingDelete = null;
  const history = getHistory();
  // 极端情况: 期间又从别处恢复了同一条 → 不要插重复。
  // 判重必须认 id: 同毫秒生成的几张图 timestamp 相同, 老记录(无 id)更是直接撞在一起,
  // 用 timestamp 判重会把"另一条同样时间戳的记录"当成自己, 撤销直接失败(实测删了恢复不回来)。
  // 这里比较的是"同一个对象"和id, 而不是时间戳。
  const uniqKey = item.id || null;
  const dup = history.some(function (h) {
    if (uniqKey) return h.id === uniqKey;
    // 老记录没有 id: 只能按对象身份 + 时间戳 + 内容(提示词/落盘路径)判重
    return h === item || (h.timestamp === item.timestamp && h.savedPath === item.savedPath && h.prompt === item.prompt);
  });
  if (dup) return;
  history.push(item);
  history.sort(function (a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
  safeSetItem('gpt_history', JSON.stringify(history));
  loadHistory();
  showToast('已撤销删除');
}

// 删除历史项动画（淡出 + FLIP 平滑重排）
function animateRemoveHistory(ts) {
  const grid = document.getElementById('historyGrid');
  if (!grid) return;
  let el = grid.querySelector('.history-item[data-id="' + cssEsc(ts) + '"]');
  if (!el) el = grid.querySelector('.history-item[data-ts="' + cssEsc(ts) + '"]');
  if (!el) return;
  // FLIP: 记录其它项当前位置
  const others = Array.prototype.slice.call(grid.querySelectorAll('.history-item')).filter(function(x) { return x !== el; });
  // FLIP 用唯一键: 同毫秒记录的 data-ts 相同, 直接用会让所有卡片的旧位置互相覆盖、动画错位
  const domKey = function (x) { return x.getAttribute('data-id') || x.getAttribute('data-ts'); };
  const firstPos = {};
  others.forEach(function(x) { firstPos[domKey(x)] = x.getBoundingClientRect().top; });
  // 标记为"正在移除": 撤销删除会重新 loadHistory, 若此时复用这个节点,
  // 随后这里的 setTimeout 仍会把它从 DOM 里摘掉 → 卡片数少一张(实测撤销后只剩 1 张)。
  el._sig = null;
  el._removing = true;
  // 删除项淡出
  el.style.transition = 'opacity .25s ease, transform .25s ease';
  el.style.opacity = '0';
  el.style.transform = 'scale(.85)';
  // 淡出后移除 + FLIP 补间
  setTimeout(function() {
    const removedTop = el.getBoundingClientRect().top;
    el.remove();
    grid.querySelectorAll('.history-item').forEach(function(x) {
      const oldTop = firstPos[domKey(x)];
      if (oldTop === undefined) return;
      const newTop = x.getBoundingClientRect().top;
      const delta = oldTop - newTop;
      if (Math.abs(delta) < 2) return;
      x.style.transition = 'none';
      x.style.transform = 'translateY(' + delta + 'px)';
      // 强制回流再过渡到原位
      x.getBoundingClientRect();
      x.style.transition = 'transform .25s ease';
      x.style.transform = '';
      setTimeout(function() { x.style.transition = ''; }, 260);
    });
  }, 250);
}

/** 历史记录的对外键: 新记录用 id(并发安全), 老记录没有 id 时回退 timestamp。
 *  收藏/删除/复用/动画全部走这个键 —— 并发生成时多条记录 timestamp 相同,
 *  用 timestamp 会删错/收藏错别人的记录。 */
function historyKey(item) {
  if (!item) return null;
  return item.id || item.timestamp;
}
function findHistoryByKey(key) {
  const history = getHistory();
  if (key === null || key === undefined) return null;
  // id 是字符串(h开头), timestamp 是数字: 两种都能精确匹配
  let item = history.find(h => h.id && h.id === key);
  if (!item) item = history.find(h => String(h.timestamp) === String(key) && !h.id);
  if (!item) item = history.find(h => String(h.timestamp) === String(key));   // 兜底: 老 UI 传 timestamp
  return item || null;
}

// 收藏 / 取消收藏历史图片
function toggleFavHistory(ts) {
  const idx = state.favHistory.indexOf(ts);
  if (idx >= 0) {
    state.favHistory.splice(idx, 1);
    showToast('已取消收藏历史');
  } else {
    state.favHistory.push(ts);
    showToast('已收藏历史，可供 AI 参考');
  }
  safeSetItem('gpt_favHistory', JSON.stringify(state.favHistory));
  loadHistory();
}

// ===== 复用历史项 → 回填生成页(提示词+参数+参考图) =====
async function reuseHistoryItem(key) {
  const item = findHistoryByKey(key);
  if (!item) { showToast('未找到该历史记录', 'error'); return; }
  // 提示词: 记录里没有提示词(老数据/纯图生图)时不要清空用户正在写的内容 ——
  // 原来无条件赋空串, 用户点"填入"反而丢掉自己刚写的提示词。
  const promptInput = document.getElementById('promptInput');
  if (promptInput && item.prompt) {
    promptInput.value = item.prompt;
    const charCount = document.getElementById('charCount');
    if (charCount) charCount.textContent = item.prompt.length;
  }
  // 参数
  if (item.size) state.size = item.size;
  if (item.quality) state.quality = item.quality;
  if (item.format) state.format = item.format;
  if (item.n) state.n = item.n;
  state.seed = item.seed || '';
  state.negativePrompt = item.negativePrompt || '';
  state.style = item.style || '';
  // 高级参数(仅当历史里确实记过才覆盖, 老记录没有这些字段时保持当前值)
  if (item.background !== undefined) state.background = item.background;
  if (item.moderation !== undefined) state.moderation = item.moderation;
  if (item.inputFidelity !== undefined) state.inputFidelity = item.inputFidelity;
  if (item.outputCompression !== undefined) state.outputCompression = item.outputCompression;
  // 视频记录必须先把任务类型切到 video, 否则下面的模型回落会把它换成图像模型
  const wantTask = item.kind === 'video' ? 'video' : 'image';
  if (wantTask !== state.taskType) setTaskType(wantTask, false);
  // 视频参数: 放在 setTaskType 之后写回, 保证先切任务类型再落参数的顺序语义
  // (切类型会重算模型与参数面板)。老记录没有这些字段 → 保持用户当前设置, 不强行覆盖。
  if (item.videoRatio) state.video.ratio = item.videoRatio;
  if (item.videoDuration !== undefined && item.videoDuration !== null && item.videoDuration !== '') {
    state.video.duration = String(item.videoDuration);
  }
  if (item.videoFps !== undefined && item.videoFps !== null && item.videoFps !== '') {
    state.video.fps = String(item.videoFps);
  }
  if (item.model) state.model = item.model;
  // 模型不在当前分类列表里(中转已下架等) → 回落, 避免发给上游报错
  const usable = state.taskType === 'video' ? state.videoModels : state.imageModels;
  if (usable.length && !usable.includes(state.model)) state.model = usable[0];
  // 参考图(图生图时记录 refSavedPaths 多张 / 老记录只有 refSavedPath 单张); mime 从 data URL 头解析
  const refPaths = (item.refSavedPaths && item.refSavedPaths.length)
    ? item.refSavedPaths.slice()
    : (item.refSavedPath ? [item.refSavedPath] : []);
  const newRefs = [];
  for (let i = 0; i < refPaths.length; i++) {
    const dataUrl = await cachedReadFile(refPaths[i]);
    if (!dataUrl) continue;
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl);
    newRefs.push(m ? { b64: m[2], name: 'ref' + (i + 1) + '.' + (m[1] === 'image/jpeg' ? 'jpg' : 'png'), mime: m[1] }
                   : { b64: dataUrl.split(',')[1] || dataUrl, name: 'ref' + (i + 1) + '.png', mime: 'image/png' });
  }
  if (item.isEdit) {
    // 图生图记录: 参考图是这次生成的一部分, 必须跟着复用(读不到就清空并告知原图已丢失,
    // 否则会静默变成纯文生图, 结果完全不是用户预期)。
    // 原来只恢复 refSavedPath 单张 → 用了 3 张参考图的历史, 点"填入"后只剩 1 张, 结果完全不同。
    state.references = sanitizeRefs(newRefs, '历史记录中的参考图');
    if (!state.references.length) {
      showToast('该记录的参考原图已丢失，将按文生图复现', 'warn');
    } else if (refPaths.length > state.references.length) {
      showToast('参考图已恢复 ' + state.references.length + '/' + refPaths.length + ' 张（其余原图已丢失）', 'warn');
    }
  } else if (!state.references.length) {
    // 文生图记录本来就没有参考图 —— 不动用户当前已选的参考图
  } else {
    // 文生图记录 + 用户当前已有参考图: 用户点"填入"多半只想复用提示词/参数,
    // 直接清空会把他辛苦选的图弄丢(原实现就是无条件覆盖)
    showToast('已复用提示词与参数，保留了当前参考图', 'ok');
  }
  state.refImageB64 = state.references.length ? state.references[0].b64 : null;
  state.refImageName = state.references.length ? state.references[0].name : null;
  state.maskB64 = null;   // 蒙版不随历史复用
  renderRefList();
  syncParamControls();
  syncCustomSelect('csModel', 'model', state.model);
  applyModelCapabilities();
  // 参数已写进 state, 但必须落盘: 否则复用完重启 App, 尺寸/格式/模型全部回到旧值,
  // 用户会以为"复用没生效"
  try { saveSettings(); } catch (e) { jsLog('W', 'History', '复用参数落盘失败: ' + (e && e.message)); }
  switchTab('generate');
  showToast('已复用该记录到生成页');
}

function clearHistory() {
  showConfirmDialog('清空历史', '确定清空所有历史记录？此操作不可撤销。', () => {
    // 先删所有落盘文件, 否则清空历史后私有目录里全是孤儿文件(真机上已堆积上百 MB)
    const all = getHistory();
    if (hasNativeBridge() && NativeBridge.deleteSavedFile) {
      all.forEach(function (h) {
        historyFilePaths(h).forEach(function (pth) {
          try { NativeBridge.deleteSavedFile(pth); } catch (e) {}
          invalidateFileCache(pth);
        });
      });
    }
    localStorage.removeItem('gpt_history');
    // 收藏的历史图也一并清空(否则收藏全是失效 ts)
    state.favHistory = [];
    safeSetItem('gpt_favHistory', '[]');
    loadHistory();
    showToast('历史已清空');
  });
}

// ===== 历史左右分屏对比 =====
async function openHistoryCompare(item, src) {
  // src 可能为空(卡片只加载了缩略图): 从落盘路径补读原图
  if (!src && item && item.savedPath) {
    if (item.kind === 'video') { src = item.url || ''; }
    else src = (await cachedReadFile(item.savedPath)) || '';
  }
  if (!src) { showToast('图片尚未加载完成，请稍后重试', 'warn'); return; }
  // 无基准 A 时，设当前图为 A（高亮提示下一张作 B）
  if (!state.historyCompareA) {
    state.historyCompareA = { item, src };
    // 高亮已选的 A 卡片, 让用户知道"已选了一张, 等第二张"
    document.querySelectorAll('.history-item.compare-a').forEach(function (el) { el.classList.remove('compare-a'); });
    let el = item.id ? document.querySelector('.history-item[data-id="' + cssEsc(item.id) + '"]') : null;
    if (!el) el = document.querySelector('.history-item[data-ts="' + cssEsc(item.timestamp) + '"]');
    if (el) el.classList.add('compare-a');
    showToast('已选 A，再长按另一张图进行对比');
    return;
  }
  // 有基准 A → 当前图为 B，打开对比
  const a = state.historyCompareA;
  state.historyCompareA = null;
  document.querySelectorAll('.history-item.compare-a').forEach(function (el) { el.classList.remove('compare-a'); });
  const imgA = document.getElementById('compareImgA');
  const imgB = document.getElementById('compareImgB');
  imgA.src = a.src;
  imgB.src = src;
  const prompt = document.getElementById('comparePrompt');
  prompt.textContent = 'A: ' + (a.item.revisedPrompt || a.item.prompt) + '\nB: ' + (item.revisedPrompt || item.prompt);
  document.getElementById('compareModal').classList.remove('hidden');
  initCompareDrag();
}

// ===== 生成图 vs 参考原图 分屏对比查看 =====
async function openRefCompare(btnOrSrc) {
  const genSrc = typeof btnOrSrc === 'string' ? btnOrSrc : (btnOrSrc && btnOrSrc.dataset.src);
  if (!genSrc) { showToast('无图片可对比', 'error'); return; }
  // 参考原图: 优先用"本张生成图对应的参考图"(生成时记录的路径)
  let refUrl = null;
  const btnRef = (typeof btnOrSrc !== 'string') && btnOrSrc.dataset.ref;
  if (btnRef && hasNativeBridge()) {
    // 异步 + 缓存读, 避免同步 3MB 阻塞
    refUrl = (await cachedReadFile(btnRef)) || null;
  }
  if (!refUrl && state.references.length && state.references[0] && state.references[0].b64) {
    const r = state.references[0];
    refUrl = 'data:' + (r.mime || 'image/png') + ';base64,' + r.b64;
  } else if (!refUrl && state.previewItem && state.previewItem.refSavedPath && hasNativeBridge()) {
    refUrl = (await cachedReadFile(state.previewItem.refSavedPath)) || null;
  }
  // 兜底: 用最近上传的参考图(参考图历史)
  if (!refUrl) {
    try {
      const rh = parseArray('gpt_refHistory');
      if (rh.length && rh[0].savedPath && hasNativeBridge()) {
        refUrl = (await cachedReadFile(rh[0].savedPath)) || null;
      }
    } catch (e) {}
  }
  if (!refUrl) { showToast('请先上传参考原图', 'error'); return; }
  const imgA = document.getElementById('compareImgA');
  const imgB = document.getElementById('compareImgB');
  imgA.src = refUrl;   // A = 参考原图
  imgB.src = genSrc;   // B = 生成图
  const prompt = document.getElementById('comparePrompt');
  prompt.textContent = '拖动分割线对比：线左边为参考原图，线右边为生成图';
  document.getElementById('compareModal').classList.remove('hidden');
  initCompareDrag();
}

function closeHistoryCompare(e) {
  if (e && e.target !== document.getElementById('compareModal')) return;
  document.getElementById('compareModal').classList.add('hidden');
  state.historyCompareA = null;
  // 对比可能由预览页进入(openRefComparePreview 临时保留了 previewItem), 关闭时一并释放
  state.previewItem = null;
}

// 对比分割条拖拽
function initCompareDrag() {
  const stage = document.getElementById('compareStage');
  const divider = document.getElementById('compareDivider');
  const overlay = document.getElementById('compareImgB');
  if (!stage || !divider || !overlay) return;
  let dragging = false;
  const move = (clientX) => {
    const rect = stage.getBoundingClientRect();
    let pct = ((clientX - rect.left) / rect.width) * 100;
    pct = Math.max(3, Math.min(97, pct));
    overlay.style.clipPath = 'inset(0 0 0 ' + pct + '%)';
    divider.style.left = pct + '%';
  };
  divider.onpointerdown = (e) => {
    dragging = true;
    e.preventDefault();
    try { divider.setPointerCapture(e.pointerId); } catch (err) {}
  };
  divider.onpointermove = (e) => { if (dragging) move(e.clientX); };
  divider.onpointerup = (e) => { dragging = false; try { divider.releasePointerCapture(e.pointerId); } catch (err) {} };
  divider.onpointercancel = () => { dragging = false; };
  // 重置为初始(分割线中间)
  overlay.style.clipPath = 'inset(0 0 0 50%)';
  divider.style.left = '50%';
}

// ===== 预览 =====
async function openPreview(item, src) {
  state.previewItem = item;
  const img = document.getElementById('previewImage');
  const vid = document.getElementById('previewVideo');
  // 兜底: 未带 src(异步读图未完成)时从落盘路径读, 保证预览能显示
  if (!src && item && item.savedPath && hasNativeBridge() && NativeBridge.readSavedFileAsync) {
    src = await cachedReadFile(item.savedPath);
  }
  const isVideo = !!item && item.kind === 'video';
  if (vid) { vid.src = src || ''; vid.classList.toggle('hidden', !isVideo); }
  if (img) { img.src = src || ''; img.classList.toggle('hidden', isVideo); }
  // 文生图无参考原图 → 隐藏 完善/对比 按钮
  const isEdit = !!item.isEdit;
  const rp = document.getElementById('refinePreviewBtn');
  const rc = document.getElementById('refComparePreviewBtn');
  if (rp) rp.classList.toggle('hidden', !isEdit);
  if (rc) rc.classList.toggle('hidden', !isEdit);
  document.getElementById('previewModal').classList.remove('hidden');
  vibrate(20);
}

function closePreview(e) {
  if (e && e.target !== document.getElementById('previewModal')) return;
  const modal = document.getElementById('previewModal');
  if (!modal) return;
  modal.classList.add('hidden');
  // 关闭时必须暂停视频: 否则 <video> 在后台继续解码播放, 持续耗电/发热
  const vid = document.getElementById('previewVideo');
  if (vid) {
    try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch (err) {}
  }
  state.previewItem = null;
}

function copyImageFromPreview() {
  const img = document.getElementById('previewImage');
  const vid = document.getElementById('previewVideo');
  const isVideo = vid && !vid.classList.contains('hidden');
  if (isVideo) { showToast('视频暂不支持复制', 'error'); return; }
  const src = img && img.src;
  if (!src) { showToast('无图片可复制', 'error'); return; }
  copyImageSrc(src);
}

function copyPromptFromPreview() {
  if (!state.previewItem) return;
  const text = state.previewItem.revisedPrompt || state.previewItem.prompt;
  // 空提示词时原来会"复制成功"地复制一个空串, 用户以为拿到了内容
  if (!text || !String(text).trim()) { showToast('这条记录没有提示词', 'warn'); return; }
  copyText(text).then(function(ok) {
    showToast(ok ? '提示词已复制' : '复制失败', ok ? 'ok' : 'error');
  });
}

async function savePreviewImage() {
  if (!state.previewItem) return;
  const item = state.previewItem;
  let src = item.b64 ? (`data:${item.mime || ('image/' + (item.format || 'png'))};base64,${item.b64}`) : item.url;
  if (!src && item.savedPath && hasNativeBridge()) {
    src = (await cachedReadFile(item.savedPath)) || '';   // 异步读, 不阻塞 JS 线程
  }
  if (src) {
    if (item.kind === 'video') {
      // 视频预览保存: 直接下载 url(相册)
      const vname = 'GPTImage_' + (item.timestamp || Date.now()) + '.mp4';
      saveVideoToGalleryAsync(src, vname).then(function (ok) {
        showToast(ok ? '视频已保存到相册' : '保存到相册失败', ok ? 'ok' : 'error');
      });
    } else {
      // 只传时间戳(纯数字), 扩展名由 saveResultImage 统一生成, 避免 .xxx.png.png
      saveResultImage(src, item.timestamp);
    }
  }
}

// 从预览进入画布编辑
function openPreviewEditor() {
  const img = document.getElementById('previewImage');
  const src = img && img.src;
  if (!src) { showToast('无图片可编辑', 'error'); return; }
  const item = state.previewItem;
  closePreview();
  openEditor(src, item ? (item.prompt || '') : '');
}

// ===== 通用对话框（替代原生 prompt/confirm）=====
let _dialogCb = null;

/** 输入对话框本体。
 *  opts.onCancel: 用户点取消/返回键关掉时调用(用来回滚调用方临时改动)
 *  opts.keepOpen: 回调执行后不自动关闭(调用方要在对话框之上再弹一层, 例如模型抽屉) */
function showInputDialog(title, defaultValue, placeholder, onOk, multiline, opts) {
  const mask = document.getElementById('dialog');
  const input = document.getElementById('dialogInput');
  const textarea = document.getElementById('dialogTextarea');
  document.getElementById('dialogTitle').textContent = title;
  mask.dataset.mode = 'input';
  if (multiline) {
    input.classList.add('hidden');
    textarea.classList.remove('hidden');
    textarea.value = defaultValue || '';
    textarea.placeholder = placeholder || '请输入';
  } else {
    textarea.classList.add('hidden');
    input.classList.remove('hidden');
    input.value = defaultValue || '';
    input.placeholder = placeholder || '请输入';
  }
  _dialogCb = { type: 'input', onOk, multiline, onCancel: opts && opts.onCancel, keepOpen: !!(opts && opts.keepOpen) };
  mask.classList.remove('hidden');
  setTimeout(() => {
    const el = multiline ? textarea : input;
    el.focus(); el.select();
  }, 50);
}

/** 关掉输入对话框但不触发取消回滚(抽屉里选完模型后用这个收尾)。
 *  直接 hide 而不是走 dialogCancel: 后者会调用 onCancel 把刚提交的值回滚掉。 */
function closeInputDialog() {
  _dialogCb = null;
  closeDialog();
}

/** 整个设置项编辑结束(选完模型 / 抽屉被关掉)后的收尾: 关闭编辑对话框 */
function endEditDialog() { closeInputDialog(); }

/** 设置项编辑的标准流程: 输入框 → 改完自动探测模型 → 在探测结果里选。
 *
 *  原来 LLM/视觉模型的编辑是"填完就关, 什么都不发生": 不重新探测、不展示结果,
 *  用户不知道值有没有存进去, 也不知道这个 Key 能不能用。
 *  这里把三步串起来, 并且用 keepOpen 让抽屉能盖在对话框之上 ——
 *  抽屉会自动聚焦搜索框, 没选模型就关掉时, 底下的对话框原样还在。
 *
 *  取消一律回滚到打开前的值: 半保存的配置最容易造成"明明是错的却怎么都改不掉"。 */
function runEditDialog(title, curValue, placeholder, commit) {
  const before = curValue || '';
  let committed = false;
  showInputDialog(title, before, placeholder, function (v) {
    const val = (v === null || v === undefined) ? '' : String(v).trim();
    commit(val);
    committed = true;
  }, false, {
    keepOpen: true,
    onCancel: function () { if (!committed) commit(before); },
  });
}

function showConfirmDialog(title, msg, onOk) {
  const mask = document.getElementById('dialog');
  document.getElementById('dialogConfirmTitle').textContent = title;
  document.getElementById('dialogMsg').textContent = msg;
  mask.dataset.mode = 'confirm';
  _dialogCb = { type: 'confirm', onOk };
  mask.classList.remove('hidden');
}
// 选项对话框: 弹出一组选项让用户选(用于"编辑反推要求"选择类型等)
function showOptionDialog(title, options, onSelect) {
  const mask = document.getElementById('dialog');
  document.getElementById('selectTitle').textContent = title;
  const box = document.getElementById('selectOptions');
  box.innerHTML = '';
  (options || []).forEach(function(opt) {
    const b = document.createElement('button');
    b.className = 'select-option';
    b.innerHTML = '<span class="select-option-label">' + escapeHtml(opt.label) + '</span>' +
      (opt.hint ? '<span class="select-option-hint">' + escapeHtml(opt.hint) + '</span>' : '');
    b.onclick = function() {
      const val = opt.val;
      dialogCancel();
      onSelect && onSelect(val);
    };
    box.appendChild(b);
  });
  mask.dataset.mode = 'select';
  _dialogCb = { type: 'select' };
  mask.classList.remove('hidden');
}

function dialogOk() {
  if (!_dialogCb) return;
  const cb = _dialogCb;
  if (cb.type === 'form') {
    // 校验必须在关闭对话框之前: 原实现在校验前就 closeDialog + 清空 _dialogCb,
    // 校验失败时对话框已关闭、用户填的主题/分类/数量全丢
    const topic = document.getElementById('dfTopic').value.trim();
    const cat = document.getElementById('dfCat').value;
    const n = parseInt(document.getElementById('dfCount').value, 10);
    if (!n || n < 1 || n > 20) { showToast('数量需为 1-20', 'error'); return; }
    _dialogCb = null;
    closeDialog();
    doAiGenerate(topic || '元气可爱甜美少女', cat, n);
    return;
  }
  if (cb.type === 'edit') {
    // 编辑焚决单窗口: 名称 + 内容(同样先校验再关闭)
    const name = document.getElementById('efName').value.trim();
    const prompt = document.getElementById('efPrompt').value.trim();
    if (!prompt) { showToast('内容不能为空', 'error'); return; }
    // 先把改动落到副本上写盘, 成功才关闭对话框并提交:
    // 原实现先 closeDialog() 再写, 配额满时编辑内容随对话框一起消失, 而且照样弹"已更新"
    const oldName = cb.p.name, oldPrompt = cb.p.prompt;
    if (name) cb.p.name = name;
    cb.p.prompt = prompt;
    if (!safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts))) {
      cb.p.name = oldName;
      cb.p.prompt = oldPrompt;   // 回滚内存, 保持与存储一致
      showToast('保存失败：存储空间不足，编辑内容未提交', 'error');
      return;                    // 不关闭对话框, 用户可以直接重试/精简内容
    }
    _dialogCb = null;
    closeDialog();
    renderPrompts();
    showToast('焚决已更新');
    return;
  }
  if (cb.type === 'input') {
    const el = cb.multiline ? document.getElementById('dialogTextarea') : document.getElementById('dialogInput');
    if (cb.keepOpen) {
      // 保持对话框开着: 调用方要在这层之上再弹模型抽屉。
      // 回调仍要执行完再判定 —— 回调里如果直接关掉了对话框(选完即完成), 这里不重复处理。
      try { cb.onOk(el.value); } catch (err) { jsLog('E', 'Dialog', '确认回调失败: ' + formatErr(err)); }
      return;
    }
    cb.onOk(el.value);
    return;
  }
  cb.onOk();
}

function dialogCancel() {
  const cb = _dialogCb;
  _dialogCb = null;
  closeDialog();
  // 取消必须通知调用方回滚: 否则半保存的临时值会留在 state 里(下次点开看到的是错的)
  if (cb && typeof cb.onCancel === 'function') {
    try { cb.onCancel(); } catch (e) { jsLog('E', 'Dialog', '取消回调失败: ' + formatErr(e)); }
  }
}

function closeDialog() {
  document.getElementById('dialog').classList.add('hidden');
}

// ===== 工具函数 =====
// JS 日志: 双通道 (DebugServer Logger + logcat console)，确保任何环境可见
function jsLog(level, tag, msg) {
  if (level === 'E') console.error('[' + tag + ']', msg);
  else if (level === 'W') console.warn('[' + tag + ']', msg);
  else console.log('[' + tag + ']', msg);
  if (hasNativeBridge() && NativeBridge.log) {
    try { NativeBridge.log(level, tag, String(msg)); } catch (e) {}
  }
}

/**
 * @param {string} msg 文案
 * @param {string} [type] ok/warn/error
 * @param {Function|{label:string,onClick:Function}} [action] 可选动作(如"撤销"),
 *        给了就允许点击 toast 触发; 没给则保持 pointer-events:none 不拦截触摸
 */
function showToast(msg, type = 'ok', action) {
  const el = document.getElementById('toast');
  if (!el) return;   // DOM 未就绪(极早期调用)时不要抛错
  el.textContent = msg;
  el.className = 'toast ' + type;
  // 单行短消息居中(对称好看); 多行长错误左对齐(可读)
  if (String(msg || '').length <= 24 && String(msg || '').indexOf('\n') < 0) {
    el.classList.add('toast-brief');
  }
  el.classList.remove('hidden');
  clearTimeout(el._timer);
  // 长消息给更长的停留时间(错误详情动辄两三行, 2.5s 读不完)
  let ms = Math.min(6000, 2500 + Math.max(0, String(msg || '').length - 20) * 40);
  const act = (typeof action === 'function') ? { label: '', onClick: action } : action;
  if (act && typeof act.onClick === 'function') {
    el.classList.add('toast-action');
    el.onclick = function () {
      clearTimeout(el._timer);
      el.classList.add('hidden');
      el.onclick = null;
      try { act.onClick(); } catch (e) { jsLog('E', 'Toast', '动作失败: ' + e.message); }
    };
    ms = Math.max(ms, 6000);   // 需要用户反应的提示至少留 6s
  } else {
    el.classList.remove('toast-action');
    el.onclick = null;
  }
  el._timer = setTimeout(function () {
    el.classList.add('hidden');
    el.onclick = null;
  }, ms);
}

function vibrate(ms = 50) {
  if (hasNativeBridge()) {
    NativeBridge.vibrate(ms);
  } else if (navigator.vibrate) {
    navigator.vibrate(ms);
  }
}

// 纯字符串替换, 不创建 DOM 节点(焚决/历史渲染每页调用上千次, createElement 会明显拖慢主线程)
const _HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** CSS 属性选择器里的值必须转义: id 来自导入的历史文件, 含 \" 时
 *  `querySelector('[data-id="a\"b"]')` 会直接抛 SyntaxError, 删除动画/A-B 高亮全部失效。 */
function cssEsc(v) {
  return String(v == null ? '' : v).replace(/[\\"']/g, function (c) { return '\\' + c; });
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function(c) { return _HTML_ESC[c]; });
}

// ===== 软键盘避让 =====
// edge-to-edge + adjustResize 失效: 键盘会直接盖住获焦输入框, 需要自己把输入框滚进可见区。
// 原生注入 --ime-bottom(键盘高度, CSS px), 这里据此把输入框下方留出足够空间。
(function initImeAvoid() {
  function adjust(el) {
    if (!el) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const ime = Math.max(0, vv.height > 0 ? (window.innerHeight - vv.height - vv.offsetTop) : 0);
    // 键盘占用高度 > 80px 视为已弹出: 给 #content 留出底部空间, 避免最后一条内容被盖住
    document.body.classList.toggle('ime-open', ime > 80);
    // 用可视区底部与输入框底部的差值判断是否被遮住
    const rect = el.getBoundingClientRect();
    const overlap = rect.bottom - (vv.offsetTop + vv.height) + 24;
    if (overlap > 0) {
      window.scrollBy({ top: overlap, behavior: 'smooth' });
    }
  }
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !/^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    setTimeout(() => adjust(t), 320); // 等键盘动画
  });
  if (window.visualViewport) {
    // 键盘弹出/收起时 resize 会连续触发几十次; 多次 smooth scrollBy 会互相打断导致跳错位置,
    // 用 rAF 合并成一帧一次
    let _rafId = 0;
    window.visualViewport.addEventListener('resize', () => {
      // 键盘收起时也要把标记清掉, 否则底部会一直留一块空白
      const _vv = window.visualViewport;
      const _ime = Math.max(0, _vv && _vv.height > 0 ? (window.innerHeight - _vv.height - _vv.offsetTop) : 0);
      if (_ime <= 80) document.body.classList.remove('ime-open');
      if (_rafId) return;
      _rafId = requestAnimationFrame(function () {
        _rafId = 0;
        const t = document.activeElement;
        if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName)) adjust(t);
      });
    });
  }
})();

// ===== 返回键: 由原生 OnBackPressedDispatcher 调用, 返回 true 表示已消费 =====
// 层级从高到低: 模型抽屉 → 画布 → 对话框 → 预览 → 对比 → 非生成页(回生成页) → 退出
window.handleBackPress = function () {
  // 我加的面板(来源选择/图片网格/历史操作/焚决更多)必须最先关闭:
  // 原来漏了这一层, 按返回键会直接切回生成页, 而面板还浮在上面。
  if (typeof _reusePickerEl !== 'undefined' && _reusePickerEl) {
    closeReusePicker(); return true;
  }
  if (typeof _peekMask !== 'undefined' && _peekMask) {
    _peekMask.remove(); _peekMask = null; return true;
  }
  if (typeof _modelSheet !== 'undefined' && _modelSheet && _modelSheet.classList.contains('open')) {
    closeModelSheet(); return true;
  }
  if (typeof CanvasEditor !== 'undefined' && typeof CanvasEditor.isOpen === 'function' && CanvasEditor.isOpen()) {
    CanvasEditor.close(); return true;
  }
  var dlg = document.getElementById('dialog');
  if (dlg && !dlg.classList.contains('hidden')) { if (typeof dialogCancel === 'function') dialogCancel(); else dlg.classList.add('hidden'); return true; }
  var pm = document.getElementById('previewModal');
  if (pm && !pm.classList.contains('hidden')) { closePreview(); return true; }
  var cm = document.getElementById('compareModal');
  if (cm && !cm.classList.contains('hidden')) { closeHistoryCompare(); return true; }
  // 子页面 → 回到生成页
  var active = document.querySelector('.tab-page.active');
  if (active && active.id !== 'page-generate') { switchTab('generate'); return true; }
  return false; // 交给系统(退出)
};

// ===== 键盘快捷键 =====
document.addEventListener('keydown', (e) => {
  // Enter to generate (Cmd/Ctrl + Enter)
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    generate();
  }
  // 对话框内 Enter 提交: 单行输入框/表单字段里回车应该等同点「确定」
  // (textarea 里 Enter 是换行, 不拦截)
  if (e.key === 'Enter' && !e.shiftKey) {
    const dlgEl = document.getElementById('dialog');
    if (dlgEl && !dlgEl.classList.contains('hidden')) {
      const t = e.target;
      const isMultiline = t && t.tagName === 'TEXTAREA';
      if (!isMultiline) { e.preventDefault(); dialogOk(); return; }
    }
  }
  // Escape to close preview / dialog / compare
  if (e.key === 'Escape') {
    const dlg = document.getElementById('dialog');
    const cmp = document.getElementById('compareModal');
    if (dlg && !dlg.classList.contains('hidden')) {
      dialogCancel();
    } else if (cmp && !cmp.classList.contains('hidden')) {
      closeHistoryCompare();
    } else {
      closePreview();
    }
  }
});

// ===== 提示词字符计数 =====
function initCharCount() {
  const el = document.getElementById('promptInput');
  if (!el) return;
  if (!document.getElementById('charCount')) return;
  el.addEventListener('input', () => {
    document.getElementById('charCount').textContent = el.value.length;
  });
}

// ===== 历史搜索 =====
function initHistorySearch() {
  const searchEl = document.getElementById('historySearch');
  if (!searchEl) return;
  // 必须防抖: loadHistory 会清空并重建整个网格, 每张图还要重新读文件/解码缩略图。
  // 原来每次 input(每敲一个字)都全量重建, 快速输入时明显卡顿。
  let timer = null;
  searchEl.addEventListener('input', (e) => {
    state.historyFilter = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(loadHistory, 180);
  });
  // 失焦/回车立即生效, 不让用户觉得"输入了没反应"
  const flush = function () { clearTimeout(timer); loadHistory(); };
  searchEl.addEventListener('change', flush);
  searchEl.addEventListener('blur', flush);
}

// ===== 剪贴板粘贴参考图 (Ctrl+V) =====
document.addEventListener('paste', (e) => {
  // 粘贴图片时作为参考图（且焦点不在文本输入框，避免误触发）
  const active = document.activeElement;
  const inInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
  if (inInput) return;
  pasteRefFromClipboard(e);
});

// ===== 工作区 (Workspace) =====
function workspaceSnapshot() {
  const promptInput = document.getElementById('promptInput');
  // 参数部分直接复用 snapshotGenParams(): 它由 GEN_PARAM_KEYS / VIDEO_PARAM_MAP 派生,
  // 新增参数不会在这里漏掉(历史上正是这里漏了 6 组参数)
  return Object.assign({
    prompt: promptInput ? promptInput.value : '',
    // 任务类型是工作区的核心语义(一个工作区做图、另一个做视频)
    taskType: state.taskType,
    // 蒙版不进快照(它是画板编辑的临时产物), 但应用时要显式清掉, 否则会污染新工作区
    references: state.references.slice(),
  }, snapshotGenParams());
}

function workspaceApply(snap) {
  const promptInput = document.getElementById('promptInput');
  const charCount = document.getElementById('charCount');
  if (promptInput) promptInput.value = snap.prompt || '';
  if (charCount) charCount.textContent = (snap.prompt || '').length;
  // 任务类型先切(它会触发模型合法回落), 之后由 applyGenParams 写回快照里的模型
  if (snap.taskType && snap.taskType !== state.taskType) setTaskType(snap.taskType, false);
  applyGenParams(snap);   // 参数清单见 GEN_PARAM_KEYS / VIDEO_PARAM_MAP
  state.references = (snap.references || []).slice();
  state.refImageB64 = state.references.length ? state.references[0].b64 : null;
  state.refImageName = state.references.length ? state.references[0].name : null;
  // 画板蒙版属于上一个工作区的一次性编辑状态, 切换工作区必须清掉(否则新图被局部编辑)
  state.maskB64 = null;
  state.refineSelected = [];
  state.lastGeneratePrompt = '';
  state.lastEditRefSavedPath = null;
  // 模型可能不在当前分类列表里 → 回落, 避免发给上游报错
  ensureModelUsable();
  syncCustomSelect('csModel', 'model', state.model);
  applyModelCapabilities();
  renderRefList();
  syncParamControls();
}

function syncParamControls() {
  document.querySelectorAll('.size-btn').forEach(function(b) { b.classList.toggle('active', b.dataset.size === state.size); });
  document.querySelectorAll('#qualityGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.quality); });
  document.querySelectorAll('#formatGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.format); });
  document.querySelectorAll('#nGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === String(state.n)); });
  document.querySelectorAll('#styleGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.style); });
  var seedEl = document.getElementById('seedInput');
  var negEl = document.getElementById('negPromptInput');
  if (seedEl) seedEl.value = state.seed;
  if (negEl) negEl.value = state.negativePrompt;
  // 高级参数(能力驱动可见的那几项): 复用历史/预设后要高亮到正确选项
  document.querySelectorAll('#bgGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.background); });
  document.querySelectorAll('#modGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.moderation); });
  document.querySelectorAll('#fidGroup .pill').forEach(function(p) { p.classList.toggle('active', p.dataset.val === state.inputFidelity); });
  var compEl = document.getElementById('compressionInput');
  if (compEl) compEl.value = state.outputCompression || '';
}

// 渲染工作区标签栏
function renderWsBar() {
  const list = document.getElementById('wsList');
  if (!list) return;
  // 必须始终显示: 原实现"只有 1 个工作区时隐藏", 而新建工作区的「+」就在这条栏里 →
  // 首次用户永远看不到入口, 工作区功能实际上无法启用
  const bar = document.getElementById('wsBar');
  if (bar) {
    bar.style.display = 'flex';
    bar.classList.toggle('ws-bar-single', state.workspaces.length <= 1);
  }
  list.innerHTML = '';
  state.workspaces.forEach(function(w, i) {
    const tab = document.createElement('button');
    tab.className = 'ws-tab' + (w.id === state.activeWorkspaceId ? ' active' : '');
    tab.innerHTML = '<span>' + escapeHtml(w.name) + '</span>'
      + (state.workspaces.length > 1 ? '<span class="ws-close" title="关闭">✕</span>' : '');
    tab.onclick = function(e) {
      if (e.target.classList.contains('ws-close')) { closeWorkspace(w.id); return; }
      switchWorkspace(w.id);
    };
    list.appendChild(tab);
  });
}

// 切换工作区
function switchWorkspace(id) {
  if (id === state.activeWorkspaceId) return;
  // 保存当前到旧工作区
  const cur = state.workspaces.find(function(w) { return w.id === state.activeWorkspaceId; });
  if (cur) cur.snapshot = workspaceSnapshot();
  // 切换到新工作区
  state.activeWorkspaceId = id;
  const next = state.workspaces.find(function(w) { return w.id === id; });
  if (next) workspaceApply(next.snapshot || {});
  safeSetItem('gpt_workspaces', JSON.stringify(state.workspaces));
  safeSetItem('gpt_activeWorkspace', id);
  renderWsBar();
}

// 新建工作区
function addWorkspace() {
  // 保存当前
  const cur = state.workspaces.find(function(w) { return w.id === state.activeWorkspaceId; });
  if (cur) cur.snapshot = workspaceSnapshot();
  const id = 'w' + Date.now();
  state.workspaces.push({ id: id, name: '工作区 ' + state.workspaces.length, snapshot: null });
  state.activeWorkspaceId = id;
  workspaceApply({
    prompt: '', size: '1024x1024', quality: 'medium', format: 'png', n: 1,
    seed: '', negativePrompt: '', style: '', references: [],
  });
  safeSetItem('gpt_workspaces', JSON.stringify(state.workspaces));
  safeSetItem('gpt_activeWorkspace', id);
  renderWsBar();
  showToast('已新建工作区');
}

// 关闭工作区
function closeWorkspace(id) {
  if (state.workspaces.length <= 1) { showToast('至少保留一个工作区', 'error'); return; }
  const idx = state.workspaces.findIndex(function(w) { return w.id === id; });
  if (idx < 0) return;
  state.workspaces.splice(idx, 1);
  if (state.activeWorkspaceId === id) {
    state.activeWorkspaceId = state.workspaces[Math.max(0, idx - 1)].id;
    const next = state.workspaces.find(function(w) { return w.id === state.activeWorkspaceId; });
    if (next) workspaceApply(next.snapshot || {});
  }
  safeSetItem('gpt_workspaces', JSON.stringify(state.workspaces));
  safeSetItem('gpt_activeWorkspace', state.activeWorkspaceId);
  renderWsBar();
}

// ===== 焚决库 (AI 生图提示词) =====
const PROMPT_CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'reality', label: '现实' },
  { key: 'anime', label: '二次元' },
  { key: 'illustration', label: '插画' },
  { key: 'landscape', label: '风景' },
  { key: 'sci-fi', label: '科幻' },
  { key: 'portrait', label: '人物' },
  { key: 'photo', label: '摄影' },
  { key: 'design', label: '设计' },
  { key: 'convert', label: '图生图转换' },
];

/** 焚决 id 会拼进 onclick="xxx('${id}')" 内联事件: 只允许安全字符, 否则 ' " ) ; 可注入任意脚本 */
const SAFE_PROMPT_ID = /^[A-Za-z0-9_-]{1,64}$/;
function safePromptId(v) { return typeof v === 'string' && SAFE_PROMPT_ID.test(v); }

function getAllPresets() {
  return state.presetPrompts;
}

// 从 NativeBridge 加载预设焚决数据 (fenjue.json, 不硬编码)
// 焚决预设(150KB JSON)同步读取耗时 40-100ms: 只在首次进入焚决页时加载,
// 不要放在 DOMContentLoaded 关键路径上拖慢首屏
let _presetPromptsLoaded = false;
function loadPresetPrompts() {
  if (_presetPromptsLoaded) return;
  // 注意: 标志位只在【成功】时置位。原来在 try 开头就置 true, 一旦读取/解析失败,
  // 预设库会永久显示为空(后续每次调用都因标志已置而直接 return), 与模型列表是同一类坑
  try {
    if (typeof NativeBridge !== 'undefined' && NativeBridge.loadFenjuePresets) {
      const raw = NativeBridge.loadFenjuePresets();
      const data = JSON.parse(raw || '[]');
      state.presetPrompts = Array.isArray(data) ? data.filter(function (x) {
        return x && safePromptId(x.id) && x.name && x.prompt;
      }) : [];
      _presetPromptsLoaded = true;
    } else {
      // 桥不存在(浏览器预览): 不必重试
      state.presetPrompts = [];
      _presetPromptsLoaded = true;
    }
  } catch (e) {
    state.presetPrompts = [];
    jsLog('E', 'Prompts', '预设焚决加载失败: ' + (e && e.message));
  }
}

function initPrompts() {
  // 焚决数据在首次进入焚决页时才加载(见 renderPrompts)
  try {
    const raw = JSON.parse(localStorage.getItem('gpt_customPrompts') || '[]');
    // 清洗历史遗留的非法 id(旧版本导入未校验, 脏 id 会注入内联 onclick): 不合法则补一个新 id
    state.customPrompts = (Array.isArray(raw) ? raw : []).filter(function (x) {
      return x && x.name && x.prompt;
    }).map(function (x) {
      if (!safePromptId(x.id)) x.id = 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      return x;
    });
  } catch { state.customPrompts = []; }
  state.promptCat = localStorage.getItem('gpt_promptCat') || 'all';
  state.promptLibView = localStorage.getItem('gpt_promptLibView') || 'preset';
  renderAiPreset();
  // 不在这里 renderPrompts(): 那会立刻同步读 150KB 焚决数据, 拖慢首屏。
  // switchTab('prompts') 时由 renderPrompts() 触发懒加载并渲染。
}

/** 焚决库容量检查(导入/获取/自建/批量生成共用) */
const MAX_CUSTOM_PROMPTS = 800;
function customPromptsFull() {
  if (state.customPrompts.length >= MAX_CUSTOM_PROMPTS) {
    showToast('焚决库已达上限 ' + MAX_CUSTOM_PROMPTS + ' 条，请先删除一些', 'warn');
    return true;
  }
  return false;
}

function getAllPrompts() {
  // 用户库（含用户获取的预设副本 + 自建焚决）
  return state.customPrompts;
}

function getPromptCatLabel(key) {
  const c = PROMPT_CATEGORIES.find(c => c.key === key);
  return c ? c.label : key;
}

// 渲染分类筛选
function renderCategories() {
  const c = document.getElementById('promptCats');
  if (!c) return;
  c.innerHTML = '';
  PROMPT_CATEGORIES.forEach(cat => {
    const btn = document.createElement('button');
    btn.className = 'prompt-cat' + (state.promptCat === cat.key ? ' active' : '');
    btn.textContent = cat.label;
    btn.onclick = () => setPromptCat(cat.key);
    c.appendChild(btn);
  });
  // 只看收藏: 800 条上限的库里想把自己收藏的几条调出来, 原来只能搜关键词碰运气
  const favBtn = document.createElement('button');
  favBtn.className = 'prompt-cat prompt-cat-fav' + (state.promptFavOnly ? ' active' : '');
  favBtn.textContent = '只看收藏';
  favBtn.onclick = function () {
    state.promptFavOnly = !state.promptFavOnly;
    safeSetItem('gpt_promptFavOnly', state.promptFavOnly ? '1' : '0');
    renderCategories();
    renderPrompts();
  };
  c.appendChild(favBtn);
}

function setPromptCat(key) {
  state.promptCat = key;
  safeSetItem('gpt_promptCat', key);
  renderCategories();
  renderPrompts();
}

// 渲染焚决列表 (预设库 / 我的库)
let _promptRenderGen = 0;
/** 焚决搜索: 输入即过滤(180ms 防抖, 与历史搜索一致), 同时匹配名称/提示词/标签 */
let _promptSearchTimer = null;
function onPromptSearch(v) {
  state.promptSearch = String(v || '');
  if (_promptSearchTimer) clearTimeout(_promptSearchTimer);
  _promptSearchTimer = setTimeout(function () { _promptSearchTimer = null; renderPrompts(); }, 180);
}

function renderPrompts() {
  loadPresetPrompts();   // 懒加载: 首次进焚决页才读 150KB 预设
  renderCategories();
  const list = document.getElementById('promptList');
  const total = document.getElementById('promptTotal');
  if (!list) return;

  const view = state.promptLibView;
  const all = view === 'preset' ? getAllPresets() : getAllPrompts();
  let filtered = state.promptCat === 'all' ? all : all.filter(p => p.category === state.promptCat);
  if (state.promptFavOnly) {
    const favSet = new Set(state.favPrompts || []);
    filtered = filtered.filter(function (p) { return favSet.has(p.id); });
  }
  const q = String(state.promptSearch || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(function (p) {
      return String(p.name || '').toLowerCase().indexOf(q) >= 0
        || String(p.prompt || '').toLowerCase().indexOf(q) >= 0
        || (Array.isArray(p.tags) ? p.tags.join(' ') : '').toLowerCase().indexOf(q) >= 0;
    });
  }
  total.textContent = filtered.length + (view === 'preset' ? ' 条预设' : ' 条焚决');

  // 预设库/我的库 切换
  renderLibSwitch();

  if (filtered.length === 0) {
    // 空态分三种(原来只有一句"该分类暂无焚决", 用户不知道该点哪):
    //   库是空的 / 筛选条件太窄 / 只看收藏但没有收藏
    const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round"><path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"/></svg>';
    let hint = '该分类暂无焚决';
    let action = '';
    const libEmpty = all.length === 0;
    if (state.promptFavOnly) {
      hint = '还没有收藏任何焚决';
      action = '点条目右上角的星标即可收藏';
    } else if (q) {
      hint = '没有匹配「' + state.promptSearch + '」的焚决';
      action = '换个关键词, 或清空搜索';
    } else if (state.promptCat !== 'all') {
      hint = '「' + state.promptCat + '」分类下暂无焚决';
      action = '切到「全部」看看';
    } else if (libEmpty) {
      hint = view === 'preset' ? '预设库加载失败, 请重试' : '你的库还是空的';
      action = view === 'preset' ? '切到「我的库」可导入自建焚决' : '在「预设库」里挑一条, 点「获取」加进来';
    }
    list.innerHTML = '<div class="prompt-empty">' + icon + '<span>' + escapeHtml(hint) + '</span>'
      + (action ? '<span class="prompt-empty-action">' + escapeHtml(action) + '</span>' : '') + '</div>';
    renderManageBar();
    return;
  }

  list.innerHTML = '';
  // 分批渲染: 焚决库上限 800 条, 每个条目约 10 个节点 → 一次性 8000 节点会明显卡顿。
  // 先渲染首屏 120 条, 滚动到底再追加下一批(不改变任何条目内容与交互)。
  // 代际标记: 每次重渲染(切分类/搜索/收藏)都会新建 observer, 旧哨兵若在重渲染后才交叉,
  // 会把上一批的过期条目 append 进新列表 —— 表现为条目重复、切分类后混入别的分类。
  const gen = ++_promptRenderGen;
  // 每批 30 条(原来 120): 每条约 10 个节点, 120 条 = 1200 节点一次性插入会让主线程
  // 卡住几十秒(真机实测连 /eval 都超时)。30 条一批 + 让出事件循环, 首屏更快出现。
  const PAGE = 30;
  let rendered = 0;
  const renderSlice = function () {
    const end = Math.min(rendered + PAGE, filtered.length);
    for (let i = rendered; i < end; i++) {
      renderOnePrompt(filtered[i], view, list);
    }
    rendered = end;
    // 还有剩余就停一下让浏览器渲染一帧, 再继续下一批(避免一次性长任务)
    if (rendered < filtered.length) {
      const more = list.querySelector('.prompt-more');
      if (!more) {
        const el = document.createElement('div');
        el.className = 'prompt-more';
        el.style.cssText = 'padding:14px;text-align:center;color:var(--fg-dim);font-size:12px;';
        el.textContent = '加载中（' + rendered + '/' + filtered.length + '）';
        list.appendChild(el);
      } else {
        more.textContent = '加载中（' + rendered + '/' + filtered.length + '）';
      }
      setTimeout(function () {
        if (gen !== _promptRenderGen || !list.isConnected) return;
        renderSlice();
      }, 0);
      return;
    }
    const tail = list.querySelector('.prompt-more');
    if (tail) tail.remove();   // 全部渲染完, 去掉"加载中"
    renderManageBar();
  };
  renderSlice();
  return;
}

// 渲染单个焚决卡片(被 renderPrompts 分批调用)
function renderOnePrompt(p, view, list) {
  {
    const div = document.createElement('div');
    const isFav = state.favPrompts.includes(p.id);
    const isSel = state.selectedIds.includes(p.id);
    const isPreset = view === 'preset';
    div.className = 'prompt-item' + (view === 'mine' && state.manageMode ? ' manage' : '') + (isSel ? ' selected' : '') + (isFav ? ' faved' : '');
    const catLabel = getPromptCatLabel(p.category);
    const tags = (p.tags || []).map(t => '<span class="prompt-tag">' + escapeHtml(t) + '</span>').join('');
    const favIcon = isFav
      ? '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
    const checkIcon = isSel
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/></svg>';
    // 预设库: 获取按钮; 我的库: 管理勾选 + 删除(非内置) + 收藏
    const actions = isPreset
      ? '<button class="btn-sm btn-accent prompt-get" onclick="acquirePrompt(\'' + p.id + '\')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="13" height="13"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>添加</button>'
      : '';
    div.innerHTML = `
      <div class="prompt-item-header">
        ${view === 'mine' && state.manageMode ? '<button class="prompt-check" onclick="toggleSelectPrompt(\'' + p.id + '\')">' + checkIcon + '</button>' : ''}
        <span class="prompt-item-name">${escapeHtml(p.name)}</span>
        <span class="prompt-cat-badge">${escapeHtml(catLabel)}</span>
        <div class="prompt-item-actions">
          ${actions}
          ${!isPreset ? '<button class="icon-btn-sm ' + (isFav ? 'faved' : '') + '" onclick="toggleFavPrompt(\'' + p.id + '\')" title="收藏">' + favIcon + '</button>' : ''}
          <button class="icon-btn-sm" onclick="copyPrompt('${p.id}')" title="复制提示词">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
          ${view === 'mine' ? '<button class="icon-btn-sm" onclick="editPrompt(\'' + p.id + '\')" title="编辑焚决"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>' : ''}
          ${view === 'mine' && !p.builtin ? '<button class="icon-btn-sm" onclick="deletePrompt(\'' + p.id + '\')" title="删除" style="color:var(--error)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>' : ''}
        </div>
      </div>
      <div class="prompt-item-text">${escapeHtml(p.prompt)}</div>
      <div class="prompt-item-footer">
        <div class="prompt-tags">${tags}</div>
        <button class="prompt-use" onclick="usePrompt('${p.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="13" height="13"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>
          使用
        </button>
      </div>`;
    list.appendChild(div);
  }
}

// 渲染 预设库/我的库 切换栏
function renderLibSwitch() {
  let bar = document.getElementById('promptLibSwitch');
  if (!bar) {
    const cats = document.getElementById('promptCats');
    if (!cats) return;
    bar = document.createElement('div');
    bar.id = 'promptLibSwitch';
    bar.className = 'prompt-lib-switch';
    bar.innerHTML = '<button class="lib-btn" data-view="mine" onclick="setPromptLibView(\'mine\')">我的库</button>'
      + '<button class="lib-btn" data-view="preset" onclick="setPromptLibView(\'preset\')">预设库</button>';
    cats.parentNode.insertBefore(bar, cats);
  }
  bar.querySelectorAll('.lib-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === state.promptLibView);
  });
}

// 切换焚决库视图
function setPromptLibView(view) {
  state.promptLibView = view;
  safeSetItem('gpt_promptLibView', view);
  if (view === 'preset') state.manageMode = false;
  renderPrompts();
}

// 从预设库获取焚决到我的库
function acquirePrompt(id) {
  const p = getAllPresets().find(x => x.id === id);
  if (!p) return;
  if (state.customPrompts.some(x => x.id === 'got-' + id)) {
    showToast('该焚决已在你的库中');
    return;
  }
  if (customPromptsFull()) return;
  state.customPrompts.push({
    id: 'got-' + id,
    name: p.name,
    category: p.category,
    prompt: p.prompt,
    tags: (p.tags || []).slice(),
    builtin: false,
    source: p.source || 'preset',
    acquired: true,
  });
  if (!safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts))) {
    state.customPrompts.pop();   // 写失败就回滚, 避免内存与存储不一致
    showToast('存储空间不足，无法添加', 'error');
    return;
  }
  renderPrompts();
  showToast('已获取「' + p.name + '」到我的库');
}

// 统一复制文本：优先原生剪贴板，fallback navigator.clipboard，兜底 execCommand
function copyText(text) {
  return new Promise((resolve) => {
    // 1. 原生桥剪贴板 (最可靠) —— 必须检查返回值, 否则写入失败也会弹"已复制"
    if (hasNativeBridge() && typeof NativeBridge.copyToClipboard === 'function') {
      try {
        if (NativeBridge.copyToClipboard(text)) { resolve(true); return; }
        console.log('[copy] bridge returned false, fallback');
      } catch (e) { console.log('[copy] bridge fail', e); /* 继续 fallback */ }
    }
    // 2. navigator.clipboard
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() { console.log('[copy] web ok'); resolve(true); })
        .catch(function() { console.log('[copy] web fail, exec'); resolve(execCopy(text)); });
      return;
    }
    // 3. execCommand 兜底
    console.log('[copy] use exec');
    resolve(execCopy(text));
  });
}

// execCommand 兜底复制
function execCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
}

// 复制提示词 (按当前视图查找: 预设库/我的库)
function copyPrompt(id) {
  const p = findPromptById(id);
  if (!p) { showToast('焚决不存在', 'error'); return; }
  copyText(p.prompt).then(function(ok) {
    showToast(ok ? '提示词已复制' : '复制失败', ok ? 'ok' : 'error');
  });
}

// 按当前视图查找焚决 (预设库或我的库)
function findPromptById(id) {
  if (state.promptLibView === 'preset') {
    return getAllPresets().find(x => x.id === id);
  }
  return getAllPrompts().find(x => x.id === id);
}

// ===== 收藏 =====
function toggleFavPrompt(id) {
  const idx = state.favPrompts.indexOf(id);
  if (idx >= 0) {
    state.favPrompts.splice(idx, 1);
    showToast('已取消收藏');
  } else {
    state.favPrompts.push(id);
    showToast('已收藏，AI 生成时作为参考');
  }
  safeSetItem('gpt_favPrompts', JSON.stringify(state.favPrompts));
  renderPrompts();
  renderManageBar();
}

// ===== 焚决管理 (多选/批量) =====
function toggleManageMode() {
  // 预设库不支持管理：先切到我的库
  if (state.promptLibView === 'preset') {
    state.promptLibView = 'mine';
    safeSetItem('gpt_promptLibView', 'mine');
  }
  state.manageMode = !state.manageMode;
  state.selectedIds = [];
  renderPrompts();
  renderManageBar();
  showToast(state.manageMode ? '已进入管理模式' : '已退出管理模式');
}

function toggleSelectPrompt(id) {
  const idx = state.selectedIds.indexOf(id);
  if (idx >= 0) { state.selectedIds.splice(idx, 1); }
  else { state.selectedIds.push(id); }
  renderPrompts();
  renderManageBar();
}

// 全选当前分类
function selectAllPrompts() {
  const all = getAllPrompts();
  const filtered = state.promptCat === 'all' ? all : all.filter(p => p.category === state.promptCat);
  const allSel = filtered.length > 0 && filtered.every(p => state.selectedIds.includes(p.id));
  if (allSel) {
    state.selectedIds = state.selectedIds.filter(id => !filtered.some(p => p.id === id));
  } else {
    state.selectedIds = state.selectedIds.concat(
      filtered.filter(p => !state.selectedIds.includes(p.id)).map(p => p.id)
    );
  }
  renderPrompts();
  renderManageBar();
}

// 批量删除选中的焚决（仅限自定义；内置不可删）
function batchDeletePrompts() {
  if (state.selectedIds.length === 0) { showToast('请先勾选要删除的焚决', 'error'); return; }
  const removable = state.selectedIds.filter(id => !getAllPrompts().find(p => p.id === id)?.builtin);
  if (removable.length === 0) { showToast('选中的均为内置焚决，需先添加副本', 'error'); return; }
  showConfirmDialog('删除焚决', '确定删除选中的 ' + removable.length + ' 条焚决？（内置焚决需先通过导入添加副本才能删除）', () => {
    state.customPrompts = state.customPrompts.filter(p => !removable.includes(p.id));
    pruneFavPrompts(removable);
    state.selectedIds = [];
    safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts));
    renderPrompts();
    renderManageBar();
    showToast('已删除 ' + removable.length + ' 条焚决');
  });
}

// 批量收藏选中
function batchFavPrompts() {
  if (state.selectedIds.length === 0) { showToast('请先勾选焚决', 'error'); return; }
  state.selectedIds.forEach(id => { if (!state.favPrompts.includes(id)) state.favPrompts.push(id); });
  safeSetItem('gpt_favPrompts', JSON.stringify(state.favPrompts));
  renderPrompts();
  renderManageBar();
  showToast('已收藏 ' + state.selectedIds.length + ' 条');
}

// 批量取消收藏选中(与 batchFavPrompts 对称; 原来只能一条条点星)
function batchUnfavPrompts() {
  if (state.selectedIds.length === 0) { showToast('请先勾选焚决', 'error'); return; }
  const sel = new Set(state.selectedIds);
  const before = state.favPrompts.length;
  state.favPrompts = state.favPrompts.filter(function (id) { return !sel.has(id); });
  const removed = before - state.favPrompts.length;
  safeSetItem('gpt_favPrompts', JSON.stringify(state.favPrompts));
  renderPrompts();
  renderManageBar();
  showToast(removed > 0 ? ('已取消收藏 ' + removed + ' 条') : '选中的焚决本来就没收藏', removed > 0 ? 'ok' : 'warn');
}

// 渲染管理工具条 (焚决页工具栏下方)
function renderManageBar() {
  let bar = document.getElementById('promptManageBar');
  if (!state.manageMode) { if (bar) bar.style.display = 'none'; return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'promptManageBar';
    bar.className = 'prompt-manage-bar';
    bar.innerHTML = `
      <button class="btn-sm" onclick="selectAllPrompts()">全选</button>
      <span class="pm-count" id="pmCount">已选 0</span>
      <button class="btn-sm" onclick="batchFavPrompts()">收藏</button>
      <button class="btn-sm" onclick="batchUnfavPrompts()">取消收藏</button>
      <button class="btn-sm" style="color:var(--error)" onclick="batchDeletePrompts()">删除</button>
      <button class="btn-sm" onclick="toggleManageMode()">退出</button>`;
    const list = document.getElementById('promptList');
    list.parentNode.insertBefore(bar, list);
  }
  bar.style.display = 'flex';
  const count = document.getElementById('pmCount');
  if (count) count.textContent = '已选 ' + state.selectedIds.length;
}

// 使用焚决 (填入生成页提示词并切过去)
function usePrompt(id) {
  const p = findPromptById(id);
  if (!p) { showToast('焚决不存在', 'error'); return; }
  const promptInput = document.getElementById('promptInput');
  promptInput.value = p.prompt;
  document.getElementById('charCount').textContent = p.prompt.length;
  savePromptHistory(p.prompt);
  switchTab('generate');
  showToast('已填入「' + p.name + '」，点击生成');
}

// 添加自定义焚决
function addPrompt() {
  showInputDialog('焚决名称', '', '给焚决起个名字', (name) => {
    if (!name) return;
    showInputDialog('焚决分类', 'reality', '分类 key: reality/anime/illustration/landscape/sci-fi/portrait/photo/design', (cat) => {
      if (!cat) return;
      showInputDialog('焚决提示词', '', '输入完整的 AI 生图提示词（可多行）', (promptText) => {
        if (!promptText) return;
        const id = 'c-' + Date.now();
        state.customPrompts.push({ id, name, category: cat, prompt: promptText, tags: [], builtin: false });
        safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts));
        renderPrompts();
        showToast('焚决已添加');
      }, true);
    });
  });
}

// 删除自定义焚决
/** 删除焚决时同步清理收藏里的残留 id(否则收藏列表一直指向不存在的焚决, 且长期占用存储) */
function pruneFavPrompts(removedIds) {
  const set = new Set(removedIds);
  const before = state.favPrompts.length;
  state.favPrompts = state.favPrompts.filter(function (fid) { return !set.has(fid); });
  if (state.favPrompts.length !== before) safeSetItem('gpt_favPrompts', JSON.stringify(state.favPrompts));
}

function deletePrompt(id) {
  const p = state.customPrompts.find(x => x.id === id);
  if (!p) return;
  showConfirmDialog('删除焚决', '确定删除「' + p.name + '」？', () => {
    state.customPrompts = state.customPrompts.filter(x => x.id !== id);
    pruneFavPrompts([id]);
    safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts));
    renderPrompts();
    showToast('焚决已删除');
  });
}

// 编辑焚决内容(单窗口: 名称+内容; 自定义直接改; 内置的编辑会存为副本)
function editPrompt(id) {
  // 优先找自定义
  let p = state.customPrompts.find(x => x.id === id);
  if (!p) {
    const builtin = getAllPresets().find(x => x.id === id);
    if (!builtin) { showToast('焚决不存在', 'error'); return; }
    p = { id: 'edit-' + id, name: builtin.name, category: builtin.category, prompt: builtin.prompt, tags: (builtin.tags || []).slice(), builtin: false };
    if (customPromptsFull()) return;   // 防超出上限
    state.customPrompts.push(p);
  }
  // 单窗口编辑: 名称 + 内容(多行)
  const mask = document.getElementById('dialog');
  document.getElementById('efName').value = p.name;
  document.getElementById('efPrompt').value = p.prompt;
  mask.dataset.mode = 'edit';
  _dialogCb = { type: 'edit', p: p };
  mask.classList.remove('hidden');
}

// ===== 焚决生成 LLM 配置 (独立 API) =====
const AI_PRESET_DEFAULT =
  '你是 AI 生图提示词专家，最擅长「元气可爱甜美少女」题材（现实或二次元风格）。用户给出题材主题和分类，你生成可直接用于 AI 生图的完整中文提示词。要求：人物必须是元气可爱甜美少女——大眼睛水汪汪、灿烂甜美的笑容、灵动俏皮的神态、年轻充满朝气；发型(双马尾/齐刘海/长发飘飘等)、瞳色、发饰(蝴蝶结/发箍/猫耳/兔耳等)、服饰(水手服/连衣裙/萝莉装/运动服/女仆装等)、配饰、姿态(双手捧脸/歪头甜笑/挥手/奔跑/回眸一笑/举手比耶等可爱动作)都要详细描述；再补光线、背景、画面风格。贴合分类（现实写真用写实人像，二次元用动漫插画/赛璐璐）。描写尽量详细，注意细节，不要遗漏服饰、瞳色、发色、发饰、配饰、表情、姿态、光线、背景、画面风格等（包含但不仅限于这些，有什么描述什么，能判断出的细节都写进去）。';

const AI_OPTIMIZE_DEFAULT =
  '你是一个图像生成提示词优化专家。用户会给你一个简短的描述，你需要将其扩展为详细、生动、适合AI图像生成的提示词。保留用户原始意图，添加构图、光影、风格、氛围等细节。只输出优化后的提示词，不要解释。';

const AI_REVERSE_DEFAULT =
  '你是图像反推专家。用户给一张图片，你直接输出一段可用于 AI 生图的中文提示词。要求：描写尽量详细，注意细节，不要遗漏人物外貌、服饰、瞳色、发色、发饰、配饰、表情、姿态、服装材质、光线、背景、环境氛围、画面风格等（包含但不仅限于这些，有什么描述什么，能判断出的细节都写进去）。只输出提示词本身，不要任何解释、标题、编号或格式标记。';

const AI_REVERSE_SIMPLE =
  '你是图像反推专家。用户给一张图片，你直接输出一段可用于 AI 生图的中文提示词，包含人物外貌、表情、姿态、服装、光线、背景、氛围、风格等关键细节。只输出提示词本身，不要任何解释、标题、编号或格式标记。';
const AI_REVERSE_POSE =
  '你是人物姿态反推专家。用户给一张人物图片，你专门反推出人物的姿态与肢体动作（用于复制动作）。必须覆盖：动作姿势（全身姿态、重心、身体朝向、靠/坐/站/蹲/跪/躺/跳跃/行走等）、手部动作（手型、手势、是否叉腰/扶脸/抱臂/指物/握持等）、面部表情与神情（喜怒哀乐、眼神、视线方向、嘴角、眉毛）、情绪状态、肢体语言细节。输出一段可直接用于 AI 生图的中文姿态描述，聚焦姿态/动作/表情/神情，不要描写外貌服饰和背景环境。只输出描述本身，不要任何解释、标题、编号或格式标记。';

// LLM 配置（独立 API，永远不复用图像生成）
function getLlmConfig() {
  return { baseUrl: state.llmBaseUrl, apiKey: state.llmApiKey, model: state.llmModel || 'deepseek-chat' };
}

// 保存独立 LLM 配置
function setLlmConfig(field, value) {
  if (field === 'baseUrl') state.llmBaseUrl = (value || '').replace(/\/+$/, '');
  else if (field === 'apiKey') state.llmApiKey = value || '';
  else if (field === 'model') state.llmModel = value || '';
  safeSetItem('gpt_llm' + field[0].toUpperCase() + field.slice(1), field === 'model' ? (value || '') : (field === 'baseUrl' ? state.llmBaseUrl : state.llmApiKey));
  saveProfiles();
  renderLlmConfig();
}

// LLM 配置增删 (用对话框编辑)
function editLlmField(field) {
  const cur = field === 'baseUrl' ? state.llmBaseUrl : (field === 'apiKey' ? state.llmApiKey : state.llmModel);
  const placeholder = field === 'baseUrl' ? 'https://api.deepseek.com' : (field === 'apiKey' ? 'sk-...' : 'deepseek-chat / gpt-4o-mini / qwen-plus');
  runEditDialog(field === 'baseUrl' ? 'LLM Base URL' : (field === 'apiKey' ? 'LLM API Key' : 'LLM 模型'), cur, placeholder, (v) => {
    setLlmConfig(field, v.trim());
    showToast('LLM 配置已更新');
    // 改完立刻显示探测结果: 用户点这一项就是为了"填完能选模型",
    // 直接关掉对话框什么都不发生等于让操作白做
    openLlmModelSheet();
  });
}

// AI 生成焚决预设提示词 (可编辑)
function editAiPreset() {
  showInputDialog('编辑 AI 生成预设提示词', state.aiPresetPrompt || AI_PRESET_DEFAULT,
    '指导 AI 如何生成焚决的 system 提示词', (v) => {
      if (v === null || v === undefined) return;
      state.aiPresetPrompt = v.trim();
      safeSetItem('gpt_aiPresetPrompt', state.aiPresetPrompt);
      renderAiPreset();
      showToast('AI 预设提示词已保存');
    }, true);
}

// AI 优化提示词预设 (可编辑)
function editAiOptimizePreset() {
  showInputDialog('编辑 AI 优化提示词预设', state.aiOptimizePrompt || AI_OPTIMIZE_DEFAULT,
    '指导 AI 如何优化提示词的 system 提示词', (v) => {
      if (v === null || v === undefined) return;
      state.aiOptimizePrompt = v.trim();
      safeSetItem('gpt_aiOptimizePrompt', state.aiOptimizePrompt);
      renderAiPreset();
      showToast('AI 优化提示词预设已保存');
    }, true);
}

// 编辑反推要求入口: 先选择类型, 再编辑"本次临时"的要求(仅对下一次反推生效, 用后恢复默认)
function editReversePreset() {
  showOptionDialog('编辑本次反推要求（仅生效一次）', [
    { label: '提示词反推要求', val: 'prompt', hint: '仅本次反推提示词使用，结束后恢复默认' },
    { label: '姿态反推要求', val: 'pose', hint: '仅本次姿态反推使用，结束后恢复默认' },
  ], function(sel) {
    if (sel === 'pose') editTempPosePrompt();
    else if (sel === 'prompt') editTempReversePrompt();
  });
}

// 本次临时反推要求(不持久化, 反推一次后自动清空恢复默认)
function editTempReversePrompt() {
  var cur = state.tempReversePrompt || getReverseDefault();
  showInputDialog('本次反推要求（提示词，仅一次）', cur,
    '仅下一次反推提示词生效，用后自动恢复默认', (v) => {
      if (v === null || v === undefined) return;
      state.tempReversePrompt = v.trim();
      showToast('已设为本次反推要求（仅生效一次）');
    }, true);
}

function editTempPosePrompt() {
  var cur = state.tempPosePrompt || AI_REVERSE_POSE;
  showInputDialog('本次反推要求（姿态，仅一次）', cur,
    '仅下一次姿态反推生效，用后自动恢复默认', (v) => {
      if (v === null || v === undefined) return;
      state.tempPosePrompt = v.trim();
      showToast('已设为本次姿态反推要求（仅生效一次）');
    }, true);
}

// 设置页入口: 编辑持久化的提示词反推默认要求(custom 模式)
function editReversePresetPrompt() {
  var cur = state.reversePresetPrompt || getReverseDefault();
  showInputDialog('编辑反推要求（提示词）', cur,
    '指导 AI 如何反推图片的 system 提示词（可写详细要求，不用每次修改）', (v) => {
      if (v === null || v === undefined) return;
      state.reversePresetPrompt = v.trim();
      safeSetItem('gpt_reversePresetPrompt', state.reversePresetPrompt);
      showToast('提示词反推要求已保存');
    }, true);
}

// 当前反推默认预设(按模式)
function getReverseDefault() {
  if (state.reversePresetMode === 'simple') return AI_REVERSE_SIMPLE;
  if (state.reversePresetMode === 'custom') return state.reversePresetPrompt || AI_REVERSE_DEFAULT;
  return AI_REVERSE_DEFAULT;
}
// 姿态反推默认预设(自定义优先)
function getPoseDefault() {
  return state.posePresetPrompt || AI_REVERSE_POSE;
}

// 切换反推预设模式(细节/简洁/自定义)
function setReversePreset(mode) {
  if (mode === 'custom' && !state.reversePresetPrompt) {
    // 首次选自定义但还没编辑过, 先打开编辑框
    state.reversePresetMode = 'custom';
    safeSetItem('gpt_reversePresetMode', 'custom');
    syncReversePresetBtns();
    editReversePresetPrompt();
    return;
  }
  state.reversePresetMode = mode;
  safeSetItem('gpt_reversePresetMode', mode);
  syncReversePresetBtns();
  var label = mode === 'simple' ? '已切换简洁版' : (mode === 'custom' ? '已切换自定义' : '已切换细节版');
  showToast(label);
}

function syncReversePresetBtns() {
  document.querySelectorAll('.reverse-preset-btn').forEach(function(b) {
    b.classList.toggle('active', b.dataset.val === state.reversePresetMode);
  });
  var eb = document.getElementById('editReverseBtn');
  var rb = document.getElementById('resetReverseBtn');
  if (eb) eb.style.display = state.reversePresetMode === 'custom' ? 'inline-flex' : 'none';
  if (rb) rb.style.display = state.reversePresetMode === 'custom' ? 'inline-flex' : 'none';
}

// 重置反推要求为默认
function resetReversePreset() {
  state.reversePresetPrompt = '';
  localStorage.removeItem('gpt_reversePresetPrompt');
  showToast('已重置为默认');
}

function renderLlmConfig() {
  const urlEl = document.getElementById('llmBaseUrlVal');
  const keyEl = document.getElementById('llmApiKeyVal');
  const modelEl = document.getElementById('llmModelVal');
  const vUrl = document.getElementById('visionBaseUrlVal');
  const vKey = document.getElementById('visionApiKeyVal');
  const vModel = document.getElementById('visionModelVal');
  if (urlEl) urlEl.textContent = state.llmBaseUrl || '未配置';
  if (keyEl) keyEl.textContent = state.llmApiKey ? '已配置' : '未配置';
  if (modelEl) modelEl.textContent = state.llmModel || 'deepseek-chat';
  if (vUrl) vUrl.textContent = state.visionBaseUrl || '未配置';
  if (vKey) vKey.textContent = state.visionApiKey ? '已配置' : '未配置';
  if (vModel) vModel.textContent = state.visionModel || '未配置';
}

// 编辑视觉模型
function editVisionField(field) {
  const cur = field === 'baseUrl' ? state.visionBaseUrl : (field === 'apiKey' ? state.visionApiKey : state.visionModel);
  const placeholder = field === 'baseUrl' ? 'https://api.deepseek.com' : (field === 'apiKey' ? 'sk-...' : 'deepseek-v4-flash-vision-exp / gpt-4o / qwen-vl-plus');
  const title = field === 'baseUrl' ? '视觉模型 Base URL' : (field === 'apiKey' ? '视觉模型 API Key' : '视觉模型');
  runEditDialog(title, cur, placeholder, function(v) {
    setVisionField(field, v.trim());
    showToast('视觉模型已保存');
    openVisionModelSheet();   // 同上: 改完立即看探测结果
  });
}

function renderAiPreset() {
  const el = document.getElementById('aiPresetVal');
  if (el) el.textContent = (state.aiPresetPrompt ? '已自定义' : '使用默认预设');
}

// AI 生成新焚决 (一个窗口填 题材/分类/数量, 自动入库)
function aiGeneratePrompt() {
  const cfg = getLlmConfig();
  if (!cfg.apiKey) { showToast('请先配置焚决生成的 LLM API Key', 'error'); return; }
  showAiGenerateDialog();
}

// 表单对话框: 一次填题材/分类/数量
function showAiGenerateDialog() {
  const mask = document.getElementById('dialog');
  document.getElementById('dfTopic').value = '';
  document.getElementById('dfCat').value = 'reality';
  document.getElementById('dfCount').value = '3';
  mask.dataset.mode = 'form';
  _dialogCb = { type: 'form' };
  mask.classList.remove('hidden');
}

async function doAiGenerate(topic, cat, count) {
  const cfg = getLlmConfig();
  if (!cfg.apiKey) { showToast('请先配置 LLM API Key', 'error'); return; }
  // 走统一 AI 任务锁: 这个入口原来没走 runAiTask, 反复点「AI 生成焚决」会并发多次
  // 计费 LLM 请求, 且结果互相覆盖
  return runAiTask('AI 生成焚决', function () { return __impl_doAiGenerate(topic, cat, count, cfg); });
}

async function __impl_doAiGenerate(topic, cat, count, cfg) {
  showToast('AI 正在生成 ' + count + ' 条焚决...');
  try {
    const url = apiUrl(cfg.baseUrl, '/chat/completions');
    // 收藏焚决 + 收藏历史提示词作为 few-shot 参考（仅风格参考，不覆盖用户指定要求）
    const favs = getAllPrompts().filter(p => state.favPrompts.includes(p.id)).slice(0, 5);
    const favHistPrompts = state.favPromptHistory.slice(0, 5);
    const refParts = [];
    if (favs.length) refParts.push('收藏的优质焚决:\n' + favs.map(f => '- "' + f.name + '": ' + f.prompt).join('\n'));
    if (favHistPrompts.length) refParts.push('收藏的历史提示词:\n' + favHistPrompts.map(p => '- ' + p).join('\n'));
    const favPromptText = refParts.length
      ? '以下是收藏的参考（仅供风格参考，生成结果仍须满足用户要求）:\n' + refParts.join('\n')
      : '(无收藏参考)';
    const systemPrompt = state.aiPresetPrompt || AI_PRESET_DEFAULT;
    const resp = await apiRequest(url, 'POST', {
      'Authorization': 'Bearer ' + cfg.apiKey,
      'Content-Type': 'application/json',
    }, {
      model: cfg.model,
      messages: [
        { role: 'system', content: systemPrompt + '\n' + favPromptText +
          '\n重要：要有创造性！不要从固定词库/模板来回组合，要基于题材真正创作新颖独特的内容——场景、氛围、光影、道具、姿势都要有独创想象，避免陈词滥调。' +
          '\n请严格只输出一个 JSON 数组，每个元素形如 {"name":"焚决名","prompt":"完整提示词","tags":["标签1","标签2"]}，数组长度固定为 ' + count + '，不要输出任何多余文字。' },
        { role: 'user', content: '请生成 ' + count + ' 条题材为「' + topic + '」、分类为「' + cat + '」的优质焚决。要求：每条焚决必须基于题材做差异化，不应雷同——在场景、发色、发型、服饰、姿态、氛围上各有变化（例如少女在不同场景/造型/光线下），每条都是独立有代表性的元气可爱甜美少女。' },
      ],
      max_tokens: count * 400,
    });
    const data = parseRespJSON(resp);
    throwIfNotOk(resp, data);
    const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) throw new Error('LLM 未返回内容');
    // 解析 JSON 数组 (去掉 markdown + 兜底抠出数组)
    let list;
    try {
      list = JSON.parse(content.trim().replace(/^```json?/i, '').replace(/```$/, '').trim());
    } catch {
      const m = content.match(/\[[\s\S]*\]/);
      if (!m) throw new Error('无法解析 LLM 返回');
      list = JSON.parse(m[0]);
    }
    if (!Array.isArray(list)) list = [list];
    const added = [];
    // 容量检查: 超出上限时只加剩余额度, 避免整批写完撑爆 localStorage
    const room = Math.max(0, MAX_CUSTOM_PROMPTS - state.customPrompts.length);
    if (room === 0) { showToast('焚决库已达上限 ' + MAX_CUSTOM_PROMPTS + ' 条', 'warn'); return; }
    list.slice(0, Math.min(count, room)).forEach(item => {
      const id = 'ai-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      state.customPrompts.push({
        id, name: item.name || topic, category: cat, prompt: item.prompt,
        tags: Array.isArray(item.tags) ? item.tags : [], builtin: false,
      });
      added.push(item.name || topic);
    });
    safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts));
    renderPrompts();
    showToast('AI 已生成 ' + added.length + ' 条焚决');
  } catch (e) {
    showToast('AI 生成失败: ' + formatErr(e), 'error');
  }
}

// 导出焚决 (JSON)
function exportPrompts() {
  const all = getAllPrompts();
  const json = JSON.stringify(all, null, 2);
  const name = 'GPTImage_Fenjue_' + Date.now() + '.json';
  if (hasNativeBridge() && NativeBridge.exportTextFile) {
    let path = '';
    try { path = NativeBridge.exportTextFile(name, json, 'application/json') || ''; } catch (e) {}
    showToast(path ? '已导出 ' + all.length + ' 条到 ' + path : '导出失败', path ? 'ok' : 'error');
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  showToast('焚决已导出 (' + all.length + ' 条)');
}

// 导入焚决 (JSON)
function importPrompts() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(ev.target.result);
        if (!Array.isArray(data)) throw new Error('格式错误');
        // id 会拼进 onclick="xxx('${id}')" 的内联事件, 导入文件的 id 必须做白名单校验,
        // 否则 id 里塞 ' " ) ; 等字符即可在页面里执行任意脚本
        const imported = data.filter(x => x && x.name && x.prompt).map(function (x) {
          return {
            id: safePromptId(x.id) ? x.id : 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            name: String(x.name), category: String(x.category || 'reality'),
            prompt: String(x.prompt),
            tags: Array.isArray(x.tags) ? x.tags.map(String) : [],
            builtin: false,
          };
        });
        // 去重(同一份文件重复导入会翻倍) + 上限(焚决库过大同样会撑爆 localStorage)
        const existSig = new Set(state.customPrompts.map(x => (x.name || '') + '\u0001' + (x.prompt || '')));
        const fresh = imported.filter(x => !existSig.has(x.name + '\u0001' + x.prompt));
        const MAX_PROMPTS = 800;
        let merged = state.customPrompts.concat(fresh);
        let dropped = 0;
        if (merged.length > MAX_PROMPTS) { dropped = merged.length - MAX_PROMPTS; merged = merged.slice(0, MAX_PROMPTS); }
        state.customPrompts = merged;
        if (!safeSetItem('gpt_customPrompts', JSON.stringify(state.customPrompts))) {
          showToast('导入失败：存储空间不足', 'error');
          return;
        }
        renderPrompts();
        showToast('已导入 ' + fresh.length + ' 条焚决' +
          (imported.length - fresh.length > 0 ? '（' + (imported.length - fresh.length) + ' 条重复已跳过）' : '') +
          (dropped > 0 ? '（超出上限 ' + dropped + ' 条已丢弃）' : ''));
      } catch (err) {
        showToast('导入失败: ' + formatErr(err), 'error');
      }
    };
    reader.readAsText(file);
  };
  input.click();
}


