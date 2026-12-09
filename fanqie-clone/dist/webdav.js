/*
 * WebDAV 云端备份（参考 #414，设置 → 系统 → 备份与恢复，默认关闭）。
 *
 * 只连用户自己填的服务器，项目不经手任何数据。远端读写和配置加密都在后端 webdav.rs，
 * 这里只管设置页和触发时机：
 *
 * - 备份内容和「导出备份」同一份：localStorage 用 backup.js 的 captureLocal 收集。
 * - 恢复：下载云端那份，交给 backup.js 的 restoreFromText，和「从文件恢复」完全一样
 *   先预览再合并；恢复成功后告诉后端这台设备已经和云端对上。
 * - 自动备份：切到后台（visibilitychange）和退出（pagehide）时触发；后端在内容没变、
 *   这台设备还没手动备份或恢复过时跳过，这里只再加一道间隔，免得来回切应用时反复打包。
 * - 书架快捷按钮（#458，默认不显示）：在设置里选了之后，书架标题旁出现「云端备份」
 *   「云端恢复」，用的是已保存的设置，和设置页的「立即备份」「从云端恢复」走同一条路。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FanqieWebDav = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  /** 两次自动备份之间至少隔多久（毫秒）。 */
  const AUTO_BACKUP_MIN_INTERVAL_MS = 30 * 1000;

  const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    url: '',
    username: '',
    has_password: false,
    folder: 'FanqieNovelDownloader',
    auto_backup: false,
    upload_novels: false,
    shelf_buttons: '',
    linked: false,
    last_backup_at: '',
    last_novel_sync_at: '',
    last_error: '',
  });

  const runtime = {
    config: { ...DEFAULT_CONFIG },
    loaded: false,
    autoInFlight: false,
    lastAutoAt: 0,
    saveChain: Promise.resolve(),
  };

  function translate(text) {
    try {
      if (typeof root?.FanqieI18n?.t === 'function') return root.FanqieI18n.t(text);
    } catch (_) {}
    return text;
  }

  function fill(template, values) {
    let text = String(template);
    for (const [key, value] of Object.entries(values || {})) {
      text = text.split(`{${key}}`).join(String(value));
    }
    return text;
  }

  function normalizeConfig(value) {
    const source = value && typeof value === 'object' ? value : {};
    const config = { ...DEFAULT_CONFIG };
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (!(key in source)) continue;
      config[key] = typeof DEFAULT_CONFIG[key] === 'boolean' ? Boolean(source[key]) : String(source[key] ?? '');
    }
    return config;
  }

  function formatTime(value) {
    const text = String(value || '');
    if (!text) return '';
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    try {
      const locale = root?.FanqieI18n?.getLocale?.() || 'zh-CN';
      return date.toLocaleString(locale);
    } catch (_) {
      return date.toISOString();
    }
  }

  /** 设置页状态行：上次备份、自动备份为什么还没生效、上次出错。返回已翻译的行。 */
  function statusLines(value, t = translate, format = formatTime) {
    const config = normalizeConfig(value);
    if (!config.enabled) return [];
    const lines = [];
    if (!config.url) {
      lines.push(t('请先填写服务器地址'));
      return lines;
    }
    lines.push(config.last_backup_at
      ? fill(t('上次备份：{time}'), { time: format(config.last_backup_at) })
      : t('还没有备份过'));
    if (config.auto_backup && !config.linked) {
      lines.push(t('这台设备还没点过“立即备份”或“从云端恢复”，自动备份暂不生效'));
    }
    if (config.last_novel_sync_at) {
      lines.push(fill(t('上次上传小说：{time}'), { time: format(config.last_novel_sync_at) }));
    }
    if (config.last_error) {
      lines.push(fill(t('上次出错：{error}'), { error: t(config.last_error) }));
    }
    return lines;
  }

  /** 书架快捷按钮显示哪几个：WebDAV 打开且填了地址时才按设置显示，默认都不显示。 */
  function shelfButtons(value) {
    const config = normalizeConfig(value);
    const mode = config.shelf_buttons;
    const active = config.enabled && Boolean(config.url) && (mode === 'backup' || mode === 'both');
    return { backup: active, restore: active && mode === 'both' };
  }

  /** 从表单取值拼保存用的 payload：密码框留空表示不改。 */
  function formPayload(values) {
    const source = values || {};
    const payload = {
      url: String(source.url ?? '').trim(),
      username: String(source.username ?? '').trim(),
      folder: String(source.folder ?? '').trim(),
    };
    const password = String(source.password ?? '');
    if (password) payload.password = password;
    for (const key of ['enabled', 'auto_backup', 'upload_novels']) {
      if (typeof source[key] === 'boolean') payload[key] = source[key];
    }
    return payload;
  }

  /** 自动备份要不要现在发：开关都开着、填了地址、这台设备已对上、离上次够久。 */
  function shouldAutoBackup(value, now, lastAt, inFlight = false) {
    const config = normalizeConfig(value);
    if (inFlight) return false;
    if (!config.enabled || !config.auto_backup || !config.linked || !config.url) return false;
    return !(Number(lastAt) > 0 && Number(now) - Number(lastAt) < AUTO_BACKUP_MIN_INTERVAL_MS);
  }

  /** 「上传已下载的小说」的结果提示。 */
  function novelReportText(report, t = translate) {
    const r = report || {};
    const count = (key) => Math.max(0, Number(r[key]) || 0);
    const parts = [fill(t('已上传 {n} 个'), { n: count('uploaded') })];
    if (count('unchanged') > 0) parts.push(fill(t('未变 {n} 个'), { n: count('unchanged') }));
    if (count('failed') > 0) parts.push(fill(t('失败 {n} 个'), { n: count('failed') }));
    if (count('missing') > 0) parts.push(fill(t('本机已不在 {n} 个'), { n: count('missing') }));
    if (count('too_large') > 0) parts.push(fill(t('太大跳过 {n} 个'), { n: count('too_large') }));
    if (count('unsupported') > 0) parts.push(fill(t('授权目录里的文件无法上传 {n} 个'), { n: count('unsupported') }));
    const separator = String(root?.FanqieI18n?.getLanguage?.() || 'zh-CN').startsWith('zh') ? '，' : ', ';
    return parts.join(separator);
  }

  // ------------------------------------------------------------------
  // 和 app.js / backup.js 打交道：用全局函数，测试里可以注入替身。
  // ------------------------------------------------------------------

  function host(deps) {
    const pick = (name) => {
      if (deps && typeof deps[name] === 'function') return deps[name];
      if (typeof root?.[name] === 'function') return root[name];
      return null;
    };
    return {
      api: pick('api'),
      showToast: pick('showToast') || (() => {}),
      showErrorToast: pick('showErrorToast') || (() => {}),
      withUserAction: pick('withUserAction') || ((_message, action) => action()),
      backup: deps?.backup || root?.FanqieBackup || null,
      storage: deps?.storage || root?.localStorage,
      document: deps?.document || root?.document || null,
      now: deps?.now || (() => Date.now()),
    };
  }

  function captureLocal(h) {
    try {
      return h.backup?.captureLocal ? h.backup.captureLocal(h.storage) : {};
    } catch (_) {
      return {};
    }
  }

  function setConfig(value) {
    runtime.config = normalizeConfig(value);
    runtime.loaded = true;
    render();
    return runtime.config;
  }

  async function refresh(deps) {
    const h = host(deps);
    if (!h.api) return runtime.config;
    try {
      return setConfig(await h.api('webdav_get_config', {}));
    } catch (_) {
      return runtime.config;
    }
  }

  /** 保存设置；并发的保存排队执行，后一次总是基于前一次的结果。 */
  function saveSettings(payload, deps) {
    const h = host(deps);
    const run = async () => {
      if (!h.api) return null;
      try {
        return setConfig(await h.api('webdav_save_config', payload || {}));
      } catch (error) {
        h.showErrorToast(error, '保存 WebDAV 设置失败', { keepDetail: true });
        return null;
      }
    };
    const next = runtime.saveChain.then(run, run);
    runtime.saveChain = next.catch(() => null);
    return next;
  }

  function readForm(doc) {
    const value = (id) => doc?.getElementById(id)?.value ?? '';
    const checked = (id) => {
      const input = doc?.getElementById(id);
      return input ? Boolean(input.checked) : undefined;
    };
    return {
      url: value('settingsWebdavUrl'),
      username: value('settingsWebdavUsername'),
      password: value('settingsWebdavPassword'),
      folder: value('settingsWebdavFolder'),
      enabled: checked('settingsWebdavEnabled'),
      auto_backup: checked('settingsWebdavAutoBackup'),
      upload_novels: checked('settingsWebdavUploadNovels'),
    };
  }

  /** 把表单里的值存下来；密码存好后清空输入框，只在占位里说“已保存”。 */
  async function saveForm(deps) {
    const h = host(deps);
    const payload = formPayload(readForm(h.document));
    const saved = await saveSettings(payload, deps);
    if (saved && payload.password) {
      const input = h.document?.getElementById('settingsWebdavPassword');
      if (input) input.value = '';
      render();
    }
    return saved;
  }

  async function testConnection(deps) {
    const h = host(deps);
    if (!h.api) return null;
    try {
      if (!(await saveForm(deps))) return null;
      const result = await h.withUserAction('正在连接 WebDAV...', () => h.api('webdav_test', {}));
      if (result?.ok) h.showToast('连接成功', 'success');
      return result;
    } catch (error) {
      h.showErrorToast(error, 'WebDAV 连接失败', { keepDetail: true });
      return null;
    }
  }

  /**
   * 立即备份。`options.saved`：书架快捷按钮用已保存的设置，不读设置页的表单
   * （设置页没打开过时表单可能还是空的，存下去会把地址清掉）。
   */
  async function backupNow(deps, options = {}) {
    const h = host(deps);
    if (!h.api) return null;
    try {
      if (!options.saved && !(await saveForm(deps))) return null;
      const local = captureLocal(h);
      const result = await h.withUserAction('正在备份到 WebDAV...', () => h.api('webdav_backup_upload', { local, auto: false }));
      if (result?.config) setConfig(result.config);
      if (result?.uploaded) h.showToast('已备份到 WebDAV', 'success');
      return result;
    } catch (error) {
      await refresh(deps);
      h.showErrorToast(error, '备份到 WebDAV 失败', { keepDetail: true });
      return null;
    }
  }

  async function restoreFromCloud(deps, options = {}) {
    const h = host(deps);
    if (!h.api || !h.backup?.restoreFromText) return null;
    let content = '';
    try {
      if (!options.saved && !(await saveForm(deps))) return null;
      const download = await h.withUserAction('正在下载云端备份...', () => h.api('webdav_backup_download', {}));
      content = typeof download?.content === 'string' ? download.content : '';
      if (!content) return null;
    } catch (error) {
      await refresh(deps);
      h.showErrorToast(error, '下载云端备份失败', { keepDetail: true });
      return null;
    }
    // 预览、确认、合并、重新载入都和「从文件恢复」一样；用户取消或失败时返回 null。
    const restored = await h.backup.restoreFromText(content, deps);
    if (!restored) return null;
    try {
      const linked = await h.api('webdav_mark_linked', {});
      if (linked?.config) setConfig(linked.config);
    } catch (_) {
      // 恢复已经成功；没记上只是自动备份还要等一次手动备份。
    }
    return restored;
  }

  async function syncNovels(deps) {
    const h = host(deps);
    if (!h.api) return null;
    try {
      if (!(await saveForm(deps))) return null;
      const result = await h.withUserAction('正在上传小说文件...', () => h.api('webdav_sync_novels', {}));
      if (result?.config) setConfig(result.config);
      else await refresh(deps);
      if (result) {
        const failed = Number(result.report?.failed) > 0;
        h.showToast(novelReportText(result.report), failed ? 'error' : 'success');
      }
      return result;
    } catch (error) {
      await refresh(deps);
      h.showErrorToast(error, '上传小说文件失败', { keepDetail: true });
      return null;
    }
  }

  /** 切到后台或退出时调用：满足条件才在后台上传，失败不打扰用户（设置页会显示上次出错）。 */
  async function autoBackup(deps) {
    const h = host(deps);
    const now = h.now();
    if (!h.api || !shouldAutoBackup(runtime.config, now, runtime.lastAutoAt, runtime.autoInFlight)) return null;
    runtime.autoInFlight = true;
    runtime.lastAutoAt = now;
    try {
      const result = await h.api('webdav_backup_upload', { local: captureLocal(h), auto: true });
      if (result?.config) setConfig(result.config);
      return result;
    } catch (_) {
      await refresh(deps);
      return null;
    } finally {
      runtime.autoInFlight = false;
    }
  }

  // ------------------------------------------------------------------
  // 设置页
  // ------------------------------------------------------------------

  /** 书架标题旁的快捷按钮：按设置显示或隐藏，提示里带上次备份时间。 */
  function renderShelf(doc, config) {
    const wanted = shelfButtons(config);
    const lastBackup = config.last_backup_at
      ? fill(translate('上次备份：{time}'), { time: formatTime(config.last_backup_at) })
      : translate('还没有备份过');
    const group = doc.getElementById('bookshelfWebdavQuick');
    if (group) group.hidden = !wanted.backup;
    const backup = doc.getElementById('bookshelfWebdavBackupButton');
    if (backup) backup.title = lastBackup;
    const restore = doc.getElementById('bookshelfWebdavRestoreButton');
    if (restore) restore.hidden = !wanted.restore;
  }

  function render() {
    const doc = root?.document;
    if (!doc?.getElementById) return;
    const config = runtime.config;
    renderShelf(doc, config);
    const enabledInput = doc.getElementById('settingsWebdavEnabled');
    const panel = doc.getElementById('settingsWebdavPanel');
    if (!enabledInput || !panel) return;
    enabledInput.checked = config.enabled;
    panel.hidden = !config.enabled;
    const setValue = (id, value) => {
      const input = doc.getElementById(id);
      // 正在输入的框不覆盖，免得保存回来的旧值打断输入。
      if (input && doc.activeElement !== input) input.value = value;
    };
    setValue('settingsWebdavUrl', config.url);
    syncInsecureUrlHint(doc, config.url);
    setValue('settingsWebdavUsername', config.username);
    setValue('settingsWebdavFolder', config.folder);
    const password = doc.getElementById('settingsWebdavPassword');
    if (password) {
      password.placeholder = translate(config.has_password ? '已保存，留空表示不改' : '坚果云等服务请填应用密码');
    }
    const auto = doc.getElementById('settingsWebdavAutoBackup');
    if (auto) auto.checked = config.auto_backup;
    const novels = doc.getElementById('settingsWebdavUploadNovels');
    if (novels) novels.checked = config.upload_novels;
    const shelf = doc.getElementById('settingsWebdavShelfButtons');
    if (shelf) shelf.value = config.shelf_buttons || '';
    const status = doc.getElementById('settingsWebdavStatus');
    if (status) status.textContent = statusLines(config).join('\n');
  }

  function bindClick(doc, id, handler) {
    const button = doc.getElementById(id);
    if (!button || button.dataset.webdavBound) return;
    button.dataset.webdavBound = '1';
    button.addEventListener('click', () => {
      if (button.disabled) return;
      button.disabled = true;
      Promise.resolve()
        .then(handler)
        .catch(() => null)
        .finally(() => { button.disabled = false; });
    });
  }

  function attach() {
    const doc = root?.document;
    const enabledInput = doc?.getElementById?.('settingsWebdavEnabled');
    if (!enabledInput || enabledInput.dataset.webdavBound) return;
    enabledInput.dataset.webdavBound = '1';
    enabledInput.addEventListener('change', () => {
      const panel = doc.getElementById('settingsWebdavPanel');
      if (panel) panel.hidden = !enabledInput.checked;
      void saveSettings({ enabled: Boolean(enabledInput.checked) });
    });
    doc.getElementById('settingsWebdavUrl')?.addEventListener('input', (event) => {
      syncInsecureUrlHint(doc, event.target.value);
    });
    for (const id of ['settingsWebdavUrl', 'settingsWebdavUsername', 'settingsWebdavPassword', 'settingsWebdavFolder']) {
      doc.getElementById(id)?.addEventListener('change', () => { void saveForm(); });
    }
    doc.getElementById('settingsWebdavAutoBackup')?.addEventListener('change', (event) => {
      void saveSettings({ auto_backup: Boolean(event.target.checked) });
    });
    doc.getElementById('settingsWebdavUploadNovels')?.addEventListener('change', (event) => {
      void saveSettings({ upload_novels: Boolean(event.target.checked) });
    });
    bindClick(doc, 'settingsWebdavTestButton', () => testConnection());
    bindClick(doc, 'settingsWebdavBackupButton', () => backupNow());
    bindClick(doc, 'settingsWebdavRestoreButton', () => restoreFromCloud());
    bindClick(doc, 'settingsWebdavSyncNovelsButton', () => syncNovels());
    doc.getElementById('settingsWebdavShelfButtons')?.addEventListener('change', (event) => {
      void saveSettings({ shelf_buttons: String(event.target.value || '') });
    });
    bindClick(doc, 'bookshelfWebdavBackupButton', () => backupNow(undefined, { saved: true }));
    bindClick(doc, 'bookshelfWebdavRestoreButton', () => restoreFromCloud(undefined, { saved: true }));

    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) void autoBackup();
    });
    root.addEventListener?.('pagehide', () => { void autoBackup(); });
    // 后端可能还在启动；api() 自己会重试，失败了等打开设置页时再取。
    void refresh();
  }

  if (root?.document) {
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', attach, { once: true });
    } else {
      attach();
    }
  }

  // 审查：http 地址不禁止（家里 NAS 走局域网很常见），但要在输入框下说清楚。
  const INSECURE_URL_HINT = '未加密，密码会明文传输，只建议在家庭局域网使用';
  function isInsecureUrl(value) {
    return /^\s*http:\/\//i.test(String(value ?? ''));
  }
  function syncInsecureUrlHint(doc, value) {
    const input = doc.getElementById('settingsWebdavUrl');
    if (!input) return;
    let hint = doc.getElementById('settingsWebdavInsecureHint');
    if (!hint && doc.createElement) {
      hint = doc.createElement('div');
      hint.id = 'settingsWebdavInsecureHint';
      hint.className = 'settings-hint webdav-insecure-hint';
      hint.setAttribute?.('role', 'status');
      input.insertAdjacentElement?.('afterend', hint);
    }
    if (!hint) return;
    const insecure = isInsecureUrl(value);
    hint.hidden = !insecure;
    hint.textContent = insecure ? translate(INSECURE_URL_HINT) : '';
  }

  return {
    AUTO_BACKUP_MIN_INTERVAL_MS,
    INSECURE_URL_HINT,
    isInsecureUrl,
    syncInsecureUrlHint,
    DEFAULT_CONFIG,
    normalizeConfig,
    statusLines,
    formPayload,
    shouldAutoBackup,
    shelfButtons,
    novelReportText,
    refresh,
    saveSettings,
    saveForm,
    testConnection,
    backupNow,
    restoreFromCloud,
    syncNovels,
    autoBackup,
    /** 测试用：读写模块里的状态。 */
    _runtime: runtime,
  };
});
