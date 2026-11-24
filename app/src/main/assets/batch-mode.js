/* ==========================================================================
   GPTImage Studio — 图生图批处理模块
   独立模块，暴露 window.BatchMode = { init, isActive, getFiles, processNext, getResult, run }
   在"参考图"区域下方注入"批处理模式"开关与多图选择 UI。
   生成时逐张调用 app.js 的 generateImageEdit(prompt)，显示进度 1/N，
   每张原图旁展示生成结果，可逐个保存 / 全部保存。
   复用 app.css CSS 变量，纯 vanilla JS，触摸友好。
   ========================================================================== */
(function () {
  'use strict';

  // ===== 内部状态 =====
  const BM = {
    active: false,
    files: [],          // [{id,name,b64,thumb}]
    results: {},        // id -> [images]（app.js 返回的数组）
    running: false,
    index: 0,           // processNext 游标
    input: null,        // 隐藏的多选 file input
    _uid: 0,
  };

  let built = false;

  // ===== 工具 =====
  function $id(id) { return document.getElementById(id); }

  function fileToB64(file, cb) {
    const reader = new FileReader();
    reader.onload = ev => cb(ev.target.result);
    reader.readAsDataURL(file);
  }

  // 批量上限: 每张图完整 base64 常驻内存(3MB 图 ≈ 4MB 字符串), 无上限一直加会 OOM
  const BM_MAX_FILES = 20;
  const BM_MAX_ONE_BYTES = 10 * 1024 * 1024;

  function addFiles(fileList) {
    const arr = Array.prototype.slice.call(fileList);
    let rejected = 0, tooBig = 0, overflow = 0, pending = 0;
    // 提示必须等所有 FileReader 回调结束: fileToB64 是异步的, 同步阶段 BM.files
    // 还是空的, 一次选 25 张时全部通过同步检查, 真正的上限判断只能落在回调里。
    const flush = () => {
      if (pending > 0) return;
      if (rejected) showToast('跳过 ' + rejected + ' 个非图片文件', 'warn');
      if (tooBig) showToast('跳过 ' + tooBig + ' 张超过 10MB 的图片', 'warn');
      if (overflow) showToast('最多 ' + BM_MAX_FILES + ' 张，超出 ' + overflow + ' 张已跳过', 'warn');
    };
    arr.forEach(f => {
      if (!f.type || !f.type.startsWith('image/')) { rejected++; return; }
      if (f.size > BM_MAX_ONE_BYTES) { tooBig++; return; }
      pending++;
      fileToB64(f, dataUrl => {
        if (BM.files.length >= BM_MAX_FILES) overflow++;   // 异步回调期间可能已被别的文件占满
        else {
          // 不存完整 dataUrl 作 thumb: b64 已经存了一份, thumb 再存一份等于双倍内存
          // (20 张 3MB 图 = 120MB), 缩略图在首次渲染时按需生成并缓存到 _thumb
          BM.files.push({ id: 'bm_' + (++BM._uid), name: f.name, b64: dataUrl.split(',')[1], mime: f.type || 'image/png' });
          renderGrid();
        }
        pending--;
        flush();
      });
    });
    flush();   // 全部被同步拒绝时(没有 pending)立即提示
  }

  function removeFile(id) {
    BM.files = BM.files.filter(f => f.id !== id);
    delete BM.results[id];
    renderGrid();
    renderFooter();
    vibrate();
  }

  // ===== 注入 UI =====
  const BM_CSS = [
'.bm-sec{display:flex;flex-direction:column;gap:10px;}',
'.bm-head{display:flex;align-items:center;justify-content:space-between;gap:10px;}',
'.bm-head .label{margin:0;}',
'.bm-switch{position:relative;width:46px;height:26px;flex:0 0 auto;}',
'.bm-switch input{opacity:0;width:0;height:0;}',
'.bm-switch .track{position:absolute;inset:0;border-radius:var(--radius-pill);background:var(--bg-input);',
'  border:1px solid var(--border);transition:background var(--dur) var(--ease),border-color var(--dur) var(--ease);}',
'.bm-switch .track::after{content:"";position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:50%;',
'  background:var(--fg-dim);transition:transform var(--dur) var(--ease),background var(--dur) var(--ease);}',
'.bm-switch input:checked + .track{background:var(--accent);border-color:var(--accent);}',
'.bm-switch input:checked + .track::after{transform:translateX(20px);background:#fff;}',
'.bm-body{display:flex;flex-direction:column;gap:10px;}',
'.bm-upload{border:2px dashed var(--border-light);border-radius:var(--radius);padding:18px;',
'  display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--fg-dim);font-size:var(--fs-sm);',
'  transition:border-color var(--dur) var(--ease),color var(--dur) var(--ease);}',
'.bm-upload:active{border-color:var(--accent);color:var(--accent);}',
'.bm-upload svg{width:28px;height:28px;opacity:.6;}',
'.bm-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;}',
'.bm-cell{position:relative;border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--bg-card);}',
'.bm-cell .bm-orig{position:relative;}',
'.bm-cell .bm-orig img{width:100%;height:96px;object-fit:cover;display:block;background:var(--bg-input);}',
'.bm-cell .bm-del{position:absolute;top:4px;right:4px;width:24px;height:24px;border-radius:50%;background:rgba(0,0,0,.55);',
'  color:#fff;font-size:13px;line-height:24px;text-align:center;z-index:2;}',
'.bm-cell .bm-name{font-size:var(--fs-xs);color:var(--fg-dim);padding:4px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
'.bm-cell .bm-result{margin-top:0;border-top:1px solid var(--border);}',
'.bm-cell .bm-result img{width:100%;height:96px;object-fit:cover;display:block;background:var(--bg-input);}',
'.bm-cell .bm-empty{height:96px;display:flex;align-items:center;justify-content:center;color:var(--fg-muted);',
'  font-size:var(--fs-xs);border-top:1px solid var(--border);}',
'.bm-cell .bm-res-actions{display:flex;gap:6px;padding:6px;}',
'.bm-cell .bm-save1{flex:1;padding:6px 0;border-radius:var(--radius-sm);font-size:var(--fs-xs);font-weight:600;',
'  background:var(--accent-soft);color:var(--accent);}',
'.bm-cell .bm-copy{flex:1;padding:6px 0;border-radius:var(--radius-sm);font-size:var(--fs-xs);font-weight:600;',
'  color:var(--fg-dim);background:var(--bg-hover);}',
'.bm-progress{display:flex;flex-direction:column;gap:6px;}',
'.bm-progress-bar{height:6px;border-radius:var(--radius-pill);background:var(--bg-input);overflow:hidden;}',
'.bm-progress-bar > i{display:block;height:100%;width:0;background:var(--accent);transition:width var(--dur) var(--ease);}',
'.bm-progress-txt{font-size:var(--fs-xs);color:var(--fg-dim);text-align:center;}',
'.bm-footer{display:flex;align-items:center;gap:10px;margin-top:2px;}',
'.bm-footer .bm-info{flex:1;font-size:var(--fs-xs);color:var(--fg-dim);}',
'.bm-saveall{padding:8px 16px;border-radius:var(--radius);font-size:var(--fs-sm);font-weight:600;color:#fff;',
'  background:var(--accent);transition:background var(--dur) var(--ease);}',
'.bm-saveall:disabled{opacity:.4;}',
'.bm-empty-hint{font-size:var(--fs-xs);color:var(--fg-muted);text-align:center;padding:6px 0;}',
''
  ].join('\n');

  function injectStyle() {
    const st = document.createElement('style');
    st.textContent = BM_CSS;
    document.head.appendChild(st);
  }

  function buildUI() {
    if (built) return;
    built = true;
    injectStyle();

    const refArea = $id('refImageArea');
    if (!refArea) return;
    const refSection = refArea.closest('.section');
    if (!refSection) return;

    const sec = document.createElement('div');
    sec.className = 'section bm-sec';
    sec.id = 'batchModeSection';
    sec.innerHTML = [
'      <div class="bm-head">',
'        <label class="label" style="margin:0">批处理模式</label>',
'        <label class="bm-switch">',
'          <input type="checkbox" id="bmToggle">',
'          <span class="track"></span>',
'        </label>',
'      </div>',
'      <div class="bm-body hidden" id="bmBody">',
'        <div class="bm-upload" id="bmUpload">',
'          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
'          <span>点击添加图片（可多选）</span>',
'        </div>',
'        <div class="bm-grid" id="bmGrid"></div>',
'        <div class="bm-progress hidden" id="bmProgress">',
'          <div class="bm-progress-bar"><i id="bmProgressBar"></i></div>',
'          <div class="bm-progress-txt" id="bmProgressTxt"></div>',
'        </div>',
'        <div class="bm-footer hidden" id="bmFooter">',
'          <span class="bm-info" id="bmInfo"></span>',
'          <button class="bm-saveall" id="bmSaveAll" disabled>全部保存</button>',
'        </div>',
'      </div>'
    ].join('');

    refSection.parentNode.insertBefore(sec, refSection.nextSibling);

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.style.display = 'none';
    document.body.appendChild(input);
    BM.input = input;

    $id('bmToggle').addEventListener('change', onToggle);
    $id('bmUpload').addEventListener('click', () => BM.input.click());
    input.addEventListener('change', e => { addFiles(e.target.files); input.value = ''; });
    $id('bmSaveAll').addEventListener('click', saveAll);
  }

  // ===== 开关 =====
  function onToggle() {
    BM.active = $id('bmToggle').checked;
    const refArea = $id('refImageArea');
    const refSection = refArea ? refArea.closest('.section') : null;
    if (refSection) refSection.style.display = BM.active ? 'none' : '';
    $id('bmBody').classList.toggle('hidden', !BM.active);
    if (!BM.active) {
      // 关闭批处理时若正在生成: 必须真正中断, 否则 run() 的循环仍在等 generateImageEdit,
      // 且 state.generating 保持 true → 主流程的生成按钮永久锁死
      if (BM.running) {
        if (typeof state !== 'undefined') state.generating = false;
        if (typeof cancelAllRequests === 'function') cancelAllRequests('批处理已关闭');
        showToast('批处理已停止');
      }
      BM.files = [];
      BM.results = {};
      BM.running = false;
      BM.index = 0;
      renderGrid();
      renderFooter();
    }
    vibrate();
  }

  // ===== 渲染 =====
  function renderGrid() {
    const grid = $id('bmGrid');
    if (!grid) return;
    grid.innerHTML = '';
    if (!BM.files.length) {
      grid.innerHTML = '<div class="bm-empty-hint">尚未添加图片</div>';
      return;
    }
    BM.files.forEach(f => {
      const res = BM.results[f.id];
      const cell = document.createElement('div');
      cell.className = 'bm-cell';
      cell.dataset.id = f.id;
      let resultHtml;
      if (res && res.length) {
        // 优先用结果图自己的 mime: 用"当前设置"(resultMime) 会在用户改格式后拼出坏图
        const _m = res[0].mime || resultMime();
        const src = res[0].b64 ? ('data:' + _m + ';base64,' + res[0].b64) : (res[0].url || '');
        const srcAttr = escapeHtml(src);   // url 里的 " 会闭合属性注入 onerror
        resultHtml = [
'          <div class="bm-result">',
'            <img src="' + srcAttr + '" alt="结果">',
'            <div class="bm-res-actions">',
'              <button class="bm-save1" data-id="' + f.id + '">保存</button>',
'              <button class="bm-copy" data-id="' + f.id + '">复制</button>',
'            </div>',
'          </div>'
        ].join('');
      } else {
        resultHtml = '<div class="bm-empty">等待生成</div>';
      }
      cell.innerHTML = [
'        <div class="bm-orig">',
'          <img' + (f._thumb ? ' src="' + escapeHtml(f._thumb) + '"' : '') + ' alt="' + escapeHtml(f.name) + '">',
'          <button class="bm-del" data-id="' + f.id + '" title="删除">✕</button>',
'        </div>',
'        <div class="bm-name">' + escapeHtml(f.name) + '</div>',
        resultHtml
      ].join('');
      grid.appendChild(cell);
      // 惰性缩略图: 首次渲染时生成(<=200px), 之后命中 f._thumb 不再重算
      if (!f._thumb) {
        const im = cell.querySelector('.bm-orig img');
        if (typeof makeRefThumb === 'function' && im) {
          makeRefThumb(f.b64, f.mime, function (u) { f._thumb = u; if (im.isConnected) im.src = u; });
        }
      }
    });

    grid.querySelectorAll('.bm-del').forEach(b => b.addEventListener('click', () => removeFile(b.dataset.id)));
    // 按 data-id 从 BM.results 取图: 不再把整段 base64 复制进每个按钮的 data-src
    const srcOf = (id) => {
      const r = BM.results[id];
      if (!r || !r.length) return '';
      const it = r[0];
      return it.b64 ? ('data:' + (it.mime || resultMime()) + ';base64,' + it.b64) : (it.url || '');
    };
    grid.querySelectorAll('.bm-save1').forEach(b => b.addEventListener('click', () => { const s2 = srcOf(b.dataset.id); if (s2) saveOne(s2); }));
    grid.querySelectorAll('.bm-copy').forEach(b => b.addEventListener('click', () => { const s2 = srcOf(b.dataset.id); if (s2) copyResult(s2); }));
  }

  function renderFooter() {
    const footer = $id('bmFooter');
    if (!footer) return;
    const done = BM.files.filter(f => BM.results[f.id] && BM.results[f.id].length).length;
    const has = done > 0;
    footer.classList.toggle('hidden', !has);
    $id('bmInfo').textContent = '已生成 ' + done + ' / ' + BM.files.length + ' 张';
    $id('bmSaveAll').disabled = !has;
  }

  function renderProgress(done, total) {
    const wrap = $id('bmProgress');
    if (wrap) {
      wrap.classList.remove('hidden');
      $id('bmProgressBar').style.width = (total ? (done / total) * 100 : 0) + '%';
      $id('bmProgressTxt').textContent = '处理中 ' + done + ' / ' + total;
    }
  }

  function hideProgress() {
    const wrap = $id('bmProgress');
    if (wrap) wrap.classList.add('hidden');
  }

  // ===== 保存 =====
  function saveOne(src) {
    if (typeof saveResultImage === 'function') {
      saveResultImage(src, 'batch_' + Date.now());
    } else if (typeof showToast === 'function') {
      showToast('保存失败：saveResultImage 未定义', 'error');
    }
  }

  function saveAll() {
    let n = 0;
    BM.files.forEach(f => {
      const res = BM.results[f.id];
      if (!res || !res.length) return;
      // n>1 时一张原图会出多张结果, 全部保存, 否则只存第一张
      res.forEach(function (r) {
        const src = r.b64 ? ('data:' + (r.mime || resultMime()) + ';base64,' + r.b64) : (r.url || '');
        if (src) { saveOne(src); n++; }
      });
    });
    if (n) showToast('正在保存 ' + n + ' 张');
  }

  function copyResult(src) {
    // 复用主 app 的统一实现(原生优先, file:// 下 navigator.clipboard.write 图片必然失败)
    if (typeof copyImageSrc === 'function') { copyImageSrc(src); return; }
    fetch(src).then(r => r.blob())
      .then(blob => navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]))
      .then(() => showToast('已复制到剪贴板'))
      .catch(() => showToast('复制失败', 'error'));
  }

  // 设置/恢复当前参考图。generateImageEdit 读的是 state.references（不是 refImageB64），
  // 且 state 是 app.js 的 const，不挂 window —— 旧的 `window.state ? ...` 判定恒假，导致每张都用同一张图。
  function applyRefImage(f) {
    if (typeof state === 'undefined') return null;
    // 三个字段一起快照: 只还原 references 而把 refImageB64 置 null, 会让批处理前用户已选的
    // 参考图"消失"(下次点生成报「请先选择参考图」), 这是真实踩到过的问题
    const snapshot = { refs: state.references, b64: state.refImageB64, name: state.refImageName };
    state.references = [{ b64: f.b64, name: f.name, mime: f.mime || 'image/png' }];
    state.refImageB64 = f.b64;
    state.refImageName = f.name;
    return snapshot;
  }
  function restoreRefImage(snapshot) {
    if (typeof state === 'undefined') return;
    if (!snapshot) return;
    state.references = snapshot.refs;
    state.refImageB64 = snapshot.b64;
    state.refImageName = snapshot.name;
  }

  // ===== 生成 =====
  // 逐张处理（供主 app 驱动）
  async function processNext(prompt) {
    if (BM.running || BM.index >= BM.files.length) return null;
    const f = BM.files[BM.index];
    BM.running = true;
    try {
      const prevRefs = applyRefImage(f);
      let imgs;
      try {
        imgs = await generateImageEdit(prompt);
      } finally {
        restoreRefImage(prevRefs);
      }
      BM.results[f.id] = imgs;
      renderGrid();
      renderFooter();
      return imgs;
    } finally {
      BM.running = false;
      BM.index++;
      renderProgress(Math.min(BM.index, BM.files.length), BM.files.length);
      if (BM.index >= BM.files.length) hideProgress();
    }
  }

  // 一键跑完全部（主 app 在 isActive() 时可调用）
  /** 执行整批。返回 {total, ok, failed, cancelled}。
   *  取消方式: 主 app 的取消按钮把 state.generating 置 false, 本循环每轮检查后停止。 */
  async function run(prompt) {
    if (!BM.files.length) { showToast('请先添加图片', 'error'); return { total: 0, ok: 0, failed: 0, cancelled: false }; }
    if (BM.running) return { total: BM.files.length, ok: 0, failed: 0, cancelled: true };
    BM.index = 0;
    BM.results = {};
    BM.running = true; // 供 onToggle 判断"是否正在跑", 关闭时要真中断
    renderGrid();
    renderProgress(0, BM.files.length);
    const total = BM.files.length;
    let failed = 0;
    let succeeded = 0;   // 直接计数, 不用 index - failed 推算(cancel 时 index 会被跳过导致算错)
    let cancelled = false;
    try {
      while (BM.index < total) {
        // 主 app 取消(或页面切走)时停止: generateImageEdit 已被 cancelAllRequests reject
        if (typeof state !== 'undefined' && !state.generating) { cancelled = true; break; }
        const f = BM.files[BM.index];
        try {
          const prevRefs = applyRefImage(f);
          let imgs;
          try {
            imgs = await generateImageEdit(prompt);
          } finally {
            restoreRefImage(prevRefs);
          }
          BM.results[f.id] = imgs;
          succeeded++;
          renderGrid();
          renderFooter();
        } catch (e) {
          if (typeof state !== 'undefined' && !state.generating) { cancelled = true; break; }
          failed++;
          showToast(f.name + ' 失败: ' + e.message, 'error');
        }
        BM.index++;
        renderProgress(Math.min(BM.index, total), total);
      }
    } finally {
      BM.running = false;
      hideProgress();
    }
    const ok = succeeded;
    if (!cancelled) showToast('批处理完成 · ' + ok + '/' + total + ' 成功');
    else showToast('批处理已中断 · 已完成 ' + ok + '/' + total, 'warn');
    return { total: total, ok: ok, failed: failed, cancelled: cancelled };
  }

  // ===== 工具 =====
  /** 结果图 mime: 跟随用户选择的输出格式(JPEG/WebP 时硬编码 png 会显示裂图) */
  function resultMime() {
    if (typeof state === 'undefined' || !state.format) return 'image/png';
    if (state.format === 'jpeg') return 'image/jpeg';
    if (state.format === 'webp') return 'image/webp';
    return 'image/png';
  }

  function vibrate() {
    if (navigator.vibrate) navigator.vibrate(30);
  }

  // 不能用 textContent→innerHTML 的手段: 浏览器 innerHTML 只转义 & < >, 不转义引号,
  // 而这里的值全是拼进属性(alt="..." / src="...")的, 不转义 " 就能闭合属性注入 onerror=
  const _ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, function (c) { return _ESC[c]; });
  }

  function showToast(msg, type) {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
    else console.log('[BatchMode]', msg);
  }

  // ===== 导出接口 =====
  window.BatchMode = {
    init() {
      buildUI();
    },
    isActive() {
      return BM.active;
    },
    /** 程序化开关(切到视频模式时需强制退出批处理) */
    setEnabled(on) {
      const tog = document.getElementById('bmToggle');
      if (!tog) return;
      if (tog.checked === !!on) return;
      tog.checked = !!on;
      tog.dispatchEvent(new Event('change'));
    },
    getFiles() {
      return BM.files.slice();
    },
    processNext: processNext,
    getResult(id) {
      return BM.results[id] || null;
    },
    run: run,
  };
})();
