/*
 * 发现页：继续阅读胶囊、频道 tab、排行榜（含分类）、热搜榜、推荐流、作者主页、
 * 搜索联想词和搜索结果的评分筛选，以及通用的页面状态（骨架/空/失败可重试/已到底）。
 *
 * 参考 fqapp 的首页和搜索交互思路，代码按本项目结构从头写。后端是 `discover`
 * 命令（src-tauri/src/backend/discover.rs），它已经把上游响应整理成精简结构并做了限频和缓存。
 *
 * app.js 只做接线：调 `FanqieDiscover.init(ctx)`，在搜索开始/清空时调 `setSearchActive`，
 * 渲染搜索结果前用 `filterBooksByScore` 过一遍。下面的纯函数也导出给 Node 测试用。
 */
(function (root) {
  'use strict';

  // 小说相关的频道：推荐 / 小说 / 经典 / 新书 / 短篇。听书、漫画、短剧、商城等频道
  // 在本应用里有各自的页面，这里不重复。上游没给频道列表时至少保留"推荐"。
  const NOVEL_CHANNELS = [2, 25, 11, 31, 103];
  const DEFAULT_CHANNEL = { tab_type: 2, title: '推荐' };
  const SCORE_FILTERS = [0, 8, 8.5, 9];
  const MAX_FEED_PAGES = 8;
  const SUGGEST_DEBOUNCE_MS = 280;
  const RANK_PREVIEW = 10;
  const CATEGORY_PREVIEW = 16;

  function asText(value) {
    return value == null ? '' : String(value).trim();
  }

  function pickChannels(channels) {
    const seen = new Set();
    const picked = [];
    (Array.isArray(channels) ? channels : []).forEach((channel) => {
      const tabType = Number(channel?.tab_type);
      const title = asText(channel?.title);
      if (!NOVEL_CHANNELS.includes(tabType) || !title || seen.has(tabType)) return;
      seen.add(tabType);
      picked.push({ tab_type: tabType, title });
    });
    if (!seen.has(DEFAULT_CHANNEL.tab_type)) picked.unshift({ ...DEFAULT_CHANNEL });
    return picked;
  }

  /** 把新一页的书并进已有列表，按 book_id 去重；返回新增了几本，调用方据此判断是否到底。 */
  function mergeFeedBooks(existing, incoming) {
    const books = Array.isArray(existing) ? existing.slice() : [];
    const seen = new Set(books.map((book) => asText(book?.book_id)));
    let added = 0;
    (Array.isArray(incoming) ? incoming : []).forEach((book) => {
      const id = asText(book?.book_id);
      if (!id || seen.has(id)) return;
      seen.add(id);
      books.push(book);
      added += 1;
    });
    return { books, added };
  }

  // ---- 小说推荐（#419）----
  // 默认小说页（没开「发现页与搜索增强」）没搜索时显示的推荐列表，和短剧、漫画的
  // 推荐一样。后端 novel_recommend：登录了番茄账号就取账号的个性化推荐，失败
  // 或没登录取游客推荐。
  function novelRecommendInitial(owner = '') {
    return {
      status: 'idle',
      owner: asText(owner),
      books: [],
      source: '',
      fallbackReason: '',
      nextOffset: 0,
      sessionId: '',
      hasMore: false,
      guestOnly: false,
      loadingMore: false,
      error: '',
    };
  }

  // 「换一批」从头重新取（refresh 跳过缓存，上游每次给一批新的）；「加载更多」
  // 顺着上一页的 offset/session_id 往下翻。已经退回游客推荐的，翻页时不再重试
  // 账号推荐，省掉一次注定失败的请求。
  function novelRecommendRequest(st, { refresh = false, more = false } = {}) {
    return {
      offset: more ? Math.max(0, Number(st?.nextOffset) || 0) : 0,
      session_id: more ? asText(st?.sessionId) : '',
      refresh: Boolean(refresh),
      guest_only: Boolean(more && st?.guestOnly),
    };
  }

  function applyNovelRecommend(st, response, { more = false } = {}) {
    const base = st || novelRecommendInitial();
    const source = response?.source === 'personalized' ? 'personalized' : 'guest';
    const merged = mergeFeedBooks(more ? base.books : [], response?.books);
    return {
      ...base,
      status: 'ready',
      loadingMore: false,
      error: '',
      books: merged.books,
      source,
      fallbackReason: asText(response?.fallback_reason),
      nextOffset: Math.max(0, Number(response?.next_offset) || 0),
      sessionId: asText(response?.session_id),
      // 一页里一本新书都没有，也当作到底了，免得「加载更多」原地打转。
      hasMore: Boolean(response?.has_more) && merged.added > 0,
      guestOnly: source === 'guest',
    };
  }

  function novelRecommendSourceText(st, loggedIn) {
    if (st?.source === 'personalized') return '根据你的番茄账号推荐';
    if (loggedIn && st?.fallbackReason) return '暂时取不到账号推荐，先显示游客推荐';
    return loggedIn ? '游客推荐' : '游客推荐 · 在设置页登录番茄账号后按你的喜好推荐';
  }

  function novelRecommendMarkup(st, options = {}) {
    const escape = options.escape || defaultEscape;
    const card = typeof options.card === 'function' ? options.card : () => '';
    const books = Array.isArray(st?.books) ? st.books : [];
    const busy = st?.status === 'loading';
    const head = '<div class="novel-recommend-head">'
      + '<div class="novel-recommend-heading"><div class="novel-recommend-title">小说推荐</div>'
      + `<div class="novel-recommend-source">${escape(st?.source || books.length ? novelRecommendSourceText(st, Boolean(options.loggedIn)) : '正在获取推荐')}</div></div>`
      + `<button class="ghost-button novel-recommend-refresh" type="button" data-page-action="recommend-refresh"${busy ? ' disabled' : ''}>换一批</button>`
      + '</div>';
    if (!books.length) {
      if (busy || st?.status === 'idle') {
        return head + pageStateMarkup('loading', { message: '正在加载推荐', count: 6 }, escape);
      }
      if (st?.status === 'error') {
        return head + pageStateMarkup('error', {
          message: `推荐加载失败：${asText(st.error) || '请稍后重试'}`,
          action: 'recommend-retry',
        }, escape);
      }
      return head + pageStateMarkup('empty', {
        message: '暂时没有推荐，可以换一批或用「分类发现」找书',
        action: 'recommend-refresh',
        actionLabel: '换一批',
      }, escape);
    }
    let foot = '';
    if (st.loadingMore) {
      foot = '<div class="search-load-more"><button class="ghost-button" type="button" disabled><span class="inline-spinner" aria-hidden="true"></span>正在加载更多...</button></div>';
    } else if (st.error) {
      foot = pageStateMarkup('error', { message: `加载更多失败：${asText(st.error)}`, action: 'recommend-more' }, escape);
    } else if (st.hasMore) {
      foot = '<div class="search-load-more"><button class="ghost-button" type="button" data-page-action="recommend-more">加载更多</button></div>';
    } else {
      foot = pageStateMarkup('end', { message: '这一批就这些了，可以点「换一批」' }, escape);
    }
    return head + books.map((book) => card(book)).join('') + foot;
  }

  function bookScore(book) {
    const value = Number.parseFloat(asText(book?.score));
    return Number.isFinite(value) && value > 0 && value <= 10 ? value : 0;
  }

  /** 评分筛选：0 表示不筛；否则只留评分不低于门槛的，没有评分的书不算达标。 */
  function filterBooksByScore(books, minScore) {
    const list = Array.isArray(books) ? books : [];
    const min = Number(minScore) || 0;
    if (min <= 0) return list.slice();
    return list.filter((book) => bookScore(book) >= min);
  }

  function scoreFilterLabel(min) {
    return Number(min) > 0 ? `${min} 分以上` : '全部评分';
  }

  function normalizeTime(value) {
    const number = Number(value) || 0;
    if (number <= 0) return 0;
    // 书架时间是秒，阅读进度可能是毫秒，统一成秒再比较。
    return number > 1e12 ? number / 1000 : number;
  }

  /**
   * 继续阅读胶囊：小说、漫画、短剧各取最近读过的一本，按时间倒序。
   * 小说的时间取书架 last_read_at 和阅读进度 updated_at 里较新的那个。
   */
  function continueReadingItems(bookshelf, readingProgress) {
    const progress = readingProgress && typeof readingProgress === 'object' ? readingProgress : {};
    const best = {};
    (Array.isArray(bookshelf) ? bookshelf : []).forEach((item) => {
      const id = asText(item?.book_id);
      if (!id) return;
      const rawKind = asText(item?.kind).toLowerCase();
      const kind = rawKind === 'drama' || rawKind === 'comic' ? rawKind : 'novel';
      if (kind === 'novel' && id.startsWith('local-')) return;
      const novelProgress = kind === 'novel' ? progress[id] : null;
      const at = Math.max(normalizeTime(item?.last_read_at), normalizeTime(novelProgress?.updated_at));
      if (!at) return;
      const chapter = asText(item?.last_read_chapter_title) || asText(novelProgress?.chapter_title);
      const candidate = { kind, book_id: id, title: asText(item?.book_name) || id, chapter, at };
      if (!best[kind] || best[kind].at < at) best[kind] = candidate;
    });
    return Object.values(best).sort((a, b) => b.at - a.at);
  }

  function continueLabel(kind) {
    if (kind === 'drama') return '继续看剧';
    if (kind === 'comic') return '继续看漫画';
    return '继续阅读';
  }

  /** 输入的是链接或书号时不要联想。 */
  function shouldSuggest(query) {
    const text = asText(query);
    if (!text || text.length > 40) return false;
    if (/^\d{5,}$/.test(text)) return false;
    if (/^(https?:\/\/|www\.)/i.test(text) || /fanqienovel|changdunovel|\.com\//i.test(text)) return false;
    return true;
  }

  /**
   * 联想词里和输入相同的那一段加粗（官方 App 也这样标），不区分大小写，只标第一处。
   * escape 由调用方传入，前后三段各自转义。
   */
  function suggestWordMarkup(word, query, escape) {
    const text = asText(word);
    const needle = asText(query);
    const esc = typeof escape === 'function' ? escape : (value) => String(value);
    const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
    if (at < 0) return esc(text);
    const end = at + needle.length;
    return `${esc(text.slice(0, at))}<b class="search-suggest-hit">${esc(text.slice(at, end))}</b>${esc(text.slice(end))}`;
  }

  function formatCount(value) {
    const number = Number(value) || 0;
    if (number >= 1e8) return `${(number / 1e8).toFixed(1).replace(/\.0$/, '')}亿`;
    if (number >= 1e4) return `${(number / 1e4).toFixed(1).replace(/\.0$/, '')}万`;
    return String(Math.max(0, Math.round(number)));
  }

  function defaultEscape(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * 页面状态的统一标记。
   * - loading：骨架屏（count 张占位卡）
   * - empty：说明 + 下一步按钮（action/actionLabel）
   * - error：说明 + 重试按钮
   * - end：已经到底
   * 按钮用 data-page-action="<action>"，由调用方的委托点击处理。
   */
  function pageStateMarkup(kind, options = {}, escape = defaultEscape) {
    const message = asText(options.message);
    const button = (action, label, extraClass = '') => (action && label
      ? `<button class="ghost-button page-state-action ${extraClass}" type="button" data-page-action="${escape(action)}">${escape(label)}</button>`
      : '');
    if (kind === 'loading') {
      const count = Math.max(1, Math.min(12, Number(options.count) || 4));
      const cards = Array.from({ length: count }, () => (
        '<div class="skeleton-card" aria-hidden="true"><div class="skeleton-cover"></div>'
        + '<div class="skeleton-lines"><span></span><span></span><span class="short"></span></div></div>'
      )).join('');
      return `<div class="page-state page-state-loading" role="status" aria-busy="true">`
        + `<span class="sr-only">${escape(message || '正在加载')}</span>${cards}</div>`;
    }
    if (kind === 'error') {
      return `<div class="page-state page-state-error" role="alert">`
        + `<div class="page-state-message">${escape(message || '加载失败，请稍后重试')}</div>`
        + `${button(options.action || 'retry', options.actionLabel || '重试', 'accent')}</div>`;
    }
    if (kind === 'end') {
      return `<div class="page-state page-state-end">${escape(message || '已经到底了')}</div>`;
    }
    return `<div class="page-state page-state-empty empty-state">`
      + `<div class="page-state-message">${escape(message || '这里还是空的')}</div>`
      + `${button(options.action, options.actionLabel)}</div>`;
  }

  /** 书架为空时的下一步：离线且有离线缓存 → 查看离线书库；离线无缓存 → 等联网；在线 → 去发现页。 */
  function emptyShelfState({ online, offlineCount }) {
    if (!online && offlineCount > 0) {
      return { message: '当前离线，书架是空的。离线缓存里还有书可以读。', action: 'open-offline-library', actionLabel: '查看离线书库' };
    }
    if (!online) {
      return { message: '当前离线，书架是空的。联网后可以去发现页找书。', action: 'retry', actionLabel: '重试' };
    }
    return { message: '书架还是空的，去发现页找几本喜欢的书吧。', action: 'go-discover', actionLabel: '去发现页' };
  }

  /**
   * #417：后台每次推送状态（下载进度、书架更新检查等，最多每秒 10 次）都会调到 refreshContinue → render。
   * 以前每次都整块重写 innerHTML：滚动锚点被删掉后浏览器会把位置往回拉，正在进行的滚轮滚动也被打断，
   * 下载时排行榜就“滚不下去”。现在内容没变就不碰 DOM；真要重绘时也把上下、左右的滚动位置原样放回去。
   * write 返回这次有没有真的重写。
   */
  function createHomeWriter(home, {
    style = (el) => root.getComputedStyle(el),
    doc = root.document,
  } = {}) {
    let last = '';
    const firstClass = (node) => String(node.className || '').split(' ')[0];

    function scrollHost() {
      for (let node = home; node && node !== doc?.body; node = node.parentElement) {
        const overflowY = style(node).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
      }
      return doc?.scrollingElement || doc?.documentElement || null;
    }

    return {
      write(html) {
        if (html === last && home.childElementCount) return false;
        const host = scrollHost();
        const top = host ? host.scrollTop : 0;
        const rows = [...home.querySelectorAll('*')]
          .filter((node) => node.scrollLeft > 0)
          .map((node) => [firstClass(node), [...home.getElementsByClassName(firstClass(node))].indexOf(node), node.scrollLeft]);
        home.innerHTML = html;
        last = html;
        if (host && host.scrollTop !== top) host.scrollTop = top;
        rows.forEach(([className, index, left]) => {
          const node = className ? home.getElementsByClassName(className)[index] : null;
          if (node) node.scrollLeft = left;
        });
        return true;
      },
      reset() { last = ''; },
    };
  }

  // ---------------------------------------------------------------- DOM 部分

  function createController(ctx) {
    const doc = root.document;
    // 设置里的“发现页与搜索增强”开关（默认关）：关掉时不渲染首页、联想和评分筛选。
    const enabled = () => (typeof ctx.isEnabled === 'function' ? ctx.isEnabled() !== false : true);
    const escape = typeof ctx.escapeHtml === 'function' ? ctx.escapeHtml : defaultEscape;
    const cover = typeof ctx.coverMarkup === 'function'
      ? ctx.coverMarkup
      : (url, title) => (url ? `<img src="${escape(url)}" alt="${escape(title)}" loading="lazy">` : '');
    const errorText = (error, fallback) => (typeof ctx.userErrorText === 'function'
      ? ctx.userErrorText(error, fallback)
      : fallback);
    const els = {
      home: doc.getElementById('discoverHome'),
      input: doc.getElementById('searchKeywordInput'),
      suggest: doc.getElementById('searchSuggest'),
      filterBar: doc.getElementById('searchFilterBar'),
    };
    const st = {
      searchActive: false,
      channels: [{ ...DEFAULT_CHANNEL }],
      tabType: DEFAULT_CHANNEL.tab_type,
      home: { status: 'idle', error: '', sections: [], books: [], sessionId: '', nextOffset: 0, pages: 0, end: false, more: 'idle' },
      rank: null,
      rankView: { algo: 0, category: 0, status: 'idle', error: '', books: [], hasMore: false, nextOffset: 0, expanded: false, showAllCategories: false },
      hot: { status: 'idle', hot: [], guess: [] },
      minScore: 0,
      suggest: { seq: 0, words: [], active: -1, timer: 0, open: false },
      author: null,
    };

    const call = (payload) => ctx.api('discover', payload);

    function bookCard(sourceBook, index, options = {}) {
      // Issue #492：设置里选了「原名和原封面」时，app.js 给的是换过书名和封面的副本。
      const book = (typeof ctx.displayBook === 'function' && ctx.displayBook(sourceBook)) || sourceBook;
      const meta = [asText(book.author) || '未知作者'];
      if (book.category) meta.push(book.category);
      if (bookScore(book)) meta.push(`${bookScore(book)} 分`);
      const rankNo = options.ranked ? `<span class="discover-rank-no rank-${index + 1}">${index + 1}</span>` : '';
      const extra = asText(book.read_count) || asText(book.status);
      return `<article class="discover-book ${options.compact ? 'compact' : ''}" data-book-id="${escape(book.book_id)}" tabindex="0">`
        + `${rankNo}<div class="discover-book-cover">${cover(book.cover_url, book.book_name)}</div>`
        + `<div class="discover-book-body"><div class="discover-book-title">${escape(book.book_name)}</div>`
        + `<div class="discover-book-meta">${escape(meta.join(' · '))}</div>`
        + (options.compact ? '' : `<div class="discover-book-summary">${escape(asText(book.abstract).slice(0, 90))}</div>`)
        + (extra ? `<div class="discover-book-extra">${escape(extra)}</div>` : '')
        + '</div></article>';
    }

    function continueMarkup() {
      const items = continueReadingItems(ctx.getBookshelf?.() || [], ctx.getReadingProgress?.() || {});
      if (!items.length) return '';
      const pills = items.map((item) => (
        `<button class="continue-pill continue-${item.kind}" type="button" data-continue-kind="${escape(item.kind)}" data-continue-id="${escape(item.book_id)}">`
        + `<span class="continue-label">${escape(continueLabel(item.kind))}</span>`
        + `<span class="continue-title">${escape(item.title)}</span>`
        + (item.chapter ? `<span class="continue-chapter">${escape(item.chapter)}</span>` : '')
        + '</button>'
      )).join('');
      return `<div class="continue-row" role="group" aria-label="继续阅读">${pills}</div>`;
    }

    function channelMarkup() {
      const tabs = st.channels.map((channel) => {
        const active = channel.tab_type === st.tabType;
        return `<button class="discover-channel ${active ? 'active' : ''}" type="button" role="tab" aria-selected="${active}" data-channel="${channel.tab_type}">${escape(channel.title)}</button>`;
      }).join('');
      return `<div class="discover-channels" role="tablist" aria-label="频道">${tabs}</div>`;
    }

    function rankMarkup() {
      const rank = st.rank;
      if (!rank || !Array.isArray(rank.algos) || !rank.algos.length) return '';
      const view = st.rankView;
      const algoTabs = rank.algos.map((item) => (
        `<button class="discover-chip ${item.algo === view.algo ? 'active' : ''}" type="button" data-rank-algo="${item.algo}">${escape(item.name)}</button>`
      )).join('');
      const categories = Array.isArray(rank.categories) ? rank.categories : [];
      const shownCategories = view.showAllCategories ? categories : categories.slice(0, CATEGORY_PREVIEW);
      const categoryChips = shownCategories.map((item) => (
        `<button class="discover-chip small ${item.id === view.category ? 'active' : ''}" type="button" data-rank-category="${item.id}">${escape(item.name)}</button>`
      )).join('')
        + (categories.length > CATEGORY_PREVIEW && !view.showAllCategories
          ? '<button class="discover-chip small more" type="button" data-rank-more-categories="1">更多分类</button>'
          : '');
      let body;
      if (view.status === 'loading' && !view.books.length) {
        body = pageStateMarkup('loading', { count: 4, message: '正在加载榜单' }, escape);
      } else if (view.status === 'error' && !view.books.length) {
        body = pageStateMarkup('error', { message: view.error, action: 'retry-rank' }, escape);
      } else if (!view.books.length) {
        body = pageStateMarkup('empty', { message: '这个分类暂时没有上榜的书', action: 'rank-all-categories', actionLabel: '看全部分类' }, escape);
      } else {
        const shown = view.expanded ? view.books : view.books.slice(0, RANK_PREVIEW);
        let footer = '';
        if (!view.expanded && view.books.length > RANK_PREVIEW) {
          footer = '<button class="ghost-button discover-more" type="button" data-page-action="rank-expand">查看完整榜单</button>';
        } else if (view.expanded && view.status === 'loading') {
          footer = pageStateMarkup('loading', { count: 2 }, escape);
        } else if (view.expanded && view.status === 'error') {
          footer = pageStateMarkup('error', { message: view.error, action: 'rank-more' }, escape);
        } else if (view.expanded && view.hasMore) {
          footer = '<button class="ghost-button discover-more" type="button" data-page-action="rank-more">加载更多</button>';
        } else if (view.expanded) {
          footer = pageStateMarkup('end', {}, escape);
        }
        body = `<div class="discover-rank-list">${shown.map((book, index) => bookCard(book, index, { ranked: true, compact: true })).join('')}</div>${footer}`;
      }
      return `<section class="discover-section discover-rank" aria-label="排行榜" id="discoverRankSection">`
        + '<div class="discover-section-title">排行榜</div>'
        + `<div class="discover-chip-row" role="group" aria-label="榜单">${algoTabs}</div>`
        + (categoryChips ? `<div class="discover-chip-row categories" role="group" aria-label="分类">${categoryChips}</div>` : '')
        + body + '</section>';
    }

    function hotMarkup() {
      if (st.tabType !== DEFAULT_CHANNEL.tab_type) return '';
      const hot = st.hot;
      if (hot.status === 'loading') return '';
      if (!hot.hot.length && !hot.guess.length) return '';
      const hotItems = hot.hot.map((item, index) => (
        `<button class="hot-word" type="button" data-search-word="${escape(item.word)}">`
        + `<span class="hot-rank rank-${index + 1}">${index + 1}</span><span class="hot-text">${escape(item.word)}</span>`
        + (item.heat ? `<span class="hot-heat">${escape(item.heat)}</span>` : '')
        + '</button>'
      )).join('');
      const guess = hot.guess.map((word) => (
        `<button class="discover-chip small" type="button" data-search-word="${escape(word)}">${escape(word)}</button>`
      )).join('');
      return '<section class="discover-section discover-hot" aria-label="热搜榜">'
        + '<div class="discover-section-title">热搜榜</div>'
        + (guess ? `<div class="discover-chip-row" aria-label="猜你想搜">${guess}</div>` : '')
        + (hotItems ? `<div class="hot-list">${hotItems}</div>` : '')
        + '</section>';
    }

    function feedMarkup() {
      const home = st.home;
      if (home.status === 'loading' || home.status === 'idle') {
        return pageStateMarkup('loading', { count: 6, message: '正在加载推荐' }, escape);
      }
      if (home.status === 'error') {
        return pageStateMarkup('error', { message: home.error, action: 'retry-home' }, escape);
      }
      if (!home.books.length) {
        return pageStateMarkup('empty', { message: '这个频道暂时没有推荐，可以换个频道或直接搜索', action: 'focus-search', actionLabel: '去搜索' }, escape);
      }
      const sections = home.sections.map((section) => (
        '<section class="discover-section">'
        + (section.title ? `<div class="discover-section-title">${escape(section.title)}</div>` : '')
        + `<div class="discover-book-grid">${section.books.map((book, index) => bookCard(book, index)).join('')}</div>`
        + '</section>'
      )).join('');
      let footer;
      if (home.more === 'loading') footer = pageStateMarkup('loading', { count: 2 }, escape);
      else if (home.more === 'error') footer = pageStateMarkup('error', { message: home.error, action: 'home-more' }, escape);
      else if (home.end) footer = pageStateMarkup('end', {}, escape);
      else footer = '<button class="ghost-button discover-more" type="button" data-page-action="home-more">换一批更多推荐</button>';
      return sections + footer;
    }

    const homeWriter = els.home ? createHomeWriter(els.home) : null;

    function render() {
      if (!els.home) return;
      if (!enabled()) { els.home.classList.add('hidden'); els.home.innerHTML = ''; homeWriter.reset(); return; }
      els.home.classList.toggle('hidden', st.searchActive);
      if (st.searchActive) return;
      homeWriter.write(continueMarkup() + channelMarkup() + rankMarkup() + hotMarkup()
        + `<div class="discover-feed">${feedMarkup()}</div>`);
    }

    async function loadHome({ refresh = false } = {}) {
      const tabType = st.tabType;
      st.home = { status: 'loading', error: '', sections: [], books: [], sessionId: '', nextOffset: 0, pages: 0, end: false, more: 'idle' };
      render();
      try {
        const payload = await call({ kind: 'home', tab_type: tabType, offset: 0, refresh });
        if (tabType !== st.tabType) return;
        if (Array.isArray(payload.channels) && payload.channels.length) st.channels = pickChannels(payload.channels);
        const sections = (payload.sections || []).filter((section) => Array.isArray(section.books) && section.books.length);
        const merged = mergeFeedBooks([], payload.books || []);
        st.home = {
          status: 'ready', error: '', sections, books: merged.books,
          sessionId: asText(payload.session_id), nextOffset: Number(payload.next_offset) || 0,
          pages: 1, end: !(Number(payload.next_offset) > 0), more: 'idle',
        };
        if (payload.rank && Array.isArray(payload.rank.algos) && payload.rank.algos.length) {
          const keepAlgo = st.rank && payload.rank.algos.some((item) => item.algo === st.rankView.algo);
          st.rank = payload.rank;
          if (!keepAlgo) {
            const algo = payload.rank.algos.some((item) => item.algo === payload.rank.algo) ? payload.rank.algo : payload.rank.algos[0].algo;
            st.rankView = { ...st.rankView, algo, category: 0, status: 'ready', error: '', books: payload.rank.books || [], hasMore: true, nextOffset: (payload.rank.books || []).length, expanded: false };
          }
        }
      } catch (error) {
        if (tabType !== st.tabType) return;
        st.home = { ...st.home, status: 'error', error: errorText(error, '推荐加载失败') };
      }
      render();
    }

    async function loadMoreHome() {
      const home = st.home;
      if (home.more === 'loading' || home.end) return;
      const tabType = st.tabType;
      home.more = 'loading';
      render();
      try {
        const payload = await call({ kind: 'home', tab_type: tabType, offset: home.nextOffset, session_id: home.sessionId });
        if (tabType !== st.tabType) return;
        const merged = mergeFeedBooks(home.books, payload.books || []);
        home.books = merged.books;
        if (merged.added) {
          const known = new Set(home.sections.flatMap((section) => section.books.map((book) => asText(book.book_id))));
          const fresh = merged.books.filter((book) => !known.has(asText(book.book_id)));
          home.sections.push({ title: '', books: fresh });
        }
        home.pages += 1;
        home.nextOffset = Number(payload.next_offset) || home.nextOffset;
        home.sessionId = asText(payload.session_id) || home.sessionId;
        home.end = !merged.added || home.pages >= MAX_FEED_PAGES;
        home.more = 'idle';
      } catch (error) {
        home.more = 'error';
        home.error = errorText(error, '推荐加载失败');
      }
      render();
    }

    async function loadRank({ append = false } = {}) {
      if (!st.rank) return;
      const view = st.rankView;
      const key = `${view.algo}:${view.category}`;
      view.status = 'loading';
      if (!append) { view.books = []; view.nextOffset = 0; }
      render();
      try {
        const payload = await call({ kind: 'rank', cell_id: st.rank.cell_id, algo: view.algo, sub_info_id: view.category, offset: append ? view.nextOffset : 0 });
        if (key !== `${st.rankView.algo}:${st.rankView.category}`) return;
        const merged = mergeFeedBooks(append ? view.books : [], payload.books || []);
        view.books = merged.books;
        view.hasMore = Boolean(payload.has_more) && merged.added > 0;
        view.nextOffset = Number(payload.next_offset) || view.books.length;
        view.status = 'ready';
      } catch (error) {
        if (key !== `${st.rankView.algo}:${st.rankView.category}`) return;
        view.status = 'error';
        view.error = errorText(error, '榜单加载失败');
      }
      render();
    }

    async function loadHot() {
      if (st.hot.status === 'ready' || st.hot.status === 'loading') return;
      st.hot.status = 'loading';
      try {
        const payload = await call({ kind: 'hot' });
        st.hot = { status: 'ready', hot: payload.hot || [], guess: payload.guess || [] };
      } catch (_) {
        // 热搜榜只是锦上添花，失败就不显示这一块，不打扰用户。
        st.hot = { status: 'failed', hot: [], guess: [] };
      }
      render();
    }

    // ------------------------------------------------------------ 作者主页

    function ensureAuthorDialog() {
      let dialog = doc.getElementById('authorDialog');
      if (dialog) return dialog;
      dialog = doc.createElement('div');
      dialog.id = 'authorDialog';
      dialog.className = 'author-dialog hidden';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', '作者主页');
      doc.body.appendChild(dialog);
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog || event.target.closest('[data-author-close]')) { closeAuthor(); return; }
        if (event.target.closest('[data-page-action="retry-author"]')) { void openAuthor(st.author?.id, st.author?.name); return; }
        const card = event.target.closest('[data-book-id]');
        if (card) { closeAuthor(); ctx.openBook?.(card.dataset.bookId); }
      });
      dialog.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { event.preventDefault(); closeAuthor(); }
      });
      return dialog;
    }

    function renderAuthor() {
      const dialog = ensureAuthorDialog();
      const author = st.author;
      if (!author) { dialog.classList.add('hidden'); return; }
      let body;
      if (author.status === 'loading') body = pageStateMarkup('loading', { count: 3, message: '正在加载作者主页' }, escape);
      else if (author.status === 'error') body = pageStateMarkup('error', { message: author.error, action: 'retry-author' }, escape);
      else {
        const data = author.data || {};
        const books = Array.isArray(data.books) ? data.books : [];
        body = '<div class="author-head">'
          + (data.avatar ? `<img class="author-avatar" src="${escape(data.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="author-avatar placeholder" aria-hidden="true"></div>')
          + `<div><div class="author-name">${escape(data.name || author.name)}</div>`
          + `<div class="author-stats">${escape(`粉丝 ${formatCount(data.fans)} · 作品 ${formatCount(data.book_count || books.length)}`)}</div></div></div>`
          + (data.description ? `<div class="author-desc">${escape(data.description)}</div>` : '')
          + (books.length
            ? `<div class="discover-book-grid">${books.map((book, index) => bookCard(book, index)).join('')}</div>`
            : pageStateMarkup('empty', { message: '暂时没有查到这位作者的公开作品' }, escape));
      }
      dialog.innerHTML = '<div class="author-sheet">'
        + `<div class="author-sheet-head"><div class="section-title">作者主页</div><button class="ghost-button" type="button" data-author-close="1" aria-label="关闭">关闭</button></div>`
        + `<div class="author-sheet-body">${body}</div></div>`;
      dialog.classList.remove('hidden');
    }

    async function openAuthor(authorId, name) {
      const id = asText(authorId);
      const authorName = asText(name);
      if (!id) {
        // 没有作者编号时（本地书、旧缓存）退化成按作者名搜索。
        if (authorName && typeof ctx.runSearch === 'function') ctx.runSearch(authorName);
        return;
      }
      st.author = { id, name: authorName, status: 'loading', error: '', data: null };
      renderAuthor();
      ensureAuthorDialog().querySelector('[data-author-close]')?.focus?.();
      try {
        const data = await call({ kind: 'author', author_id: id });
        if (st.author?.id !== id) return;
        st.author = { ...st.author, status: 'ready', data };
      } catch (error) {
        if (st.author?.id !== id) return;
        st.author = { ...st.author, status: 'error', error: errorText(error, '作者主页加载失败') };
      }
      renderAuthor();
    }

    function closeAuthor() {
      st.author = null;
      renderAuthor();
    }

    // ------------------------------------------------------------ 搜索联想

    function hideSuggest() {
      st.suggest.open = false;
      st.suggest.active = -1;
      if (els.suggest) { els.suggest.classList.add('hidden'); els.suggest.innerHTML = ''; }
      els.input?.setAttribute('aria-expanded', 'false');
    }

    function renderSuggest() {
      if (!els.suggest) return;
      const words = st.suggest.words;
      if (!enabled() || !words.length || !st.suggest.open) { hideSuggest(); return; }
      const query = asText(els.input?.value);
      els.suggest.innerHTML = words.map((word, index) => (
        `<button class="search-suggest-item ${index === st.suggest.active ? 'active' : ''}" type="button" role="option" aria-selected="${index === st.suggest.active}" data-search-word="${escape(word)}">${suggestWordMarkup(word, query, escape)}</button>`
      )).join('');
      els.suggest.classList.remove('hidden');
      els.input?.setAttribute('aria-expanded', 'true');
    }

    function scheduleSuggest() {
      root.clearTimeout(st.suggest.timer);
      const query = asText(els.input?.value);
      if (!enabled() || !shouldSuggest(query)) { st.suggest.words = []; hideSuggest(); return; }
      st.suggest.timer = root.setTimeout(async () => {
        const seq = ++st.suggest.seq;
        try {
          const payload = await call({ kind: 'suggest', query });
          if (seq !== st.suggest.seq || asText(els.input?.value) !== query) return;
          st.suggest.words = (payload.words || []).filter((word) => word !== query).slice(0, 8);
          st.suggest.active = -1;
          st.suggest.open = doc.activeElement === els.input;
          renderSuggest();
        } catch (_) {
          // 联想词失败不提示，用户照样可以直接搜索。
          if (seq === st.suggest.seq) hideSuggest();
        }
      }, SUGGEST_DEBOUNCE_MS);
    }

    function onInputKeydown(event) {
      if (!st.suggest.open || !st.suggest.words.length) return;
      const count = st.suggest.words.length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        st.suggest.active = (st.suggest.active + step + count + 1) % (count + 1);
        if (st.suggest.active === count) st.suggest.active = -1;
        renderSuggest();
      } else if (event.key === 'Enter' && st.suggest.active >= 0) {
        event.preventDefault();
        const word = st.suggest.words[st.suggest.active];
        hideSuggest();
        ctx.runSearch?.(word);
      } else if (event.key === 'Escape') {
        hideSuggest();
      }
    }

    // ------------------------------------------------------------ 评分筛选

    function renderFilterBar(resultCount) {
      if (!els.filterBar) return;
      const show = enabled() && st.searchActive && resultCount > 0;
      els.filterBar.classList.toggle('hidden', !show);
      if (!show) { els.filterBar.innerHTML = ''; return; }
      els.filterBar.innerHTML = '<span class="search-filter-label">评分</span>' + SCORE_FILTERS.map((min) => (
        `<button class="discover-chip small ${min === st.minScore ? 'active' : ''}" type="button" aria-pressed="${min === st.minScore}" data-score-filter="${min}">${escape(scoreFilterLabel(min))}</button>`
      )).join('');
    }

    // ------------------------------------------------------------ 事件

    function handlePageAction(action) {
      if (action === 'retry-home') return loadHome({ refresh: true });
      if (action === 'home-more') return loadMoreHome();
      if (action === 'retry-rank') return loadRank();
      if (action === 'rank-more') return loadRank({ append: true });
      if (action === 'rank-expand') {
        st.rankView.expanded = true;
        if (st.rankView.books.length <= RANK_PREVIEW + 1 || st.rankView.hasMore) return loadRank({ append: st.rankView.books.length > 0 });
        render();
        return null;
      }
      if (action === 'rank-all-categories') {
        st.rankView.category = 0;
        return loadRank();
      }
      if (action === 'focus-search') {
        els.input?.focus();
        return null;
      }
      return null;
    }

    function openContinue(kind, id) {
      if (kind === 'novel') {
        const entry = (ctx.getBookshelf?.() || []).find((item) => asText(item.book_id) === id);
        ctx.openReader?.(id, entry?.book_name || id);
      } else {
        ctx.openShelfMedia?.(kind, id);
      }
    }

    function bind() {
      els.home?.addEventListener('click', (event) => {
        const pageAction = event.target.closest('[data-page-action]');
        if (pageAction) { void handlePageAction(pageAction.dataset.pageAction); return; }
        const pill = event.target.closest('[data-continue-kind]');
        if (pill) { openContinue(pill.dataset.continueKind, pill.dataset.continueId); return; }
        const channel = event.target.closest('[data-channel]');
        if (channel) {
          const tabType = Number(channel.dataset.channel);
          if (tabType && tabType !== st.tabType) { st.tabType = tabType; void loadHome(); }
          return;
        }
        const algo = event.target.closest('[data-rank-algo]');
        if (algo) {
          const value = Number(algo.dataset.rankAlgo);
          if (value !== st.rankView.algo) { st.rankView.algo = value; st.rankView.expanded = false; void loadRank(); }
          return;
        }
        const category = event.target.closest('[data-rank-category]');
        if (category) {
          const value = Number(category.dataset.rankCategory);
          if (value !== st.rankView.category) { st.rankView.category = value; st.rankView.expanded = false; void loadRank(); }
          return;
        }
        if (event.target.closest('[data-rank-more-categories]')) { st.rankView.showAllCategories = true; render(); return; }
        const word = event.target.closest('[data-search-word]');
        if (word) { ctx.runSearch?.(word.dataset.searchWord); return; }
        const card = event.target.closest('[data-book-id]');
        if (card) ctx.openBook?.(card.dataset.bookId);
      });
      els.home?.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const card = event.target.closest('article[data-book-id]');
        if (!card) return;
        event.preventDefault();
        ctx.openBook?.(card.dataset.bookId);
      });
      if (els.input) {
        els.input.setAttribute('aria-autocomplete', 'list');
        if (els.suggest) els.input.setAttribute('aria-controls', 'searchSuggest');
        els.input.addEventListener('input', () => {
          if (!enabled()) return;
          scheduleSuggest();
          if (!asText(els.input.value) && st.searchActive) ctx.onSearchCleared?.();
        });
        els.input.addEventListener('keydown', onInputKeydown);
        els.input.addEventListener('blur', () => { root.setTimeout(hideSuggest, 160); });
      }
      els.suggest?.addEventListener('mousedown', (event) => event.preventDefault());
      els.suggest?.addEventListener('click', (event) => {
        const word = event.target.closest('[data-search-word]');
        if (!word) return;
        hideSuggest();
        ctx.runSearch?.(word.dataset.searchWord);
      });
      els.filterBar?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-score-filter]');
        if (!button) return;
        st.minScore = Number(button.dataset.scoreFilter) || 0;
        ctx.onScoreFilterChange?.(st.minScore);
      });
    }

    bind();
    return {
      start() {
        render();
        void loadHome();
        void loadHot();
      },
      render,
      setSearchActive(active, resultCount = 0) {
        st.searchActive = Boolean(active);
        if (!st.searchActive) st.minScore = 0;
        hideSuggest();
        root.clearTimeout(st.suggest.timer);
        st.suggest.seq += 1;
        renderFilterBar(resultCount);
        render();
      },
      updateResultCount(count) { renderFilterBar(count); },
      get minScore() { return st.minScore; },
      resetScoreFilter() { st.minScore = 0; },
      openAuthor,
      closeAuthor,
      showCategories() {
        if (st.searchActive) ctx.onSearchCleared?.();
        st.rankView.showAllCategories = true;
        render();
        doc.getElementById('discoverRankSection')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      },
      refreshContinue() { if (!st.searchActive) render(); },
    };
  }

  let controller = null;
  const api = {
    NOVEL_CHANNELS,
    SCORE_FILTERS,
    pickChannels,
    mergeFeedBooks,
    novelRecommendInitial,
    novelRecommendRequest,
    applyNovelRecommend,
    novelRecommendSourceText,
    novelRecommendMarkup,
    bookScore,
    filterBooksByScore,
    scoreFilterLabel,
    continueReadingItems,
    continueLabel,
    shouldSuggest,
    suggestWordMarkup,
    formatCount,
    pageStateMarkup,
    emptyShelfState,
    createHomeWriter,
    init(ctx) {
      if (controller || !root.document) return controller;
      controller = createController(ctx || {});
      controller.start();
      return controller;
    },
    get controller() { return controller; },
  };
  root.FanqieDiscover = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
