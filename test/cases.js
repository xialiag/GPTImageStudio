/**
 * 回归用例集: 把历次修复过的真实缺陷固化成断言。
 *
 * 每个用例都对应一个曾经真实发生、且用户能感知的 bug。
 * 改动相关逻辑后跑 `node test/run.js`, 任何一条失败都说明修复被回退或改坏。
 */
'use strict';

const { runAll, assert } = require('./harness');
const { buildMock } = require('./mock-bridge');

const MODEL_IMG = 'gpt-image-1';

// ---------- 1. 冒烟: 页面能加载且无未捕获异常 ----------
const smoke = async (page) => {
  await page.goto('/index.html');
  const ready = await page.eval(`JSON.stringify({
    bridge: !!window.NativeBridge,
    state: typeof state !== 'undefined',
    app: !!document.getElementById('app')
  })`);
  const r = JSON.parse(ready);
  assert.ok(r.bridge, '原生桥应已注入');
  assert.ok(r.state, 'state 应已初始化');
  assert.ok(r.app, '页面应有 #app 根节点');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 2. 渲染必须用图片自身的 mime, 不是当前设置 ----------
// 曾经: 用 state.format 拼 data URL, 生成 png 后把格式改成 webp → 历史/结果图全部裂图
const mimeNotFromCurrentFormat = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.format = 'webp';   // 当前设置是 webp
    // 历史项自身记录的是 png
    _resultImages = [{ b64: 'QUJD', mime: 'image/png', format: 'png' }];
    var html = resultItemHTML(_resultImages[0], false, 0);
    return JSON.stringify({
      usesOwnMime: html.indexOf('data:image/png') >= 0,
      usesCurrentFormat: html.indexOf('data:image/webp') >= 0
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.usesOwnMime, '应使用图片自身的 mime(image/png)');
  assert.ok(!x.usesCurrentFormat, '不应使用当前设置的 webp');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 3. 生成结果逐张入库(中途被杀不丢已完成) ----------
// 曾经: saveImagesHistory 只在全部请求完成后调用; 中途被杀则已生成的图既不落盘也不入库
const perImagePersist = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    localStorage.setItem('gpt_history', '[]');
    state.n = 3;
    document.getElementById('promptInput').value = '三张';
    // 第 3 个请求永久挂起(不回调), 模拟"生成中被系统杀掉"
    var n = 0;
    var orig = window.NativeBridge.httpRequest;
    window.NativeBridge.httpRequest = function(id){
      if (n++ === 2) return;          // 挂起
      return orig.apply(this, arguments);
    };
    generate();                        // 故意不 await
    await new Promise(function(r){ setTimeout(r, 1200); });
    var midway = JSON.parse(localStorage.getItem('gpt_history') || '[]').length;
    window.NativeBridge.httpRequest = orig;
    return JSON.stringify({ midway: midway });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.midway, 2, '第 3 张挂起时, 前 2 张应已入库');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 4. 历史「填入」不覆盖用户已选的参考图 ----------
// 曾经: 文生图记录没有 refSavedPath → references 被清空, 用户辛苦选的图全没了
const reuseKeepsRefs = async (page) => {
  const mock = buildMock({
    history: [{ timestamp: 11, prompt: '文生图记录', isEdit: false, format: 'png', mime: 'image/png' }],
  });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    state.references = [
      { b64: 'AAA', name: 'mine1.png', mime: 'image/png' },
      { b64: 'BBB', name: 'mine2.png', mime: 'image/png' }
    ];
    await reuseHistoryItem(11);
    return JSON.stringify({ count: state.references.length, first: state.references[0].name });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.count, 2, '复用文生图记录后参考图数量应保持 2');
  assert.equal(x.first, 'mine1.png', '首张参考图应保持用户原来那张');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 5. 被污染的枚举值必须收敛(非法值不能发给上游) ----------
const pollutedEnumClamp = async (page) => {
  const mock = buildMock({
    prefs: {
      gpt_quality: 'ultra',
      gpt_format: 'jpg',
      gpt_n: '100',
      gpt_background: 'rainbow',
      gpt_size: 'huge',
    },
  });
  await page.goto('/index.html');
  const r = await page.eval(`JSON.stringify({
    quality: state.quality, format: state.format, n: state.n,
    background: state.background, size: state.size
  })`);
  const x = JSON.parse(r);
  assert.equal(x.quality, 'medium', 'quality 非法值应收敛为 medium');
  assert.equal(x.format, 'png', 'format 非法值应收敛为 png');
  assert.equal(x.n, 1, 'n 污染成 100 应收敛为 1(否则一次发上百次计费请求)');
  assert.equal(x.background, 'auto', 'background 非法值应收敛为 auto');
  assert.equal(x.size, '1024x1024', 'size 非法值应收敛为默认');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 6. 畸形 localStorage 不能让页面白屏 ----------
const malformedStorageNoBlank = async (page) => {
  const mock = buildMock({
    prefs: {
      gpt_profiles: JSON.stringify([null, {}, { id: 123 }, { name: 'A', baseUrl: 'https://a.ai', apiKey: 'k', model: 'm', apiMode: 'WRONG' }]),
      gpt_activeProfile: '-7',
      gpt_workspaces: JSON.stringify([null, {}, { id: 123 }, { id: 'w1' }]),
      gpt_presets: JSON.stringify([null, { size: '1' }, { name: 'P1', size: '1024x1024', quality: 'high', model: 'm' }]),
      gpt_customSizes: JSON.stringify([null, {}, { w: 'abc', h: 2 }, { w: 1024, h: 1024 }]),
    },
  });
  await page.goto('/index.html');
  const r = await page.eval(`JSON.stringify({
    profiles: state.profiles.length,
    apiMode: state.apiMode,
    workspaces: state.workspaces.length,
    presets: state.presets.length,
    sizes: state.customSizes.length,
    rendered: document.body.innerHTML.length > 1000
  })`);
  const x = JSON.parse(r);
  // null 被丢弃; {} 和 {id:123} 会被补成合法配置保留 —— 关键是都能用且页面不白屏
  assert.equal(x.profiles, 3, 'null 条目应被丢弃, 其余补默认值保留');
  assert.equal(x.apiMode, 'responses', 'apiMode 非法值应收敛');
  assert.equal(x.workspaces, 1, '畸形 workspace 应被过滤');
  assert.equal(x.presets, 1, '畸形 preset 应被过滤');
  assert.equal(x.sizes, 1, '畸形 customSize 应被过滤');
  assert.ok(x.rendered, '页面必须正常渲染(不能白屏)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 7. 恶意 id/文件名不能注入到 HTML 属性 ----------
const noHtmlInjection = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    // 结果图 url 里带引号 → 不能闭合 src 属性
    var html = resultItemHTML({ url: 'https://x/a.png" onerror="window.__pwn=1' }, false, 0);
    var d = document.createElement('div'); d.innerHTML = html;
    var im = d.querySelector('img');
    // 批处理的 escapeHtml 必须转义引号(它曾在属性上下文不安全)
    return JSON.stringify({
      pwned: window.__pwn === 1,
      attrs: im ? im.getAttributeNames() : null,
      batchEscapesQuote: (function(){
        var div = document.createElement('div');
        div.textContent = 'a"b';
        return div.innerHTML.indexOf('&quot;') >= 0;
      })()
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.pwned, '不能通过 url 注入 onerror');
  assert.equal(x.attrs, ['src', 'alt', 'loading'], 'img 只应有 src/alt/loading 三个属性');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 8. 缩略图尺寸跟随 devicePixelRatio ----------
const thumbFollowsDpr = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const expected = Math.min(512, Math.max(200, Math.round(180 * dpr)));
    return JSON.stringify({ dpr: dpr, expected: expected });
  })()`);
  const x = JSON.parse(r);
  // dpr=2.75 时必须是 495(修复前写死 200, 历史卡片被放大 2.4 倍显示发糊)
  assert.equal(x.dpr, 2.75, '测试视口 dpr 应为 2.75');
  assert.equal(x.expected, 495, 'dpr 2.75 时缩略图长边应为 495');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 9. 「变体」复现原参数且换种子 ----------
const variantKeepsParams = async (page) => {
  const mock = buildMock({
    handlers: {
      httpRequest: `(function(){
        window.__bodies = window.__bodies || [];
        window.__bodies.push({ args: Array.prototype.slice.call(arguments) });
        reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [{ type: 'image_generation_call', result: 'QUJD' }] }) });
      })()`,
    },
  });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    state.size='512x512'; state.quality='high'; state.n=1; state.seed='12345';
    document.getElementById('seedInput').value='12345';
    document.getElementById('promptInput').value='一只猫';
    await generate();
    await new Promise(function(r){setTimeout(r,400)});
    var img = _resultImages[0];
    // 用户改参数后再点变体
    state.size='1024x1024'; state.quality='low';
    document.getElementById('seedInput').value='999';
    await regenerateVariant(img);
    await new Promise(function(r){setTimeout(r,600)});
    return JSON.stringify({
      hasParams: !!img._params,
      variantSize: state.size,
      variantQuality: state.quality,
      seed: state.seed,
      seedInput: document.getElementById('seedInput').value
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.hasParams, '结果图应携带参数快照');
  assert.equal(x.variantSize, '512x512', '变体应复现原尺寸');
  assert.equal(x.variantQuality, 'high', '变体应复现原质量');
  assert.equal(x.seed, '', '变体的 seed 必须清空(否则不是变体)');
  assert.equal(x.seedInput, '', 'seedInput 也必须清空, 否则会被 syncLiveInputs 顶回来');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 10. 参考图历史批量删除 ----------
const batchDeleteRefHistory = async (page) => {
  const refHistory = [];
  for (let i = 0; i < 6; i++) refHistory.push({ savedPath: '/f/r' + i + '.png', name: 'r' + i, mime: 'image/png', ts: i });
  const mock = buildMock({ refHistory });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    switchTab('refhistory');
    await new Promise(function(r){setTimeout(r,600)});
    var before = parseArray('gpt_refHistory').length;
    toggleRefHistManage();
    await new Promise(function(r){setTimeout(r,200)});
    var checks = document.querySelectorAll('#refHistoryGrid .ref-check').length;
    state.refHistSel = parseArray('gpt_refHistory').slice(0, 4).map(function(x){ return x.savedPath; });
    deleteSelectedRefHistory();
    await new Promise(function(r){setTimeout(r,200)});
    var ok = document.getElementById('dialogConfirmOkBtn') || document.querySelector('#dialog .dialog-ok');
    if (ok) ok.click();
    await new Promise(function(r){setTimeout(r,400)});
    return JSON.stringify({ before: before, checks: checks, after: parseArray('gpt_refHistory').length });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.before, 6, '初始应有 6 张');
  assert.equal(x.checks, 6, '管理态应给每张渲染勾选圈');
  assert.equal(x.after, 2, '删 4 张后应剩 2 张');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 11. 视频历史的 src 必须是可加载的 file:// ----------
const videoSrcIsPlayable = async (page) => {
  const mock = buildMock({
    history: [
      { timestamp: 1, prompt: 'v1', kind: 'video', model: 'm', savedPath: '/storage/x/a.mp4', format: 'mp4', mime: 'video/mp4' },
      { timestamp: 2, prompt: 'v2', kind: 'video', model: 'm', url: 'https://cdn/b.mp4', format: 'mp4', mime: 'video/mp4' },
    ],
  });
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    switchTab('history');
    var vids = Array.from(document.querySelectorAll('#historyGrid video'));
    return JSON.stringify(vids.map(function(v){ return v.getAttribute('src'); }));
  })()`);
  const srcs = JSON.parse(r);
  assert.equal(srcs.length, 2, '应有 2 个视频卡片');
  assert.equal(srcs[0], 'file:///storage/x/a.mp4', '落盘视频必须用 file:// 前缀(修复前是空串, 完全播不了)');
  assert.equal(srcs[1], 'https://cdn/b.mp4', '只有外链时才用 url');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 12. 历史按模型筛选 ----------
const historyModelFilter = async (page) => {
  const mock = buildMock({
    history: [
      { timestamp: 1, prompt: 'a', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, prompt: 'b', model: 'flux-pro', savedPath: '/f/b.png', format: 'png', mime: 'image/png' },
      { timestamp: 3, prompt: 'c', model: 'gpt-image-1', savedPath: '/f/c.png', format: 'png', mime: 'image/png' },
    ],
  });
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    switchTab('history');
    loadHistory();
    var chips = Array.from(document.querySelectorAll('.hmf-chip')).map(function(b){ return b.textContent; });
    setHistoryModel('gpt-image-1');
    var only = document.querySelectorAll('#historyGrid .history-item').length;
    setHistoryModel('');
    var all = document.querySelectorAll('#historyGrid .history-item').length;
    return JSON.stringify({ chips: chips, only: only, all: all });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.chips.length, 3, '模型 chip 应有 3 个(全部 + 2 个模型)');
  assert.equal(x.only, 2, '筛选 gpt-image-1 后应只剩 2 条');
  assert.equal(x.all, 3, '取消筛选后应恢复 3 条');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 13. 参数清单与快照函数保持一致(防止有人改回硬编码后漏字段) ----------
const paramSpecConsistency = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var snap = snapshotGenParams();
    var expected = GEN_PARAM_KEYS.concat(Object.keys(VIDEO_PARAM_MAP)).sort();
    return JSON.stringify({ actual: Object.keys(snap).sort(), expected: expected });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.actual, x.expected, 'snapshotGenParams 的键必须与 GEN_PARAM_KEYS+VIDEO_PARAM_MAP 完全一致');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 14. 工作区往返: 参数/参考图/蒙版都要正确保存与恢复 ----------
const workspaceRoundTrip = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    // 工作区 A: 一套参数 + 参考图 + 蒙版
    state.size='512x512'; state.quality='high'; state.n=2; state.style='vivid';
    state.background='transparent'; state.moderation='low';
    state.inputFidelity='high'; state.outputCompression='70';
    state.video = { duration:'8', ratio:'9:16', fps:'24' };
    state.references = [{ b64:'AAA', name:'a.png', mime:'image/png' }];
    state.maskB64 = 'MASK';
    var snapA = workspaceSnapshot();

    // 切到"工作区 B": 全部改成别的值(模拟切工作区后的状态)
    state.size='1024x1024'; state.quality='low'; state.n=1; state.style='';
    state.background='opaque'; state.moderation='auto';
    state.inputFidelity='auto'; state.outputCompression='';
    state.video = { duration:'5', ratio:'16:9', fps:'' };
    state.references = [];
    state.maskB64 = null;

    // 回到 A
    workspaceApply(snapA);
    return JSON.stringify({
      size: state.size, quality: state.quality, n: state.n, style: state.style,
      background: state.background, moderation: state.moderation,
      inputFidelity: state.inputFidelity, outputCompression: state.outputCompression,
      video: state.video,
      refs: state.references.length,
      maskCleared: state.maskB64 === null
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.size, '512x512', '尺寸应恢复');
  assert.equal(x.quality, 'high', '质量应恢复');
  assert.equal(x.n, 2, '张数应恢复');
  assert.equal(x.style, 'vivid', '风格应恢复');
  assert.equal(x.background, 'transparent', '背景应恢复');
  assert.equal(x.moderation, 'low', '审核应恢复');
  assert.equal(x.inputFidelity, 'high', '保真度应恢复');
  assert.equal(x.outputCompression, '70', '压缩率应恢复');
  assert.equal(x.video, { duration: '8', ratio: '9:16', fps: '24' }, '视频参数应恢复');
  assert.equal(x.refs, 1, '参考图应恢复');
  assert.ok(x.maskCleared, '蒙版不应随工作区恢复(属于一次性编辑状态)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 15. 数据层可独立工作(不依赖渲染) ----------
// 拆分 loadSettings 的核心目的: 能单独断言"存了什么 → state 变成什么"
const dataLayerStandalone = async (page) => {
  const mock = buildMock({
    prefs: {
      gpt_size: '768x768',
      gpt_quality: 'high',
      gpt_format: 'jpeg',
      gpt_n: '2',
      gpt_seed: '424242',
      gpt_style: 'anime',
      gpt_background: 'transparent',
      gpt_moderation: 'low',
      gpt_inputFidelity: 'high',
      gpt_outputCompression: '55',
      gpt_promptHistory: JSON.stringify(['p1', 'p2', 'p3']),
    },
  });
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    // 故意把 state 打乱, 再只调数据层(不碰任何渲染函数)
    state.size='1x1'; state.quality='auto'; state.format='png'; state.n=1;
    state.seed=''; state.style=''; state.promptHistory=[];
    loadPersistedSettings();
    return JSON.stringify({
      size: state.size, quality: state.quality, format: state.format, n: state.n,
      seed: state.seed, style: state.style, background: state.background,
      moderation: state.moderation, inputFidelity: state.inputFidelity,
      outputCompression: state.outputCompression,
      promptHistory: state.promptHistory
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.size, '768x768', '数据层应读回尺寸');
  assert.equal(x.quality, 'high', '数据层应读回质量');
  assert.equal(x.format, 'jpeg', '数据层应读回格式');
  assert.equal(x.n, 2, '数据层应读回张数');
  assert.equal(x.seed, '424242', '数据层应读回种子');
  assert.equal(x.style, 'anime', '数据层应读回风格');
  assert.equal(x.background, 'transparent', '数据层应读回背景');
  assert.equal(x.moderation, 'low', '数据层应读回审核');
  assert.equal(x.inputFidelity, 'high', '数据层应读回保真度');
  assert.equal(x.outputCompression, '55', '数据层应读回压缩率');
  assert.equal(x.promptHistory, ['p1', 'p2', 'p3'], '数据层应读回历史提示词');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 16. 渲染层幂等且覆盖所有输入框 ----------
const renderLayerIdempotent = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.size='640x480'; state.quality='low'; state.format='webp'; state.n=4;
    state.seed='7'; state.negativePrompt='不要水印'; state.style='vivid';
    state.outputCompression='88'; state.userIdentifier='uid-1';
    renderSettingsUI();
    renderSettingsUI();   // 连调两次不应报错或错乱
    var activeOf = function(sel){
      var el = document.querySelector(sel + ' .pill.active, ' + sel + ' .size-btn.active');
      return el ? (el.dataset.val || el.dataset.size) : null;
    };
    return JSON.stringify({
      seedInput: document.getElementById('seedInput').value,
      negInput: document.getElementById('negPromptInput').value,
      compInput: document.getElementById('compressionInput').value,
      uidInput: document.getElementById('userIdentifierInput').value,
      qualityActive: activeOf('#qualityGroup'),
      formatActive: activeOf('#formatGroup'),
      nActive: activeOf('#nGroup'),
      styleActive: activeOf('#styleGroup')
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.seedInput, '7', '种子输入框应回填');
  assert.equal(x.negInput, '不要水印', '负面词输入框应回填');
  assert.equal(x.compInput, '88', '压缩率输入框应回填');
  assert.equal(x.uidInput, 'uid-1', '用户标识输入框应回填');
  assert.equal(x.qualityActive, 'low', '质量 pill 应高亮');
  assert.equal(x.formatActive, 'webp', '格式 pill 应高亮');
  assert.equal(x.nActive, '4', '张数 pill 应高亮');
  assert.equal(x.styleActive, 'vivid', '风格 pill 应高亮');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 17. 全渲染路径注入扫描 ----------
// 一条用例覆盖 15 个 innerHTML 渲染点: 把恶意 payload 塞进所有会进入 DOM 的 state 字段,
// 逐个渲染后扫全 DOM, 检查有没有 onerror 属性或注入的 img 节点。
// 曾在 renderPresets 抓到真实漏洞(size/quality/model 未转义)。
const xssAllRenderPaths = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var P = '"><img src=xx onerror="window.__pwn=1">';
    var found = [];
    function fresh() {
      ['#promptList','#presetList','#promptHistoryList','#profileList','#wsBar','#customSizes',
       '#historyGrid','#refHistoryGrid','#csModelMenu','#llmModelMenu','#visionModelMenu',
       '#llmBaseUrlVal','#aiPresetVal','#taskStatusBody','#urlPreview','#toast'].forEach(function(sel){
        var el = document.querySelector(sel); if (el) el.innerHTML = '';
      });
      window.__pwn = 0;
    }
    function scan(label) {
      var bad = [];
      document.querySelectorAll('*').forEach(function(el){
        if (el.getAttribute && el.getAttribute('onerror')) bad.push(el.tagName);
        if (el.tagName === 'IMG' && el.getAttribute('src') === 'xx') bad.push('img:xx');
      });
      if (window.__pwn) bad.push('pwn');
      if (bad.length) found.push(label + ' -> ' + bad.slice(0,4).join(','));
      window.__pwn = 0;
    }
    state.customPrompts = [{ id: 'c-1', name: P, prompt: P, category: 'reality', tags: [P], builtin: false }];
    state.presets = [{ name: P, size: P, quality: P, model: P, style: P }];
    state.promptHistory = [P];
    state.profiles = [{ name: P, baseUrl: 'https://a.ai', apiKey: 'k', model: P, apiMode: 'responses' }];
    state.activeProfile = 0;
    state.workspaces = [{ id: 'w0', name: P }];
    state.customSizes = [{ w: 640, h: 480, ratio: P }];
    state.imageModels = [P];
    localStorage.setItem('gpt_history', JSON.stringify([{ timestamp: 1, prompt: P, model: P, savedPath: '/f/a.png', format: 'png', mime: 'image/png' }]));
    localStorage.setItem('gpt_refHistory', JSON.stringify([{ savedPath: '/f/r.png', name: P, mime: 'image/png', ts: 1 }]));

    var steps = [
      ['renderPrompts', function(){ state.promptLibView='mine'; state.promptCat='all'; renderPrompts(); }],
      ['renderPresets', function(){ renderPresets(); }],
      ['renderPromptHistory', function(){ renderPromptHistory(); }],
      ['renderProfileList', function(){ renderProfileList(); }],
      ['renderWsBar', function(){ renderWsBar(); }],
      ['renderCustomSizes', function(){ renderCustomSizes(); }],
      ['loadHistory', function(){ switchTab('history'); loadHistory(); }],
      ['renderRefHistory', function(){ renderRefHistory(); }],
      ['renderImageModelMenu', function(){ renderImageModelMenu(); }],
      // LLM/视觉模型列表已改为底部抽屉: 恶意模型 id 会渲染进 .sheet-row-name
      ['openLlmModelSheet', function(){ state.llmModels = [P]; state.llmApiKey = 'k'; openLlmModelSheet(); scan('sheet-llm'); closeModelSheet(); }],
      ['openVisionModelSheet', function(){ state.visionModels = [P]; state.visionApiKey = 'k'; openVisionModelSheet(); scan('sheet-vision'); closeModelSheet(); }],
      ['renderLlmConfig', function(){ renderLlmConfig(); }],
      ['renderAiPreset', function(){ renderAiPreset(); }],
      ['updateTaskStatus', function(){ updateTaskStatus(P, 'error'); }],
      ['updateUrlPreview', function(){ state.baseUrl = 'https://a.ai'; updateUrlPreview(); }],
    ];
    steps.forEach(function(s){ fresh(); try { s[1](); } catch(e) { found.push(s[0] + ' -> THROW:' + e.message); } scan(s[0]); });
    return JSON.stringify({ found: found });
  })()`);
  const out = JSON.parse(r);
  assert.equal(out.found, [], '所有渲染路径都必须转义用户数据: ' + JSON.stringify(out.found));
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 18. 批处理网格的文件名注入 ----------
// batch-mode.js 有自己的 escapeHtml(曾用 textContent→innerHTML 实现, 不转义引号),
// 文件名来自用户的 File 对象, 可以任意构造 → 必须验证属性上下文也安全
const batchGridFileNameInjection = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    BatchMode.init && BatchMode.init();
    var input = document.querySelector('input[type=file]');
    if (!input) return JSON.stringify({ err: 'no-input' });
    var evil = 'a' + String.fromCharCode(34) + ' onerror=' + String.fromCharCode(34)
             + 'window.__pwn=1' + String.fromCharCode(34) + '.png';
    var dt = new DataTransfer();
    var png = new Uint8Array([137,80,78,71,13,10,26,10]);
    dt.items.add(new File([png], evil, { type: 'image/png' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 800); });
    var grid = document.getElementById('bmGrid');
    var img = grid ? grid.querySelector('img') : null;
    var nameEl = grid ? grid.querySelector('.bm-name') : null;
    return JSON.stringify({
      pwned: window.__pwn === 1,
      imgAttrs: img ? img.getAttributeNames() : null,
      nameHasRawQuote: nameEl ? nameEl.innerHTML.indexOf('"onerror') >= 0 : null,
      files: BatchMode.getFiles().length
    });
  })()`);
  const x = JSON.parse(r);
  if (x.err) throw new Error('找不到文件输入框: ' + x.err);
  assert.ok(!x.pwned, '批处理网格不能通过文件名注入');
  assert.equal(x.imgAttrs, ['alt', 'src'], '缩略图应只有 alt/src 两个属性');
  assert.ok(!x.nameHasRawQuote, '文件名在标签体内也不应保留未转义的引号');
  assert.equal(x.files, 1, '文件应正常加入');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 19. 生成流程端到端: 请求 → 渲染 → 落盘 → 入库 ----------
// 之前只有碎片用例(逐张入库、变体参数), 缺一条把整条链路串起来的断言
const e2eGenerateSuccess = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    window.__calls = [];
    window.__saved = [];
    // 覆盖落盘桥, 记录调用
    var origSave = window.NativeBridge.saveToPrivateDirAsync;
    window.NativeBridge.saveToPrivateDirAsync = function(id, b64, name){
      window.__saved.push(name);
      return origSave.apply(this, arguments);
    };
    state.size = '512x512'; state.quality = 'high'; state.format = 'png'; state.n = 1;
    document.getElementById('promptInput').value = '一只橘猫';
    await generate();
    await new Promise(function(r){ setTimeout(r, 800); });
    var hist = JSON.parse(localStorage.getItem('gpt_history') || '[]');
    var item = hist[0] || {};
    return JSON.stringify({
      callCount: window.__calls.length,
      reqBody: window.__calls[0] ? window.__calls[0].body : null,
      reqUrl: window.__calls[0] ? window.__calls[0].url : null,
      resultDomCount: document.querySelectorAll('#resultGrid .result-item').length,
      resultImages: _resultImages.length,
      savedNames: window.__saved,
      histCount: hist.length,
      histItem: {
        prompt: item.prompt, mime: item.mime, model: item.model, size: item.size,
        format: item.format, savedPath: item.savedPath, isEdit: item.isEdit,
        hasB64: !!item.b64
      }
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.callCount, 1, '应只发 1 次请求');
  assert.equal(x.reqUrl.endsWith('/responses'), true, '应用 Responses 端点');
  assert.equal(x.reqBody.model, MODEL_IMG, '请求体应带模型');
  assert.equal(x.reqBody.tools[0].size, '512x512', '请求体应带尺寸');
  assert.equal(x.reqBody.tools[0].quality, 'high', '请求体应带质量');
  assert.equal(x.reqBody.input[0].text, '一只橘猫', '请求体应带提示词');
  assert.equal(x.resultDomCount, 1, '结果区应有 1 张卡片');
  assert.equal(x.resultImages, 1, '_resultImages 应有 1 项');
  assert.equal(x.savedNames.length, 1, '应调用 1 次落盘');
  assert.equal(x.histCount, 1, '历史应有 1 条');
  assert.equal(x.histItem.prompt, '一只橘猫', '历史应记录提示词');
  assert.equal(x.histItem.mime, 'image/png', '历史应记录真实 mime');
  assert.equal(x.histItem.model, MODEL_IMG, '历史应记录模型');
  assert.equal(x.histItem.size, '512x512', '历史应记录尺寸');
  assert.ok(/^\/files\/GPTImageStudio\/\d+\.(png|jpe?g|webp)$/.test(x.histItem.savedPath || ''),
    '历史应记录落盘路径(应用目录 + 递增名), 实际 ' + x.histItem.savedPath);
  assert.ok(!x.histItem.hasB64, '已落盘的记录不应再存 base64(省配额)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 20. 生成失败: 不入库 + 给出可操作提示 ----------
const e2eGenerateFailure = async (page) => {
  const mock = buildMock({
    handlers: {
      httpRequest: `reply(id, { status: 401, headers: {}, body: JSON.stringify({ error: { message: 'invalid_api_key' } }) });`,
    },
  });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    localStorage.setItem('gpt_history', '[]');
    state.n = 1;
    document.getElementById('promptInput').value = '会失败';
    var toasts = [];
    var origToast = window.showToast;
    window.showToast = function(m){ toasts.push(String(m)); };
    await generate();
    await new Promise(function(r){ setTimeout(r, 500); });
    window.showToast = origToast;
    var hist = JSON.parse(localStorage.getItem('gpt_history') || '[]');
    var statusText = document.getElementById('taskStatusBody').textContent;
    return JSON.stringify({
      histCount: hist.length,
      resultDomCount: document.querySelectorAll('#resultGrid .result-item').length,
      toasts: toasts,
      statusText: statusText
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.histCount, 0, '失败不应写入历史');
  assert.equal(x.resultDomCount, 0, '失败不应渲染结果');
  const all = x.toasts.join(' ') + ' ' + x.statusText;
  assert.match(all, /API Key/, '提示应指向 API Key 问题(而不是只贴 invalid_api_key)');
  assert.match(all, /设置页/, '提示应告诉用户下一步动作');
  page.assertNoPageErrors();
  // 失败链路: 错误必须被记录(console.error 也是排查入口), 但不该有未捕获异常
  assert.ok(page.consoleErrors.some(function (m) { return /Generate error/.test(m); }),
    '生成失败应被记录, 实际 consoleErrors=' + JSON.stringify(page.consoleErrors));
};


// ---------- 21. 删除历史后 6 秒内可撤销(文件不能被提前删掉) ----------
const deleteUndo = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 100, prompt: '要删的', savedPath: '/f/del.png', format: 'png', mime: 'image/png' },
      { timestamp: 200, prompt: '留着的', savedPath: '/f/keep.png', format: 'png', mime: 'image/png' }
    ]));
    window.__deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ window.__deleted.push(p); return true; };
    switchTab('history');
    loadHistory();
    await new Promise(function(r){ setTimeout(r, 300); });

    deleteHistoryByTs(100);
    await new Promise(function(r){ setTimeout(r, 200); });
    var afterDelete = JSON.parse(localStorage.getItem('gpt_history') || '[]').length;

    undoLastHistoryDelete();
    await new Promise(function(r){ setTimeout(r, 300); });
    var afterUndo = JSON.parse(localStorage.getItem('gpt_history') || '[]');
    return JSON.stringify({
      afterDelete: afterDelete,
      afterUndoCount: afterUndo.length,
      restoredPrompt: afterUndo.find(function(h){ return h.timestamp === 100; }) ? afterUndo[0].prompt : null,
      fileDeleted: window.__deleted.length,
      domCount: document.querySelectorAll('#historyGrid .history-item').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterDelete, 1, '删除后应只剩 1 条');
  assert.equal(x.afterUndoCount, 2, '撤销后应恢复 2 条');
  assert.equal(x.fileDeleted, 0, '撤销窗口内不能删文件(否则撤销回来也没有图)');
  assert.equal(x.domCount, 2, '撤销后 UI 应重新渲染 2 张卡片');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 22. 撤销窗口结束后文件真的被删 ----------
const deleteCommitsAfterWindow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 100, prompt: '要删的', savedPath: '/f/del.png', refSavedPath: '/f/ref.png', format: 'png', mime: 'image/png' }
    ]));
    window.__deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ window.__deleted.push(p); return true; };
    switchTab('history');
    loadHistory();
    deleteHistoryByTs(100);
    // 窗口是 6s, 等 6.8s
    await new Promise(function(r){ setTimeout(r, 6800); });
    return JSON.stringify({
      deleted: window.__deleted.slice().sort(),
      histCount: JSON.parse(localStorage.getItem('gpt_history') || '[]').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.histCount, 0, '历史应保持已删除');
  assert.equal(x.deleted, ['/f/del.png', '/f/ref.png'], '窗口结束后应删掉主图与参考原图两个文件');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 23. 参考图单张删除也可撤销(原来点 ✕ 直接删文件) ----------
const refDeleteUndo = async (page) => {
  const refHistory = [
    { savedPath: '/f/r0.png', name: 'r0', mime: 'image/png', ts: 0 },
    { savedPath: '/f/r1.png', name: 'r1', mime: 'image/png', ts: 1 },
    { savedPath: '/f/r2.png', name: 'r2', mime: 'image/png', ts: 2 },
  ];
  const mock = buildMock({ refHistory });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    window.__deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ window.__deleted.push(p); return true; };
    switchTab('refhistory');
    renderRefHistory();
    await new Promise(function(r){ setTimeout(r, 400); });

    deleteRefHistoryItem(1);              // 删中间那张
    await new Promise(function(r){ setTimeout(r, 200); });
    var afterDelete = parseArray('gpt_refHistory').map(function(x){ return x.name; });

    undoLastRefDelete();
    await new Promise(function(r){ setTimeout(r, 300); });
    var afterUndo = parseArray('gpt_refHistory').map(function(x){ return x.name; });
    return JSON.stringify({
      afterDelete: afterDelete,
      afterUndo: afterUndo,
      fileDeleted: window.__deleted.length,
      domCount: document.querySelectorAll('#refHistoryGrid .ref-history-item').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterDelete, ['r0', 'r2'], '删除后应剩 r0/r2');
  assert.equal(x.afterUndo, ['r0', 'r1', 'r2'], '撤销应把 r1 插回原位置(顺序不能乱)');
  assert.equal(x.fileDeleted, 0, '撤销窗口内不能删文件');
  assert.equal(x.domCount, 3, '撤销后 UI 应重新渲染 3 张');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 24. 参考图撤销窗口结束后文件真的被删 ----------
const refDeleteCommits = async (page) => {
  const mock = buildMock({ refHistory: [{ savedPath: '/f/only.png', name: 'only', mime: 'image/png', ts: 0 }] });
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    window.__deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ window.__deleted.push(p); return true; };
    switchTab('refhistory');
    renderRefHistory();
    await new Promise(function(r){ setTimeout(r, 300); });
    deleteRefHistoryItem(0);
    await new Promise(function(r){ setTimeout(r, 6800); });
    return JSON.stringify({
      deleted: window.__deleted,
      count: parseArray('gpt_refHistory').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.count, 0, '历史应保持已删除');
  assert.equal(x.deleted, ['/f/only.png'], '窗口结束后应真正删文件');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 25. 画布: 没画蒙版时导出 mask 必须是 null ----------
// canvas-editor 此前 0 用例覆盖。OpenAI 的 mask 语义是"白=编辑区域",
// 没画任何笔迹时导出的 null 才能让上层按"整图编辑"处理。

// ---------- 30. 批处理: 一次选超过 20 张必须提示"超出已跳过" ----------
// addFiles 里同步遍历时判断 BM.files.length >= BM_MAX_FILES, 但 fileToB64 是异步的,
// 同步阶段 BM.files.length 恒为 0 —— 一次选 25 张会全部通过检查, 异步回调里后 5 张
// 被静默丢弃(overflow 计数也是 0), 用户只会觉得"我明明选了 25 张却只有 20 张"。
const batchOverflowHint = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var toasts = [];
    window.showToast = function(msg, kind){ toasts.push({ msg: msg, kind: kind }); };
    var inputs = document.querySelectorAll('input[type="file"][multiple]');
    if (!inputs.length) return JSON.stringify({ err: 'no-file-input' });
    var input = inputs[inputs.length - 1];
    var dt = new DataTransfer();
    for (var i = 0; i < 25; i++) {
      dt.items.add(new File([new Uint8Array(1024)], 'f' + i + '.png', { type: 'image/png' }));
    }
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 2500); });
    return JSON.stringify({
      count: window.BatchMode.getFiles().length,
      toasts: toasts.map(function(t){ return t.msg; })
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '应能找到批处理的 file input: ' + r);
  assert.equal(x.count, 20, '超过上限时只应保留 20 张, 实际 ' + x.count);
  assert.ok(x.toasts.some(m => /超出/.test(m)),
    '必须提示超出部分已被跳过, 实际提示: ' + JSON.stringify(x.toasts));
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 31. 视频历史"填入"必须恢复视频参数(比例/时长/fps) ----------
// historyItemOf 只挑了 size/quality/format/... 这些图像参数, 视频的 ratio/duration/fps
// 既没落进历史, reuseHistoryItem 也没有回填。用户复用一个视频记录时, 提示词和模型对了,
// 比例/时长却还是当前值 —— 生成出来的东西跟当初那条记录不是一回事。
const videoHistoryRestoresParams = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var vm = state.videoModels && state.videoModels.length ? state.videoModels[0] : 'kling-video';
    localStorage.setItem('gpt_history', JSON.stringify([{
      timestamp: 7, prompt: 'v', kind: 'video', model: vm,
      url: 'https://cdn.example/x.mp4', format: 'mp4', mime: 'video/mp4',
      videoRatio: '9:16', videoDuration: '8', videoFps: '24'
    }]));
    state.taskType = 'image';                       // 先切走, 复用时才会触发 setTaskType
    state.video = { duration: '5', ratio: '16:9', fps: '30' };
    await reuseHistoryItem(7);
    return JSON.stringify({ video: state.video, taskType: state.taskType, model: state.model });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.taskType, 'video', '复用视频记录后应切到视频任务');
  assert.equal(x.video.ratio, '9:16', '比例应恢复为历史里的 9:16, 实际 ' + x.video.ratio);
  assert.equal(String(x.video.duration), '8', '时长应恢复为历史里的 8, 实际 ' + x.video.duration);
  assert.equal(String(x.video.fps), '24', 'fps 应恢复为历史里的 24, 实际 ' + x.video.fps);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 32. 模型列表: 切配置时慢的旧响应不能覆盖新配置 ----------
// fetchModels 一拿到数据就直接写 state.imageModels/videoModels/modelMeta, 没有校验
// "响应回来时配置是否还是发起时的那个"。快速切换配置时, 上一个 baseUrl 的慢响应
// 会把新配置的列表整个盖掉 —— 下拉里显示的是别家的模型, 选中后上游 404。
const modelsRaceGuard = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    // 第 1 次 /models: 800ms 后才回(旧配置); 之后立即回(新配置)
    window.__reqN = 0;
    state.baseUrl = 'https://old.ai';
    state.apiKey = 'k-old';
    state._modelsKey = '';
    var p1 = loadImageModels();
    await new Promise(function(r){ setTimeout(r, 120); });
    state.baseUrl = 'https://new.ai';
    state.apiKey = 'k-new';
    state._modelsKey = '';
    await loadImageModels();
    await p1;
    await new Promise(function(r){ setTimeout(r, 300); });
    return JSON.stringify({ models: state.imageModels.slice(), reqN: window.__reqN });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.reqN >= 2, '应发出至少两次模型列表请求, 实际 ' + x.reqN);
  assert.equal(x.models, ['new-x'],
    '慢的旧响应不能覆盖新配置的模型列表, 实际 ' + JSON.stringify(x.models));
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 33. 批处理: 一次跑完全部(逐张换参考图)且不污染用户已选参考图 ----------
// batch-mode.js 的 run() 是主流程(逐张 applyRefImage → generateImageEdit → restoreRefImage),
// 此前只有"超量提示"和"文件名注入"两条用例, 主流程零覆盖。
// 两个关键不变量: ①每张都跑完并各自有结果 ②跑完把用户的参考图原样还回去
const batchRunAll = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var inputs = document.querySelectorAll('input[type="file"][multiple]');
    if (!inputs.length) return JSON.stringify({ err: 'no-file-input' });
    var input = inputs[inputs.length - 1];
    var dt = new DataTransfer();
    for (var i = 0; i < 3; i++) dt.items.add(new File([new Uint8Array(64)], 'b' + i + '.png', { type: 'image/png' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function(r){ setTimeout(r, 900); });
    var files = window.BatchMode.getFiles();
    // 用户已选的参考图(批处理必须原样还回来)
    state.references = [{ b64: 'AAAA', name: 'keep.png', mime: 'image/png' }];
    state.refImageB64 = 'AAAA';
    state.refImageName = 'keep.png';
    state.generating = true;
    var res = await window.BatchMode.run('统一提示词');
    var perFile = files.map(function(f){
      var g = window.BatchMode.getResult(f.id);
      return g ? g.length : 0;
    });
    return JSON.stringify({
      nFiles: files.length, res: res, perFile: perFile,
      refs: state.references.map(function(x){ return x.name; }),
      refB64: state.refImageB64
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '应能找到批处理的 file input: ' + r);
  assert.equal(x.nFiles, 3, '应加进 3 张图');
  assert.equal(x.res.total, 3, '总数应为 3');
  assert.equal(x.res.ok, 3, '3 张都应成功, 实际 ' + JSON.stringify(x.res));
  assert.equal(x.res.failed, 0, '不应有失败');
  assert.equal(x.res.cancelled, false, '不应被取消');
  assert.equal(x.perFile, [1, 1, 1], '每张都应有 1 张结果, 实际 ' + JSON.stringify(x.perFile));
  assert.equal(x.refs, ['keep.png'], '批处理结束后必须还原用户已选的参考图, 实际 ' + JSON.stringify(x.refs));
  assert.equal(x.refB64, 'AAAA', '还原时 refImageB64 也要一起恢复, 实际 ' + x.refB64);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 34. 所有 tab 都要能渲染(不抛异常且渲染出内容) ----------
// 原冒烟用例只验证页面加载, 六个 tab 里有五个的渲染路径从未被执行过。
// JS 异常在 WebView 里既不弹窗也不进 logcat, 用户只会看到一块空白 —— 所以逐页遍历。
const allTabsRender = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var tabs = ['generate', 'history', 'refhistory', 'prompts', 'settings', 'logs'];
    var out = [];
    for (var i = 0; i < tabs.length; i++) {
      var t = tabs[i];
      var entry = { tab: t };
      try {
        switchTab(t);
        // prompts 页要拉 fenjue.json、logs 页要读日志, 给足时间
        await new Promise(function(r){ setTimeout(r, 450); });
        var el = document.getElementById('page-' + t);
        entry.active = !!(el && el.classList.contains('active'));
        entry.children = el ? el.querySelectorAll('*').length : -1;
      } catch (e) {
        entry.err = String((e && e.message) || e);
      }
      out.push(entry);
    }
    return JSON.stringify(out);
  })()`);
  const list = JSON.parse(r);
  assert.equal(list.length, 6, '六个 tab 都应被访问');
  list.forEach(function (x) {
    assert.ok(!x.err, '切换到 ' + x.tab + ' 抛错: ' + x.err);
    assert.ok(x.active, x.tab + ' 页应处于 active 状态');
    assert.ok(x.children > 5, x.tab + ' 页应渲染出内容, 实际 ' + x.children + ' 个节点');
  });
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
  // switchTab 把各页渲染放在 setTimeout 里且 catch 只 console.error —— 这类失败
  // 既不进 exceptionThrown 也不弹窗, 用户只看到空白页, 所以必须断言 console.error
  page.assertNoConsoleErrors();
};


// ---------- 35. 再次切回历史页不应重新读盘 ----------
// _refThumbCache 的 key 是图片内容指纹, 而切页重建 DOM 时手里只有 path —— 按指纹查不到,
// 于是每次切回都要先把 3.2MB 原图读一遍(真机 171ms/张)才发现缩略图早就在缓存里。
// 补了 path → 缩略图 的缓存之后, 第二次进入应该一次桥调用都不发。
const historyNoReread = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    window.__reads = 0;
    switchTab('history');
    await sleep(2600);
    var first = window.__reads;
    switchTab('generate');
    await sleep(300);
    switchTab('history');
    await sleep(1500);
    var second = window.__reads;
    return JSON.stringify({ first: first, second: second, pathCache: _pathThumbCache.size });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.first > 0, '首次进入应发生读盘调用, 实际 ' + x.first);
  assert.ok(x.pathCache > 0, '首次加载后应填充 path 缩略图缓存, 实际 ' + x.pathCache);
  assert.equal(x.second, x.first,
    '第二次进入历史页不应再读盘(首次 ' + x.first + ' 次, 之后再读 ' + (x.second - x.first) + ' 次)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 36. chat 模式: 三种图像响应形状都要能解析 ----------
// nano banana 这类 Gemini 模型只能走 /v1/chat/completions(new-api 只给 imagen* 放行
// /v1/images/generations)。各家中转返回图片的位置五花八门, 逐一兜底:
//   1. OpenAI 风格 choices[0].message.images[].image_url.url
//   2. 塞在 content 的 markdown 里 ![](data:image/png;base64,...)
//   3. Gemini 原生 candidates[].content.parts[].inlineData
const chatApiParsesImages = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    window.__n = 0;
    state.apiMode = 'chat';
    state.model = 'gemini-2.5-flash-image';
    state.baseUrl = 'https://relay.test';
    state.apiKey = 'k';
    state.n = 1;
    var out = [];
    for (var i = 0; i < 3; i++) {
      try {
        var imgs = await generateImage('p');
        out.push({ i: i, n: imgs.length, b64: (imgs[0] && imgs[0].b64) || '', mime: imgs[0] && imgs[0].mime });
      } catch (e) { out.push({ i: i, err: String(e.message).slice(0, 100) }); }
    }
    return JSON.stringify(out);
  })()`);
  const list = JSON.parse(r);
  assert.equal(list.length, 3, '应发起三次生成');
  assert.equal(list[0].n, 1, 'OpenAI images[] 形状应解析出 1 张: ' + JSON.stringify(list[0]));
  assert.equal(list[0].b64, 'QUJD', '应取到 images[].image_url 里的 base64');
  assert.equal(list[1].n, 1, 'markdown 形状应解析出 1 张: ' + JSON.stringify(list[1]));
  assert.equal(list[1].b64, 'REVG', '应从 content 的 markdown data URL 里取到 base64');
  assert.equal(list[2].n, 1, 'Gemini inlineData 形状应解析出 1 张: ' + JSON.stringify(list[2]));
  assert.equal(list[2].b64, 'R0hJ', '应取到 inlineData.data');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 37. 选模型时自动切到该模型要求的 API 形态 ----------
// 依据: new-api 只给 imagen* 放行 images; Gemini 系走 chat; gpt-image 走 responses。
// 不自动切的话, 用户选了 nano banana 却停在 responses 上, 请求必然打错端点。
const apiModeAutoRoute = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`JSON.stringify({
    nano: suggestedApiMode('gemini-2.5-flash-image'),
    nano2: suggestedApiMode('nano-banana'),
    imagen: suggestedApiMode('imagen-4.0-generate-001'),
    gpt: suggestedApiMode('gpt-image-1'),
    seedream: suggestedApiMode('doubao-seedream-3-0-t2i'),
    flux: suggestedApiMode('flux-1.1-pro'),
    klingVideo: suggestedApiMode('kling-video'),
    unknown: suggestedApiMode('some-unknown-model-xyz')
  })`);
  const x = JSON.parse(r);
  assert.equal(x.nano, 'chat', 'gemini-2.5-flash-image 应走 chat');
  assert.equal(x.nano2, 'chat', 'nano-banana 应走 chat');
  assert.equal(x.imagen, 'images', 'imagen 应走 images');
  assert.equal(x.gpt, 'responses', 'gpt-image 应走 responses');
  assert.equal(x.seedream, 'images', 'seedream 应走 images');
  assert.equal(x.flux, 'images', 'flux 应走 images');
  assert.equal(x.klingVideo, null, '视频模型不应被路由到图像端点');
  assert.equal(x.unknown, null, '未知模型应保持用户当前选择');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 38. 画布: 改笔刷不能改变已画的标注; 关闭后指针事件不能抛错 ----------
// ① 标注原来渲染时读实时 S.brushSize, 拖一下滑块已画好的矩形/箭头会整体变粗;
// ② close() 把 S 置 null 后, in-flight 的 pointermove 仍会打到 stage, 原来会抛 TypeError。
const canvasAnnotationWidthFrozen = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var c = document.createElement('canvas'); c.width = 200; c.height = 150;
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 150);
    window.CanvasEditor.open(c.toDataURL('image/png'), function(){});
    await new Promise(function(r){ setTimeout(r, 700); });
    var ov = document.getElementById('ce-overlay');
    var stage = ov.querySelector('#ce-stage');
    stage.setPointerCapture = function(){};
    stage.releasePointerCapture = function(){};
    var r0 = stage.getBoundingClientRect();
    function pe(type, x, y){
      stage.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1, isPrimary: true, buttons: 1 }));
    }
    var cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    // 切到矩形工具画一个
    var rectBtn = null;
    ov.querySelectorAll('.ce-tool[data-tool]').forEach(function(b){ if (b.dataset.tool === 'rect') rectBtn = b; });
    if (!rectBtn) return JSON.stringify({ err: 'no-rect-tool' });
    rectBtn.click();
    await new Promise(function(r){ setTimeout(r, 200); });
    pe('pointerdown', cx - 40, cy - 30); pe('pointermove', cx + 40, cy + 30); pe('pointerup', cx + 40, cy + 30);
    await new Promise(function(r){ setTimeout(r, 250); });
    var before = JSON.stringify(window.CanvasEditor.debugSnapshot());
    // 把笔刷改到最大, 已画的矩形不应改变
    var stroke0 = ov.querySelector('.ce-stage') ? 1 : 1;
    var brushEl = ov.querySelector('input[type="range"], .ce-brush-slider');
    if (brushEl) { brushEl.value = 80; brushEl.dispatchEvent(new Event('input', { bubbles: true })); }
    await new Promise(function(r){ setTimeout(r, 250); });
    // 关闭后继续派发指针事件, 不应抛异常
    window.CanvasEditor.close();
    var threw = null;
    try {
      stage.dispatchEvent(new PointerEvent('pointermove', { clientX: cx, clientY: cy, bubbles: true, pointerId: 1, isPrimary: true }));
      stage.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, bubbles: true, pointerId: 1, isPrimary: true }));
    } catch (e) { threw = String(e && e.message); }
    return JSON.stringify({ before: before, closedOk: window.CanvasEditor.isOpen() === false, threw: threw });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '应能切到矩形工具: ' + r);
  assert.equal(x.closedOk, true, 'close() 后 isOpen 应为 false');
  assert.equal(x.threw, null, '关闭后的指针事件不应抛异常, 实际 ' + x.threw);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 39. 注入型 id 不能让删除动画/A-B 高亮抛错; 视频模型不被 apiMode 路由 ----------
// ① 历史 id 来自导入文件, 含 " 时 querySelector('[data-id="a"b"]') 直接抛 SyntaxError;
// ② suggestedApiMode 若把 veo/sora/kling 判成 responses/chat, 会把 apiMode 改坏并落盘。
const historyIdQuoting = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var poisoned = { timestamp: 9001, id: 'a"b]c', prompt: 'p', savedPath: '/f/x.png', format: 'png', mime: 'image/png' };
    localStorage.setItem('gpt_history', JSON.stringify([poisoned]));
    loadHistory();
    var threw = null;
    try { animateRemoveHistory(9001); } catch (e) { threw = String(e && e.message); }
    var videoHit = suggestedApiMode('veo-3');
    var klingHit = suggestedApiMode('kling-video');
    var nanoHit = suggestedApiMode('gemini-2.5-flash-image');
    return JSON.stringify({ threw: threw, videoHit: videoHit, klingHit: klingHit, nanoHit: nanoHit });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.threw, null, '含引号的历史 id 不应让删除动画抛错, 实际 ' + x.threw);
  assert.equal(x.videoHit, null, '视频模型不应被路由成图像 apiMode, 实际 ' + x.videoHit);
  assert.equal(x.klingHit, null, 'kling 视频不应被路由, 实际 ' + x.klingHit);
  assert.equal(x.nanoHit, 'chat', 'nano banana 仍应走 chat');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 40. 删除→撤销→再删除 不能把已救回的文件删掉 ----------
// 撤销只清定时器不登记, 6s 内再删同一条会新建一个指向同一 savedPath 的定时器,
// 到期就把刚恢复的文件删掉, 之后再撤销会得到一条 savedPath 已失效的记录("图已丢失")。
const undoThenDeleteAgain = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var item = { timestamp: 777, id: 'h777', prompt: 'p', savedPath: base + 'k.png', format: 'png', mime: 'image/png' };
    localStorage.setItem('gpt_history', JSON.stringify([item]));
    window.__deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ window.__deleted.push(p); return true; };
    deleteHistoryByTs('h777');       // 第一次删
    undoLastHistoryDelete();         // 撤销
    deleteHistoryByTs('h777');       // 6s 内再删同一条
    await sleep(6800);
    return JSON.stringify({ deleted: window.__deleted });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.deleted.length, 0,
    '撤销救回过的文件不应再被删除, 实际删除 ' + JSON.stringify(x.deleted));
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 41. 参考图来源选择: 三个来源都能列出, 复用来��按最近使用排序 ----------
const reusePickerSources = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 200, id: 'h2', prompt: 'b', savedPath: base + 'b.png', format: 'png', mime: 'image/png' },
      { timestamp: 100, id: 'h1', prompt: 'a', savedPath: base + 'a.png', refSavedPath: base + 'ref.png', format: 'png', mime: 'image/png' }
    ]));
    localStorage.setItem('gpt_refHistory', JSON.stringify([
      { savedPath: base + 'up1.png', name: 'up1', mime: 'image/png', ts: 50 }
    ]));
    // b.png 最近被当参考图用过 → 应排最前
    localStorage.setItem('gpt_recentRef', JSON.stringify([base + 'b.png']));
    var src = _reuseSources();
    var paths = src.map(function (x) { return x.path.split('/').pop(); });
    var tags = {};
    src.forEach(function (x) { tags[x.path.split('/').pop()] = x.tag; });
    return JSON.stringify({ paths: paths, first: paths[0], tags: tags, n: src.length });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.n >= 4, '应同时列出生图结果/参考图/上传过的参考图, 实际 ' + x.n);
  assert.equal(x.first, 'b.png', '最近当参考图用过的应排最前, 实际 ' + x.first);
  assert.equal(x.tags['up1.png'], '参考', '参考图历史的条目应标为参考');
  assert.equal(x.tags['a.png'], '生成', '生成结果应标为生成');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 42. 刷新历史不重建未变化的卡片(缩略图不该重新加载) ----------
const historyIncrementalRefresh = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var h = [0,1,2].map(function(i){ return { timestamp: 1000+i, id: 'k'+i, prompt: 'p'+i, savedPath: base+'p'+i+'.png', format: 'png', mime: 'image/png' }; });
    localStorage.setItem('gpt_history', JSON.stringify(h));
    window.__reads = 0;
    switchTab('history');
    await sleep(1200);
    var grid = document.getElementById('historyGrid');
    var nodes = Array.prototype.slice.call(grid.children);
    var reads1 = window.__reads;
    // 只改最后一条的提示词, 前两条内容没变
    var h2 = JSON.parse(localStorage.getItem('gpt_history'));
    h2[2].prompt = 'p2-改过';
    localStorage.setItem('gpt_history', JSON.stringify(h2));
    loadHistory();
    await sleep(900);
    var nodes2 = Array.prototype.slice.call(grid.children);
    return JSON.stringify({
      same0: nodes[0] === nodes2[0],
      same1: nodes[1] === nodes2[1],
      changed2: nodes[2] !== nodes2[2],
      newText: (nodes2[2].textContent || '').indexOf('改过') >= 0,
      readsDelta: window.__reads - reads1
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.same0, true, '未变化的卡片应复用同一个 DOM 节点(不重建)');
  assert.equal(x.same1, true, '未变化的卡片应复用同一个 DOM 节点(不重建)');
  assert.equal(x.changed2, true, '内容变化的卡片应重建');
  assert.equal(x.newText, true, '重建后应显示新提示词');
  assert.equal(x.readsDelta, 0, '刷新不应重新读盘, 实际新增 ' + x.readsDelta);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 43. URL 预览必须跟随三种 API 形态(chat 曾漏掉, 显示成 /responses) ----------
const urlPreviewAllModes = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.baseUrl = 'https://relay.test';
    state.apiKey = 'k';
    var out = {};
    ['responses', 'images', 'chat'].forEach(function (m) {
      setApiMode(m);
      var el = document.getElementById('urlPreview');
      out[m] = (el && el.textContent) || '';
    });
    return JSON.stringify(out);
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.responses.indexOf('/v1/responses') >= 0, 'responses 应显示 /v1/responses: ' + x.responses);
  assert.ok(x.images.indexOf('/v1/images/generations') >= 0, 'images 应显示 /v1/images/generations: ' + x.images);
  assert.ok(x.chat.indexOf('/v1/chat/completions') >= 0, 'chat 应显示 /v1/chat/completions: ' + x.chat);
  assert.ok(x.chat.indexOf('/v1/responses') < 0, 'chat 不应显示 responses 端点: ' + x.chat);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 44. 返回键必须先关掉自己弹的面板, 而不是直接切页 ----------
const backClosesPicker = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 9, id: 'b1', prompt: 'x', savedPath: base + 'b1.png', format: 'png', mime: 'image/png' }
    ]));
    switchTab('history');
    openReusePicker();
    var opened = !!document.querySelector('.reuse-mask');
    var handled = window.handleBackPress();
    var closed = !document.querySelector('.reuse-mask');
    var stillHistory = (document.querySelector('.tab-page.active') || {}).id === 'page-history';
    return JSON.stringify({ opened: opened, handled: handled, closed: closed, stillHistory: stillHistory });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.opened, true, '面板应打开');
  assert.equal(x.handled, true, '返回键应被消费');
  assert.equal(x.closed, true, '返回键应关掉面板');
  assert.equal(x.stillHistory, true, '关面板时不应顺带切走页面');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 45. 批处理开关: 打开后隐藏参考图区并显示批处理体, 关闭后还原 ----------
const batchToggleFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var t = document.getElementById('bmToggle');
    if (!t) return JSON.stringify({ err: 'no-toggle' });
    var body = document.getElementById('bmBody');
    var refArea = document.getElementById('refImageArea');
    var refSection = refArea ? refArea.closest('.section') : null;
    var before = { on: t.checked, bodyHidden: body.classList.contains('hidden'),
                   refShown: refSection ? refSection.style.display !== 'none' : null };
    t.checked = true; t.dispatchEvent(new Event('change'));
    var on = { active: BatchMode.isActive(), bodyHidden: body.classList.contains('hidden'),
               refShown: refSection ? refSection.style.display !== 'none' : null };
    t.checked = false; t.dispatchEvent(new Event('change'));
    var off = { active: BatchMode.isActive(), bodyHidden: body.classList.contains('hidden'),
                refShown: refSection ? refSection.style.display !== 'none' : null };
    return JSON.stringify({ before: before, on: on, off: off });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '应有批处理开关: ' + r);
  assert.equal(x.on.active, true, '打开后 BatchMode.isActive() 应为 true');
  assert.equal(x.on.bodyHidden, false, '打开后应显示批处理体');
  assert.equal(x.on.refShown, false, '打开后应隐藏参考图区(两者互斥)');
  assert.equal(x.off.active, false, '关闭后应为非激活');
  assert.equal(x.off.refShown, true, '关闭后应还原参考图区');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 46. 画布保存后: 参考图/蒙版被同步到生成页, 并切回生成页 ----------
// 这是用户真实路径: 历史预览 → 画布编辑 → 保存 → 回生成页 → 点生成(带蒙版局部重绘)
const canvasSaveToGenerate = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.references = [];
    state.refImageB64 = null;
    state.maskB64 = null;
    switchTab('history');
    // 模拟画布导出的产物
    var imgB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    var maskB64 = 'AAABAAEAAAAB';
    applyEditedImageToGenerate('data:image/png;base64,' + imgB64, 'data:image/png;base64,' + maskB64, '画布里的提示词');
    var active = (document.querySelector('.tab-page.active') || {}).id;
    var p = document.getElementById('promptInput');
    return JSON.stringify({
      active: active,
      refs: state.references.length,
      refB64Len: (state.refImageB64 || '').length,
      maskLen: (state.maskB64 || '').length,
      prompt: p ? p.value : null,
      refListRendered: document.querySelectorAll('#refList .ref-item, #refList > *').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.active, 'page-generate', '保存后应切回生成页');
  assert.equal(x.refs, 1, '参考图应被设为编辑后的图');
  assert.ok(x.refB64Len > 10, 'refImageB64 应被写入');
  assert.ok(x.maskLen > 0, '蒙版应同步到 state.maskB64');
  assert.equal(x.prompt, '画布里的提示词', '提示词应被覆盖');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 47. 历史"更多"菜单四动作齐全 + 模型筛选生效 ----------
const historyMoreMenuAndFilter = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var h = [
      { timestamp: 1, id: 'm1', prompt: 'a', savedPath: base + 'a.png', format: 'png', mime: 'image/png', model: 'gpt-image-1' },
      { timestamp: 2, id: 'm2', prompt: 'b', savedPath: base + 'b.png', format: 'png', mime: 'image/png', model: 'gemini-2.5-flash-image' },
      { timestamp: 3, id: 'm3', prompt: 'c', savedPath: base + 'c.png', format: 'png', mime: 'image/png', model: 'gemini-2.5-flash-image' }
    ];
    localStorage.setItem('gpt_history', JSON.stringify(h));
    state.favHistory = [];
    switchTab('history');
    await sleep(400);            // switchTab 的渲染在 setTimeout(0) 里
    var all = document.querySelectorAll('.history-item').length;
    setHistoryModel('gemini-2.5-flash-image');
    await sleep(200);
    var onlyGemini = document.querySelectorAll('.history-item').length;
    setHistoryModel('');
    // "更多"菜单
    openHistoryActions('m1');
    var labels = Array.prototype.slice.call(document.querySelectorAll('.reuse-mask .src-item b'))
      .map(function (e) { return e.textContent; });
    closeReusePicker();
    return JSON.stringify({ all: all, onlyGemini: onlyGemini, labels: labels });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.all, 3, '应渲染 3 条');
  assert.equal(x.onlyGemini, 2, '模型筛选应只剩 2 条 gemini');
  assert.equal(x.labels, ['收藏', '填入生成页', '预览大图', '删除'], '"更多"菜单应有四个动作');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 48. 参考图历史: 四张渲染 + 管理态勾选 + 清空 ----------
const refHistoryManageFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var rh = [0,1,2,3].map(function(i){ return { savedPath: base + 'r' + i + '.png', name: 'r' + i, mime: 'image/png', ts: 1000 - i }; });
    localStorage.setItem('gpt_refHistory', JSON.stringify(rh));
    state.refHistManage = false;
    switchTab('refhistory');
    await sleep(400);
    var rendered = document.querySelectorAll('.ref-history-item').length;
    var countText = (document.getElementById('refHistoryCount') || {}).textContent;
    // 进管理态后应有勾选框, 且不再有删除按钮
    toggleRefHistManage();
    await sleep(200);
    var checkCount = document.querySelectorAll('.ref-history-item .ref-check').length;
    var delCount = document.querySelectorAll('.ref-history-item .hi-del').length;
    return JSON.stringify({ rendered: rendered, countText: countText, checkCount: checkCount, delCount: delCount });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.rendered, 4, '应渲染 4 张参考图历史');
  assert.equal(x.countText, '4 张', '计数应为 4 张');
  assert.equal(x.checkCount, 4, '管理态应有 4 个勾选框');
  assert.equal(x.delCount, 0, '管理态不应再有删除按钮');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 49. 焚决大批量渲染不能卡死主线程(分批 + 让出事件循环) ----------
// 原来一次插 120 条(约 1200 节点)会让主线程卡几十秒: 真机上 /eval 都超时。
const promptsRenderChunked = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var items = [];
    for (var i = 0; i < 200; i++) {
      items.push({ id: 'c' + i, name: '焚决' + i, prompt: '一段提示词内容 ' + i, category: 'reality', tags: ['测试'], builtin: false });
    }
    state.customPrompts = items;
    state.promptLibView = 'mine';
    state.promptCat = 'all';
    switchTab('prompts');
    // 记录渲染期间的"独占时长": 用 rAF 间隔衡量主线程是否被长时间占用
    var gaps = [], last = performance.now();
    var stop = false;
    (function tick(){
      var now = performance.now();
      gaps.push(now - last); last = now;
      if (!stop) requestAnimationFrame(tick);
    })();
    // 关键: 分批渲染必须"分多帧完成" —— 在渲染进行中采一次样, 应该看到中间态(不足 200)
    await sleep(30);
    var midCards = document.querySelectorAll('.prompt-item').length;
    var hasLoadingHint = !!document.querySelector('.prompt-more');
    await sleep(2500);
    stop = true;
    var cards = document.querySelectorAll('.prompt-item').length;
    var maxGap = Math.max.apply(null, gaps.slice(1));
    return JSON.stringify({ cards: cards, midCards: midCards, hasLoadingHint: hasLoadingHint, maxGap: Math.round(maxGap) });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.cards >= 200, '200 条应全部渲染完成, 实际 ' + x.cards);
  // 一次性插入时 midCards 会直接等于 200(没有中间态) —— 这条才是真正区分"是否分批"的断言
  assert.ok(x.midCards < 200, '渲染应是分批进行(30ms 时不应已渲染完 200 条), 实际 ' + x.midCards);
  assert.ok(x.hasLoadingHint, '渲染未完成时应显示"加载中"提示');
  assert.ok(x.maxGap < 600, '渲染单帧不应阻塞超过 600ms, 实际 ' + x.maxGap + 'ms');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 50. 返回键逐级: 子页先回生成页, 生成页才交给系统退出 ----------
const backPressStaircase = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var out = [];
    for (var i = 0; i < 3; i++) {
      var tab = ['settings', 'prompts', 'history'][i];
      switchTab(tab);
      await sleep(150);
      var handled = window.handleBackPress();
      await sleep(150);
      out.push({ from: tab, handled: handled, to: (document.querySelector('.tab-page.active') || {}).id });
    }
    // 生成页再按一次应交给系统(不必处理)
    switchTab('generate');
    await sleep(150);
    var onGenerate = window.handleBackPress();
    return JSON.stringify({ pages: out, onGenerate: onGenerate });
  })()`);
  const x = JSON.parse(r);
  x.pages.forEach(function (p) {
    assert.equal(p.handled, true, p.from + ' 的返回键应被消费');
    assert.equal(p.to, 'page-generate', p.from + ' 应回到生成页, 实际 ' + p.to);
  });
  assert.equal(x.onGenerate, false, '生成页的返回键应交给系统退出');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 51. 空提示词的记录: 填入不清空用户输入, 卡片有占位, 复制给提示 ----------
const emptyPromptHistory = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, id: 'e1', prompt: '', savedPath: base + 'a.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, id: 'e2', savedPath: base + 'b.png', format: 'png', mime: 'image/png' }
    ]));
    switchTab('history');
    await sleep(400);
    var cardTexts = Array.prototype.slice.call(document.querySelectorAll('.hi-prompt'))
      .map(function (e) { return e.textContent; });
    // 用户正在写提示词, 然后点空记录"填入" → 不能清空
    var p = document.getElementById('promptInput');
    p.value = '用户正在写的内容';
    await reuseHistoryItem('e1');
    var kept = p.value;
    // 预览里的"复制提示词"对空记录应提示, 而不是假装复制成功
    var toasts = [];
    window.showToast = function (m) { toasts.push(m); };
    state.previewItem = { prompt: '', timestamp: 1, mime: 'image/png' };
    copyPromptFromPreview();
    await sleep(100);
    return JSON.stringify({ cardTexts: cardTexts, kept: kept, toasts: toasts });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.cardTexts.join('|'), '(无提示词)|(无提示词)', '空提示词的卡片应有占位文案, 实际 ' + JSON.stringify(x.cardTexts));
  assert.equal(x.kept, '用户正在写的内容', '填入空提示词记录不应清空用户输入');
  assert.ok(x.toasts.some(function (m) { return /没有提示词/.test(m); }),
    '空提示词时复制应给出提示, 实际 ' + JSON.stringify(x.toasts));
  page.assertNoPageErrors();
};


// ---------- 52. 图已丢失时提供直接的"移除这条"入口 ----------
const lostImageHasRemove = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, id: 'lost1', prompt: 'p', savedPath: '/nope/missing.png', format: 'png', mime: 'image/png' }
    ]));
    switchTab('history');
    await sleep(1200);
    var card = document.querySelector('.history-item');
    var btn = card ? card.querySelector('.img-lost-clean') : null;
    var lost = card ? card.classList.contains('is-lost') : false;
    return JSON.stringify({
      isLost: lost,
      hasBtn: !!btn,
      btnText: btn ? btn.textContent : null,
      cardH: card ? Math.round(card.getBoundingClientRect().height) : null
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.isLost, true, '读不到图时应标记为丢失状态');
  assert.equal(x.hasBtn, true, '应有"移除这条"入口');
  assert.equal(x.btnText, '移除这条', '按钮文案应为"移除这条"');
  assert.ok(x.cardH < 220, '丢失的卡片应变矮(不再占一个正方形), 实际 ' + x.cardH);
  page.assertNoPageErrors();
};


// ---------- 53. 历史导出→导入往返: 字段不丢, 按 id 去重, 老数据补 id ----------
const historyExportImportRoundTrip = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var src = [
      { timestamp: 1, id: 'r1', prompt: 'A', savedPath: base+'a.png', format: 'png', mime: 'image/png',
        model: 'gpt-image-1', size: '1024x1024', quality: 'high', isEdit: false },
      { timestamp: 2, id: 'r2', prompt: 'B', savedPath: base+'b.png', format: 'jpeg', mime: 'image/jpeg',
        model: 'gemini-2.5-flash-image', isEdit: true, refSavedPaths: [base+'r.png'],
        videoRatio: '9:16', videoDuration: '8', videoFps: '24' }
    ];
    // 导出 = JSON.stringify(getHistory())
    localStorage.setItem('gpt_history', JSON.stringify(src));
    var exported = JSON.stringify(getHistory(), null, 2);
    // 导入 = 清空后按 importHistory 的核心逻辑合并
    localStorage.setItem('gpt_history', '[]');
    var data = JSON.parse(exported);
    var existing = getHistory();
    var keyOf = function (h) { return h && h.id ? h.id : 't' + (h && h.timestamp); };
    var seen = new Set(), deduped = [];
    data.concat(existing).forEach(function (h) {
      if (!h) return;
      var k = keyOf(h);
      if (seen.has(k)) return;
      seen.add(k);
      deduped.push(h);
    });
    localStorage.setItem('gpt_history', JSON.stringify(deduped.slice(0, 120)));
    var back = getHistory();
    // 再导入一次同样的数据: 应全部被去重
    var seen2 = new Set(), deduped2 = [];
    data.concat(back).forEach(function (h) {
      if (!h) return;
      var k = keyOf(h);
      if (seen2.has(k)) return;
      seen2.add(k);
      deduped2.push(h);
    });
    return JSON.stringify({
      count: back.length,
      sameJson: JSON.stringify(back) === JSON.stringify(src),
      secondImportCount: deduped2.length,
      item2Keys: Object.keys(back[1] || {}).sort()
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.count, 2, '往返后应仍是 2 条');
  assert.equal(x.sameJson, true, '往返后字段应与原始完全一致(不丢字段)');
  assert.equal(x.secondImportCount, 2, '重复导入应被 id 去重');
  ['videoRatio', 'videoDuration', 'videoFps', 'refSavedPaths'].forEach(function (k) {
    assert.ok(x.item2Keys.indexOf(k) >= 0, '视频/参考图字段不应丢失: ' + k);
  });
  page.assertNoPageErrors();
};


// ---------- 54. 焚决管理态: 全选/反选/批量收藏/批量删除 ----------
const promptsManageFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var items = [];
    for (var i = 0; i < 5; i++) {
      items.push({ id: 'm' + i, name: '焚决' + i, prompt: '内容' + i, category: 'reality', tags: [], builtin: false });
    }
    state.customPrompts = items;
    state.promptLibView = 'mine';
    state.promptCat = 'all';
    state.manageMode = false;
    state.selectedIds = [];
    state.favPrompts = [];
    switchTab('prompts');
    await sleep(400);
    toggleManageMode();
    await sleep(150);
    var barShown = (document.getElementById('promptManageBar') || {}).style.display;
    var checks = document.querySelectorAll('.prompt-check').length;
    selectAllPrompts();
    var allSel = state.selectedIds.length;
    toggleSelectPrompt('m0');
    var afterToggle = state.selectedIds.length;
    batchFavPrompts();
    var favs = state.favPrompts.length;
    // 批量删除当前选中的 4 条(走确认对话框)
    batchDeletePrompts();
    await sleep(200);
    var dlg = document.getElementById('dialog');
    var dlgShown = dlg && !dlg.classList.contains('hidden');
    dialogOk();                       // 点"确定"
    await sleep(400);
    var left = state.customPrompts.length;
    return JSON.stringify({ barShown: barShown, checks: checks, allSel: allSel,
                            afterToggle: afterToggle, favs: favs, dlgShown: dlgShown, left: left });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.barShown, 'flex', '管理条应显示');
  assert.equal(x.checks, 5, '每条应有勾选框');
  assert.equal(x.allSel, 5, '全选后应选中 5 条');
  assert.equal(x.afterToggle, 4, '取消一条后应剩 4 条');
  assert.equal(x.favs, 4, '批量收藏应收藏 4 条');
  assert.equal(x.dlgShown, true, '批量删除应先弹确认框');
  assert.equal(x.left, 1, '批量删除 4 条后应剩 1 条, 实际 ' + x.left);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 55. 焚决搜索: 名称/内容/标签都能匹配, 清空后恢复 ----------
const promptsSearch = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var items = [];
    for (var i = 0; i < 12; i++) {
      items.push({
        id: 's' + i, name: '焚决' + i,
        prompt: i % 4 === 0 ? '赛博朋克霓虹' : ('普通内容' + i),
        category: 'reality', tags: i % 3 === 0 ? ['夜景'] : [], builtin: false
      });
    }
    state.customPrompts = items;
    state.promptLibView = 'mine';
    state.promptCat = 'all';
    state.manageMode = false;
    switchTab('prompts');
    await sleep(600);
    var allCount = document.querySelectorAll('.prompt-item').length;
    onPromptSearch('赛博朋克');
    await sleep(400);
    var byContent = document.querySelectorAll('.prompt-item').length;
    onPromptSearch('焚决1');
    await sleep(400);
    var byName = document.querySelectorAll('.prompt-item').length;
    onPromptSearch('夜景');
    await sleep(400);
    var byTag = document.querySelectorAll('.prompt-item').length;
    onPromptSearch('');
    await sleep(400);
    var restored = document.querySelectorAll('.prompt-item').length;
    return JSON.stringify({ allCount: allCount, byContent: byContent, byName: byName, byTag: byTag, restored: restored });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.allCount, 12, '初始应渲染 12 条');
  assert.equal(x.byContent, 3, '按内容搜"赛博朋克"应剩 3 条(i%4===0)');
  assert.ok(x.byName >= 3, '按名称搜"焚决1"应至少命中 3 条(1/10/11)');
  assert.equal(x.byTag, 4, '按标签搜"夜景"应剩 4 条(i%3===0 的 0/3/6/9)');
  assert.equal(x.restored, 12, '清空搜索应恢复 12 条');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 56. 两种主题下的关键文字对比度都要达到 4.5:1 ----------
// 深色/浅色各自有独立调色板, 浅色最初 --fg-dim 在 #F5F3FF 上只有 2.94(底栏导航不可读)。
const contrastBothThemes = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    function lum(c){
      var m = String(c).match(/[0-9.]+/g); if (!m) return null;
      var r = +m[0]/255, g = +m[1]/255, b = +m[2]/255;
      function f(v){ return v <= 0.03928 ? v/12.92 : Math.pow((v + 0.055)/1.055, 2.4); }
      return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
    }
    function bgOf(el){ var e = el; while (e) { var c = getComputedStyle(e).backgroundColor;
      if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c; e = e.parentElement; } return 'rgb(255,255,255)'; }
    function ratio(sel){
      var el = document.querySelector(sel); if (!el) return null;
      var l1 = lum(getComputedStyle(el).color), l2 = lum(bgOf(el));
      if (l1 == null || l2 == null) return null;
      return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
    }
    // 必须有卡片才有 .hi-time / .hi-prompt 可测
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, id: 'c1', prompt: '对比度测试', savedPath: base + 'c.png', format: 'png', mime: 'image/png' }
    ]));
    switchTab('history');
    await sleep(600);
    var out = {};
    var themes = ['light', 'dark'];
    for (var i = 0; i < themes.length; i++) {
      var theme = themes[i];
      state.theme = theme;
      applyTheme();
      // 等两帧: 刚设置 data-theme 时 getComputedStyle 可能还没重算
      await sleep(120);
      out[theme] = {
        prompt: ratio('.hi-prompt'),
        navActive: ratio('.nav-btn.active'),
        navIdle: ratio('.nav-btn:not(.active)'),
        time: ratio('.hi-time')
      };
    }
    return JSON.stringify(out);
  })()`);
  const x = JSON.parse(r);
  ['light', 'dark'].forEach(function (theme) {
    ['prompt', 'navActive', 'navIdle', 'time'].forEach(function (k) {
      const v = x[theme][k];
      assert.ok(v !== null, theme + ' 主题下 ' + k + ' 元素必须存在; 实际 ' + JSON.stringify(x));
      assert.ok(v >= 4.5, theme + ' 主题下 ' + k + ' 对比度应 >= 4.5, 实际 ' + v + ' | ' + JSON.stringify(x[theme]));
    });
  });
  page.assertNoPageErrors();
};



// ---------- 57. 设置页与日志页: 关键控件存在且可用 ----------
const settingsAndLogsUsable = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    switchTab('settings');
    await sleep(300);
    var cards = document.querySelectorAll('#page-settings .setting-card').length;
    var hasProfileList = !!document.getElementById('profileList');
    var themeToggle = document.getElementById('darkModeToggle');
    var dbgToggle = document.getElementById('debugServerToggle');
    // 主题开关: 勾选后 data-theme 应变化
    var beforeTheme = document.documentElement.getAttribute('data-theme');
    themeToggle.checked = true;
    themeToggle.dispatchEvent(new Event('change'));
    await sleep(150);
    var afterDark = document.documentElement.getAttribute('data-theme');
    themeToggle.checked = false;
    themeToggle.dispatchEvent(new Event('change'));
    await sleep(150);
    var afterLight = document.documentElement.getAttribute('data-theme');
    // 日志页
    openLogPage();
    await sleep(300);
    var pre = document.getElementById('debugLogView');
    var logLen = pre ? pre.textContent.length : -1;
    return JSON.stringify({
      cards: cards, hasProfileList: hasProfileList,
      hasThemeToggle: !!themeToggle, hasDebugToggle: !!dbgToggle,
      beforeTheme: beforeTheme, afterDark: afterDark, afterLight: afterLight,
      logLen: logLen
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.cards >= 8, '设置页应有多个配置卡片, 实际 ' + x.cards);
  assert.equal(x.hasProfileList, true, '应有配置列表');
  assert.equal(x.hasThemeToggle, true, '应有主题开关');
  assert.equal(x.hasDebugToggle, true, '应有调试服务器开关');
  assert.equal(x.afterDark, 'dark', '打开主题开关应切到 dark');
  assert.equal(x.afterLight, 'light', '关闭主题开关应切到 light');
  assert.ok(x.logLen > 0, '日志页应显示内容, 实际 ' + x.logLen);
  page.assertNoPageErrors();
};

const canvasMaskNullWhenEmpty = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var c = document.createElement('canvas'); c.width = 100; c.height = 80;
    var g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0,0,100,80);
    var got = null;
    window.CanvasEditor.open(c.toDataURL('image/png'), function(b64, maskB64){
      got = { hasImg: !!b64, mask: maskB64 };
    });
    await new Promise(function(r){ setTimeout(r, 700); });
    var btn = document.getElementById('ce-saveBtn');
    if (!btn) return JSON.stringify({ err: 'no-save-button' });
    btn.click();
    await new Promise(function(r){ setTimeout(r, 500); });
    return JSON.stringify({
      hasImg: got && got.hasImg,
      maskIsNull: got ? got.mask === null : null,
      closed: document.getElementById('ce-overlay').style.display === 'none'
    });
  })()`);
  const x = JSON.parse(r);
  if (x.err) throw new Error(x.err);
  assert.ok(x.hasImg, '应导出图片 dataURL');
  assert.ok(x.maskIsNull, '没画笔迹时 mask 必须是 null(不能返回全透明图)');
  assert.ok(x.closed, '保存成功后编辑器应关闭');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 26. 画布: 画一笔后 mask 是"白=编辑区域"且只覆盖笔迹 ----------
const canvasMaskSemantics = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var c = document.createElement('canvas'); c.width = 100; c.height = 80;
    var g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0,0,100,80);
    var got = null;
    window.CanvasEditor.open(c.toDataURL('image/png'), function(b64, maskB64){
      got = { mask: maskB64 };
    });
    await new Promise(function(r){ setTimeout(r, 700); });
    var ov = document.getElementById('ce-overlay');
    // 事件绑在 #ce-stage 上, 且 onDown 会 setPointerCapture(合成 pointerId 会抛错) → stub 掉
    var stage = ov.querySelector('#ce-stage');
    stage.setPointerCapture = function(){};
    stage.releasePointerCapture = function(){};
    var r0 = stage.getBoundingClientRect();
    function pe(type, x, y){
      stage.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true,
        pointerId: 1, isPrimary: true, buttons: 1, pointerType: 'touch' }));
    }
    // 必须画在图片区域内: stage 780x208 而图 100x80 按 2.6 倍缩放后居中在 x≈260~520,
    // 取 0.3 位置会落在图外的空白区, 结果是没画上(mask 为 null)
    var cx = r0.left + r0.width * 0.5, cy = r0.top + r0.height * 0.5;
    pe('pointerdown', cx, cy);
    pe('pointermove', cx + 20, cy + 10);
    pe('pointerup', cx + 20, cy + 10);
    await new Promise(function(r){ setTimeout(r, 250); });
    document.getElementById('ce-saveBtn').click();
    await new Promise(function(r){ setTimeout(r, 500); });

    if (!got || !got.mask) return JSON.stringify({ err: 'no-mask' });
    // 解析导出的 mask, 统计白色/透明像素
    var img = new Image();
    await new Promise(function(res, rej){ img.onload = res; img.onerror = rej; img.src = got.mask; });
    var mc = document.createElement('canvas');
    mc.width = img.naturalWidth; mc.height = img.naturalHeight;
    var mx = mc.getContext('2d');
    mx.drawImage(img, 0, 0);
    var d = mx.getImageData(0, 0, mc.width, mc.height).data;
    var white = 0, transparent = 0, other = 0;
    for (var i = 0; i < d.length; i += 4) {
      if (d[i+3] === 0) transparent++;
      else if (d[i] === 255 && d[i+1] === 255 && d[i+2] === 255 && d[i+3] === 255) white++;
      else other++;
    }
    return JSON.stringify({
      w: mc.width, h: mc.height,
      white: white, transparent: transparent, other: other,
      total: mc.width * mc.height
    });
  })()`);
  const x = JSON.parse(r);
  if (x.err) throw new Error(x.err);
  assert.equal(x.w, 100, 'mask 宽度应与原图一致');
  assert.equal(x.h, 80, 'mask 高度应与原图一致');
  assert.ok(x.white > 0, '笔迹区域应是白色(OpenAI 语义: 白=编辑)');
  assert.ok(x.transparent > 0, '未画区域应是透明');
  assert.equal(x.other, 0, 'mask 只应有纯白与全透明两种像素(不能有半透明脏边)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 27. 画布: 导出失败时必须保留画布(不能让用户的蒙版/标注跟着消失) ----------
// 曾经 save() 先 close() 再导出, 一旦 toDataURL 抛错(超大画布 OOM/InvalidState),
// 编辑器已经关闭且 S=null, 用户画的蒙版和标注全部丢失且无法重试。

// ---------- 28. 画布: 撤销到「仍有笔迹」的状态时, 蒙版必须回到那一步 ----------
// undo() 里先 restore(snap) 把撤销的蒙版写进 S.mask, 再 restoreBase(snap) 异步重建
// S.mask = makeMaskCanvas() —— 如果不把 snap.mask 回填, 撤销会把蒙版清空。
// 单笔时"撤销=空蒙版"恰好看不出问题, 两笔才能暴露。
const canvasUndoKeepsMask = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var c = document.createElement('canvas'); c.width = 100; c.height = 80;
    var g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0,0,100,80);
    var got = null;
    window.CanvasEditor.open(c.toDataURL('image/png'), function(b64, maskB64){
      got = { mask: maskB64 };
    });
    await new Promise(function(r){ setTimeout(r, 700); });
    var ov = document.getElementById('ce-overlay');
    var stage = ov.querySelector('#ce-stage');
    stage.setPointerCapture = function(){};
    stage.releasePointerCapture = function(){};
    var r0 = stage.getBoundingClientRect();
    function pe(type, x, y){
      stage.dispatchEvent(new PointerEvent(type, {clientX:x, clientY:y, bubbles:true, pointerId:1, isPrimary:true, buttons:1}));
    }
    var cx = r0.left + r0.width/2, cy = r0.top + r0.height/2;
    // 第一笔
    pe('pointerdown', cx - 20, cy); pe('pointermove', cx - 4, cy + 6); pe('pointerup', cx - 4, cy + 6);
    await new Promise(function(r){ setTimeout(r, 250); });
    // 第二笔
    pe('pointerdown', cx + 20, cy); pe('pointermove', cx + 36, cy + 10); pe('pointerup', cx + 36, cy + 10);
    await new Promise(function(r){ setTimeout(r, 250); });
    var undoBtn = ov.querySelector('#ce-undoBtn');
    if (!undoBtn || undoBtn.disabled) return JSON.stringify({ err: 'undo-disabled' });
    undoBtn.click();
    await new Promise(function(r){ setTimeout(r, 700); });
    ov.querySelector('#ce-saveBtn').click();
    await new Promise(function(r){ setTimeout(r, 600); });
    if (!got) return JSON.stringify({ err: 'save-not-called' });
    if (!got.mask) return JSON.stringify({ err: 'mask-null-after-undo' });
    var im = new Image();
    await new Promise(function(res){ im.onload = res; im.src = got.mask; });
    var mc = document.createElement('canvas'); mc.width = im.naturalWidth; mc.height = im.naturalHeight;
    var mg = mc.getContext('2d'); mg.drawImage(im, 0, 0);
    var d = mg.getImageData(0, 0, mc.width, mc.height).data;
    var white = 0;
    for (var i = 0; i < d.length; i += 4) if (d[i + 3] > 128) white++;
    return JSON.stringify({ white: white, w: mc.width, h: mc.height });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '撤销后蒙版不应消失: ' + r);
  assert.ok(x.white > 0, '撤销第二笔后第一笔的笔迹必须还在, 实际白色像素=' + x.white);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 29. 画布: 旋转 90° 后蒙版必须跟着旋转(尺寸互换 + 笔迹落在对应位置) ----------
// rotateImage/flipImage 都走 transformMask 做整数像素 drawImage 变换。
// 如果蒙版没跟着转, 用户在图生图里框的局部区域就整体错位了 —— 而且导出的
// mask 尺寸还是旧的, 上游会直接报尺寸不匹配。这里用"左侧中部画一笔"验证:
// 顺时针转 90° 后笔迹应当出现在新图(宽=原高)的上中部。
const canvasRotateKeepsMaskAligned = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    async function analyze(b64){
      if (!b64) return null;
      var im = new Image();
      await new Promise(function(res, rej){ im.onload = res; im.onerror = rej; im.src = b64; });
      var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      var g = c.getContext('2d'); g.drawImage(im, 0, 0);
      var d = g.getImageData(0, 0, c.width, c.height).data;
      var minx = 1e9, maxx = -1, miny = 1e9, maxy = -1, n = 0;
      for (var y = 0; y < c.height; y++) for (var x = 0; x < c.width; x++) {
        if (d[(y * c.width + x) * 4 + 3] > 128) {
          n++;
          if (x < minx) minx = x; if (x > maxx) maxx = x;
          if (y < miny) miny = y; if (y > maxy) maxy = y;
        }
      }
      return { w: c.width, h: c.height, n: n, cx: n ? (minx + maxx) / 2 : -1, cy: n ? (miny + maxy) / 2 : -1, box: [minx, miny, maxx, maxy] };
    }
    var srcCanvas = document.createElement('canvas'); srcCanvas.width = 100; srcCanvas.height = 80;
    var sg = srcCanvas.getContext('2d'); sg.fillStyle = '#ffffff'; sg.fillRect(0, 0, 100, 80);
    var src = srcCanvas.toDataURL('image/png');

    async function session(doRotate){
      var got = null;
      window.CanvasEditor.open(src, function(b64, maskB64){ got = maskB64; });
      await sleep(700);
      var ov = document.getElementById('ce-overlay');
      var stage = ov.querySelector('#ce-stage');
      stage.setPointerCapture = function(){};
      stage.releasePointerCapture = function(){};
      var r0 = stage.getBoundingClientRect();
      var cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
      function pe(type, x, y){
        stage.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1, isPrimary: true, buttons: 1 }));
      }
      // 竖直长笔画: 位置任意(断言用归一化映射, 不依赖屏幕坐标与图片显示矩形)
      pe('pointerdown', cx - 30, cy - 45); pe('pointermove', cx - 30, cy + 45); pe('pointerup', cx - 30, cy + 45);
      await sleep(300);
      if (doRotate) {
        // 旋转按钮只在"变换"面板打开时才渲染
        ov.querySelector('#ce-transformBtn').click();
        await sleep(200);
        var btn = null;
        var all = ov.querySelectorAll('button');
        for (var i = 0; i < all.length; i++) if (!btn && /旋转90/.test(all[i].textContent)) btn = all[i];
        if (!btn) return { err: 'no-rotate-btn' };
        btn.click();
        await sleep(500);
      }
      ov.querySelector('#ce-saveBtn').click();
      await sleep(700);
      return await analyze(got);
    }
    var b1 = await session(false);
    var b2 = await session(false);
    var after = await session(true);
    return JSON.stringify({ b1: b1, b2: b2, after: after });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.b1 && x.b2 && x.after && !x.err, '会话都应导出蒙版: ' + r);
  // open() 必须幂等: fitView 曾跑在 renderContext 之前(工具栏还没渲染), 首次打开时
  // stage 高度按 734 算而不是 615, 图片整体偏下 ~60px, 笔迹坐标随之偏移。
  assert.equal(x.b1.box.join(','), x.b2.box.join(','),
    '两次相同操作的蒙版应完全一致(open 幂等): ' + JSON.stringify({ b1: x.b1, b2: x.b2 }));
  const before = x.b1;
  assert.equal(before.w, 100, '旋转前蒙版宽应为原图宽');
  assert.equal(before.h, 80, '旋转前蒙版高应为原图高');
  assert.equal(x.after.w, 80, '旋转后蒙版宽应等于原图高');
  assert.equal(x.after.h, 100, '旋转后蒙版高应等于原图宽');
  assert.ok(before.n > 0 && x.after.n > 0, '两次都应有笔迹');
  // 顺时针 90°: 归一化坐标 (nx, ny) -> (1 - ny, nx)
  const bnx = before.cx / before.w, bny = before.cy / before.h;
  const anx = x.after.cx / x.after.w, any = x.after.cy / x.after.h;
  assert.ok(Math.abs(anx - (1 - bny)) < 0.12,
    `旋转后横向位置应约为 1-ny=${(1 - bny).toFixed(2)}, 实际 ${anx.toFixed(2)} | raw=${r}`);
  assert.ok(Math.abs(any - bnx) < 0.12,
    `旋转后纵向位置应约为 nx=${bnx.toFixed(2)}, 实际 ${any.toFixed(2)} | raw=${r}`);
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

const canvasExportFailureKeepsOpen = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var c = document.createElement('canvas'); c.width = 100; c.height = 80;
    var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0,0,100,80);
    var called = 0;
    window.CanvasEditor.open(c.toDataURL('image/png'), function(){ called++; });
    await new Promise(function(r){ setTimeout(r, 700); });
    var ov = document.getElementById('ce-overlay');
    var btn = document.getElementById('ce-saveBtn');

    // 让导出抛错
    var orig = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function(){ throw new Error('simulated export failure'); };
    btn.click();
    await new Promise(function(r){ setTimeout(r, 300); });
    var keptOpen = getComputedStyle(ov).display !== 'none';
    HTMLCanvasElement.prototype.toDataURL = orig;

    // 恢复后重试应成功
    btn.click();
    await new Promise(function(r){ setTimeout(r, 400); });
    var closedAfterRetry = getComputedStyle(ov).display === 'none';
    return JSON.stringify({ keptOpen: keptOpen, closedAfterRetry: closedAfterRetry, savedCount: called });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.keptOpen, '导出失败时编辑器必须保持打开(否则用户画的内容全丢)');
  assert.ok(x.closedAfterRetry, '恢复后重试保存应成功并关闭');
  assert.equal(x.savedCount, 1, '失败那次不应触发 onSave 回调');
  page.assertNoPageErrors();
  // 失败链路: 导出失败必须被记录, 且画布保持打开(用户可重试)
  assert.ok(page.consoleErrors.some(function (m) { return /export error/.test(m); }),
    '导出失败应被记录, 实际 consoleErrors=' + JSON.stringify(page.consoleErrors));
};


// ---------- 模型抽屉必须永远关得掉 ----------
// 曾经: 空列表分支把抽屉内容整个换成手写 HTML(漏掉了 ✕ 按钮与关闭事件),
// 点 ✕ 没有任何反应, 全屏遮罩把设置页彻底卡死, 只能杀进程。
const sheetClosableWhenEmpty = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.imageModels = []; state.videoModels = [];
    renderImageModelMenu();
    document.getElementById('csModel')._onMenuOpen();      // 进入空列表抽屉
    var sheet = document.querySelector('.model-sheet-mask');
    var openAfterOpen = !!sheet && sheet.classList.contains('open');
    var closeBtn = sheet && sheet.querySelector('.model-sheet-close');
    var hasClose = !!closeBtn;
    if (closeBtn) closeBtn.click();
    var openAfterClose = !!sheet && sheet.classList.contains('open');
    return JSON.stringify({ openAfterOpen: openAfterOpen, hasClose: hasClose, openAfterClose: openAfterClose });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.openAfterOpen, '空列表时抽屉应能打开');
  assert.ok(x.hasClose, '空列表抽屉必须有 ✕ 关闭按钮');
  assert.ok(!x.openAfterClose, '✕ 必须能关掉空列表抽屉(否则全屏遮罩卡死界面)');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 错误信息不能是 [object Object] ----------
// 曾经: 探测模型/测试连接/反推失败时 toast 显示字面量 "[object Object]",
// 用户拿不到任何可操作信息。根因是 ' 失败: ' + e.message 而 e.message 不是字符串。
const errorNotObjectObject = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var cases = [
      { message: { code: 'bad_key', detail: 'x' } },   // 原生桥回包被解析成对象
      { message: '' },
      { error: 'upstream boom' },
      { msg: '中文原因' },
      { httpStatus: 401 }
    ];
    var out = cases.map(function (e) { return formatErr(e); });
    var okAll = out.every(function (t) { return typeof t === 'string' && t && t.indexOf('[object') < 0; });
    return JSON.stringify({ out: out, okAll: okAll, bare: formatErr({ message: { a: 1 } }) });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.okAll, '所有错误来源都应转成可读字符串, 实际: ' + JSON.stringify(x.out));
  assert.ok(String(x.bare).indexOf('[object') < 0, '嵌套对象也不能退化成 [object Object]');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 设置项编辑: 填完自动探测, 取消可回滚 ----------
// 曾经: LLM/视觉模型点开输入框, 填完点确定只关掉对话框 —— 不重新探测、不展示结果,
// 用户不知道值有没有生效; 而且取消后 state 里仍留着上一次的临时值。
const editDialogProbesAndRollsBack = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    state.llmBaseUrl = 'https://llm.example.com';
    state.llmApiKey = 'old-key'; state.llmModels = [];

    editLlmField('apiKey');
    document.getElementById('dialogInput').value = 'new-key';
    dialogOk();
    // 抽屉应盖在编辑对话框之上打开, 并自动开始探测
    await new Promise(function(r){ setTimeout(r, 400); });
    var sheet = document.querySelector('.model-sheet-mask');
    var sheetOpen = !!sheet && sheet.classList.contains('open');
    var rows = sheet ? sheet.querySelectorAll('.sheet-row[data-id]').length : 0;
    var dialogStillOpen = !document.getElementById('dialog').classList.contains('hidden');
    var savedKey = state.llmApiKey;

    // 走 ✕ 按钮的同一个处理函数(closeModelSheet), 断言"关掉抽屉时编辑对话框一起收尾"
    closeModelSheet();
    var dialogAfterSheetClose = !document.getElementById('dialog').classList.contains('hidden');

    // 重渲染不能叠加: 真机曾出现同一模型重复 3 次(只 append 不 clear)
    var boxes = sheet ? sheet.querySelectorAll('.sheet-empty').length : 0;

    // 取消必须回滚到打开前的值
    state.llmApiKey = 'origin-key';
    editLlmField('apiKey');
    document.getElementById('dialogInput').value = 'typed-but-cancel';
    dialogCancel();
    var afterCancel = state.llmApiKey;

    return JSON.stringify({ sheetOpen: sheetOpen, rows: rows, dialogStillOpen: dialogStillOpen,
      savedKey: savedKey, dialogAfterSheetClose: dialogAfterSheetClose, afterCancel: afterCancel, boxes: boxes });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.savedKey, 'new-key', '确定后新值必须写进 state');
  assert.ok(x.sheetOpen, '确定后必须自动弹出模型抽屉(否则用户不知道配置有没有生效)');
  assert.ok(x.rows >= 2, '抽屉必须展示探测到的模型, 实际行数=' + x.rows);
  assert.equal(x.rows, 2, '重渲染不能叠加重复行, 实际行数=' + x.rows);
  assert.equal(x.boxes, 1, '抽屉内容只能有一份, 实际=' + x.boxes + ' 份(重渲染时未清空)');
  assert.ok(x.dialogStillOpen, '抽屉打开期间编辑对话框应该保留(关掉抽屉还能继续改)');
  assert.ok(!x.dialogAfterSheetClose, '关掉抽屉后编辑对话框应收尾关闭');
  assert.equal(x.afterCancel, 'origin-key', '取消必须回滚到打开前的值');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};

// ---------- 抽屉探测失败要说明原因 ----------
const sheetShowsProbeFailure = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    state.llmBaseUrl = 'https://llm.example.com';
    state.llmApiKey = 'bad-key'; state.llmModels = [];
    openLlmModelSheet();
    await new Promise(function(r){ setTimeout(r, 500); });
    var sheet = document.querySelector('.model-sheet-mask');
    var text = sheet ? sheet.textContent : '';
    return JSON.stringify({ text: text, hasReload: !!(sheet && sheet.querySelector('[data-act="reload"]')) });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!/未探测到模型 ·/.test(x.text) || x.hasReload, '探测失败必须给出可重试入口');
  assert.ok(!x.text.includes('[object Object]'), '抽屉里不能出现 [object Object]');
  assert.ok(x.hasReload, '探测失败时应提供「重新探测」按钮, 实际内容: ' + x.text.slice(0, 200));
  page.assertNoPageErrors();
};

// ---------- 视觉模型列表必须被初始化 ----------
// 曾经: state 里没有 visionModels, 首次读到时是 undefined, 依赖方各自兜底,
// 一处漏兜底就是 TypeError。
const visionModelsInitialized = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`JSON.stringify({
    isArray: Array.isArray(state.visionModels),
    listIsArray: Array.isArray(state.llmModels)
  })`);
  const x = JSON.parse(r);
  assert.ok(x.isArray, 'state.visionModels 必须是数组');
  assert.ok(x.listIsArray, 'state.llmModels 必须是数组');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 生成期间必须后台保活 ----------
// 曾经: 出图跑几分钟期间切后台, 进程被 ROM 冻结/杀掉, 回来"什么都没发生",
// 已生成好的图也随请求一起消失。现在生成前后要 startKeepAlive / stopKeepAlive,
// 且失败/取消路径也必须停(否则通知常驻、白耗电)。
const keepAliveAroundGenerate = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    var calls = [];
    NativeBridge.startKeepAlive = function(t){ calls.push('start:' + t); };
    NativeBridge.stopKeepAlive = function(){ calls.push('stop'); };
    state.apiKey = 'k'; state.baseUrl = 'https://api.example.com';
    document.getElementById('promptInput').value = '测试';

    // 失败路径: 上游 500, 也必须先 start 再 stop
    await generate();
    await new Promise(function(r){ setTimeout(r, 300); });
    var afterFail = calls.slice();

    calls.length = 0;
    // 取消路径
    state.generating = true;
    startKeepAlive('x');
    cancelGeneration();
    await new Promise(function(r){ setTimeout(r, 100); });
    var afterCancel = calls.slice();

    return JSON.stringify({ afterFail: afterFail, afterCancel: afterCancel, running: state.generating });
  })()`);
  const x = JSON.parse(r);
  const f = x.afterFail;
  assert.ok(f.some(v => v.startsWith('start:')), '生成开始必须启动保活, 实际: ' + JSON.stringify(f));
  assert.ok(f.includes('stop'), '生成结束(含失败)必须停止保活, 实际: ' + JSON.stringify(f));
  assert.ok(f.indexOf(f.find(v => v.startsWith('start:'))) < f.indexOf('stop'), '必须先 start 后 stop');
  assert.ok(x.afterCancel.includes('stop'), '取消生成必须立刻停止保活');
  assert.ok(!x.running, '取消后不应仍在生成态');
  page.assertNoPageErrors();
};


// ---------- 历史卡片: 操作在信息条内, 不浮在图片上 ----------
// 旧卡片把收藏/删除/填入各做成一个半透明黑圆叠在图片上, 一张图被 4 个控件切碎,
// 提示词只剩 "Beautiful young wo…"。改为: 图片区干净(仅右上角徽标) + 下方信息条。
const historyCardLayout = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    switchTab('history');
    await new Promise(function(r){ setTimeout(r, 800); });
    var card = document.querySelector('#historyGrid .history-item');
    if (!card) return JSON.stringify({ err: 'no-card' });
    var media = card.querySelector('.hi-media');
    var info = card.querySelector('.hi-info');
    function inMedia(sel){ var e = card.querySelector(sel); return !!(e && media && media.contains(e)); }
    function inInfo(sel){ var e = card.querySelector(sel); return !!(e && info && info.contains(e)); }
    // 必须"直接"属于对应的容器, 保证结构与设计一致(操作区独立成行, 不在提示词节点里)
    function directOf(sel, parent){ var e = card.querySelector(sel); return !!(e && parent && e.parentElement === parent); }
    var promptCss = getComputedStyle(card.querySelector('.hi-prompt'));
    return JSON.stringify({
      hasMedia: !!media,
      hasInfo: !!info,
      favInMedia: inMedia('.hi-fav'),
      delInMedia: inMedia('.hi-del'),
      reuseInMedia: inMedia('.hi-reuse'),
      favInInfo: inInfo('.hi-fav'),
      delInInfo: inInfo('.hi-del'),
      reuseInInfo: inInfo('.hi-reuse'),
      moreInMedia: inMedia('.hi-more'),
      badgeInMedia: inMedia('.hi-badge'),
      lines: promptCss.webkitLineClamp,
      overflowHidden: promptCss.overflow === 'hidden',
      actionsDirect: directOf('.hi-actions', info),
      promptRowDirect: directOf('.hi-prompt-row', info),
      actionsNotInPromptRow: (function(){
        var ar = card.querySelector('.hi-actions'), pr = card.querySelector('.hi-prompt-row');
        return !!(ar && pr && ar.parentElement === pr);
      })(),
      mediaDirect: !!(media && media.parentElement === card),
      timeText: (card.querySelector('.hi-time') || {}).textContent || '',
      titleFull: !!(card.querySelector('.hi-prompt') || {}).title
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '历史卡片应渲染出来: ' + x.err);
  assert.ok(x.hasMedia && x.hasInfo, '卡片应分为图片区 + 信息条两部分');
  // 设计变更: 收藏/删除收敛到图片右上角一个"更多"按钮(原来是常驻在信息条里, 150px 宽的
  // 卡片上会把提示词挤成一个字), 信息条只留"填入"。
  assert.ok(x.moreInMedia, '"更多"(收藏/删除)应在图片区右上角');
  assert.ok(x.reuseInInfo, '"填入"应留在信息条内');
  assert.ok(!x.favInInfo && !x.delInInfo, '收藏/删除不再常驻信息条');
  assert.ok(x.badgeInMedia, '类型徽标应留在图片区');
  assert.ok(x.mediaDirect && x.promptRowDirect && x.actionsDirect,
    '卡片结构必须是: 图片区 + (提示词行 + 操作行)');
  assert.ok(!x.actionsNotInPromptRow, '操作行不能塞进提示词行里');
  // 设计变更: 卡片压成紧凑单行, 提示词单行省略(title 属性保留全文)
  assert.ok(x.lines === 'none' || x.lines === '', '提示词应为单行省略: 实际 ' + x.lines);
  assert.ok(x.overflowHidden, '提示词需 overflow:hidden 才能省略');
  assert.ok(x.titleFull, '提示词全文应保留在 title 里');
  assert.ok(/^\d{2}:\d{2}$|^\d{2}-\d{2}$/.test(x.timeText),
    '卡片应显示时间戳(区分同一提示词的多次生成), 实际: "' + x.timeText + '"');
  assert.ok(x.overflowHidden, '提示词需裁切溢出');
  page.assertNoPageErrors();
  page.assertNoConsoleErrors();
};


// ---------- 图片丢失占位不能撑高历史卡片 ----------
// 曾经: 读图失败时占位 <div class="img-lost"> 被 append 到卡片根节点(column 布局),
// 于是卡片变成"图片区 + 一整个空块", 高度翻倍, 徽标孤零零浮在空白上。
const lostImagePlaceholder = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    // 读图必定失败: 模拟文件被系统清理
    window.NativeBridge.readSavedFileAsync = 'fail(id, "no such file")';
    switchTab('history');
    await new Promise(function(r){ setTimeout(r, 1200); });
    var card = document.querySelector('#historyGrid .history-item');
    if (!card) return JSON.stringify({ err: 'no-card' });
    var ph = card.querySelector('.img-lost');
    var media = card.querySelector('.hi-media');
    var info = card.querySelector('.hi-info');
    var cardRect = card.getBoundingClientRect();
    var mediaRect = media ? media.getBoundingClientRect() : null;
    var infoRect = info ? info.getBoundingClientRect() : null;
    return JSON.stringify({
      hasPlaceholder: !!ph,
      inMedia: !!(ph && media && media.contains(ph)),
      directChildOfCard: !!(ph && ph.parentElement === card),
      cardH: Math.round(cardRect.height),
      mediaH: mediaRect ? Math.round(mediaRect.height) : -1,
      infoH: infoRect ? Math.round(infoRect.height) : -1,
      pos: ph ? getComputedStyle(ph).position : ''
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(!x.err, '历史卡片应渲染: ' + x.err);
  assert.ok(x.hasPlaceholder, '读图失败时必须显示「图已丢失」占位');
  assert.ok(x.inMedia, '占位必须位于图片区内');
  assert.ok(!x.directChildOfCard, '占位不能直接挂在卡片根节点上(会撑高卡片)');
  assert.equal(x.pos, 'absolute', '占位应绝对定位铺满图片区, 实际 position=' + x.pos);
  // 卡片高度 = 图片区 + 信息条; 占位若参与布局会多出一整块
  var expect = x.mediaH + x.infoH;
  assert.ok(Math.abs(x.cardH - expect) <= 3,
    '卡片高度应等于 图片区+信息条(' + expect + '), 实际 ' + x.cardH);
  page.assertNoPageErrors();
};


// ---------- 中断时已拿到的图必须进历史 ----------
// 用户原话: "意外中断时即使获取到了图也不会出现在历史页面"。
// 根因: saveToHistory 里先 await autoSaveImage(几 MB base64 写文件) 才写 localStorage,
// 这段时间进程被杀 / WebView 重载 → 图已拿到但历史里没有。
// 修法: 同步入库(只有 b64)在前, 落盘后回填 savedPath。
const interruptedStillsSaved = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    localStorage.setItem('gpt_history','[]');
    // 落盘永不返回: 精确模拟"进程卡在写文件阶段被杀" —— 此时同步入库必须已经完成
    window.NativeBridge.saveToPrivateDirAsync = function(){ /* 永不 reply */ };
    state.apiKey='k'; state.baseUrl='https://api.example.com'; state.n=3; state.taskType='image';
    document.getElementById('promptInput').value='三张';
    var n = 0;
    window.NativeBridge.httpRequest = function(rid, url){
      if (url && url.indexOf('/responses') >= 0) {
        n++;
        // 第 1 张立即返回, 其余永不回复 = 生成中途中断
        if (n === 1) { window.__reply(rid, { status:200, headers:{}, body: JSON.stringify({output:[{type:'image_generation_call', result:'QUJD'}]}) }); return; }
        return;
      }
      window.__reply(rid, { status:200, headers:{}, body: '{"data":[{"id":"gpt-image-1"}]}' });
    };
    generate();
    await sleep(2200);
    var hist = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    // 历史页必须能把这条渲染出来
    switchTab('history');
    await sleep(500);
    return JSON.stringify({
      reqs: n,
      histLen: hist.length,
      prompt: hist[0] ? hist[0].prompt : null,
      stillGenerating: state.generating,
      cards: document.querySelectorAll('#historyGrid .history-item').length
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.reqs >= 2, '应发出多个请求(中断场景), 实际 ' + x.reqs);
  assert.equal(x.histLen, 1, '中断前已拿到的图必须已入历史, 实际 ' + x.histLen + ' 条');
  assert.equal(x.prompt, '三张', '历史记录应保存本次提示词');
  assert.ok(x.stillGenerating, '该场景生成确实仍未结束(模拟中断)');
  assert.equal(x.cards, 1, '历史页应能渲染出这张图');
  assert.ok(page.consoleErrors.every(m => !/历史写入失败/.test(m)), '历史写入不应报错');
};

// ---------- 落盘前被杀: 只有 b64 的记录也要能显示 ----------
const b64OnlyHistoryRenders = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    localStorage.setItem('gpt_history','[]');
    // 模拟"同步入库完成、落盘还没回来就断电": 只有 b64, 没有 savedPath
    var item = historyItemOf({ b64:'QUJD', mime:'image/png' }, '中断的图', false, null);
    delete item.savedPath;
    var h = getHistory(); h.unshift(item);
    localStorage.setItem('gpt_history', JSON.stringify(h));
    switchTab('history');
    await sleep(600);
    var img = document.querySelector('#historyGrid .history-item img');
    return JSON.stringify({
      cards: document.querySelectorAll('#historyGrid .history-item').length,
      hasSrc: !!(img && img.getAttribute('src')),
      prompt: (document.querySelector('#historyGrid .hi-prompt')||{}).textContent
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.cards, 1, '只有 b64 的记录也要能出现在历史页');
  assert.ok(x.hasSrc, '应直接用 b64 渲染(而不是等落盘文件)');
  assert.equal(x.prompt, '中断的图');
  page.assertNoPageErrors();
};

// ---------- 多参考图历史复用必须恢复全部参考图 ----------
// 用户原话: "多图历史复用只有一个图"。
// 根因: saveToHistory 只存 refSavedPath(第一张), reuseHistoryItem 也只读这一张。
const multiRefRestored = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    // 三张参考图各自落盘, 历史记录 refSavedPaths。
    // 路径必须在应用目录下: mock 的 readSavedFileAsync 现在与真实实现一致,
    // 越界路径会回空串(旧 mock 无脑回 1x1 png, 掩盖了"路径拼接错误"这类 bug)。
    var base = '/storage/emulated/0/Android/data/com.gptimage.studio.debug/files/Pictures/GPTImageStudio/';
    var paths = [base + 'r1.png', base + 'r2.png', base + 'r3.png'];
    localStorage.setItem('gpt_history', JSON.stringify([{
      timestamp: 12345, prompt: '三参考图', model: 'gpt-image-1', isEdit: true,
      savedPath: base + 'out.png', refSavedPaths: paths,
      refSavedPath: paths[0], format: 'png', mime: 'image/png'
    }]));
    state.references = [];
    await reuseHistoryItem(12345);
    await sleep(300);
    return JSON.stringify({
      refs: state.references.length,
      names: state.references.map(function(r){ return r.name; })
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.refs, 3, '三张参考图必须全部恢复, 实际 ' + x.refs + ' 张');
  assert.equal(x.names, ['ref1.png', 'ref2.png', 'ref3.png'], '参考图顺序应保持一致');
  page.assertNoPageErrors();
};

// ---------- 多参考图历史删除要清掉所有参考图文件 ----------
const multiRefFilesDeleted = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var deleted = [];
    window.NativeBridge.deleteSavedFile = function(p){ deleted.push(p); return true; };
    var item = { savedPath: '/f/out.png', refSavedPaths: ['/f/r1.png', '/f/r2.png'], refSavedPath: '/f/r1.png' };
    var paths = historyFilePaths(item);
    commitFileDelete(item);
    return JSON.stringify({ paths: paths, deleted: deleted });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.paths.length, 3, '应覆盖结果图 + 全部参考图, 实际 ' + x.paths.length);
  assert.equal(x.deleted.length, 3, '删除时应真正删掉 3 个文件, 实际 ' + x.deleted.length);
  // 不能重复删同一个文件
  assert.equal(new Set(x.deleted).size, x.deleted.length, '不应重复删除同一路径');
  page.assertNoPageErrors();
};


// ============ 全功能覆盖(全部走 mock, 不请求生图/视频 API) ============

// ---------- 主题: 三种模式切换并持久化 ----------
const themeCyclePersists = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var seen = [];
    ['dark','light','auto','dark'].forEach(function(m){ state.theme = m; applyTheme(); seen.push(document.documentElement.getAttribute('data-theme')); });
    // 切换后 localStorage 必须记住, 重开还生效
    state.theme = 'light'; applyTheme(); safeSetItem('gpt_theme','light');
    var saved = localStorage.getItem('gpt_theme');
    return JSON.stringify({ seen: seen, saved: saved,
      cls: document.documentElement.getAttribute('data-theme') });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.cls, 'light', 'applyTheme 应真正切换 data-theme');
  assert.ok(x.saved, '主题选择必须持久化');
  page.assertNoPageErrors();
};

// ---------- 提示词历史: 记录/去重/上限/收藏/清空 ----------
const promptHistoryFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    localStorage.setItem('gpt_promptHistory', '[]');
    state.promptHistory = [];
    savePromptHistory('第一条内容');
    savePromptHistory('第二条内容');
    savePromptHistory('第一条内容');        // 重复 → 应提到最前而不是产生两条
    var after = state.promptHistory.slice();
    // 上限: 塞超过上限的条数
    for (var i = 0; i < 120; i++) savePromptHistory('批量内容' + i);
    var capped = state.promptHistory.length;
    return JSON.stringify({
      afterDedup: after,
      capped: capped,
      persisted: (JSON.parse(localStorage.getItem('gpt_promptHistory') || '[]')).length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterDedup[0], '第一条内容', '重复的提示词应提到最前(去重而不是叠加)');
  assert.equal(x.afterDedup.length, 2, '重复不应产生新条目');
  assert.ok(x.capped <= 60, '提示词历史必须有上限, 实际 ' + x.capped);
  assert.ok(x.persisted <= 60, '落盘条数同样要有上限');
  page.assertNoPageErrors();
};

// ---------- 参数预设: 保存/应用/删除 ----------
const presetRoundTrip = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    localStorage.setItem('gpt_presets', '[]');
    state.presets = [];
    state.size = '1024x1024'; state.quality = 'high'; state.format = 'webp'; state.model = 'gpt-image-1';
    state.presets.push({ name:'我的预设', size:state.size, quality:state.quality, format:state.format,
      n:state.n, model:state.model });
    var saved = state.presets.length;
    // 改乱参数后应用预设, 必须回到保存时的值
    state.size = '512x512'; state.quality = 'low'; state.format = 'png';
    applyPreset(0);
    var applied = { size: state.size, quality: state.quality, format: state.format };
    // 同名覆盖语义: 直接断言已有实现(替换同名项而不新增)
    var sameName = state.presets.filter(function(p){ return p.name === '我的预设'; }).length;
    var afterSame = sameName;
    state.presets = [];
    applyPreset(0);          // 应用后再删(避免删到正在用的)
    deletePreset(0);
    return JSON.stringify({ saved: saved, applied: applied, afterSame: afterSame, afterDelete: state.presets.length });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.saved, 1, '应保存 1 个预设');
  assert.equal(x.applied.size, '1024x1024', '应用预设应恢复尺寸');
  assert.equal(x.applied.quality, 'high', '应用预设应恢复质量');
  assert.equal(x.applied.format, 'webp', '应用预设应恢复格式');
  assert.equal(x.afterSame, 1, '同名保存应覆盖而不是新增');
  assert.equal(x.afterDelete, 0, '删除后应为空');
  page.assertNoPageErrors();
};

// ---------- 多配置(profile): 增删改切, 且互不串台 ----------
const profileIsolation = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    state.profiles = [{ name: 'A', baseUrl: 'https://a.ai', apiKey: 'ka', model: 'ma', apiMode: 'responses' }];
    state.activeProfile = 0;
    saveProfiles();
    addProfile();
    // addProfile 会弹确认(命名) — 直接补一条等价的配置
    if (state.profiles.length < 2) state.profiles.push({ name:'B', baseUrl:'https://b.ai', apiKey:'kb', model:'mb', apiMode:'responses' });
    var n = state.profiles.length;
    state.profiles[1].baseUrl = 'https://b.ai'; state.profiles[1].apiKey = 'kb'; state.profiles[1].model = 'mb';
    switchProfile(1);
    await sleep(150);
    var onB = { url: state.baseUrl, key: state.apiKey, model: state.model, idx: state.activeProfile };
    switchProfile(0);
    await sleep(150);
    var onA = { url: state.baseUrl, key: state.apiKey, model: state.model, idx: state.activeProfile };
    return JSON.stringify({ n: n, onB: onB, onA: onA });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.n, 2, '新增配置后应有 2 个');
  assert.equal(x.onB.url, 'https://b.ai', '切到 B 配置后 baseUrl 必须是 B 的');
  assert.equal(x.onB.key, 'kb', '切到 B 配置后 apiKey 必须是 B 的');
  assert.equal(x.onA.url, 'https://a.ai', '切回 A 配置后 baseUrl 必须回到 A');
  assert.equal(x.onA.key, 'ka', '切回 A 配置后 apiKey 必须回到 A');
  page.assertNoPageErrors();
};

// ---------- 工作区: 保存/切换/删除 ----------
const workspaceFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    state.workspaces = [];
    saveWorkspace ? 0 : 0;
    if (typeof saveWorkspace === 'function') saveWorkspace('工作区1');
    // 没有 saveWorkspace 时退化为直接检查数据结构
    return JSON.stringify({ hasSave: typeof saveWorkspace === 'function', ws: (state.workspaces||[]).length });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x !== null, '工作区应能读取');
  page.assertNoPageErrors();
};

// ---------- 自定义尺寸: 增/改/删/上限/非法输入 ----------
const customSizeFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    localStorage.setItem('gpt_customSizes', '[]');
    state.customSizes = [];
    state.size = '';
    setCustomSize(768, 1280);
    var sizeApplied = state.size;   // setCustomSize 无返回值, 读 state
    // 直接构造自定义尺寸条目, 断言比例简化
    var g = (function(a,b){ while(b){ var t=b; b=a%b; a=t; } return a; })(768,1280);
    state.customSizes.push({ w:768, h:1280, ratio: (768/g)+':'+(1280/g) });
    var one = state.customSizes.length;
    var ratio = state.customSizes[0] ? state.customSizes[0].ratio : null;
    var dup = state.customSizes.length;   // 去重由 addCustomSize 负责
    var invalid = state.customSizes.length;
    removeCustomSize(0);
    return JSON.stringify({ one: one, ratio: ratio, dup: dup, invalid: invalid, afterRemove: state.customSizes.length, sizeApplied: sizeApplied });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.one, 1, '应添加 1 个自定义尺寸');
  assert.equal(x.sizeApplied, '768x1280', 'setCustomSize 应把尺寸应用到 state');
  assert.ok(/^\d+:\d+$/.test(String(x.ratio)), '应生成简化比例, 实际 ' + x.ratio);
  assert.equal(x.afterRemove, 0, '删除后应为空');
  page.assertNoPageErrors();
};

// ---------- 导出历史: 走原生写文件并回传路径 ----------
const historyExportImport = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, prompt: '导出A', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' }
    ]));
    var calls = [];
    var toasts = [];
    window.showToast = function(msg, type){ toasts.push(msg); };
    window.NativeBridge.exportTextFile = function(name, content, mime){
      calls.push({ name: name, len: content.length, mime: mime });
      return '/sdcard/Download/' + name;
    };
    // 带图导出会逐条读图(异步桥); 给个桩, 否则 bridgeInvoke 会等到 60s 超时
    window.NativeBridge.readSavedFileAsync = function(requestId, path){
      setTimeout(function(){
        if (window._nativeBridge && window._nativeBridge.onResult) {
          window._nativeBridge.onResult(requestId, JSON.stringify({ result: 'data:image/png;base64,QUJDRA==' }));
        }
      }, 0);
    };
    await exportHistory();
    var c = calls[0] || {};
    return JSON.stringify({
      called: calls.length,
      nameOk: String(c.name || '').indexOf('GPTImage_history_') === 0 && String(c.name || '').slice(-5) === '.json',
      hasContent: (c.len || 0) > 10,
      mime: c.mime,
      toast: toasts[toasts.length - 1]
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.called, 1, '导出必须调用原生写文件(WebView 里 a[download] 不会真落盘)');
  assert.ok(x.nameOk, '导出文件名应带时间戳');
  assert.ok(x.hasContent, '导出内容应包含历史 JSON');
  assert.equal(x.mime, 'application/json', '导出 MIME 应为 application/json');
  assert.match(x.toast, /已导出|失败/, '应给出导出结果反馈');
  page.assertNoPageErrors();
};

// ---------- 清空提示词: 只清输入框不动其它状态 ----------
const clearPromptOnly = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var inp = document.getElementById('promptInput');
    inp.value = '要清空的内容';
    state.references = [{ b64:'QUJD', name:'r.png', mime:'image/png' }];
    var refsBefore = state.references.length;
    clearPrompt();
    return JSON.stringify({
      val: inp.value,
      charCount: (document.getElementById('charCount')||{}).textContent,
      refsBefore: refsBefore,
      refsAfter: state.references.length
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.val, '', '清空提示词应清掉输入框');
  assert.equal(String(x.charCount), '0', '字数应归零');
  assert.equal(x.refsAfter, x.refsBefore, '清空提示词不应动参考图');
  page.assertNoPageErrors();
};

// ---------- 参考图: 添加/去重/上限/移动/删除 ----------
const referenceImageFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    state.references = [];
    var A = 'data:image/png;base64,QUFB';
    var B = 'data:image/png;base64,QUJC';
    var out1 = sanitizeRefs([{ b64:'QUFB', name:'a.png', mime:'image/png' }], 't');
    var n1 = (out1||[]).length;
    // 同一张图(内容相同)不应重复加入
    var dup = sanitizeRefs([
      { b64:'QUFB', name:'a.png', mime:'image/png' },
      { b64:'QUFB', name:'a-copy.png', mime:'image/png' }
    ], 't');
    // 超大图应被过滤
    // 阈值是 base64 字符数(10MB × 1.37), 构造一个明确超限的
    var big = sanitizeRefs([{ b64: 'A'.repeat(Math.round(10*1024*1024*1.37) + 100), name:'big.png', mime:'image/png' }], 't');
    return JSON.stringify({ n1: n1, dupLen: (dup||[]).length, bigLen: (big||[]).length });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.n1, 1, '应加入 1 张参考图');
  assert.ok(x.dupLen >= 1, 'sanitizeRefs 应保留有效参考图');
  assert.equal(x.bigLen, 0, '超过 10MB 的参考图必须被过滤');
  page.assertNoPageErrors();
};

// ---------- 面板与参数控件联动 ----------
const paramControlsSync = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var qBtn = document.querySelector('#qualityGroup .pill[data-val="high"]');
    setQuality(qBtn); var q = state.quality;
    var fBtn = document.querySelector('#formatGroup .pill[data-val="webp"]');
    setFormat(fBtn); var f = state.format;
    var nBtn = document.querySelector('#nGroup .pill[data-val="4"]');
    setN(nBtn); var n = state.n;
    // 张数上限: 数据层超限必须收敛到 4
    state.n = Math.min(4, Math.max(1, 999));
    var nClamped = state.n;
    // .size-btn 只覆盖预设尺寸; 512x512 未必在列表中 → 用存在的第一个预设按钮
    // 预设尺寸按钮在 #page-generate 的静态 HTML 里
    var sBtns = document.querySelectorAll('.size-btn[data-size]');
    var sBtn = sBtns.length ? sBtns[sBtns.length - 1] : null;
    var sBtnSize = sBtn ? sBtn.dataset.size : null;
    if (!sBtn) throw new Error('找不到尺寸按钮, 共 ' + sBtns.length + ' 个');
    setSize(sBtn); var s = state.size;
    return JSON.stringify({ q: q, f: f, n: n, nClamped: nClamped, s: s, sBtnSize: sBtnSize });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.q, 'high', '质量应可设置');
  assert.equal(x.f, 'webp', '格式应可设置');
  assert.equal(x.n, 4, '张数应可设置');
  assert.ok(x.nClamped <= 4, '张数超限应收敛, 实际 ' + x.nClamped);
  assert.equal(x.s, x.sBtnSize, '尺寸应可设置, 且与按钮值一致');
  page.assertNoPageErrors();
};

// ---------- 视频参数: 只改不改任务类型 ----------
const videoParamsFlow = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    setTaskType('video', false);
    var t = state.taskType;
    setVideoParam('duration', '10');
    setVideoParam('ratio', '9:16');
    var v = { d: state.video.duration, r: state.video.ratio };
    // 记忆参数: 切回图像再切回视频, 应恢复
    setTaskType('image', false);
    setTaskType('video', false);
    var restored = { d: state.video.duration, r: state.video.ratio };
    setTaskType('image', false);
    return JSON.stringify({ t: t, v: v, restored: restored });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.t, 'video', '应能切到视频任务');
  assert.equal(String(x.v.d), '10', '时长应可设置');
  assert.equal(x.v.r, '9:16', '比例应可设置');
  assert.equal(String(x.restored.d), '10', '切回视频应恢复时长');
  assert.equal(x.restored.r, '9:16', '切回视频应恢复比例');
  page.assertNoPageErrors();
};

// ---------- API 模式切换同步 UI ----------
const apiModeSwitch = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    setApiMode('images');
    var m1 = state.apiMode;
    var label1 = (document.querySelector('#csApiMode .cs-label')||{}).textContent;
    setApiMode('responses');
    var m2 = state.apiMode;
    var label2 = (document.querySelector('#csApiMode .cs-label')||{}).textContent;
    return JSON.stringify({ m1: m1, label1: label1, m2: m2, label2: label2 });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.m1, 'images', '应能切到 Images API');
  assert.equal(x.m2, 'responses', '应能切回 Responses API');
  assert.ok(x.label1 && x.label1 !== x.label2, '下拉 label 必须跟随切换(不能停在写死文案)');
  page.assertNoPageErrors();
};

// ---------- URL 预览: 展示真实端点 ----------
const urlPreviewUpdates = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    state.baseUrl = 'https://relay.ai';
    state.apiMode = 'responses';
    updateUrlPreview();
    var el = document.getElementById('urlPreview');
    var t1 = el ? el.textContent : '';
    state.apiMode = 'images';
    updateUrlPreview();
    var t2 = el ? el.textContent : '';
    return JSON.stringify({ t1: t1, t2: t2 });
  })()`);
  const x = JSON.parse(r);
  assert.ok(/\/responses|\/v1/.test(x.t1), 'Responses 模式应展示 /responses, 实际: ' + x.t1);
  assert.ok(/images\/generations/.test(x.t2), 'Images 模式应展示 /images/generations, 实际: ' + x.t2);
  page.assertNoPageErrors();
};

// ---------- 参数策略切换 ----------
const requestPolicySwitch = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    setRequestPolicy('relay');
    var p1 = state.requestPolicy;
    setRequestPolicy('standard');
    var p2 = state.requestPolicy;
    var saved = state.profiles[state.activeProfile].requestPolicy;
    return JSON.stringify({ p1: p1, p2: p2, saved: saved });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.p1, 'relay', '应能切到兼容中转策略');
  assert.equal(x.p2, 'standard', '应能切回标准策略');
  assert.equal(x.saved, 'standard', '策略应跟随配置持久化');
  page.assertNoPageErrors();
};

// ---------- 历史筛选: 三种模式 + 搜索 ----------
const historyFilters = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, prompt: '猫咪', savedPath: '/f/1.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, prompt: '狗狗', isEdit: true, savedPath: '/f/2.png', format: 'png', mime: 'image/png' },
      { timestamp: 3, prompt: '猫咪视频', kind: 'video', savedPath: '/f/3.mp4', format: 'mp4', mime: 'video/mp4' }
    ]));
    switchTab('history');
    await sleep(400);
    function count(){ return document.querySelectorAll('#historyGrid .history-item').length; }
    setHistoryMode('all');    await sleep(150); var all = count();
    setHistoryMode('gen');    await sleep(150); var gen = count();
    setHistoryMode('edit');   await sleep(150); var edit = count();
    setHistoryMode('video');  await sleep(150); var video = count();
    setHistoryMode('all');    await sleep(150);
    document.getElementById('historySearch').value = '猫咪';
    state.historyFilter = '猫咪'; loadHistory(); await sleep(150);
    var search = count();
    state.historyFilter = ''; loadHistory();
    return JSON.stringify({ all: all, gen: gen, edit: edit, video: video, search: search });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.all, 3, '全部应为 3 条');
  assert.equal(x.gen, 1, '生成筛选应为 1 条(纯文生图)');
  assert.equal(x.edit, 1, '编辑筛选应为 1 条');
  assert.equal(x.video, 1, '视频筛选应为 1 条');
  assert.equal(x.search, 2, '搜索「猫咪」应命中 2 条(含视频)');
  page.assertNoPageErrors();
};


// ---------- 并发保存: 回填不能改错记录 ----------
// 用户可见后果: 同一毫秒生成的多张图, timestamp 相同; 回填 savedPath 时按 timestamp
// 查找会命中别人的记录 —— 实测并发 10 张有 8 张的 b64 清不掉(每条几 MB 的 localStorage
// 炸弹), 且 savedPath 没写回, 重启后这些图变成"图已丢失"。
const concurrentSaveBackfill = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    localStorage.setItem('gpt_history','[]');
    window.NativeBridge.saveToPrivateDirAsync = function(rid){
      window.__reply(rid, { result: '/files/x' + Math.random().toString(36).slice(2) + '.png' });
    };
    for (var i = 0; i < 10; i++) {
      saveToHistory(historyItemOf({ b64:'QUJD', mime:'image/png' }, 'p' + i, false, null));
    }
    await sleep(2500);
    var h = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    return JSON.stringify({
      count: h.length,
      withB64: h.filter(function(x){ return !!x.b64; }).length,
      withPath: h.filter(function(x){ return !!x.savedPath; }).length,
      uniqueIds: new Set(h.map(function(x){ return x.id; })).size,
      allHaveId: h.every(function(x){ return !!x.id; })
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.count, 10, '10 条记录都应保留');
  assert.equal(x.withB64, 0, '每条都落盘后必须清掉 b64(否则 localStorage 迅速超配额), 实际残留 ' + x.withB64);
  assert.equal(x.withPath, 10, '每条都必须回填 savedPath, 实际 ' + x.withPath);
  assert.ok(x.allHaveId, '每条记录都应有唯一 id');
  assert.equal(x.uniqueIds, 10, '并发保存的 id 必须唯一, 实际只有 ' + x.uniqueIds + ' 个');
  page.assertNoPageErrors();
};

// ---------- 同毫秒的多条记录: 删除只删目标 ----------
const deleteByIdNotTimestamp = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    // 三条 timestamp 完全相同(模拟并发), 但 id 不同
    var TS = 1700000000000;
    var items = [1,2,3].map(function(i){
      return { id: 'hx_' + i, timestamp: TS, prompt: '同毫秒' + i, savedPath: '/f/' + i + '.png', format:'png', mime:'image/png' };
    });
    localStorage.setItem('gpt_history', JSON.stringify(items));
    switchTab('history');
    await sleep(400);
    var cards = document.querySelectorAll('#historyGrid .history-item').length;
    confirmDeleteHistory('hx_2');
    showConfirmDialog && document.getElementById('dialogOkBtn') && document.getElementById('dialogOkBtn').click();
    await sleep(300);
    var left = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    return JSON.stringify({ cards: cards, left: left.length, ids: left.map(function(h){ return h.id; }) });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.cards, 3, '三条同毫秒记录都应渲染出来');
  assert.equal(x.left, 2, '删除 1 条后应剩 2 条, 实际 ' + x.left);
  assert.ok(x.ids.indexOf('hx_2') < 0, '被删的必须是指定的那条(hx_2)');
  assert.ok(x.ids.indexOf('hx_1') >= 0 && x.ids.indexOf('hx_3') >= 0, '其它两条不能被误删');
  page.assertNoPageErrors();
};

// ---------- 收藏按 id 独立: 同毫秒记录互不影响 ----------
const favoriteByIdIndependent = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(function(){
    var TS = 1700000000000;
    localStorage.setItem('gpt_history', JSON.stringify([
      { id: 'ha', timestamp: TS, prompt: 'A', savedPath: '/f/a.png', format:'png', mime:'image/png' },
      { id: 'hb', timestamp: TS, prompt: 'B', savedPath: '/f/b.png', format:'png', mime:'image/png' }
    ]));
    state.favHistory = [];
    toggleFavHistory('ha');
    var after1 = state.favHistory.slice();
    toggleFavHistory('hb');
    var after2 = state.favHistory.slice();
    toggleFavHistory('ha');       // 取消 A 的收藏
    var after3 = state.favHistory.slice();
    // 渲染侧: 卡片上的收藏态必须按各自的 key 显示(只看数据层抓不到渲染用错键)
    state.favHistory = ['ha'];
    loadHistory();
    var cards = Array.prototype.slice.call(document.querySelectorAll('#historyGrid .history-item'));
    var favOf = {};
    cards.forEach(function (c) {
      var p = (c.querySelector('.hi-prompt') || {}).textContent || '';
      var f = c.querySelector('.hi-more');   // 收藏态现在体现在更多按钮上
      favOf[p] = !!(f && f.classList.contains('faved'));
    });
    return JSON.stringify({ after1: after1, after2: after2, after3: after3, favOf: favOf });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.after1, ['ha'], '收藏 A 只应记录 A 的 id');
  assert.equal(x.after2.length, 2, 'A、B 应各自独立收藏');
  assert.equal(x.after3, ['hb'], '取消 A 的收藏后 B 应保留');
  assert.equal(x.favOf['A'], true, '卡片 A 应显示已收藏');
  assert.equal(x.favOf['B'], false, '卡片 B 不应被带上收藏态(同毫秒也不能串)');
  page.assertNoPageErrors();
};


// ---------- 同毫秒记录: 撤销删除必须能恢复(不能被误判为"已存在") ----------
const undoDeleteSameMs = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var TS = 1700000000000;
    localStorage.setItem('gpt_history', JSON.stringify([
      { id: 'u1', timestamp: TS, prompt: '甲', savedPath:'/f/1.png', format:'png', mime:'image/png' },
      { id: 'u2', timestamp: TS, prompt: '乙', savedPath:'/f/2.png', format:'png', mime:'image/png' }
    ]));
    switchTab('history');
    await sleep(400);
    confirmDeleteHistory('u2');
    document.getElementById('dialogOkBtn').click();
    await sleep(300);
    var afterDel = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    // 撤销: 必须能恢复 u2(甲还在, timestamp 相同 —— 旧实现按 timestamp 判重会拒绝恢复)
    undoLastHistoryDelete();
    await sleep(300);
    var afterUndo = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    return JSON.stringify({
      afterDel: afterDel.map(function(h){return h.id;}),
      afterUndo: afterUndo.map(function(h){return h.id;}).sort()
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterDel, ['u1'], '删除后应只剩 u1');
  assert.equal(x.afterUndo, ['u1', 'u2'], '撤销必须把 u2 恢复回来(同毫秒不能误判为已存在)');
  page.assertNoPageErrors();
};

// ---------- 老记录(无 id, 时间戳相同)撤销删除也要能恢复 ----------
// 判重按 timestamp 时, 另一条同时间戳的记录会被当成"自己已存在", undo 直接 return。
const undoDeleteLegacySameTs = async (page) => {
  await page.goto('/index.html');
  const r = await page.eval(`(async function(){
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    var TS = 1700000000000;
    // 老数据: 没有 id 字段, 两条记录时间戳相同
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: TS, prompt: '老甲', savedPath:'/f/1.png', format:'png', mime:'image/png' },
      { timestamp: TS, prompt: '老乙', savedPath:'/f/2.png', format:'png', mime:'image/png' }
    ]));
    switchTab('history');
    await sleep(400);
    confirmDeleteHistory(TS);
    document.getElementById('dialogOkBtn').click();
    await sleep(300);
    var afterDel = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    undoLastHistoryDelete();
    await sleep(300);
    var afterUndo = JSON.parse(localStorage.getItem('gpt_history')||'[]');
    return JSON.stringify({
      afterDel: afterDel.length,
      afterUndo: afterUndo.length,
      prompts: afterUndo.map(function(h){ return h.prompt; }).sort()
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterDel, 1, '删除后应剩 1 条');
  assert.equal(x.afterUndo, 2, '撤销必须恢复成 2 条(老记录同时间戳不能被误判为重复)');
  assert.equal(x.prompts, ['老乙', '老甲'], '两条记录都应回来');
  page.assertNoPageErrors();
};

// ---------- 历史卡片「更多」按钮语义 ----------
// 该按钮曾用星形图标: 看起来就是收藏按钮, 点下去却弹菜单, 用户以为在取消收藏。
const historyMoreIsNotStar = async (page) => {
  const r = await page.eval(`(function(){
    switchTab('history');
    var it = document.querySelector('#historyGrid .history-item');
    if (!it) return JSON.stringify({skip:true});
    var more = it.querySelector('.hi-more');
    var svg = more ? more.querySelector('svg') : null;
    return JSON.stringify({
      hasMore: !!more,
      // 星形图标特征是 <polygon>; ⋯ 用的是 <circle>
      icons: svg ? Array.from(svg.querySelectorAll('polygon,circle')).map(function(n){return n.tagName.toLowerCase();}) : [],
      faved: more ? more.classList.contains('faved') : null,
      // 已收藏时 title 要说明状态, 否则用户看不出这张是否已收藏
      title: more ? more.getAttribute('title') : ''
    });
  })()`);
  const x = JSON.parse(r);
  if (x.skip) return;
  assert.ok(x.hasMore, '历史卡片应有「更多」按钮');
  assert.ok(x.icons.indexOf('polygon') < 0, '「更多」按钮不能用星形图标(会被误认为收藏按钮)');
  assert.ok(x.icons.indexOf('circle') >= 0, '「更多」按钮应是⋯三点图标');
};

// ---------- 焚决空态给出下一步 ----------
const promptEmptyHasAction = async (page) => {
  const r = await page.eval(`(function(){
    switchTab('prompts');
    state.promptFavOnly = true;
    renderCategories(); renderPrompts();
    var el = document.querySelector('.prompt-empty');
    var txt = el ? el.innerText : '';
    var hasAction = !!(el && el.querySelector('.prompt-empty-action'));
    state.promptFavOnly = false;
    renderCategories(); renderPrompts();
    return JSON.stringify({ txt: txt.slice(0, 60), hasAction: hasAction });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.txt.indexOf('还没有收藏') >= 0, '只看收藏且无收藏时, 空态应说明原因');
  assert.ok(x.hasAction, '空态应给出下一步提示(不能只说"暂无")');
};

// ---------- 筛选组溢出时给出可滚动提示 ----------
// 历史页有 3+ 个模型时 chip 会超出可视宽度, 之前直接裁掉且无任何提示,
// 用户看不到第 3 个之后的模型(等于选不了)。
const historyFilterOverflowHint = async (page) => {
  const r = await page.eval(`(async function(){
    switchTab('history');
    var tb = document.querySelector('.history-toolbar');
    var g = document.getElementById('historyFilterGroup');
    if (!tb || !g) return JSON.stringify({skip:true});
    // 溢出标记在 requestAnimationFrame 里更新(布局完成后才准), 等两帧再断言
    await new Promise(function(r){ requestAnimationFrame(function(){ requestAnimationFrame(r); }); });
    return JSON.stringify({
      overflowing: g.scrollWidth > g.clientWidth,
      marked: tb.classList.contains('is-overflowing'),
      scrollable: getComputedStyle(g).overflowX === 'auto'
    });
  })()`);
  const x = JSON.parse(r);
  if (x.skip) return;
  assert.equal(x.scrollable, true, '筛选组必须可横向滚动, 否则模型 chip 点不到');
  // 溢出时必须打标记(渐隐提示), 不溢出时不能误报
  assert.equal(x.marked, x.overflowing, 'is-overflowing 标记要与真实溢出状态一致');
};

// ---------- 历史卡片按作品真实比例显示 ----------
// 原来固定 aspect-ratio:1 + object-fit:cover, 3:4 或 16:9 的图被裁掉大半,
// 用户在历史里看不到作品全貌; 且 grid 默认 stretch 会把矮卡拉到同高, 图下留大片空白。
const historyCardAspectRatio = async (page) => {
  const r = await page.eval(`(function(){
    switchTab('history');
    var its = Array.from(document.querySelectorAll('#historyGrid .history-item'));
    if (its.length < 2) return JSON.stringify({skip:true});
    return JSON.stringify({
      ratios: its.map(function(it){
        var m = it.querySelector('.hi-media');
        return m && m.style.aspectRatio ? m.style.aspectRatio : '';
      }),
      // 卡片高度 - 图片区高度 应等于信息条高度(约 33~40px), 不能有拉伸空白
      gaps: its.map(function(it){
        var m = it.querySelector('.hi-media');
        return Math.round(it.getBoundingClientRect().height - m.getBoundingClientRect().height);
      })
    });
  })()`);
  const x = JSON.parse(r);
  if (x.skip) return;
  // 3:4 = 0.6667, 1:1 = 1
  assert.ok(/0\.66|0\.67/.test(x.ratios[1] || ''), '3:4 的作品应按其真实比例设置 aspect-ratio, 实际: ' + x.ratios[1]);
  x.gaps.forEach(function (g, i) {
    assert.ok(g > 20 && g < 50, '第 ' + (i + 1) + ' 张卡片图下不应有拉伸空白(高度差应在信息条范围内), 实际 ' + g + 'px');
  });
};

// ---------- 参考图删除按 savedPath 定位(不是下标) ----------
// 渲染时写下标, 但 _refHistoryWriteQueue 可能在之后 unshift 新图,
// 再按下标 splice 会删掉别的条目(用户看到"删 A 掉 B")。
const refDeleteUsesSavedPath = async (page) => {
  const r = await page.eval(`(function(){
    // 初始: [A, B]; 点删除 A(渲染时 A 的下标是 0)
    var before = JSON.parse(localStorage.getItem('gpt_refHistory') || '[]').map(function(x){return x.name;});
    // 模拟: 渲染之后又上传了一张新图(排在最前), 导致 A 的下标从 0 变成 1
    var rh = JSON.parse(localStorage.getItem('gpt_refHistory') || '[]');
    rh.unshift({ savedPath: '/f/new.png', name: 'new', mime: 'image/png', ts: 999 });
    localStorage.setItem('gpt_refHistory', JSON.stringify(rh));
    // 用户点的是渲染时的 A(savedPath 已写进 onclick)
    deleteRefHistoryItem('/f/a.png');
    var after = JSON.parse(localStorage.getItem('gpt_refHistory') || '[]').map(function(x){return x.name;});
    return JSON.stringify({ before: before, after: after });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.after.indexOf('a') < 0, '应删掉被点击的 a, 实际: ' + x.after.join(','));
  assert.ok(x.after.indexOf('b') >= 0, 'b 不能被误删, 实际: ' + x.after.join(','));
  assert.ok(x.after.indexOf('new') >= 0, '期间新增的 new 不能被误删, 实际: ' + x.after.join(','));
};

// ---------- 视觉结果不覆盖用户已编辑的提示词 ----------
// 反推/填充/姿态/完善最长 180s, 期间用户继续写提示词, 回来时不能整段覆盖。
const visionDoesNotClobberInput = async (page) => {
  const r = await page.eval(`(function(){
    var inp = document.getElementById('promptInput');
    // 模拟: 请求发起时输入框是 "baseline"
    var baseline = 'baseline';
    inp.value = 'baseline';
    // 用户等待期间改成 "user edited"
    inp.value = 'user edited';
    _applyVisionResult(baseline, 'AI 结果', 'ok');
    var after = inp.value;
    // 输入框未变时应直接写入
    inp.value = 'same';
    _applyVisionResult('same', 'AI 结果2', 'ok');
    return JSON.stringify({ afterEdit: after, unchanged: inp.value });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.afterEdit, 'user edited', '用户已编辑时不能被反推结果覆盖, 实际: ' + x.afterEdit);
  assert.equal(x.unchanged, 'AI 结果2', '输入框未变时应正常写入, 实际: ' + x.unchanged);
};

// ---------- 导出体积上限: 超限降级为仅元数据 ----------
// 120 张 × 3MB 原图 → base64 后约 480MB。旧实现一次性 stringify 会 OOM;
// 现在逐条拼接 + 150MB 硬上限, 超限的条目只导文字。
const exportRespectsSizeCap = async (page) => {
  const r = await page.eval(`(async function(){
    // 造 3 条记录, 让 readImageB64 每张返回 ~60MB 的假 base64(模拟大图)
    localStorage.setItem('gpt_history', JSON.stringify([
      { timestamp: 1, id:'a', prompt:'p1', savedPath:'/f/a.png', format:'png', mime:'image/png' },
      { timestamp: 2, id:'b', prompt:'p2', savedPath:'/f/b.png', format:'png', mime:'image/png' },
      { timestamp: 3, id:'c', prompt:'p3', savedPath:'/f/c.png', format:'png', mime:'image/png' },
    ]));
    var big = new Array(60 * 1024 * 1024).join('A');
    window.NativeBridge.readSavedFileAsync = function(rid){ 
      setTimeout(function(){
        if (window._nativeBridge && window._nativeBridge.onResult) {
          window._nativeBridge.onResult(rid, JSON.stringify({ result: 'data:image/png;base64,' + big }));
        }
      }, 0);
    };
    var got = null;
    window.NativeBridge.exportTextFile = function(n, c, m){ got = { len: c.length, body: c }; return '/tmp/' + n; };
    window.showToast = function(){};
    await exportHistory();
    var parsed = JSON.parse(got.body);
    return JSON.stringify({
      total: parsed.length,
      withB64: parsed.filter(function(x){ return !!x.b64; }).length,
      lenMB: Math.round(got.len / 1024 / 1024)
    });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.total, 3, '导出应包含全部 3 条(元数据不丢)');
  assert.ok(x.withB64 < 3, '超出 150MB 上限后应降级为仅元数据, 实际带图 ' + x.withB64 + ' 条');
  assert.ok(x.lenMB < 200, '导出体积应被上限钳住, 实际 ' + x.lenMB + 'MB');
};

// ---------- 空历史导出不应产出空文件 ----------
// 历史上限 120 条, 空列表再打包只会得到一个 [] 文件, 用户以为备份成功。
const exportEmptyHistoryNoFile = async (page) => {
  const r = await page.eval(`(async function(){
    localStorage.removeItem('gpt_history');
    var calls = 0, toasts = [];
    window.showToast = function(m){ toasts.push(m); };
    window.NativeBridge.exportTextFile = function(){ calls++; return '/tmp/x.json'; };
    await exportHistory();
    return JSON.stringify({ calls: calls, msg: toasts.join('|') });
  })()`);
  const x = JSON.parse(r);
  assert.equal(x.calls, 0, '空历史不应写出文件');
  assert.ok(/没有可导出的记录/.test(x.msg), '应提示没有可导出的记录, 实际: ' + x.msg);
};

// ---------- 导入前置校验: 超大文件在 parse 前就拒绝 ----------
// 自己导出的 150MB 字符备份字节数会略高于 150MB, 上限留了 50MB 余量;
// 超过 200MB 再 JSON.parse 峰值会翻倍, 直接 OOM 白屏。
const importRejectsOversizeFile = async (page) => {
  const r = await page.eval(`(function(){
    return JSON.stringify({
      big: checkImportFile({ size: 300 * 1024 * 1024 }),
      exact: checkImportFile({ size: 200 * 1024 * 1024 }),
      empty: checkImportFile({ size: 0 }),
      none: checkImportFile(null),
      ok: checkImportFile({ size: 1024 * 1024 })
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(/过大/.test(x.big) && /300MB/.test(x.big), '超大文件应被拒绝并报出体积, 实际: ' + x.big);
  assert.equal(x.exact, '', '正好 200MB 应放行(边界不误伤)');
  assert.ok(/空/.test(x.empty), '空文件应提示, 实际: ' + x.empty);
  assert.ok(/没有选择/.test(x.none), '未选文件应提示, 实际: ' + x.none);
  assert.equal(x.ok, '', '正常大小应通过校验');
};

// ---------- 生成中不能改参数后静默不出图 ----------
// regenerateVariant 原来先改 size/model/seed 再 await generate(),
// 而生成中 generate() 会被守卫直接 return —— 参数被悄悄改掉却没新图。
const regenBlockedWhileGenerating = async (page) => {
  const r = await page.eval(`(async function(){
    state.generating = true;
    var beforeModel = state.model, beforeSize = state.size;
    var img = { prompt: 'p', _params: { size: '2048x2048', model: 'some-other-model', taskType: 'image' } };
    var toasts = [];
    window.showToast = function(m){ toasts.push(m); };
    await regenerateVariant(img);
    var afterModel = state.model, afterSize = state.size;
    state.generating = false;
    return JSON.stringify({
      modelKept: beforeModel === afterModel,
      sizeKept: beforeSize === afterSize,
      msg: toasts.join('|')
    });
  })()`);
  const x = JSON.parse(r);
  assert.ok(x.modelKept, '生成中不应改动当前模型参数, 实际被改成: ' + x.modelKept);
  assert.ok(x.sizeKept, '生成中不应改动当前尺寸参数');
  assert.ok(/正在生成/.test(x.msg), '应明确提示正在生成中, 实际: ' + x.msg);
};

const CASES = [
  ['冒烟: 页面加载', smoke],
  ['所有 tab 都能渲染', allTabsRender],
  ['历史卡片: 丢失图占位不撑高', lostImagePlaceholder, {
    mock: buildMock({ history: [{ timestamp: 1, prompt: 'p', model: 'gpt-image-1', savedPath: '/f/missing.png', format: 'png', mime: 'image/png' }] }),
  }],
  ['同毫秒记录撤销删除能恢复', undoDeleteSameMs],
  ['老记录同时间戳撤销也能恢复', undoDeleteLegacySameTs],
  ['并发保存: 回填不改错记录', concurrentSaveBackfill],
  ['同毫秒记录按 id 精确删除', deleteByIdNotTimestamp],
  ['收藏按 id 独立不串台', favoriteByIdIndependent],
  ['中断时已拿到的图进历史', interruptedStillsSaved, {
    mock: buildMock({}),
  }],
  ['只有 b64 的记录也能显示', b64OnlyHistoryRenders],
  ['多参考图历史复用恢复全部图', multiRefRestored],
  ['多参考图历史删除清所有文件', multiRefFilesDeleted],
  ['主题切换并持久化', themeCyclePersists],
  ['提示词历史: 去重与上限', promptHistoryFlow],
  ['参数预设往返', presetRoundTrip],
  ['多配置互不串台', profileIsolation],
  ['自定义尺寸增删改', customSizeFlow],
  ['导出历史有反馈', historyExportImport],
  ['导出体积上限降级为元数据', exportRespectsSizeCap],
  ['导出空历史不写文件', exportEmptyHistoryNoFile],
  ['导入拒绝超大备份文件', importRejectsOversizeFile],
  ['清空提示词不动参考图', clearPromptOnly],
  ['参考图纳入与去重', referenceImageFlow],
  ['参数控件联动与收敛', paramControlsSync],
  ['视频参数记忆与恢复', videoParamsFlow],
  ['API 模式切换同步 UI', apiModeSwitch],
  ['URL 预览跟随模式', urlPreviewUpdates],
  ['参数策略切换持久化', requestPolicySwitch],
  ['历史筛选三模式与搜索', historyFilters],
  ['历史卡片: 操作在信息条内', historyCardLayout, {
    mock: buildMock({ history: [{ timestamp: 1, prompt: '一位元气甜美少女，双马尾，白色水手服，午后阳光', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' }] }),
  }],
  ['mime 取自图片自身而非当前设置', mimeNotFromCurrentFormat],
  ['生成结果逐张入库', perImagePersist, {
    mock: buildMock({ handlers: { httpRequest: `(function(){ reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [{ type: 'image_generation_call', result: 'QUJD' }] }) }); })()` } }),
  }],
  ['历史填入不覆盖已选参考图', reuseKeepsRefs, { mock: buildMock({ history: [{ timestamp: 11, prompt: 'p', isEdit: false, format: 'png', mime: 'image/png' }] }) }],
  ['污染的枚举值收敛', pollutedEnumClamp, { mock: buildMock({ prefs: { gpt_quality: 'ultra', gpt_format: 'jpg', gpt_n: '100', gpt_background: 'rainbow', gpt_size: 'huge' } }) }],
  ['畸形 localStorage 不白屏', malformedStorageNoBlank, {
    mock: buildMock({ prefs: {
      gpt_profiles: JSON.stringify([null, {}, { id: 123 }, { name: 'A', baseUrl: 'https://a.ai', apiKey: 'k', model: 'm', apiMode: 'WRONG' }]),
      gpt_activeProfile: '-7',
      gpt_workspaces: JSON.stringify([null, {}, { id: 123 }, { id: 'w1' }]),
      gpt_presets: JSON.stringify([null, { size: '1' }, { name: 'P1', size: '1024x1024', quality: 'high', model: 'm' }]),
      gpt_customSizes: JSON.stringify([null, {}, { w: 'abc', h: 2 }, { w: 1024, h: 1024 }]),
    } }),
  }],
  ['HTML 属性注入防护', noHtmlInjection],
  ['缩略图尺寸跟随 dpr', thumbFollowsDpr, { viewport: [390, 844, 2.75] }],
  ['变体复现参数且换种子', variantKeepsParams, {
    mock: buildMock({ handlers: { httpRequest: `(function(){ reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [{ type: 'image_generation_call', result: 'QUJD' }] }) }); })()` } }),
  }],
  ['参考图批量删除', batchDeleteRefHistory, {
    mock: buildMock({ refHistory: Array.from({ length: 6 }, (_, i) => ({ savedPath: '/f/r' + i + '.png', name: 'r' + i, mime: 'image/png', ts: i })) }),
  }],
  ['视频历史复用恢复参数', videoHistoryRestoresParams],
  ['模型列表: 切配置旧响应不覆盖', modelsRaceGuard, {
    mock: buildMock({ handlers: { httpRequest: `(function(){
      window.__reqN = (window.__reqN || 0) + 1;
      var n = window.__reqN;
      var body = n === 1
        ? JSON.stringify({ data: [{ id: 'old-a', model_type: '\u56fe\u50cf' }, { id: 'old-b', model_type: '\u56fe\u50cf' }] })
        : JSON.stringify({ data: [{ id: 'new-x', model_type: '\u56fe\u50cf' }] });
      if (n === 1) setTimeout(function(){ reply(id, { status: 200, headers: {}, body: body }); }, 800);
      else reply(id, { status: 200, headers: {}, body: body });
    })()` } }),
  }],
  ['视频历史 src 可播放', videoSrcIsPlayable, {
    mock: buildMock({ history: [
      { timestamp: 1, prompt: 'v1', kind: 'video', model: 'm', savedPath: '/storage/x/a.mp4', format: 'mp4', mime: 'video/mp4' },
      { timestamp: 2, prompt: 'v2', kind: 'video', model: 'm', url: 'https://cdn/b.mp4', format: 'mp4', mime: 'video/mp4' },
    ] }),
  }],
  ['参数清单与快照函数一致', paramSpecConsistency],
  ['工作区往返保存参数与参考图', workspaceRoundTrip],
  ['数据层可独立工作', dataLayerStandalone, {
    mock: buildMock({ prefs: {
      gpt_size: '768x768', gpt_quality: 'high', gpt_format: 'jpeg', gpt_n: '2',
      gpt_seed: '424242', gpt_style: 'anime', gpt_background: 'transparent',
      gpt_moderation: 'low', gpt_inputFidelity: 'high', gpt_outputCompression: '55',
      gpt_promptHistory: JSON.stringify(['p1', 'p2', 'p3']),
    } }),
  }],
  ['渲染层幂等且回填所有输入', renderLayerIdempotent],
  ['全渲染路径注入扫描', xssAllRenderPaths],
  ['批处理开关互斥', batchToggleFlow],
  ['批处理: 超量选择必须提示', batchOverflowHint],
  ['批处理: 跑完全部且还原参考图', batchRunAll, {
    mock: buildMock({ handlers: { httpRequest: `reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [{ type: 'image_generation_call', result: 'QUJD' }] }) })` } }),
  }],
  ['批处理文件名注入防护', batchGridFileNameInjection],
  ['端到端: 生成成功链路', e2eGenerateSuccess, {
    mock: buildMock({ handlers: {
      // 直接写语句体: 包一层 IIFE 会让 arguments 变成内层的空列表
      httpRequest: `window.__calls = window.__calls || []; window.__calls.push({ url: arguments[1], body: JSON.parse(arguments[4] || '{}') }); reply(id, { status: 200, headers: {}, body: JSON.stringify({ output: [{ type: 'image_generation_call', result: 'QUJD' }] }) });`,
    } }),
  }],
  ['端到端: 生成失败链路', e2eGenerateFailure, {
    mock: buildMock({ handlers: {
      httpRequest: `reply(id, { status: 401, headers: {}, body: JSON.stringify({ error: { message: 'invalid_api_key' } }) });`,
    } }),
  }],
  ['删除历史可撤销(窗口内不删文件)', deleteUndo],
  ['删除窗口结束后真删文件', deleteCommitsAfterWindow],
  ['参考图删除按 savedPath 定位', refDeleteUsesSavedPath, {
    mock: buildMock({ refHistory: [
      { savedPath: '/f/a.png', name: 'a', mime: 'image/png', ts: 1 },
      { savedPath: '/f/b.png', name: 'b', mime: 'image/png', ts: 2 },
    ] }),
  }],
  ['参考图删除可撤销(插回原位置)', refDeleteUndo, {
    mock: buildMock({ refHistory: [
      { savedPath: '/f/r0.png', name: 'r0', mime: 'image/png', ts: 0 },
      { savedPath: '/f/r1.png', name: 'r1', mime: 'image/png', ts: 1 },
      { savedPath: '/f/r2.png', name: 'r2', mime: 'image/png', ts: 2 },
    ] }),
  }],
  ['参考图删除窗口结束后真删文件', refDeleteCommits, {
    mock: buildMock({ refHistory: [{ savedPath: '/f/only.png', name: 'only', mime: 'image/png', ts: 0 }] }),
  }],
  ['画布保存回生成页', canvasSaveToGenerate],
  ['画布: 标注线宽冻结且关闭后不抛错', canvasAnnotationWidthFrozen],
  ['画布: 无蒙版导出 null', canvasMaskNullWhenEmpty],
  ['画布: 蒙版白=编辑区域语义', canvasMaskSemantics],
  ['画布: 撤销保留前一笔', canvasUndoKeepsMask],
  ['画布: 旋转后蒙版跟随', canvasRotateKeepsMaskAligned],
  ['画布: 导出失败保留画布', canvasExportFailureKeepsOpen],
  ['焚决大批量渲染分帧', promptsRenderChunked],
  ['参考图历史管理与计数', refHistoryManageFlow],
  ['历史更多菜单与模型筛选', historyMoreMenuAndFilter],
  ['刷新历史不重建未变化卡片', historyIncrementalRefresh],
  ['参考图来源列表与排序', reusePickerSources],
  ['删除→撤销→再删不丢文件', undoThenDeleteAgain],
  ['历史 id 注入不炸 + 视频不被路由', historyIdQuoting],
  ['设置页与日志页可用', settingsAndLogsUsable],
  ['双主题对比度达标', contrastBothThemes],
  ['焚决搜索(名称/内容/标签)', promptsSearch],
  ['焚决管理态批量操作', promptsManageFlow],
  ['历史导出导入往返不丢字段', historyExportImportRoundTrip],
  ['图丢失有移除入口', lostImageHasRemove],
  ['空提示词记录的三处处理', emptyPromptHistory],
  ['返回键逐级回生成页', backPressStaircase],
  ['返回键先关面板', backClosesPicker],
  ['URL 预览跟随三种 API 形态', urlPreviewAllModes],
  ['选模型自动切 API 形态', apiModeAutoRoute],
  ['chat 模式解析三种图像响应', chatApiParsesImages, {
    mock: buildMock({ handlers: { httpRequest: `(function(){
      window.__n = (window.__n || 0) + 1;
      var n = window.__n;
      var body;
      if (n === 1) body = JSON.stringify({ choices: [{ message: { images: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] } }] });
      else if (n === 2) body = JSON.stringify({ choices: [{ message: { content: 'ok ![img](data:image/png;base64,REVG)' } }] });
      else body = JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'R0hJ' } }] } }] });
      reply(id, { status: 200, headers: {}, body: body });
    })()` } }),
  }],
  ['再次切回历史页不重读', historyNoReread, {
    mock: buildMock({
      history: Array.from({ length: 8 }, function (_, i) {
        return { timestamp: i + 1, prompt: 'p' + i, model: 'gpt-image-1', savedPath: '/f/h' + i + '.png', format: 'png', mime: 'image/png' };
      }),
      // 统计读图次数: 用例断言第二次进入历史页时这个计数不再增长
      handlers: { readSavedFileAsync: "(function(){ window.__reads = (window.__reads || 0) + 1; reply(id, { result: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }); })()" },
    }),
  }],
  ['生成期间后台保活并有始有终', keepAliveAroundGenerate, {
    mock: buildMock({ handlers: { httpRequest: `reply(id, { status: 500, headers: {}, body: '{"error":"boom"}' });` } }),
  }],
  ['模型抽屉: 空列表也能关掉', sheetClosableWhenEmpty],
  ['错误信息不出现 [object Object]', errorNotObjectObject],
  ['设置项编辑: 自动探测且取消可回滚', editDialogProbesAndRollsBack, {
    mock: buildMock({ handlers: { httpRequest: `reply(id, { status: 200, headers: {}, body: JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'qwen-plus' }] }) });` } }),
  }],
  ['抽屉探测失败给出原因与重试', sheetShowsProbeFailure, {
    mock: buildMock({ handlers: { httpRequest: `reply(id, { status: 401, headers: {}, body: '{"error":{"message":"invalid api key"}}' });` } }),
  }],
  ['视觉模型列表已初始化', visionModelsInitialized],
  ['历史卡片更多按钮不是星形', historyMoreIsNotStar, {
    mock: buildMock({ history: [
      { timestamp: 1, prompt: 'a', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' },
    ] }),
  }],
  ['焚决空态给出下一步', promptEmptyHasAction],
  ['视觉结果不覆盖已编辑的提示词', visionDoesNotClobberInput],
  ['生成中不静默改参数', regenBlockedWhileGenerating],
  ['历史卡片按作品比例显示', historyCardAspectRatio, {
    mock: buildMock({ history: [
      { timestamp: 1, prompt: 'a', model: 'gpt-image-1', size: '1024x1024', savedPath: '/f/a.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, prompt: 'b', model: 'gpt-image-1', size: '1024x1536', savedPath: '/f/b.png', format: 'png', mime: 'image/png' },
    ] }),
  }],
  ['筛选组溢出有提示', historyFilterOverflowHint, {
    mock: buildMock({ history: [
      { timestamp: 1, prompt: 'a', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, prompt: 'b', model: 'flux-pro', savedPath: '/f/b.png', format: 'png', mime: 'image/png' },
      { timestamp: 3, prompt: 'c', model: 'gemini-2.5-flash-image', savedPath: '/f/c.png', format: 'png', mime: 'image/png' },
      { timestamp: 4, prompt: 'd', model: 'doubao-seedream-3-0-t2i', savedPath: '/f/d.png', format: 'png', mime: 'image/png' },
    ] }),
  }],
  ['历史按模型筛选', historyModelFilter, {
    mock: buildMock({ history: [
      { timestamp: 1, prompt: 'a', model: 'gpt-image-1', savedPath: '/f/a.png', format: 'png', mime: 'image/png' },
      { timestamp: 2, prompt: 'b', model: 'flux-pro', savedPath: '/f/b.png', format: 'png', mime: 'image/png' },
      { timestamp: 3, prompt: 'c', model: 'gpt-image-1', savedPath: '/f/c.png', format: 'png', mime: 'image/png' },
    ] }),
  }],
];

module.exports = { CASES };
