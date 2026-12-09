/*
 * Issue #362: on an outdated system WebView the app hung forever on
 * "正在建立本地连接并同步状态...". `String.prototype.replaceAll` (Chrome 85) threw inside
 * the first render, before bootstrap could update the overlay or reveal the
 * shell, so the user saw the initial text and nothing else.
 *
 * This file is deliberately plain ES5 and loads before every other script:
 *   1. polyfill the few newer built-ins the app calls at runtime;
 *   2. if the WebView is older than the syntax the app needs, say so instead of
 *      hanging;
 *   3. if startup still has not finished after a while, show the error that
 *      stopped it and a reload button, never an endless spinner.
 */
(function () {
  'use strict';

  var MIN_CHROME = 80; // optional chaining / nullish coalescing
  var BOOT_WATCHDOG_MS = 20000;

  function define(target, name, value) {
    if (target[name]) return;
    try {
      Object.defineProperty(target, name, { value: value, configurable: true, writable: true });
    } catch (error) {
      target[name] = value;
    }
  }

  define(String.prototype, 'replaceAll', function (search, replacement) {
    if (search instanceof RegExp) {
      if (!search.global) throw new TypeError('replaceAll must be called with a global RegExp');
      return String(this).replace(search, replacement);
    }
    var text = String(this);
    var needle = String(search);
    if (typeof replacement === 'function') {
      var parts = text.split(needle);
      var out = parts[0];
      var offset = parts[0].length;
      for (var i = 1; i < parts.length; i += 1) {
        out += String(replacement(needle, offset, text)) + parts[i];
        offset += needle.length + parts[i].length;
      }
      return out;
    }
    // Literal replacement (the app never relies on `$&`-style patterns).
    return text.split(needle).join(String(replacement));
  });

  define(Object, 'hasOwn', function (object, key) {
    if (object === null || object === undefined) {
      throw new TypeError('Cannot convert undefined or null to object');
    }
    return Object.prototype.hasOwnProperty.call(Object(object), key);
  });

  function at(index) {
    var length = this.length >>> 0;
    var relative = Math.trunc ? Math.trunc(Number(index) || 0) : parseInt(index, 10) || 0;
    var k = relative >= 0 ? relative : length + relative;
    return k < 0 || k >= length ? undefined : this[k];
  }
  define(Array.prototype, 'at', at);
  define(String.prototype, 'at', at);

  // replaceChildren 要 Chrome 86：搜索记录和听书的下拉框都靠它填选项，
  // Chrome 80–85 上没有它，搜索记录整块失效，听书面板初始化到一半就抛错。
  function replaceChildren() {
    while (this.lastChild) this.removeChild(this.lastChild);
    for (var i = 0; i < arguments.length; i += 1) {
      var node = arguments[i];
      this.appendChild(node && typeof node === 'object' ? node : document.createTextNode(String(node)));
    }
  }
  var parents = [window.Element, window.Document, window.DocumentFragment];
  for (var p = 0; p < parents.length; p += 1) {
    if (parents[p] && parents[p].prototype) define(parents[p].prototype, 'replaceChildren', replaceChildren);
  }

  function chromeMajor(userAgent) {
    var match = /(?:Chrome|Chromium|CriOS)\/(\d+)/.exec(userAgent || '');
    return match ? parseInt(match[1], 10) : 0;
  }

  var errors = [];
  function remember(message) {
    if (!message) return;
    errors.push(String(message).slice(0, 300));
    if (errors.length > 5) errors.shift();
  }
  // 未捕获的异常也转给后端诊断日志：app.js 加载后才有 window.fanqieClientLog，
  // 它自己去重、限流、静默失败；这里再包一层，转发本身绝不能再抛错。
  function forwardToBackendLog(message, source, error) {
    try {
      if (!message || typeof window.fanqieClientLog !== 'function') return;
      var text = String(message);
      if (IGNORED_RUNTIME_ERRORS.test(text)) return;
      var stack = error && typeof error.stack === 'string' ? error.stack.split('\n').slice(0, 6).join('\n') : '';
      window.fanqieClientLog('error', text, source, stack);
    } catch (ignored) {
      // 只是顺手记一笔。
    }
  }
  window.addEventListener('error', function (event) {
    var message = event && (event.message || (event.error && event.error.message));
    remember(message);
    forwardToBackendLog(message, 'window.onerror', event && event.error);
    noticeRuntimeProblem(message, false);
  });
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason;
    remember(reason && (reason.message || reason));
    if (reason && reason.name === 'AbortError') return;
    forwardToBackendLog(reason && (reason.message || reason), 'unhandledrejection', reason);
    noticeRuntimeProblem(reason && (reason.message || reason), true);
  });

  function stillBooting() {
    var body = document.body;
    return !!body && /(^|\s)app-booting(\s|$)/.test(body.className);
  }

  // After startup an error nobody caught (a failed backend call inside a click
  // handler without its own try/catch) used to vanish: the button simply did
  // nothing. Tell the user, at most once every few seconds so a burst of
  // failures cannot flood the screen. Startup errors keep the boot overlay.
  var RUNTIME_NOTICE_INTERVAL_MS = 5000;
  var lastRuntimeNotice = 0;
  var IGNORED_RUNTIME_ERRORS = /ResizeObserver loop|^Script error\.?$/;
  function noticeRuntimeProblem(detail, rejected) {
    if (stillBooting() || typeof window.showToast !== 'function') return;
    var text = String(detail || '').replace(/^\s+|\s+$/g, '').slice(0, 160);
    if (!rejected && (!text || IGNORED_RUNTIME_ERRORS.test(text))) return;
    var now = Date.now();
    if (lastRuntimeNotice && now - lastRuntimeNotice < RUNTIME_NOTICE_INTERVAL_MS) return;
    lastRuntimeNotice = now;
    // 原始异常不上屏：有 view_model.js 的 userFacingError 时换成人话，原文仍在控制台。
    var friendly = text;
    try {
      var viewModel = window.LocalBackendViewModel;
      if (text && viewModel && typeof viewModel.userFacingError === 'function') {
        friendly = viewModel.userFacingError(text, '未知错误');
      }
    } catch (error) {
      friendly = text;
    }
    var message = rejected
      ? '操作未完成：' + (friendly || '未知错误')
      : '界面出现异常，如反复出现请重新加载';
    try {
      window.showToast(message, 'error');
    } catch (error) {
      // The notice itself must never become another uncaught error.
    }
  }

  function showBootProblem(title, detail) {
    if (!stillBooting()) return;
    var message = document.getElementById('bootMessage');
    if (message) message.textContent = title;
    var card = message && message.parentNode;
    if (!card || document.getElementById('bootGuardDetail')) return;
    var info = document.createElement('p');
    info.id = 'bootGuardDetail';
    info.className = 'boot-guard-detail';
    info.textContent = detail;
    card.appendChild(info);
    var reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'boot-guard-reload';
    reload.textContent = bootText('重新加载');
    reload.addEventListener('click', function () {
      window.location.reload();
    });
    card.appendChild(reload);
  }

  // #469：WebView 过旧时 i18n.js 自己就解析不了（它用了 ?? 等新语法），版本过旧的提示
  // 只能在这里翻译。选语言的规则和 i18n.js 一样：先看设置里选的语言，再看系统语言，
  // 都不是中文、英文、俄文时用英文。
  var LANGUAGE_STORAGE_KEY = 'fanqie.language';
  function matchLanguage(value) {
    var lower = String(value || '').replace(/^\s+|\s+$/g, '').toLowerCase();
    if (!lower) return '';
    if (lower === 'zh' || lower.indexOf('zh-') === 0) return 'zh-CN';
    if (lower === 'en' || lower.indexOf('en-') === 0) return 'en-US';
    if (lower === 'ru' || lower.indexOf('ru-') === 0) return 'ru-RU';
    return '';
  }
  function detectBootLanguage() {
    var stored = '';
    try {
      stored = window.localStorage ? window.localStorage.getItem(LANGUAGE_STORAGE_KEY) || '' : '';
    } catch (error) {
      stored = '';
    }
    if (stored) return matchLanguage(stored) || 'en-US';
    var candidates = [];
    try {
      if (navigator.languages && navigator.languages.length) {
        for (var n = 0; n < navigator.languages.length; n += 1) candidates.push(navigator.languages[n]);
      }
      if (navigator.language) candidates.push(navigator.language);
    } catch (error) {
      // 读不到系统语言时用英文。
    }
    for (var c = 0; c < candidates.length; c += 1) {
      var matched = matchLanguage(candidates[c]);
      if (matched) return matched;
    }
    return 'en-US';
  }
  var bootLanguage = detectBootLanguage();
  var BOOT_TEXT = {
    '重新加载': ['Reload', 'Перезагрузить'],
    '启动失败：系统 WebView 版本过旧': [
      'Startup failed: the system WebView is too old',
      'Не удалось запустить: системный WebView слишком старый',
    ],
  };
  function bootText(source) {
    var index = bootLanguage === 'en-US' ? 0 : bootLanguage === 'ru-RU' ? 1 : -1;
    var pair = BOOT_TEXT[source];
    return index >= 0 && pair ? pair[index] : source;
  }
  function oldWebViewText(version) {
    if (bootLanguage === 'en-US') {
      return 'The system WebView is too old (Chrome ' + version + '; version ' + MIN_CHROME +
        ' or newer is required). Update “Android System WebView” or “Chrome” from your app store, then reopen the app. ' +
        'If you run the app in a clone, virtual machine or cloud phone, update the WebView that comes with it.';
    }
    if (bootLanguage === 'ru-RU') {
      return 'Системный WebView слишком старый (Chrome ' + version + ', нужна версия ' + MIN_CHROME +
        ' или новее). Обновите «Android System WebView» или «Chrome» в магазине приложений и снова откройте приложение. ' +
        'Если приложение запущено в клоне, виртуальной машине или облачном телефоне, обновите их встроенный WebView.';
    }
    return '系统 WebView 版本过旧（Chrome ' + version + '，需要 ' + MIN_CHROME +
      ' 或更新）。请在应用商店更新「Android System WebView」或「Chrome」后重新打开；' +
      '在分身、虚拟机或云手机里运行时，请更新它们自带的 WebView。';
  }

  var webview = chromeMajor(navigator.userAgent);
  var webviewTooOld = webview > 0 && webview < MIN_CHROME;
  var oldWebViewHint = oldWebViewText(webview);

  function check() {
    if (!stillBooting()) return;
    if (webviewTooOld) {
      showBootProblem(bootText('启动失败：系统 WebView 版本过旧'), oldWebViewHint);
      return;
    }
    var detail = errors.length
      ? '启动时出错：' + errors.join('；')
      : '启动超过 ' + Math.round(BOOT_WATCHDOG_MS / 1000) + ' 秒仍未完成。';
    if (webview > 0) detail += '（WebView Chrome ' + webview + '）';
    showBootProblem('启动未完成，可以重新加载试试', detail + ' 如果反复出现，请把这段文字截图反馈。');
  }

  // A WebView too old to parse app.js never fires a script error we can
  // recover from, so report it as soon as the DOM is there.
  if (webviewTooOld) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        window.setTimeout(check, 1500);
      });
    } else {
      window.setTimeout(check, 1500);
    }
  }
  window.setTimeout(check, BOOT_WATCHDOG_MS);

  window.__fanqieCompat = { chromeMajor: chromeMajor, minChrome: MIN_CHROME, errors: errors, language: bootLanguage };
})();
