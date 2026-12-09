// 阅读器第 9 项：阅读时保持屏幕常亮、音量键翻页。
// 思路参考 fqapp（只在阅读页生效、音量键在 Activity 层拦截、只认首次按下），代码按本项目结构从头写。
//
// 开关存在 ReaderPrefs 的 keep_screen_on / volume_keys 里（默认关闭），这里只做两件事：
//  1. 把“阅读器打开 且 开关打开”同步给原生层；离开阅读器就关掉，音量键照常调音量。
//     - 屏幕常亮：Android FLAG_KEEP_SCREEN_ON、iOS idleTimerDisabled；桌面和浏览器有
//       Screen Wake Lock 就用它，没有就显示“当前设备不支持”。
//     - 音量键翻页：只有 Android。iOS 没有公开接口拦截音量键。
//  2. 接收 Android 发来的 fanqie:volume-key 事件，按方向翻一页。
(() => {
  const VOLUME_KEY_EVENT = 'fanqie:volume-key';
  const KEEP_SCREEN_ON_COMMAND = 'set_reader_keep_screen_on';
  const VOLUME_KEYS_COMMAND = 'set_reader_volume_keys';

  // 平台能力：keepScreenOn 为 'native'（手机壳）、'web'（有 Screen Wake Lock）或 ''（不支持）。
  function capabilities(env = {}) {
    let keepScreenOn = '';
    if (env.mobileShell) keepScreenOn = 'native';
    else if (env.wakeLock) keepScreenOn = 'web';
    return { keepScreenOn, volumeKeys: Boolean(env.androidShell) };
  }

  // 纯函数：只有阅读器打开、开关打开、平台支持时才生效。
  function desiredState(prefs, open, caps) {
    const active = open === true;
    return {
      keepScreenOn: active && prefs?.keep_screen_on === true && Boolean(caps?.keepScreenOn),
      volumeKeys: active && prefs?.volume_keys === true && Boolean(caps?.volumeKeys),
    };
  }

  // 音量键事件 -> 点击动作；不该翻页时返回 ''。
  // 原生层只在开关打开时才发事件，这里再按当前状态校一遍，防止关闭请求还在路上时误翻。
  function volumeKeyAction(detail, prefs, open) {
    if (open !== true || prefs?.volume_keys !== true) return '';
    const direction = Number(detail?.direction);
    if (direction === 1) return 'next-page';
    if (direction === -1) return 'prev-page';
    return '';
  }

  // 把期望状态同步给原生层和 Screen Wake Lock。只在状态变化时发命令，请求按顺序串行；
  // 第一次同步一定会发，这样网页重载后原生层残留的开关也会被关掉。
  function createController({ invoke, wakeLock, caps, isVisible = () => true, onError = () => {} }) {
    const applied = { keepScreenOn: null, volumeKeys: null };
    let queue = Promise.resolve();
    let wantWebLock = false;
    let sentinel = null;

    async function send(key, command, enabled) {
      if (applied[key] === enabled) return;
      applied[key] = enabled;
      try {
        await invoke(command, { enabled });
      } catch (error) {
        applied[key] = null; // 下次同步再试
        onError(command, error);
      }
    }

    async function syncWebLock() {
      if (wantWebLock && !sentinel && isVisible()) {
        try {
          const lock = await wakeLock.request('screen');
          if (!wantWebLock || sentinel) {
            await lock.release();
            return;
          }
          sentinel = lock;
          // 页面隐藏时浏览器会自己释放，回到前台时由 visibilitychange 重新申请。
          lock.addEventListener?.('release', () => { if (sentinel === lock) sentinel = null; });
        } catch (error) {
          onError('wakeLock', error);
        }
      } else if (!wantWebLock && sentinel) {
        const lock = sentinel;
        sentinel = null;
        try { await lock.release(); } catch (error) { onError('wakeLock', error); }
      }
    }

    function sync(desired) {
      queue = queue.then(async () => {
        if (caps.keepScreenOn === 'native') {
          await send('keepScreenOn', KEEP_SCREEN_ON_COMMAND, desired.keepScreenOn);
        } else if (caps.keepScreenOn === 'web') {
          wantWebLock = desired.keepScreenOn;
          await syncWebLock();
        }
        if (caps.volumeKeys) await send('volumeKeys', VOLUME_KEYS_COMMAND, desired.volumeKeys);
      });
      return queue;
    }

    return {
      sync,
      get applied() { return { ...applied }; },
      get webLockHeld() { return Boolean(sentinel); },
    };
  }

  // Issue #434：自定义翻页按键。按设备存在本机（实体按键是这台设备的属性），默认没有任何绑定。
  const PAGE_KEYS_STORAGE = 'fanqie.reader_page_keys';
  const MAX_KEYS_PER_DIRECTION = 8;

  // 按键事件 -> 稳定的标识；认不出来的返回 ''。
  function keyIdentity(event) {
    const code = String(event?.code || '');
    if (code && code !== 'Unidentified') return `code:${code}`;
    const key = String(event?.key || '');
    if (key && key !== 'Unidentified' && key !== 'Process') return `key:${key}`;
    const keyCode = Number(event?.keyCode || event?.which || 0);
    return keyCode > 0 ? `keyCode:${keyCode}` : '';
  }

  function keyLabel(identity) {
    const [kind, ...rest] = String(identity || '').split(':');
    const value = rest.join(':');
    if (kind === 'keyCode') return `#${value}`;
    if (value === ' ' || value === 'Space') return 'Space';
    return value;
  }

  function normalizePageKeys(raw) {
    const clean = (list) => {
      const out = [];
      for (const item of Array.isArray(list) ? list : []) {
        const id = String(item || '');
        if (/^(code|key|keyCode):./.test(id) && !out.includes(id)) out.push(id);
        if (out.length >= MAX_KEYS_PER_DIRECTION) break;
      }
      return out;
    };
    const next = clean(raw?.next);
    const prev = clean(raw?.prev).filter((id) => !next.includes(id));
    return { next, prev };
  }

  // 按键 -> 'next-page' / 'prev-page' / ''。
  function pageKeyAction(event, bindings, open) {
    if (open !== true) return '';
    const id = keyIdentity(event);
    if (!id) return '';
    if (bindings.next.includes(id)) return 'next-page';
    if (bindings.prev.includes(id)) return 'prev-page';
    return '';
  }

  const api = {
    VOLUME_KEY_EVENT, KEEP_SCREEN_ON_COMMAND, VOLUME_KEYS_COMMAND, PAGE_KEYS_STORAGE,
    capabilities, desiredState, volumeKeyAction, createController,
    keyIdentity, keyLabel, normalizePageKeys, pageKeyAction,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.ReaderDevice = api;

  // ---- 界面接线 -------------------------------------------------------------
  const extras = window.ReaderExtras;
  if (!extras) return;
  const t = (text) => window.FanqieI18n?.t?.(text) ?? text;
  const appState = () => { try { return typeof state !== 'undefined' ? state : null; } catch (_) { return null; } };
  const callBool = (name) => { try { return typeof window[name] === 'function' && Boolean(window[name]()); } catch (_) { return false; } };
  const readerOpen = () => Boolean(appState()?.reader?.open)
    && !document.getElementById('readerOverlay')?.classList.contains('hidden');

  let caps = null;
  let controller = null;
  function ensureController() {
    if (controller) return controller;
    const wakeLock = typeof navigator !== 'undefined' && navigator.wakeLock
      && typeof navigator.wakeLock.request === 'function' && window.isSecureContext !== false
      ? navigator.wakeLock
      : null;
    caps = capabilities({ mobileShell: callBool('isMobileShell'), androidShell: callBool('isAndroidShell'), wakeLock });
    controller = createController({
      invoke: (command, payload) => (typeof window.api === 'function'
        ? window.api(command, payload)
        : Promise.reject(new Error('api unavailable'))),
      wakeLock,
      caps,
      isVisible: () => document.visibilityState !== 'hidden',
      onError: (command, error) => { try { console.warn('[reader-device]', command, error); } catch (_) {} },
    });
    return controller;
  }

  function syncNow(open = readerOpen()) {
    const ctl = ensureController();
    void ctl.sync(desiredState(extras.prefs, open, caps));
  }

  // 设置变化时只带 prefs；阅读器打开/关闭时 reader_ui.js 会带上 { open }。
  extras.onChange((_prefs, meta) => syncNow(typeof meta?.open === 'boolean' ? meta.open : readerOpen()));
  document.addEventListener('visibilitychange', () => syncNow());
  window.addEventListener(VOLUME_KEY_EVENT, (event) => {
    const action = volumeKeyAction(event?.detail, extras.prefs, readerOpen());
    if (action) extras.runTapAction(action);
  });

  function readPageKeys() {
    try { return normalizePageKeys(JSON.parse(window.localStorage.getItem(PAGE_KEYS_STORAGE) || '{}')); } catch (_) { return normalizePageKeys({}); }
  }
  function writePageKeys(bindings) {
    try { window.localStorage.setItem(PAGE_KEYS_STORAGE, JSON.stringify(normalizePageKeys(bindings))); } catch (_) { /* 存不了就算了 */ }
  }
  let recordingDirection = '';
  let pageKeysHost = null;
  function renderPageKeys(host = pageKeysHost) {
    if (!host) return;
    const bindings = readPageKeys();
    for (const direction of ['next', 'prev']) {
      const list = host.querySelector(`[data-rx-page-keys="${direction}"]`);
      if (list) list.textContent = bindings[direction].length ? bindings[direction].map(keyLabel).join('、') : t('未设置');
      const add = host.querySelector(`[data-rx-page-key-add="${direction}"]`);
      if (add) add.textContent = recordingDirection === direction ? t('请按一下按键…') : t('添加按键');
    }
  }
  // 捕获阶段先拿到按键：录制时记下它；阅读时命中绑定就翻页，并拦下默认处理，免得翻两次。
  window.addEventListener('keydown', (event) => {
    if (recordingDirection) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const direction = recordingDirection;
      recordingDirection = '';
      const id = event.key === 'Escape' ? '' : keyIdentity(event);
      if (id) {
        const bindings = readPageKeys();
        const other = direction === 'next' ? 'prev' : 'next';
        bindings[other] = bindings[other].filter((item) => item !== id);
        if (!bindings[direction].includes(id)) bindings[direction].push(id);
        writePageKeys(bindings);
      }
      renderPageKeys();
      return;
    }
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) return;
    if (event.repeat) return;
    const action = pageKeyAction(event, readPageKeys(), readerOpen());
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    extras.runTapAction(action);
  }, true);

  extras.addSection({
    id: 'device',
    html: () => `
      <span class="field-label">屏幕与按键</span>
      <label class="switch-row"><input type="checkbox" data-rx-switch="keep_screen_on"><span>保持屏幕常亮</span></label>
      <div class="settings-hint" data-rx-device-hint="keep_screen_on">阅读时不自动锁屏，离开阅读器后恢复。</div>
      <label class="switch-row"><input type="checkbox" data-rx-switch="volume_keys"><span>音量键翻页</span></label>
      <div class="settings-hint" data-rx-device-hint="volume_keys">音量减下一页，音量加上一页。只在阅读器里生效，其它时候音量键照常调音量。仅 Android 支持。</div>
      <span class="field-label">自定义翻页按键</span>
      <div class="rx-page-keys">
        <span>下一页</span><span data-rx-page-keys="next"></span>
        <button class="ghost-button" type="button" data-rx-page-key-add="next">添加按键</button>
        <button class="ghost-button" type="button" data-rx-page-key-clear="next">清除</button>
        <span>上一页</span><span data-rx-page-keys="prev"></span>
        <button class="ghost-button" type="button" data-rx-page-key-add="prev">添加按键</button>
        <button class="ghost-button" type="button" data-rx-page-key-clear="prev">清除</button>
      </div>
      <div class="settings-hint">点“添加按键”，再按一下设备上的实体按键（比如墨水屏的翻页键），每个方向可以绑多个。只对这台设备生效。方向键和 PageUp/PageDown 本来就能翻页；系统不交给应用的按键录不上。</div>`,
    render(host) {
      ensureController();
      pageKeysHost = host;
      host.onclick = (event) => {
        const add = event.target?.closest?.('[data-rx-page-key-add]');
        const clear = event.target?.closest?.('[data-rx-page-key-clear]');
        if (add) {
          const direction = add.getAttribute('data-rx-page-key-add');
          recordingDirection = recordingDirection === direction ? '' : direction;
          add.blur?.();
          renderPageKeys(host);
        } else if (clear) {
          const bindings = readPageKeys();
          bindings[clear.getAttribute('data-rx-page-key-clear')] = [];
          writePageKeys(bindings);
          recordingDirection = '';
          renderPageKeys(host);
        }
      };
      renderPageKeys(host);
      const support = { keep_screen_on: Boolean(caps.keepScreenOn), volume_keys: caps.volumeKeys };
      for (const [key, supported] of Object.entries(support)) {
        const input = host.querySelector(`[data-rx-switch="${key}"]`);
        const hint = host.querySelector(`[data-rx-device-hint="${key}"]`);
        // 不支持的平台只禁用开关，已存的偏好不动，换到支持的设备上照样生效。
        if (input) input.disabled = !supported;
        if (hint && !supported) hint.textContent = t('当前设备不支持');
      }
    },
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => syncNow(), { once: true });
  else syncNow();
})();
