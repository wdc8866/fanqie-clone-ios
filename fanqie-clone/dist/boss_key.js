// Issue #320: boss key settings. The desktop shell registers a global
// shortcut that hides the window together with its taskbar / Dock icon and
// restores it on the next press; this file drives the settings card and
// stops playback when the window is hidden. Mobile and the CLI web UI never
// show the card.
(function initBossKey(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.FanqieBossKey = api;
  }
  if (typeof document !== 'undefined' && root && root.addEventListener) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => api.mount(root));
    } else {
      api.mount(root);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createBossKey() {
  const HIDDEN_EVENT = 'boss-key://hidden';
  const DEFAULT_SHORTCUT = 'Ctrl+Alt+H';
  const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
  const NAMED_KEYS = new Set([
    'Space', 'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash',
    'Semicolon', 'Quote', 'Comma', 'Period', 'Slash', 'ArrowUp', 'ArrowDown', 'ArrowLeft',
    'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
  ]);
  const KEY_LABELS = {
    Space: 'Space', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  };

  // KeyboardEvent.code -> the main-key name the backend accepts. Physical
  // codes keep Option+letter on macOS and non-Latin layouts working.
  function keyFromCode(code) {
    const value = String(code || '');
    let match = /^Key([A-Z])$/.exec(value);
    if (match) return match[1];
    match = /^Digit([0-9])$/.exec(value);
    if (match) return match[1];
    match = /^F([1-9]|1[0-9]|20)$/.exec(value);
    if (match) return value;
    match = /^Numpad([0-9])$/.exec(value);
    if (match) return value;
    return NAMED_KEYS.has(value) ? value : '';
  }

  function modifiersFromEvent(event) {
    const modifiers = [];
    if (event.ctrlKey) modifiers.push('Ctrl');
    if (event.altKey) modifiers.push('Alt');
    if (event.shiftKey) modifiers.push('Shift');
    if (event.metaKey) modifiers.push('Super');
    return modifiers;
  }

  // Returns { modifiers, key, accelerator }. accelerator is set only when a
  // supported main key is pressed together with Ctrl, Alt or Win/Command.
  function shortcutFromKeyEvent(event) {
    const modifiers = modifiersFromEvent(event || {});
    const key = keyFromCode(event && event.code);
    const hasPrimary = modifiers.some((modifier) => modifier !== 'Shift');
    return {
      modifiers,
      key,
      accelerator: key && hasPrimary ? [...modifiers, key].join('+') : '',
    };
  }

  function platformFamily(nav) {
    const source = nav || (typeof navigator !== 'undefined' ? navigator : {});
    const text = `${source.userAgentData?.platform || ''} ${source.platform || ''} ${source.userAgent || ''}`;
    if (/mac/i.test(text)) return 'macos';
    if (/win/i.test(text)) return 'windows';
    return 'linux';
  }

  function formatShortcut(accelerator, family = platformFamily()) {
    const names = family === 'macos'
      ? { Ctrl: 'Control', Alt: 'Option', Shift: 'Shift', Super: 'Command' }
      : { Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Super: family === 'windows' ? 'Win' : 'Super' };
    return String(accelerator || '')
      .split('+')
      .filter(Boolean)
      .map((part) => names[part] || KEY_LABELS[part] || part)
      .join(' + ');
  }

  function formatPartial(modifiers, family = platformFamily()) {
    const ordered = MODIFIER_ORDER.filter((modifier) => modifiers.includes(modifier));
    return ordered.length ? `${formatShortcut(ordered.join('+'), family)} + …` : '';
  }

  function describeStatus(status, family = platformFamily()) {
    if (!status) return { text: '读取中…', tone: '' };
    const shortcut = formatShortcut(status.shortcut, family);
    if (status.supported === false) {
      return { text: status.error || '当前系统不支持全局快捷键。', tone: 'error' };
    }
    if (!status.enabled) {
      return { text: '已关闭。打开后在任何程序里按快捷键都能隐藏或恢复窗口。', tone: '' };
    }
    if (status.paused) {
      return { text: '请按下新的组合，按 Esc 取消。', tone: '' };
    }
    if (status.error || !status.registered) {
      return { text: status.error || `快捷键 ${shortcut} 没有生效，请换一个组合。`, tone: 'error' };
    }
    let text = `已生效：在任何程序里按 ${shortcut} 隐藏窗口，再按一次恢复。`;
    if (status.wayland) {
      text += ' 当前是 Wayland 会话，部分桌面环境只在本程序窗口有焦点时才转发快捷键。';
    }
    return { text, tone: 'success' };
  }

  // Hidden by the boss key: nothing keeps playing or scrolling out of sight.
  // Issue #403: hide / restore with a mouse button (Windows only).
  const MOUSE_BUTTON_NAMES = {
    middle: '鼠标中键',
    x1: '侧键 1（后退）',
    x2: '侧键 2（前进）',
  };

  function describeMouseStatus(mouse) {
    if (!mouse) return { text: '', tone: '' };
    if (mouse.supported === false) {
      return { text: '鼠标按键隐藏窗口目前仅支持 Windows。', tone: '' };
    }
    if (mouse.error) return { text: mouse.error, tone: 'error' };
    if (!mouse.enabled) return { text: '未开启。', tone: '' };
    const name = MOUSE_BUTTON_NAMES[mouse.button] || MOUSE_BUTTON_NAMES.x2;
    return { text: `已生效：按${name}隐藏或恢复窗口。`, tone: 'success' };
  }

  // Issue #403: close to tray.
  function describeTrayStatus(tray) {
    if (!tray) return { text: '', tone: '' };
    if (tray.supported === false) {
      return { text: tray.error || '当前系统无法显示托盘图标。', tone: 'error' };
    }
    if (tray.error) return { text: tray.error, tone: 'error' };
    if (!tray.enabled) return { text: '未开启，点关闭按钮会直接退出。', tone: '' };
    return { text: '已生效：点关闭按钮会收进系统托盘。', tone: 'success' };
  }

  // The tray menu is native, out of reach of the page translation, so the
  // backend gets its texts in the current interface language.
  function trayLabels(root) {
    const t = typeof root?.FanqieI18n?.t === 'function' ? root.FanqieI18n.t : (text) => text;
    return {
      show: t('显示窗口'),
      quit: t('退出'),
      tooltip: t('番茄小说下载器'),
    };
  }

  // Issue #403: wires the mouse-button and tray controls. Each part stays
  // inert when its elements are missing. Returns `render(status)`.
  function mountExtras(root, doc, { invoke, toast }) {
    const mouseToggle = doc.getElementById('settingsBossKeyMouseEnabled');
    const mouseSelect = doc.getElementById('settingsBossKeyMouseButton');
    const mouseStatus = doc.getElementById('settingsBossKeyMouseStatus');
    const trayCard = doc.getElementById('traySettingsCard');
    const trayToggle = doc.getElementById('settingsCloseToTray');
    const trayStatus = doc.getElementById('settingsTrayStatus');
    const hasMouse = Boolean(mouseToggle && mouseSelect && mouseStatus);
    const hasTray = Boolean(trayCard && trayToggle && trayStatus);
    let current = null;
    let busy = false;

    function render(status) {
      current = status || current;
      if (hasMouse) {
        const mouse = current?.mouse || null;
        const described = describeMouseStatus(mouse);
        mouseStatus.textContent = described.text;
        mouseStatus.dataset.tone = described.tone;
        const unsupported = !mouse || mouse.supported === false;
        mouseToggle.checked = Boolean(mouse?.enabled) && !unsupported;
        mouseToggle.disabled = unsupported || busy;
        mouseSelect.value = mouse?.button || mouse?.default_button || 'x2';
        mouseSelect.disabled = unsupported || busy;
      }
      if (hasTray) {
        const tray = current?.tray || null;
        trayCard.hidden = false;
        const described = describeTrayStatus(tray);
        trayStatus.textContent = described.text;
        trayStatus.dataset.tone = described.tone;
        const unsupported = !tray || tray.supported === false;
        trayToggle.checked = Boolean(tray?.enabled) && !unsupported;
        trayToggle.disabled = unsupported || busy;
      }
    }

    async function run(action, payload, statusLine) {
      busy = true;
      render();
      try {
        const status = await invoke(action, payload);
        busy = false;
        render(status);
        return status;
      } catch (error) {
        busy = false;
        const message = typeof error === 'string' ? error : error?.message || String(error);
        toast(message, 'error');
        try {
          render(await invoke('boss_key_get'));
        } catch (_) {
          render();
        }
        statusLine.textContent = message;
        statusLine.dataset.tone = 'error';
        return null;
      }
    }

    if (hasMouse) {
      mouseToggle.addEventListener('change', async () => {
        const enabled = mouseToggle.checked;
        const status = await run('boss_key_mouse_set', { enabled, button: mouseSelect.value }, mouseStatus);
        if (status && enabled && status.mouse?.active) {
          toast('已开启鼠标按键隐藏窗口', 'success');
        }
      });
      mouseSelect.addEventListener('change', () => {
        run('boss_key_mouse_set', { button: mouseSelect.value }, mouseStatus);
      });
    }

    if (hasTray) {
      trayToggle.addEventListener('change', async () => {
        const enabled = trayToggle.checked;
        const status = await run('boss_key_tray_set', { enabled }, trayStatus);
        if (status && enabled && status.tray?.active) {
          toast('已开启：关闭窗口时最小化到托盘', 'success');
        }
      });
      invoke('boss_key_tray_labels', trayLabels(root)).catch(() => {});
    }

    return { render };
  }

  function pausePlayback(root) {
    const doc = root.document;
    if (doc) {
      doc.querySelectorAll('video, audio').forEach((media) => {
        try {
          if (!media.paused) media.pause();
        } catch (_) {
          /* ignore */
        }
      });
    }
    // `state` is app.js's top-level binding; only stop auto reading that runs.
    // eslint-disable-next-line no-undef
    const readerState = typeof state !== 'undefined' ? state?.reader : null;
    if (readerState?.autoRunning && typeof root.pauseReaderAuto === 'function') {
      try {
        root.pauseReaderAuto();
      } catch (_) {
        /* ignore */
      }
    }
  }

  function isDesktopTauri(root) {
    const tauri = root.__TAURI__;
    if (!tauri || typeof tauri.core?.invoke !== 'function') return false;
    if (typeof root.isMobilePlatform === 'function' && root.isMobilePlatform()) return false;
    if (typeof root.isDesktopShell === 'function') return Boolean(root.isDesktopShell());
    return !/android|iphone|ipad|ipod/i.test(root.navigator?.userAgent || '');
  }

  function mount(root) {
    const doc = root.document;
    const card = doc && doc.getElementById('bossKeySettingsCard');
    if (!card) return;
    if (!isDesktopTauri(root)) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const toggle = doc.getElementById('settingsBossKeyEnabled');
    const recorder = doc.getElementById('settingsBossKeyRecorder');
    const reset = doc.getElementById('settingsBossKeyResetButton');
    const statusLine = doc.getElementById('settingsBossKeyStatus');
    const family = platformFamily(root.navigator);
    let current = null;
    let recording = false;
    let busy = false;

    // One request at a time, so a quick "pause" then "resume" can never reach
    // the backend in the opposite order.
    let queue = Promise.resolve();
    const invoke = (action, payload = {}) => {
      const call = () => root.__TAURI__.core.invoke('dispatch', { action, payload });
      const result = queue.then(call, call);
      queue = result.catch(() => {});
      return result;
    };
    const toast = (message, type) => {
      if (typeof root.showToast === 'function') root.showToast(message, type);
    };
    const extras = mountExtras(root, doc, { invoke, toast });

    function render(status) {
      current = status || current;
      if (status) extras.render(status);
      const described = describeStatus(current, family);
      statusLine.textContent = described.text;
      statusLine.dataset.tone = described.tone;
      if (!current) return;
      const unsupported = current.supported === false;
      toggle.checked = Boolean(current.enabled) && !unsupported;
      toggle.disabled = unsupported || busy;
      reset.disabled = unsupported || busy || recording || current.shortcut === current.default_shortcut;
      // Never disable the recorder mid-recording: a disabled button loses
      // focus, and losing focus cancels the recording.
      recorder.disabled = unsupported || (busy && !recording);
      if (!recording) {
        recorder.textContent = formatShortcut(current.shortcut || DEFAULT_SHORTCUT, family);
        recorder.classList.remove('is-recording');
        recorder.setAttribute('aria-pressed', 'false');
      }
    }

    async function run(action, payload, { quiet = false } = {}) {
      busy = true;
      render();
      try {
        const status = await invoke(action, payload);
        busy = false;
        render(status);
        return status;
      } catch (error) {
        busy = false;
        const message = typeof error === 'string' ? error : error?.message || String(error);
        if (!quiet) toast(message, 'error');
        try {
          render(await invoke('boss_key_get'));
        } catch (_) {
          render();
        }
        if (!quiet) {
          statusLine.textContent = message;
          statusLine.dataset.tone = 'error';
        }
        return null;
      }
    }

    async function stopRecording(accelerator) {
      if (!recording) return;
      recording = false;
      recorder.classList.remove('is-recording');
      recorder.setAttribute('aria-pressed', 'false');
      if (accelerator) {
        const status = await run('boss_key_set', { shortcut: accelerator });
        if (status && status.registered) {
          toast(`快捷键已改为 ${formatShortcut(status.shortcut, family)}`, 'success');
        } else if (status && !status.enabled) {
          toast(`快捷键已改为 ${formatShortcut(status.shortcut, family)}，打开开关后生效`, 'info');
        }
      } else {
        await run('boss_key_pause', { paused: false }, { quiet: true });
      }
    }

    recorder.addEventListener('click', async () => {
      if (recording || busy || !current) return;
      recording = true;
      recorder.classList.add('is-recording');
      recorder.setAttribute('aria-pressed', 'true');
      recorder.textContent = '请按下新的快捷键…';
      reset.disabled = true;
      // Let go of the current combination while recording, otherwise
      // pressing it would hide the window in the middle of editing.
      const status = await run('boss_key_pause', { paused: true }, { quiet: true });
      if (status) render(status);
      recorder.focus();
    });

    recorder.addEventListener('keydown', (event) => {
      if (!recording) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        stopRecording('');
        return;
      }
      const pressed = shortcutFromKeyEvent(event);
      if (pressed.accelerator) {
        stopRecording(pressed.accelerator);
        return;
      }
      if (pressed.key) {
        statusLine.textContent = '请同时按住 Ctrl、Alt 或 Win/⌘ 中的至少一个，再按字母、数字或 F 键。';
        statusLine.dataset.tone = 'error';
        return;
      }
      recorder.textContent = formatPartial(pressed.modifiers, family) || '请按下新的快捷键…';
    });

    recorder.addEventListener('blur', () => {
      if (recording) stopRecording('');
    });

    toggle.addEventListener('change', async () => {
      const enabled = toggle.checked;
      const status = await run('boss_key_set', { enabled });
      if (status && enabled && status.registered) {
        toast(`已开启，按 ${formatShortcut(status.shortcut, family)} 隐藏或恢复窗口`, 'success');
      }
    });

    reset.addEventListener('click', async () => {
      const status = await run('boss_key_set', { shortcut: current?.default_shortcut || DEFAULT_SHORTCUT });
      if (status) toast(`已恢复默认快捷键 ${formatShortcut(status.shortcut, family)}`, 'success');
    });

    invoke('boss_key_get')
      .then((status) => {
        render(status);
        // A combination the user picked that no longer registers (another
        // program took it) is worth a heads-up; the untouched default only
        // reports in the settings card.
        if (status && status.enabled && status.customized && status.error) {
          toast(status.error, 'error');
        }
      })
      .catch(() => render(null));

    root.__TAURI__.event?.listen?.(HIDDEN_EVENT, () => pausePlayback(root));
  }

  return {
    HIDDEN_EVENT,
    DEFAULT_SHORTCUT,
    keyFromCode,
    shortcutFromKeyEvent,
    platformFamily,
    formatShortcut,
    formatPartial,
    describeStatus,
    describeMouseStatus,
    describeTrayStatus,
    trayLabels,
    pausePlayback,
    isDesktopTauri,
    mount,
  };
});
