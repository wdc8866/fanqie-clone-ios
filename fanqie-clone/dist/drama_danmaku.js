/* 短剧弹幕（参考 fqapp 的弹幕取数与铺轨思路，按本项目结构从头实现）。
 *
 * 取数：后端 drama_danmaku 按时间点分段取，一页 90 条；播放接近上游建议的下次取数时间
 * 就按游标续拉；拖到已取区间之外就清掉游标从目标时间重取。
 * 显示：右向左滚动，按轨道排布，轨道都占满时丢弃（密度就是轨道数和同屏上限）；
 * 视频暂停时弹幕一起停。开关、透明度、密度存在本地。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaDanmaku = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const STORAGE_KEY = 'fanqie.media.danmaku';
  const SCROLL_MS = 8000;
  const LANE_HEIGHT = 30;
  const LANE_GAP_PX = 24;
  const PREFETCH_LEAD_MS = 5000;
  const DENSITY = {
    low: { lanes: 3, maxOnScreen: 8 },
    normal: { lanes: 6, maxOnScreen: 20 },
    high: { lanes: 10, maxOnScreen: 40 },
  };
  // 弹幕是新功能，默认关：用户在弹幕设置里勾“显示弹幕”后才拉取和显示。
  // 点赞（剧集点赞 + 点弹幕点赞）是实验性的，会写进番茄账号，默认关；要登录。
  const DEFAULT_SETTINGS = Object.freeze({ enabled: false, opacity: 0.85, density: 'normal', likes: false });

  function normalizeSettings(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const opacity = Number(value.opacity);
    return {
      enabled: value.enabled === undefined ? DEFAULT_SETTINGS.enabled : Boolean(value.enabled),
      opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.2, Math.round(opacity * 100) / 100)) : DEFAULT_SETTINGS.opacity,
      density: Object.prototype.hasOwnProperty.call(DENSITY, value.density) ? value.density : DEFAULT_SETTINGS.density,
      likes: value.likes === true,
    };
  }

  function densityProfile(density) {
    return DENSITY[density] || DENSITY.normal;
  }

  /** 合并新取到的弹幕：按 id 去重，按时间点排序。 */
  function mergeItems(existing, incoming) {
    const byKey = new Map();
    for (const item of [...(existing || []), ...(incoming || [])]) {
      if (!item || typeof item.text !== 'string' || !item.text) continue;
      const offset = Math.max(0, Number(item.offset_ms) || 0);
      const key = item.id ? `id:${item.id}` : `t:${offset}:${item.text}`;
      if (!byKey.has(key)) byKey.set(key, { ...item, offset_ms: offset });
    }
    return [...byKey.values()].sort((a, b) => a.offset_ms - b.offset_ms);
  }

  /** 第一条时间点 >= ms 的下标（二分）。 */
  function indexAtOrAfter(items, ms) {
    let lo = 0;
    let hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (items[mid].offset_ms < ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** 已取区间末端：上游建议的下次取数时间，没有就用最后一条的时间。 */
  // 服务端每页都给 next_query_danmaku_list_time（本 30 秒窗口的结束点），以它为准。
  // 不能拿已有弹幕的最后时间点兜底：往回拖进度后，列表里还留着后面窗口的弹幕，
  // 用它会把中间没取的窗口当成已覆盖，那一段就一直没弹幕。
  function coveredUntil(feed) {
    if (feed.nextQueryMs > 0) return feed.nextQueryMs;
    return feed.items.length ? feed.items[feed.items.length - 1].offset_ms : feed.fromMs;
  }

  function shouldFetchMore(feed, timeMs) {
    if (!feed || feed.inflight || !feed.hasMore) return false;
    return timeMs + PREFETCH_LEAD_MS >= coveredUntil(feed);
  }

  /** 拖到已取区间前面，或者超出已取区间末端太多，就从目标时间重取。 */
  function needsSeekReload(feed, targetMs) {
    if (!feed) return false;
    if (targetMs < feed.fromMs) return true;
    return feed.hasMore && targetMs > coveredUntil(feed) + PREFETCH_LEAD_MS;
  }

  /** 选轨道：轨道尾部已经完全进入画面（留出间距）的第一条轨道；没有就返回 -1。 */
  function pickLane(laneFreeAt, nowMs, laneCount) {
    for (let lane = 0; lane < laneCount; lane += 1) {
      if ((laneFreeAt[lane] || 0) <= nowMs) return lane;
    }
    return -1;
  }

  /** 一条弹幕占用轨道的时长：它的尾巴加间距离开右边缘所需的时间。 */
  function laneBusyMs(textWidth, layerWidth) {
    const speed = (layerWidth + textWidth) / SCROLL_MS;
    return speed > 0 ? (textWidth + LANE_GAP_PX) / speed : SCROLL_MS;
  }

  function loadSettings(storage) {
    try {
      return normalizeSettings(JSON.parse(storage?.getItem(STORAGE_KEY) || '{}'));
    } catch (_) {
      return normalizeSettings({});
    }
  }

  /**
   * opts: { stage, video, footerActions, api(action, payload), current() -> {dramaId, itemId} | null }
   */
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
    let settings = loadSettings(storage);
    let feed = null;
    let cursorIndex = 0;
    let lastMs = 0;
    let laneFreeAt = [];
    let onScreen = 0;
    let frame = 0;
    let generation = 0;

    const layer = document.createElement('div');
    layer.className = 'player-danmaku-layer';
    layer.setAttribute('aria-hidden', 'true');
    stage.appendChild(layer);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'player-icon-button player-danmaku-toggle';
    toggle.textContent = '弹';
    const panel = document.createElement('div');
    panel.className = 'player-danmaku-panel hidden';
    panel.innerHTML = `
      <label class="danmaku-row"><input type="checkbox" data-danmaku="enabled"> <span>显示弹幕</span></label>
      <label class="danmaku-row"><span>透明度</span> <input type="range" min="20" max="100" step="5" data-danmaku="opacity"></label>
      <label class="danmaku-row"><span>密度</span>
        <select data-danmaku="density">
          <option value="low">稀疏</option>
          <option value="normal">适中</option>
          <option value="high">密集</option>
        </select>
      </label>
      <label class="danmaku-row"><input type="checkbox" data-danmaku="likes"> <span>点赞（实验性，要登录）</span></label>
      <div class="danmaku-row danmaku-like-row hidden">
        <button class="ghost-button" type="button" data-danmaku="episode-like">赞这一集</button>
        <span class="danmaku-like-hint">点屏幕上的弹幕可以给它点赞</span>
      </div>`;
    if (opts.footerActions) {
      opts.footerActions.insertBefore(toggle, opts.footerActions.firstChild);
      stage.closest('.player-shell, .player-overlay')?.appendChild(panel);
    }
    const inputs = {
      enabled: panel.querySelector('[data-danmaku="enabled"]'),
      opacity: panel.querySelector('[data-danmaku="opacity"]'),
      density: panel.querySelector('[data-danmaku="density"]'),
      likes: panel.querySelector('[data-danmaku="likes"]'),
      episodeLike: panel.querySelector('[data-danmaku="episode-like"]'),
      likeRow: panel.querySelector('.danmaku-like-row'),
    };
    // 本次播放里点过赞的剧集 / 弹幕，再点一次就取消（官方 CancelLike / CancelAgree）。
    const likedEpisodes = new Set();
    const likedDanmaku = new Set();
    let likeBusy = false;
    const toast = (message, type) => window.showToast?.(message, type);

    function renderSettings() {
      inputs.enabled.checked = settings.enabled;
      inputs.opacity.value = String(Math.round(settings.opacity * 100));
      inputs.density.value = settings.density;
      inputs.likes.checked = settings.likes;
      inputs.likeRow.classList.toggle('hidden', !settings.likes);
      layer.classList.toggle('is-likable', settings.likes);
      renderEpisodeLike();
      layer.style.opacity = String(settings.opacity);
      layer.classList.toggle('hidden', !settings.enabled);
      toggle.classList.toggle('active', settings.enabled);
      toggle.setAttribute('aria-pressed', settings.enabled ? 'true' : 'false');
      const label = settings.enabled ? '弹幕设置（已开启）' : '弹幕设置（已关闭）';
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }

    function saveSettings(next) {
      settings = normalizeSettings({ ...settings, ...next });
      try {
        storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch (_) {
        /* 忽略 */
      }
      renderSettings();
      if (!settings.enabled) clearScreen();
      else ensureFeed();
    }

    function renderEpisodeLike() {
      const target = opts.current?.();
      const liked = Boolean(target && likedEpisodes.has(String(target.itemId)));
      inputs.episodeLike.textContent = liked ? '已赞这一集（点击取消）' : '赞这一集';
      inputs.episodeLike.classList.toggle('active', liked);
    }

    async function likeEpisode() {
      const target = opts.current?.();
      if (!target || likeBusy) return;
      const key = String(target.itemId);
      const cancel = likedEpisodes.has(key);
      likeBusy = true;
      try {
        await opts.api('drama_episode_like', { drama_id: target.dramaId, item_id: target.itemId, cancel });
        if (cancel) likedEpisodes.delete(key);
        else likedEpisodes.add(key);
        toast(cancel ? '已取消点赞' : '已给这一集点赞', 'success');
      } catch (error) {
        toast(`点赞没成功：${error?.message || error}`, 'error');
      } finally {
        likeBusy = false;
        renderEpisodeLike();
      }
    }

    async function diggDanmaku(item, node) {
      const target = opts.current?.();
      if (!settings.likes || !target || !item?.id || likeBusy) return;
      const key = String(item.id);
      const cancel = likedDanmaku.has(key);
      likeBusy = true;
      try {
        await opts.api('drama_danmaku_digg', {
          comment_id: item.id,
          text: item.text,
          drama_id: target.dramaId,
          item_id: target.itemId,
          cancel,
        });
        if (cancel) likedDanmaku.delete(key);
        else likedDanmaku.add(key);
        node?.classList.toggle('is-liked', !cancel);
        toast(cancel ? '已取消弹幕点赞' : '已给弹幕点赞', 'success');
      } catch (error) {
        toast(`弹幕点赞没成功：${error?.message || error}`, 'error');
      } finally {
        likeBusy = false;
      }
    }

    function clearScreen() {
      layer.textContent = '';
      laneFreeAt = [];
      onScreen = 0;
    }

    function resetFeed() {
      generation += 1;
      feed = null;
      cursorIndex = 0;
      lastMs = 0;
      clearScreen();
    }

    async function fetchPage(fromMs, cursor) {
      const target = feed;
      if (!target || target.inflight) return;
      const myGeneration = generation;
      target.inflight = true;
      try {
        const page = await opts.api('drama_danmaku', {
          drama_id: target.dramaId,
          item_id: target.itemId,
          start_ms: Math.max(0, Math.floor(fromMs)),
          duration: Math.max(0, Math.round(target.duration)),
          cursor: cursor || '',
        });
        if (myGeneration !== generation || target !== feed) return;
        target.items = mergeItems(target.items, page?.items);
        target.hasMore = Boolean(page?.has_more);
        target.cursor = String(page?.cursor || '');
        target.nextQueryMs = Math.max(target.nextQueryMs || 0, Number(page?.next_query_ms) || 0);
        target.failures = 0;
        cursorIndex = indexAtOrAfter(target.items, lastMs);
      } catch (_) {
        // 弹幕只是锦上添花：失败不打扰，连续失败两次就停止本集的续拉。
        if (target === feed) {
          target.failures = (target.failures || 0) + 1;
          if (target.failures >= 2) target.hasMore = false;
        }
      } finally {
        target.inflight = false;
      }
    }

    function ensureFeed() {
      if (!settings.enabled) return;
      const current = opts.current?.();
      if (!current?.itemId || !current?.dramaId) return;
      if (feed && feed.itemId === current.itemId) return;
      resetFeed();
      feed = {
        dramaId: current.dramaId,
        itemId: current.itemId,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        items: [],
        fromMs: 0,
        cursor: '',
        hasMore: true,
        nextQueryMs: 0,
        inflight: false,
      };
      const startMs = (video.currentTime || 0) * 1000;
      feed.fromMs = startMs;
      lastMs = startMs;
      void fetchPage(startMs, '');
    }

    function emit(item, nowMs) {
      const profile = densityProfile(settings.density);
      if (onScreen >= profile.maxOnScreen) return;
      const lane = pickLane(laneFreeAt, nowMs, profile.lanes);
      if (lane < 0) return;
      const node = document.createElement('div');
      node.className = item.role ? 'danmaku-item is-role' : 'danmaku-item';
      node.textContent = item.text;
      if (item.id && likedDanmaku.has(String(item.id))) node.classList.add('is-liked');
      if (item.id) {
        node.addEventListener('click', (event) => {
          if (!settings.likes) return;
          event.stopPropagation();
          void diggDanmaku(item, node);
        });
      }
      node.style.top = `${lane * LANE_HEIGHT + 8}px`;
      layer.appendChild(node);
      const layerWidth = layer.clientWidth || stage.clientWidth || 360;
      const width = node.offsetWidth || item.text.length * 16;
      node.style.setProperty('--danmaku-distance', `-${layerWidth + width}px`);
      node.style.animationDuration = `${SCROLL_MS}ms`;
      laneFreeAt[lane] = nowMs + laneBusyMs(width, layerWidth);
      onScreen += 1;
      node.addEventListener('animationend', () => {
        node.remove();
        onScreen = Math.max(0, onScreen - 1);
      }, { once: true });
    }

    function tick() {
      frame = 0;
      if (!settings.enabled || !feed || video.paused) return;
      const nowMs = (video.currentTime || 0) * 1000;
      const wall = performance.now();
      if (nowMs < lastMs - 500 || nowMs > lastMs + 3000) {
        // 跳变（seek）：不补发中间这段的弹幕。
        cursorIndex = indexAtOrAfter(feed.items, nowMs);
      }
      while (cursorIndex < feed.items.length && feed.items[cursorIndex].offset_ms <= nowMs) {
        const item = feed.items[cursorIndex];
        cursorIndex += 1;
        if (item.offset_ms >= lastMs - 500) emit(item, wall);
      }
      lastMs = nowMs;
      if (shouldFetchMore(feed, nowMs)) void fetchPage(coveredUntil(feed), feed.cursor);
      frame = window.requestAnimationFrame(tick);
    }

    function startTicking() {
      layer.classList.remove('is-paused');
      if (!frame) frame = window.requestAnimationFrame(tick);
    }

    function pauseTicking() {
      layer.classList.add('is-paused');
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    }

    video.addEventListener('loadedmetadata', () => {
      ensureFeed();
      if (feed && !feed.duration && Number.isFinite(video.duration)) feed.duration = video.duration;
    });
    video.addEventListener('playing', () => {
      ensureFeed();
      startTicking();
    });
    video.addEventListener('pause', pauseTicking);
    video.addEventListener('emptied', pauseTicking);
    video.addEventListener('seeked', () => {
      clearScreen();
      if (!feed) return;
      const target = (video.currentTime || 0) * 1000;
      lastMs = target;
      cursorIndex = indexAtOrAfter(feed.items, target);
      if (needsSeekReload(feed, target)) {
        generation += 1;
        feed.inflight = false;
        feed.fromMs = Math.min(feed.fromMs, target);
        feed.hasMore = true;
        feed.cursor = '';
        feed.nextQueryMs = target;
        void fetchPage(target, '');
      }
    });
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      panel.classList.toggle('hidden');
    });
    inputs.enabled.addEventListener('change', () => saveSettings({ enabled: inputs.enabled.checked }));
    inputs.opacity.addEventListener('input', () => saveSettings({ opacity: Number(inputs.opacity.value) / 100 }));
    inputs.density.addEventListener('change', () => saveSettings({ density: inputs.density.value }));
    const LIKES_CONFIRM = '点赞会写进你的番茄账号（和官方 App 里点赞一样），参数按官方客户端还原，属于实验性功能。要打开吗？';
    async function confirmLikes() {
      if (typeof window.showConfirm === 'function') {
        return window.showConfirm({ title: '点赞（实验性）', message: LIKES_CONFIRM, confirmText: '打开', cancelText: '取消' });
      }
      return window.confirm(window.FanqieI18n?.t?.(LIKES_CONFIRM) || LIKES_CONFIRM);
    }
    inputs.likes.addEventListener('change', async () => {
      if (inputs.likes.checked && !(await confirmLikes())) {
        inputs.likes.checked = false;
        return;
      }
      saveSettings({ likes: inputs.likes.checked });
    });
    inputs.episodeLike.addEventListener('click', (event) => {
      event.stopPropagation();
      void likeEpisode();
    });
    document.addEventListener('click', (event) => {
      if (!panel.contains(event.target) && event.target !== toggle) panel.classList.add('hidden');
    });
    renderSettings();

    return {
      reset() {
        pauseTicking();
        resetFeed();
        panel.classList.add('hidden');
        renderEpisodeLike();
      },
      settings: () => ({ ...settings }),
    };
  }

  return {
    attach,
    normalizeSettings,
    densityProfile,
    mergeItems,
    indexAtOrAfter,
    coveredUntil,
    shouldFetchMore,
    needsSeekReload,
    pickLane,
    laneBusyMs,
    STORAGE_KEY,
    DEFAULT_SETTINGS,
  };
});
