// 新功能提示：升级后第一次打开时，告诉用户这个版本新加了什么、在哪里打开。
//
// - 每份提示有自己的 id，只出现一次；关掉以后记下这个 id。
// - 第一次安装的用户不出现：没有任何使用痕迹时只记下 id，不弹。
// - “以后不再提示”会关掉以后所有版本的提示。
// 发新版加了值得一提的功能时，换一个新的 NOTES.id，并改写 items。
(function initWhatsNew(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FanqieWhatsNew = api;
})(typeof window !== 'undefined' ? window : null, () => {
  const SEEN_KEY = 'fanqie.whats_new.seen';
  const DISABLED_KEY = 'fanqie.whats_new.disabled';

  // #457 本地字体、#458 书架页云端备份 / 恢复快捷按钮。
  const NOTES = Object.freeze({
    id: '2026.11-next-official-features-14',
    title: '这个版本新加了这些',
    items: Object.freeze([
      '阅读设置里多了“本地字体…”：可以导入本机的 TTF、OTF、TTC、WOFF、WOFF2 字体文件（单个最多 32 MiB），只用于阅读器正文，不用登录。',
      '书架标题旁可以放“云端备份”“云端恢复”按钮：在“设置 → 系统 → 备份与恢复 → WebDAV”的“书架页快捷按钮”里打开，默认不显示；恢复前一样会先显示云端备份的内容，确认后才合并。',
    ]),
  });


  // 启动时就记下本地存储里已有的键：等到 bootstrap 结束时，第一次安装的程序也可能已经写了几个。
  const STARTUP_KEYS = (() => {
    try {
      const storage = typeof window !== 'undefined' ? window.localStorage : null;
      if (!storage) return null;
      return Array.from({ length: storage.length }, (_, index) => storage.key(index));
    } catch (_) {
      return null;
    }
  })();

  function storageKeys(storage) {
    if (STARTUP_KEYS && typeof window !== 'undefined' && storage === window.localStorage) return STARTUP_KEYS;
    const keys = [];
    try {
      for (let index = 0; index < (storage?.length || 0); index += 1) keys.push(storage.key(index));
    } catch (_) { /* 忽略 */ }
    return keys;
  }

  function read(storage, key) {
    try { return storage?.getItem(key) ?? null; } catch (_) { return null; }
  }

  function write(storage, key, value) {
    try { storage?.setItem(key, value); } catch (_) { /* 存储不可用时忽略 */ }
  }

  // 有没有用过的痕迹：本地存过界面偏好，或者后端有下载记录、书架、阅读进度。
  function hasPriorUse(storage, appState = {}) {
    const keys = storageKeys(storage);
    if (keys.some((key) => key && key !== SEEN_KEY && key !== DISABLED_KEY)) return true;
    const count = (value) => (Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0);
    const history = appState.history || {};
    return count(appState.bookshelf) > 0
      || count(appState.readingProgress) > 0
      || count(appState.readerPositions) > 0
      || count(history.items) > 0
      || Number(history.summary?.total || 0) > 0
      || count(appState.jobs) > 0;
  }

  // 返回要展示的提示，或 null。不展示的第一次安装会顺手记下 id。
  function pending(storage, appState, notes = NOTES) {
    if (!notes?.id || !notes.items?.length) return null;
    if (read(storage, DISABLED_KEY) === '1') return null;
    const seen = read(storage, SEEN_KEY);
    if (seen === notes.id) return null;
    if (seen === null && !hasPriorUse(storage, appState)) {
      write(storage, SEEN_KEY, notes.id);
      return null;
    }
    return notes;
  }

  function markSeen(storage, notes = NOTES, { disable = false } = {}) {
    write(storage, SEEN_KEY, notes.id);
    if (disable) write(storage, DISABLED_KEY, '1');
  }

  function message(notes, translate = (text) => text) {
    return notes.items.map((item) => `• ${translate(item)}`).join('\n');
  }

  return { NOTES, SEEN_KEY, DISABLED_KEY, hasPriorUse, pending, markSeen, message };
});
