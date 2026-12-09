/*
 * 本机备份与恢复（参考 fqapp 的思路：白名单、恢复前先预览、合并不覆盖）。
 *
 * 后端（backup.rs）负责书架、进度、阅读时长和设置，并对 localStorage 的键做最终白名单校验；
 * 这里只负责两件事：导出时收集 localStorage 里允许带走的键，恢复时把它们合并回去。
 *
 * 恢复顺序保证「要么全成、要么不动」：先写 localStorage 并记下旧值，再让后端合并落盘；
 * 后端失败就把 localStorage 换回旧值，后端自己写盘失败也会回滚内存状态。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FanqieBackup = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  // 必须和 backup.rs 的 LOCAL_EXACT_KEYS / LOCAL_PREFIX_KEYS 一致（有测试校对）。
  const EXACT_KEYS = [
    'fanqie.language',
    'fanqie.theme',
    'fanqie.readerFontSize',
    'fanqie.readerLineHeight',
    'fanqie.readerPageMode',
    'fanqie.readerAutoSpeed',
    'fanqie.readerContinuousScroll',
    'fanqie.readerParaBadges',
    'fanqie.paraCommentsEnabled',
    'fanqie.bookshelfCompact',
    'fanqie.localBookshelfView',
    'fanqie.officialBookshelfView',
    'fanqie.officialGroupSort',
    'fanqie.media.autoplay',
    'fanqie.mediaKinds',
    'fanqie.reader.prefs',
    'fanqie.reader.underlines',
    'fanqie.reader.replace',
    'fanqie.listen.progress',
  ];
  const PREFIX_KEYS = ['fanqie.searchHistory.', 'fanqie.comic.chapter.', 'fanqie.media.pos.'];

  // 偏好类的键：只在「恢复全部」时覆盖。其余是数据（划线、替换规则、搜索记录、
  // 漫画和短剧进度），总是合并，本机已有的优先。
  const SETTING_KEYS = new Set([
    'fanqie.language',
    'fanqie.theme',
    'fanqie.readerFontSize',
    'fanqie.readerLineHeight',
    'fanqie.readerPageMode',
    'fanqie.readerAutoSpeed',
    'fanqie.readerContinuousScroll',
    'fanqie.readerParaBadges',
    'fanqie.paraCommentsEnabled',
    'fanqie.bookshelfCompact',
    'fanqie.localBookshelfView',
    'fanqie.officialBookshelfView',
    'fanqie.officialGroupSort',
    'fanqie.media.autoplay',
    'fanqie.reader.prefs',
  ]);

  const MAX_BACKUP_BYTES = 16 * 1024 * 1024;
  const MAX_LOCAL_KEYS = 5000;
  const MAX_LOCAL_VALUE_BYTES = 2 * 1024 * 1024;

  function keyAllowed(key) {
    const text = String(key ?? '');
    if (!text || text.length > 256 || /[\u0000-\u001f\u007f]/.test(text)) return false;
    if (EXACT_KEYS.includes(text)) return true;
    return PREFIX_KEYS.some((prefix) => text.length > prefix.length && text.startsWith(prefix));
  }

  function isSettingKey(key) {
    return SETTING_KEYS.has(String(key ?? ''));
  }

  function storageKeys(storage) {
    const keys = [];
    try {
      const length = Number(storage?.length) || 0;
      for (let index = 0; index < length; index += 1) {
        const key = storage.key(index);
        if (key !== null && key !== undefined) keys.push(String(key));
      }
    } catch (_) {}
    return keys;
  }

  /** 收集可以带走的 localStorage 键值。 */
  function captureLocal(storage) {
    const out = {};
    let count = 0;
    for (const key of storageKeys(storage).sort()) {
      if (count >= MAX_LOCAL_KEYS || !keyAllowed(key)) continue;
      let value = null;
      try { value = storage.getItem(key); } catch (_) { value = null; }
      if (typeof value !== 'string' || value.length > MAX_LOCAL_VALUE_BYTES) continue;
      out[key] = value;
      count += 1;
    }
    return out;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /** 深合并：对象按键递归，数组取并集（本机在前），其余冲突以本机为准。 */
  function deepMerge(local, backup, depth = 0) {
    if (depth > 8) return local;
    if (Array.isArray(local) && Array.isArray(backup)) {
      const seen = new Set(local.map((item) => JSON.stringify(item)));
      const merged = local.slice();
      for (const item of backup) {
        const signature = JSON.stringify(item);
        if (!seen.has(signature)) {
          seen.add(signature);
          merged.push(item);
        }
      }
      return merged;
    }
    if (isPlainObject(local) && isPlainObject(backup)) {
      const merged = { ...local };
      for (const [key, value] of Object.entries(backup)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        merged[key] = Object.prototype.hasOwnProperty.call(local, key)
          ? deepMerge(local[key], value, depth + 1)
          : value;
      }
      return merged;
    }
    return local;
  }

  function mergeValue(localText, backupText) {
    if (typeof localText !== 'string') return backupText;
    let local;
    let backup;
    try {
      local = JSON.parse(localText);
      backup = JSON.parse(backupText);
    } catch (_) {
      return localText;
    }
    const bothArrays = Array.isArray(local) && Array.isArray(backup);
    if (!bothArrays && !(isPlainObject(local) && isPlainObject(backup))) return localText;
    const merged = JSON.stringify(deepMerge(local, backup));
    return merged.length <= MAX_LOCAL_VALUE_BYTES ? merged : localText;
  }

  /** 算出要写哪些键；不在白名单里的一律忽略（后端已经过滤过，这里再守一道）。 */
  function planLocalRestore(storage, entries, options = {}) {
    const writes = [];
    if (!isPlainObject(entries)) return writes;
    for (const [key, value] of Object.entries(entries)) {
      if (!keyAllowed(key) || typeof value !== 'string' || value.length > MAX_LOCAL_VALUE_BYTES) continue;
      let current = null;
      try { current = storage.getItem(key); } catch (_) { current = null; }
      let next;
      if (isSettingKey(key)) {
        if (!options.includeSettings) continue;
        next = value;
      } else {
        next = mergeValue(current, value);
      }
      if (next !== current) writes.push({ key, value: next, previous: current });
    }
    return writes;
  }

  /** 依次写入；任何一步失败都把已写的换回去。返回撤销函数。 */
  function applyLocalWrites(storage, writes) {
    const done = [];
    const undo = () => {
      for (const write of done.slice().reverse()) {
        try {
          if (write.previous === null || write.previous === undefined) storage.removeItem(write.key);
          else storage.setItem(write.key, write.previous);
        } catch (_) {}
      }
    };
    try {
      for (const write of writes) {
        storage.setItem(write.key, write.value);
        done.push(write);
      }
    } catch (error) {
      undo();
      throw error;
    }
    return undo;
  }

  function translate(text) {
    try {
      if (typeof root?.FanqieI18n?.t === 'function') return root.FanqieI18n.t(text);
    } catch (_) {}
    return text;
  }

  function currentLanguage() {
    try {
      return root?.FanqieI18n?.getLanguage?.() || 'zh';
    } catch (_) {
      return 'zh';
    }
  }

  function formatTime(ms) {
    const value = Number(ms) || 0;
    if (value <= 0) return '—';
    try {
      const locale = root?.FanqieI18n?.getLocale?.() || 'zh-CN';
      return new Date(value).toLocaleString(locale);
    } catch (_) {
      return new Date(value).toISOString();
    }
  }

  /** 预览文案：每行「标签：值」，标签单独翻译，数字不进词典。 */
  function summaryLines(summary, t = translate, language = currentLanguage()) {
    const s = summary || {};
    const colon = String(language || '').startsWith('zh') ? '：' : ': ';
    const line = (label, value) => `${t(label)}${colon}${value}`;
    const lines = [
      line('备份时间', formatTime(s.created_at)),
      line('书架', Number(s.bookshelf) || 0),
      line('本地书目', Number(s.local_books) || 0),
      line('阅读进度', Number(s.reading_progress) || 0),
      line('阅读位置', Number(s.reader_positions) || 0),
      line('阅读时长', Number(s.reading_time) || 0),
      line('本机数据', Number(s.local) || 0),
      line('设置', t(s.has_preferences ? '包含' : '不包含')),
    ];
    if (s.app_version) lines.splice(1, 0, line('应用版本', s.app_version));
    const skipped = s.skipped || {};
    if (Number(skipped.invalid) > 0) lines.push(line('无效记录（已跳过）', Number(skipped.invalid)));
    return lines;
  }

  // ------------------------------------------------------------------
  // 界面：用 app.js 的全局函数（api / showConfirm / showToast …），测试里可以注入替身。
  // ------------------------------------------------------------------

  function host(deps) {
    const pick = (name) => {
      if (deps && typeof deps[name] === 'function') return deps[name];
      if (typeof root?.[name] === 'function') return root[name];
      return null;
    };
    return {
      api: pick('api'),
      showConfirm: pick('showConfirm'),
      showToast: pick('showToast') || (() => {}),
      showErrorToast: pick('showErrorToast') || (() => {}),
      withUserAction: pick('withUserAction') || ((_message, action) => action()),
      chooseDirectory: pick('chooseDirectory'),
      saveDownloadPreferences: pick('saveDownloadPreferences'),
      reload: pick('reload') || (() => root?.location?.reload?.()),
      storage: deps?.storage || root?.localStorage,
      saveDir: deps?.saveDir ?? (() => {
        // app.js 的 `state` 是顶层 const，不在 window 上，只能按名字取。
        try {
          // eslint-disable-next-line no-undef
          return typeof state !== 'undefined' ? state?.settingsForm?.save_dir || '' : '';
        } catch (_) { return ''; }
      })(),
    };
  }

  async function exportBackup(deps) {
    const h = host(deps);
    if (!h.api) return null;
    try {
      if (h.saveDownloadPreferences) await h.saveDownloadPreferences();
      let saveDir = h.saveDir;
      if (h.chooseDirectory) {
        const selected = await h.chooseDirectory(saveDir, 'log');
        if (!selected?.selected || !selected.path) return null;
        saveDir = selected.path;
      }
      const local = captureLocal(h.storage);
      const result = await h.withUserAction('正在导出备份...', () => h.api('backup_export', { save_dir: saveDir, local }));
      if (result?.ok) h.showToast(`备份已导出，文件保存在：${result.path}`, 'success');
      return result;
    } catch (error) {
      h.showErrorToast(error, '导出备份失败', { keepDetail: true });
      return null;
    }
  }

  async function restoreFromText(content, deps) {
    const h = host(deps);
    if (!h.api || !h.showConfirm) return null;
    try {
      if (typeof content !== 'string' || !content) throw new Error('备份文件是空的');
      if (content.length > MAX_BACKUP_BYTES) throw new Error('备份文件超过 16 MiB，不是本应用导出的备份');
      const preview = await h.withUserAction('正在读取备份...', () => h.api('backup_preview', { content }));
      const lines = summaryLines(preview?.summary);
      lines.push('', translate('恢复是合并：本机已有的书和更新的进度会保留，不会删除任何内容。'));
      const choice = await h.showConfirm({
        title: '恢复备份',
        message: lines.join('\n'),
        confirmText: '恢复全部',
        cancelText: '取消',
        altConfirm: { text: '仅恢复书架和进度', tone: 'accent' },
      });
      if (choice === false || choice === null || choice === undefined) return null;
      const includeSettings = choice === true;
      // 用预览时后端校验过的同一份内容算本机写入；白名单在前后端各守一道。
      let entries = {};
      try { entries = (JSON.parse(content) || {}).data?.local || {}; } catch (_) { entries = {}; }
      const writes = planLocalRestore(h.storage, entries, { includeSettings });
      let undo = () => {};
      try {
        undo = applyLocalWrites(h.storage, writes);
      } catch (_) {
        throw new Error('本机存储空间不足，已取消恢复，现有数据未改动');
      }
      let result;
      try {
        result = await h.withUserAction('正在恢复备份...', () => h.api('backup_restore', { content, include_settings: includeSettings }));
        if (!result?.ok) throw new Error('恢复备份失败');
      } catch (error) {
        undo();
        throw error;
      }
      h.showToast('备份已恢复，即将重新载入', 'success');
      // 语言、主题、阅读器偏好都在启动时读取，重新载入最稳妥。
      setTimeout(() => h.reload(), 1200);
      return result;
    } catch (error) {
      h.showErrorToast(error, '恢复备份失败', { keepDetail: true });
      return null;
    }
  }

  async function restoreFromFile(file, deps) {
    const h = host(deps);
    if (!file) return null;
    if (Number(file.size) > MAX_BACKUP_BYTES) {
      h.showErrorToast(new Error('备份文件超过 16 MiB，不是本应用导出的备份'), '恢复备份失败', { keepDetail: true });
      return null;
    }
    let content = '';
    try {
      content = await file.text();
    } catch (error) {
      h.showErrorToast(error, '读取备份文件失败', { keepDetail: true });
      return null;
    }
    return restoreFromText(content, deps);
  }

  function attach() {
    const doc = root?.document;
    if (!doc) return;
    const exportButton = doc.getElementById('settingsBackupExportButton');
    const importButton = doc.getElementById('settingsBackupImportButton');
    const input = doc.getElementById('settingsBackupFileInput');
    if (exportButton && !exportButton.dataset.backupBound) {
      exportButton.dataset.backupBound = '1';
      exportButton.addEventListener('click', () => { void exportBackup(); });
    }
    if (importButton && input && !importButton.dataset.backupBound) {
      importButton.dataset.backupBound = '1';
      importButton.addEventListener('click', () => {
        input.value = '';
        input.click();
      });
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        input.value = '';
        void restoreFromFile(file);
      });
    }
  }

  if (root?.document) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  }

  return {
    EXACT_KEYS,
    PREFIX_KEYS,
    SETTING_KEYS,
    MAX_BACKUP_BYTES,
    keyAllowed,
    isSettingKey,
    captureLocal,
    deepMerge,
    mergeValue,
    planLocalRestore,
    applyLocalWrites,
    summaryLines,
    exportBackup,
    restoreFromText,
    restoreFromFile,
  };
});
