// 官方阅读设置同步（实验性，默认关闭）。
//
// 照官方安卓 7.2.5.32 的定义还原：GET bookapi/reader_settings/load 读出 ReaderSettings，
// POST bookapi/reader_settings/upload { reader_settings, reader_settings_type: 0 } 写回。
// 对应关系：
// - page_turn_mode：官方 4 是上下滚动（阅读器里到处用 getPageTurnMode() == 4 判断），其余是左右翻页的
//   几种动画。我们只有“滚动 / 翻页”两种：滚动 ↔ 4；翻页时保留官方原来的翻页动画，原来是滚动就写 2。
// - font_size：官方存的是正文字号（匿名设备读到 20 / 23），和我们阅读器的字号（12–28）
//   按同一个数字对应，超出范围的夹到两端。
// 其余字段（背景、行距档位、音量键翻页……）上传时原样带回去，不会被改掉。
// 第一次写入之前先把官方原来的整份设置备份在本机，可以一键恢复。没登录时什么都不发。
(function () {
  const I18N = {
    '官方阅读设置同步（实验性）…': ['Official reading settings sync (experimental)…', 'Синхронизация настроек чтения (экспериментально)…'],
    '官方阅读设置同步': ['Official reading settings sync', 'Синхронизация настроек чтения'],
    '实验性：照官方客户端的定义做的，还没在真实账号上验证过。只同步翻页方式和字号，其余官方设置原样保留。第一次写入前会把官方原来的设置备份在本机。': ['Experimental: built from the official client\'s definitions and not yet verified on a real account. Only page turning and font size are synced; other official settings are kept. The original official settings are backed up on this device before the first write.', 'Экспериментально: сделано по описанию официального клиента и ещё не проверено на реальном аккаунте. Синхронизируются только листание и размер шрифта; остальные настройки сохраняются. Перед первой записью исходные настройки сохраняются на устройстве.'],
    '打开同步': ['Turn on sync', 'Включить синхронизацию'],
    '关闭同步': ['Turn off sync', 'Выключить синхронизацию'],
    '用官方设置覆盖本机': ['Apply official settings here', 'Применить официальные настройки здесь'],
    '把本机设置传到官方': ['Upload settings to official account', 'Загрузить настройки в аккаунт'],
    '恢复官方原来的设置': ['Restore original official settings', 'Восстановить исходные настройки'],
    '官方现在：{mode}，字号 {size}': ['Official now: {mode}, font size {size}', 'Сейчас в аккаунте: {mode}, шрифт {size}'],
    '上下滚动': ['Vertical scroll', 'Вертикальная прокрутка'],
    '左右翻页': ['Page turning', 'Перелистывание'],
    '备份于 {time}': ['Backed up {time}', 'Резервная копия: {time}'],
    '还没有备份': ['No backup yet', 'Резервной копии пока нет'],
    '登录番茄账号后才能同步。': ['Sign in to your Fanqie account to sync.', 'Войдите в аккаунт Fanqie для синхронизации.'],
    '读取官方设置失败，稍后再试。': ['Could not read official settings. Try again later.', 'Не удалось прочитать настройки. Повторите позже.'],
    '已用官方设置': ['Applied official settings', 'Официальные настройки применены'],
    '已传到官方': ['Uploaded to official account', 'Загружено в аккаунт'],
    '已恢复官方原来的设置': ['Original official settings restored', 'Исходные настройки восстановлены'],
    '同步失败，官方设置没有改动。': ['Sync failed; official settings were not changed.', 'Синхронизация не удалась; настройки не изменены.'],
  };
  if (typeof window !== 'undefined') window.FanqieI18n?.extend?.(I18N);

  const ENABLED_KEY = 'fanqie.exp.officialReaderSettingsSync';
  const BACKUP_KEY = 'fanqie.exp.officialReaderSettingsBackup';
  const SCROLL_MODE = 4;
  const DEFAULT_PAGED_MODE = 2;

  const t = (text) => (typeof window !== 'undefined' && window.FanqieI18n?.t?.(text)) || text;
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
  const official = () => (typeof window !== 'undefined' ? window.fanqieOfficial : null);
  const loggedIn = () => typeof window !== 'undefined' && String(window.fanqieReaderBridge?.accountStatus?.() || window.mediaBridge?.accountStatus?.() || '') === 'logged_in';

  function clampFont(value) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.max(12, Math.min(28, n));
  }

  // 官方 → 本机：只取翻页方式和字号。
  function localFromOfficial(settings) {
    if (!settings || typeof settings !== 'object') return null;
    const mode = Number(settings.page_turn_mode);
    return {
      pageMode: mode === SCROLL_MODE ? 'scroll' : 'paged',
      fontSize: clampFont(settings.font_size),
    };
  }

  // 本机 → 官方：在官方原来的整份设置上只改两项，其余原样保留。
  function officialFromLocal(current, local, nowSeconds) {
    const next = { ...(current && typeof current === 'object' ? current : {}) };
    const old = Number(next.page_turn_mode);
    if (local.pageMode === 'scroll') next.page_turn_mode = SCROLL_MODE;
    else next.page_turn_mode = Number.isFinite(old) && old > 0 && old !== SCROLL_MODE ? old : DEFAULT_PAGED_MODE;
    const size = clampFont(local.fontSize);
    if (size) next.font_size = size;
    next.is_default_setting = false;
    next.UploadTimestamp = Math.floor(Number(nowSeconds));
    return next;
  }

  function enabled() {
    try { return store()?.getItem(ENABLED_KEY) === '1'; } catch (_) { return false; }
  }
  function setEnabled(on) {
    try { on ? store()?.setItem(ENABLED_KEY, '1') : store()?.removeItem(ENABLED_KEY); } catch (_) {}
  }
  function readBackup() {
    try {
      const parsed = JSON.parse(store()?.getItem(BACKUP_KEY) || 'null');
      return parsed && parsed.settings && typeof parsed.settings === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }
  // 只在还没有备份时写：备份的永远是第一次写入之前的官方原样。
  function ensureBackup(settings, now = Date.now()) {
    const existing = readBackup();
    if (existing) return existing;
    const backup = { saved_at: now, settings: { ...settings } };
    try { store()?.setItem(BACKUP_KEY, JSON.stringify(backup)); } catch (_) {}
    return readBackup() || backup;
  }

  async function call(name, params = {}) {
    try {
      return (await official()?.call?.(name, params)) || { ok: false };
    } catch (_) {
      return { ok: false };
    }
  }

  async function loadOfficial() {
    if (!loggedIn()) return null;
    const res = await call('reader_settings_load', {});
    const data = res?.ok ? res.data : null;
    return data && typeof data === 'object' && 'page_turn_mode' in data ? data : null;
  }

  async function upload(settings) {
    const res = await call('reader_settings_upload', { reader_settings: settings, reader_settings_type: 0 });
    return Boolean(res?.ok);
  }

  function currentLocal() {
    const s = typeof state !== 'undefined' ? state : null;
    return { pageMode: s?.reader?.pageMode === 'paged' ? 'paged' : 'scroll', fontSize: s?.reader?.fontSize };
  }

  function applyLocal(local) {
    const s = typeof state !== 'undefined' ? state : null;
    if (!s?.reader || !local) return;
    try {
      if (local.fontSize) {
        s.reader.fontSize = local.fontSize;
        localStorage.setItem('fanqie.reader.fontSize', String(local.fontSize));
        if (typeof applyReaderFontSize === 'function') applyReaderFontSize();
      }
      if (local.pageMode && s.reader.pageMode !== local.pageMode) {
        if (typeof toggleReaderPageMode === 'function') toggleReaderPageMode();
        else {
          s.reader.pageMode = local.pageMode;
          localStorage.setItem('fanqie.reader.pageMode', local.pageMode);
        }
      }
    } catch (_) {}
  }

  async function pushLocal() {
    const current = await loadOfficial();
    if (!current) return false;
    ensureBackup(current);
    return upload(officialFromLocal(current, currentLocal(), Date.now() / 1000));
  }

  async function restoreBackup() {
    const backup = readBackup();
    if (!backup || !loggedIn()) return false;
    const ok = await upload({ ...backup.settings, UploadTimestamp: Math.floor(Date.now() / 1000) });
    return ok;
  }

  function describe(settings) {
    const local = localFromOfficial(settings);
    if (!local) return '';
    return t('官方现在：{mode}，字号 {size}').replace('{mode}', t(local.pageMode === 'scroll' ? '上下滚动' : '左右翻页')).replace('{size}', String(settings.font_size ?? '-'));
  }

  async function openReaderSettingsSync(trigger) {
    const ui = official()?.ui || {};
    if (!ui.open) return;
    const body = ui.open('官方阅读设置同步', `<p class="settings-hint">${esc(t('实验性：照官方客户端的定义做的，还没在真实账号上验证过。只同步翻页方式和字号，其余官方设置原样保留。第一次写入前会把官方原来的设置备份在本机。'))}</p><div data-os-body>${ui.loading?.() || ''}</div>`, trigger);
    const box = body.querySelector('[data-os-body]');
    const render = async () => {
      if (!loggedIn()) {
        box.innerHTML = `<p class="settings-hint">${esc(t('登录番茄账号后才能同步。'))}</p>`;
        return;
      }
      const on = enabled();
      const official = on ? await loadOfficial() : null;
      const backup = readBackup();
      const rows = [`<button type="button" class="ghost-button" data-os-toggle>${esc(t(on ? '关闭同步' : '打开同步'))}</button>`];
      if (on) {
        rows.push(official ? `<p class="settings-hint">${esc(describe(official))}</p>` : `<p class="settings-hint">${esc(t('读取官方设置失败，稍后再试。'))}</p>`);
        rows.push(`<button type="button" class="ghost-button" data-os-pull ${official ? '' : 'disabled'}>${esc(t('用官方设置覆盖本机'))}</button>`);
        rows.push(`<button type="button" class="ghost-button" data-os-push ${official ? '' : 'disabled'}>${esc(t('把本机设置传到官方'))}</button>`);
        rows.push(`<button type="button" class="ghost-button" data-os-restore ${backup ? '' : 'disabled'}>${esc(t('恢复官方原来的设置'))}</button>`);
        rows.push(`<p class="settings-hint">${esc(backup ? t('备份于 {time}').replace('{time}', new Date(backup.saved_at).toLocaleString()) : t('还没有备份'))}</p>`);
        box.dataset.official = official ? JSON.stringify(official) : '';
      }
      box.innerHTML = rows.join('');
    };
    await render();
    box.addEventListener('click', async (event) => {
      const target = event.target.closest?.('button');
      if (!target || target.disabled) return;
      target.disabled = true;
      if (target.matches('[data-os-toggle]')) {
        setEnabled(!enabled());
        if (enabled()) {
          const current = await loadOfficial();
          if (current) ensureBackup(current);
        }
      } else if (target.matches('[data-os-pull]')) {
        const current = await loadOfficial();
        if (current) {
          ensureBackup(current);
          applyLocal(localFromOfficial(current));
          ui.toast?.('已用官方设置', 'success');
        } else ui.toast?.('读取官方设置失败，稍后再试。', 'error');
      } else if (target.matches('[data-os-push]')) {
        ui.toast?.((await pushLocal()) ? '已传到官方' : '同步失败，官方设置没有改动。', 'info');
      } else if (target.matches('[data-os-restore]')) {
        ui.toast?.((await restoreBackup()) ? '已恢复官方原来的设置' : '同步失败，官方设置没有改动。', 'info');
      }
      await render();
    });
  }

  // 打开了同步并且已登录：启动时先备份一次官方原样（已有备份就跳过），不自动改任何一边。
  async function boot() {
    if (!enabled() || !loggedIn() || readBackup()) return;
    const current = await loadOfficial();
    if (current) ensureBackup(current);
  }

  const api = {
    openReaderSettingsSync,
    _internals: { localFromOfficial, officialFromLocal, ensureBackup, readBackup, clampFont, ENABLED_KEY, BACKUP_KEY },
  };
  if (typeof window !== 'undefined') window.fanqieOfficialSync = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined' && document.addEventListener) {
    const start = () => window.setTimeout(() => { void boot(); }, 4000);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})();
