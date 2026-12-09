/* 番茄短剧 / 漫画模块前端。
 *
 * 依赖 app.js 暴露的全局能力：api()、escapeHtml()、showToast()、
 * chooseDirectory() 与 state（保存目录默认值）。两个视图各自独立，
 * 不复用小说搜索状态，避免污染 discover 面板。 */
(() => {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof window.api !== 'function') return;

  const mediaState = {
    drama: createKindState(),
    comic: createKindState(),
  };

  function createKindState() {
    return {
      items: [],
      detail: null,
      keyword: '',
      searchBusy: false,
      detailBusy: false,
      saveDir: '',
      progress: '',
      progressError: false,
      comments: createCommentsState(),
    };
  }

  /* ============ 评论区（短剧 group_type=26 / 漫画复用书评链路） ============ */

  function createCommentsState() {
    return {
      mediaId: '',
      items: [],
      cursor: '',
      hasMore: false,
      total: 0,
      sort: 'hot',
      busy: false,
      error: '',
      openReplies: {},
    };
  }

  function commentGroupType(kind) {
    // 短剧在 commentapi 的 add/reply 空间里沿用列表的 26；
    // 漫画书评与小说一致走 GROUP_TYPE_BOOK=2。
    return kind === 'drama' ? 26 : 2;
  }

  function formatCommentTime(timestamp) {
    const seconds = Number(timestamp || 0);
    if (!seconds) return '';
    try {
      return new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
    } catch (_) {
      return '';
    }
  }

  function commentBadges(comment) {
    const badges = [];
    const user = comment.user || {};
    if (comment.is_author || user.is_author) badges.push('作者');
    if (user.is_vip) badges.push('VIP');
    (Array.isArray(user.titles) ? user.titles : []).forEach((title) => {
      if (title && title.zh_title) badges.push(title.zh_title);
    });
    return badges.slice(0, 3);
  }

  const mediaDom = {
    drama: {
      form: document.getElementById('dramaSearchForm'),
      input: document.getElementById('dramaSearchInput'),
      meta: document.getElementById('dramaSearchMeta'),
      results: document.getElementById('dramaResults'),
      detail: document.getElementById('dramaDetailPanel'),
      back: document.getElementById('dramaBackButton'),
      popular: document.getElementById('dramaPopularButton'),
      rank: document.getElementById('dramaRankButton'),
      category: document.getElementById('dramaCategoryButton'),
      grid: document.querySelector('[data-view-panel="drama"] .media-grid'),
    },
    comic: {
      form: document.getElementById('comicSearchForm'),
      input: document.getElementById('comicSearchInput'),
      meta: document.getElementById('comicSearchMeta'),
      results: document.getElementById('comicResults'),
      detail: document.getElementById('comicDetailPanel'),
      back: document.getElementById('comicBackButton'),
      popular: document.getElementById('comicPopularButton'),
      category: document.getElementById('comicCategoryButton'),
      grid: document.querySelector('[data-view-panel="comic"] .media-grid'),
    },
  };

  const KIND_LABEL = { drama: '短剧', comic: '漫画' };

  function appState() {
    try {
      // app.js 的 state 是顶层 const：存在于全局词法环境，不挂在 window 上。
      return typeof state === 'object' && state ? state : null;
    } catch (_) {
      return null;
    }
  }

  function defaultSaveDir() {
    const current = appState();
    const fromSettings = String(current?.settingsForm?.save_dir || '').trim();
    if (fromSettings) return fromSettings;
    return String(current?.app?.default_download_path || '').trim();
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (!total) return '';
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${minutes}:${String(rest).padStart(2, '0')}`;
  }

  function itemIdOf(kind, item) {
    if (!item || typeof item !== 'object') return '';
    return String(kind === 'drama'
      ? (item.drama_id || item.album_id || item.id || '')
      : (item.comic_id || item.book_id || item.id || '')).trim();
  }

  /**
   * 同一部短剧 / 漫画在不同接口里的 ID 不一定一样：短剧搜索结果给的多是 series_id，
   * 详情接口给的是 album_id。书架条目按打开详情时的 ID（openId）存，记进度却用详情里的 ID，
   * 两个对不上时后端只当"不在书架"，进度就一直不动。这里把能拿到的 ID 都列出来，openId 排第一。
   */
  function mediaIdCandidates(kind) {
    const st = mediaState[kind];
    const info = (kind === 'drama' ? st.detail?.drama : st.detail?.comic) || {};
    const raw = kind === 'drama'
      ? [st.openId, info.series_id, info.album_id, info.drama_id, info.id]
      : [st.openId, info.comic_id, info.book_id, info.id];
    const out = [];
    for (const value of raw) {
      const id = String(value || '').trim();
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  }

  function lastItemKey(kind, id) {
    return kind === 'comic' ? `fanqie.comic.chapter.${id}` : `fanqie.media.last.${kind}.${id}`;
  }

  /** 本机记下的"上次看到哪一集 / 哪一话"，不管在不在书架都记。 */
  function readLocalLastItem(kind, ids) {
    for (const id of ids) {
      try {
        const value = window.localStorage.getItem(lastItemKey(kind, id));
        if (value) return String(value);
      } catch (_) {
        return '';
      }
    }
    return '';
  }

  function lastItemAtKey(kind, id) {
    return `fanqie.media.last_at.${kind}.${id}`;
  }

  /** 本机最后一次记进度的时间（毫秒），和官方云端进度比新旧用。 */
  function readLocalLastAt(kind, ids) {
    let latest = 0;
    for (const id of ids) {
      try {
        const value = Number(window.localStorage.getItem(lastItemAtKey(kind, id)) || 0);
        if (Number.isFinite(value) && value > latest) latest = value;
      } catch (_) {
        return latest;
      }
    }
    return latest;
  }

  function writeLocalLastItem(kind, ids, itemId, at = Date.now()) {
    for (const id of ids) {
      try {
        window.localStorage.setItem(lastItemKey(kind, id), String(itemId));
        window.localStorage.setItem(lastItemAtKey(kind, id), String(at));
      } catch (_) {
        return;
      }
    }
  }

  /** 该从哪一集 / 哪一话接着看：指定的 → 本机记录 → 书架记录；都不在目录里就返回空。 */
  function resumeItemId(kind, preferred) {
    const ids = mediaIdCandidates(kind);
    const valid = new Set(detailItems(kind).map((item) => item.id));
    const candidates = [String(preferred || '').trim(), readLocalLastItem(kind, ids)];
    for (const id of ids) {
      const shelfItem = window.mediaBridge?.localShelfItem?.(id);
      if (shelfItem?.last_read_chapter_id) candidates.push(String(shelfItem.last_read_chapter_id));
    }
    return candidates.find((id) => id && valid.has(id)) || '';
  }

  function renderCover(url, title) {
    if (url) {
      return `<img src="${window.escapeHtml(url)}" alt="${window.escapeHtml(title || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
    }
    const initial = String(title || KIND_LABEL.drama).trim().slice(0, 1) || '番';
    return `<div class="media-cover-fallback">${window.escapeHtml(initial)}</div>`;
  }

  function setMeta(kind, text, isError = false) {
    const el = mediaDom[kind].meta;
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('error', Boolean(isError));
  }

  function renderResults(kind) {
    const st = mediaState[kind];
    const host = mediaDom[kind].results;
    if (!host) return;
    if (!st.items.length) {
      host.innerHTML = `<div class="media-empty">${st.searchBusy ? '正在检索…' : '暂无结果。'}</div>`;
      return;
    }
    host.innerHTML = st.items.map((item) => {
      const id = itemIdOf(kind, item);
      const title = String(item.title || item.name || '未命名');
      const count = kind === 'drama'
        ? Number(item.episode_count || item.video_count || 0)
        : Number(item.chapter_count || 0);
      const metaParts = [];
      if (Number(item.rank) > 0) metaParts.push(`第 ${Number(item.rank)} 名`);
      if (item.author) metaParts.push(String(item.author));
      if (count > 0) metaParts.push(kind === 'drama' ? `${count} 集` : `${count} 话`);
      if (item.category) metaParts.push(String(item.category));
      if (item.status) metaParts.push(String(item.status));
      const desc = String(item.description || item.desc || '').trim();
      return `
        <article class="result-card media-card" data-media-id="${window.escapeHtml(id)}" tabindex="0" role="button">
          <div class="result-cover">${renderCover(item.cover_url || item.cover || '', title)}</div>
          <div class="result-body">
            <div class="result-title">${window.escapeHtml(title)}</div>
            <div class="result-meta">${window.escapeHtml(metaParts.join(' · ') || '未知信息')}</div>
            ${desc ? `<div class="media-card-desc">${window.escapeHtml(desc)}</div>` : ''}
          </div>
        </article>`;
    }).join('');
  }

  /* ---------------- 看原著 / 看完还能看 ----------------
   * 短剧：官方 reader/video/timepoint（req_type=4）给原著小说 id（字段名叫 match_video_id）和
   *   「第几集 → 原著哪一章哪一段」的对照表；有对照的集可以从那里接着读原著。
   * 漫画：官方阅读器最后一页推荐 reader/comic/last_page/recommend，详情页底部列出来。
   * 都不需要登录；接口没数据或失败就什么都不显示。
   */
  function extrasFor(kind) {
    const st = mediaState[kind];
    return st.extras && st.extras.id === st.openId ? st.extras : null;
  }

  async function loadExtras(kind, id) {
    const st = mediaState[kind];
    const official = window.fanqieOfficial;
    if (!official?.call) return;
    const extras = { id: String(id) };
    try {
      if (kind === 'drama') {
        const res = await official.call('video_timepoint', { book_id: String(id), req_type: 4 });
        const data = res?.ok ? res.data || {} : {};
        const bookId = String(data.match_video_id || '').trim();
        if (/^\d{6,}$/.test(bookId)) {
          const map = data.VideoToNovelMap && typeof data.VideoToNovelMap === 'object' ? data.VideoToNovelMap : {};
          extras.novel = { bookId, map };
        }
      } else {
        const res = await official.call('comic_last_page_recommend', { book_id: String(id) });
        const data = res?.ok ? res.data || {} : {};
        extras.recTitle = String(data.rec_comic_title || '').trim();
        extras.rec = (Array.isArray(data.rec_comic_data) ? data.rec_comic_data : [])
          .map((b) => ({
            id: String(b.book_id || ''),
            title: String(b.book_name || ''),
            cover: String(b.thumb_url || b.expand_thumb_url || ''),
            meta: [b.category, b.score ? `${b.score}分` : '', b.sub_info].filter(Boolean).join(' · '),
          }))
          .filter((b) => b.id && b.id !== String(id) && b.title)
          .slice(0, 12);
      }
    } catch (_) {
      return;
    }
    if (st.openId !== String(id)) return;
    st.extras = extras;
    renderDetail(kind);
  }

  // 剧集 → 原著位置：先找这一集自己的对照，没有就往前找最近一集有对照的。
  function novelPointFor(kind, episodeId) {
    const novel = extrasFor(kind)?.novel;
    if (!novel) return null;
    const items = detailItems(kind);
    let index = items.findIndex((item) => String(item.id) === String(episodeId));
    if (index < 0) index = 0;
    for (let i = index; i >= 0; i -= 1) {
      const entry = items[i];
      const keys = [entry.id, entry.raw?.video_id, entry.raw?.vid, entry.raw?.item_id].filter(Boolean).map(String);
      for (const key of keys) {
        const points = novel.map[key];
        if (Array.isArray(points) && points.length) {
          const point = points[0];
          if (point?.item_id) return { episode: i + 1, chapterId: String(point.item_id), para: Number(point.start_para || 0) };
        }
      }
    }
    return null;
  }

  function renderExtras(kind) {
    if (kind !== 'drama') return '';
    const novel = extrasFor(kind)?.novel;
    if (!novel) return '';
    const resume = resumeItemId(kind);
    const point = novelPointFor(kind, resume || detailItems(kind)[0]?.id);
    return `
      <div class="media-extras" data-media-extras>
        <span class="media-status">这部剧有原著小说</span>
        <div class="media-toolbar-actions">
          <button class="ghost-button" type="button" data-media-novel-open>看原著</button>
          ${point ? `<button class="ghost-button" type="button" data-media-novel-resume data-chapter="${window.escapeHtml(point.chapterId)}" data-para="${point.para}">从第 ${point.episode} 集接着读原著</button>` : ''}
        </div>
      </div>`;
  }

  function renderRecommend(kind) {
    if (kind !== 'comic') return '';
    const extras = extrasFor(kind);
    if (!extras?.rec?.length) return '';
    return `
      <section class="media-recommend">
        <div class="media-status">${window.escapeHtml(extras.recTitle || '看完还能看')}</div>
        <div class="oc-related-row">
          ${extras.rec.map((b) => `
            <button type="button" class="oc-related-card" data-media-rec-comic="${window.escapeHtml(b.id)}" title="${window.escapeHtml(b.title)}">
              ${b.cover ? `<img src="${window.escapeHtml(b.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<span class="oc-related-cover"></span>'}
              <span class="oc-related-name">${window.escapeHtml(b.title)}</span>
              <span class="rs-row-meta">${window.escapeHtml(b.meta)}</span>
            </button>`).join('')}
        </div>
      </section>`;
  }

  function renderDetail(kind) {
    const st = mediaState[kind];
    const host = mediaDom[kind].detail;
    if (!host) return;
    if (st.detailBusy) {
      host.innerHTML = '<div class="media-empty">正在读取详情…</div>';
      return;
    }
    if (!st.detail) {
      host.innerHTML = `<div class="media-empty">请选择一部${KIND_LABEL[kind]}。</div>`;
      return;
    }
    const detail = st.detail;
    const info = kind === 'drama' ? (detail.drama || {}) : (detail.comic || {});
    const list = kind === 'drama' ? (detail.episodes || []) : (detail.chapters || []);
    // feed/搜索卡片上的字段比 album_detail 全（作者、集数、竖版封面），
    // 详情缺字段时用点击的卡片补全。
    const searchItem = st.items.find((item) => itemIdOf(kind, item) === itemIdOf(kind, info)) || {};
    const title = String(info.title || info.name || searchItem.title || '未命名');
    const metaParts = [];
    const authorText = String(info.author || searchItem.author || '').trim();
    if (authorText) metaParts.push(authorText);
    if (kind === 'drama') {
      const episodeCount = Number(info.episode_count || searchItem.episode_count || list.length || 0);
      if (episodeCount > 0) metaParts.push(`${episodeCount} 集`);
    }
    if (kind === 'comic') {
      const chapterCount = Number(info.chapter_count || searchItem.chapter_count || list.length || 0);
      if (chapterCount > 0) metaParts.push(`${chapterCount} 话`);
    }
    if (info.category && info.category !== searchItem.category) metaParts.push(String(info.category));
    else if (searchItem.category && !info.category) metaParts.push(String(searchItem.category));
    const statusText = String(info.status || searchItem.status || '').trim();
    if (statusText) metaParts.push(statusText);
    const desc = String(info.description || info.desc || searchItem.description || '').trim();
    const coverUrl = String(info.cover_url || searchItem.cover_url || '').trim();
    const saveDir = st.saveDir || defaultSaveDir();
    // 书架/官方收藏的状态：决定右下角按钮是「加入」还是「移出」。
    const shelfIds = mediaState.shelfIds;
    const currentId = String(st.openId || itemIdOf(kind, info) || '').trim();
    const inShelf = shelfIds instanceof Set && currentId ? shelfIds.has(currentId) : false;
    const bridge = window.mediaBridge;
    const loggedIn = Boolean(bridge) && typeof bridge.accountStatus === 'function'
      && bridge.accountStatus() === 'logged_in';
    const officialIds = !loggedIn ? new Set()
      : (kind === 'drama' && window.fanqieOfficial?.videoShelf)
        ? window.fanqieOfficial.videoShelf.ids()
        : (typeof bridge.officialShelfIds === 'function' ? bridge.officialShelfIds() : new Set());
    const inOfficial = officialIds instanceof Set && currentId ? officialIds.has(currentId) : false;
    const rows = list.map((entry, index) => {
      const id = String(kind === 'drama'
        ? (entry.item_id || entry.video_id || entry.id || '')
        : (entry.chapter_id || entry.item_id || entry.id || '')).trim();
      const entryIndex = Number(entry.index || 0) || (index + 1);
      const rowTitle = String(entry.title || entry.name || (kind === 'drama' ? `第 ${index + 1} 集` : `第 ${index + 1} 话`));
      const meta = [];
      const duration = formatDuration(entry.duration || entry.duration_sec || 0);
      if (duration) meta.push(duration);
      if (kind === 'comic' && Number(entry.image_count || 0) > 0) {
        meta.push(`${Number(entry.image_count)} 张`);
      }
      if (entry.need_pay || entry.is_paid) meta.push('付费');
      // 短剧行给「播放」、漫画行给「阅读」，与下载并列，在线消费内容不再
      // 需要先落盘。
      const openAttr = kind === 'drama' ? 'data-play-id' : 'data-read-id';
      const openLabel = kind === 'drama' ? '播放' : '阅读';
      const paywalled = Boolean(entry.need_pay || entry.is_paid);
      return `
        <div class="media-row" data-media-id="${window.escapeHtml(id)}" data-index="${entryIndex}">
          <div class="media-row-index">${String(index + 1).padStart(2, '0')}</div>
          <div class="media-row-main">
            <div class="media-row-title">${window.escapeHtml(rowTitle)}</div>
            <div class="media-row-meta">${window.escapeHtml(meta.join(' · '))}</div>
          </div>
          <div class="media-row-actions">
            <button class="accent-button media-row-primary" type="button" ${openAttr}="${window.escapeHtml(id)}"${paywalled ? ' title="该章节可能需要购买/登录"' : ''}>${openLabel}</button>
            <button class="ghost-button media-row-action" type="button" data-download-id="${window.escapeHtml(id)}">下载</button>
          </div>
        </div>`;
    }).join('');
    host.innerHTML = `
      <div class="media-detail">
        <div class="media-detail-head">
          <div class="media-cover">${renderCover(coverUrl, title)}</div>
          <div class="media-info">
            <div class="media-title" title="${window.escapeHtml(title)}">${window.escapeHtml(title)}</div>
            <div class="media-meta">${metaParts.map((part) => `<span class="media-chip">${window.escapeHtml(part)}</span>`).join('')}</div>
            ${desc ? `<div class="media-desc">${window.escapeHtml(desc)}</div>` : ''}
          </div>
        </div>
        <div class="media-save-row">
          <input class="text-input" type="text" data-media-save-dir placeholder="保存目录" value="${window.escapeHtml(saveDir)}" aria-label="保存目录">
          <button class="ghost-button" type="button" data-media-pick-dir>选择目录</button>
        </div>
        <div class="media-toolbar">
          <span class="media-status${st.progressError ? ' error' : ''}" data-media-status>${window.escapeHtml(st.progress || (list.length ? `共 ${list.length} ${kind === 'drama' ? '集' : '话'}` : (kind === 'drama' ? dramaEmptyText(detail, 'drama') : '没有可下载的内容')))}</span>
          <div class="media-toolbar-actions">
            <button class="accent-button" type="button" data-media-open-first ${list.length ? '' : 'disabled'}>${kind === 'drama' ? '在线播放' : '在线阅读'}</button>
            <button class="ghost-button" type="button" data-media-shelf>${inShelf ? '移出书架' : '加入书架'}</button>
            ${loggedIn ? `<button class="ghost-button" type="button" data-media-collect>${kind === 'drama' ? (inOfficial ? '移出官方追剧' : '加入官方追剧') : (inOfficial ? '取消官方收藏' : '收藏到官方')}</button>` : ''}
            <button class="ghost-button" type="button" data-media-download-all ${list.length ? '' : 'disabled'}>下载全部</button>
            ${kind === 'drama' ? '<button class="ghost-button" type="button" data-media-queue>下载队列</button>' : ''}
          </div>
        </div>
        ${renderExtras(kind)}
        <div class="media-list">${rows || `<div class="media-empty">${window.escapeHtml(dramaEmptyText(detail, kind))}</div>`}</div>
        ${renderRecommend(kind)}
        ${renderCommentsSection(kind)}
      </div>`;
    applyCommentsDomState(kind);
    if (kind === 'drama') {
      applyOfflineMarks();
      void refreshOfflineMarks();
    }
  }

  // 【离线】哪些集已经下载到本地：行里的“下载”改成“已下载”，没登录也能点“播放”。
  async function refreshOfflineMarks() {
    const ids = detailItems('drama').map((item) => item.id);
    const dramaId = itemIdOf('drama', mediaState.drama.detail?.drama || {});
    if (!ids.length) {
      mediaState.drama.offline = new Set();
      return;
    }
    let downloaded = [];
    try {
      const res = await window.api('drama_offline_status', { item_ids: ids });
      downloaded = Array.isArray(res?.downloaded) ? res.downloaded.map(String) : [];
    } catch (_) {
      downloaded = [];
    }
    if (itemIdOf('drama', mediaState.drama.detail?.drama || {}) !== dramaId) return;
    mediaState.drama.offline = new Set(downloaded);
    applyOfflineMarks();
  }

  function applyOfflineMarks() {
    const offline = mediaState.drama.offline;
    if (!offline || !offline.size) return;
    mediaDom.drama.detail?.querySelectorAll('[data-download-id]').forEach((button) => {
      if (!offline.has(button.dataset.downloadId)) return;
      button.textContent = '已下载';
      button.disabled = true;
      button.closest('.media-row')?.classList.add('is-offline');
    });
  }

  function isOfflineEpisode(id) {
    return Boolean(id && mediaState.drama.offline?.has(String(id)));
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('fanqie:drama-offline-changed', (event) => {
      const { dramaId, itemId } = event.detail || {};
      if (!itemId || itemIdOf('drama', mediaState.drama.detail?.drama || {}) !== String(dramaId || '')) return;
      if (!mediaState.drama.offline) mediaState.drama.offline = new Set();
      mediaState.drama.offline.add(String(itemId));
      applyOfflineMarks();
    });
  }

  // Issue #442：未登录时剧集照样列出来，但播放地址接口要登录态。点播放先说清楚
  // 要登录，而不是按钮灰着、点了没反应。
  function dramaNeedsLogin(kind, episodeId = '') {
    if (kind !== 'drama') return false;
    // 已经下载到本地的集不用登录也能播。
    if (episodeId && isOfflineEpisode(episodeId)) return false;
    const access = String(mediaState.drama.detail?.episode_access || '').trim();
    if (access !== 'login_required_play' && access !== 'login_required') return false;
    window.showToast('短剧在线播放需要先登录番茄账号：设置 → 账号 → 登录。登录后再点“在线播放”。', 'error');
    return true;
  }

  function dramaEmptyText(detail, kind) {
    if (kind !== 'drama') return '目录为空。';
    const access = String(detail?.episode_access || '').trim();
    if (access === 'login_required') return '登录后可查看剧集列表并下载视频（评论区无需登录）。';
    if (access === 'login_required_play') return '在线播放和下载需要先登录番茄账号（设置 → 账号）。';
    if (access === 'error') return '剧集列表读取失败，请稍后重试；评论区可正常使用。';
    return '该剧暂无剧集数据。';
  }

  function renderCommentsSection(kind) {
    const st = mediaState[kind].comments;
    return `
      <section class="media-comments" data-media-comments aria-label="${KIND_LABEL[kind]}评论区">
        <div class="media-comments-head">
          <span class="media-comments-title">评论区<span class="media-comments-count" data-comment-total></span></span>
          <div class="media-comments-tools">
            <select class="media-comments-sort" data-comment-sort aria-label="评论排序">
              <option value="hot">热门</option>
              <option value="latest">最新</option>
              <option value="oldest">最早</option>
            </select>
            <button class="ghost-button" type="button" data-comment-refresh>刷新</button>
          </div>
        </div>
        <div class="media-comment-post">
          <textarea class="text-input" data-comment-text rows="2" maxlength="1000" placeholder="写下你的评论（发表需登录）" aria-label="评论内容"></textarea>
          <div class="media-comment-post-row">
            <select class="media-comment-score" data-comment-score aria-label="评分">
              <option value="10">5 星</option>
              <option value="8">4 星</option>
              <option value="6">3 星</option>
              <option value="4">2 星</option>
              <option value="2">1 星</option>
            </select>
            <button class="accent-button" type="button" data-comment-submit>发表评论</button>
          </div>
        </div>
        <div class="media-comment-list" data-comment-list><div class="media-empty">正在加载评论…</div></div>
        <div class="media-comments-more">
          <button class="ghost-button" type="button" data-comment-more hidden>加载更多评论</button>
        </div>
      </section>`;
  }

  function applyCommentsDomState(kind) {
    const host = mediaDom[kind].detail;
    if (!host) return;
    const sort = host.querySelector('[data-comment-sort]');
    if (sort) sort.value = mediaState[kind].comments.sort;
    renderComments(kind);
  }

  function renderCommentItem(kind, comment) {
    const esc = window.escapeHtml;
    const user = comment.user || {};
    const name = String(user.user_name || '书友').trim() || '书友';
    const avatar = String(user.avatar_url || '').trim();
    const time = formatCommentTime(comment.created_at);
    const digg = Number(comment.digg_count || 0);
    const replyCount = Number(comment.reply_count || 0);
    const images = Array.isArray(comment.images) ? comment.images.slice(0, 9) : [];
    const badges = commentBadges(comment);
    return `
      <article class="media-comment" data-comment-id="${esc(String(comment.comment_id || ''))}">
        <div class="media-comment-avatar">${renderCover(avatar, name)}</div>
        <div class="media-comment-main">
          <div class="media-comment-name">${esc(name)}${badges.map((badge) => `<span class="media-comment-badge">${esc(badge)}</span>`).join('')}</div>
          <div class="media-comment-text">${esc(String(comment.text || ''))}</div>
          ${images.length ? `<div class="media-comment-images">${images.map((url) => `<img src="${esc(url)}" loading="lazy" decoding="async" alt="评论图片" title="查看大图" role="button" tabindex="0" style="cursor: zoom-in" referrerpolicy="no-referrer">`).join('')}</div>` : ''}
          <div class="media-comment-foot">
            <span class="media-comment-time">${esc(time)}</span>
            <div class="media-comment-actions">
              <button class="media-comment-like${comment.user_digg ? ' active' : ''}" type="button" data-comment-like aria-label="点赞"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.58 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2zM9 9l4.34-4.34L12 10h9v2l-3 7H9V9zM1 9h4v12H1z"/></svg> <span data-like-count>${digg > 0 ? digg : '赞'}</span></button>
              <button class="media-comment-reply-toggle" type="button" data-comment-reply-toggle>回复${replyCount > 0 ? ` ${replyCount}` : ''}</button>
            </div>
          </div>
          <div class="media-comment-replies" data-replies-panel hidden>
            <div class="media-reply-list" data-reply-list></div>
            <button class="ghost-button media-reply-more" type="button" data-reply-more hidden>更多回复</button>
            <div class="media-reply-composer">
              <input class="text-input" type="text" data-reply-text placeholder="回复…" maxlength="1000" aria-label="回复内容">
              <button class="ghost-button" type="button" data-reply-submit>回复</button>
            </div>
          </div>
        </div>
      </article>`;
  }

  function renderReplyItem(reply) {
    const esc = window.escapeHtml;
    const user = reply.user || {};
    const name = String(user.user_name || '书友').trim() || '书友';
    return `
      <div class="media-reply" data-reply-id="${esc(String(reply.reply_id || ''))}" data-user-id="${esc(String(user.user_id || ''))}">
        <div class="media-reply-head">
          <span class="media-reply-name">${esc(name)}</span>
          <span class="media-reply-time">${esc(formatCommentTime(reply.created_at))}</span>
          <button class="media-reply-target" type="button" data-reply-target>回复</button>
        </div>
        <div class="media-reply-text">${esc(String(reply.text || ''))}</div>
      </div>`;
  }

  function openMediaCommentImage(event) {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return false;
    const image = event.target?.closest?.('.media-comment-images img');
    const src = image?.currentSrc || image?.src;
    if (!src || typeof window.openReaderImagePreview !== 'function') return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.openReaderImagePreview(src, image);
    return true;
  }

  function renderComments(kind) {
    const host = mediaDom[kind].detail;
    if (!host) return;
    const st = mediaState[kind].comments;
    const list = host.querySelector('[data-comment-list]');
    const more = host.querySelector('[data-comment-more]');
    const total = host.querySelector('[data-comment-total]');
    if (!list) return;
    if (total) total.textContent = st.total > 0 ? `（${st.total}）` : '';
    if (st.busy && !st.items.length) {
      list.innerHTML = '<div class="media-empty">正在加载评论…</div>';
      if (more) more.hidden = true;
      return;
    }
    if (st.error && !st.items.length) {
      list.innerHTML = `<div class="media-empty">${window.escapeHtml(st.error)}</div>`;
      if (more) more.hidden = true;
      return;
    }
    if (!st.items.length) {
      list.innerHTML = '<div class="media-empty">暂无评论，快来抢沙发。</div>';
      if (more) more.hidden = true;
      return;
    }
    list.innerHTML = st.items.map((comment) => renderCommentItem(kind, comment)).join('');
    if (more) more.hidden = !st.hasMore;
  }

  async function loadComments(kind, options = {}) {
    const st = mediaState[kind].comments;
    if (!st.mediaId || st.busy) return;
    const reset = options.reset !== false;
    st.busy = true;
    if (reset) {
      st.items = [];
      st.cursor = '';
      st.hasMore = false;
    }
    renderComments(kind);
    try {
      const payload = kind === 'drama'
        ? await window.api('drama_comments', {
            drama_id: st.mediaId,
            count: 20,
            cursor: st.cursor,
            sort: st.sort,
          })
        : await window.api('comic_comments', {
            comic_id: st.mediaId,
            count: 20,
            cursor: st.cursor,
            sort: st.sort,
          });
      const items = Array.isArray(payload?.items) ? payload.items : [];
      st.items = reset ? items : st.items.concat(items);
      st.cursor = String(payload?.cursor || '');
      st.hasMore = Boolean(payload?.has_more);
      st.total = Number(payload?.total || st.items.length || 0);
      st.error = '';
    } catch (error) {
      if (reset) st.items = [];
      st.error = window.userErrorText(error, '评论加载失败');
    } finally {
      st.busy = false;
      renderComments(kind);
    }
  }

  async function likeComment(kind, commentEl) {
    const st = mediaState[kind].comments;
    const commentId = commentEl?.dataset.commentId || '';
    const comment = st.items.find((item) => String(item.comment_id) === commentId);
    if (!comment) return;
    const action = comment.user_digg ? 'unlike' : 'like';
    try {
      await window.api('comment_action', {
        object_id: commentId,
        object_type: 2,
        action,
      });
      comment.user_digg = !comment.user_digg;
      comment.digg_count = Math.max(0, Number(comment.digg_count || 0) + (comment.user_digg ? 1 : -1));
      // 只更新该条，避免折叠已展开的回复面板。
      const button = commentEl.querySelector('[data-comment-like]');
      if (button) {
        button.classList.toggle('active', comment.user_digg);
        const count = button.querySelector('[data-like-count]');
        if (count) count.textContent = comment.digg_count > 0 ? comment.digg_count : '赞';
      }
    } catch (error) {
      window.showErrorToast(error, '点赞失败');
    }
  }

  function repliesBucket(kind, commentId) {
    const st = mediaState[kind].comments;
    // Issue #362: no logical assignment (Chrome 85) so older WebViews can still parse this file.
    if (!st.openReplies[commentId]) {
      st.openReplies[commentId] = {
        items: [],
        cursor: '',
        hasMore: false,
        busy: false,
        replyToUserId: '',
        replyToReplyId: '',
      };
    }
    return st.openReplies[commentId];
  }

  async function toggleReplies(kind, commentEl) {
    const panel = commentEl?.querySelector('[data-replies-panel]');
    if (!panel) return;
    if (!panel.hidden) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    if (!panel.dataset.loaded) {
      await loadReplies(kind, commentEl, true);
    }
  }

  async function loadReplies(kind, commentEl, reset) {
    const commentId = commentEl?.dataset.commentId || '';
    const bucket = repliesBucket(kind, commentId);
    const list = commentEl.querySelector('[data-reply-list]');
    const more = commentEl.querySelector('[data-reply-more]');
    if (!list || bucket.busy) return;
    bucket.busy = true;
    if (reset) {
      bucket.items = [];
      bucket.cursor = '';
    }
    if (reset) list.innerHTML = '<div class="media-empty">正在加载回复…</div>';
    if (more) {
      more.disabled = true;
      more.textContent = '加载中…';
    }
    try {
      const payload = await window.api('comment_replies', {
        comment_id: commentId,
        group_id: mediaState[kind].comments.mediaId,
        group_type: commentGroupType(kind),
        count: 20,
        cursor: bucket.cursor,
      });
      const items = Array.isArray(payload?.items) ? payload.items : [];
      bucket.items = reset ? items : bucket.items.concat(items);
      bucket.cursor = String(payload?.cursor || '');
      bucket.hasMore = Boolean(payload?.has_more);
      list.innerHTML = bucket.items.length
        ? bucket.items.map(renderReplyItem).join('')
        : '<div class="media-empty">还没有回复。</div>';
      commentEl.querySelector('[data-replies-panel]')?.setAttribute('data-loaded', '1');
    } catch (error) {
      if (reset) list.innerHTML = `<div class="media-empty">${window.escapeHtml(window.userErrorText(error, '回复加载失败'))}</div>`;
    } finally {
      bucket.busy = false;
      if (more) {
        more.disabled = false;
        more.textContent = '更多回复';
        more.hidden = !bucket.hasMore;
      }
    }
  }

  async function submitReply(kind, commentEl) {
    const input = commentEl.querySelector('[data-reply-text]');
    const text = String(input?.value || '').trim();
    if (!text) {
      window.showToast('回复内容不能为空', 'error');
      return;
    }
    const commentId = commentEl.dataset.commentId || '';
    const st = mediaState[kind].comments;
    const bucket = repliesBucket(kind, commentId);
    const comment = st.items.find((item) => String(item.comment_id) === commentId) || {};
    const replyToUserId = String(bucket.replyToUserId || (comment.user?.user_id || '')).trim();
    if (!replyToUserId) {
      window.showToast('缺少被回复用户，无法回复', 'error');
      return;
    }
    const submitButton = commentEl.querySelector('[data-reply-submit]');
    if (submitButton) submitButton.disabled = true;
    try {
      await window.api('comment_reply_add', {
        group_id: st.mediaId,
        group_type: commentGroupType(kind),
        comment_id: commentId,
        reply_to_user_id: replyToUserId,
        reply_to_reply_id: bucket.replyToReplyId || '',
        text,
      });
      if (input) input.value = '';
      bucket.replyToUserId = '';
      bucket.replyToReplyId = '';
      window.showToast('回复成功', 'success');
      await loadReplies(kind, commentEl, true);
    } catch (error) {
      window.showErrorToast(error, '回复失败');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  }

  async function submitComment(kind) {
    const host = mediaDom[kind].detail;
    const text = String(host?.querySelector('[data-comment-text]')?.value || '').trim();
    if (!text) {
      window.showToast('评论内容不能为空', 'error');
      return;
    }
    const score = Number(host?.querySelector('[data-comment-score]')?.value || 10) || 10;
    const st = mediaState[kind].comments;
    const submitButton = host?.querySelector('[data-comment-submit]');
    if (submitButton) submitButton.disabled = true;
    try {
      if (kind === 'drama') {
        await window.api('drama_comment_add', { drama_id: st.mediaId, text, score });
      } else {
        await window.api('comic_comment_add', { comic_id: st.mediaId, text, score });
      }
      const textarea = host.querySelector('[data-comment-text]');
      if (textarea) textarea.value = '';
      window.showToast('评论发表成功', 'success');
      st.sort = 'latest';
      const sortSelect = host.querySelector('[data-comment-sort]');
      if (sortSelect) sortSelect.value = 'latest';
      await loadComments(kind, { reset: true });
    } catch (error) {
      window.showErrorToast(error, '评论发表失败');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  }

  function setDetailOpen(kind, open) {
    const grid = mediaDom[kind].grid;
    if (grid) grid.classList.toggle('detail-active', Boolean(open));
  }

  /* ---------- 书城分类（new_category/front + landing，可翻页） ---------- */

  const categoryState = {
    drama: { list: null, open: false, current: null, offset: 0, session: '', hasMore: false, busy: false },
    comic: { list: null, open: false, current: null, offset: 0, session: '', hasMore: false, busy: false },
  };

  function categoryHost(kind, id, before) {
    let node = document.getElementById(`${kind}${id}`);
    const anchor = mediaDom[kind].results;
    if (!node && anchor) {
      node = document.createElement('div');
      node.id = `${kind}${id}`;
      node.className = id === 'CategoryBar' ? 'media-category-bar' : 'media-category-more';
      anchor[before ? 'before' : 'after'](node);
    }
    return node;
  }

  function renderCategoryBar(kind) {
    const cs = categoryState[kind];
    const bar = categoryHost(kind, 'CategoryBar', true);
    mediaDom[kind].category?.setAttribute('aria-expanded', cs.open ? 'true' : 'false');
    if (!bar) return;
    if (!cs.open) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    if (!cs.list) { bar.innerHTML = '<div class="media-empty">正在读取分类…</div>'; return; }
    if (!cs.list.length) { bar.innerHTML = '<div class="media-empty">暂时读不到分类。</div>'; return; }
    const groups = [];
    for (const item of cs.list) {
      const name = item.group || '';
      let group = groups.find((g) => g.name === name);
      if (!group) { group = { name, items: [] }; groups.push(group); }
      group.items.push(item);
    }
    bar.innerHTML = groups.map((group) => `
      <div class="media-category-group">
        ${group.name ? `<div class="media-category-group-name">${window.escapeHtml(group.name)}</div>` : ''}
        <div class="media-category-chips">${group.items.map((item) => `
          <button type="button" class="chip-button${cs.current?.id === item.id ? ' active' : ''}" data-media-category="${window.escapeHtml(item.id)}" aria-pressed="${cs.current?.id === item.id}">${window.escapeHtml(item.name)}</button>`).join('')}
        </div>
      </div>`).join('');
  }

  function renderCategoryMore(kind) {
    const cs = categoryState[kind];
    const more = categoryHost(kind, 'CategoryMore', false);
    if (!more) return;
    const show = Boolean(cs.current) && (cs.hasMore || cs.busy);
    more.hidden = !show;
    more.innerHTML = show
      ? `<button class="ghost-button" type="button" data-media-category-more ${cs.busy ? 'disabled' : ''}>${cs.busy ? '正在加载…' : '加载更多'}</button>`
      : '';
  }

  async function toggleCategories(kind) {
    const cs = categoryState[kind];
    cs.open = !cs.open;
    renderCategoryBar(kind);
    if (!cs.open || cs.list) return;
    try {
      const payload = await window.api('media_categories', { kind });
      cs.list = Array.isArray(payload?.items) ? payload.items : [];
    } catch (_) {
      cs.list = [];
    }
    // 短剧排行榜和分类放在一起：官方榜单页同一个格子（genre_tab=4），一次 100 部。
    if (kind === 'drama') cs.list = DRAMA_RANK_ENTRIES.concat(cs.list);
    renderCategoryBar(kind);
  }

  const DRAMA_RANK_ENTRIES = [{ id: 'rank', name: '短剧热播榜', group: '榜单', rank: true }];

  async function loadCategoryPage(kind, category, reset) {
    const cs = categoryState[kind];
    const st = mediaState[kind];
    if (cs.busy) return;
    if (reset) {
      cs.current = category;
      feedState.active = false;
      renderFeedMore(kind);
      cs.offset = 0;
      cs.session = '';
      cs.hasMore = false;
      st.items = [];
      st.keyword = '';
      st.detail = null;
      setDetailOpen(kind, false);
      setMeta(kind, `正在读取「${category.name}」…`);
      renderCategoryBar(kind);
    }
    cs.busy = true;
    st.searchBusy = reset;
    renderResults(kind);
    renderCategoryMore(kind);
    try {
      const payload = category.rank
        ? await window.api('drama_rank', {})
        : await window.api('media_category_page', {
          kind,
          category_id: category.id,
          genre_type: category.genre_type || '',
          gender: category.gender || '',
          offset: cs.offset,
          session_id: cs.session,
        });
      if (cs.current?.id !== category.id) return;
      const known = new Set(st.items.map((item) => itemIdOf(kind, item)));
      const fresh = (Array.isArray(payload?.items) ? payload.items : []).filter((item) => {
        const id = itemIdOf(kind, item);
        if (!id || known.has(id)) return false;
        known.add(id);
        return true;
      });
      st.items = st.items.concat(fresh);
      const nextOffset = Number(payload?.offset || 0);
      cs.hasMore = Boolean(payload?.has_more) && nextOffset > cs.offset && fresh.length > 0;
      cs.offset = nextOffset;
      cs.session = String(payload?.session_id || cs.session || '');
      setMeta(kind, st.items.length
        ? `分类「${category.name}」 · ${st.items.length} 部${cs.hasMore ? '，往下还有' : ''}`
        : `分类「${category.name}」里暂时没有能看的${KIND_LABEL[kind]}。`);
    } catch (error) {
      setMeta(kind, window.userErrorText(error, '读取分类失败'), true);
    } finally {
      cs.busy = false;
      st.searchBusy = false;
      renderResults(kind);
      renderCategoryMore(kind);
    }
  }

  // 短剧书城首页翻页：首页（drama_feed_page 不带 cell_id）回来 cell_id / offset / session_id，
  // 之后点「加载更多」用 bookmall/cell/change 接着翻。只在“没有关键词、没选分类”的推荐页出现。
  const feedState = { cellId: '', offset: 0, session: '', hasMore: false, busy: false, active: false };

  function renderFeedMore(kind) {
    if (kind !== 'drama') return;
    const more = categoryHost(kind, 'FeedMore', false);
    if (!more) return;
    const show = feedState.active && !categoryState.drama.current && (feedState.hasMore || feedState.busy);
    more.hidden = !show;
    more.innerHTML = show
      ? `<button class="ghost-button" type="button" data-media-feed-more ${feedState.busy ? 'disabled' : ''}>${feedState.busy ? '正在加载…' : '加载更多'}</button>`
      : '';
  }

  function applyFeedCursor(payload) {
    feedState.cellId = String(payload?.cell_id || '');
    feedState.offset = Number(payload?.offset || 0);
    feedState.session = String(payload?.session_id || feedState.session || '');
    feedState.hasMore = Boolean(payload?.has_more) && Boolean(feedState.cellId);
  }

  async function loadMoreFeed() {
    const st = mediaState.drama;
    if (feedState.busy || !feedState.hasMore || !feedState.cellId) return;
    feedState.busy = true;
    renderFeedMore('drama');
    const before = feedState.offset;
    try {
      const payload = await window.api('drama_feed_page', {
        cell_id: feedState.cellId,
        offset: feedState.offset,
        session_id: feedState.session,
      });
      if (!feedState.active) return;
      const known = new Set(st.items.map((item) => itemIdOf('drama', item)));
      const fresh = (Array.isArray(payload?.items) ? payload.items : []).filter((item) => {
        const id = itemIdOf('drama', item);
        if (!id || known.has(id)) return false;
        known.add(id);
        return true;
      });
      st.items = st.items.concat(fresh);
      applyFeedCursor(payload);
      if (feedState.offset <= before || !fresh.length) feedState.hasMore = false;
      setMeta('drama', `推荐 · ${st.items.length} 条结果${feedState.hasMore ? '，往下还有' : ''}`);
    } catch (error) {
      window.showErrorToast(error, '加载更多失败');
    } finally {
      feedState.busy = false;
      renderResults('drama');
      renderFeedMore('drama');
    }
  }

  function bindCategories(kind) {
    const dom = mediaDom[kind];
    dom.category?.addEventListener('click', () => { void toggleCategories(kind); });
    const bar = categoryHost(kind, 'CategoryBar', true);
    if (bar) bar.hidden = true;
    bar?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-media-category]');
      if (!chip) return;
      const category = categoryState[kind].list?.find((item) => String(item.id) === chip.dataset.mediaCategory);
      if (category) void loadCategoryPage(kind, category, true);
    });
    categoryHost(kind, 'CategoryMore', false)?.addEventListener('click', (event) => {
      if (!event.target.closest('[data-media-category-more]')) return;
      const current = categoryState[kind].current;
      if (current) void loadCategoryPage(kind, current, false);
    });
    renderCategoryMore(kind);
    if (kind === 'drama') {
      categoryHost(kind, 'FeedMore', false)?.addEventListener('click', (event) => {
        if (event.target.closest('[data-media-feed-more]')) void loadMoreFeed();
      });
      renderFeedMore(kind);
    }
  }

  async function runSearch(kind, keyword) {
    const cs = categoryState[kind];
    if (cs.current) {
      cs.current = null;
      cs.hasMore = false;
      renderCategoryBar(kind);
      renderCategoryMore(kind);
    }
    const st = mediaState[kind];
    st.keyword = String(keyword || '').trim();
    st.searchBusy = true;
    st.detail = null;
    st.progress = '';
    setDetailOpen(kind, false);
    renderDetail(kind);
    setMeta(kind, st.keyword ? `正在检索「${st.keyword}」…` : '正在读取推荐…');
    renderResults(kind);
    try {
      const useFeedPage = kind === 'drama' && !st.keyword;
      if (kind === 'drama') {
        feedState.active = false;
        feedState.hasMore = false;
        renderFeedMore(kind);
      }
      const payload = useFeedPage
        ? await window.api('drama_feed_page', {})
        : await window.api(kind === 'drama' ? 'drama_search' : 'comic_search', { q: st.keyword });
      st.items = Array.isArray(payload?.items) ? payload.items : [];
      if (useFeedPage) {
        applyFeedCursor(payload);
        feedState.active = true;
      }
      setMeta(kind, st.items.length
        ? `${st.keyword ? `「${st.keyword}」` : '推荐'} · ${st.items.length} 条结果`
        : (st.keyword
          ? `没有找到与「${st.keyword}」相关的${KIND_LABEL[kind]}${kind === 'comic' ? '（番茄的漫画和小说是两套索引，关键词基本搜不到漫画，点「热门」可以看能读的漫画）' : ''}。`
          : `暂时没有可用的${KIND_LABEL[kind]}推荐。`));
    } catch (error) {
      st.items = [];
      setMeta(kind, window.userErrorText(error, '检索失败'), true);
    } finally {
      st.searchBusy = false;
      renderResults(kind);
      renderFeedMore(kind);
    }
  }

  async function openDetail(kind, id) {
    if (!id) return;
    const st = mediaState[kind];
    st.openId = String(id);
    // 记下这个 id 是短剧还是漫画：官方书架只存 id，没有类型字段，
    // 靠这份本地登记表才能在书架里认出它、点「播放」而不是打开小说阅读器。
    window.mediaBridge?.registerKind?.(String(id), kind);
    st.detailBusy = true;
    st.progress = '';
    st.progressError = false;
    setDetailOpen(kind, true);
    renderDetail(kind);
    let loaded = false;
    try {
      const payload = await window.api(kind === 'drama' ? 'drama_detail' : 'comic_detail',
        kind === 'drama' ? { drama_id: id } : { comic_id: id });
      st.detail = payload || null;
      loaded = Boolean(st.detail);
    } catch (error) {
      st.detail = null;
      window.showErrorToast(error, '读取详情失败');
    } finally {
      st.detailBusy = false;
      renderDetail(kind);
    }
    // 详情出来后再核对书架状态，然后重画一次按钮。
    void refreshShelfIds().then(() => {
      if (mediaState[kind].openId === String(id)) renderDetail(kind);
    });
    if (loaded) {
      st.cloudPull = pullCloudProgress(kind, String(id));
      void loadExtras(kind, String(id));
      const comments = st.comments;
      comments.mediaId = id;
      comments.items = [];
      comments.cursor = '';
      comments.hasMore = false;
      comments.total = 0;
      comments.sort = 'hot';
      comments.error = '';
      comments.openReplies = {};
      void loadComments(kind, { reset: true });
    }
  }

  function currentSaveDir(kind) {
    const host = mediaDom[kind].detail;
    const input = host?.querySelector('[data-media-save-dir]');
    const typed = String(input?.value || '').trim();
    return typed || mediaState[kind].saveDir || defaultSaveDir();
  }

  function setStatus(kind, text, isError = false) {
    const st = mediaState[kind];
    st.progress = text;
    st.progressError = isError;
    const el = mediaDom[kind].detail?.querySelector('[data-media-status]');
    if (el) {
      el.textContent = text;
      el.classList.toggle('error', Boolean(isError));
    }
  }

  function detailItems(kind) {
    const detail = mediaState[kind].detail;
    if (!detail) return [];
    const list = kind === 'drama' ? (detail.episodes || []) : (detail.chapters || []);
    return list
      .map((entry) => {
        const id = String(kind === 'drama'
          ? (entry.item_id || entry.video_id || entry.id || '')
          : (entry.chapter_id || entry.item_id || entry.id || '')).trim();
        if (!id) return null;
        const index = Number(entry.index || 0) || 0;
        return { id, index, raw: entry };
      })
      .filter(Boolean);
  }

  async function downloadOne(kind, id, button, index = 0) {
    if (!id) return false;
    const st = mediaState[kind];
    const saveDir = currentSaveDir(kind);
    if (!saveDir) {
      window.showToast('请先选择保存目录', 'error');
      return false;
    }
    st.saveDir = saveDir;
    const original = button ? button.textContent : '';
    if (button) {
      button.disabled = true;
      button.textContent = '下载中';
    }
    try {
      const detail = st.detail || {};
      const info = kind === 'drama' ? (detail.drama || {}) : (detail.comic || {});
      const payload = await window.api(kind === 'drama' ? 'drama_download' : 'comic_download', {
        drama_id: kind === 'drama' ? itemIdOf(kind, info) : undefined,
        comic_id: kind === 'comic' ? itemIdOf(kind, info) : undefined,
        item_id: kind === 'drama' ? id : undefined,
        chapter_id: kind === 'comic' ? id : undefined,
        index: kind === 'drama' ? index : undefined,
        save_dir: saveDir,
        overwrite_existing: false,
        format: kind === 'comic' ? comicDownloadFormat() : undefined,
      });
      const output = String(payload?.output_path || payload?.output || '').trim();
      if (button) {
        button.textContent = '已下载';
        button.disabled = true;
      }
      setStatus(kind, output ? `已保存：${output}` : '下载完成');
      window.showToast('下载完成', 'success');
      ensureMediaOnShelf(kind, info);
      return true;
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = original || '下载';
      }
      const message = window.userErrorText(error, '下载失败', { keepDetail: true });
      setStatus(kind, message, true);
      window.showToast(message, 'error');
      return false;
    }
  }

  async function downloadAll(kind) {
    const items = detailItems(kind);
    if (!items.length) return;
    const saveDir = currentSaveDir(kind);
    if (!saveDir) {
      window.showToast('请先选择保存目录', 'error');
      return;
    }
    const st = mediaState[kind];
    st.saveDir = saveDir;
    // 短剧整部放进离线下载队列：后台一集一集下，可以暂停、续传。
    if (kind === 'drama' && window.fanqieDramaQueue?.enqueue) {
      const info = st.detail?.drama || {};
      const job = window.fanqieDramaQueue.enqueue({
        id: itemIdOf(kind, info),
        title: String(info.title || info.name || ''),
        saveDir,
        episodes: items.map(({ id, index }) => ({ id, index })),
      });
      if (job) {
        setStatus(kind, '已加入下载队列，可以在“下载队列”里暂停或继续');
        return;
      }
    }
    let done = 0;
    let failed = 0;
    for (let position = 0; position < items.length; position += 1) {
      const { id, index } = items[position];
      setStatus(kind, `正在下载 ${position + 1}/${items.length}…`);
      const button = mediaDom[kind].detail?.querySelector(`[data-download-id="${CSS.escape(id)}"]`);
      if (button) {
        button.disabled = true;
        button.textContent = '下载中';
      }
      try {
        await window.api(kind === 'drama' ? 'drama_download' : 'comic_download', {
          drama_id: kind === 'drama' ? itemIdOf(kind, st.detail?.drama || {}) : undefined,
          comic_id: kind === 'comic' ? itemIdOf(kind, st.detail?.comic || {}) : undefined,
          item_id: kind === 'drama' ? id : undefined,
          chapter_id: kind === 'comic' ? id : undefined,
          index: kind === 'drama' ? index : undefined,
          save_dir: saveDir,
          overwrite_existing: false,
          format: kind === 'comic' ? comicDownloadFormat() : undefined,
        });
        done += 1;
        if (button) button.textContent = '已下载';
      } catch (error) {
        failed += 1;
        if (button) {
          button.disabled = false;
          button.textContent = '重试';
        }
      }
    }
    setStatus(kind, `完成 ${done}/${items.length}${failed ? `，失败 ${failed}` : ''}`, failed > 0);
    window.showToast(`批量下载完成：成功 ${done}，失败 ${failed}`, failed ? 'error' : 'success');
  }

  function bindKind(kind) {
    const dom = mediaDom[kind];
    if (!dom.form || dom.form.dataset.mediaBound === '1') return;
    dom.form.dataset.mediaBound = '1';

    dom.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void runSearch(kind, dom.input?.value || '');
    });

    bindCategories(kind);

    dom.popular?.addEventListener('click', () => {
      if (dom.input) dom.input.value = '';
      void runSearch(kind, '');
    });

    // Issue #522：书城首页有排行榜，短剧这边原来只在「分类」里藏着短剧热播榜。
    // 把它提到标题栏，三个内容页的入口就一致了（漫画没有榜单接口，保持现状）。
    dom.rank?.addEventListener('click', () => {
      if (dom.input) dom.input.value = '';
      void loadCategoryPage(kind, DRAMA_RANK_ENTRIES[0], true);
    });

    dom.results?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-media-id]');
      if (!card) return;
      void openDetail(kind, card.dataset.mediaId);
    });

    dom.results?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const card = event.target.closest('[data-media-id]');
      if (!card) return;
      event.preventDefault();
      void openDetail(kind, card.dataset.mediaId);
    });

    dom.back?.addEventListener('click', () => {
      setDetailOpen(kind, false);
    });

    // 和 #408 的书评/段评一样：短剧、漫画评论里的图片点击或回车/空格，
    // 复用 app.js 的阅读器图片预览层放大（滚轮、双击、双指缩放、Esc 关闭）。
    dom.detail?.addEventListener('click', openMediaCommentImage);
    dom.detail?.addEventListener('keydown', openMediaCommentImage);

    dom.detail?.addEventListener('click', (event) => {
      const pick = event.target.closest('[data-media-pick-dir]');
      if (pick) {
        void (async () => {
          try {
            const result = await window.chooseDirectory(currentSaveDir(kind), 'detail');
            if (result?.selected && result.path) {
              mediaState[kind].saveDir = result.path;
              const input = dom.detail.querySelector('[data-media-save-dir]');
              if (input) input.value = result.path;
            }
          } catch (error) {
            window.showErrorToast(error, '选择目录失败');
          }
        })();
        return;
      }
      const queueButton = event.target.closest('[data-media-queue]');
      if (queueButton) {
        window.fanqieDramaQueue?.open?.(queueButton);
        return;
      }
      const all = event.target.closest('[data-media-download-all]');
      if (all) {
        all.disabled = true;
        void downloadAll(kind).finally(() => {
          all.disabled = false;
        });
        return;
      }
      // 在线消费入口：行内「播放/阅读」与工具栏「在线播放/在线阅读」。
      const playButton = event.target.closest('[data-play-id]');
      if (playButton) {
        openDramaPlayer(playButton.dataset.playId);
        return;
      }
      const readButton = event.target.closest('[data-read-id]');
      if (readButton) {
        openComicReader(readButton.dataset.readId);
        return;
      }
      if (event.target.closest('[data-media-shelf]')) {
        void toggleCurrentShelf(kind);
        return;
      }
      if (event.target.closest('[data-media-novel-open]')) {
        const novel = extrasFor(kind)?.novel;
        if (novel) window.fanqieReaderBridge?.openBook?.(novel.bookId);
        return;
      }
      const novelResume = event.target.closest('[data-media-novel-resume]');
      if (novelResume) {
        const novel = extrasFor(kind)?.novel;
        if (novel) {
          void window.fanqieReaderBridge?.openReaderAt?.(
            novel.bookId, '', novelResume.dataset.chapter, Number(novelResume.dataset.para || 0),
          );
        }
        return;
      }
      const recComic = event.target.closest('[data-media-rec-comic]');
      if (recComic) {
        mediaDom[kind].detail?.scrollTo?.({ top: 0 });
        void openDetail(kind, recComic.dataset.mediaRecComic);
        return;
      }
      if (event.target.closest('[data-media-collect]')) {
        void toggleOfficialCollect(kind);
        return;
      }
      if (event.target.closest('[data-media-open-first]')) {
        if (dramaNeedsLogin(kind, kind === 'drama' ? (resumeItemId(kind) || detailItems(kind)[0]?.id) : '')) return;
        const firstItem = detailItems(kind)[0];
        if (!firstItem) {
          window.showToast('没有可播放的内容', 'error');
          return;
        }
        // 接着上次看到的那一集 / 那一话；没有记录时短剧从第 1 集开始，
        // 漫画交给阅读器挑（它会跳过取不到图的「预告」话）。
        void waitCloudPull(kind).then(() => {
          const resume = resumeItemId(kind);
          if (kind === 'drama') openDramaPlayer(resume || firstItem.id);
          else openComicReader(resume);
        });
        return;
      }
      const button = event.target.closest('[data-download-id]');
      if (button) {
        const rowIndex = Number(button.closest('.media-row')?.dataset.index || 0) || 0;
        void downloadOne(kind, button.dataset.downloadId, button, rowIndex);
        return;
      }
      // ---- 评论区交互 ----
      const commentEl = event.target.closest('[data-comment-id]');
      if (event.target.closest('[data-comment-like]')) {
        if (commentEl) void likeComment(kind, commentEl);
        return;
      }
      if (event.target.closest('[data-comment-reply-toggle]')) {
        if (commentEl) void toggleReplies(kind, commentEl);
        return;
      }
      if (event.target.closest('[data-reply-more]')) {
        if (commentEl) void loadReplies(kind, commentEl, false);
        return;
      }
      if (event.target.closest('[data-reply-submit]')) {
        if (commentEl) void submitReply(kind, commentEl);
        return;
      }
      const replyTarget = event.target.closest('[data-reply-target]');
      if (replyTarget) {
        const replyEl = replyTarget.closest('[data-reply-id]');
        if (commentEl && replyEl) {
          const bucket = repliesBucket(kind, commentEl.dataset.commentId);
          bucket.replyToUserId = replyEl.dataset.userId || '';
          bucket.replyToReplyId = replyEl.dataset.replyId || '';
          const input = commentEl.querySelector('[data-reply-text]');
          if (input) {
            input.placeholder = `回复 ${replyEl.querySelector('.media-reply-name')?.textContent?.trim() || ''}…`;
            input.focus();
          }
        }
        return;
      }
      if (event.target.closest('[data-comment-submit]')) {
        void submitComment(kind);
        return;
      }
      if (event.target.closest('[data-comment-refresh]')) {
        void loadComments(kind, { reset: true });
        return;
      }
      if (event.target.closest('[data-comment-more]')) {
        void loadComments(kind, { reset: false });
        return;
      }
    });

    dom.detail?.addEventListener('change', (event) => {
      const sortSelect = event.target.closest('[data-comment-sort]');
      if (sortSelect) {
        mediaState[kind].comments.sort = String(sortSelect.value || 'hot');
        void loadComments(kind, { reset: true });
      }
    });

    dom.detail?.addEventListener('input', (event) => {
      const input = event.target.closest('[data-media-save-dir]');
      if (input) mediaState[kind].saveDir = String(input.value || '').trim();
    });
  }

  /* ==================================================================
     在线消费：短剧播放器 / 漫画阅读器
     ================================================================== */

  function openMediaOverlay(overlay) {
    if (!overlay) return;
    overlay.classList.remove('hidden');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('media-overlay-open');
  }

  function closeMediaOverlay(overlay) {
    if (!overlay) return;
    overlay.classList.add('hidden');
    overlay.setAttribute('aria-hidden', 'true');
    const stillOpen = [playerDom.overlay, readerDom.overlay]
      .some((item) => item && !item.classList.contains('hidden'));
    if (!stillOpen) document.body.classList.remove('media-overlay-open');
  }

  /* ---------- 短剧播放器 ---------- */

  const playerDom = {
    overlay: document.getElementById('playerOverlay'),
    video: document.getElementById('playerVideo'),
    hint: document.getElementById('playerHint'),
    loading: document.getElementById('playerLoading'),
    loadingText: document.getElementById('playerLoadingText'),
    error: document.getElementById('playerError'),
    errorTitle: document.getElementById('playerErrorTitle'),
    errorText: document.getElementById('playerErrorText'),
    retry: document.getElementById('playerRetryButton'),
    errorDownload: document.getElementById('playerErrorDownloadButton'),
    dramaTitle: document.getElementById('playerDramaTitle'),
    episodeTitle: document.getElementById('playerEpisodeTitle'),
    select: document.getElementById('playerEpisodeSelect'),
    autoplay: document.getElementById('playerAutoplayNext'),
    download: document.getElementById('playerDownloadButton'),
    close: document.getElementById('playerCloseButton'),
    prev: document.getElementById('playerPrevButton'),
    next: document.getElementById('playerNextButton'),
    position: document.getElementById('playerPositionLabel'),
    source: document.getElementById('playerSourceLabel'),
    orientation: document.getElementById('playerOrientationButton'),
    orientationLabel: document.getElementById('playerOrientationLabel'),
  };

  const AUTOPLAY_STORAGE_KEY = 'fanqie.media.autoplayNext';

  const playerState = {
    dramaId: '',
    dramaTitle: '',
    episodes: [],
    index: -1,
    sources: [],
    sourceIndex: 0,
    token: 0,
    busy: false,
    lastSavedAt: 0,
    shelfIds: [],
    objectUrl: '',
    /** 当前这集解密后的视频轨编码（hvc1 / bvc2 …），没有时为空串。 */
    videoCodec: '',
    /** 当前这集解密后的整集 MP4（HEVC 时留着，内核解不了画面就交给兼容播放）。 */
    plainBytes: null,
    /** 兼容播放（hevc.js 转码）的控制句柄，没在用时为 null。 */
    hevcFallback: null,
    /** #523：边下边播的字节来源，没在用流式时为 null。 */
    streamSource: null,
    /** #520：加载层正显示下载进度（首帧后收掉）。 */
    streamLoading: false,
    streamLoadingTimer: 0,
    videoPlayingStop: null,
  };
  /**
   * 这次打开程序后，内核已经被证实解不了 HEVC 画面：后面的 HEVC 剧集直接走兼容播放，
   * 不再每集先黑 2 秒。只记在内存里——装了 HEVC 扩展、重开程序就会重新先试原生。
   */
  let hevcNativeFailed = false;
  /**
   * #523：这次打开程序后已经证实「这一集要靠转码才出画面」。从那之后直接走边下边播，
   * 首集仍然按老路径整集解密——内核本来能放 HEVC 的机器不至于被白白拖去转码。
   */
  let dramaStreamPreferred = false;

  /* ---------- 短剧播放器：手动横竖屏 / 全屏 ---------- */
  //
  // 手机外壳（Android / iOS）：控制栏上的按钮强制横屏，再点回到竖屏。锁定交给
  // 原生层（Android Activity.setRequestedOrientation、iOS
  // requestGeometryUpdate），不受系统自动旋转锁影响；横屏时隐藏系统栏全屏播放。
  // 横屏状态下按返回（系统返回键、页面返回按钮、Esc）先回到竖屏，不直接退出；
  // 退出播放器时把方向交还给原来的设置。
  // 桌面外壳没有方向可转，同一个按钮改成窗口全屏；浏览器里用 Fullscreen API。
  const PHONE_LANDSCAPE_QUERY = '(orientation: landscape) and (max-height: 600px)';
  const PLAYER_CONTROLS_IDLE_MS = 3000;
  // 设置 → 阅读 → 高级里可改成 2 / 3 / 5 / 8 秒，默认 3 秒。
  function playerControlsIdleMs() {
    let seconds = 0;
    try {
      const vm = typeof window === 'undefined' ? null : window.LocalBackendViewModel;
      if (typeof vm?.loadExtraPrefs === 'function') seconds = Number(vm.loadExtraPrefs(window.localStorage).player_controls_idle_seconds);
    } catch (_) {}
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : PLAYER_CONTROLS_IDLE_MS;
  }

  const orientationState = {
    // 'rotate'：手机外壳；'window'：桌面外壳窗口全屏；'web'：浏览器全屏；''：不支持。
    kind: '',
    // rotate：播放器当前锁定的方向（'' 表示还没动过，跟随系统）。
    forced: '',
    // window / web：是否处于全屏。
    fullscreen: false,
    // 已经向原生层请求过锁定，退出时要 restore。
    locked: false,
    idleTimer: 0,
    phoneLandscape: null,
  };

  function detectOrientationKind() {
    try {
      if (typeof window.isMobileShell === 'function' && window.isMobileShell()) return 'rotate';
      if (typeof window.isTauriRuntime === 'function' && window.isTauriRuntime()) {
        const win = window.__TAURI__?.window?.getCurrentWindow?.();
        if (win && typeof win.setFullscreen === 'function') return 'window';
      }
    } catch (_) {
      /* 忽略，退回浏览器全屏 */
    }
    const root = document.documentElement;
    if (document.fullscreenEnabled && root && typeof root.requestFullscreen === 'function') return 'web';
    return '';
  }

  function phoneIsLandscape() {
    try {
      if (!orientationState.phoneLandscape && typeof window.matchMedia === 'function') {
        orientationState.phoneLandscape = window.matchMedia(PHONE_LANDSCAPE_QUERY);
      }
      return Boolean(orientationState.phoneLandscape?.matches);
    } catch (_) {
      return false;
    }
  }

  function playerIsOpen() {
    return Boolean(playerDom.overlay && !playerDom.overlay.classList.contains('hidden'));
  }

  /** 播放器现在是否处于横屏 / 全屏的沉浸布局。 */
  function playerIsImmersive() {
    const kind = orientationState.kind;
    if (kind === 'rotate') {
      if (orientationState.forced === 'landscape') return true;
      if (orientationState.forced === 'portrait') return false;
      // 没手动锁过：系统自动旋转把手机转成横屏时也按横屏处理。
      return phoneIsLandscape();
    }
    if (kind === 'window' || kind === 'web') return orientationState.fullscreen;
    return false;
  }

  function renderPlayerOrientation() {
    const button = playerDom.orientation;
    const kind = orientationState.kind;
    const immersive = playerIsOpen() && playerIsImmersive();
    if (button) {
      button.classList.toggle('hidden', !kind);
      button.hidden = !kind;
      const rotate = kind === 'rotate';
      const text = rotate ? (immersive ? '竖屏' : '横屏') : (immersive ? '退出全屏' : '全屏');
      const label = rotate ? (immersive ? '切换到竖屏' : '切换到横屏全屏播放') : (immersive ? '退出全屏' : '全屏播放');
      if (playerDom.orientationLabel) playerDom.orientationLabel.textContent = text;
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.setAttribute('aria-pressed', immersive ? 'true' : 'false');
      button.dataset.mode = rotate ? 'rotate' : 'fullscreen';
      button.disabled = false;
    }
    playerDom.overlay?.classList.toggle('is-immersive', immersive);
    playerDom.overlay?.classList.toggle('is-landscape', immersive && kind === 'rotate');
    document.body.classList.toggle('player-immersive', immersive);
    if (immersive) schedulePlayerControlsHide();
    else showPlayerControls(false);
  }

  function showPlayerControls(rearm = true) {
    if (orientationState.idleTimer) {
      window.clearTimeout(orientationState.idleTimer);
      orientationState.idleTimer = 0;
    }
    playerDom.overlay?.classList.remove('controls-hidden');
    if (rearm) schedulePlayerControlsHide();
  }

  function schedulePlayerControlsHide() {
    if (orientationState.idleTimer) window.clearTimeout(orientationState.idleTimer);
    orientationState.idleTimer = window.setTimeout(() => {
      orientationState.idleTimer = 0;
      const video = playerDom.video;
      // 暂停、出错或还没开始播放时一直显示返回和控制按钮。
      const playing = video && !video.classList.contains('hidden') && !video.paused && !video.ended;
      if (!playerIsOpen() || !playerIsImmersive() || !playing) return;
      if (playerDom.overlay?.contains(document.activeElement)
        && document.activeElement?.tagName === 'SELECT') return;
      playerDom.overlay?.classList.add('controls-hidden');
    }, playerControlsIdleMs());
  }

  async function requestNativeOrientation(mode) {
    const result = await window.api('set_screen_orientation', { mode });
    if (result && result.supported === false) throw new Error('当前平台不支持切换屏幕方向');
    return result;
  }

  async function setWindowFullscreen(on) {
    const win = window.__TAURI__?.window?.getCurrentWindow?.();
    if (!win) throw new Error('当前窗口不支持全屏');
    await win.setFullscreen(Boolean(on));
  }

  async function setWebFullscreen(on) {
    if (on) {
      await playerDom.overlay.requestFullscreen({ navigationUI: 'hide' });
      // 安卓浏览器全屏后才允许锁方向；锁不上（桌面浏览器、iOS Safari）就只全屏。
      try {
        if (window.matchMedia?.('(pointer: coarse)').matches) {
          await window.screen?.orientation?.lock?.('landscape');
        }
      } catch (_) {
        /* 忽略 */
      }
    } else if (document.fullscreenElement) {
      try { window.screen?.orientation?.unlock?.(); } catch (_) { /* 忽略 */ }
      await document.exitFullscreen();
    }
  }

  /** 切到横屏 / 全屏（true）或回到竖屏 / 退出全屏（false）。 */
  async function setPlayerImmersive(on) {
    const kind = orientationState.kind;
    if (!kind) return false;
    const target = Boolean(on);
    if (kind === 'rotate') {
      const previous = orientationState.forced;
      orientationState.forced = target ? 'landscape' : 'portrait';
      renderPlayerOrientation();
      try {
        await requestNativeOrientation(orientationState.forced);
        orientationState.locked = true;
        return true;
      } catch (error) {
        orientationState.forced = previous;
        renderPlayerOrientation();
        window.showToast?.(`切换横竖屏失败：${window.userErrorText(error)}`, 'error');
        return false;
      }
    }
    const previous = orientationState.fullscreen;
    orientationState.fullscreen = target;
    renderPlayerOrientation();
    try {
      if (kind === 'window') await setWindowFullscreen(target);
      else await setWebFullscreen(target);
      return true;
    } catch (error) {
      orientationState.fullscreen = kind === 'web' ? Boolean(document.fullscreenElement) : previous;
      renderPlayerOrientation();
      window.showToast?.(`切换全屏失败：${window.userErrorText(error)}`, 'error');
      return false;
    }
  }

  function togglePlayerOrientation() {
    return setPlayerImmersive(!playerIsImmersive());
  }

  /**
   * 返回键语义：横屏 / 全屏时先退回竖屏 / 窗口，返回 true 表示这次返回已经被
   * 消化，不要再关闭播放器。
   */
  function exitPlayerImmersiveForBack() {
    if (!playerIsOpen() || !playerIsImmersive()) return false;
    void setPlayerImmersive(false);
    return true;
  }

  function preparePlayerOrientation() {
    orientationState.kind = detectOrientationKind();
    orientationState.forced = '';
    orientationState.fullscreen = false;
    renderPlayerOrientation();
  }

  /** 退出播放器：解除锁定，把方向 / 全屏交还给原来的设置。 */
  function releasePlayerOrientation() {
    const kind = orientationState.kind;
    const wasFullscreen = orientationState.fullscreen;
    const wasLocked = orientationState.locked;
    orientationState.forced = '';
    orientationState.fullscreen = false;
    orientationState.locked = false;
    if (orientationState.idleTimer) {
      window.clearTimeout(orientationState.idleTimer);
      orientationState.idleTimer = 0;
    }
    playerDom.overlay?.classList.remove('is-immersive', 'is-landscape', 'controls-hidden');
    document.body.classList.remove('player-immersive');
    if (kind === 'rotate' && wasLocked) {
      requestNativeOrientation('restore').catch(() => {});
    } else if (kind === 'window' && wasFullscreen) {
      setWindowFullscreen(false).catch(() => {});
    } else if (kind === 'web' && document.fullscreenElement) {
      setWebFullscreen(false).catch(() => {});
    }
  }

  function bindPlayerOrientation() {
    playerDom.orientation?.addEventListener('click', (event) => {
      event.preventDefault();
      void togglePlayerOrientation();
    });
    // 自动旋转（没手动锁时）转到横屏，或桌面窗口被系统退出全屏，都要同步布局。
    try {
      const query = window.matchMedia?.(PHONE_LANDSCAPE_QUERY);
      if (query) {
        orientationState.phoneLandscape = query;
        const sync = () => { if (playerIsOpen()) renderPlayerOrientation(); };
        if (typeof query.addEventListener === 'function') query.addEventListener('change', sync);
        else if (typeof query.addListener === 'function') query.addListener(sync);
      }
    } catch (_) {
      /* 忽略 */
    }
    document.addEventListener('fullscreenchange', () => {
      if (orientationState.kind !== 'web' || !playerIsOpen()) return;
      orientationState.fullscreen = Boolean(document.fullscreenElement);
      renderPlayerOrientation();
    });
    window.addEventListener('resize', () => {
      if (orientationState.kind !== 'window' || !orientationState.fullscreen || !playerIsOpen()) return;
      const win = window.__TAURI__?.window?.getCurrentWindow?.();
      if (!win || typeof win.isFullscreen !== 'function') return;
      win.isFullscreen().then((value) => {
        if (value || !orientationState.fullscreen) return;
        orientationState.fullscreen = false;
        renderPlayerOrientation();
      }).catch(() => {});
    });
    // 沉浸布局里任何操作都先把返回和控制按钮叫出来，停 3 秒后再隐藏。
    ['pointerdown', 'pointermove', 'touchstart', 'keydown'].forEach((type) => {
      playerDom.overlay?.addEventListener(type, () => {
        if (playerIsImmersive()) showPlayerControls(true);
      }, { passive: true });
    });
    playerDom.video?.addEventListener('pause', () => {
      if (playerIsImmersive()) showPlayerControls(false);
    });
    playerDom.video?.addEventListener('play', () => {
      if (playerIsImmersive()) schedulePlayerControlsHide();
    });
    // Android 系统返回键：app.js 把它转成 fanqie:back-request。播放器在最上层，
    // 用捕获阶段先拿到：横屏先回竖屏，竖屏关闭播放器，都不让它退出整个 App。
    window.addEventListener('fanqie:back-request', (event) => {
      if (!playerIsOpen() || event.defaultPrevented) return;
      if (!exitPlayerImmersiveForBack()) closePlayer();
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  /* 短剧播放器：手动横竖屏 / 全屏（完） */

  function currentEpisode() {
    return playerState.episodes[playerState.index] || null;
  }

  function playerPositionKey(episode) {
    return `fanqie.media.pos.${playerState.dramaId}.${episode?.id || ''}`;
  }

  function readSavedPosition(episode) {
    try {
      const value = Number(window.localStorage.getItem(playerPositionKey(episode)) || 0);
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch (_) {
      return 0;
    }
  }

  function clearSavedPosition(episode) {
    try {
      window.localStorage.removeItem(playerPositionKey(episode));
    } catch (_) {
      /* 存储不可用时忽略 */
    }
  }

  /** 立刻记下这一集播到哪了。快到结尾（或已播完）就不记，免得下次一进来就是片尾。 */
  function savePlayerPositionNow(cloudMode = 'force') {
    const video = playerDom.video;
    const episode = currentEpisode();
    if (!video || !episode || !playerState.dramaId || playerState.sources.length === 0) return;
    const duration = Number(video.duration);
    const position = Number(video.currentTime);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position) || position < 1) return;
    if (video.ended || position >= duration - 2) return;
    try {
      window.localStorage.setItem(playerPositionKey(episode), String(Math.floor(position)));
    } catch (_) {
      /* 忽略 */
    }
    // 同一份进度也报给官方账号（和官方客户端互通）；播放中节流，暂停/拖动/退出时立刻报。
    reportCloudProgress('drama', {
      ids: playerState.shelfIds,
      bookId: playerState.dramaId,
      itemId: episode.id,
      index: episode.index,
      positionMs: Math.floor(position * 1000),
      durationMs: Math.floor(duration * 1000),
    }, cloudMode === 'force');
  }

  function updatePlayerPosition(current, duration) {
    if (!playerDom.position) return;
    if (!duration || !Number.isFinite(duration)) {
      playerDom.position.textContent = '— / —';
      return;
    }
    playerDom.position.textContent = `${formatDuration(current)} / ${formatDuration(duration)}`;
  }

  function setPlayerLoading(busy) {
    playerDom.loading?.classList.toggle('hidden', !busy);
    if (busy) resetPlayerLoadingText();
  }

  const PLAYER_LOADING_DEFAULT = '正在获取播放地址…';

  function resetPlayerLoadingText() {
    if (playerDom.loadingText) playerDom.loadingText.textContent = PLAYER_LOADING_DEFAULT;
  }

  function formatMegabytes(bytes) {
    const value = Number(bytes) || 0;
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }

  /**
   * Issue #520：边下边播时把「正在获取播放地址…」换成真实进度——百分比来自后端
   * 已经解成明文的字节水位（`ready / total`），不是估算，一直显示到出第一帧。
   */
  function startStreamLoading(source, token) {
    const paint = () => {
      if (token !== playerState.token) {
        stopStreamLoading();
        return;
      }
      const text = playerDom.loadingText;
      if (!text) return;
      const got = source?.bytes?.byteLength || 0;
      const total = Number(source?.total) || 0;
      if (source?.error) {
        text.textContent = '这一集读取失败，正在换一种方式…';
      } else if (!got) {
        text.textContent = PLAYER_LOADING_DEFAULT;
      } else if (total > 0 && got < total) {
        const percent = Math.min(99, Math.max(1, Math.floor((got / total) * 100)));
        text.textContent = `正在下载 ${percent}%（${formatMegabytes(got)} / ${formatMegabytes(total)}）`;
      } else {
        text.textContent = '正在解密并准备画面…';
      }
    };
    stopStreamLoading();
    playerState.streamLoading = true;
    setPlayerLoading(true);
    paint();
    playerState.streamLoadingTimer = window.setInterval(paint, 250);
    // 出画面就收掉加载层；只等一次。
    try {
      playerState.videoPlayingStop?.();
    } catch (_) {
      // 忽略
    }
    const video = playerDom.video;
    const stop = () => stopStreamLoading();
    playerState.videoPlayingStop = () => {
      video?.removeEventListener('playing', stop);
      playerState.videoPlayingStop = null;
    };
    video?.addEventListener('playing', stop, { once: true });
  }

  function stopStreamLoading() {
    if (playerState.streamLoadingTimer) {
      window.clearInterval(playerState.streamLoadingTimer);
      playerState.streamLoadingTimer = 0;
    }
    playerState.videoPlayingStop?.();
    if (playerState.streamLoading) {
      playerState.streamLoading = false;
      setPlayerLoading(false);
    }
    resetPlayerLoadingText();
  }

  function hidePlayerError() {
    playerDom.error?.classList.add('hidden');
  }

  function showPlayerError(message, options = {}) {
    if (!playerDom.error) return;
    if (playerDom.errorTitle) {
      playerDom.errorTitle.textContent = options.title || '无法播放';
    }
    if (playerDom.errorText) playerDom.errorText.textContent = message;
    playerDom.error.classList.remove('hidden');
    if (playerDom.retry) playerDom.retry.hidden = !options.retry;
  }

  function renderPlayerEpisodeOptions() {
    if (!playerDom.select) return;
    playerDom.select.innerHTML = playerState.episodes
      .map((episode) => `<option value="${window.escapeHtml(episode.id)}">${window.escapeHtml(episode.title)}</option>`)
      .join('');
  }

  function updatePlayerNav() {
    const episode = currentEpisode();
    if (playerDom.episodeTitle) {
      const duration = formatDuration(episode?.duration || 0);
      playerDom.episodeTitle.textContent = episode
        ? `${episode.title}${duration ? ` · ${duration}` : ''}`
        : '选集后开始播放';
    }
    if (playerDom.prev) playerDom.prev.disabled = playerState.index <= 0;
    if (playerDom.next) {
      playerDom.next.disabled = playerState.index < 0
        || playerState.index >= playerState.episodes.length - 1;
    }
    if (playerDom.select && episode) playerDom.select.value = episode.id;
    if (playerDom.download) playerDom.download.disabled = !episode;
  }

  function stopHevcFallback() {
    if (playerState.hevcFallback) {
      try { playerState.hevcFallback.stop(); } catch (_) { /* 忽略 */ }
      playerState.hevcFallback = null;
    }
    stopStreamLoading();
    // #523：切集或关播放器时把后台下载也停掉，别让它继续吃带宽。
    if (playerState.streamSource) {
      try { playerState.streamSource.stop(); } catch (_) { /* 忽略 */ }
      playerState.streamSource = null;
    }
  }

  /**
   * 停掉当前这一集。顺序有讲究：先暂停、再把 <video> 从 blob 上摘下来（removeAttribute + load），
   * 最后才释放 blob URL。以前是先 revoke 再卸载：播到一半时播放器还在分段读这个 blob，
   * URL 被提前作废后，安卓 WebView 的媒体管线拆除可能一直等不到那次读取结束，整个页面就僵住了
   * （不会弹"应用无响应"）。播完一集再切走时整集早就读完了，所以只在"看到一半返回"时出事。
   */
  function stopPlayerVideo() {
    const video = playerDom.video;
    try { stopHevcFallback(); } catch (_) { /* 忽略：兼容播放收尾失败也要继续往下停 */ }
    const objectUrl = playerState.objectUrl;
    playerState.objectUrl = '';
    if (video) {
      try { video.pause(); } catch (_) { /* 忽略 */ }
      try { video.removeAttribute('src'); } catch (_) { /* 忽略 */ }
      try { video.load(); } catch (_) { /* 忽略 */ }
      video.classList.add('hidden');
    }
    // 解密后的整集是用 blob URL 喂给 <video> 的，切集时必须手动释放，否则内存一直涨。
    // 等 <video> 真正松手（下一个任务）再释放，绝不在它还在读的时候作废。
    if (objectUrl) {
      window.setTimeout(() => {
        try { URL.revokeObjectURL(objectUrl); } catch (_) { /* 忽略 */ }
      }, 1500);
    }
  }

  function openDramaPlayer(episodeId) {
    const detail = mediaState.drama.detail;
    if (!detail) {
      window.showToast('请先选择一部短剧', 'error');
      return;
    }
    if (dramaNeedsLogin('drama', episodeId)) return;
    const episodes = (Array.isArray(detail.episodes) ? detail.episodes : [])
      .map((entry, index) => {
        const id = String(entry.item_id || entry.video_id || entry.id || '').trim();
        const order = Number(entry.index || 0) || (index + 1);
        return {
          id,
          index: order,
          title: String(entry.title || `第 ${order} 集`),
          duration: Number(entry.duration || 0),
        };
      })
      .filter((item) => item.id);
    if (!episodes.length) {
      const access = String(detail.episode_access || '');
      const message = access === 'login_required'
        ? '在线播放需要登录后获取剧集列表'
        : (access === 'error' ? '剧集列表读取失败，请稍后重试' : '该剧暂无剧集数据');
      window.showToast(message, 'error');
      return;
    }
    playerState.dramaId = itemIdOf('drama', detail.drama || {});
    playerState.shelfIds = mediaIdCandidates('drama');
    playerState.dramaTitle = String(detail.drama?.title || '');
    playerState.episodes = episodes;
    // 互动短剧（official_more.js）：有剧情图的剧，每集看完弹出选项，按选择跳到对应的一集。
    try {
      window.fanqieDramaInteractive?.attach?.({
        dramaId: playerState.dramaId,
        overlay: playerDom.overlay,
        currentId: () => currentEpisode()?.id || '',
        playById: (vid) => {
          const at = playerState.episodes.findIndex((item) => item.id === String(vid));
          if (at >= 0) void playEpisodeAt(at);
          return at >= 0;
        },
      });
    } catch (_) { /* 互动模块出错不影响普通播放 */ }
    if (playerDom.dramaTitle) playerDom.dramaTitle.textContent = playerState.dramaTitle || '短剧';
    if (playerDom.autoplay) {
      try {
        const saved = window.localStorage.getItem(AUTOPLAY_STORAGE_KEY);
        playerDom.autoplay.checked = saved === null ? true : saved === '1';
      } catch (_) {
        playerDom.autoplay.checked = true;
      }
    }
    renderPlayerEpisodeOptions();
    openMediaOverlay(playerDom.overlay);
    preparePlayerOrientation();
    const targetIndex = Math.max(0, episodes.findIndex((item) => item.id === String(episodeId || '')));
    void playEpisodeAt(targetIndex);
  }

  function startPlayerSource(sourceIndex) {
    const source = playerState.sources[sourceIndex];
    const video = playerDom.video;
    if (!video) return;
    if (!source) {
      showPlayerError(
        '播放失败：番茄的短剧是 CENC 加密流，画面多用字节自研 bvc2 编码。浏览器内核没有对应的解密与解码能力，换浏览器、装解码包都没用——这是平台限制，不是播放器设置问题。',
        { retry: true, title: '平台加密流' },
      );
      return;
    }
    playerState.sourceIndex = sourceIndex;
    hidePlayerError();
    playerDom.hint?.classList.add('hidden');
    video.classList.remove('hidden');
    playerPictureWatch?.reset();
    video.src = source.url;
    video.load();
    const labels = [];
    if (source.definition) labels.push(String(source.definition));
    if (source.width && source.height) labels.push(`${source.width}×${source.height}`);
    if (source.codec) labels.push(String(source.codec));
    if (source.backup) labels.push('备用线路');
    if (playerDom.source) playerDom.source.textContent = labels.join(' · ');
    const episode = currentEpisode();
    const resumeAt = readSavedPosition(episode);
    const onMetadata = () => {
      video.removeEventListener('loadedmetadata', onMetadata);
      if (resumeAt > 5 && (!video.duration || resumeAt < video.duration - 10)) {
        try {
          video.currentTime = resumeAt;
        } catch (_) {
          /* 忽略 */
        }
      }
      void video.play().catch(() => {
        /* 自动播放被策略拦截时由用户点播放键 */
      });
    };
    video.addEventListener('loadedmetadata', onMetadata);
  }

  /**
   * 兼容播放：内核解不了 HEVC 画面时，用 hevc.js 在后台把画面转成 H.264 再播
   * （drama_hevc_fallback.js）。声音原样播放。转码失败就回到「只有声音」的说明。
   */
  function startHevcFallback(startAt) {
    return startHevcFallbackFrom(playerState.plainBytes, startAt, '已解密');
  }

  /** #523：同一套转码管线，字节来源可以是整集，也可以是还在下载的流。 */
  function startHevcFallbackFrom(source, startAt, originLabel) {
    const video = playerDom.video;
    const fallback = window.FanqieDramaHevcFallback;
    if (!video || !source || !fallback) return false;
    // 这一集既然要靠转码，后面的集就别再整集下载了（#523）。
    dramaStreamPreferred = true;
    const token = playerState.token;
    stopHevcFallback();
    if (playerState.objectUrl) {
      try { URL.revokeObjectURL(playerState.objectUrl); } catch (_) { /* 忽略 */ }
      playerState.objectUrl = '';
    }
    try { video.pause(); } catch (_) { /* 忽略 */ }
    hidePlayerError();
    playerDom.hint?.classList.add('hidden');
    video.classList.remove('hidden');
    playerPictureWatch?.reset();
    const label = `${originLabel || '已解密'} · 原画 ${window.FanqieDramaVideoCheck?.codecLabel(playerState.videoCodec) || 'HEVC'} · 兼容播放`;
    if (playerDom.source) playerDom.source.textContent = label;
    let slowSegments = 0;
    try {
      playerState.hevcFallback = fallback.play(video, source, {
        startAt,
        onReady: () => {
          if (token !== playerState.token) return;
          void video.play().catch(() => {
            /* 自动播放被策略拦截时由用户点播放键 */
          });
        },
        onStats: ({ speed, workers }) => {
          if (token !== playerState.token || !playerDom.source) return;
          // 几个 Worker 并行转，每段的速度乘上路数才是总速度。
          // 连着几段总速度比播得慢，说明这台设备跟不上，会边播边卡。
          const lanes = Math.max(1, Number(workers) || 1);
          slowSegments = speed * lanes < 1 ? slowSegments + 1 : 0;
          const base = lanes > 1 ? `${label} · ${lanes} 路并行` : label;
          playerDom.source.textContent = slowSegments >= 3 ? `${base} · 转码偏慢，可能卡顿` : base;
        },
        onError: (error) => {
          if (token !== playerState.token) return;
          playerState.hevcFallback = null;
          try { video.pause(); } catch (_) { /* 忽略 */ }
          const reason = String(error?.message || error || '').trim();
          showPlayerError(
            `兼容播放也没能出画面${reason ? `（${reason}）` : ''}。${window.FanqieDramaVideoCheck?.noPictureMessage(playerState.videoCodec, window.navigator?.userAgent) || ''}`,
            { title: '只有声音、没有画面' },
          );
        },
      });
    } catch (error) {
      playerState.hevcFallback = null;
      return false;
    }
    return true;
  }

  /**
   * Issue #523：能边下边播就边下边播。
   * 返回 true 表示这一集的播放已经交给流式管线，false 表示退回整集解密。
   */
  async function tryStreamPlayback(episode, token) {
    const fallback = window.FanqieDramaHevcFallback;
    const streamFactory = window.FanqieDramaStream;
    const video = playerDom.video;
    if (!fallback || !streamFactory || !video) return false;
    if (!hevcNativeFailed && !dramaStreamPreferred) return false;
    if (typeof fallback.canTranscode !== 'function' || !(await fallback.canTranscode())) return false;
    const source = streamFactory.create((action, payload) => window.api(action, payload));
    let opened = null;
    try {
      opened = await source.open(episode.id);
    } catch (_) {
      source.stop();
      return false;
    }
    if (token !== playerState.token) {
      source.stop();
      return true;
    }
    if (!fallback.isTranscodableCodec(opened.codec)) {
      source.stop();
      return false;
    }
    playerState.videoCodec = String(opened.codec || '');
    playerState.plainBytes = null;
    playerState.streamSource = source;
    playerState.sources = [];
    const resumeAt = readSavedPosition(episode);
    if (!startHevcFallbackFrom(source, resumeAt > 5 ? resumeAt : 0, '边下边播')) {
      source.stop();
      playerState.streamSource = null;
      return false;
    }
    startStreamLoading(source, token);
    return true;
  }

  async function playEpisodeAt(index) {
    const episode = playerState.episodes[index];
    if (!episode) return;
    playerState.index = index;
    // 书架里记下「看到第几集」，下次从书架点进来直接续上。
    touchShelfProgress('drama', playerState.shelfIds, episode.id, `第 ${episode.index} 集`);
    recordMediaHistory('drama', playerState.dramaId, episode.id, `第 ${episode.index} 集`, episode.index - 1);
    playerState.token += 1;
    const token = playerState.token;
    playerState.busy = true;
    playerState.sources = [];
    playerState.sourceIndex = 0;
    playerState.plainBytes = null;
    hidePlayerError();
    playerDom.hint?.classList.add('hidden');
    setPlayerLoading(true);
    stopPlayerVideo();
    if (playerDom.source) playerDom.source.textContent = '';
    updatePlayerPosition(0, 0);
    updatePlayerNav();
    try {
      // Issue #520：这一集正好在后台预取时先等它落地，然后下面那次 drama_decrypt
      // 直接命中磁盘缓存，不会把整集再下载解密一遍。
      const prefetchJob = prefetchJobs.get(episode.id);
      if (prefetchJob) {
        try {
          await prefetchJob;
        } catch (_) {
          // 预取失败就照常走下面的正常路径。
        }
        if (token !== playerState.token) return;
      }
      // #523：这一集如果注定要靠转码，就先开流边下边播，首帧不用等整集。
      if (await tryStreamPlayback(episode, token)) return;
      // 直链是 CENC 加密流（hvc1/bvc2 + 逐 sample 加密），浏览器内核解不了。
      // 先让后端把 spade_a 还原成内容密钥、解成普通 MP4，再用 blob 播放。
      let plain = null;
      try {
        plain = await window.api('drama_decrypt', {
          drama_id: playerState.dramaId,
          item_id: episode.id,
        });
      } catch (_) {
        plain = null;
      }
      if (token !== playerState.token) return;
      if (plain && plain.data) {
        const binary = atob(plain.data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: plain.mime || 'video/mp4' }));
        playerState.objectUrl = blobUrl;
        // 解密成功不代表能出画面：视频轨是 HEVC / bvc2，内核解不了时只有声音。
        playerState.videoCodec = String(plain.codec || '');
        const videoCheck = window.FanqieDramaVideoCheck;
        const codecName = videoCheck?.codecLabel(playerState.videoCodec) || '';
        playerState.sources = [{ url: blobUrl, definition: plain.local_file ? '本地已下载' : '已解密', codec: codecName ? `原画 ${codecName}` : '原画' }];
        const fallback = window.FanqieDramaHevcFallback;
        // bvc2（VVC）没有任何内核能原生解：直接走兼容播放（vvdec 解码 → H.264）。
        if (fallback?.isVvcCodec?.(playerState.videoCodec)) {
          playerState.plainBytes = bytes;
          const ok = await fallback.canTranscode();
          if (token !== playerState.token) return;
          if (ok) {
            const resumeAt = readSavedPosition(episode);
            if (startHevcFallback(resumeAt > 5 ? resumeAt : 0)) return;
          }
          showPlayerError(videoCheck?.unsupportedCodecMessage(playerState.videoCodec) || '这一集的编码放不出画面。', { title: '这一集放不出画面' });
          return;
        }
        if (fallback?.isHevcCodec(playerState.videoCodec)) {
          playerState.plainBytes = bytes;
          if (hevcNativeFailed && await fallback.canTranscode()) {
            if (token !== playerState.token) return;
            const resumeAt = readSavedPosition(episode);
            startHevcFallback(resumeAt > 5 ? resumeAt : 0);
            return;
          }
          if (token !== playerState.token) return;
        }
        startPlayerSource(0);
        return;
      }
      playerState.videoCodec = '';
      const payload = await window.api('drama_play', {
        drama_id: playerState.dramaId,
        item_id: episode.id,
        index: episode.index,
        title: episode.title,
      });
      if (token !== playerState.token) return;
      const sources = Array.isArray(payload?.sources)
        ? payload.sources.filter((item) => item && item.url)
        : [];
      if (!sources.length) throw new Error('没有拿到可用的播放地址');
      playerState.sources = sources;
      startPlayerSource(0);
    } catch (error) {
      if (token !== playerState.token) return;
      showPlayerError(window.userErrorText(error, '获取播放地址失败'), { retry: true, title: '获取播放地址失败' });
    } finally {
      if (token === playerState.token) {
        playerState.busy = false;
        // 流式播放时加载层留到第一帧：进度要一直显示到出画面（#520）。
        if (!playerState.streamLoading) setPlayerLoading(false);
      }
    }
  }

  // 视频流预取：本集开始播放几秒后，让后端把下一集下载解密进磁盘缓存，
  // 上滑 / 连播到下一集时直接命中缓存。只预取一集，不回传视频数据。
  let playerGestures = null;
  let playerPictureWatch = null;
  let playerDanmaku = null;
  let playerPanels = null;
  const prefetchedEpisodes = new Set();
  // Issue #520：同一集正在后台预取时，切过去要先等它，别把整集下载解密再跑一遍。
  const prefetchJobs = new Map();
  let prefetchTimer = 0;

  function schedulePlayerPrefetch() {
    window.clearTimeout(prefetchTimer);
    const token = playerState.token;
    prefetchTimer = window.setTimeout(() => {
      if (token !== playerState.token || !playerIsOpen()) return;
      const next = playerState.episodes[playerState.index + 1];
      if (!next || prefetchedEpisodes.has(next.id)) return;
      prefetchedEpisodes.add(next.id);
      const job = Promise.resolve(window.api('drama_decrypt', {
        drama_id: playerState.dramaId,
        item_id: next.id,
        prefetch: true,
      })).catch(() => { prefetchedEpisodes.delete(next.id); })
        .finally(() => { prefetchJobs.delete(next.id); });
      prefetchJobs.set(next.id, job);
    }, 1500);
  }

  function stepEpisode(delta) {
    const nextIndex = playerState.index + delta;
    if (nextIndex < 0 || nextIndex >= playerState.episodes.length) return;
    void playEpisodeAt(nextIndex);
  }

  async function downloadCurrentEpisode(button) {
    const episode = currentEpisode();
    if (!episode) return;
    const ok = await downloadOne('drama', episode.id, button, episode.index);
    // downloadOne 成功后会留下「已下载」并把按钮锁死；播放器里换集之后
    // 同一个按钮还要继续用，所以这里恢复初始文案。
    if (button) {
      button.textContent = '下载本集';
      button.disabled = false;
    }
    return ok;
  }

  let playerClosing = false;

  /** 收尾的每一步各自兜住：哪一步抛错都不能让覆盖层留在屏幕上。 */
  function closeStep(label, run) {
    try {
      run();
    } catch (error) {
      console.warn(`[drama] 关闭播放器时 ${label} 失败`, error);
    }
  }

  /**
   * 关闭播放器（返回键、手势、左上角箭头都走这里）。
   * 1. 防重入：系统返回和页面按钮可能前后脚各来一次。
   * 2. 先记下播放位置、暂停，再立刻把界面收起，返回马上生效；
   * 3. 真正卸载视频放到下一个任务里做，并且只在这期间没有重新打开播放器时才做。
   */
  function closePlayer() {
    if (playerClosing) return;
    playerClosing = true;
    try {
      closeStep('保存进度', () => savePlayerPositionNow());
      closeStep('互动剧情', () => window.fanqieDramaInteractive?.detach?.());
      playerState.token += 1;
      const closeToken = playerState.token;
      // 先清空候选再停视频：removeAttribute('src') + load() 会触发一次
      // error 事件，若此时候选仍非空，回退逻辑会把错误面板弹到已关闭的
      // 覆盖层上。
      playerState.sources = [];
      playerState.sourceIndex = 0;
      closeStep('暂停', () => playerDom.video?.pause());
      closeStep('兼容播放', () => stopHevcFallback());
      closeStep('加载状态', () => setPlayerLoading(false));
      closeStep('屏幕方向', () => releasePlayerOrientation());
      closeStep('手势', () => playerGestures?.reset());
      closeStep('弹幕', () => playerDanmaku?.reset());
      closeStep('面板', () => playerPanels?.reset());
      window.clearTimeout(prefetchTimer);
      closeStep('覆盖层', () => closeMediaOverlay(playerDom.overlay));
      window.setTimeout(() => {
        if (playerState.token !== closeToken) return;
        closeStep('卸载视频', () => stopPlayerVideo());
        playerState.plainBytes = null;
      }, 0);
    } finally {
      playerClosing = false;
    }
  }

  /** 页面上的返回按钮：横屏 / 全屏时先回到竖屏，再按一次才退出播放器。 */
  function handlePlayerBack() {
    if (exitPlayerImmersiveForBack()) return;
    closePlayer();
  }

  function bindPlayer() {
    if (!playerDom.overlay) return;
    playerDom.close?.addEventListener('click', handlePlayerBack);
    bindPlayerOrientation();
    playerDom.prev?.addEventListener('click', () => stepEpisode(-1));
    playerDom.next?.addEventListener('click', () => stepEpisode(1));
    playerDom.retry?.addEventListener('click', () => {
      if (playerState.index < 0) return;
      void playEpisodeAt(playerState.index);
    });
    playerDom.download?.addEventListener('click', () => downloadCurrentEpisode(playerDom.download));
    playerDom.errorDownload?.addEventListener('click', () => downloadCurrentEpisode(playerDom.errorDownload));
    playerDom.select?.addEventListener('change', () => {
      const target = playerState.episodes.findIndex((item) => item.id === playerDom.select.value);
      if (target >= 0) void playEpisodeAt(target);
    });
    playerDom.autoplay?.addEventListener('change', () => {
      try {
        window.localStorage.setItem(AUTOPLAY_STORAGE_KEY, playerDom.autoplay.checked ? '1' : '0');
      } catch (_) {
        /* 忽略 */
      }
    });

    const video = playerDom.video;
    if (!video) return;
    // 手势层（上下滑切集、长按倍速、横滑调进度、横屏锁）在 drama_player_gestures.js。
    playerGestures = window.FanqieDramaGestures?.attach({
      stage: document.getElementById('playerStage'),
      video,
      footerActions: document.querySelector('#playerOverlay .player-footer-actions'),
      step: stepEpisode,
      canStep: (delta) => {
        const target = playerState.index + delta;
        return target >= 0 && target < playerState.episodes.length;
      },
      isLandscape: playerIsImmersive,
    }) || null;
    // 弹幕（开关、透明度、密度）在 drama_danmaku.js。
    playerDanmaku = window.FanqieDramaDanmaku?.attach({
      stage: document.getElementById('playerStage'),
      video,
      footerActions: document.querySelector('#playerOverlay .player-footer-actions'),
      api: (action, payload) => window.api(action, payload),
      current: () => {
        const episode = playerState.episodes[playerState.index];
        return episode ? { dramaId: playerState.dramaId, itemId: episode.id } : null;
      },
    }) || null;
    // 剧内评论 / 相关推荐侧栏在 drama_player_panels.js。
    playerPanels = window.FanqieDramaPanels?.attach({
      overlay: playerDom.overlay,
      footerActions: document.querySelector('#playerOverlay .player-footer-actions'),
      video,
      api: (action, payload) => window.api(action, payload),
      dramaId: () => playerState.dramaId,
      isLastEpisode: () => playerState.index >= playerState.episodes.length - 1,
      openDrama: (id) => {
        closePlayer();
        void openDetail('drama', id);
      },
      previewImage: (src, image) => window.openReaderImagePreview?.(src, image),
    }) || null;
    video.addEventListener('playing', schedulePlayerPrefetch);
    // 有声音、画面全黑：内核解不了视频轨时 <video> 不报错，播几秒还没一帧画面就停下来说清楚。
    playerPictureWatch = window.FanqieDramaVideoCheck?.watch(video, {
      onNoPicture: () => {
        if (!playerDom.overlay || playerDom.overlay.classList.contains('hidden')) return;
        try {
          video.pause();
        } catch (_) {
          /* 忽略 */
        }
        // HEVC 而且还没试过兼容播放：从当前位置切到 hevc.js 转码。
        const fallback = window.FanqieDramaHevcFallback;
        if (!playerState.hevcFallback && playerState.plainBytes
          && fallback?.isHevcCodec(playerState.videoCodec)) {
          const token = playerState.token;
          const resumeAt = video.currentTime || 0;
          setPlayerLoading(true);
          void fallback.canTranscode().then((ok) => {
            if (token !== playerState.token) return;
            setPlayerLoading(false);
            if (ok && startHevcFallback(Math.max(0, resumeAt - 0.5))) {
              hevcNativeFailed = true;
              return;
            }
            showPlayerError(
              window.FanqieDramaVideoCheck.noPictureMessage(playerState.videoCodec, window.navigator?.userAgent),
              { title: '只有声音、没有画面' },
            );
          });
          return;
        }
        stopHevcFallback();
        showPlayerError(
          window.FanqieDramaVideoCheck.noPictureMessage(playerState.videoCodec, window.navigator?.userAgent),
          { title: '只有声音、没有画面' },
        );
      },
    }) || null;
    // 直链可能有多条：加密流或线路异常时逐条回退，全部失败再给明确说明。
    video.addEventListener('error', () => {
      if (!playerState.sources.length) return;
      if (!playerDom.overlay || playerDom.overlay.classList.contains('hidden')) return;
      if (playerState.hevcFallback) {
        // 兼容播放喂进去的数据内核不认：不是线路问题，别再去试直链。
        stopHevcFallback();
        showPlayerError(
          `兼容播放出错了。${window.FanqieDramaVideoCheck?.noPictureMessage(playerState.videoCodec, window.navigator?.userAgent) || ''}`,
          { retry: true, title: '只有声音、没有画面' },
        );
        return;
      }
      const nextIndex = playerState.sourceIndex + 1;
      if (nextIndex < playerState.sources.length) {
        startPlayerSource(nextIndex);
        return;
      }
      showPlayerError(
        '播放失败：几条直链都试过了。番茄短剧是 CENC 加密 + bvc2 编码，内置播放器和系统播放器都解不开，这不是网络问题。',
        { retry: true },
      );
    });
    video.addEventListener('timeupdate', () => {
      if (!video.duration) return;
      updatePlayerPosition(video.currentTime, video.duration);
      const episode = currentEpisode();
      if (!episode) return;
      const now = Date.now();
      if (now - playerState.lastSavedAt < 3000) return;
      playerState.lastSavedAt = now;
      savePlayerPositionNow('throttle');
    });
    // 每 3 秒才存一次会丢掉最后几秒：暂停、拖动完、切到后台时立刻补存一次。
    video.addEventListener('pause', () => savePlayerPositionNow());
    video.addEventListener('seeked', () => savePlayerPositionNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') savePlayerPositionNow();
    });
    window.addEventListener('pagehide', () => savePlayerPositionNow());
    video.addEventListener('durationchange', () => {
      updatePlayerPosition(video.currentTime, video.duration);
    });
    video.addEventListener('ended', () => {
      const episode = currentEpisode();
      if (episode) clearSavedPosition(episode);
      // 互动短剧：这一集有剧情选项时由互动模块接管，不自动播下一集。
      let handled = false;
      try { handled = Boolean(window.fanqieDramaInteractive?.onEnded?.(episode?.id || '')); } catch (_) { handled = false; }
      if (handled) return;
      const next = playerState.episodes[playerState.index + 1];
      // 这一集看完了：进度直接记到下一集，下次进来接着看下一集，而不是把这一集从头重播。
      if (next) {
        touchShelfProgress('drama', playerState.shelfIds, next.id, `第 ${next.index} 集`);
        reportCloudProgress('drama', {
          ids: playerState.shelfIds,
          bookId: playerState.dramaId,
          itemId: next.id,
          index: next.index,
          positionMs: 0,
          durationMs: Math.floor(Number(next.duration || 0) * 1000),
        }, true);
      }
      if (next && playerDom.autoplay?.checked) {
        void playEpisodeAt(playerState.index + 1);
      }
    });
  }

  /* ---------- 漫画阅读器 ---------- */

  const readerDom = {
    overlay: document.getElementById('comicReader'),
    title: document.getElementById('comicReaderTitle'),
    chapter: document.getElementById('comicReaderChapter'),
    select: document.getElementById('comicReaderChapterSelect'),
    mode: document.getElementById('comicReaderModeButton'),
    stage: document.getElementById('comicReaderStage'),
    pages: document.getElementById('comicReaderPages'),
    // Issue #428 跨话连续长条：上一话的尾巴和预先接上的下一话，当前话仍只在 pages 里。
    prevStrip: document.getElementById('comicReaderPrevStrip'),
    nextStrip: document.getElementById('comicReaderNextStrip'),
    hint: document.getElementById('comicReaderHint'),
    prevButton: document.getElementById('comicReaderPrevButton'),
    nextButton: document.getElementById('comicReaderNextButton'),
    pageLabel: document.getElementById('comicReaderPageLabel'),
    pagePrev: document.getElementById('comicPagePrevButton'),
    pageNext: document.getElementById('comicPageNextButton'),
    close: document.getElementById('comicReaderCloseButton'),
    header: document.querySelector('#comicReader .comic-reader-header'),
    footer: document.querySelector('#comicReader .comic-reader-footer'),
    immersiveProgress: document.getElementById('comicReaderImmersiveProgress'),
    zoomButton: document.getElementById('comicReaderZoomButton'),
  };

  const readerState = {
    comicId: '',
    shelfIds: [],
    title: '',
    chapters: [],
    index: -1,
    chapter: null,
    prev: null,
    next: null,
    images: [],
    page: 0,
    paged: false,
    modeInitialized: false,
    token: 0,
    observer: null,
    // 沉浸状态与工具栏显隐同步；点画面中央在沉浸和常规阅读间切换。
    immersive: false,
    controlsVisible: true,
    gesture: null,
    // 已经告诉原生层的系统栏状态；null 表示还没同步过。
    fullscreenApplied: null,
    // 连续模式恢复上次位置时的锚点（页号 + 页内比例）；null 表示没在恢复。
    restoreAnchor: null,
    restoreDeadline: 0,
    saveTimer: 0,
    // 上一次单击（判双击放大用）和双指张开的起始状态。
    lastTap: null,
    pointers: new Map(),
    pinch: null,
    // Issue #428：滑到底自动下一话。armedAt 是第一次到底提示的时间，0 表示未就绪。
    autoNextArmedAt: 0,
    autoNextTouchY: null,
    // Issue #428 跨话连续长条：prev/next 是接在当前话上下的那一话（章节元数据 + 图片列表），
    // nextLoading 是正在预取的章节 id，nextFailed 记下预取失败的章节，免得滚一下就重试一次。
    strip: { prev: null, next: null, nextLoading: '', nextFailed: '', token: 0 },
  };

  function readerChapterLabel(chapter) {
    if (!chapter) return '选择章节开始阅读';
    const title = String(chapter.title || '').trim();
    const order = Number(chapter.index || 0);
    if (order <= 0) return title || '章节';
    // 目录里的标题常常自带「第12话」，再拼一次就成了「第 12 话 · 第12话」。
    if (title && /^第\s*[0-9零一二三四五六七八九十百千]+\s*[话話章節节集回]/.test(title)) return title;
    return title ? `第 ${order} 话 · ${title}` : `第 ${order} 话`;
  }

  function setReaderHint(text) {
    if (!readerDom.hint) return;
    if (!text) {
      readerDom.hint.classList.add('hidden');
      return;
    }
    readerDom.hint.textContent = text;
    readerDom.hint.classList.remove('hidden');
  }

  function updateReaderNav() {
    // 后端给了 prev/next 就直接用；目录读取失败时退回本地章节列表的相邻项。
    const canPrev = Boolean(readerState.prev?.chapter_id) || readerState.index > 0;
    const canNext = Boolean(readerState.next?.chapter_id)
      || (readerState.index >= 0 && readerState.index + 1 < readerState.chapters.length);
    if (readerDom.prevButton) readerDom.prevButton.disabled = !canPrev;
    if (readerDom.nextButton) readerDom.nextButton.disabled = !canNext;
    if (readerDom.mode) {
      readerDom.mode.setAttribute('aria-pressed', readerState.paged ? 'true' : 'false');
      // 底栏按钮循环：连续 → 单页（左→右）→ 单页（右→左）→ 连续。按钮写的是下一步。
      readerDom.mode.textContent = !readerState.paged ? '单页' : (comicRtl() ? '连续' : '右→左');
    }
    readerDom.overlay?.classList.toggle('comic-rtl', readerState.paged && comicRtl());
    const total = readerState.images.length;
    const pageText = total
      ? `${Math.min(readerState.page + 1, total)} / ${total}`
      : '— / —';
    if (readerDom.pageLabel) readerDom.pageLabel.textContent = pageText;
    if (readerDom.immersiveProgress) {
      // 菜单收起时右下角留一个很小的页码，翻到哪一页心里有数。
      readerDom.immersiveProgress.textContent = total ? pageText : '';
      readerDom.immersiveProgress.classList.toggle('hidden', !total);
    }
    const showPageNav = readerState.paged && readerState.images.length > 1;
    readerDom.pagePrev?.classList.toggle('hidden', !showPageNav);
    readerDom.pageNext?.classList.toggle('hidden', !showPageNav);
    const rtl = readerState.paged && comicRtl();
    const atFirst = readerState.page <= 0;
    const atLast = readerState.page >= readerState.images.length - 1;
    if (readerDom.pagePrev) readerDom.pagePrev.disabled = rtl ? atLast : atFirst;
    if (readerDom.pageNext) readerDom.pageNext.disabled = rtl ? atFirst : atLast;
  }

  // 加密页没有可直接给 <img> 的地址，滚动到附近时再向后端要一次明文。
  const encryptedLoader = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const img = entry.target;
        if (img.dataset.encrypted !== '1' || img.dataset.loaded === '1' || img.dataset.loading === '1') return;
        hydrateReaderPage(img, Number(img.dataset.pageIndex));
      });
    }, { root: readerDom.stage || null, rootMargin: '800px 0px' })
    : null;

  async function hydrateReaderPage(img, index) {
    if (!img || Number.isNaN(index) || !readerState.comicId) return;
    // 长条模式下页面可能属于上一话或下一话，以节点上记的章节为准。
    const chapterId = img.dataset.chapterId
      || readerState.chapter?.chapter_id || readerState.chapters[readerState.index]?.id;
    if (!chapterId) return;
    img.dataset.loading = '1';
    const token = readerState.token;
    try {
      const payload = await window.api('comic_page', {
        comic_id: readerState.comicId,
        chapter_id: String(chapterId),
        page: index,
      });
      // 等解密的这段时间里阅读器被关掉或换了话：结果直接丢掉，不再挂到已移出的节点上。
      if (token !== readerState.token || !img.isConnected) return;
      if (payload?.data) {
        img.src = `data:${payload.mime || 'image/jpeg'};base64,${payload.data}`;
        img.dataset.loaded = '1';
        // 解好的页不必再盯着，避免观察表里堆积已完成的节点。
        encryptedLoader?.unobserve(img);
        img.classList.remove('is-broken', 'is-loading', 'has-ratio');
        img.style.removeProperty('--comic-page-ratio');
      } else {
        img.classList.add('is-broken');
        img.alt = '这一页没有取到图片';
      }
    } catch (error) {
      img.classList.add('is-broken');
      img.alt = window.userErrorText(error, '这一页解密失败');
    } finally {
      img.dataset.loading = '0';
    }
  }

  // 换话/退出时旧的 <img> 已脱离文档，但仍在观察表里，连同解出来的
  // base64 大图一起无法回收；每次重绘或关闭前先整体解除观察。
  function releaseEncryptedPages() {
    encryptedLoader?.disconnect();
  }

  // 关掉阅读器时立刻放掉整话的图片：加密页解出来的是几 MB 的 base64 data: 地址，
  // 以前会一直挂在隐藏的页面里，等下次打开才被替换。先把 src 换成空白占位，
  // 即使还有人拿着这个节点，解码后的位图和字符串也能回收。
  const BLANK_PAGE_SRC = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  function blankComicContainer(container) {
    if (!container) return;
    container.querySelectorAll('img').forEach((img) => {
      encryptedLoader?.unobserve(img);
      if (String(img.getAttribute('src') || '').startsWith('data:')) img.setAttribute('src', BLANK_PAGE_SRC);
    });
    container.innerHTML = '';
  }

  function clearReaderPages() {
    releaseEncryptedPages();
    resetComicStrip();
    blankComicContainer(readerDom.pages);
  }

  function renderReaderPages(images, options) {
    if (!readerDom.pages) return;
    releaseEncryptedPages();
    fillComicPages(readerDom.pages, images, options);
  }

  // 把一话的图片画进 container：当前话画进 pages，长条模式预取的下一话画进 nextStrip
  // （options.prefix 是放在最前面的分话标题，options.chapterId 记在每张图上供解密用）。
  function fillComicPages(container, images, options) {
    // 要恢复到的页及其前后几页一开始就立即加载，而不只是开头三页。
    const focus = Math.max(0, Math.floor(Number(options?.focus) || 0));
    const chapterAttr = options?.chapterId ? ` data-chapter-id="${window.escapeHtml(String(options.chapterId))}"` : '';
    const pages = images.map((page, index) => (typeof page === 'string'
      ? { url: page, encrypted: false }
      : { url: page?.url || '', encrypted: Boolean(page?.encrypted), width: page?.width, height: page?.height, index }));
    container.innerHTML = (options?.prefix || '') + pages
      .map((page, index) => {
        // 加密页先挂一张 1x1 占位图并加 is-loading 骨架，取到明文后替换 src。
        const placeholder = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        const src = page.encrypted ? placeholder : window.escapeHtml(page.url);
        // 上游给了原始宽高时，连续模式的骨架按真实比例占位（单页模式不受影响）。
        const width = Math.round(Number(page.width) || 0);
        const height = Math.round(Number(page.height) || 0);
        const ratio = page.encrypted && width > 0 && height > 0;
        const classes = page.encrypted ? (ratio ? 'is-loading has-ratio' : 'is-loading') : '';
        const classAttr = classes ? ` class="${classes}"` : '';
        const styleAttr = ratio ? ` style="--comic-page-ratio: ${width} / ${height}"` : '';
        return `<img src="${src}" alt="第 ${index + 1} 页" data-page-index="${index}" data-encrypted="${page.encrypted ? 1 : 0}"${chapterAttr}${classAttr}${styleAttr} loading="${index < 3 || (index >= focus - 1 && index <= focus + 2) ? 'eager' : 'lazy'}" decoding="async" referrerpolicy="no-referrer">`;
      })
      .join('');
    container.querySelectorAll('img').forEach((img) => {
      if (img.dataset.encrypted === '1') {
        if (encryptedLoader) encryptedLoader.observe(img);
        else hydrateReaderPage(img, Number(img.dataset.pageIndex));
        return;
      }
      img.addEventListener('error', () => {
        const original = img.getAttribute('src') || '';
        // 图链带签名，不能随手加参数重试（会让签名失效），这里只原样重试一次。
        if (img.dataset.retried !== '1') {
          img.dataset.retried = '1';
          window.setTimeout(() => {
            img.src = original;
          }, 700);
          return;
        }
        // 番茄同一张图在 p6/p3-novel.byteimg.com 上互为镜像，单个节点抽风时换域即可。
        const mirror = original.includes('//p6-novel.byteimg.com/')
          ? original.replace('//p6-novel.byteimg.com/', '//p3-novel.byteimg.com/')
          : original.includes('//p3-novel.byteimg.com/')
            ? original.replace('//p3-novel.byteimg.com/', '//p6-novel.byteimg.com/')
            : '';
        if (mirror && img.dataset.mirrored !== '1') {
          img.dataset.mirrored = '1';
          img.src = mirror;
          return;
        }
        // 直链彻底失败时改走后端：后端能解密的页照样能出图；真取不到（如「预告」
        // 页的平台加密块）会拿到一句看得懂的中文原因，而不是一张碎图。
        if (img.dataset.fallback !== '1') {
          img.dataset.fallback = '1';
          hydrateReaderPage(img, Number(img.dataset.pageIndex));
          return;
        }
        img.classList.add('is-broken');
        img.alt = '这一页加载失败：图片地址可能已过期，换一话或稍后重试';
      });
    });
  }

  function showReaderPage(index, options = {}) {
    const total = readerState.images.length;
    if (!total) return;
    const next = Math.min(Math.max(0, index), total - 1);
    readerState.page = next;
    const nodes = readerDom.pages?.querySelectorAll('img') || [];
    nodes.forEach((img, position) => {
      img.classList.toggle('is-current', position === next);
    });
    // 单页模式下非当前页是 display:none，观察器不会触发，这里补一次按需取图。
    const current = nodes[next];
    if (current && current.dataset.encrypted === '1' && current.dataset.loaded !== '1') {
      hydrateReaderPage(current, next);
    }
    if (options.scroll && readerDom.stage) readerDom.stage.scrollTop = 0;
    updateReaderNav();
    if (readerState.paged) {
      preloadComicPages(next);
      scheduleComicPositionSave();
    }
  }

  function observeReaderPages() {
    readerState.observer?.disconnect?.();
    if (!('IntersectionObserver' in window) || !readerDom.stage) return;
    readerState.observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((left, right) => right.intersectionRatio - left.intersectionRatio)[0];
      if (!visible) return;
      const index = Number(visible.target.dataset.pageIndex);
      if (Number.isNaN(index) || index === readerState.page) return;
      readerState.page = index;
      updateReaderNav();
    }, { root: readerDom.stage, threshold: [0.25, 0.55] });
    readerDom.pages?.querySelectorAll('img').forEach((img) => readerState.observer.observe(img));
  }

  function populateReaderChapters() {
    if (!readerDom.select) return;
    readerDom.select.innerHTML = readerState.chapters
      .map((item, index) => `<option value="${window.escapeHtml(item.id)}">${window.escapeHtml(readerChapterLabel(item) || `第 ${index + 1} 话`)}</option>`)
      .join('');
  }

  // 接口返回的一话：新协议给 pages（带 encrypted 标记），旧协议只有 images 直链，两种都认。
  function comicSegmentFromPayload(payload, chapterId) {
    const images = Array.isArray(payload?.pages) && payload.pages.length
      ? payload.pages
      : (Array.isArray(payload?.images) ? payload.images.filter(Boolean) : []);
    const chapter = payload?.chapter || { chapter_id: String(chapterId), title: '', index: 0 };
    return {
      chapter,
      prev: payload?.prev || null,
      next: payload?.next || null,
      images,
      chapterKey: String(chapter.chapter_id || chapterId),
    };
  }

  // 把某一话设为「当前话」：标题、章节下拉、书架进度和上次读到第几话一起更新。
  // 正常换话和长条模式滑进下一话都走这里。
  function applyComicSegment(segment) {
    readerState.chapter = segment.chapter;
    readerState.prev = segment.prev;
    readerState.next = segment.next;
    readerState.images = segment.images;
    const chapterKey = segment.chapterKey;
    const position = readerState.chapters.findIndex((item) => item.id === chapterKey);
    if (position >= 0) readerState.index = position;
    if (readerDom.chapter) readerDom.chapter.textContent = readerChapterLabel(readerState.chapter);
    if (readerDom.select && position >= 0) readerDom.select.value = readerState.chapters[position].id;
    // 书架里记下「看到第几话」，下次从书架点进来直接续上。
    touchShelfProgress('comic', readerState.shelfIds, chapterKey, readerChapterLabel(readerState.chapter));
    recordMediaHistory('comic', readerState.comicId, chapterKey, readerChapterLabel(readerState.chapter), position);
    reportCloudProgress('comic', {
      ids: readerState.shelfIds,
      bookId: readerState.comicId,
      itemId: chapterKey,
      ratio: 0,
    }, true);
    try {
      window.localStorage.setItem(`fanqie.comic.chapter.${readerState.comicId}`, chapterKey);
    } catch (_) {
      /* 忽略 */
    }
  }

  async function loadComicChapter(chapterId) {
    if (!chapterId || !readerState.comicId) return;
    // 换话前先把当前这一话读到的位置落盘。
    if (readerState.images.length) saveComicPosition();
    readerState.restoreAnchor = null;
    readerState.lastTap = null;
    readerState.autoNextArmedAt = 0;
    readerState.autoNextTouchY = null;
    readerState.token += 1;
    const token = readerState.token;
    readerState.page = 0;
    setReaderHint('正在加载章节图片…');
    releaseEncryptedPages();
    resetComicStrip();
    if (readerDom.pages) readerDom.pages.innerHTML = '';
    updateReaderNav();
    try {
      const payload = await window.api('comic_chapter', {
        comic_id: readerState.comicId,
        chapter_id: chapterId,
      });
      if (token !== readerState.token) return;
      // 新协议给 pages（带 encrypted 标记），旧协议只有 images 直链，两种都认。
      const segment = comicSegmentFromPayload(payload, chapterId);
      const pages = segment.images;
      applyComicSegment(segment);
      const chapterKey = segment.chapterKey;
      if (!pages.length) {
        setReaderHint('这一话没有取到图片：该章节是纯文字章（很多「漫画」条目其实是同名小说），或图片接口只返回了残缺占位符。');
        updateReaderNav();
        return;
      }
      setReaderHint('');
      // 重开上次读的那一话时回到上次的位置；别的话从头开始。
      const saved = readSavedComicPosition(chapterKey, pages.length);
      const startPage = saved === null ? 0 : Math.min(pages.length - 1, Math.floor(saved));
      renderReaderPages(pages, { focus: startPage, chapterId: chapterKey });
      readerState.page = startPage;
      if (readerDom.stage) readerDom.stage.scrollTop = 0;
      if (readerState.paged) showReaderPage(startPage, { scroll: true });
      observeReaderPages();
      updateReaderNav();
      if (!readerState.paged) beginComicRestore(saved);
      scheduleComicStripCheck();
    } catch (error) {
      if (token !== readerState.token) return;
      readerState.images = [];
      readerState.chapter = null;
      readerState.prev = null;
      readerState.next = null;
      setReaderHint(window.userErrorText(error, '章节图片加载失败'));
      updateReaderNav();
    }
  }

  function openComicReader(chapterId) {
    const detail = mediaState.comic.detail;
    if (!detail) {
      window.showToast('请先选择一部漫画', 'error');
      return;
    }
    const chapters = (Array.isArray(detail.chapters) ? detail.chapters : [])
      .map((entry, index) => {
        const order = Number(entry.index || 0) || (index + 1);
        return {
          id: String(entry.chapter_id || entry.item_id || entry.id || '').trim(),
          index: order,
          title: String(entry.title || `第 ${order} 话`),
        };
      })
      .filter((item) => item.id);
    if (!chapters.length) {
      window.showToast('该漫画没有可阅读的章节', 'error');
      return;
    }
    readerState.comicId = itemIdOf('comic', detail.comic || {});
    readerState.shelfIds = mediaIdCandidates('comic');
    readerState.title = String(detail.comic?.title || '');
    readerState.chapters = chapters;
    if (readerDom.title) readerDom.title.textContent = readerState.title || '漫画';
    populateReaderChapters();
    openMediaOverlay(readerDom.overlay);
    // 和小说一样：设置里开了「漫画默认使用沉浸模式」就直接进沉浸并收起菜单。
    setComicImmersive(comicImmersiveDefault(), { hideChrome: true });
    // 「漫画默认阅读方式」只决定本次启动后第一次打开的模式；之后沿用用户在底栏切到的模式。
    if (!readerState.modeInitialized) {
      readerState.modeInitialized = true;
      if (mediaExtraPrefs().comic_default_paged && !readerState.paged) {
        readerState.paged = true;
        readerDom.overlay?.classList.add('paged');
        updateReaderNav();
      }
    }
    let target = String(chapterId || '');
    if (!target) {
      try {
        target = resumeItemId('comic');
      } catch (_) {
        target = '';
      }
    }
    const known = chapters.some((item) => item.id === target);
    // 番茄每本漫画的第 0 话多是「预告」，那一话的图是平台加密块，取不到图。
    // 没有阅读记录时直接跳过它，别让用户一进来就看到一张取不到图的页。
    const startChapter = chapters.find((item) => !String(item.title || '').includes('预告')) || chapters[0];
    void loadComicChapter(known ? target : startChapter.id);
  }

  function stepReaderChapter(delta) {
    if (delta > 0) {
      if (readerState.next?.chapter_id) {
        void loadComicChapter(String(readerState.next.chapter_id));
        return;
      }
      const position = readerState.index + 1;
      if (position >= 0 && position < readerState.chapters.length) {
        void loadComicChapter(readerState.chapters[position].id);
      }
      return;
    }
    if (readerState.prev?.chapter_id) {
      void loadComicChapter(String(readerState.prev.chapter_id));
      return;
    }
    const position = readerState.index - 1;
    if (position >= 0 && position < readerState.chapters.length) {
      void loadComicChapter(readerState.chapters[position].id);
    }
  }

  /* ---------- 漫画章节内位置 ---------- */
  // 参考 fqapp：位置记成「页号 + 页内比例」，只有真正显示出来的页才推进记录，
  // 滚动停下后稍等再写；重开同一话时回到那一页（单页）或那个滚动位置（连续）。
  // 代码按我们自己的 DOM 结构写，纯计算放在 view_model.js 里。
  const COMIC_POSITION_SAVE_DELAY_MS = 400;
  const COMIC_RESTORE_TIMEOUT_MS = 8000;
  // 恢复到第 N 页时，它上面最多这么多页直链图改成立即加载，页高尽快定下来。
  const COMIC_RESTORE_EAGER_BEFORE = 30;

  function comicVm() {
    return window.LocalBackendViewModel || {};
  }

  // 设置页里只存本机的偏好（view_model.js 的 EXTRA_PREF_DEFAULTS）。
  function comicDownloadFormat() {
    const format = mediaExtraPrefs().comic_download_format;
    return ['cbz', 'pdf'].includes(format) ? format : 'images';
  }

  function mediaExtraPrefs() {
    const vm = window.LocalBackendViewModel;
    try {
      if (typeof vm?.loadExtraPrefs === 'function') return vm.loadExtraPrefs(window.localStorage);
    } catch (_) {}
    return {
      comic_default_paged: false,
      comic_rtl: false,
      comic_auto_next: false,
      comic_continuous_strip: false,
      comic_preload_ahead: 3,
      player_controls_idle_seconds: 3,
    };
  }

  function comicPositionKey(comicId) {
    return `fanqie.comic.position.${comicId}`;
  }

  function readerPageNodes() {
    return readerDom.pages ? Array.from(readerDom.pages.querySelectorAll('img')) : [];
  }

  function currentComicChapterId() {
    return String(readerState.chapter?.chapter_id || readerState.chapters[readerState.index]?.id || '');
  }

  // 加密页要解密完成，直链页要真的解码出图；转圈、占位和碎图都不算。
  function comicPageReady(img) {
    if (!img || img.classList?.contains('is-broken')) return false;
    if (img.dataset?.encrypted === '1') return img.dataset.loaded === '1';
    return Boolean(img.complete && img.naturalWidth > 0);
  }

  function readerPageBoxes() {
    return readerPageNodes().map((img) => ({ top: img.offsetTop, height: img.offsetHeight }));
  }

  function currentComicPosition() {
    const total = readerState.images.length;
    if (!total) return null;
    if (readerState.paged || !readerDom.stage) return readerState.page;
    const toPosition = comicVm().comicPositionAtOffset;
    if (typeof toPosition !== 'function') return readerState.page;
    const stage = readerDom.stage;
    const nodes = readerPageNodes();
    const maxScroll = stage.scrollHeight - stage.clientHeight;
    // 滚到底而且最后一页已经出图，才算这一话读完了。
    const atEnd = maxScroll > 1 && stage.scrollTop >= maxScroll - 1 && comicPageReady(nodes[nodes.length - 1]);
    return toPosition(readerPageBoxes(), stage.scrollTop, { atEnd });
  }

  function saveComicPosition() {
    window.clearTimeout(readerState.saveTimer);
    readerState.saveTimer = 0;
    // 还在恢复上次位置时不写：那时的滚动是我们自己跳的，不是用户读到的。
    if (readerState.restoreAnchor !== null) return false;
    const chapterId = currentComicChapterId();
    const total = readerState.images.length;
    if (!readerState.comicId || !chapterId || !total) return false;
    const position = currentComicPosition();
    if (position === null || !Number.isFinite(position)) return false;
    const page = Math.min(total - 1, Math.floor(position));
    if (!comicPageReady(readerPageNodes()[page])) return false;
    const record = comicVm().comicPositionRecord?.(chapterId, position, total);
    if (!record) return false;
    reportCloudProgress('comic', {
      ids: readerState.shelfIds,
      bookId: readerState.comicId,
      itemId: chapterId,
      ratio: Math.min(1, Math.max(0, (page + 1) / total)),
    }, false);
    try {
      window.localStorage.setItem(comicPositionKey(readerState.comicId), JSON.stringify(record));
      return true;
    } catch (_) {
      return false;
    }
  }

  function scheduleComicPositionSave() {
    window.clearTimeout(readerState.saveTimer);
    readerState.saveTimer = window.setTimeout(saveComicPosition, COMIC_POSITION_SAVE_DELAY_MS);
  }

  function readSavedComicPosition(chapterId, total) {
    const normalize = comicVm().normalizeComicPosition;
    if (!readerState.comicId || typeof normalize !== 'function') return null;
    try {
      return normalize(window.localStorage.getItem(comicPositionKey(readerState.comicId)), chapterId, total);
    } catch (_) {
      return null;
    }
  }

  function applyComicRestore() {
    const anchor = readerState.restoreAnchor;
    const toOffset = comicVm().comicOffsetForPosition;
    if (anchor === null || readerState.paged || !readerDom.stage || typeof toOffset !== 'function') return;
    readerDom.stage.scrollTop = toOffset(readerPageBoxes(), anchor);
  }

  function finishComicRestore() {
    if (readerState.restoreAnchor === null) return;
    readerState.restoreAnchor = null;
    scheduleComicPositionSave();
    scheduleComicStripCheck();
  }

  // 目标页和它上面的页高度都定下来（出图、按原始比例占位或已经失败），
  // 就不会再被后到的图顶走，恢复结束。超时也结束，免得一直抢用户的滚动。
  function maybeFinishComicRestore() {
    const anchor = readerState.restoreAnchor;
    if (anchor === null) return;
    if (Date.now() > readerState.restoreDeadline) {
      finishComicRestore();
      return;
    }
    const nodes = readerPageNodes();
    if (!nodes.length) {
      finishComicRestore();
      return;
    }
    const target = Math.min(nodes.length - 1, Math.floor(anchor));
    const settled = nodes.slice(0, target + 1).every((img) => comicPageReady(img)
      || img.classList.contains('has-ratio')
      || img.classList.contains('is-broken'));
    if (!settled) return;
    applyComicRestore();
    finishComicRestore();
  }

  function beginComicRestore(position) {
    const value = Number(position);
    if (readerState.paged || !Number.isFinite(value) || value <= 0) {
      readerState.restoreAnchor = null;
      if (!readerState.paged && readerDom.stage) readerDom.stage.scrollTop = 0;
      return;
    }
    readerState.restoreAnchor = value;
    readerState.restoreDeadline = Date.now() + COMIC_RESTORE_TIMEOUT_MS;
    const target = Math.floor(value);
    readerPageNodes().forEach((img, index) => {
      if (img.dataset.encrypted === '1') return;
      if (index >= target - COMIC_RESTORE_EAGER_BEFORE && index <= target + 3) img.setAttribute('loading', 'eager');
    });
    applyComicRestore();
    maybeFinishComicRestore();
  }

  // 用户自己动了（滚轮、触摸、按键）就停止跟随锚点，从这里开始按他读到的位置记。
  function stopComicRestoreByUser() {
    finishComicRestore();
  }

  function handleComicStageScroll() {
    if (!isComicReaderOpen() || readerState.restoreAnchor !== null) return;
    scheduleComicPositionSave();
    checkComicAutoNext(false);
    scheduleComicStripCheck();
  }

  /* ---------- 连续模式滑到底自动进入下一话（Issue #428，默认关闭） ---------- */
  // 第一次到底只提示，再往下滑一次才换话，避免最后一格还没看完就被切走；
  // 触控板/滚轮的惯性事件会连发，所以提示后要隔一小会儿才认“再往下滑”。
  const COMIC_AUTO_NEXT_COOLDOWN_MS = 600;
  const COMIC_AUTO_NEXT_SWIPE_PX = 40;

  function comicHasNextChapter() {
    if (readerState.next?.chapter_id) return true;
    const position = readerState.index + 1;
    return readerState.index >= 0 && position < readerState.chapters.length;
  }

  function comicStageAtBottom() {
    const stage = readerDom.stage;
    if (!stage) return false;
    return stage.scrollHeight - stage.scrollTop - stage.clientHeight <= 4;
  }

  function comicLastPageSettled() {
    const nodes = readerPageNodes();
    const last = nodes[nodes.length - 1];
    if (!last) return false;
    if (last.classList.contains('is-broken')) return true;
    return Boolean(last.complete) && last.naturalHeight > 1 && !last.classList.contains('is-loading');
  }

  function checkComicAutoNext(push) {
    if (mediaExtraPrefs().comic_auto_next !== true || readerState.paged || !isComicReaderOpen()) return;
    // 开了跨话连续长条时下一话已经接在下面，不需要「到底提示、再滑换话」。
    if (comicStripEnabled()) return;
    if (readerState.restoreAnchor !== null || !readerState.images.length) return;
    if (!comicHasNextChapter() || !comicStageAtBottom() || !comicLastPageSettled()) {
      readerState.autoNextArmedAt = 0;
      return;
    }
    if (!readerState.autoNextArmedAt) {
      readerState.autoNextArmedAt = Date.now();
      window.showToast?.('已到本话末尾，继续下滑进入下一话', 'info');
      return;
    }
    if (!push || Date.now() - readerState.autoNextArmedAt < COMIC_AUTO_NEXT_COOLDOWN_MS) return;
    readerState.autoNextArmedAt = 0;
    stepReaderChapter(1);
  }

  function handleComicAutoNextWheel(event) {
    if (event.ctrlKey || !(event.deltaY > 0)) return;
    checkComicAutoNext(true);
  }

  function handleComicAutoNextTouchStart(event) {
    readerState.autoNextTouchY = event.touches?.length === 1 ? event.touches[0].clientY : null;
  }

  function handleComicAutoNextTouchEnd(event) {
    const startY = readerState.autoNextTouchY;
    readerState.autoNextTouchY = null;
    const endY = event.changedTouches?.[0]?.clientY;
    if (startY === null || !Number.isFinite(endY)) return;
    if (startY - endY >= COMIC_AUTO_NEXT_SWIPE_PX) checkComicAutoNext(true);
  }

  /* ---------- 跨话连续长条（Issue #428，默认关闭） ---------- */
  // 参考腾讯漫画、哔哩哔哩漫画：读到本话末尾前就把下一话接在下面，两话图片连成一条，
  // 一直往下滑就进入下一话，不弹提示、不跳回顶部。当前话仍然只在 pages 里，
  // 所以页码、章内位置、放大、单页模式都和以前一样按「当前话」算；
  // prevStrip 留着刚读完那一话（往回滑能看到它的结尾，滑回去就退回那一话），
  // nextStrip 是预先接上的下一话。上下各最多留一话，图片不会越攒越多。
  const COMIC_STRIP_PREFETCH_SCREENS = 2;
  // 下一话的分话标题越过屏幕中线就算进入下一话；往回滑到本话标题落到屏幕 3/4 以下才退回，
  // 中间留出余量，停在两话交界处时不会来回切换。
  const COMIC_STRIP_ENTER_RATIO = 0.5;
  const COMIC_STRIP_LEAVE_RATIO = 0.75;

  function comicStripEnabled() {
    return mediaExtraPrefs().comic_continuous_strip === true && !readerState.paged;
  }

  function comicStripDividerHtml(chapter) {
    return `<div class="comic-strip-divider" role="separator">${window.escapeHtml(readerChapterLabel(chapter))}</div>`;
  }

  function comicStripNoticeHtml(text, retry) {
    const button = retry ? '<button class="player-icon-button comic-strip-retry" type="button">重试</button>' : '';
    return `<div class="comic-strip-notice">${window.escapeHtml(text)}${button}</div>`;
  }

  function comicStripHasContent() {
    const strip = readerState.strip;
    return Boolean(strip.prev || strip.next || strip.nextLoading || strip.nextFailed
      || readerDom.prevStrip?.childElementCount || readerDom.nextStrip?.childElementCount
      || readerDom.pages?.querySelector?.(':scope > .comic-strip-divider'));
  }

  function resetComicStrip() {
    const strip = readerState.strip;
    strip.token += 1;
    strip.prev = null;
    strip.next = null;
    strip.nextLoading = '';
    strip.nextFailed = '';
    blankComicContainer(readerDom.prevStrip);
    blankComicContainer(readerDom.nextStrip);
    // 从下一话挪上来的分话标题留在 pages 顶部，单页模式和普通换话时不要它。
    readerDom.pages?.querySelectorAll?.(':scope > .comic-strip-divider').forEach((node) => node.remove());
  }

  function comicNextChapterId() {
    if (readerState.next?.chapter_id) return String(readerState.next.chapter_id);
    const position = readerState.index + 1;
    return readerState.index >= 0 && position < readerState.chapters.length ? readerState.chapters[position].id : '';
  }

  // 节点顶部离阅读区可视顶部有多远（像素，往上滑出去是负数）。
  function comicStripOffset(node) {
    return node.getBoundingClientRect().top - readerDom.stage.getBoundingClientRect().top;
  }

  function moveComicChildren(from, to) {
    if (!from || !to) return;
    while (from.firstChild) to.appendChild(from.firstChild);
  }

  function currentComicSegment() {
    return {
      chapter: readerState.chapter,
      prev: readerState.prev,
      next: readerState.next,
      images: readerState.images,
      chapterKey: currentComicChapterId(),
    };
  }

  async function prefetchComicStripNext() {
    const strip = readerState.strip;
    if (!readerDom.nextStrip || strip.next || strip.nextLoading || strip.nextFailed) return;
    const chapterId = comicNextChapterId();
    if (!chapterId) {
      if (!readerDom.nextStrip.childElementCount) readerDom.nextStrip.innerHTML = comicStripNoticeHtml('已经是最后一话了');
      return;
    }
    strip.nextLoading = chapterId;
    const token = strip.token;
    readerDom.nextStrip.innerHTML = comicStripNoticeHtml('正在接上下一话…');
    try {
      const payload = await window.api('comic_chapter', { comic_id: readerState.comicId, chapter_id: chapterId });
      if (token !== strip.token) return;
      strip.nextLoading = '';
      const segment = comicSegmentFromPayload(payload, chapterId);
      if (!segment.images.length) {
        // 纯文字章或取不到图的话不接进长条，也不自动切过去；点底栏「下一话」能看到原因。
        strip.nextFailed = chapterId;
        readerDom.nextStrip.innerHTML = comicStripDividerHtml(segment.chapter)
          + comicStripNoticeHtml('这一话没有取到图片，点底栏“下一话”查看原因。');
        return;
      }
      strip.next = segment;
      fillComicPages(readerDom.nextStrip, segment.images, {
        focus: 0,
        chapterId: segment.chapterKey,
        prefix: comicStripDividerHtml(segment.chapter),
      });
    } catch (error) {
      if (token !== strip.token) return;
      strip.nextLoading = '';
      strip.nextFailed = chapterId;
      readerDom.nextStrip.innerHTML = comicStripNoticeHtml(window.userErrorText(error, '下一话加载失败'), true);
    }
  }

  function retryComicStripNext(event) {
    if (!event.target?.closest?.('.comic-strip-retry')) return;
    readerState.strip.nextFailed = '';
    blankComicContainer(readerDom.nextStrip);
    void prefetchComicStripNext();
  }

  // 两话交界越过中线：下一话变成当前话，刚读完的那一话挪进 prevStrip。
  // 节点只是搬家（已经出图的页不会重新加载），搬完按分话标题的位置把滚动量补回来，画面不动。
  function enterComicStripNext() {
    const strip = readerState.strip;
    const segment = strip.next;
    const anchor = readerDom.nextStrip?.firstElementChild;
    if (!segment || !anchor) return;
    const before = comicStripOffset(anchor);
    const finished = currentComicSegment();
    strip.token += 1;
    strip.nextLoading = '';
    strip.nextFailed = '';
    blankComicContainer(readerDom.prevStrip);
    moveComicChildren(readerDom.pages, readerDom.prevStrip);
    moveComicChildren(readerDom.nextStrip, readerDom.pages);
    strip.prev = finished;
    strip.next = null;
    readerDom.stage.scrollTop += comicStripOffset(anchor) - before;
    applyComicSegment(segment);
    afterComicStripSwitch(0);
  }

  // 往回滑过交界：退回上一话，本话挪回 nextStrip（再往下滑又能直接接上）。
  function leaveComicStripToPrev() {
    const strip = readerState.strip;
    const segment = strip.prev;
    const anchor = readerDom.pages?.firstElementChild;
    if (!segment || !anchor) return;
    const before = comicStripOffset(anchor);
    const current = currentComicSegment();
    strip.token += 1;
    strip.nextLoading = '';
    strip.nextFailed = '';
    blankComicContainer(readerDom.nextStrip);
    moveComicChildren(readerDom.pages, readerDom.nextStrip);
    moveComicChildren(readerDom.prevStrip, readerDom.pages);
    strip.next = current;
    strip.prev = null;
    readerDom.stage.scrollTop += comicStripOffset(anchor) - before;
    applyComicSegment(segment);
    afterComicStripSwitch(Math.max(0, segment.images.length - 1));
  }

  function afterComicStripSwitch(page) {
    readerState.page = page;
    readerState.lastTap = null;
    readerState.autoNextArmedAt = 0;
    observeReaderPages();
    updateReaderNav();
    scheduleComicPositionSave();
    // 新的当前话很短时不等下一次滚动，马上看要不要接下一话。
    scheduleComicStripCheck();
  }

  function updateComicStrip() {
    if (!isComicReaderOpen() || !readerDom.stage || !readerDom.pages) return;
    if (!comicStripEnabled()) {
      if (comicStripHasContent()) resetComicStrip();
      return;
    }
    if (readerState.restoreAnchor !== null || !readerState.images.length) return;
    const strip = readerState.strip;
    const height = readerDom.stage.clientHeight || 1;
    const nextHead = strip.next ? readerDom.nextStrip?.firstElementChild : null;
    if (nextHead && comicStripOffset(nextHead) <= height * COMIC_STRIP_ENTER_RATIO) {
      enterComicStripNext();
      return;
    }
    const pagesHead = strip.prev ? readerDom.pages.firstElementChild : null;
    if (pagesHead && comicStripOffset(pagesHead) > height * COMIC_STRIP_LEAVE_RATIO) {
      leaveComicStripToPrev();
      return;
    }
    const pagesBottom = readerDom.pages.getBoundingClientRect().bottom - readerDom.stage.getBoundingClientRect().top;
    if (pagesBottom - height <= height * COMIC_STRIP_PREFETCH_SCREENS) void prefetchComicStripNext();
  }

  let comicStripFrame = 0;
  function scheduleComicStripCheck() {
    if (comicStripFrame) return;
    const run = () => {
      comicStripFrame = 0;
      updateComicStrip();
    };
    comicStripFrame = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(run)
      : window.setTimeout(run, 16);
  }

  function handleComicPageLoad() {
    if (!isComicReaderOpen()) return;
    if (readerState.restoreAnchor !== null) {
      applyComicRestore();
      maybeFinishComicRestore();
      return;
    }
    // 第一次出图也记一笔：刚打开没滚动就退出，下次也知道读到这一话开头。
    scheduleComicPositionSave();
    // 一话很短、不用滚动就看完时，靠出图这一下去接下一话。
    scheduleComicStripCheck();
  }

  /* ---------- 漫画翻页预加载 ---------- */
  // 单页模式里非当前页是 display:none，浏览器的懒加载和我们的观察器都不会碰它们，
  // 翻到下一页才开始取图就会白一下。这里提前取后面几页：直链图改成立即加载；
  // 加密页要后端解密、结果是几 MB 的 base64，只提前解更近的两页。
  function preloadComicPages(current) {
    const vm = comicVm();
    if (typeof vm.comicPreloadIndices !== 'function') return [];
    const nodes = readerPageNodes();
    // 提前几页按设置（默认 3 页）；加密页最多提前解密 COMIC_PRELOAD_ENCRYPTED_AHEAD 页。
    const ahead = Number(mediaExtraPrefs().comic_preload_ahead) || Number(vm.COMIC_PRELOAD_AHEAD) || 3;
    const encryptedAhead = Math.min(ahead, Number(vm.COMIC_PRELOAD_ENCRYPTED_AHEAD) || 2);
    const touched = [];
    vm.comicPreloadIndices(current, nodes.length, ahead).forEach((index) => {
      const img = nodes[index];
      if (!img || img.dataset.loaded === '1') return;
      if (img.dataset.encrypted === '1') {
        if (index > current + encryptedAhead || img.dataset.loading === '1') return;
        touched.push(index);
        hydrateReaderPage(img, index);
        return;
      }
      if (img.getAttribute('loading') !== 'eager') {
        img.setAttribute('loading', 'eager');
        touched.push(index);
      }
    });
    return touched;
  }

  /* ---------- 漫画点图放大 ---------- */
  // fqapp 单击就打开大图；我们的单击要用来翻页和收放菜单，所以放大放在双击、
  // 双指张开、触控板捏合（Ctrl+滚轮）、Z 键和底栏的「放大」按钮上。大图复用小说
  // 阅读器的 openReaderImagePreview（滚轮、双击、双指缩放、拖动，Esc 关闭）。
  const COMIC_PINCH_OPEN_RATIO = 1.2;

  function comicImagePreviewOpen() {
    const preview = document.getElementById('readerImagePreview');
    return Boolean(preview && !preview.classList.contains('hidden'));
  }

  function comicPageIndexAt(x, y) {
    const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
    const img = hit?.closest?.('img[data-page-index]');
    const index = Number(img?.dataset?.pageIndex);
    if (img && readerDom.pages?.contains?.(img) && Number.isInteger(index)) return index;
    // 长条模式里上一话结尾、下一话开头的图不在 pages 里，直接把这张图交给 zoomComicPage。
    if (img && (readerDom.prevStrip?.contains?.(img) || readerDom.nextStrip?.contains?.(img))) return img;
    return readerState.page;
  }

  function zoomComicPage(index, returnFocus) {
    if (!isComicReaderOpen() || typeof window.openReaderImagePreview !== 'function') return false;
    const nodes = readerPageNodes();
    const page = Number.isInteger(index) ? index : readerState.page;
    const img = index && typeof index === 'object' && index.tagName === 'IMG' ? index : nodes[page];
    const src = img ? (img.currentSrc || img.src || '') : '';
    if (!img || !comicPageReady(img) || !src || src === BLANK_PAGE_SRC) {
      window.showToast?.('这一页还没加载好，稍后再放大');
      return false;
    }
    readerState.gesture = null;
    readerState.lastTap = null;
    readerState.pinch = null;
    window.openReaderImagePreview(src, returnFocus || readerDom.zoomButton || readerDom.stage);
    return true;
  }

  function comicPointerDistance(points) {
    return Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
  }

  function trackComicPointerDown(event) {
    if (!isComicReaderOpen() || event.pointerType !== 'touch') return;
    readerState.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (readerState.pointers.size !== 2) return;
    const points = Array.from(readerState.pointers.values());
    // 两根手指都落下就不再是单击或滑动翻页。
    readerState.gesture = null;
    readerState.lastTap = null;
    readerState.pinch = { distance: Math.max(1, comicPointerDistance(points)) };
  }

  function trackComicPointerMove(event) {
    if (!readerState.pointers.has(event.pointerId)) return;
    readerState.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!readerState.pinch || readerState.pointers.size < 2) return;
    const points = Array.from(readerState.pointers.values()).slice(0, 2);
    if (comicPointerDistance(points) / readerState.pinch.distance < COMIC_PINCH_OPEN_RATIO) return;
    const centerX = (points[0].x + points[1].x) / 2;
    const centerY = (points[0].y + points[1].y) / 2;
    readerState.pinch = null;
    readerState.pointers.clear();
    zoomComicPage(comicPageIndexAt(centerX, centerY));
  }

  function trackComicPointerEnd(event) {
    readerState.pointers.delete(event.pointerId);
    if (readerState.pointers.size < 2) readerState.pinch = null;
  }

  // 触控板捏合在桌面端是带 ctrlKey 的滚轮事件：张开就打开大图，不让整个页面跟着缩放。
  function handleComicZoomWheel(event) {
    if (!isComicReaderOpen() || !event.ctrlKey || !(event.deltaY < 0)) return;
    event.preventDefault();
    zoomComicPage(comicPageIndexAt(event.clientX, event.clientY));
  }

  /* ---------- 漫画沉浸模式 ---------- */

  function isComicReaderOpen() {
    return Boolean(readerDom.overlay && !readerDom.overlay.classList.contains('hidden'));
  }

  function comicImmersiveDefault() {
    try {
      return Boolean(window.mediaBridge?.comicImmersiveDefault?.());
    } catch (_) {
      return false;
    }
  }

  // 手机上进入沉浸时用原生接口收起状态栏和导航栏（Android：WindowInsetsController；
  // iOS：prefersStatusBarHidden + 主屏指示条自动隐藏），退出沉浸或关闭阅读器时
  // 交还给全局系统栏设置。桌面端后端原样回显，效果和小说一样只隐藏工具栏。
  function syncComicSystemBars(enabled) {
    const fullscreen = Boolean(enabled);
    // Android 页面里自己画的那条状态栏也要一起让开，否则沉浸时顶上还留一条。
    document.body.classList.toggle('comic-reader-fullscreen', fullscreen);
    if (readerState.fullscreenApplied === fullscreen) return;
    readerState.fullscreenApplied = fullscreen;
    if (typeof window.api !== 'function') return;
    Promise.resolve()
      .then(() => window.api('set_reader_fullscreen', { enabled: fullscreen }))
      .catch(() => {
        // 原生层失败时下次再试；页面内的工具栏隐藏不受影响。
        if (readerState.fullscreenApplied === fullscreen) readerState.fullscreenApplied = null;
      });
  }

  function syncComicChrome() {
    const immersive = isComicReaderOpen() && readerState.immersive;
    const chromeHidden = immersive && !readerState.controlsVisible;
    readerDom.overlay?.classList.toggle('immersive-mode', immersive);
    readerDom.overlay?.classList.toggle('reader-chrome-hidden', chromeHidden);
    const focusInChrome = [readerDom.header, readerDom.footer]
      .some((element) => element && element.contains(document.activeElement));
    for (const element of [readerDom.header, readerDom.footer]) {
      if (!element) continue;
      element.setAttribute('aria-hidden', chromeHidden ? 'true' : 'false');
      element.inert = chromeHidden;
    }
    // 隐藏工具栏时焦点不能留在被 inert 的按钮上，交给画面，方向键翻页照常可用。
    if (chromeHidden && focusInChrome) {
      try { readerDom.stage?.focus({ preventScroll: true }); } catch (_) {}
    }
    syncComicSystemBars(immersive);
  }

  // 与小说的 setReaderImmersive 一致：进入沉浸默认收起菜单，退出时菜单常驻。
  function setComicImmersive(enabled, options = {}) {
    readerState.immersive = Boolean(enabled);
    readerState.controlsVisible = readerState.immersive ? options.hideChrome === false : true;
    syncComicChrome();
  }

  function toggleComicImmersive() {
    if (!isComicReaderOpen()) return;
    setComicImmersive(!readerState.immersive, { hideChrome: true });
  }

  // 从右往左翻（日漫）：只在单页模式生效。
  function comicRtl() {
    return mediaExtraPrefs().comic_rtl === true;
  }

  // 手势、按键给的是屏幕方向（右 / 左）；从右往左翻时把方向反过来。
  function turnComicPageByDirection(screenStep) {
    turnComicPage(readerState.paged && comicRtl() ? -screenStep : screenStep);
  }

  function turnComicPage(step) {
    if (!readerState.paged) return;
    if (step > 0) {
      if (readerState.page >= readerState.images.length - 1) stepReaderChapter(1);
      else showReaderPage(readerState.page + 1);
    } else if (readerState.page <= 0) {
      stepReaderChapter(-1);
    } else {
      showReaderPage(readerState.page - 1);
    }
  }

  // 手势沿用小说阅读器：单击中间三分之二切换沉浸/常规阅读；
  // 单页模式下点左右两侧或横向滑动翻页。连续模式的上下滚动交给浏览器原生处理，
  // 这里不拦截也不调用 preventDefault，所以滚动和惯性都不受影响。
  function beginComicGesture(event) {
    if (!isComicReaderOpen()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target?.closest?.('button, a, select, input, textarea')) {
      readerState.gesture = null;
      return;
    }
    readerState.gesture = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || 'mouse',
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
    };
  }

  function cancelComicGesture(event) {
    const start = readerState.gesture;
    if (start && event?.pointerId != null && start.pointerId !== event.pointerId) return;
    readerState.gesture = null;
  }

  function endComicGesture(event) {
    const start = readerState.gesture;
    if (!start || start.pointerId !== event.pointerId) return;
    readerState.gesture = null;
    const classify = window.LocalBackendViewModel?.classifyReaderGesture;
    if (typeof classify !== 'function' || !readerDom.stage) return;
    const rect = readerDom.stage.getBoundingClientRect();
    const pageMode = readerState.paged ? 'paged' : 'scroll';
    const gesture = classify(
      { ...start, pageMode },
      { x: event.clientX, y: event.clientY, time: event.timeStamp },
      { left: rect.left, width: rect.width },
    );
    // 双击放大：只认不翻页的单击（中间区域，或连续模式任意位置）。单击照旧立刻生效，
    // 不为等双击而延迟；第二下落在双击窗口里时，先还原第一下切换的阅读模式再打开大图。
    const isDoubleTap = window.LocalBackendViewModel?.isComicDoubleTap;
    const tapLike = Math.abs(event.clientX - start.x) <= 12
      && Math.abs(event.clientY - start.y) <= 12
      && event.timeStamp - start.time <= 600;
    if (tapLike && (gesture === 'toggle' || gesture === 'none') && typeof isDoubleTap === 'function') {
      const tap = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      const previous = readerState.lastTap;
      if (isDoubleTap(previous, tap)) {
        readerState.lastTap = null;
        if (previous.toggled) toggleComicImmersive();
        zoomComicPage(comicPageIndexAt(tap.x, tap.y));
        return;
      }
      readerState.lastTap = { ...tap, toggled: gesture === 'toggle' };
    } else {
      readerState.lastTap = null;
    }
    if (gesture === 'toggle') {
      toggleComicImmersive();
      return;
    }
    if (gesture === 'page-next') turnComicPageByDirection(1);
    else if (gesture === 'page-previous') turnComicPageByDirection(-1);
  }

  function writeComicRtl(value) {
    const vm = window.LocalBackendViewModel;
    try {
      if (typeof vm?.loadExtraPrefs === 'function' && typeof vm?.saveExtraPrefs === 'function') {
        vm.saveExtraPrefs(window.localStorage, { comic_rtl: value });
      }
    } catch (_) {}
  }

  function toggleReaderMode() {
    // 连续 → 单页 → 单页从右往左 → 连续。
    if (readerState.paged && !comicRtl()) {
      writeComicRtl(true);
      updateReaderNav();
      window.showToast('单页：从右往左翻（点左边或向右滑是下一页）');
      return;
    }
    if (readerState.paged && comicRtl()) writeComicRtl(false);
    readerState.paged = !readerState.paged;
    readerDom.overlay?.classList.toggle('paged', readerState.paged);
    readerState.lastTap = null;
    if (readerState.paged) {
      readerState.restoreAnchor = null;
      // 单页模式只看当前话：长条接上的上一话、下一话先放掉。
      const page = readerState.page;
      resetComicStrip();
      readerState.page = page;
      showReaderPage(readerState.page, { scroll: true });
    } else {
      readerDom.pages?.querySelectorAll('img').forEach((img) => img.classList.remove('is-current'));
      observeReaderPages();
      // 从单页切回连续时停在刚才那一页，而不是回到本话开头。
      beginComicRestore(readerState.page);
    }
    updateReaderNav();
  }

  function closeComicReader() {
    // 先记下读到哪里，再释放整话的图片。
    if (readerState.images?.length && typeof saveComicPosition === 'function') saveComicPosition();
    readerState.restoreAnchor = null;
    readerState.lastTap = null;
    readerState.pinch = null;
    readerState.pointers?.clear?.();
    readerState.token += 1;
    readerState.observer?.disconnect?.();
    clearReaderPages();
    readerState.gesture = null;
    closeMediaOverlay(readerDom.overlay);
    // 退出阅读器一定要把系统栏还回去，下次打开再按设置决定是否沉浸。
    readerState.immersive = false;
    readerState.controlsVisible = true;
    syncComicChrome();
  }

  function bindReader() {
    if (!readerDom.overlay) return;
    readerDom.close?.addEventListener('click', closeComicReader);
    readerDom.prevButton?.addEventListener('click', () => stepReaderChapter(-1));
    readerDom.nextButton?.addEventListener('click', () => stepReaderChapter(1));
    readerDom.mode?.addEventListener('click', toggleReaderMode);
    readerDom.stage?.addEventListener('pointerdown', beginComicGesture);
    readerDom.stage?.addEventListener('pointerup', endComicGesture);
    readerDom.stage?.addEventListener('pointercancel', cancelComicGesture);
    readerDom.select?.addEventListener('change', () => {
      void loadComicChapter(String(readerDom.select.value || ''));
    });
    // 两侧的翻页按钮按屏幕位置算：从右往左翻时左边那个是下一页。
    readerDom.pagePrev?.addEventListener('click', () => turnComicPageByDirection(-1));
    readerDom.pageNext?.addEventListener('click', () => turnComicPageByDirection(1));
    // 点图放大：底栏按钮放大当前页；双指张开和触控板捏合放大手指/光标下的那一页。
    readerDom.zoomButton?.addEventListener('click', () => zoomComicPage(readerState.page, readerDom.zoomButton));
    readerDom.stage?.addEventListener('pointerdown', trackComicPointerDown);
    readerDom.stage?.addEventListener('pointermove', trackComicPointerMove);
    readerDom.stage?.addEventListener('pointerup', trackComicPointerEnd);
    readerDom.stage?.addEventListener('pointercancel', trackComicPointerEnd);
    readerDom.stage?.addEventListener('wheel', handleComicZoomWheel, { passive: false });
    // 章节内位置：滚动停下后记录；图片出图时恢复中的锚点跟着重新对齐。
    readerDom.stage?.addEventListener('scroll', handleComicStageScroll, { passive: true });
    readerDom.stage?.addEventListener('wheel', handleComicAutoNextWheel, { passive: true });
    readerDom.stage?.addEventListener('touchstart', handleComicAutoNextTouchStart, { passive: true });
    readerDom.stage?.addEventListener('touchend', handleComicAutoNextTouchEnd, { passive: true });
    readerDom.pages?.addEventListener('load', handleComicPageLoad, true);
    readerDom.nextStrip?.addEventListener('click', retryComicStripNext);
    ['wheel', 'touchstart', 'pointerdown'].forEach((type) => {
      readerDom.stage?.addEventListener(type, stopComicRestoreByUser, { passive: true });
    });
    // 切到后台或页面要卸载时（手机上可能直接被杀掉）立刻落盘，不等防抖。
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && isComicReaderOpen()) saveComicPosition();
    });
    window.addEventListener('pagehide', () => {
      if (isComicReaderOpen()) saveComicPosition();
    });
    // Android 返回键：阅读器开着时先关阅读器（和小说一致），系统栏随之恢复。
    // 用捕获阶段抢在 app.js 的返回处理之前，免得它把阅读器下面的页面也退掉。
    window.addEventListener('fanqie:back-request', (event) => {
      // 大图开着时返回键只关大图（app.js 处理），漫画阅读器保持不动。
      if (event.defaultPrevented || !isComicReaderOpen() || comicImagePreviewOpen()) return;
      closeComicReader();
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
    // 页面重新加载时原生层可能还停在沉浸状态，开机先对齐一次（只在手机壳里）。
    window.addEventListener('load', () => {
      if (isComicReaderOpen() || readerState.fullscreenApplied !== null) return;
      if (document.body.classList.contains('mobile-shell')) syncComicSystemBars(false);
    }, { once: true });
  }

  /* ---------- 播放器 / 阅读器键盘快捷键 ---------- */

  function overlayKeyguard(event) {
    const tag = String(document.activeElement?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    return true;
  }

  document.addEventListener('keydown', (event) => {
    const playerOpen = playerDom.overlay && !playerDom.overlay.classList.contains('hidden');
    const readerOpen = readerDom.overlay && !readerDom.overlay.classList.contains('hidden');
    if (!playerOpen && !readerOpen) return;
    // 大图盖在上面时，Esc、方向键和缩放键都归大图；不然一下 Esc 会把大图和阅读器一起关掉。
    if (event.defaultPrevented || comicImagePreviewOpen()) return;
    if (event.key === 'Escape') {
      if (playerOpen) handlePlayerBack();
      else closeComicReader();
      event.preventDefault();
      return;
    }
    if (!overlayKeyguard(event)) return;
    if (playerOpen) {
      if (event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        if (playerDom.video?.classList.contains('hidden')) return;
        if (playerDom.video.paused) void playerDom.video.play().catch(() => {});
        else playerDom.video.pause();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (playerDom.video && !playerDom.video.classList.contains('hidden')) {
          playerDom.video.currentTime = Math.max(0, playerDom.video.currentTime - 5);
        } else {
          stepEpisode(-1);
        }
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (playerDom.video && !playerDom.video.classList.contains('hidden')) {
          playerDom.video.currentTime = Math.min(playerDom.video.duration || 0, playerDom.video.currentTime + 5);
        } else {
          stepEpisode(1);
        }
      }
      return;
    }
    if (readerOpen) {
      // 按键翻页/滚动也算用户自己动了，不再把他拉回上次的位置。
      finishComicRestore();
      const editable = event.target?.closest?.('input, select, textarea, [contenteditable="true"]');
      if (!editable && !event.ctrlKey && !event.metaKey && !event.altKey
        && (event.key === 'z' || event.key === 'Z' || event.key === '+' || event.key === '=')) {
        event.preventDefault();
        zoomComicPage(readerState.page);
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        // ← 是屏幕方向；PageUp 永远是上一页。
        if (event.key === 'ArrowLeft') turnComicPageByDirection(-1);
        else turnComicPage(-1);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        if (event.key === 'ArrowRight') turnComicPageByDirection(1);
        else turnComicPage(1);
      }
    }
  });

  // official.js（每话评论）用：当前打开的漫画和这一话。
  window.fanqieComicReaderBridge = {
    current: () => {
      if (!isComicReaderOpen() || !readerState.comicId) return null;
      const chapter = readerState.chapter || readerState.chapters[readerState.index] || {};
      return {
        comicId: String(readerState.comicId),
        title: String(readerState.title || ''),
        chapterId: String(chapter.chapter_id || chapter.item_id || ''),
        chapterTitle: String(chapter.title || ''),
        // 官方话尾推荐按阅读方式区分：单页模式给 page（official_tail.js 换成 read_mode 2），滚动给 scroll。
        mode: readerState.paged ? 'page' : 'scroll',
      };
    },
  };

  /* ============ 书架（短剧 / 漫画） ============ */

  // 记住哪些剧/漫画已经在书架里，详情页据此显示「已在书架」。
  async function refreshShelfIds() {
    try {
      const payload = await window.api('bookshelf_list');
      const items = Array.isArray(payload?.items) ? payload.items : [];
      mediaState.shelfIds = new Set(items.map((item) => String(item.book_id || '')).filter(Boolean));
    } catch (_) {
      if (!(mediaState.shelfIds instanceof Set)) mediaState.shelfIds = new Set();
    }
  }

  function shelfItemId(kind) {
    const st = mediaState[kind];
    const detail = st.detail || {};
    const info = kind === 'drama' ? (detail.drama || {}) : (detail.comic || {});
    return String(st.openId || itemIdOf(kind, info) || '').trim();
  }

  function currentMediaMeta(kind) {
    const st = mediaState[kind];
    const detail = st.detail || {};
    const info = kind === 'drama' ? (detail.drama || {}) : (detail.comic || {});
    const searchItem = (st.items || []).find((item) => itemIdOf(kind, item) === itemIdOf(kind, info)) || {};
    return {
      id: shelfItemId(kind),
      title: String(info.title || info.name || searchItem.title || '').trim(),
      author: String(info.author || searchItem.author || ''),
      coverUrl: String(info.cover_url || searchItem.cover_url || ''),
      category: String(info.category || ''),
      description: String(info.description || info.desc || ''),
      status: String(info.status || ''),
    };
  }

  async function addCurrentToShelf(kind) {
    const meta = currentMediaMeta(kind);
    if (!meta.id) {
      window.showToast(`还没有选中${KIND_LABEL[kind]}`, 'error');
      return;
    }
    try {
      await window.api('bookshelf_add', {
        book_id: meta.id,
        kind,
        book_name: meta.title,
        author: meta.author,
        cover_url: meta.coverUrl,
        category: meta.category,
        description: meta.description,
        status: meta.status,
      });
      if (!(mediaState.shelfIds instanceof Set)) mediaState.shelfIds = new Set();
      mediaState.shelfIds.add(meta.id);
      window.mediaBridge?.registerKind?.(meta.id, kind);
      void window.mediaBridge?.refreshLocalShelf?.();
      renderDetail(kind);
      window.showToast(`已加入书架：${meta.title || meta.id}`);
    } catch (error) {
      window.showErrorToast(error, '加入书架失败');
    }
  }

  // 移出前拍下书架条目，撤销时用它原样放回（分组、看到第几集/话都在里面）。
  // app.js 的 state.bookshelf 可能还没拉过，那就问一次后端；都取不到时退回详情页的元信息。
  async function shelfSnapshot(kind, meta) {
    const cached = window.mediaBridge?.localShelfItem?.(meta.id);
    if (cached) return { ...cached, kind: cached.kind || kind };
    try {
      const payload = await window.api('bookshelf_list');
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const found = items.find((item) => String(item.book_id || '') === meta.id);
      if (found) return { ...found, kind: found.kind || kind };
    } catch (_) {
      /* 取不到就用下面的元信息 */
    }
    return {
      book_id: meta.id,
      kind,
      book_name: meta.title,
      author: meta.author,
      cover_url: meta.coverUrl,
      category: meta.category,
      description: meta.description,
      status: meta.status,
    };
  }

  // 详情页那颗按钮是开关：在书架里就变成「移出书架」。和小说书架一样不弹确认，
  // 先移出，再给 5 秒“撤销”。
  async function toggleCurrentShelf(kind) {
    const meta = currentMediaMeta(kind);
    if (!meta.id) {
      window.showToast(`还没有选中${KIND_LABEL[kind]}`, 'error');
      return;
    }
    const inShelf = mediaState.shelfIds instanceof Set && mediaState.shelfIds.has(meta.id);
    if (!inShelf) {
      await addCurrentToShelf(kind);
      return;
    }
    const snapshot = await shelfSnapshot(kind, meta);
    try {
      await window.api('bookshelf_remove', { book_id: meta.id });
      if (mediaState.shelfIds instanceof Set) mediaState.shelfIds.delete(meta.id);
      // 详情页是书架上的「入口」：这里删完要让书架重新拉一次，
      // 否则退回书架还能看到那张已被删掉的卡片。
      void window.mediaBridge?.refreshLocalShelf?.();
      renderDetail(kind);
      const restore = window.mediaBridge?.restoreLocal;
      const undo = typeof restore === 'function'
        ? {
          actionLabel: '撤销',
          onAction: async () => {
            const restored = await restore([snapshot]);
            if (!Array.isArray(restored) || !restored.length) return;
            if (!(mediaState.shelfIds instanceof Set)) mediaState.shelfIds = new Set();
            mediaState.shelfIds.add(meta.id);
            // 用户可能已经翻到别的剧/漫画，只在还停在这一部时重绘按钮。
            if (shelfItemId(kind) === meta.id) renderDetail(kind);
          },
        }
        : {};
      window.showToast('已从书架移出', 'success', undo);
    } catch (error) {
      window.showErrorToast(error, '移出失败');
    }
  }

  // 官方收藏：和 App 里「加入收藏」是同一份账号数据，加进去手机上的番茄也能看到。
  async function toggleOfficialCollect(kind) {
    const meta = currentMediaMeta(kind);
    // 短剧放进官方的追剧书架（bookshelf/video/*），和 App 里「追剧」是同一份数据；
    // 小说用的书架接口放短剧，App 里看不到。
    if (kind === 'drama' && window.fanqieOfficial?.videoShelf) {
      const shelf = window.fanqieOfficial.videoShelf;
      try {
        if (shelf.has(meta.id)) {
          await shelf.remove(meta.id);
          window.showToast('已从官方追剧移出');
        } else {
          await shelf.add(meta.id);
          window.showToast(`已加入官方追剧：${meta.title || meta.id}`);
        }
        renderDetail(kind);
      } catch (error) {
        window.showErrorToast(error, '官方追剧操作失败');
      }
      return;
    }
    const bridge = window.mediaBridge;
    if (!meta.id || !bridge || typeof bridge.addOfficial !== 'function') {
      window.showToast('官方账号还没就绪，请先登录', 'error');
      return;
    }
    const ids = typeof bridge.officialShelfIds === 'function' ? bridge.officialShelfIds() : new Set();
    const inOfficial = ids instanceof Set && ids.has(meta.id);
    try {
      if (inOfficial) {
        if (typeof window.showConfirm === 'function') {
          const ok = await window.showConfirm({
            title: '取消官方收藏',
            message: `确定把《${meta.title || meta.id}》从番茄账号的收藏里移除吗？`,
            confirmText: '取消收藏',
            cancelText: '保留',
            tone: 'danger',
          });
          if (!ok) return;
        }
        await bridge.removeOfficial(meta.id);
        window.showToast('已取消官方收藏');
      } else {
        await bridge.addOfficial(meta.id);
        bridge.registerKind(meta.id, kind);
        window.showToast(`已收藏到官方：${meta.title || meta.id}`);
      }
      renderDetail(kind);
    } catch (error) {
      window.showErrorToast(error, '官方收藏操作失败');
    }
  }

  // 播放/阅读到哪就记到哪：本机一定记一份（不在书架也能接着看）；书架上的条目再由后端写盘。
  // 同一部剧可能有几个 ID，全部交给后端，任意一个对上书架条目就算。
  const shelfProgressWarned = new Set();
  /* ---------- 短剧 / 漫画进度 ⇄ 官方账号 ----------
   * 后端走和小说进度同一组官方接口（read_progress/get、read_progress/upload、
   * read_history），同一套签名和登录 Cookie。没登录时后端直接回 synced=false，
   * 这里就只用本机进度，不提示。
   */
  const CLOUD_REPORT_INTERVAL_MS = 15000;
  const CLOUD_FORCE_MIN_GAP_MS = 1500;
  const CLOUD_PULL_WAIT_MS = 2500;
  const cloudReportState = { drama: { at: 0, key: '' }, comic: { at: 0, key: '' } };

  function cloudIdList(ids, bookId) {
    const out = [];
    for (const value of [bookId, ...(Array.isArray(ids) ? ids : [ids])]) {
      const id = String(value || '').trim();
      if (/^\d+$/.test(id) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /** 把一条进度报给官方账号。force=false 时同一集 15 秒内只报一次。 */
  function reportCloudProgress(kind, data, force = false) {
    const ids = cloudIdList(data.ids, data.bookId);
    const itemId = String(data.itemId || '').trim();
    if (!ids.length || !/^\d+$/.test(itemId)) return;
    const slot = cloudReportState[kind];
    const now = Date.now();
    const key = `${ids[0]}:${itemId}`;
    const gap = now - slot.at;
    if (!force && slot.key === key && gap < CLOUD_REPORT_INTERVAL_MS) return;
    if (force && slot.key === key && gap < CLOUD_FORCE_MIN_GAP_MS) return;
    slot.at = now;
    slot.key = key;
    void window.api('media_report_progress', {
      kind,
      book_id: ids[0],
      item_id: itemId,
      index: Number(data.index || 0) || 0,
      position_ms: Math.max(0, Math.floor(Number(data.positionMs || 0))),
      duration_ms: Math.max(0, Math.floor(Number(data.durationMs || 0))),
      ratio: Number(data.ratio || 0) || 0,
      timestamp_ms: now,
    }).catch(() => { /* 同步失败不打扰播放，本机进度照常保存 */ });
  }

  async function waitCloudPull(kind) {
    const pending = mediaState[kind].cloudPull;
    if (!pending) return;
    await Promise.race([
      pending.catch(() => null),
      new Promise((resolve) => window.setTimeout(resolve, CLOUD_PULL_WAIT_MS)),
    ]);
  }

  /**
   * 打开详情时拉官方进度，和本机记录比新旧：云端新就写进本机（集 / 话 + 播放位置），
   * 之后「在线播放 / 在线阅读」和书架「播放」照常按本机记录续上；本机新就把本机进度报上去。
   */
  async function pullCloudProgress(kind, openId) {
    const ids = mediaIdCandidates(kind).filter((id) => /^\d+$/.test(id));
    if (!ids.length) return null;
    let payload = null;
    try {
      payload = await window.api('media_cloud_progress', { kind, ids });
    } catch (_) {
      return null;
    }
    if (mediaState[kind].openId !== openId || !payload || payload.synced !== true) return null;
    const valid = new Map(detailItems(kind).map((item) => [item.id, item]));
    const cloud = (Array.isArray(payload.items) ? payload.items : [])
      .find((item) => valid.has(String(item.item_id || '')));
    const localAt = readLocalLastAt(kind, ids);
    const localItem = readLocalLastItem(kind, ids);
    const cloudAt = Number(cloud?.updated_ms || 0);
    if (cloud && (cloudAt > localAt || !localItem)) {
      const itemId = String(cloud.item_id);
      writeLocalLastItem(kind, ids, itemId, cloudAt || Date.now());
      if (kind === 'drama') {
        const seconds = Math.floor(Number(cloud.position_ms || 0) / 1000);
        const dramaId = itemIdOf('drama', mediaState.drama.detail?.drama || {});
        if (dramaId) {
          try {
            const key = `fanqie.media.pos.${dramaId}.${itemId}`;
            if (seconds > 5) window.localStorage.setItem(key, String(seconds));
            else window.localStorage.removeItem(key);
          } catch (_) { /* 忽略 */ }
        }
      } else {
        try {
          const comicId = itemIdOf('comic', mediaState.comic.detail?.comic || {}) || ids[0];
          window.localStorage.setItem(`fanqie.comic.chapter.${comicId}`, itemId);
        } catch (_) { /* 忽略 */ }
      }
      return { from: 'cloud', item_id: itemId };
    }
    if (localItem && valid.has(localItem) && localAt > cloudAt) {
      // 本机比云端新（比如之前没登录时看的）：补报一次，官方客户端也能接着看。
      const entry = valid.get(localItem);
      let positionMs = 0;
      if (kind === 'drama') {
        const dramaId = itemIdOf('drama', mediaState.drama.detail?.drama || {});
        try {
          positionMs = Number(window.localStorage.getItem(`fanqie.media.pos.${dramaId}.${localItem}`) || 0) * 1000;
        } catch (_) { positionMs = 0; }
      }
      reportCloudProgress(kind, {
        ids,
        bookId: ids[0],
        itemId: localItem,
        index: Number(entry?.index || 0) || 0,
        positionMs,
      }, true);
      return { from: 'local', item_id: localItem };
    }
    return null;
  }

  /**
   * Issue #521：下载过的短剧/漫画自动进书架，这样「下载了什么」有个地方能看到。
   * 已经在书架上的不再加。
   */
  function ensureMediaOnShelf(kind, info) {
    if (kind !== 'drama' && kind !== 'comic') return;
    const id = itemIdOf(kind, info || {});
    if (!id) return;
    if (mediaState.shelfIds instanceof Set && mediaState.shelfIds.has(id)) return;
    const detail = mediaState[kind]?.detail || {};
    const list = kind === 'drama' ? (detail.episodes || []) : (detail.chapters || []);
    void window.api('bookshelf_add', {
      book_id: String(id),
      kind,
      book_name: String(info?.title || info?.name || ''),
      author: String(info?.author || ''),
      cover_url: String(info?.cover_url || info?.thumb_url || info?.cover || ''),
      chapter_total: list.length || undefined,
    }).then(() => {
      if (mediaState.shelfIds instanceof Set) mediaState.shelfIds.add(id);
    }).catch(() => {
      // 加书架失败不影响下载结果。
    });
  }

  /**
   * Issue #521：把一次观看记进「历史 → 阅读历史」，短剧记到集、漫画记到话。
   * 记不记由设置里的开关决定：关闭时前端根本不发这个请求，后端也不会知道。
   */
  function recordMediaHistory(kind, id, itemId, itemTitle, index) {
    const seriesId = String(id || '').trim();
    if (!seriesId || !itemId) return;
    const prefs = window.LocalBackendViewModel?.loadExtraPrefs?.(window.localStorage) || {};
    const enabled = kind === 'drama'
      ? prefs.record_drama_history !== false
      : prefs.record_comic_history !== false;
    if (!enabled) return;
    const detail = mediaState[kind]?.detail || {};
    const info = kind === 'drama' ? (detail.drama || {}) : (detail.comic || {});
    const list = kind === 'drama' ? (detail.episodes || []) : (detail.chapters || []);
    void window.api('reading_history_record', {
      kind,
      book_id: seriesId,
      title: String(info.title || info.name || (kind === 'drama' ? playerState.dramaTitle : '') || ''),
      cover_url: String(info.cover_url || info.thumb_url || info.cover || ''),
      chapter_id: String(itemId),
      chapter_title: String(itemTitle || ''),
      chapter_index: Number.isInteger(index) && index >= 0 ? index : undefined,
      chapter_total: list.length || undefined,
    }).catch(() => {
      // 记录失败不该影响播放/阅读。
    });
  }

  function touchShelfProgress(kind, ids, chapterId, chapterTitle) {
    const list = [];
    for (const value of Array.isArray(ids) ? ids : [ids]) {
      const id = String(value || '').trim();
      if (id && !list.includes(id)) list.push(id);
    }
    if (!list.length || !chapterId) return;
    writeLocalLastItem(kind, list, chapterId);
    const onShelf = mediaState.shelfIds instanceof Set && list.some((id) => mediaState.shelfIds.has(id));
    const warn = (detail) => {
      // 在书架上却没记上：提示一次（每类一次），别再悄无声息地丢进度。
      if (!onShelf || shelfProgressWarned.has(kind)) return;
      shelfProgressWarned.add(kind);
      window.showToast(`${KIND_LABEL[kind]}进度没能记到书架${detail ? `：${detail}` : ''}`, 'error');
    };
    void window.api('bookshelf_touch', {
      book_id: list[0],
      alt_ids: list.slice(1),
      chapter_id: String(chapterId),
      chapter_title: String(chapterTitle || ''),
    }).then((result) => {
      if (result && result.ok === false) warn('书架里找不到这一条');
    }).catch((error) => warn(window.userErrorText ? window.userErrorText(error, '') : String(error?.message || '')));
  }

  // app.js 的书架卡片点「详情」时走这里：只打开详情页，不自动播放/阅读。
  window.openMediaDetailFromShelf = async (kind, id) => {
    if ((kind !== 'drama' && kind !== 'comic') || !id) return false;
    await openDetail(kind, id);
    return Boolean(mediaState[kind].detail);
  };

  // app.js 的书架卡片点「播放/阅读」时走这里：先读详情，再按上次看到的集/话打开。
  window.openMediaFromShelf = async (kind, id, itemId) => {
    if (kind !== 'drama' && kind !== 'comic') return false;
    await openDetail(kind, id);
    const detail = mediaState[kind].detail;
    if (!detail) return false;
    const list = kind === 'drama' ? (detail.episodes || []) : (detail.chapters || []);
    const ids = list
      .map((entry) => String(kind === 'drama'
        ? (entry.item_id || entry.video_id || entry.id || '')
        : (entry.chapter_id || entry.item_id || entry.id || '')).trim())
      .filter(Boolean);
    if (!ids.length) {
      window.showToast(`${KIND_LABEL[kind]}没有可看的内容`, 'error');
      return false;
    }
    await waitCloudPull(kind);
    const target = resumeItemId(kind, itemId);
    if (kind === 'drama') openDramaPlayer(target || ids[0]);
    else openComicReader(target);
    return true;
  };

  bindPlayer();
  bindReader();

  bindKind('drama');
  bindKind('comic');
})();
