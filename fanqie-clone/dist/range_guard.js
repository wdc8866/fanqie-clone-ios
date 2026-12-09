// #490：设置页和阅读设置里的滑块，上下滑动页面时手指落在滑块上，会把数值改掉。
// Chromium 的滑块一按下就跳到手指的位置，滑块又占满一行，翻设置时很容易碰到；改了也没有
// 任何反馈，提问者是看到正文右边空了一大块才发现“右边距”被拨到了 58。
//
// 这里只管触屏（鼠标、触控笔、键盘照旧）：
//  - 只有横向拖动才改数值。手指先横向移动超过 8px 才算拖动；先上下移动就是在翻页面，
//    滑块不动，页面照常滚动（CSS 里给这些滑块加了 touch-action: pan-y）。
//  - 只点一下、没有横向拖动的，也不改，按下时跳过去的值还原。翻页面时停下手指那一下
//    最容易误触。
//  - 拖动开始时、松手且数值变了时各震一下。Android 用系统的触感反馈（跟随系统“触感反馈”
//    开关，不需要震动权限）；其它平台有 navigator.vibrate 就用它，没有就不震。
(() => {
  // 设置页（含阅读设置卡片）和阅读器里弹出的阅读设置对话框。听书进度条、短剧进度条这类
  // 点哪跳哪的滑块不在里面。
  const GUARDED_SELECTOR = '.view-settings input[type="range"], .rx-settings input[type="range"]';
  const DRAG_SLOP_PX = 8;
  const CHANGE_SWALLOW_MS = 600;
  const HAPTIC_MIN_INTERVAL_MS = 80;

  // 纯函数：按手指移动的距离判断这次触摸是在拖滑块（drag）、翻页面（scroll），还是还看不出（pending）。
  function classifyGesture(dx, dy, slop = DRAG_SLOP_PX) {
    const ax = Math.abs(Number(dx) || 0);
    const ay = Math.abs(Number(dy) || 0);
    if (ax < slop && ay < slop) return 'pending';
    return ax > ay ? 'drag' : 'scroll';
  }

  function isGuardedRange(target, selector = GUARDED_SELECTOR) {
    return Boolean(target && target.type === 'range' && typeof target.matches === 'function' && target.matches(selector));
  }

  function createRangeGuard({ selector = GUARDED_SELECTOR, haptic = () => {}, now = () => Date.now(), createEvent } = {}) {
    let gesture = null;
    let swallow = null;
    const makeEvent = createEvent || ((type) => new Event(type, { bubbles: true }));

    function restore(g) {
      if (String(g.el.value) !== g.start) g.el.value = g.start;
      swallow = { el: g.el, until: now() + CHANGE_SWALLOW_MS };
    }

    function startDrag(g) {
      g.mode = 'drag';
      haptic();
      // 按下时跳过去的值被拦住了，没交给页面；现在确认是在拖，补一个 input 让设置跟上。
      if (g.suppressed && String(g.el.value) !== g.start) g.el.dispatchEvent(makeEvent('input'));
    }

    function onPointerDown(event) {
      if (event.pointerType !== 'touch' || !isGuardedRange(event.target, selector)) return;
      gesture = {
        el: event.target,
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        start: String(event.target.value),
        mode: 'pending',
        suppressed: false,
      };
      swallow = null;
    }

    function onPointerMove(event) {
      const g = gesture;
      if (!g || event.pointerId !== g.id || g.mode !== 'pending') return;
      const mode = classifyGesture(event.clientX - g.x, event.clientY - g.y);
      if (mode === 'drag') startDrag(g);
      else if (mode === 'scroll') {
        g.mode = 'scroll';
        restore(g);
      }
    }

    function finish(event, cancelled) {
      const g = gesture;
      if (!g || event.pointerId !== g.id) return;
      gesture = null;
      if (g.mode === 'drag' && !cancelled) {
        if (String(g.el.value) !== g.start) haptic();
        return;
      }
      if (g.mode !== 'drag') restore(g);
    }

    // 还没确认是横向拖动时，滑块自己发出的 input 不交给页面（捕获阶段拦下）。
    function onInput(event) {
      const g = gesture;
      if (g && event.target === g.el && g.mode !== 'drag') {
        g.suppressed = true;
        if (g.mode === 'scroll' && String(g.el.value) !== g.start) g.el.value = g.start;
        event.stopImmediatePropagation();
      }
    }

    // 还原以后滑块可能还会补发一个 change，一起拦下。
    function onChange(event) {
      const g = gesture;
      if (g && event.target === g.el && g.mode !== 'drag') {
        event.stopImmediatePropagation();
        return;
      }
      if (swallow && event.target === swallow.el && now() <= swallow.until) {
        event.stopImmediatePropagation();
      }
    }

    function attach(root) {
      const opts = { capture: true, passive: true };
      root.addEventListener('pointerdown', onPointerDown, opts);
      root.addEventListener('pointermove', onPointerMove, opts);
      root.addEventListener('pointerup', (event) => finish(event, false), opts);
      root.addEventListener('pointercancel', (event) => finish(event, true), opts);
      root.addEventListener('input', onInput, true);
      root.addEventListener('change', onChange, true);
    }

    return {
      attach,
      onPointerDown,
      onPointerMove,
      onPointerUp: (event) => finish(event, false),
      onPointerCancel: (event) => finish(event, true),
      onInput,
      onChange,
      get gesture() { return gesture; },
    };
  }

  // 震一下：Android 壳交给原生（View.performHapticFeedback），其它平台试 navigator.vibrate。
  function createHaptic({ isAndroidShell, invoke, vibrate, now = () => Date.now() }) {
    let last = -Infinity;
    return () => {
      const at = now();
      if (at - last < HAPTIC_MIN_INTERVAL_MS) return;
      last = at;
      if (isAndroidShell() && typeof invoke === 'function') {
        Promise.resolve().then(() => invoke('haptic_tick')).catch(() => {});
        return;
      }
      try { vibrate?.(10); } catch (_) {}
    };
  }

  const api = { GUARDED_SELECTOR, DRAG_SLOP_PX, classifyGesture, isGuardedRange, createRangeGuard, createHaptic };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.FanqieRangeGuard = api;
  const haptic = createHaptic({
    isAndroidShell: () => Boolean(document.body?.classList?.contains('android-shell')),
    invoke: (action) => (typeof window.api === 'function' ? window.api(action) : undefined),
    vibrate: typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? navigator.vibrate.bind(navigator) : null,
  });
  createRangeGuard({ haptic }).attach(window);
})();
