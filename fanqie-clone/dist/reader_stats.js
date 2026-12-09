// 阅读统计：累计时长、16 周热力图、最近读过、每日记录。
// 数据来自后端状态快照：reading_time（每本书累计）和 reading_daily（按本地日期记的秒数，
// 最多 400 天、每天最多 50 本书）。思路参考 fqapp 的统计页，代码从头写。
(() => {
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const HEATMAP_WEEKS = 16;
  const RECENT_LIMIT = 10;
  const LOG_LIMIT = 30;
  const DAY_MS = 24 * 60 * 60 * 1000;
  // 热力图分档（分钟）：0、不到 15、不到 30、不到 60、60 及以上。
  const LEVEL_MINUTES = [15, 30, 60];

  const pad = (value) => String(value).padStart(2, '0');

  function dateKey(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  // 用本地正午构造日期，跨夏令时加减天数也不会落到前一天。
  function parseDayKey(key) {
    if (typeof key !== 'string' || !DAY_RE.test(key)) return null;
    const [year, month, day] = key.split('-').map(Number);
    const date = new Date(year, month - 1, day, 12);
    return dateKey(date) === key ? date : null;
  }

  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
  }

  const seconds = (value) => {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number > 0 ? number : 0;
  };

  // 清理后端给的 reading_daily：去掉坏日期、坏数值，没有数据的旧快照得到空对象。
  function normalizeDaily(raw) {
    const daily = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return daily;
    for (const [day, entry] of Object.entries(raw)) {
      if (!parseDayKey(day) || !entry || typeof entry !== 'object') continue;
      const books = {};
      if (entry.books && typeof entry.books === 'object' && !Array.isArray(entry.books)) {
        for (const [bookId, value] of Object.entries(entry.books)) {
          const amount = seconds(value);
          if (bookId && amount) books[bookId] = amount;
        }
      }
      const total = seconds(entry.seconds);
      if (total || Object.keys(books).length) daily[day] = { seconds: total, books };
    }
    return daily;
  }

  function levelFor(value) {
    const amount = seconds(value);
    if (!amount) return 0;
    const minutes = amount / 60;
    const index = LEVEL_MINUTES.findIndex((limit) => minutes < limit);
    return index < 0 ? 4 : index + 1;
  }

  // 汇总：累计用每本书的本机累计时长（包括有按天记录之前读的），其余按天算。
  function summarize(rawDaily, readingTime, today = new Date()) {
    const daily = normalizeDaily(rawDaily);
    let total = 0;
    if (readingTime && typeof readingTime === 'object') {
      for (const value of Object.values(readingTime)) total += seconds(value?.total_seconds);
    }
    const todayKey = dateKey(today);
    let week = 0;
    for (let offset = 0; offset < 7; offset += 1) week += daily[dateKey(addDays(today, -offset))]?.seconds || 0;
    const activeDays = Object.values(daily).filter((entry) => entry.seconds > 0).length;
    // 连续天数：今天还没读不算断，从昨天往前数。
    let streak = 0;
    let cursor = daily[todayKey]?.seconds ? today : addDays(today, -1);
    while (daily[dateKey(cursor)]?.seconds) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return { totalSeconds: total, todaySeconds: daily[todayKey]?.seconds || 0, weekSeconds: week, activeDays, streak };
  }

  // 热力图：按周排列，每列一周（周一到周日），最后一列包含今天；今天之后的格子为 null。
  function heatmap(rawDaily, today = new Date(), weeks = HEATMAP_WEEKS) {
    const daily = normalizeDaily(rawDaily);
    const weekday = (today.getDay() + 6) % 7; // 周一为 0
    const start = addDays(today, -weekday - (weeks - 1) * 7);
    const todayKey = dateKey(today);
    const columns = [];
    let future = false;
    for (let week = 0; week < weeks; week += 1) {
      const cells = [];
      for (let day = 0; day < 7; day += 1) {
        const date = addDays(start, week * 7 + day);
        const key = dateKey(date);
        if (future) {
          cells.push(null);
          continue;
        }
        const amount = daily[key]?.seconds || 0;
        cells.push({ date: key, seconds: amount, level: levelFor(amount) });
        if (key === todayKey) future = true;
      }
      columns.push(cells);
    }
    return columns;
  }

  // 最近读过：按每本书最后一次计时的时间倒序；没有累计记录的书从按天记录里补。
  function recentBooks(readingTime, rawDaily, limit = RECENT_LIMIT) {
    const daily = normalizeDaily(rawDaily);
    const books = new Map();
    if (readingTime && typeof readingTime === 'object') {
      for (const [bookId, value] of Object.entries(readingTime)) {
        const total = seconds(value?.total_seconds);
        if (!bookId || !total) continue;
        const updated = Number(value?.updated_at) || 0;
        books.set(bookId, { bookId, totalSeconds: total, lastReadAt: updated > 0 ? updated * 1000 : 0, lastDay: '' });
      }
    }
    for (const day of Object.keys(daily).sort()) {
      for (const [bookId, amount] of Object.entries(daily[day].books)) {
        const entry = books.get(bookId) || { bookId, totalSeconds: 0, lastReadAt: 0, lastDay: '' };
        entry.lastDay = day;
        if (!readingTime?.[bookId]) entry.totalSeconds += amount;
        books.set(bookId, entry);
      }
    }
    const sortKey = (entry) => entry.lastReadAt || (parseDayKey(entry.lastDay)?.getTime() ?? 0);
    return [...books.values()]
      .sort((a, b) => sortKey(b) - sortKey(a) || b.totalSeconds - a.totalSeconds || a.bookId.localeCompare(b.bookId))
      .slice(0, limit);
  }

  // 每日记录：有阅读的日子倒序，每天里的书按时长倒序。
  function dailyLog(rawDaily, limit = LOG_LIMIT) {
    const daily = normalizeDaily(rawDaily);
    return Object.keys(daily)
      .filter((day) => daily[day].seconds > 0)
      .sort()
      .reverse()
      .slice(0, limit)
      .map((day) => ({
        date: day,
        seconds: daily[day].seconds,
        books: Object.entries(daily[day].books)
          .map(([bookId, amount]) => ({ bookId, seconds: amount }))
          .sort((a, b) => b.seconds - a.seconds || a.bookId.localeCompare(b.bookId)),
      }));
  }

  // 和 app.js 的 formatReadingDuration 同一套中文格式，i18n 会把“小时/分/秒”翻成英俄文。
  function formatDuration(value) {
    const total = seconds(value);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (hours > 0) return `${hours} 小时 ${minutes} 分`;
    if (minutes > 0) return `${minutes} 分 ${total % 60} 秒`;
    return `${total % 60} 秒`;
  }

  // 书名从书架、官方书架、下载历史、离线书里找，找不到就显示书籍 ID。
  function bookName(appState, bookId) {
    const same = (entry) => entry && String(entry.book_id || '') === bookId;
    const nameOf = (entry) => String(entry?.book_name || entry?.title || '').trim();
    const candidates = [
      same(appState?.currentDetail) ? nameOf(appState.currentDetail) : '',
      nameOf((appState?.bookshelf || []).find?.(same)),
      nameOf((appState?.officialBookshelf?.items || []).find?.(same)),
      nameOf((appState?.history?.items || []).find?.(same)),
      nameOf(appState?.offlineBooks?.[bookId]),
    ];
    return candidates.find(Boolean) || '';
  }

  const I18N = Object.freeze({
    '阅读统计': ['Reading stats', 'Статистика чтения'],
    '查看阅读统计': ['View reading stats', 'Открыть статистику чтения'],
    '显示阅读统计': ['Show reading stats', 'Показывать статистику чтения'],
    '默认打开。可以查看累计时长、热力图、最近读过和每日记录，只统计本机。': ['On by default. View total time, a heatmap, recent books and a daily log. Counts this device only.', 'По умолчанию включено. Можно смотреть общее время, тепловую карту, недавние книги и журнал по дням. Только это устройство.'],
    '累计阅读': ['Total reading', 'Всего'],
    '今天': ['Today', 'Сегодня'],
    '最近 7 天': ['Last 7 days', 'За 7 дней'],
    '阅读天数': ['Days read', 'Дней чтения'],
    '连续阅读': ['Streak', 'Серия'],
    '最近 16 周': ['Last 16 weeks', 'Последние 16 недель'],
    '少': ['Less', 'Меньше'],
    '多': ['More', 'Больше'],
    '最近读过': ['Recently read', 'Недавно читали'],
    '每日记录': ['Daily log', 'По дням'],
    '还没有阅读记录': ['No reading recorded yet', 'Записей о чтении пока нет'],
    '按天记录从这个版本开始，累计阅读包括之前读的时间。': ['Daily records start with this version; the total includes earlier reading.', 'Записи по дням ведутся с этой версии; общее время включает прежнее чтение.'],
    '未知书籍': ['Unknown book', 'Неизвестная книга'],
    '关闭': ['Close', 'Закрыть'],
    '阅读热力图': ['Reading heatmap', 'Тепловая карта чтения'],
  });

  const api = {
    HEATMAP_WEEKS, RECENT_LIMIT, LOG_LIMIT, LEVEL_MINUTES, I18N,
    dateKey, parseDayKey, addDays, normalizeDaily, levelFor, summarize, heatmap, recentBooks, dailyLog, formatDuration, bookName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  window.FanqieI18n?.extend?.(I18N);
  const t = (text) => window.FanqieI18n?.t?.(text) ?? text;
  const ui = (text) => (typeof window.translateUiText === 'function' ? window.translateUiText(text) : t(text));
  const appState = () => { try { return typeof state !== 'undefined' ? state : null; } catch (_) { return null; } };
  const escapeText = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const duration = (value) => ui(formatDuration(value));
  const nameFor = (bookId) => bookName(appState(), bookId) || `${t('未知书籍')} · ${bookId.slice(0, 14)}`;

  function render(body) {
    const current = appState() || {};
    const daily = current.readingDaily || {};
    const readingTime = current.readingTime || {};
    const now = new Date();
    const stats = summarize(daily, readingTime, now);
    const grid = heatmap(daily, now);
    const recent = recentBooks(readingTime, daily);
    const log = dailyLog(daily);
    const card = (label, value) => `<div class="rs-card"><span class="rs-card-label">${escapeText(t(label))}</span><strong class="rs-card-value">${escapeText(value)}</strong></div>`;
    const cells = grid.map((column) => `<div class="rs-heat-col">${column.map((cell) => (cell
      ? `<span class="rs-heat-cell" data-level="${cell.level}" title="${escapeText(`${cell.date} · ${duration(cell.seconds)}`)}"></span>`
      : '<span class="rs-heat-cell rs-heat-empty"></span>')).join('')}</div>`).join('');
    const legend = [0, 1, 2, 3, 4].map((level) => `<span class="rs-heat-cell" data-level="${level}"></span>`).join('');
    const empty = `<p class="settings-hint">${escapeText(t('还没有阅读记录'))}</p>`;
    body.innerHTML = `
      <div class="rs-cards">
        ${card('累计阅读', duration(stats.totalSeconds))}
        ${card('今天', duration(stats.todaySeconds))}
        ${card('最近 7 天', duration(stats.weekSeconds))}
        ${card('阅读天数', String(stats.activeDays))}
        ${card('连续阅读', String(stats.streak))}
      </div>
      <section class="rs-section">
        <h3 class="field-label">${escapeText(t('最近 16 周'))}</h3>
        <div class="rs-heatmap" role="img" aria-label="${escapeText(t('阅读热力图'))}">${cells}</div>
        <div class="rs-heat-legend" aria-hidden="true"><span>${escapeText(t('少'))}</span>${legend}<span>${escapeText(t('多'))}</span></div>
        <p class="settings-hint">${escapeText(t('按天记录从这个版本开始，累计阅读包括之前读的时间。'))}</p>
      </section>
      <section class="rs-section">
        <h3 class="field-label">${escapeText(t('最近读过'))}</h3>
        ${recent.length ? `<ol class="rs-list">${recent.map((entry) => `<li class="rs-row"><span class="rs-row-name">${escapeText(nameFor(entry.bookId))}</span><span class="rs-row-meta">${escapeText(duration(entry.totalSeconds))}${entry.lastReadAt ? ` · ${escapeText(dateKey(new Date(entry.lastReadAt)))}` : entry.lastDay ? ` · ${escapeText(entry.lastDay)}` : ''}</span></li>`).join('')}</ol>` : empty}
      </section>
      <section class="rs-section">
        <h3 class="field-label">${escapeText(t('每日记录'))}</h3>
        ${log.length ? `<ol class="rs-list">${log.map((day) => `<li class="rs-day"><div class="rs-row"><span class="rs-row-name">${escapeText(day.date)}</span><span class="rs-row-meta">${escapeText(duration(day.seconds))}</span></div>${day.books.length ? `<ul class="rs-day-books">${day.books.map((book) => `<li><span>${escapeText(nameFor(book.bookId))}</span><span>${escapeText(duration(book.seconds))}</span></li>`).join('')}</ul>` : ''}</li>`).join('')}</ol>` : empty}
      </section>`;
  }

  let dialog = null;
  let returnFocus = null;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.className = 'dialog-overlay hidden rx-dialog-overlay rs-dialog-overlay';
    dialog.id = 'readerStatsOverlay';
    dialog.setAttribute('aria-hidden', 'true');
    dialog.innerHTML = `<section class="dialog-card panel-shell rx-dialog rs-dialog" role="dialog" aria-modal="true" aria-label="${escapeText(t('阅读统计'))}">
      <div class="rx-dialog-head"><h2 class="section-title">${escapeText(t('阅读统计'))}</h2><button class="ghost-button" type="button" data-rs-close>${escapeText(t('关闭'))}</button></div>
      <div class="rx-dialog-body rs-body"></div></section>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest?.('[data-rs-close]')) close();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    });
    return dialog;
  }

  function open(trigger) {
    const node = ensureDialog();
    returnFocus = trigger || document.activeElement;
    render(node.querySelector('.rs-body'));
    // 从阅读器里的“阅读设置”对话框打开时要叠在它上面：每次都移到 body 末尾。
    document.body.appendChild(node);
    node.classList.remove('hidden');
    node.setAttribute('aria-hidden', 'false');
    node.querySelector('[data-rs-close]')?.focus();
  }

  function close() {
    if (!dialog || dialog.classList.contains('hidden')) return;
    dialog.classList.add('hidden');
    dialog.setAttribute('aria-hidden', 'true');
    returnFocus?.focus?.();
  }

  api.open = open;
  api.close = close;
  api.render = render;
  window.ReaderStats = api;

  // 入口放在阅读设置面板里（设置 → 阅读，和阅读器底栏的“阅读设置”是同一个面板）。
  // 阅读统计是新功能，默认关闭：开关只存在本机，打开后才显示“查看阅读统计”按钮。
  // 后端按天记录阅读时长不受开关影响，所以打开后能看到之前的记录。
  // 2026-11 起默认打开：开关只决定显不显示“查看阅读统计”入口，时长不管开关都会记在本机。
  // '1' 开、'0' 关，没设置过按默认。
  const ENABLED_KEY = 'readerStatsEnabled';
  const ENABLED_DEFAULT = true;
  const enabled = () => {
    try {
      const value = window.localStorage.getItem(ENABLED_KEY);
      if (value === '1') return true;
      if (value === '0') return false;
    } catch (_) { /* 存储不可用时按默认 */ }
    return ENABLED_DEFAULT;
  };
  const setEnabled = (value) => {
    try {
      window.localStorage.setItem(ENABLED_KEY, value ? '1' : '0');
    } catch (_) { /* 存储不可用时只在本次生效 */ }
  };
  api.enabled = enabled;
  const syncHost = (host) => {
    const on = enabled();
    const input = host.querySelector('[data-rs-enable]');
    if (input) input.checked = on;
    host.querySelector('[data-rs-actions]')?.classList.toggle('hidden', !on);
    if (!on) close();
  };

  window.ReaderExtras?.addSection?.({
    id: 'stats',
    html: () => `
      <span class="field-label">阅读统计</span>
      <label class="switch-row"><input type="checkbox" data-rs-enable><span>显示阅读统计</span></label>
      <div class="settings-hint">默认打开。可以查看累计时长、热力图、最近读过和每日记录，只统计本机。</div>
      <div class="settings-actions hidden" data-rs-actions><button class="ghost-button" type="button" data-rs-open aria-haspopup="dialog">查看阅读统计</button></div>`,
    bind(host) {
      syncHost(host);
      host.querySelector('[data-rs-enable]')?.addEventListener('change', (event) => {
        setEnabled(event.currentTarget.checked);
        syncHost(host);
      });
      host.querySelector('[data-rs-open]')?.addEventListener('click', (event) => {
        if (enabled()) open(event.currentTarget);
      });
    },
    render(host) {
      syncHost(host);
    },
  });
})();
