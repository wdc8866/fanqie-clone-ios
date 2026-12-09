(() => {
  /* Issue #321: the app shell gained options that used to be hard-coded. The
     whitelist and defaults are duplicated in Rust (backend/appearance.rs) so a
     stored state file and the settings form always agree. */
  const TASK_PROGRESS_SCOPES = Object.freeze(['all', 'history', 'hidden']);
  const APP_ACCENTS = Object.freeze(['default', 'field', 'lemon', 'ink', 'dusk', 'sakura']);
  const APP_DENSITIES = Object.freeze(['comfortable', 'compact', 'roomy']);
  const APP_APPEARANCES = Object.freeze(['system', 'light', 'dark', 'classic']);
  const DEFAULTS = Object.freeze({
    task_progress_scope: 'history',
    immersive_system_bars: true,
    immersive_keep_nav_bar: true,
    // Default to hiding the platform status bar on Android, as requested.
    hide_status_bar: true,
    app_accent: 'default',
    // 2026-10: compact is the first-run density (mirrors the Rust default in
    // backend/model.rs). normalizeSettings only falls back to it when the
    // stored value is missing or invalid, so an explicit choice always wins.
    app_density: 'compact',
    // 2026-11: classic is the first-run appearance (mirrors backend/model.rs);
    // a stored value, an explicit 'system' included, is kept.
    app_appearance: 'classic',
  });

  function normalizeSettings(values = {}) {
    const source = values && typeof values === 'object' ? values : {};
    return {
      task_progress_scope: TASK_PROGRESS_SCOPES.includes(source.task_progress_scope)
        ? source.task_progress_scope : DEFAULTS.task_progress_scope,
      immersive_system_bars: source.immersive_system_bars === undefined
        ? DEFAULTS.immersive_system_bars : source.immersive_system_bars === true,
      immersive_keep_nav_bar: source.immersive_keep_nav_bar === undefined
        ? DEFAULTS.immersive_keep_nav_bar : source.immersive_keep_nav_bar === true,
      hide_status_bar: source.hide_status_bar === undefined
        ? DEFAULTS.hide_status_bar : source.hide_status_bar === true,
      app_accent: APP_ACCENTS.includes(source.app_accent)
        ? source.app_accent : DEFAULTS.app_accent,
      app_density: APP_DENSITIES.includes(source.app_density)
        ? source.app_density : DEFAULTS.app_density,
      app_appearance: APP_APPEARANCES.includes(source.app_appearance)
        ? source.app_appearance : DEFAULTS.app_appearance,
    };
  }

  /* "system" resolves against the OS preference; the other three values map
     straight onto the existing data-theme contract. */
  function resolveAppearance(appearance) {
    if (appearance !== 'system') return appearance;
    try {
      return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch (_) {
      return 'dark';
    }
  }

  const api = { TASK_PROGRESS_SCOPES, APP_ACCENTS, APP_DENSITIES, APP_APPEARANCES,
    DEFAULTS, normalizeSettings, resolveAppearance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AppAppearance = api;
})();
