/* 短剧播放器里的「评论」和「同系列」侧栏（参考 fqapp 播放页的评论面板与同系列剧面板，
 * 按本项目结构从头实现）。
 *
 * - 评论：边看边翻，不打断播放；支持最热/最新、加载更多、点图放大。点赞和回复仍在详情页
 *   （那里的交互更完整，保留我们原来的做法）。
 * - 同系列：后端 drama_related。实测接口只返回同一系列的其它季（官方叫「系列剧」，
 *   常见是预约中的下一季），没有续作的剧是空的，所以不叫「相关推荐」。
 *   点卡片关播放器、打开那部剧的详情。最后一集播完时，有同系列短剧才自动展开。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaPanels = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const PAGE_SIZE = 20;

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[ch]);
  }

  function formatCount(value) {
    const n = Math.max(0, Math.floor(Number(value) || 0));
    if (n >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}亿`;
    if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
    return String(n);
  }

  function commentHtml(comment) {
    const user = comment?.user || {};
    const name = String(user.user_name || '').trim() || '书友';
    const avatar = String(user.avatar_url || '').trim();
    const images = Array.isArray(comment?.images) ? comment.images.slice(0, 9) : [];
    const digg = Number(comment?.digg_count || 0);
    const replies = Number(comment?.reply_count || 0);
    return `
      <article class="player-panel-comment">
        <div class="player-panel-avatar">${avatar
          ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
          : `<span>${escapeHtml(name.slice(0, 1))}</span>`}</div>
        <div class="player-panel-comment-main">
          <div class="player-panel-comment-name">${escapeHtml(name)}</div>
          <div class="player-panel-comment-text">${escapeHtml(comment?.text || '')}</div>
          ${images.length ? `<div class="player-panel-comment-images">${images.map((url) => `<img src="${escapeHtml(url)}" alt="评论图片" title="查看大图" loading="lazy" decoding="async" referrerpolicy="no-referrer" tabindex="0">`).join('')}</div>` : ''}
          <div class="player-panel-comment-foot"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.58 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2zM9 9l4.34-4.34L12 10h9v2l-3 7H9V9zM1 9h4v12H1z"/></svg> ${digg > 0 ? escapeHtml(formatCount(digg)) : '赞'}${replies > 0 ? ` · 回复 ${escapeHtml(formatCount(replies))}` : ''}</div>
        </div>
      </article>`;
  }

  function relatedHtml(item) {
    const title = String(item?.title || '');
    const cover = String(item?.cover_url || '');
    const count = Number(item?.episode_count || 0);
    const disabled = Boolean(item?.unavailable);
    const subtitle = String(item?.subtitle || '');
    return `
      <button class="player-related-card${disabled ? ' is-disabled' : ''}" type="button" data-related-id="${escapeHtml(item?.drama_id || '')}"${disabled ? ' disabled' : ''}>
        <span class="player-related-cover">${cover
          ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
          : `<span>${escapeHtml(title.slice(0, 1) || '剧')}</span>`}</span>
        <span class="player-related-title">${escapeHtml(title)}</span>
        <span class="player-related-meta">${escapeHtml(subtitle || (disabled ? '暂不可播' : count > 0 ? `共 ${count} 集` : ''))}</span>
      </button>`;
  }

  /**
   * opts: { overlay, footerActions, video, api(action, payload), dramaId(), isLastEpisode(),
   *         openDrama(id), previewImage(src, img) }
   */
  const AUTO_RELATED_KEY = 'fanqie.media.autoRelated';

  /** 播完最后一集自动展开推荐：新行为，默认关，只有存过 '1' 才开。 */
  function readAutoRelated(storage) {
    try {
      return storage?.getItem(AUTO_RELATED_KEY) === '1';
    } catch (_) {
      return false;
    }
  }

  function attach(opts) {
    const { overlay, video } = opts || {};
    if (!overlay || typeof document === 'undefined') return null;
    const shell = overlay.querySelector('.player-shell') || overlay;
    const state = {
      open: '',
      dramaId: '',
      comments: { items: [], cursor: '', hasMore: false, busy: false, error: '', sort: 'hot', total: 0 },
      related: { items: [], busy: false, error: '', loaded: false },
    };

    const panel = document.createElement('aside');
    panel.className = 'player-side-panel hidden';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '剧内面板');
    panel.innerHTML = `
      <div class="player-side-head">
        <div class="player-side-tabs" role="tablist">
          <button type="button" role="tab" data-side-tab="comments">评论<span data-side-total></span></button>
          <button type="button" role="tab" data-side-tab="related">同系列</button>
        </div>
        <button class="player-icon-button" type="button" data-side-close aria-label="关闭面板">✕</button>
      </div>
      <div class="player-side-sort" data-side-sort>
        <button type="button" data-side-sort-value="hot">最热</button>
        <button type="button" data-side-sort-value="new">最新</button>
      </div>
      <label class="player-side-auto hidden" data-side-auto><input type="checkbox" data-side-auto-input> <span>播完最后一集自动展开</span></label>
      <div class="player-side-body" data-side-body></div>
      <button class="ghost-button player-side-more hidden" type="button" data-side-more>加载更多</button>`;
    shell.appendChild(panel);
    const body = panel.querySelector('[data-side-body]');
    const more = panel.querySelector('[data-side-more]');
    const sortBar = panel.querySelector('[data-side-sort]');
    const autoRow = panel.querySelector('[data-side-auto]');
    const autoInput = panel.querySelector('[data-side-auto-input]');
    const storage = (() => {
      try {
        return window.localStorage;
      } catch (_) {
        return null;
      }
    })();
    autoInput.checked = readAutoRelated(storage);
    autoInput.addEventListener('change', () => {
      try {
        storage?.setItem(AUTO_RELATED_KEY, autoInput.checked ? '1' : '0');
      } catch (_) {
        /* 忽略 */
      }
    });

    const commentsButton = document.createElement('button');
    commentsButton.type = 'button';
    commentsButton.className = 'player-icon-button player-comments-button';
    commentsButton.textContent = '评论';
    const relatedButton = document.createElement('button');
    relatedButton.type = 'button';
    relatedButton.className = 'player-icon-button player-related-button';
    relatedButton.textContent = '系列';
    if (opts.footerActions) {
      opts.footerActions.insertBefore(relatedButton, opts.footerActions.firstChild);
      opts.footerActions.insertBefore(commentsButton, opts.footerActions.firstChild);
    }

    function syncDrama() {
      const id = String(opts.dramaId?.() || '');
      if (id === state.dramaId) return;
      state.dramaId = id;
      state.comments = { items: [], cursor: '', hasMore: false, busy: false, error: '', sort: state.comments.sort, total: 0 };
      state.related = { items: [], busy: false, error: '', loaded: false };
    }

    function render() {
      panel.classList.toggle('hidden', !state.open);
      overlay.classList.toggle('player-side-open', Boolean(state.open));
      panel.querySelectorAll('[data-side-tab]').forEach((tab) => {
        const active = tab.dataset.sideTab === state.open;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      commentsButton.classList.toggle('active', state.open === 'comments');
      relatedButton.classList.toggle('active', state.open === 'related');
      const total = panel.querySelector('[data-side-total]');
      if (total) total.textContent = state.comments.total > 0 ? ` ${formatCount(state.comments.total)}` : '';
      sortBar.classList.toggle('hidden', state.open !== 'comments');
      autoRow.classList.toggle('hidden', state.open !== 'related');
      sortBar.querySelectorAll('[data-side-sort-value]').forEach((button) => {
        button.classList.toggle('active', button.dataset.sideSortValue === state.comments.sort);
      });
      if (state.open === 'comments') {
        const st = state.comments;
        if (!st.items.length) {
          body.innerHTML = `<div class="media-empty">${escapeHtml(st.busy ? '正在加载评论…' : st.error || '暂无评论，快来抢沙发。')}</div>`;
        } else {
          body.innerHTML = st.items.map(commentHtml).join('');
        }
        more.classList.toggle('hidden', !st.hasMore || !st.items.length);
        more.disabled = st.busy;
      } else if (state.open === 'related') {
        const st = state.related;
        if (!st.items.length) {
          body.innerHTML = `<div class="media-empty">${escapeHtml(st.busy ? '正在加载同系列短剧…' : st.error || '暂无同系列短剧')}</div>`;
        } else {
          body.innerHTML = `<div class="player-related-grid">${st.items.map(relatedHtml).join('')}</div>`;
        }
        more.classList.add('hidden');
      }
    }

    async function loadComments(reset) {
      const st = state.comments;
      if (st.busy || !state.dramaId) return;
      const dramaId = state.dramaId;
      st.busy = true;
      if (reset) {
        st.items = [];
        st.cursor = '';
      }
      render();
      try {
        const page = await opts.api('drama_comments', { drama_id: dramaId, count: PAGE_SIZE, cursor: st.cursor, sort: st.sort });
        if (dramaId !== state.dramaId || st !== state.comments) return;
        const items = Array.isArray(page?.items) ? page.items : [];
        st.items = reset ? items : st.items.concat(items);
        st.cursor = String(page?.cursor || '');
        st.hasMore = Boolean(page?.has_more) && items.length > 0;
        st.total = Number(page?.total || st.items.length || 0);
        st.error = '';
      } catch (error) {
        st.error = (typeof window !== 'undefined' && window.userErrorText?.(error, '评论加载失败')) || '评论加载失败';
      } finally {
        st.busy = false;
        if (st === state.comments) render();
      }
    }

    async function loadRelated() {
      const st = state.related;
      if (st.busy || st.loaded || !state.dramaId) return;
      const dramaId = state.dramaId;
      st.busy = true;
      render();
      try {
        const page = await opts.api('drama_related', { drama_id: dramaId });
        if (dramaId !== state.dramaId || st !== state.related) return;
        st.items = Array.isArray(page?.items) ? page.items : [];
        st.loaded = true;
        st.error = '';
      } catch (error) {
        st.error = (typeof window !== 'undefined' && window.userErrorText?.(error, '同系列加载失败')) || '同系列加载失败';
      } finally {
        st.busy = false;
        if (st === state.related) render();
      }
    }

    function show(tab) {
      syncDrama();
      state.open = tab;
      render();
      if (tab === 'comments' && !state.comments.items.length && !state.comments.busy) void loadComments(true);
      if (tab === 'related') void loadRelated();
    }

    function hide() {
      state.open = '';
      render();
    }

    commentsButton.addEventListener('click', () => (state.open === 'comments' ? hide() : show('comments')));
    relatedButton.addEventListener('click', () => (state.open === 'related' ? hide() : show('related')));
    panel.addEventListener('click', (event) => {
      const target = event.target;
      const tab = target.closest?.('[data-side-tab]');
      if (tab) return show(tab.dataset.sideTab);
      if (target.closest?.('[data-side-close]')) return hide();
      const sort = target.closest?.('[data-side-sort-value]');
      if (sort && sort.dataset.sideSortValue !== state.comments.sort) {
        state.comments.sort = sort.dataset.sideSortValue;
        return void loadComments(true);
      }
      if (target.closest?.('[data-side-more]')) return void loadComments(false);
      const image = target.closest?.('.player-panel-comment-images img');
      if (image) {
        event.stopPropagation();
        return opts.previewImage?.(image.currentSrc || image.src, image);
      }
      const card = target.closest?.('[data-related-id]');
      if (card && !card.disabled && card.dataset.relatedId) {
        hide();
        opts.openDrama?.(card.dataset.relatedId);
      }
      return undefined;
    });
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.open) {
        event.stopPropagation();
        hide();
      }
    });
    video?.addEventListener('ended', async () => {
      // 自动展开默认关；关着时也不发请求。
      if (!opts.isLastEpisode?.() || !readAutoRelated(storage)) return;
      syncDrama();
      const dramaId = state.dramaId;
      await loadRelated();
      // 多数剧没有续作，空的就不弹，免得播完突然冒出一个「暂无」。
      if (dramaId === state.dramaId && !state.open && state.related.items.length) show('related');
    });

    return {
      show,
      hide,
      isOpen: () => Boolean(state.open),
      reset() {
        hide();
        state.dramaId = '';
        syncDrama();
      },
    };
  }

  return { attach, commentHtml, relatedHtml, formatCount, escapeHtml, readAutoRelated, AUTO_RELATED_KEY };
});
