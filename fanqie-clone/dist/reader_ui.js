// 阅读器扩展的界面接线：设置面板、九宫格点击、翻页动效、底部信息栏、排版和显示模式。
// 偏好的规则都在 reader_prefs.js 里（纯函数），这里只管 DOM。app.js 只在几处调用
// window.ReaderExtras 的钩子：点击、翻页、行盒缓存键。参考 fqapp。
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const model = window.ReaderPrefs;
  if (!model) return;
  const storage = (() => { try { return window.localStorage; } catch (_) { return null; } })();
  let prefs = model.load(storage);
  let layoutRevision = 0;
  let lastLayoutKey = model.layoutKey(prefs);
  const listeners = new Set();

  const t = (text) => window.FanqieI18n?.t?.(text) ?? text;
  const appState = () => { try { return typeof state !== 'undefined' ? state : null; } catch (_) { return null; } };
  const call = (name, ...args) => (typeof window[name] === 'function' ? window[name](...args) : undefined);
  const overlay = () => document.getElementById('readerOverlay');
  const content = () => document.getElementById('readerContent');
  const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  function update(patch) {
    prefs = model.save(storage, { ...prefs, ...patch });
    apply();
    renderPanel();
    listeners.forEach((listener) => { try { listener(prefs); } catch (_) {} });
    return prefs;
  }

  // 设置互斥（规则在 view_model.js）：墨水屏不播放翻页动画，二者同时只留一个；
  // 切到墨水屏时关掉翻页动效，选了平移/淡入时退出墨水屏，并给出统一提示。
  function updateWithConflicts(patch) {
    const vm = window.LocalBackendViewModel;
    const next = { ...patch };
    let hit = null;
    if (vm?.resolveSettingsConflictOnEnable) {
      const values = {
        display_mode_eink: prefs.display_mode === 'eink',
        page_turn_animated: Boolean(prefs.page_turn) && prefs.page_turn !== 'none',
      };
      if (patch.display_mode === 'eink' && prefs.display_mode !== 'eink') {
        hit = vm.resolveSettingsConflictOnEnable('display_mode_eink', values);
        if (hit) next.page_turn = 'none';
      } else if (patch.page_turn && patch.page_turn !== 'none' && prefs.display_mode === 'eink') {
        hit = vm.resolveSettingsConflictOnEnable('page_turn_animated', values);
        if (hit) next.display_mode = 'normal';
      }
    }
    const result = update(next);
    if (hit) call('showSettingsConflictNotice', hit.message);
    return result;
  }

  // ---- 排版与显示模式 -------------------------------------------------------
  function applyToolbarVisibility(root = overlay()) {
    root?.querySelectorAll?.('.reader-controls [id]').forEach((button) => {
      const option = prefs.toolbar_buttons[button.id];
      if (option === undefined) return;
      button.hidden = button.id === 'readerExtrasButton' ? false : !option;
    });
  }

  function apply() {
    const root = overlay();
    if (!root) return;
    const vars = model.typographyVars(prefs);
    for (const [key, value] of Object.entries(vars)) {
      if (value) root.style.setProperty(key, value);
      else root.style.removeProperty(key);
    }
    // Issue #460：正文、页眉、页脚的左右边距各自开关；没设（0）时沿用原来的规则。
    for (const name of ['pad-left', 'pad-right', 'header-pad-left', 'header-pad-right', 'info-pad-left', 'info-pad-right']) {
      root.toggleAttribute(`data-rx-${name}`, Boolean(vars[`--rx-${name}`]));
    }
    root.toggleAttribute('data-rx-pad-top', prefs.pad_top_customized);
    root.toggleAttribute('data-rx-pad-bottom', prefs.pad_bottom_customized);
    // 正文是否避开 Android 应用内状态条，CSS 按这个属性算翻页上边距（reader-extras.css）。
    root.setAttribute('data-rx-status-strip', prefs.status_strip);
    applyToolbarVisibility(root);
    root.setAttribute('data-rx-display', prefs.display_mode);
    const shell = root.querySelector('.reader-shell');
    const themes = window.ReaderThemes;
    if (shell && themes) themes.applyTo(shell, model.displayPalette(prefs.display_mode) || { reader_theme: 'default' });
    const key = model.layoutKey(prefs);
    if (key !== lastLayoutKey) {
      lastLayoutKey = key;
      layoutRevision += 1;
      call('fitAllReaderInlineImages');
      if (appState()?.reader?.pageMode === 'paged') call('scheduleReaderPagedSnap');
      call('scheduleReaderGuardSync');
    }
    syncStatusLine();
  }

  // ---- 九宫格点击 -----------------------------------------------------------
  function runTapAction(action) {
    const reader = appState()?.reader;
    if (!reader?.open || action === 'none') return;
    if (action === 'menu') { call('toggleReaderImmersive'); return; }
    if (action === 'toc') { call('setReaderTocOpen', true); return; }
    if (reader.loading) return;
    if (action === 'next-page') call('turnReaderPage', 1);
    else if (action === 'prev-page') call('turnReaderPage', -1);
    // 跳章也告诉听书，开着「自动跟随翻页」时从新的一章接着读（#467）。
    else if (action === 'next-chapter') call('noteReaderNavigation', call('readNextReaderChapter'));
    else if (action === 'prev-chapter' && reader.currentIndex > 0) call('noteReaderNavigation', call('loadReaderChapter', reader.currentIndex - 1));
  }

  // app.js 的 endReaderGesture 先问这里：是点击就按格子执行并返回 true，滑动返回 false。
  // 刚弹出长按菜单时，松手的这一下不算点击。
  function handleTap(start, end, rect) {
    if (Date.now() - paraMenuOpenedAt < 800) return true;
    // 九宫格没打开时不接管，交回 app.js 原来的点击判定。
    if (!prefs.tap_zones_enabled) return false;
    const action = model.tapActionFor(start, end, rect, prefs.tap_zones);
    if (!action) return false;
    runTapAction(action);
    return true;
  }

  // ---- 翻页动效 -------------------------------------------------------------
  let turnTimer = 0;
  function animatePageTurn(direction) {
    const style = model.resolvePageTurn(prefs, { reducedMotion: reducedMotion() });
    const inner = document.getElementById('readerContentInner');
    if (!inner || style === 'none') return '';
    const name = style === 'fade' ? 'rx-turn-fade' : `rx-turn-slide-${direction < 0 ? 'prev' : 'next'}`;
    inner.classList.remove('rx-turn-fade', 'rx-turn-slide-next', 'rx-turn-slide-prev');
    void inner.offsetWidth;
    inner.classList.add(name);
    clearTimeout(turnTimer);
    turnTimer = setTimeout(() => inner.classList.remove(name), 320);
    return name;
  }

  // ---- 底部信息栏 -----------------------------------------------------------
  let statusLine = null;
  let headerLine = null;
  let statusFrame = 0;
  let statusTimer = 0;
  let desktopBattery = null;
  if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
    navigator.getBattery().then((battery) => {
      const read = () => {
        // 台式机没有电池时会报“满电在充”，这种情况不显示电量。
        desktopBattery = battery.charging && battery.level >= 1 ? null : Math.round(battery.level * 100);
        scheduleStatusLine();
      };
      read();
      battery.addEventListener?.('levelchange', read);
      battery.addEventListener?.('chargingchange', read);
    }).catch(() => {});
  }

  function batteryPercent() {
    const raw = appState()?.mobileStatus?.battery_percent;
    const mobile = raw == null ? NaN : Number(raw);
    if (Number.isFinite(mobile) && mobile >= 0) return mobile;
    return desktopBattery;
  }

  function ensureStatusLine() {
    const main = content();
    if (!main?.parentElement) return null;
    if (!statusLine) {
      statusLine = document.createElement('div');
      statusLine.className = 'rx-status-line';
      statusLine.setAttribute('aria-hidden', 'true');
      statusLine.innerHTML = '<span class="rx-status-left"></span><span class="rx-status-right"></span>';
    }
    if (statusLine.parentElement !== main.parentElement) main.parentElement.appendChild(statusLine);
    return statusLine;
  }

  // Issue #460：页眉，压在正文上边距里，和底部信息栏对称。
  function ensureHeaderLine() {
    const main = content();
    if (!main?.parentElement) return null;
    if (!headerLine) {
      headerLine = document.createElement('div');
      headerLine.className = 'rx-header-line';
      headerLine.setAttribute('aria-hidden', 'true');
      headerLine.innerHTML = '<span class="rx-status-left"></span><span class="rx-status-right"></span>';
    }
    if (headerLine.parentElement !== main.parentElement) main.parentElement.appendChild(headerLine);
    return headerLine;
  }

  function syncHeaderLine(reader, main) {
    const line = ensureHeaderLine();
    if (!line) return;
    const header = reader?.open ? model.formatHeader({
      mode: prefs.header_mode,
      bookTitle: reader.bookName,
      chapterTitle: reader.chapters?.[reader.currentIndex]?.title || reader.contentTitle || '',
    }) : null;
    line.hidden = !header;
    syncHeaderReserve(Boolean(header));
    if (!header || !main) return;
    const hostRect = main.parentElement.getBoundingClientRect();
    const rect = main.getBoundingClientRect();
    line.style.setProperty('--rx-status-left', `${Math.round(rect.left - hostRect.left)}px`);
    line.style.setProperty('--rx-status-width', `${Math.round(rect.width)}px`);
    // 页眉贴在正文第一行上方：正文上内边距里扣掉页眉占的高度（剩下的是安全区和多出来的边距），
    // 再加页眉上边距。
    const padTop = parseFloat(getComputedStyle(main).paddingTop) || 0;
    const top = rect.top - hostRect.top + Math.max(0, padTop - model.headerReserve(prefs)) + prefs.header_pad_top;
    line.style.setProperty('--rx-header-top', `${Math.round(top)}px`);
    const [left, right] = line.children;
    if (left.textContent !== header.left) left.textContent = header.left;
    if (right.textContent !== header.right) right.textContent = header.right;
  }

  let headerReserve = null;
  function syncHeaderReserve(visible) {
    const value = visible ? `${model.headerReserve(prefs)}px` : '0px';
    if (value === headerReserve) return;
    headerReserve = value;
    const root = overlay();
    if (!root) return;
    root.style.setProperty('--reader-header-reserve', value);
    if (typeof window.scheduleReaderPagedSnap === 'function') window.scheduleReaderPagedSnap();
  }

  function syncStatusLine() {
    statusFrame = 0;
    const reader = appState()?.reader;
    syncHeaderLine(reader, content());
    const line = ensureStatusLine();
    if (!line) return;
    const ratio = typeof window.readerProgressRatio === 'function' ? window.readerProgressRatio() : 0;
    const info = reader?.open ? model.formatInfoBar({
      mode: prefs.info_mode,
      now: Date.now(),
      battery: batteryPercent(),
      chapterRatio: ratio,
      chapterIndex: reader.currentIndex,
      chapterCount: reader.chapters?.length || 0,
    }, t) : null;
    line.hidden = !info;
    syncInfoReserve(Boolean(info));
    if (!info) return;
    const main = content();
    const hostRect = main.parentElement.getBoundingClientRect();
    const rect = main.getBoundingClientRect();
    line.style.setProperty('--rx-status-left', `${Math.round(rect.left - hostRect.left)}px`);
    line.style.setProperty('--rx-status-width', `${Math.round(rect.width)}px`);
    const [left, right] = line.children;
    if (left.textContent !== info.left) left.textContent = info.left;
    if (right.textContent !== info.right) right.textContent = info.right;
  }

  // Issue #409：信息栏压在正文下边距里（离底 4px、高 16px）。翻页上下边距可以调到 16px，
  // 比信息栏还矮，最后一行就会被信息栏盖住。信息栏显示时把下边距至少撑到 24px，
  // 再让分页按新的可读高度重新对齐。#460 起按页脚上下边距算：上边距 + 16px + 下边距。
  let infoReserve = null;
  function syncInfoReserve(visible) {
    const value = visible ? `${model.infoReserve(prefs)}px` : '0px';
    if (value === infoReserve) return;
    infoReserve = value;
    const root = overlay();
    if (!root) return;
    root.style.setProperty('--reader-info-reserve', value);
    if (typeof window.scheduleReaderPagedSnap === 'function') window.scheduleReaderPagedSnap();
  }

  function scheduleStatusLine() {
    if (statusFrame) return;
    statusFrame = (window.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(syncStatusLine);
  }

  function onReaderVisibility() {
    const open = Boolean(appState()?.reader?.open) && !overlay()?.classList.contains('hidden');
    clearInterval(statusTimer);
    statusTimer = 0;
    if (open) statusTimer = setInterval(scheduleStatusLine, 20000);
    scheduleStatusLine();
    listeners.forEach((listener) => { try { listener(prefs, { open }); } catch (_) {} });
  }

  // ---- 长按段落菜单：复制、划线、查看段评（参考 fqapp 的段落菜单） ----------------
  let underlines = model.loadUnderlines(storage);
  let paraMenu = null;
  let paraMenuTarget = null;
  let paraMenuOpenedAt = 0;
  let pressTimer = 0;
  let pressStart = null;

  function chapterItemId(section) {
    const index = Number(section?.dataset?.chapterIndex);
    const chapter = appState()?.reader?.chapters?.[index];
    return chapter?.item_id ? String(chapter.item_id) : '';
  }

  function paragraphKey(paragraph) {
    const section = paragraph?.closest?.('.reader-chapter-section');
    const bookId = String(appState()?.reader?.bookId || '');
    const itemId = chapterItemId(section);
    const paraIndex = Number(paragraph?.dataset?.paraIndex);
    if (!bookId || !itemId || !Number.isInteger(paraIndex)) return null;
    return { bookId, itemId, paraIndex, section };
  }

  function decorateSection(section) {
    const bookId = String(appState()?.reader?.bookId || '');
    const itemId = chapterItemId(section);
    const marked = (bookId && itemId && underlines[bookId]?.[itemId]) || [];
    section.querySelectorAll('.reader-paragraph[data-para-index]').forEach((paragraph) => {
      paragraph.classList.toggle('rx-underlined', marked.includes(Number(paragraph.dataset.paraIndex)));
    });
  }

  function decorateAll() {
    document.querySelectorAll('#readerContentInner .reader-chapter-section').forEach(decorateSection);
  }

  function closeParaMenu() {
    if (!paraMenu || paraMenu.hidden) return;
    paraMenu.hidden = true;
    paraMenuTarget?.classList.remove('rx-para-active');
    paraMenuTarget = null;
  }

  function ensureParaMenu() {
    if (paraMenu) return paraMenu;
    paraMenu = document.createElement('div');
    paraMenu.className = 'rx-para-menu';
    paraMenu.setAttribute('role', 'menu');
    paraMenu.hidden = true;
    paraMenu.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-rx-para]');
      if (!button) return;
      event.stopPropagation();
      void runParaAction(button.dataset.rxPara);
    });
    paraMenu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closeParaMenu(); }
    });
    (overlay() || document.body).appendChild(paraMenu);
    return paraMenu;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) {}
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  async function runParaAction(action) {
    const paragraph = paraMenuTarget;
    closeParaMenu();
    if (!paragraph) return;
    const text = (paragraph.querySelector('.reader-paragraph-text')?.textContent || '').trim();
    if (action === 'copy') {
      const ok = await copyText(text);
      call('showToast', t(ok ? '已复制' : '复制失败'), ok ? 'success' : 'error');
    } else if (action === 'underline') {
      const key = paragraphKey(paragraph);
      if (!key) return;
      const before = model.isUnderlined(underlines, key.bookId, key.itemId, key.paraIndex);
      underlines = model.saveUnderlines(storage, model.toggleUnderline(underlines, key.bookId, key.itemId, key.paraIndex));
      if (!before && !model.isUnderlined(underlines, key.bookId, key.itemId, key.paraIndex)) call('showToast', t('划线已达上限'), 'warning');
      decorateSection(key.section);
    } else if (action === 'comments') {
      const section = paragraph.closest('.reader-chapter-section');
      call('openParaComments', {
        paraIndex: Number(paragraph.dataset.commentParaIndex),
        paraContent: text,
        chapterIndex: Number(section?.dataset?.chapterIndex),
        returnFocus: paragraph,
      });
    }
  }

  function openParaMenu(paragraph, point) {
    const reader = appState()?.reader;
    if (!reader?.open || !paragraph || paragraph.classList.contains('reader-image-paragraph')) return false;
    const menuNode = ensureParaMenu();
    const key = paragraphKey(paragraph);
    const underlined = key ? model.isUnderlined(underlines, key.bookId, key.itemId, key.paraIndex) : false;
    const hasComments = paragraph.dataset.commentParaIndex !== undefined
      && typeof window.openParaComments === 'function'
      && !(typeof window.isLocalBook === 'function' && window.isLocalBook(reader.bookId));
    const items = [['copy', '复制']];
    if (key) items.push(['underline', underlined ? '取消划线' : '划线']);
    if (hasComments) items.push(['comments', '查看段评']);
    menuNode.setAttribute('aria-label', t('段落操作'));
    menuNode.innerHTML = items.map(([id, label]) => `<button type="button" role="menuitem" data-rx-para="${id}">${t(label)}</button>`).join('');
    paraMenuTarget?.classList.remove('rx-para-active');
    paraMenuTarget = paragraph;
    paragraph.classList.add('rx-para-active');
    menuNode.hidden = false;
    const rect = paragraph.getBoundingClientRect();
    const width = menuNode.offsetWidth || 220;
    const height = menuNode.offsetHeight || 44;
    const x = Math.min(window.innerWidth - width - 8, Math.max(8, (point?.x ?? rect.left + rect.width / 2) - width / 2));
    const above = (point?.y ?? rect.top) - height - 12;
    const y = above >= 8 ? above : Math.min(window.innerHeight - height - 8, (point?.y ?? rect.bottom) + 12);
    menuNode.style.left = `${Math.round(x)}px`;
    menuNode.style.top = `${Math.round(y)}px`;
    paraMenuOpenedAt = Date.now();
    menuNode.querySelector('button')?.focus({ preventScroll: true });
    return true;
  }

  function cancelPress() {
    clearTimeout(pressTimer);
    pressTimer = 0;
    pressStart = null;
  }

  function bindParagraphMenu() {
    const main = content();
    if (!main) return;
    main.addEventListener('pointerdown', (event) => {
      if (!prefs.para_menu || event.pointerType === 'mouse' || event.button > 0) return;
      const paragraph = event.target.closest?.('.reader-paragraph[data-para-index]');
      if (!paragraph || event.target.closest?.('button, a')) return;
      cancelPress();
      pressStart = { x: event.clientX, y: event.clientY };
      pressTimer = setTimeout(() => {
        const point = pressStart;
        cancelPress();
        // 系统已经开始选字时让给系统的选择菜单，用户要复制半段时用得上。
        if (window.getSelection?.()?.toString().trim()) return;
        openParaMenu(paragraph, point);
      }, 520);
    }, { passive: true });
    main.addEventListener('pointermove', (event) => {
      if (pressStart && Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 10) cancelPress();
    }, { passive: true });
    ['pointerup', 'pointercancel', 'scroll'].forEach((type) => main.addEventListener(type, cancelPress, { passive: true }));
    main.addEventListener('scroll', closeParaMenu, { passive: true });
    main.addEventListener('contextmenu', (event) => {
      // 关闭时不拦右键，交回浏览器/系统原来的菜单。
      if (!prefs.para_menu) return;
      const paragraph = event.target.closest?.('.reader-paragraph[data-para-index]');
      if (!paragraph || window.getSelection?.()?.toString().trim()) return;
      if (openParaMenu(paragraph, { x: event.clientX, y: event.clientY })) event.preventDefault();
    });
    document.addEventListener('pointerdown', (event) => {
      if (paraMenu && !paraMenu.hidden && !paraMenu.contains(event.target)) closeParaMenu();
    }, true);
    const inner = document.getElementById('readerContentInner');
    if (inner && typeof MutationObserver !== 'undefined') {
      new MutationObserver((records) => {
        for (const record of records) {
          record.addedNodes.forEach((node) => {
            if (node.nodeType === 1 && node.matches?.('.reader-chapter-section')) decorateSection(node);
            else if (node.nodeType === 1) node.querySelectorAll?.('.reader-chapter-section').forEach(decorateSection);
          });
        }
      }).observe(inner, { childList: true, subtree: false });
    }
    decorateAll();
  }

  // ---- 设置面板 -------------------------------------------------------------
  let panel = null;
  // Issue #460：行距滑块，范围和 app.js 的 normalizeReaderLineHeight 一致。
  const LINE_HEIGHT_RANGE = [1.2, 3, 0.05];
  function renderLineHeight() {
    const input = panel?.querySelector('[data-rx-line-height]');
    if (!input) return;
    const value = Number(appState()?.reader?.lineHeight) || 1.9;
    if (document.activeElement !== input) input.value = String(value);
    const output = panel.querySelector('[data-rx-line-height-output]');
    if (output) output.textContent = value.toFixed(2);
  }
  const choiceGroup = (key, label, options, hint) => `
    <span class="field-label">${label}</span>
    <div class="format-toggle" role="group" aria-label="${label}" data-rx-key="${key}">
      ${options.map(([value, text]) => `<button class="format-toggle-button" type="button" data-value="${value}" aria-pressed="false">${text}</button>`).join('')}
    </div>
    ${hint ? `<div class="settings-hint">${hint}</div>` : ''}`;
  const rangeRow = (key, label) => {
    const [min, max, step] = model.RANGES[key];
    return `<label class="rx-range-row"><span>${label}</span><input type="range" data-rx-range="${key}" min="${min}" max="${max}" step="${step}"><output data-rx-output="${key}"></output></label>`;
  };
  const switchRow = (key, label, hint) => `
    <label class="switch-row"><input type="checkbox" data-rx-switch="${key}"><span>${label}</span></label>
    ${hint ? `<div class="settings-hint" data-rx-hint="${key}">${hint}</div>` : ''}`;

  const sections = [];
  // 其它模块（替换规则、阅读统计、原生开关）往面板里追加自己的一段。
  function addSection(section) {
    sections.push(section);
    if (panel) buildPanel();
  }

  // 设置里的“阅读器”分成几个默认收起的分组，和“下载”里的折叠分组一个样子；
  // 设置搜索命中时会自动展开。面板重建（新增分组）时保留已展开的分组。
  const FOLD_CLOSE = '</div></details>';
  const escapeFoldText = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  function foldSummary(title, desc) {
    return `<summary class="settings-fold-summary"><span class="settings-fold-heading"><span class="settings-fold-title">${title}</span>${desc ? `<span class="settings-fold-desc">${desc}</span>` : ''}</span><span class="settings-fold-chevron" aria-hidden="true">⌄</span></summary>`;
  }

  function foldOpen(id, title, desc) {
    return `<details class="settings-fold rx-fold" data-rx-fold="${id}">${foldSummary(escapeFoldText(title), escapeFoldText(desc))}<div class="settings-fold-body">`;
  }

  /** 其它模块加的分组：开头的 field-label 当折叠标题；没有标题的照原样放。 */
  function sectionFold(section) {
    let html = String(section.html() || '');
    let title = '';
    html = html.replace(/^\s*<span class="field-label">([^<]*)<\/span>/, (_, text) => { title = text; return ''; });
    if (!title) return `<div data-rx-section="${section.id}">${html}</div>`;
    return `<details class="settings-fold rx-fold" data-rx-fold="section-${escapeFoldText(section.id)}">${foldSummary(title, '')}<div class="settings-fold-body" data-rx-section="${section.id}">${html}</div></details>`;
  }

  function restoreFolds(openFolds) {
    if (!openFolds?.size) return;
    panel.querySelectorAll('details[data-rx-fold]').forEach((node) => {
      if (openFolds.has(node.dataset.rxFold)) node.open = true;
    });
  }

  function buildPanel() {
    if (!panel) return;
    const openFolds = new Set(Array.from(panel.querySelectorAll('details[data-rx-fold][open]'), (node) => node.dataset.rxFold));
    panel.innerHTML = `
      <span class="field-label settings-card-title">阅读器</span>
      ${foldOpen('tap', '点击与显示', '点击区域、翻页、显示模式')}
      ${choiceGroup('tap_preset', '点击区域', [['classic', '原来的方式'], ['default', '九宫格'], ['one_hand', '单手'], ['custom', '自定义']], '“原来的方式”：点中间切换沉浸与常规阅读，翻页模式下点左右两侧翻页。选其它几项后改按九宫格执行。')}
      <div class="rx-tap-grid" role="group" aria-label="点击区域">
        ${Array.from({ length: 9 }, (_, index) => `<select data-rx-zone="${index}" aria-label="${index + 1}">${model.TAP_ACTIONS.map((action) => `<option value="${action}">${t(model.TAP_ACTION_LABELS[action])}</option>`).join('')}</select>`).join('')}
      </div>
      <div class="settings-hint">把屏幕分成九格，每格可以单独设置点击后的动作。至少要保留一个沉浸切换格。</div>
      ${choiceGroup('page_turn', '翻页动效', [['slide', '平移'], ['fade', '淡入'], ['none', '无']], '系统开启了“减少动态效果”时不播放动画。')}
      ${choiceGroup('display_mode', '显示模式', [['normal', '普通'], ['oled', 'OLED 纯黑'], ['eink', '墨水屏']], '墨水屏模式：黑白高对比，关闭动画和阴影。')}
      ${switchRow('para_menu', '长按段落菜单', '长按一段（桌面右键）弹出复制、划线、查看段评。关闭时长按和右键保持系统原来的行为。')}
      ${FOLD_CLOSE}
      ${foldOpen('layout', '排版', '字体、字重、行距、缩进')}
      ${choiceGroup('font_family', '字体', [['system', '系统默认'], ['serif', '宋体'], ['kai', '楷体'], ['sans', '黑体']])}
      <div class="rx-row"><button type="button" class="ghost-button" data-rx-action="online-font">${t('在线字体…')}${/^online:/.test(prefs.font_family) ? ` · ${t('使用中')}` : ''}</button><button type="button" class="ghost-button" data-rx-action="local-font">${t('本地字体…')}${/^local:/.test(prefs.font_family) ? ` · ${t('使用中')}` : ''}</button></div>
      <div class="rx-row"><button type="button" class="ghost-button" data-rx-action="official-settings-sync">${t('官方阅读设置同步（实验性）…')}</button></div>
      ${rangeRow('font_weight', '字重')}
      ${rangeRow('letter_spacing', '字距')}
      <label class="rx-range-row"><span>行距</span><input type="range" data-rx-line-height min="${LINE_HEIGHT_RANGE[0]}" max="${LINE_HEIGHT_RANGE[1]}" step="${LINE_HEIGHT_RANGE[2]}"><output data-rx-line-height-output></output></label>
      ${rangeRow('para_gap', '段间距')}
      ${rangeRow('title_size', '标题字号')}
      ${switchRow('indent', '首行缩进')}
      ${switchRow('justify', '两端对齐')}
      ${switchRow('title_center', '标题居中')}
      ${FOLD_CLOSE}
      ${foldOpen('margin', '边距与页眉页脚', '正文边距、页眉、页脚')}
      ${rangeRow('pad_top', '上边距（翻页）')}
      ${rangeRow('pad_bottom', '下边距（翻页）')}
      ${rangeRow('pad_left', '左边距')}
      ${rangeRow('pad_right', '右边距')}
      <div class="rx-android-only">${choiceGroup('status_strip', '正文避开状态条', [['auto', '自动'], ['always', '始终避开'], ['never', '不避开']], '只在 Android 沉浸模式下翻页阅读、收起工具栏时起作用。自动：上边距比应用画的状态条矮时才把正文挪到它下面，上边距够大时版面不变；始终避开：上边距从状态条下沿算起；不避开：上边距从屏幕顶端算起，上边距太小时第一行会被状态条挡住。')}</div>
      ${choiceGroup('header_mode', '页眉', [['hidden', '隐藏'], ['chapter', '章节名'], ['book_chapter', '书名和章节名']])}
      ${rangeRow('header_pad_top', '页眉上边距')}
      ${rangeRow('header_pad_bottom', '页眉下边距')}
      ${rangeRow('header_pad_left', '页眉左边距')}
      ${rangeRow('header_pad_right', '页眉右边距')}
      ${choiceGroup('info_mode', '页脚（底部信息栏）', [['hidden', '隐藏'], ['compact', '简洁'], ['detailed', '详细']])}
      ${rangeRow('info_pad_top', '页脚上边距')}
      ${rangeRow('info_pad_bottom', '页脚下边距')}
      ${rangeRow('info_pad_left', '页脚左边距')}
      ${rangeRow('info_pad_right', '页脚右边距')}
      <div class="settings-hint">页眉、页脚的左右边距为 0 时跟随正文；正文左右边距为 0 时按窗口宽度自适应。</div>
      ${FOLD_CLOSE}
      ${foldOpen('toolbar', '底栏选项', '阅读底栏显示哪些按钮')}
      <div class="settings-hint">阅读设置始终保留，便于恢复。</div>
      ${model.TOOLBAR_OPTIONS.map(({ id, label }) => `<label class="switch-row"><input type="checkbox" data-rx-toolbar="${id}"><span>${label}</span></label>`).join('')}
      ${FOLD_CLOSE}
      ${sections.map(sectionFold).join('')}
      <div class="settings-actions"><button class="ghost-button" type="button" data-rx-action="reset-layout">恢复默认排版</button></div>`;
    restoreFolds(openFolds);
    window.FanqieI18n?.translateElement?.(panel);
    for (const section of sections) {
      const host = panel.querySelector(`[data-rx-section="${section.id}"]`);
      if (host) section.bind?.(host, { update, get prefs() { return prefs; } });
    }
    renderPanel();
  }

  function formatRange(key, value) {
    if (key === 'pad_left' || key === 'pad_right') return value ? `${value}px` : t('自适应');
    if (/^(header|info)_pad_(left|right)$/.test(key)) return value ? `${value}px` : t('跟随正文');
    if (/^(pad|header_pad|info_pad)_(top|bottom)$/.test(key) || key === 'title_size') return `${value}px`;
    if (key === 'font_weight') return String(value);
    return `${Number(value).toFixed(2)}em`;
  }

  function renderPanel() {
    if (!panel) return;
    const values = { ...prefs, tap_preset: prefs.tap_zones_enabled ? model.tapPresetId(prefs.tap_zones) : 'classic', title_center: prefs.title_align === 'center' };
    panel.querySelectorAll('[data-rx-key]').forEach((group) => {
      const value = values[group.dataset.rxKey];
      group.querySelectorAll('[data-value]').forEach((button) => {
        button.setAttribute('aria-pressed', button.dataset.value === value ? 'true' : 'false');
      });
    });
    const customButton = panel.querySelector('[data-rx-key="tap_preset"] [data-value="custom"]');
    if (customButton) customButton.disabled = values.tap_preset !== 'custom';
    const tapGrid = panel.querySelector('.rx-tap-grid');
    if (tapGrid) tapGrid.hidden = !prefs.tap_zones_enabled;
    panel.querySelectorAll('[data-rx-zone]').forEach((select) => {
      const action = prefs.tap_zones[Number(select.dataset.rxZone)];
      if (select.value !== action) select.value = action;
      select.dataset.action = action;
    });
    panel.querySelectorAll('[data-rx-toolbar]').forEach((input) => {
      const id = input.dataset.rxToolbar;
      input.checked = prefs.toolbar_buttons[id] !== false;
    });
    panel.querySelectorAll('[data-rx-range]').forEach((input) => {
      const key = input.dataset.rxRange;
      if (document.activeElement !== input) input.value = String(prefs[key]);
      const output = panel.querySelector(`[data-rx-output="${key}"]`);
      if (output) output.textContent = formatRange(key, prefs[key]);
    });
    panel.querySelectorAll('[data-rx-switch]').forEach((input) => {
      input.checked = Boolean(values[input.dataset.rxSwitch]);
    });
    renderLineHeight();
    sections.forEach((section) => {
      const host = panel.querySelector(`[data-rx-section="${section.id}"]`);
      if (host) section.render?.(host, prefs);
    });
  }

  function onPanelClick(event) {
    const button = event.target.closest?.('[data-rx-key] [data-value]');
    if (button) {
      const key = button.closest('[data-rx-key]').dataset.rxKey;
      const value = button.dataset.value;
      if (key === 'tap_preset') {
        if (value === 'classic') update({ tap_zones_enabled: false });
        else if (model.TAP_PRESETS[value]) update({ tap_zones_enabled: true, tap_zones: model.TAP_PRESETS[value].slice() });
      } else {
        updateWithConflicts({ [key]: value });
      }
      return;
    }
    const localFont = event.target.closest?.('[data-rx-action="local-font"]');
    if (localFont) {
      window.fanqieOfficialExtras?.openLocalFonts?.(localFont);
      return;
    }
    const onlineFont = event.target.closest?.('[data-rx-action="online-font"]');
    if (onlineFont) {
      window.fanqieOfficialExtras?.openOnlineFonts?.(onlineFont);
      return;
    }
    const settingsSync = event.target.closest?.('[data-rx-action="official-settings-sync"]');
    if (settingsSync) {
      window.fanqieOfficialSync?.openReaderSettingsSync?.(settingsSync);
      return;
    }
    if (event.target.closest?.('[data-rx-action="reset-layout"]')) {
      const reset = {};
      for (const key of ['para_gap', 'indent', 'justify', 'font_weight', 'letter_spacing', 'pad_left', 'pad_right', 'pad_top', 'pad_bottom', 'status_strip',
        'header_pad_top', 'header_pad_bottom', 'header_pad_left', 'header_pad_right',
        'info_pad_top', 'info_pad_bottom', 'info_pad_left', 'info_pad_right', 'title_size', 'title_align', 'font_family']) {
        reset[key] = model.DEFAULTS[key];
      }
      reset.pad_top_customized = false;
      reset.pad_bottom_customized = false;
      update(reset);
    }
  }

  function onPanelChange(event) {
    const target = event.target;
    if (target.matches?.('[data-rx-zone]')) {
      const next = model.setTapZone(prefs.tap_zones, Number(target.dataset.rxZone), target.value);
      if (next[Number(target.dataset.rxZone)] !== target.value) {
        call('showToast', t('至少要保留一个沉浸切换格'), 'warning');
      }
      update({ tap_zones_enabled: true, tap_zones: next });
      return;
    }
    if (target.matches?.('[data-rx-toolbar]')) {
      const id = target.dataset.rxToolbar;
      if (!model.TOOLBAR_OPTIONS.some((option) => option.id === id)) return;
      update({ toolbar_buttons: { ...prefs.toolbar_buttons, [id]: target.checked } });
      return;
    }
    if (target.matches?.('[data-rx-switch]')) {
      const key = target.dataset.rxSwitch;
      if (key === 'title_center') update({ title_align: target.checked ? 'center' : 'start' });
      else if (key in model.DEFAULTS) update({ [key]: target.checked });
    }
  }

  function onPanelInput(event) {
    const target = event.target;
    if (target.matches?.('[data-rx-line-height]')) {
      // 行距存在 app.js 里（底栏“行距”按钮也改它），这里只是连续可调的入口。
      call('setReaderLineHeight', Number(target.value));
      renderLineHeight();
      return;
    }
    if (!target.matches?.('[data-rx-range]')) return;
    const key = target.dataset.rxRange;
    const value = Number(target.value);
    if (key === 'pad_top' || key === 'pad_bottom') {
      update({ [key]: value, [`${key}_customized`]: true });
      return;
    }
    update({ [key]: value });
  }

  // 阅读器里也能打开同一个面板：面板节点在设置卡片和对话框之间搬动，始终只有一份。
  let dialog = null;
  let dialogReturnFocus = null;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.className = 'dialog-overlay hidden rx-dialog-overlay';
    dialog.id = 'readerExtrasOverlay';
    dialog.setAttribute('aria-hidden', 'true');
    dialog.innerHTML = `<section class="dialog-card panel-shell rx-dialog" role="dialog" aria-modal="true" aria-label="阅读设置">
      <div class="rx-dialog-head"><h2 class="section-title">阅读设置</h2><button class="ghost-button" type="button" data-rx-close>关闭</button></div>
      <div class="rx-dialog-body"></div></section>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest?.('[data-rx-close]')) closeDialog();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); closeDialog(); }
    });
    window.FanqieI18n?.translateElement?.(dialog);
    return dialog;
  }

  function openDialog(trigger) {
    if (!panel) return;
    const node = ensureDialog();
    dialogReturnFocus = trigger || document.activeElement;
    node.querySelector('.rx-dialog-body').appendChild(panel);
    node.classList.remove('hidden');
    node.setAttribute('aria-hidden', 'false');
    node.querySelector('[data-rx-close]')?.focus();
  }

  function closeDialog() {
    if (!dialog || dialog.classList.contains('hidden')) return;
    dialog.classList.add('hidden');
    dialog.setAttribute('aria-hidden', 'true');
    document.getElementById('readerExtrasSettings')?.appendChild(panel);
    dialogReturnFocus?.focus?.();
  }

  function mount() {
    const card = document.getElementById('readerExtrasSettings');
    if (card && !panel) {
      panel = document.createElement('div');
      panel.className = 'field rx-settings';
      panel.addEventListener('click', onPanelClick);
      panel.addEventListener('change', onPanelChange);
      panel.addEventListener('input', onPanelInput);
      card.appendChild(panel);
      buildPanel();
    }
    const themeButton = document.getElementById('readerThemeSettingsButton');
    if (themeButton && !document.getElementById('readerExtrasButton')) {
      const button = document.createElement('button');
      button.className = 'ghost-button';
      button.type = 'button';
      button.id = 'readerExtrasButton';
      button.setAttribute('aria-haspopup', 'dialog');
      button.textContent = t('阅读设置');
      button.addEventListener('click', () => openDialog(button));
      themeButton.insertAdjacentElement('afterend', button);
    }
    const root = overlay();
    const controls = root?.querySelector('.reader-controls');
    if (controls) {
      controls.classList.add('reader-controls-compact');
      controls.dataset.expanded = 'false';
      if (!document.getElementById('readerMoreControlsButton')) {
        const more = document.createElement('button');
        more.className = 'ghost-button reader-more-toggle';
        more.type = 'button';
        more.id = 'readerMoreControlsButton';
        more.setAttribute('aria-expanded', 'false');
        more.setAttribute('aria-label', t('显示更多阅读工具'));
        more.textContent = t('更多');
        more.addEventListener('click', () => {
          const expanded = controls.dataset.expanded !== 'true';
          controls.dataset.expanded = String(expanded);
          more.setAttribute('aria-expanded', String(expanded));
          more.textContent = t(expanded ? '收起' : '更多');
          more.setAttribute('aria-label', t(expanded ? '收起阅读工具' : '显示更多阅读工具'));
        });
        controls.querySelector('#readerTocToggleButton')?.insertAdjacentElement('afterend', more);
      }
    }
    if (root && typeof MutationObserver !== 'undefined') {
      new MutationObserver(onReaderVisibility).observe(root, { attributes: true, attributeFilter: ['class', 'aria-hidden'] });
      const controls = root.querySelector('.reader-controls');
      if (controls) new MutationObserver(() => applyToolbarVisibility(root)).observe(controls, { childList: true, subtree: true });
    }
    content()?.addEventListener('scroll', scheduleStatusLine, { passive: true });
    bindParagraphMenu();
    window.addEventListener('resize', scheduleStatusLine);
    document.addEventListener('visibilitychange', scheduleStatusLine);
    apply();
    onReaderVisibility();
  }

  // ---- 正文替换规则（设置 → 阅读） --------------------------------------------
  // 默认规则存在本机、在阅读器里处理（reader_replace.js），和以前一样。打开“交给后端处理”后
  // 规则存在 Rust 层（replace.rs），阅读、导出和 CLI 共用，“试一试”也由后端处理。
  const replace = window.ReaderReplace;
  const escapeText = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  let replaceView = null;
  if (replace?.config && replace?.setConfig) {
    // 规则从后端读到或保存完成后刷新界面；面板重建时 bind 会换掉 replaceView，不会重复订阅。
    replace.subscribe?.(() => replaceView?.render());
    addSection({
      id: 'replace',
      html: () => `
        <span class="field-label">正文替换</span>
        <label class="switch-row"><input type="checkbox" data-rx-replace="enabled"><span>启用正文替换</span></label>
        <div class="settings-hint">按顺序在本机处理每一段正文，不改动已下载的文件。修改后重新打开章节生效。</div>
        <label class="switch-row"><input type="checkbox" data-rx-replace="use_backend"><span>交给后端处理（可用于导出和命令行下载）</span></label>
        <label class="switch-row" data-rx-replace="export_row"><input type="checkbox" data-rx-replace="apply_on_export"><span>导出时也应用（TXT、EPUB 和命令行下载）</span></label>
        <div class="settings-hint">打开后规则由后端处理，部分正则写法（前后查找、反向引用）会被停用。</div>
        <ol class="rx-rule-list" data-rx-replace="list"></ol>
        <div class="rx-rule-form">
          <input type="text" data-rx-replace="pattern" placeholder="查找" aria-label="查找" maxlength="${replace.MAX_PATTERN}">
          <input type="text" data-rx-replace="replacement" placeholder="替换为" aria-label="替换为" maxlength="${replace.MAX_REPLACEMENT}">
          <label class="switch-row"><input type="checkbox" data-rx-replace="regex"><span>正则</span></label>
          <label class="switch-row"><input type="checkbox" data-rx-replace="ignore_case"><span>忽略大小写</span></label>
          <button class="ghost-button" type="button" data-rx-replace="add">添加规则</button>
        </div>
        <div class="settings-hint" data-rx-replace="error" role="alert"></div>
        <label class="rx-rule-try"><span>试一试</span><input type="text" data-rx-replace="sample" placeholder="输入一段文字查看替换结果" aria-label="试一试"></label>
        <div class="settings-hint" data-rx-replace="preview"></div>`,
      bind(host) {
        const field = (name) => host.querySelector(`[data-rx-replace="${name}"]`);
        const setConfig = (patch) => { replace.setConfig({ ...replace.config(), ...patch }); render(); };
        const setRules = (rules) => setConfig({ rules });
        let previewTimer = 0;
        let previewSeq = 0;
        const preview = () => {
          clearTimeout(previewTimer);
          const sample = field('sample').value;
          const seq = ++previewSeq;
          if (!sample) { field('preview').textContent = ''; return; }
          // 输入停一下再请求后端，免得每个字都发一次。
          previewTimer = setTimeout(() => {
            replace.preview(replace.config().rules, sample)
              .then((result) => {
                if (seq !== previewSeq) return;
                const firstError = result.errors[0]?.error;
                field('preview').textContent = result.output + (firstError ? ` （${t('这条规则已停用：')}${t(firstError)}）` : '');
              })
              .catch(() => { if (seq === previewSeq) field('preview').textContent = ''; });
          }, 250);
        };
        const ruleMarkup = (rule, index, total) => `<li class="rx-rule${rule.error ? ' rx-rule-invalid' : ''}" data-rule-id="${escapeText(rule.id)}">
                <label class="switch-row"><input type="checkbox" data-rule-act="toggle" ${rule.enabled ? 'checked' : ''} ${rule.error ? 'disabled' : ''} aria-label="${escapeText(t('启用'))}"></label>
                <code class="rx-rule-text">${escapeText(rule.pattern)}</code><span aria-hidden="true">→</span><code class="rx-rule-text">${escapeText(rule.replacement) || '∅'}</code>
                <span class="rx-rule-flags">${rule.regex ? escapeText(t('正则')) : ''}${rule.ignore_case ? ' Aa' : ''}</span>
                <button class="ghost-button" type="button" data-rule-act="up" ${index === 0 ? 'disabled' : ''} aria-label="${escapeText(t('上移'))}">↑</button>
                <button class="ghost-button" type="button" data-rule-act="down" ${index === total - 1 ? 'disabled' : ''} aria-label="${escapeText(t('下移'))}">↓</button>
                <button class="ghost-button" type="button" data-rule-act="delete">${escapeText(t('删除'))}</button>
                ${rule.error ? `<span class="settings-hint rx-rule-error">${escapeText(t('这条规则已停用：') + t(rule.error))}</span>` : ''}
              </li>`;
        const render = () => {
          if (!host.isConnected && replaceView?.host !== host) return;
          const config = replace.config();
          field('enabled').checked = config.enabled;
          field('use_backend').checked = config.use_backend === true;
          field('apply_on_export').checked = config.apply_on_export;
          field('apply_on_export').disabled = !config.use_backend || !config.enabled;
          field('export_row').hidden = !config.use_backend;
          field('list').innerHTML = config.rules.length
            ? config.rules.map((rule, index) => ruleMarkup(rule, index, config.rules.length)).join('')
            : `<li class="settings-hint">${escapeText(t('还没有规则'))}</li>`;
          preview();
        };
        replaceView = { host, render };
        field('enabled').addEventListener('change', (event) => setConfig({ enabled: event.target.checked }));
        field('apply_on_export').addEventListener('change', (event) => setConfig({ apply_on_export: event.target.checked }));
        field('use_backend').addEventListener('change', (event) => {
          if (typeof replace.setBackendEnabled !== 'function') { event.target.checked = false; return; }
          replace.setBackendEnabled(event.target.checked).then(render, render);
        });
        field('add').addEventListener('click', () => {
          const config = replace.config();
          const rule = replace.normalizeRule({
            pattern: field('pattern').value,
            replacement: field('replacement').value,
            regex: field('regex').checked,
            ignore_case: field('ignore_case').checked,
          }, config.rules.length);
          const check = config.rules.length >= replace.MAX_RULES ? { ok: false, error: '规则已达上限' } : replace.validateRule(rule);
          field('error').textContent = check.ok ? '' : t(check.error);
          if (!check.ok) return;
          field('pattern').value = '';
          field('replacement').value = '';
          setRules([...config.rules, rule]);
        });
        field('list').addEventListener('click', (event) => {
          const button = event.target.closest?.('[data-rule-act]');
          const id = button?.closest('[data-rule-id]')?.dataset.ruleId;
          if (!id || button.dataset.ruleAct === 'toggle') return;
          const rules = replace.config().rules;
          if (button.dataset.ruleAct === 'delete') setRules(rules.filter((rule) => rule.id !== id));
          else setRules(replace.moveRule(rules, id, button.dataset.ruleAct === 'up' ? -1 : 1));
        });
        field('list').addEventListener('change', (event) => {
          const id = event.target.closest?.('[data-rule-id]')?.dataset.ruleId;
          if (!id || event.target.dataset.ruleAct !== 'toggle') return;
          setRules(replace.config().rules.map((rule) => (rule.id === id ? { ...rule, enabled: event.target.checked } : rule)));
        });
        field('sample').addEventListener('input', preview);
        render();
      },
    });
  }

  window.ReaderExtras = {
    get prefs() { return prefs; },
    get layoutRevision() { return layoutRevision; },
    update, apply, handleTap, runTapAction, openParaMenu, closeParaMenu, decorateAll, animatePageTurn, scheduleStatusLine, addSection, openDialog, closeDialog, renderLineHeight,
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    translate: t,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
