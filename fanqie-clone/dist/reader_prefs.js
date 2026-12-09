// 阅读器偏好：九宫格点击、翻页动效、底部信息栏、排版细项、显示模式、原生开关。
// 这里只放纯函数和本地存储读写，界面接线在 reader_ui.js。
// 思路参考 fqapp（九宫格动作、信息栏分档、排版项），代码按本项目结构从头写。
(() => {
  const STORAGE_KEY = 'fanqie.reader.prefs';
  const TAP_ACTIONS = Object.freeze(['menu', 'prev-page', 'next-page', 'prev-chapter', 'next-chapter', 'toc', 'none']);
  const TAP_ACTION_LABELS = Object.freeze({
    menu: '切换沉浸', 'prev-page': '上一页', 'next-page': '下一页',
    'prev-chapter': '上一章', 'next-chapter': '下一章', toc: '目录', none: '无',
  });
  // 3×3 从左上到右下。默认：左列上一页、中列切换沉浸、右列下一页（和原来的左右半屏翻页一致）。
  // 单手：右手拇指够不到左上角，除正中沉浸切换外几乎都是下一页，只留左上一格回翻。
  const TAP_PRESETS = Object.freeze({
    default: Object.freeze(['prev-page', 'menu', 'next-page', 'prev-page', 'menu', 'next-page', 'prev-page', 'menu', 'next-page']),
    one_hand: Object.freeze(['prev-page', 'next-page', 'next-page', 'next-page', 'menu', 'next-page', 'next-page', 'next-page', 'next-page']),
  });
  const PAGE_TURN_STYLES = Object.freeze(['slide', 'fade', 'none']);
  const INFO_MODES = Object.freeze(['hidden', 'compact', 'detailed']);
  const DISPLAY_MODES = Object.freeze(['normal', 'oled', 'eink']);
  // Issue #460：页眉，参考『阅读』。默认隐藏，升级后版面不变。
  const HEADER_MODES = Object.freeze(['hidden', 'chapter', 'book_chapter']);
  // 正文避开 Android 应用内状态条（沉浸模式、翻页、收起工具栏时盖在阅读页顶上）。
  // auto：上边距放不下状态条（和页眉）时才往下补，够大的上边距版面不变（默认）；
  // always：上边距从状态条下沿算起（#465 发版时的做法）；never：从屏幕顶端算起（#465 之前）。
  const STATUS_STRIP_MODES = Object.freeze(['auto', 'always', 'never']);
  const FONT_FAMILIES = Object.freeze(['system', 'serif', 'kai', 'sans']);
  const FONT_FAMILY_CSS = Object.freeze({
    system: '',
    serif: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", SimSun, serif',
    kai: '"Kaiti SC", STKaiti, KaiTi, "AR PL UKai CN", serif',
    sans: '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  });
  const TITLE_ALIGNS = Object.freeze(['start', 'center']);
  // The settings launcher stays visible so every hidden option can be restored.
  const TOOLBAR_OPTIONS = Object.freeze([
    ['readerTocToggleButton', '目录'], ['readerPageModeButton', '翻页模式'],
    ['readerParaCommentsButton', '段评'], ['readerFontDecButton', '缩小字号'],
    ['readerFontIncButton', '放大字号'], ['readerLineHeightButton', '行距'],
    ['readerWidthButton', '正文宽度'], ['readerSpreadButton', '双页并排'], ['readerThemeSettingsButton', '配色'],
    ['readerListenButton', '听书'],
    ['readerAutoButton', '自动阅读'], ['readerBookmarkButton', '书签'],
    ['readerInBookSearchButton', '书内搜索'], ['readerChapterHotButton', '本章热门'],
    ['readerDictionaryButton', '查词'],
  ].map(([id, label]) => Object.freeze({ id, label })));
  const DEFAULT_TOOLBAR_BUTTONS = Object.freeze(Object.fromEntries(TOOLBAR_OPTIONS.map(({ id }) => [id, true])));
  // 数值项：[最小, 最大, 步长, 默认]。默认值等于原来写死在 CSS 里的效果，升级后版面不变。
  const RANGES = Object.freeze({
    para_gap: Object.freeze([0, 2, 0.05, 0.85]),
    letter_spacing: Object.freeze([0, 0.2, 0.01, 0]),
    font_weight: Object.freeze([300, 700, 100, 400]),
    // 旧版左右共用一个边距，读取时迁移到 pad_left / pad_right。
    pad_inline: Object.freeze([0, 80, 2, 0]),
    // Issue #460：正文、页眉、页脚的上下左右边距分开设（参考『阅读』）。左右为 0 表示沿用自适应边距。
    pad_left: Object.freeze([0, 80, 2, 0]),
    pad_right: Object.freeze([0, 80, 2, 0]),
    pad_top: Object.freeze([16, 72, 2, 32]),
    pad_bottom: Object.freeze([16, 72, 2, 32]),
    header_pad_top: Object.freeze([0, 40, 1, 4]),
    header_pad_bottom: Object.freeze([0, 40, 1, 4]),
    header_pad_left: Object.freeze([0, 80, 2, 0]),
    header_pad_right: Object.freeze([0, 80, 2, 0]),
    info_pad_top: Object.freeze([0, 40, 1, 4]),
    info_pad_bottom: Object.freeze([0, 40, 1, 4]),
    info_pad_left: Object.freeze([0, 80, 2, 0]),
    info_pad_right: Object.freeze([0, 80, 2, 0]),
    title_size: Object.freeze([16, 32, 1, 22]),
  });

  // 新功能一律默认关闭或保持原样：九宫格默认不接管点击（中间点按切换沉浸、翻页模式左右半屏翻页），
  // 翻页不加动效，不显示信息栏，不两端对齐。用户在设置里打开后才生效。
  const DEFAULTS = Object.freeze({
    tap_zones_enabled: false,
    tap_zones: TAP_PRESETS.default,
    page_turn: 'none',
    info_mode: 'hidden',
    para_gap: RANGES.para_gap[3],
    indent: true,
    justify: false,
    font_weight: RANGES.font_weight[3],
    letter_spacing: RANGES.letter_spacing[3],
    // 0 表示沿用原来按窗口宽度自适应的左右边距。
    pad_left: RANGES.pad_left[3],
    pad_right: RANGES.pad_right[3],
    pad_top: RANGES.pad_top[3],
    pad_bottom: RANGES.pad_bottom[3],
    toolbar_buttons: DEFAULT_TOOLBAR_BUTTONS,
    pad_top_customized: false,
    pad_bottom_customized: false,
    status_strip: 'auto',
    header_mode: 'hidden',
    header_pad_top: RANGES.header_pad_top[3],
    header_pad_bottom: RANGES.header_pad_bottom[3],
    header_pad_left: RANGES.header_pad_left[3],
    header_pad_right: RANGES.header_pad_right[3],
    info_pad_top: RANGES.info_pad_top[3],
    info_pad_bottom: RANGES.info_pad_bottom[3],
    info_pad_left: RANGES.info_pad_left[3],
    info_pad_right: RANGES.info_pad_right[3],
    title_size: RANGES.title_size[3],
    title_align: 'start',
    font_family: 'system',
    display_mode: 'oled',
    keep_screen_on: false,
    volume_keys: false,
    // 长按段落菜单默认关：长按/右键保持系统原来的选字和右键菜单。
    para_menu: false,
  });

  function clampNumber(value, key) {
    const [min, max, step, fallback] = RANGES[key];
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    const clamped = Math.min(max, Math.max(min, number));
    const steps = Math.round((clamped - min) / step);
    return Number((min + steps * step).toFixed(4));
  }

  function pick(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
  }

  // 至少保留一个沉浸切换格；全部配成别的动作会让用户无法用点按退出沉浸。
  // 没有切换格时把正中一格改回切换沉浸。
  function normalizeTapZones(zones) {
    const list = Array.isArray(zones) && zones.length === 9
      ? zones.map((action) => pick(action, TAP_ACTIONS, 'none'))
      : TAP_PRESETS.default.slice();
    if (!list.includes('menu')) list[4] = 'menu';
    return list;
  }

  function tapPresetId(zones) {
    const list = normalizeTapZones(zones);
    for (const [id, preset] of Object.entries(TAP_PRESETS)) {
      if (preset.every((action, index) => list[index] === action)) return id;
    }
    return 'custom';
  }

  // 改一格；改完如果一个菜单格都不剩，拒绝这次修改（返回原样），由界面提示。
  function setTapZone(zones, index, action) {
    const list = normalizeTapZones(zones);
    if (!Number.isInteger(index) || index < 0 || index > 8 || !TAP_ACTIONS.includes(action)) return list;
    const next = list.slice();
    next[index] = action;
    return next.includes('menu') ? next : list;
  }

  function normalize(values) {
    const source = values && typeof values === 'object' ? values : {};
    return {
      tap_zones_enabled: source.tap_zones_enabled === true,
      tap_zones: normalizeTapZones(source.tap_zones),
      page_turn: pick(source.page_turn, PAGE_TURN_STYLES, DEFAULTS.page_turn),
      info_mode: pick(source.info_mode, INFO_MODES, DEFAULTS.info_mode),
      para_gap: clampNumber(source.para_gap ?? DEFAULTS.para_gap, 'para_gap'),
      indent: source.indent !== false,
      justify: source.justify === true,
      font_weight: clampNumber(source.font_weight ?? DEFAULTS.font_weight, 'font_weight'),
      letter_spacing: clampNumber(source.letter_spacing ?? DEFAULTS.letter_spacing, 'letter_spacing'),
      // Issue #460：旧的左右共用边距 pad_inline 迁移成左右两个值。
      pad_left: clampNumber(source.pad_left ?? source.pad_inline ?? DEFAULTS.pad_left, 'pad_left'),
      pad_right: clampNumber(source.pad_right ?? source.pad_inline ?? DEFAULTS.pad_right, 'pad_right'),
      // Migrate existing installations: the old shared margin becomes both new values.
      pad_top: clampNumber(source.pad_top ?? source.pad_block ?? DEFAULTS.pad_top, 'pad_top'),
      pad_bottom: clampNumber(source.pad_bottom ?? source.pad_block ?? DEFAULTS.pad_bottom, 'pad_bottom'),
      // A side is only overridden when the user explicitly edits it. This preserves
      // the old mobile spacing while still allowing an explicit value equal to 32px.
      pad_top_customized: typeof source.pad_top_customized === 'boolean' ? source.pad_top_customized
        : source.pad_block != null && clampNumber(source.pad_block, 'pad_top') !== DEFAULTS.pad_top,
      pad_bottom_customized: typeof source.pad_bottom_customized === 'boolean' ? source.pad_bottom_customized
        : source.pad_block != null && clampNumber(source.pad_block, 'pad_bottom') !== DEFAULTS.pad_bottom,
      toolbar_buttons: Object.fromEntries(TOOLBAR_OPTIONS.map(({ id }) => [id,
        source.toolbar_buttons?.[id] !== false])),
      status_strip: pick(source.status_strip, STATUS_STRIP_MODES, DEFAULTS.status_strip),
      header_mode: pick(source.header_mode, HEADER_MODES, DEFAULTS.header_mode),
      ...Object.fromEntries(['header_pad_top', 'header_pad_bottom', 'header_pad_left', 'header_pad_right',
        'info_pad_top', 'info_pad_bottom', 'info_pad_left', 'info_pad_right']
        .map((key) => [key, clampNumber(source[key] ?? DEFAULTS[key], key)])),
      title_size: clampNumber(source.title_size ?? DEFAULTS.title_size, 'title_size'),
      title_align: pick(source.title_align, TITLE_ALIGNS, DEFAULTS.title_align),
      // online:<id> 是下载到本机的官方在线字体（字体文件由 official_extras.js 注册成 fanqie-font-<id>）。
      // local:<id> 是从本机导入的字体（#457，注册成 fanqie-local-font-<id>）。
      font_family: /^(online:\d{1,9}|local:\d{1,20})$/.test(String(source.font_family || '')) ? String(source.font_family) : pick(source.font_family, FONT_FAMILIES, DEFAULTS.font_family),
      display_mode: pick(source.display_mode, DISPLAY_MODES, DEFAULTS.display_mode),
      keep_screen_on: source.keep_screen_on === true,
      volume_keys: source.volume_keys === true,
      para_menu: source.para_menu === true,
    };
  }

  function load(storage) {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      return normalize(raw ? JSON.parse(raw) : null);
    } catch (_) {
      return normalize(null);
    }
  }

  function save(storage, values) {
    const normalized = normalize(values);
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(normalized)); } catch (_) {}
    return normalized;
  }

  // 一次点击（而不是滑动/长按）落在九宫格哪一格，返回该格的动作；不是点击返回 null。
  function tapActionFor(start, end, rect, zones) {
    if (!start || !end || !rect) return null;
    const width = Number(rect.width); const height = Number(rect.height);
    if (!(width > 0) || !(height > 0)) return null;
    const moved = Math.hypot(Number(end.x) - Number(start.x), Number(end.y) - Number(start.y));
    const elapsed = Number(end.time) - Number(start.time);
    if (!(moved <= 12) || !(elapsed >= 0 && elapsed <= 600)) return null;
    const column = Math.min(2, Math.max(0, Math.floor(((Number(end.x) - Number(rect.left || 0)) / width) * 3)));
    const row = Math.min(2, Math.max(0, Math.floor(((Number(end.y) - Number(rect.top || 0)) / height) * 3)));
    return normalizeTapZones(zones)[row * 3 + column];
  }

  // 减少动态效果、墨水屏模式一律不做翻页动画。
  function resolvePageTurn(prefs, env) {
    const settings = normalize(prefs);
    if (env?.reducedMotion || settings.display_mode === 'eink') return 'none';
    return settings.page_turn;
  }

  function percentText(ratio, digits) {
    const value = Math.min(1, Math.max(0, Number(ratio) || 0)) * 100;
    return `${value.toFixed(digits)}%`;
  }

  function clockText(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) return '';
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  // 全书进度：已读完的章数加上本章读到的比例，除以总章数。
  function bookProgress(chapterIndex, chapterCount, chapterRatio) {
    const count = Number(chapterCount);
    const index = Number(chapterIndex);
    if (!(count > 0) || !Number.isFinite(index)) return 0;
    const ratio = Math.min(1, Math.max(0, Number(chapterRatio) || 0));
    return Math.min(1, Math.max(0, (Math.min(count - 1, Math.max(0, index)) + ratio) / count));
  }

  // 底部信息栏：返回 { left, right } 两段文字；隐藏档返回 null。
  // 简洁：时间 · 本章进度。详细：时间 · 电量 ｜ 本章进度 · 全书进度（第几章/共几章）。
  function formatInfoBar(input, translate) {
    const t = typeof translate === 'function' ? translate : (text) => text;
    const mode = pick(input?.mode, INFO_MODES, DEFAULTS.info_mode);
    if (mode === 'hidden') return null;
    const clock = clockText(input?.now ?? Date.now());
    const chapter = `${t('本章')} ${percentText(input?.chapterRatio, 0)}`;
    if (mode === 'compact') return { left: clock, right: chapter };
    const battery = input?.battery == null || input.battery === '' ? NaN : Number(input.battery);
    const left = Number.isFinite(battery) && battery >= 0 && battery <= 100
      ? `${clock} · ${t('电量')} ${Math.round(battery)}%`
      : clock;
    const count = Number(input?.chapterCount) || 0;
    const index = Number(input?.chapterIndex);
    const position = count > 0 && Number.isFinite(index) ? ` (${Math.max(0, index) + 1}/${count})` : '';
    const book = `${t('全书')} ${percentText(bookProgress(index, count, input?.chapterRatio), 1)}${position}`;
    return { left, right: `${chapter} · ${book}` };
  }

  // Issue #460：页眉显示什么。hidden 时返回 null。
  function formatHeader(input) {
    const mode = pick(input?.mode, HEADER_MODES, DEFAULTS.header_mode);
    if (mode === 'hidden') return null;
    const chapter = String(input?.chapterTitle || '').trim();
    const book = String(input?.bookTitle || '').trim();
    if (mode === 'chapter') return { left: chapter, right: '' };
    return { left: book, right: chapter };
  }

  // 页眉、页脚占用的高度：上边距 + 一行 16px + 下边距。默认 4 + 16 + 4 = 24px（#409 原来的预留）。
  function headerReserve(prefs) {
    const settings = normalize(prefs);
    return settings.header_mode === 'hidden' ? 0 : settings.header_pad_top + 16 + settings.header_pad_bottom;
  }

  function infoReserve(prefs) {
    const settings = normalize(prefs);
    return settings.info_mode === 'hidden' ? 0 : settings.info_pad_top + 16 + settings.info_pad_bottom;
  }

  // 排版项落成 CSS 变量；空字符串表示沿用样式表里的原值。
  function typographyVars(prefs) {
    const settings = normalize(prefs);
    return {
      '--rx-para-gap': `${settings.para_gap}em`,
      '--rx-indent': settings.indent ? '2em' : '0',
      '--rx-align': settings.justify ? 'justify' : 'start',
      '--rx-weight': String(settings.font_weight),
      '--rx-letter-spacing': settings.letter_spacing ? `${settings.letter_spacing}em` : 'normal',
      '--rx-pad-left': settings.pad_left ? `${settings.pad_left}px` : '',
      '--rx-pad-right': settings.pad_right ? `${settings.pad_right}px` : '',
      '--rx-pad-top': `${settings.pad_top}px`,
      '--rx-pad-bottom': `${settings.pad_bottom}px`,
      '--rx-header-pad-top': `${settings.header_pad_top}px`,
      '--rx-header-pad-bottom': `${settings.header_pad_bottom}px`,
      '--rx-header-pad-left': settings.header_pad_left ? `${settings.header_pad_left}px` : '',
      '--rx-header-pad-right': settings.header_pad_right ? `${settings.header_pad_right}px` : '',
      '--rx-info-pad-top': `${settings.info_pad_top}px`,
      '--rx-info-pad-bottom': `${settings.info_pad_bottom}px`,
      '--rx-info-pad-left': settings.info_pad_left ? `${settings.info_pad_left}px` : '',
      '--rx-info-pad-right': settings.info_pad_right ? `${settings.info_pad_right}px` : '',
      '--rx-title-size': `${settings.title_size}px`,
      '--rx-title-align': settings.title_align,
      '--rx-font-family': FONT_FAMILY_CSS[settings.font_family]
        || (/^online:\d+$/.test(settings.font_family) ? `"fanqie-font-${settings.font_family.slice(7)}", ${FONT_FAMILY_CSS.sans}` : '')
        || (/^local:\d+$/.test(settings.font_family) ? `"fanqie-local-font-${settings.font_family.slice(6)}", ${FONT_FAMILY_CSS.sans}` : ''),
    };
  }

  // 改了以后会让正文重新换行的项；翻页模式要据此重算行盒。
  function layoutKey(prefs) {
    const settings = normalize(prefs);
    return ['para_gap', 'indent', 'justify', 'font_weight', 'letter_spacing', 'pad_left', 'pad_right', 'pad_top', 'pad_bottom', 'pad_top_customized', 'pad_bottom_customized', 'status_strip', 'header_mode', 'header_pad_top', 'header_pad_bottom', 'info_mode', 'info_pad_top', 'info_pad_bottom', 'title_size', 'title_align', 'font_family']
      .map((key) => String(settings[key])).join('|');
  }

  // OLED：纯黑底、偏灰白字，省电也不刺眼。墨水屏：纯白底纯黑字，最高对比度。
  function displayPalette(mode) {
    if (mode === 'oled') return { reader_theme: 'custom', reader_background_color: '#000000', reader_text_color: '#c4c4c4', reader_background_image: '' };
    if (mode === 'eink') return { reader_theme: 'custom', reader_background_color: '#ffffff', reader_text_color: '#000000', reader_background_image: '' };
    return null;
  }

  // ---- 段落划线（持久保存在本机）：{ [书 ID]: { [章节 ID]: [段落序号...] } } ----
  const UNDERLINE_KEY = 'fanqie.reader.underlines';
  const UNDERLINE_LIMIT = 5000;

  function normalizeUnderlines(raw) {
    const result = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
    let total = 0;
    for (const [bookId, chapters] of Object.entries(raw)) {
      if (!bookId || !chapters || typeof chapters !== 'object' || Array.isArray(chapters)) continue;
      for (const [itemId, list] of Object.entries(chapters)) {
        if (!itemId || !Array.isArray(list)) continue;
        const clean = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
        if (!clean.length || total + clean.length > UNDERLINE_LIMIT) continue;
        total += clean.length;
        if (!result[bookId]) result[bookId] = {};
        result[bookId][itemId] = clean;
      }
    }
    return result;
  }

  function isUnderlined(store, bookId, itemId, paraIndex) {
    return Boolean(store?.[String(bookId)]?.[String(itemId)]?.includes(Number(paraIndex)));
  }

  // 切换一段的划线，返回新的存储对象（不改原对象）；超过上限时不再新增。
  function toggleUnderline(store, bookId, itemId, paraIndex) {
    const book = String(bookId || '');
    const item = String(itemId || '');
    const index = Number(paraIndex);
    const next = normalizeUnderlines(store);
    if (!book || !item || !Number.isInteger(index) || index < 0) return next;
    const list = next[book]?.[item] || [];
    if (list.includes(index)) {
      const remaining = list.filter((n) => n !== index);
      if (remaining.length) next[book][item] = remaining;
      else {
        delete next[book][item];
        if (!Object.keys(next[book]).length) delete next[book];
      }
      return next;
    }
    const total = Object.values(next).reduce((sum, chapters) => sum + Object.values(chapters).reduce((n, l) => n + l.length, 0), 0);
    if (total >= UNDERLINE_LIMIT) return next;
    if (!next[book]) next[book] = {};
    next[book][item] = [...list, index].sort((a, b) => a - b);
    return next;
  }

  function loadUnderlines(storage) {
    try { return normalizeUnderlines(JSON.parse(storage?.getItem(UNDERLINE_KEY) || 'null')); } catch (_) { return {}; }
  }

  function saveUnderlines(storage, store) {
    const clean = normalizeUnderlines(store);
    try { storage?.setItem(UNDERLINE_KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  const I18N = Object.freeze({
    '阅读器': ['Reader', 'Читалка'],
    '点击区域': ['Tap zones', 'Зоны касания'],
    '把屏幕分成九格，每格可以单独设置点击后的动作。至少要保留一个沉浸切换格。': ['The screen is split into nine zones; each can have its own tap action. Keep at least one zone for immersive mode.', 'Экран разделён на девять зон, у каждой своё действие. Хотя бы одна зона должна переключать режим погружения.'],
    '预设': ['Preset', 'Шаблон'],
    '默认': ['Default', 'По умолчанию'],
    '原来的方式': ['Classic', 'Как раньше'],
    '九宫格': ['Nine zones', 'Девять зон'],
    '“原来的方式”：点中间切换沉浸与常规阅读，翻页模式下点左右两侧翻页。选其它几项后改按九宫格执行。': ['Classic: tap the middle to switch between immersive and normal reading; in page mode tap the left or right side to turn pages. The other options switch to the nine-zone layout.', 'Как раньше: касание в центре переключает обычный и иммерсивный режим, в постраничном режиме касание слева или справа листает. Остальные варианты включают девять зон.'],
    '单手': ['One-handed', 'Одной рукой'],
    '自定义': ['Custom', 'Свой'],
    '切换沉浸': ['Toggle immersive mode', 'Переключить режим погружения'],
    '上一页': ['Previous page', 'Предыдущая страница'],
    '下一页': ['Next page', 'Следующая страница'],
    '上一章': ['Previous chapter', 'Предыдущая глава'],
    '下一章': ['Next chapter', 'Следующая глава'],
    '目录': ['Contents', 'Оглавление'],
    '无': ['None', 'Нет'],
    '至少要保留一个沉浸切换格': ['Keep at least one immersive toggle zone', 'Оставьте хотя бы одну зону переключения режима погружения'],
    '翻页动效': ['Page turn animation', 'Анимация перелистывания'],
    '平移': ['Slide', 'Сдвиг'],
    '淡入': ['Fade', 'Проявление'],
    '系统开启了“减少动态效果”时不播放动画。': ['No animation when the system asks to reduce motion.', 'Анимация отключается, если в системе включено уменьшение движения.'],
    '底部信息栏': ['Status bar', 'Строка состояния'],
    '隐藏': ['Hidden', 'Скрыть'],
    '简洁': ['Compact', 'Кратко'],
    '详细': ['Detailed', 'Подробно'],
    '本章': ['Chapter', 'Глава'],
    '全书': ['Book', 'Книга'],
    '电量': ['Battery', 'Заряд'],
    '排版': ['Layout', 'Вёрстка'],
    '字体': ['Font', 'Шрифт'],
    '系统默认': ['System default', 'Системный'],
    '宋体': ['Serif', 'С засечками'],
    '楷体': ['Kai', 'Кай'],
    '黑体': ['Sans', 'Без засечек'],
    '字重': ['Font weight', 'Насыщенность'],
    '字距': ['Letter spacing', 'Межбуквенный интервал'],
    '段间距': ['Paragraph spacing', 'Отступ между абзацами'],
    '左右边距': ['Side margins', 'Боковые поля'],
    // Issue #460
    '正文边距': ['Text margins', 'Поля текста'],
    '左边距': ['Left margin', 'Левое поле'],
    '右边距': ['Right margin', 'Правое поле'],
    '页眉': ['Header', 'Верхний колонтитул'],
    '页脚（底部信息栏）': ['Footer (bottom info bar)', 'Нижний колонтитул (строка информации)'],
    '章节名': ['Chapter title', 'Название главы'],
    '书名和章节名': ['Book and chapter title', 'Название книги и главы'],
    '页眉上边距': ['Header top margin', 'Верхнее поле колонтитула'],
    '页眉下边距': ['Header bottom margin', 'Нижнее поле колонтитула'],
    '页眉左边距': ['Header left margin', 'Левое поле колонтитула'],
    '页眉右边距': ['Header right margin', 'Правое поле колонтитула'],
    '页脚上边距': ['Footer top margin', 'Верхнее поле нижнего колонтитула'],
    '页脚下边距': ['Footer bottom margin', 'Нижнее поле нижнего колонтитула'],
    '页脚左边距': ['Footer left margin', 'Левое поле нижнего колонтитула'],
    '页脚右边距': ['Footer right margin', 'Правое поле нижнего колонтитула'],
    '跟随正文': ['Same as text', 'Как у текста'],
    '页眉、页脚的左右边距为 0 时跟随正文；正文左右边距为 0 时按窗口宽度自适应。': ['Header and footer side margins of 0 follow the text; text side margins of 0 adapt to the window width.', 'Боковые поля колонтитулов, равные 0, повторяют поля текста; поля текста, равные 0, подстраиваются под ширину окна.'],
    '上边距（翻页）': ['Top margin (paged)', 'Верхнее поле (страницы)'],
    '下边距（翻页）': ['Bottom margin (paged)', 'Нижнее поле (страницы)'],
    // 正文避开 Android 应用内状态条
    '正文避开状态条': ['Keep text below status strip', 'Текст ниже строки состояния'],
    '自动': ['Auto', 'Авто'],
    '始终避开': ['Always', 'Всегда'],
    '不避开': ['Never', 'Никогда'],
    '只在 Android 沉浸模式下翻页阅读、收起工具栏时起作用。自动：上边距比应用画的状态条矮时才把正文挪到它下面，上边距够大时版面不变；始终避开：上边距从状态条下沿算起；不避开：上边距从屏幕顶端算起，上边距太小时第一行会被状态条挡住。': ['Only applies on Android in immersive mode, paged reading, with the toolbar hidden. Auto: moves the text below the in-app status strip only when the top margin is shorter than the strip; larger margins stay as they are. Always: the top margin starts below the strip. Never: the top margin starts at the top of the screen, so a small margin lets the strip cover the first line.', 'Действует только на Android в режиме погружения, при постраничном чтении и скрытой панели. Авто: текст сдвигается под встроенную строку состояния, только если верхнее поле ниже неё; большие поля не меняются. Всегда: верхнее поле отсчитывается от нижнего края строки. Никогда: поле отсчитывается от верха экрана, и при маленьком поле строка закрывает первую строку текста.'],
    '底栏选项': ['Toolbar options', 'Кнопки панели'],
    '点击与显示': ['Tap & display', 'Касания и экран'],
    '点击区域、翻页、显示模式': ['Tap zones, page turn, display mode', 'Зоны касания, листание, режим экрана'],
    '字体、字重、行距、缩进': ['Font, weight, line height, indent', 'Шрифт, насыщенность, интервал, отступ'],
    '边距与页眉页脚': ['Margins, header & footer', 'Поля, колонтитулы'],
    '正文边距、页眉、页脚': ['Text margins, header, footer', 'Поля текста, верхний и нижний колонтитул'],
    '阅读底栏显示哪些按钮': ['Buttons shown in the reader toolbar', 'Кнопки на панели чтения'],
    '阅读设置始终保留，便于恢复。': ['Reader settings always stays available so you can restore them.', 'Настройки чтения остаются доступными для восстановления.'],
    '选择阅读底栏显示哪些选项。阅读设置始终保留，便于恢复。': ['Choose which reader toolbar options to show. Reader settings always stays available so you can restore them.', 'Выберите кнопки панели чтения. Настройки чтения остаются доступными для восстановления.'],
    '翻页模式': ['Page mode', 'Режим страниц'],
    '缩小字号': ['Decrease text size', 'Уменьшить шрифт'],
    '放大字号': ['Increase text size', 'Увеличить шрифт'],
    '行距': ['Line spacing', 'Межстрочный интервал'],
    '正文宽度': ['Text width', 'Ширина текста'],
    '沉浸模式': ['Immersive mode', 'Режим погружения'],
    '听书': ['Listen', 'Слушать'],
    '自动阅读': ['Auto-read', 'Авточтение'],
    '段评': ['Paragraph comments', 'Комментарии к абзацу'],
    '书签': ['Bookmarks', 'Закладки'],
    '书内搜索': ['Search in book', 'Поиск в книге'],
    '本章热门': ['Chapter highlights', 'Популярное в главе'],
    '查词': ['Dictionary', 'Словарь'],
    '自适应': ['Auto', 'Авто'],
    '上下边距（翻页）': ['Top/bottom margins (paged)', 'Верхнее и нижнее поля (страницы)'],
    '标题字号': ['Title size', 'Размер заголовка'],
    '标题居中': ['Center chapter titles', 'Заголовки по центру'],
    '首行缩进': ['First-line indent', 'Красная строка'],
    '两端对齐': ['Justify text', 'Выравнивание по ширине'],
    '恢复默认排版': ['Reset layout', 'Сбросить вёрстку'],
    '显示模式': ['Display mode', 'Режим экрана'],
    '普通': ['Normal', 'Обычный'],
    'OLED 纯黑': ['OLED black', 'OLED чёрный'],
    '墨水屏': ['E-ink', 'E-ink'],
    '墨水屏模式：黑白高对比，关闭动画和阴影。': ['E-ink mode: high-contrast black and white, no animations or shadows.', 'Режим E-ink: чёрно-белый, высокий контраст, без анимации и теней.'],
    '保持屏幕常亮': ['Keep screen on', 'Не выключать экран'],
    '屏幕与按键': ['Screen and keys', 'Экран и клавиши'],
    '阅读时不自动锁屏，离开阅读器后恢复。': ['The screen does not lock while reading; normal locking resumes when you leave the reader.', 'Экран не блокируется во время чтения; после выхода из читалки всё как обычно.'],
    '音量键翻页': ['Volume keys turn pages', 'Листать клавишами громкости'],
    '音量减下一页，音量加上一页。只在阅读器里生效，其它时候音量键照常调音量。仅 Android 支持。': ['Volume down: next page, volume up: previous page. Only inside the reader; elsewhere the keys change the volume as usual. Android only.', 'Громкость вниз — следующая страница, вверх — предыдущая. Только в читалке, в остальных местах клавиши регулируют громкость. Только Android.'],
    '当前设备不支持': ['Not supported on this device', 'Не поддерживается на этом устройстве'],
    // Issue #434: custom page-turn keys.
    '自定义翻页按键': ['Custom page-turn keys', 'Свои клавиши перелистывания'],
    '未设置': ['Not set', 'Не задано'],
    '添加按键': ['Add key', 'Добавить клавишу'],
    '请按一下按键…': ['Press a key…', 'Нажмите клавишу…'],
    '清除': ['Clear', 'Очистить'],
    '点“添加按键”，再按一下设备上的实体按键（比如墨水屏的翻页键），每个方向可以绑多个。只对这台设备生效。方向键和 PageUp/PageDown 本来就能翻页；系统不交给应用的按键录不上。': ['Tap "Add key", then press a hardware key on the device (for example an e-ink page button); each direction can have several. Applies to this device only. Arrow keys and PageUp/PageDown already turn pages; keys the system keeps to itself cannot be recorded.', 'Нажмите «Добавить клавишу» и физическую кнопку устройства (например, кнопку перелистывания e-ink); на каждое направление можно назначить несколько. Только для этого устройства. Стрелки и PageUp/PageDown уже работают; клавиши, которые система не передаёт приложению, записать нельзя.'],
    '复制': ['Copy', 'Копировать'],
    '划线': ['Underline', 'Подчеркнуть'],
    '取消划线': ['Remove underline', 'Убрать подчёркивание'],
    '查看段评': ['Paragraph comments', 'Комментарии к абзацу'],
    '段落操作': ['Paragraph actions', 'Действия с абзацем'],
    '已复制': ['Copied', 'Скопировано'],
    '复制失败': ['Copy failed', 'Не удалось скопировать'],
    '划线已达上限': ['Underline limit reached', 'Достигнут предел подчёркиваний'],
    '长按段落菜单': ['Long-press paragraph menu', 'Меню абзаца по долгому нажатию'],
    '长按一段（桌面右键）弹出复制、划线、查看段评。关闭时长按和右键保持系统原来的行为。': ['Long-press a paragraph (right-click on desktop) for Copy, Underline and Paragraph comments. When off, long-press and right-click keep the system behaviour.', 'Долгое нажатие на абзац (правый клик на компьютере) открывает «Копировать», «Подчеркнуть» и комментарии. Если выключено, долгое нажатие и правый клик работают как в системе.'],
  });

  const api = {
    STORAGE_KEY, TAP_ACTIONS, TAP_ACTION_LABELS, TAP_PRESETS, PAGE_TURN_STYLES, INFO_MODES, DISPLAY_MODES, HEADER_MODES, STATUS_STRIP_MODES,
    FONT_FAMILIES, FONT_FAMILY_CSS, TITLE_ALIGNS, TOOLBAR_OPTIONS, RANGES, DEFAULTS, I18N,
    normalize, normalizeTapZones, tapPresetId, setTapZone, load, save, tapActionFor, resolvePageTurn,
    clockText, bookProgress, formatInfoBar, formatHeader, headerReserve, infoReserve, typographyVars, layoutKey, displayPalette, clampNumber,
    UNDERLINE_KEY, UNDERLINE_LIMIT, normalizeUnderlines, isUnderlined, toggleUnderline, loadUnderlines, saveUnderlines,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    window.ReaderPrefs = api;
    window.FanqieI18n?.extend?.(I18N);
  }
})();
