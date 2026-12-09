// 最近搜索：给小说 / 短剧 / 漫画三个搜索框各挂一份本机搜索记录。
//
// 用原生 <datalist> 做下拉候选：聚焦或输入时由系统控件列出最近的关键词，
// 不需要自绘弹层，也不用改 app.js / media.js 里的搜索流程——这里只在表单
// 提交时把关键词记下来，搜索本身照旧由原来的 submit 处理函数执行。
// 记录只存在本机 localStorage，不上传；设置页「搜索记录」可一键清除。
(function initSearchHistory(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FanqieSearchHistory = api;
})(typeof window !== 'undefined' ? window : null, (root) => {
  const STORAGE_PREFIX = 'fanqie.searchHistory.';
  // 默认每个搜索框保留 10 条；设置页「高级」可改成 5 / 10 / 20 / 30 条。
  const MAX_ENTRIES = 10;
  const MAX_STORED = 30;
  const MAX_LENGTH = 60;
  // 三个搜索框：表单 id、输入框 id、记录分组。
  const SCOPES = [
    { scope: 'novel', form: 'searchForm', input: 'searchKeywordInput' },
    { scope: 'drama', form: 'dramaSearchForm', input: 'dramaSearchInput' },
    { scope: 'comic', form: 'comicSearchForm', input: 'comicSearchInput' },
  ];

  function storage() {
    try {
      return root?.localStorage || null;
    } catch (_) {
      return null;
    }
  }

  // 只记“像关键词”的输入：空白、超长、带链接的分享文本都不记，
  // 免得下拉里出现一整段分享口令。
  function normalizeKeyword(value) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > MAX_LENGTH) return '';
    if (/:\/\/|www\./i.test(text)) return '';
    return text;
  }

  // 设置页里的「记录搜索记录」和「保留条数」。没有设置模块（单独测试）时按默认值。
  function prefs() {
    const vm = root?.LocalBackendViewModel;
    if (typeof vm?.loadExtraPrefs === 'function') return vm.loadExtraPrefs(storage());
    return { search_history_enabled: true, search_history_limit: MAX_ENTRIES };
  }

  function limit() {
    const value = Number(prefs().search_history_limit);
    return Number.isInteger(value) && value > 0 ? Math.min(MAX_STORED, value) : MAX_ENTRIES;
  }

  function enabled() {
    return prefs().search_history_enabled !== false;
  }

  function read(scope) {
    const store = storage();
    if (!store) return [];
    try {
      const parsed = JSON.parse(store.getItem(STORAGE_PREFIX + scope) || '[]');
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      const out = [];
      for (const item of parsed) {
        const keyword = normalizeKeyword(item);
        if (!keyword || seen.has(keyword)) continue;
        seen.add(keyword);
        out.push(keyword);
        if (out.length >= MAX_STORED) break;
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  function write(scope, list) {
    const store = storage();
    if (!store) return;
    try {
      if (list.length) store.setItem(STORAGE_PREFIX + scope, JSON.stringify(list));
      else store.removeItem(STORAGE_PREFIX + scope);
    } catch (_) {
      // 存储已满或被禁用：本次不记，不影响搜索。
    }
  }

  // 新关键词放最前，重复的挪到最前，最多保留 max 条（默认 MAX_ENTRIES）。
  function addEntry(list, value, max = MAX_ENTRIES) {
    const cap = Number.isInteger(max) && max > 0 ? max : MAX_ENTRIES;
    const keyword = normalizeKeyword(value);
    if (!keyword) return list.slice(0, cap);
    return [keyword, ...list.filter((item) => item !== keyword)].slice(0, cap);
  }

  // 关掉「记录搜索记录」后不再写入，已有记录原样留着，可在设置页清除。
  function record(scope, value) {
    if (!enabled()) return read(scope);
    const next = addEntry(read(scope), value, limit());
    write(scope, next);
    render(scope);
    return next;
  }

  function clear() {
    for (const { scope } of SCOPES) {
      write(scope, []);
      render(scope);
    }
  }

  // 下拉候选里显示的记录：关掉记录时不显示，条数按设置截断。
  function visible(scope) {
    return enabled() ? read(scope).slice(0, limit()) : [];
  }

  function refresh() {
    for (const { scope } of SCOPES) render(scope);
    updateClearButton();
  }

  function count() {
    return SCOPES.reduce((total, { scope }) => total + read(scope).length, 0);
  }

  function listId(scope) {
    return `searchHistoryList-${scope}`;
  }

  function render(scope) {
    const doc = root?.document;
    const list = doc?.getElementById(listId(scope));
    if (!list) return;
    list.replaceChildren(...visible(scope).map((keyword) => {
      const option = doc.createElement('option');
      option.value = keyword;
      return option;
    }));
    updateClearButton();
  }

  function updateClearButton() {
    const doc = root?.document;
    const button = doc?.getElementById('settingsClearSearchHistoryButton');
    if (button) button.disabled = count() === 0;
  }

  function translate(text) {
    try {
      if (typeof root?.translateUiText === 'function') return root.translateUiText(text);
      if (typeof root?.FanqieI18n?.t === 'function') return root.FanqieI18n.t(text);
    } catch (_) {}
    return text;
  }

  function attach() {
    const doc = root?.document;
    if (!doc) return;
    for (const { scope, form, input } of SCOPES) {
      const formEl = doc.getElementById(form);
      const inputEl = doc.getElementById(input);
      if (!formEl || !inputEl || inputEl.dataset.searchHistory) continue;
      inputEl.dataset.searchHistory = scope;
      const list = doc.createElement('datalist');
      list.id = listId(scope);
      formEl.appendChild(list);
      inputEl.setAttribute('list', list.id);
      // 捕获阶段读取：原 submit 处理函数可能会改写或清空输入框。
      formEl.addEventListener('submit', () => record(scope, inputEl.value), true);
      render(scope);
    }
    const button = doc.getElementById('settingsClearSearchHistoryButton');
    if (button && !button.dataset.searchHistoryBound) {
      button.dataset.searchHistoryBound = '1';
      button.addEventListener('click', () => {
        clear();
        const status = doc.getElementById('settingsSearchHistoryStatus');
        if (status) status.textContent = translate('搜索记录已清除');
      });
    }
    updateClearButton();
  }

  if (root?.document) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  }

  return {
    MAX_ENTRIES,
    MAX_STORED,
    MAX_LENGTH,
    SCOPES,
    normalizeKeyword,
    addEntry,
    read,
    record,
    visible,
    refresh,
    clear,
    count,
    attach,
  };
});
