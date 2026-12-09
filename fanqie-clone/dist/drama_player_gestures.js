/* 短剧播放器手势层（参考 fqapp 的播放器手势思路，按本项目结构从头实现）。
 *
 * 对比结论：
 * - 保留原生 <video controls>：进度条、音量、画中画、全屏、键盘操作和读屏
 *   支持都由系统提供，各平台行为一致；fqapp 是 Flutter，没有原生控件只能自绘。
 * - 在原生控件之上补 fqapp 有而我们缺的手势：竖屏上下滑切集（视频流）、
 *   长按 2 倍速、横滑调进度、双击暂停/播放、横屏防误触锁、倍速档位；
 *   横屏时左半边上下滑调亮度、右半边调音量（移动端尽力：iOS 不允许网页改音量，
 *   亮度用画面滤镜模拟）。
 * - 原生控制条所在的底部一条不接手势，免得和拖进度条抢事件。
 * - 手势默认关闭（底栏“手势”按钮打开，记在本机），关着时点击、长按、滚轮、右键都保持原样；
 *   倍速按钮是新增按钮，不改原有操作，始终可用。
 *
 * 纯计算部分导出给 Node 测试；DOM 部分只在浏览器里挂到 window.FanqieDramaGestures。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaGestures = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DRAG_THRESHOLD = 12;
  const LONG_PRESS_MS = 450;
  const DOUBLE_TAP_MS = 300;
  const CONTROL_BAR_PX = 56;
  const MAX_SEEK_SPAN_S = 120;
  const FAST_RATE = 2;
  const RATE_STEPS = [0.75, 1, 1.25, 1.5, 2, 3];
  const RATE_STORAGE_KEY = 'fanqie.media.playbackRate';
  const GESTURE_STORAGE_KEY = 'fanqie.media.gestures';
  const WHEEL_STEP = 120;
  const WHEEL_COOLDOWN_MS = 800;

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
  }

  /** 拖动超过阈值后定方向：横向调进度，纵向切集 / 调音量亮度。 */
  function classifyDrag(dx, dy, threshold = DRAG_THRESHOLD) {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < threshold) return null;
    return ax > ay ? 'horizontal' : 'vertical';
  }

  /** 纵向手势的含义：竖屏切集；横屏左半亮度、右半音量。 */
  function verticalAction({ landscape, startX, width }) {
    if (!landscape) return 'episode';
    return startX < width / 2 ? 'brightness' : 'volume';
  }

  /** 横滑一整屏 = min(时长, 120 秒)，短剧一集一两分钟，整屏差不多就是一整集。 */
  function seekTarget(startTime, dx, width, duration) {
    if (!Number.isFinite(duration) || duration <= 0 || !(width > 0)) return clamp(startTime, 0, Math.max(0, duration || 0));
    const span = Math.min(duration, MAX_SEEK_SPAN_S);
    return clamp(startTime + (dx / width) * span, 0, duration);
  }

  /** 上滑看下一集、下滑回上一集；距离够长或甩得够快才算。 */
  function episodeSwipe(dy, height, elapsedMs) {
    const distance = Math.abs(dy);
    const velocity = elapsedMs > 0 ? distance / elapsedMs : 0;
    const far = distance >= Math.max(60, height * 0.18);
    const flick = distance >= 30 && velocity >= 0.5;
    if (!far && !flick) return 0;
    return dy < 0 ? 1 : -1;
  }

  /** 上滑调高、下滑调低；滑过 80% 屏高从 0 到 1。 */
  function adjustLevel(start, dy, height) {
    if (!(height > 0)) return clamp(start, 0, 1);
    return clamp(start - dy / (height * 0.8), 0, 1);
  }

  /** 亮度档位 0..1 映射到画面滤镜：0.5 是原样。 */
  function brightnessFilter(level) {
    const value = 0.3 + clamp(level, 0, 1) * 1.4;
    return Math.abs(value - 1) < 0.001 ? '' : `brightness(${value.toFixed(2)})`;
  }

  function nextRate(current) {
    const index = RATE_STEPS.findIndex((rate) => Math.abs(rate - current) < 0.001);
    return RATE_STEPS[(index + 1) % RATE_STEPS.length] ?? 1;
  }

  function normalizeRate(value) {
    const rate = Number(value);
    return RATE_STEPS.find((step) => Math.abs(step - rate) < 0.001) ?? 1;
  }

  function formatRate(rate) {
    return `${Number(rate).toString()}×`;
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(total / 60);
    return `${minutes}:${String(total % 60).padStart(2, '0')}`;
  }

  /** 起点落在原生控制条（底部一条）里时不接手势。 */
  function inControlBar(clientY, rect, barPx = CONTROL_BAR_PX) {
    return clientY >= rect.bottom - barPx;
  }

  function readStoredRate(storage) {
    try {
      return normalizeRate(storage?.getItem(RATE_STORAGE_KEY) ?? 1);
    } catch (_) {
      return 1;
    }
  }

  /**
   * 把手势挂到播放器上。
   * opts: { stage, video, footerActions, step(delta), canStep(delta), isLandscape() }
   */
  /** 手势开关：只有明确存过 '1' 才算开，默认关。 */
  function readGestureSetting(storage) {
    try {
      return storage?.getItem(GESTURE_STORAGE_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function attach(opts) {
    const { stage, video } = opts || {};
    if (!stage || !video || typeof document === 'undefined') return null;
    const storage = (() => {
      try {
        return window.localStorage;
      } catch (_) {
        return null;
      }
    })();
    const state = {
      pointer: null,
      longTimer: 0,
      fastActive: false,
      rateBeforeFast: 1,
      lastTapAt: 0,
      locked: false,
      brightness: 0.5,
      rate: readStoredRate(storage),
      gestures: readGestureSetting(storage),
      wheelSum: 0,
      wheelAt: 0,
      hudTimer: 0,
    };

    const hud = document.createElement('div');
    hud.className = 'player-gesture-hud hidden';
    hud.setAttribute('aria-live', 'polite');
    stage.appendChild(hud);

    const lockButton = document.createElement('button');
    lockButton.type = 'button';
    lockButton.className = 'player-lock-button';
    lockButton.setAttribute('aria-pressed', 'false');
    stage.appendChild(lockButton);

    const rateButton = document.createElement('button');
    rateButton.type = 'button';
    rateButton.className = 'player-icon-button player-rate-button';
    if (opts.footerActions) opts.footerActions.insertBefore(rateButton, opts.footerActions.firstChild);

    const gestureButton = document.createElement('button');
    gestureButton.type = 'button';
    gestureButton.className = 'player-icon-button player-gesture-button';
    if (opts.footerActions) opts.footerActions.insertBefore(gestureButton, rateButton);

    function showHud(text, sticky = false) {
      hud.textContent = text;
      hud.classList.remove('hidden');
      window.clearTimeout(state.hudTimer);
      if (!sticky) state.hudTimer = window.setTimeout(() => hud.classList.add('hidden'), 900);
    }

    function hideHud() {
      window.clearTimeout(state.hudTimer);
      hud.classList.add('hidden');
    }

    function applyRate(rate) {
      state.rate = normalizeRate(rate);
      video.defaultPlaybackRate = state.rate;
      if (!state.fastActive) video.playbackRate = state.rate;
      rateButton.textContent = formatRate(state.rate);
      rateButton.setAttribute('aria-label', `播放速度 ${formatRate(state.rate)}`);
      rateButton.title = '切换播放速度';
    }

    function renderLock() {
      const label = state.locked ? '解锁屏幕' : '锁定屏幕';
      // 线框 SVG 图标，跟随按钮文字颜色；静态字符串，不含外部内容。
      lockButton.innerHTML = state.locked
        ? '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zM9 6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9V6zm9 14H6V10h12v10zm-6-3c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2z"/></svg>'
        : '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h2c0-1.66 1.34-3 3-3s3 1.34 3 3v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm0 12H6V10h12v10z"/></svg>';
      lockButton.setAttribute('aria-label', label);
      lockButton.title = label;
      lockButton.setAttribute('aria-pressed', state.locked ? 'true' : 'false');
      stage.closest('.player-overlay')?.classList.toggle('player-locked', state.locked);
      if (state.locked) video.removeAttribute('controls');
      else video.setAttribute('controls', '');
    }

    function renderGestures() {
      const label = state.gestures ? '播放器手势（已开启）' : '播放器手势（已关闭）';
      gestureButton.textContent = '手势';
      gestureButton.classList.toggle('active', state.gestures);
      gestureButton.setAttribute('aria-pressed', state.gestures ? 'true' : 'false');
      gestureButton.setAttribute('aria-label', label);
      gestureButton.title = label;
      // 锁屏只为防手势误触，手势关着时不显示。
      lockButton.classList.toggle('hidden', !state.gestures);
    }

    function setLocked(locked) {
      state.locked = Boolean(locked);
      renderLock();
      showHud(state.locked ? '已锁定，点锁形按钮解锁' : '已解锁');
    }

    function stopFast() {
      window.clearTimeout(state.longTimer);
      state.longTimer = 0;
      if (!state.fastActive) return;
      state.fastActive = false;
      video.playbackRate = state.rateBeforeFast || state.rate;
      hideHud();
    }

    function resetSlide() {
      video.style.transition = 'transform 0.18s ease-out';
      video.style.transform = '';
    }

    function onPointerDown(event) {
      if (!state.gestures || event.pointerType === 'mouse' || state.locked) return;
      if (event.target !== video && event.target !== stage) return;
      if (video.classList.contains('hidden')) return;
      const rect = video.getBoundingClientRect();
      if (inControlBar(event.clientY, rect)) return;
      state.pointer = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        at: performance.now(),
        rect,
        mode: null,
        startTime: video.currentTime || 0,
        startVolume: video.volume,
        startBrightness: state.brightness,
        seekTo: null,
      };
      window.clearTimeout(state.longTimer);
      state.longTimer = window.setTimeout(() => {
        const pointer = state.pointer;
        if (!pointer || pointer.mode || video.paused) return;
        pointer.mode = 'fast';
        state.fastActive = true;
        state.rateBeforeFast = video.playbackRate || state.rate;
        video.playbackRate = FAST_RATE;
        showHud(`${formatRate(FAST_RATE)} 倍速播放中`, true);
      }, LONG_PRESS_MS);
    }

    function onPointerMove(event) {
      const pointer = state.pointer;
      if (!pointer || pointer.id !== event.pointerId || pointer.mode === 'fast') return;
      const dx = event.clientX - pointer.x;
      const dy = event.clientY - pointer.y;
      if (!pointer.mode) {
        const direction = classifyDrag(dx, dy);
        if (!direction) return;
        window.clearTimeout(state.longTimer);
        pointer.mode = direction === 'horizontal'
          ? 'seek'
          : verticalAction({
            landscape: Boolean(opts.isLandscape?.()),
            startX: pointer.x - pointer.rect.left,
            width: pointer.rect.width,
          });
      }
      event.preventDefault?.();
      const { width, height } = pointer.rect;
      if (pointer.mode === 'seek') {
        const duration = video.duration;
        if (!Number.isFinite(duration) || duration <= 0) return;
        pointer.seekTo = seekTarget(pointer.startTime, dx, width, duration);
        const delta = Math.round(pointer.seekTo - pointer.startTime);
        showHud(`${formatClock(pointer.seekTo)} / ${formatClock(duration)}（${delta >= 0 ? '+' : ''}${delta} 秒）`, true);
      } else if (pointer.mode === 'episode') {
        const allowed = opts.canStep?.(dy < 0 ? 1 : -1);
        video.style.transition = '';
        video.style.transform = `translateY(${Math.round(dy * (allowed ? 0.5 : 0.15))}px)`;
      } else if (pointer.mode === 'volume') {
        const level = adjustLevel(pointer.startVolume, dy, height);
        video.volume = level;
        if (level > 0 && video.muted) video.muted = false;
        showHud(`音量 ${Math.round(level * 100)}%`, true);
      } else if (pointer.mode === 'brightness') {
        state.brightness = adjustLevel(pointer.startBrightness, dy, height);
        video.style.filter = brightnessFilter(state.brightness);
        showHud(`亮度 ${Math.round(state.brightness * 100)}%`, true);
      }
    }

    function onPointerUp(event) {
      const pointer = state.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      state.pointer = null;
      window.clearTimeout(state.longTimer);
      if (pointer.mode === 'fast') {
        stopFast();
        return;
      }
      if (pointer.mode === 'seek') {
        if (pointer.seekTo != null && event.type !== 'pointercancel') video.currentTime = pointer.seekTo;
        hideHud();
        return;
      }
      if (pointer.mode === 'episode') {
        const dy = event.clientY - pointer.y;
        const delta = event.type === 'pointercancel' ? 0 : episodeSwipe(dy, pointer.rect.height, performance.now() - pointer.at);
        resetSlide();
        if (delta && opts.canStep?.(delta)) opts.step?.(delta);
        else if (delta) showHud(delta > 0 ? '已经是最后一集' : '已经是第一集');
        return;
      }
      if (pointer.mode === 'volume' || pointer.mode === 'brightness') {
        window.setTimeout(hideHud, 400);
        return;
      }
      // 没拖动：触屏双击暂停 / 播放（单击交给原生控件显示控制条）。
      if (event.pointerType === 'touch' && event.type !== 'pointercancel') {
        const now = performance.now();
        if (now - state.lastTapAt < DOUBLE_TAP_MS) {
          state.lastTapAt = 0;
          if (video.paused) void video.play()?.catch?.(() => {});
          else video.pause();
          showHud(video.paused ? '已暂停' : '继续播放');
        } else {
          state.lastTapAt = now;
        }
      }
    }

    function onWheel(event) {
      if (!state.gestures || state.locked || video.classList.contains('hidden') || event.ctrlKey) return;
      const now = performance.now();
      if (now - state.wheelAt < WHEEL_COOLDOWN_MS) {
        event.preventDefault();
        return;
      }
      state.wheelSum += event.deltaY;
      if (Math.abs(state.wheelSum) < WHEEL_STEP) return;
      const delta = state.wheelSum > 0 ? 1 : -1;
      state.wheelSum = 0;
      state.wheelAt = now;
      event.preventDefault();
      if (opts.canStep?.(delta)) opts.step?.(delta);
      else showHud(delta > 0 ? '已经是最后一集' : '已经是第一集');
    }

    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove, { passive: false });
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('contextmenu', (event) => {
      if (state.fastActive || (state.gestures && event.target === video)) event.preventDefault();
    });
    lockButton.addEventListener('click', (event) => {
      event.stopPropagation();
      setLocked(!state.locked);
    });
    gestureButton.addEventListener('click', () => {
      state.gestures = !state.gestures;
      if (!state.gestures) {
        stopFast();
        state.pointer = null;
        if (state.locked) setLocked(false);
        resetSlide();
      }
      try {
        storage?.setItem(GESTURE_STORAGE_KEY, state.gestures ? '1' : '0');
      } catch (_) {
        /* 忽略 */
      }
      renderGestures();
      showHud(state.gestures ? '手势已开启：上下滑切集、长按倍速、横滑调进度、双击暂停' : '手势已关闭');
    });
    rateButton.addEventListener('click', () => {
      applyRate(nextRate(state.rate));
      try {
        storage?.setItem(RATE_STORAGE_KEY, String(state.rate));
      } catch (_) {
        /* 忽略 */
      }
      showHud(`播放速度 ${formatRate(state.rate)}`);
    });
    // 换源会把 playbackRate 重置成 defaultPlaybackRate，这里再兜一次。
    video.addEventListener('loadedmetadata', () => {
      if (!state.fastActive) video.playbackRate = state.rate;
      resetSlide();
    });
    applyRate(state.rate);
    renderLock();
    renderGestures();

    return {
      /** 关播放器 / 退出横屏时调用：解锁、恢复倍速和画面。 */
      reset() {
        stopFast();
        state.pointer = null;
        if (state.locked) {
          state.locked = false;
          renderLock();
        }
        resetSlide();
        hideHud();
      },
      isLocked: () => state.locked,
      currentRate: () => state.rate,
      gesturesEnabled: () => state.gestures,
    };
  }

  return {
    attach,
    classifyDrag,
    verticalAction,
    seekTarget,
    episodeSwipe,
    adjustLevel,
    brightnessFilter,
    nextRate,
    normalizeRate,
    formatRate,
    formatClock,
    inControlBar,
    RATE_STEPS,
    RATE_STORAGE_KEY,
    GESTURE_STORAGE_KEY,
    readGestureSetting,
  };
});
