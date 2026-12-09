// 对照官方客户端补上的一批功能：小说书签、官方阅读 / 观看历史、短剧官方追剧书架、
// 漫画每话评论、小说详情页的相似书。
//
// 后端只暴露一个 `official_call`：按名字调白名单里的官方接口（见 client/official.rs），
// 签名和登录 Cookie 都是现有那一套。跟账号绑定的接口没登录时后端不发请求，回
// login_required，这里就安静地只用本机数据，不弹错。
(() => {
  const t = (text) => window.FanqieI18n?.t?.(text) ?? text;
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const toast = (message, kind) => window.showToast?.(t(message), kind);
  const fill = (template, n) => t(template).replace('{n}', String(n));

  const I18N = {
    '书签': ['Bookmarks', 'Закладки'],
    '书签会同步到番茄账号，官方 App 里加的也会出现在这里。': ['Bookmarks sync to your Fanqie account; ones added in the official app show up here too.', 'Закладки синхронизируются с аккаунтом Fanqie; добавленные в официальном приложении тоже видны здесь.'],
    '没登录时书签只存在本机，登录后新加的会同步到账号。': ['Without signing in, bookmarks stay on this device; after signing in, new ones sync to your account.', 'Без входа закладки хранятся только на этом устройстве; после входа новые синхронизируются с аккаунтом.'],
    '把当前位置加为书签': ['Bookmark current position', 'Добавить закладку здесь'],
    '这本书还没有书签。': ['No bookmarks in this book yet.', 'В этой книге пока нет закладок.'],
    '这一段已经有书签了': ['This paragraph is already bookmarked', 'Этот абзац уже в закладках'],
    '已加书签': ['Bookmark added', 'Закладка добавлена'],
    '删除书签': ['Delete bookmark', 'Удалить закладку'],
    '删除': ['Delete', 'Удалить'],
    '目录里找不到这一章': ['This chapter is not in the table of contents', 'Этой главы нет в оглавлении'],
    '章节': ['Chapter', 'Глава'],
    '第 {n} 段': ['paragraph {n}', 'абзац {n}'],
    '官方记录': ['Official history', 'Официальная история'],
    '追更': ['Following', 'Отслеживаемые'],
    '阅读统计': ['Reading stats', 'Статистика'],
    '有更新': ['Updated', 'Обновлено'],
    '追更的书有 {n} 本更新了': ['{n} followed books have updates', 'Обновились отслеживаемые книги: {n}'],
    '累计阅读': ['Total reading time', 'Всего чтения'],
    '阅读天数': ['Days read', 'Дней чтения'],
    '在读': ['Reading now', 'Читаю'],
    '读完': ['Finished', 'Прочитано'],
    '累计字数': ['Words read', 'Прочитано знаков'],
    '单日最多': ['Most in one day', 'Максимум за день'],
    '书评': ['Reviews', 'Отзывы'],
    '段评': ['Paragraph comments', 'Комментарии к абзацам'],
    '第一次阅读': ['First read', 'Первое чтение'],
    '最近阅读': ['Last read', 'Последнее чтение'],
    '{n} 分钟': ['{n} min', '{n} мин'],
    '{n} 小时': ['{n} h', '{n} ч'],
    '{n} 天': ['{n} days', '{n} дн.'],
    '{n} 本': ['{n} books', '{n} кн.'],
    '{n} 字': ['{n} chars', '{n} зн.'],
    '{n} 条': ['{n}', '{n}'],
    '先在这里读一本番茄的书，就能看到官方的阅读统计。': ['Read a Fanqie book here first to see the official reading stats.', 'Сначала прочитайте здесь книгу Fanqie, чтобы увидеть статистику.'],
    '数据来自你的番茄账号，和官方 App 里的阅读统计是同一份。': ['From your Fanqie account; the same stats as in the official app.', 'Из вашего аккаунта Fanqie; та же статистика, что в официальном приложении.'],
    '没登录时是这台设备在番茄服务器上的统计，登录后显示账号的。': ['Not signed in: these are this device\'s stats on the Fanqie server. Sign in to see your account\'s.', 'Без входа показана статистика этого устройства на сервере Fanqie; войдите, чтобы увидеть свою.'],
    '最新：{n}': ['Latest: {n}', 'Последняя: {n}'],
    '登录番茄账号后，这里会显示你在官方 App 里的阅读历史、看过的短剧、追剧书架和追更的书。（设置 → 账号）': ['Sign in to your Fanqie account to see your reading history, watched dramas, drama shelf and followed books from the official app here. (Settings → Account)', 'Войдите в аккаунт Fanqie, чтобы видеть здесь историю чтения, просмотренные сериалы, полку сериалов и отслеживаемые книги из официального приложения. (Настройки → Аккаунт)'],
    '小说阅读历史': ['Novel history', 'История чтения'],
    '看过的短剧': ['Watched dramas', 'Просмотренные дорамы'],
    '追剧书架': ['Drama shelf', 'Полка дорам'],
    '登录番茄账号后，这里会显示你在官方 App 里的阅读历史、看过的短剧和追剧书架。（设置 → 账号）': ['Sign in to your Fanqie account to see your reading history, watched dramas and drama shelf from the official app here (Settings → Account).', 'Войдите в аккаунт Fanqie, чтобы видеть здесь историю чтения, просмотренные дорамы и полку дорам из официального приложения (Настройки → Аккаунт).'],
    '读到第 {n} 章': ['read to chapter {n}', 'прочитано до главы {n}'],
    '看到第 {n} 集': ['watched to episode {n}', 'просмотрено до серии {n}'],
    '共 {n} 集': ['{n} episodes', 'серий: {n}'],
    '这里还没有记录。': ['Nothing here yet.', 'Здесь пока пусто.'],
    '读取失败，稍后再试。': ['Could not load. Try again later.', 'Не удалось загрузить. Попробуйте позже.'],
    '正在读取…': ['Loading…', 'Загрузка…'],
    '移出': ['Remove', 'Убрать'],
    '已从官方追剧移出': ['Removed from the official drama shelf', 'Удалено с официальной полки дорам'],
    '官方追剧操作失败': ['Official drama shelf action failed', 'Не удалось изменить официальную полку дорам'],
    '官方追剧书架暂时不可用': ['The official drama shelf is unavailable right now', 'Официальная полка дорам сейчас недоступна'],
    '请先登录番茄账号（设置 → 账号）': ['Sign in to your Fanqie account first (Settings → Account)', 'Сначала войдите в аккаунт Fanqie (Настройки → Аккаунт)'],
    '本话评论': ['Chapter comments', 'Комментарии к главе'],
    '先打开一话漫画': ['Open a comic chapter first', 'Сначала откройте главу комикса'],
    '这一话还没有评论。': ['No comments on this chapter yet.', 'К этой главе пока нет комментариев.'],
    '评论读取失败，稍后再试。': ['Could not load comments. Try again later.', 'Не удалось загрузить комментарии. Попробуйте позже.'],
    '加载更多': ['Load more', 'Загрузить ещё'],
    '番茄读者': ['Fanqie reader', 'Читатель Fanqie'],
    '{n} 赞': ['{n} likes', '{n} лайков'],
    '关闭': ['Close', 'Закрыть'],
  };
  window.FanqieI18n?.extend?.(I18N);

  const loggedIn = () => String(window.fanqieReaderBridge?.accountStatus?.() || window.mediaBridge?.accountStatus?.() || '') === 'logged_in';

  async function call(name, params = {}) {
    if (typeof window.api !== 'function') return { ok: false, login_required: false, data: null };
    return window.api('official_call', { name, params });
  }

  /* ---------------- 书签 ----------------
   * 本机一定存一份（没登录也能用）；登录后同时写到官方 reader/bookmark/*，
   * 打开列表时把云端的合并进来（按章节 + 段落去重），官方 App 加的书签也能看到。
   */
  const BOOKMARK_KEY = 'fanqie.bookmarks.v1';
  const BOOKMARK_LIMIT_PER_BOOK = 500;

  function loadBookmarkStore(storage = window.localStorage) {
    try {
      const parsed = JSON.parse(storage?.getItem(BOOKMARK_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveBookmarkStore(store, storage = window.localStorage) {
    try { storage?.setItem(BOOKMARK_KEY, JSON.stringify(store)); } catch (_) {}
  }

  function bookmarkKey(mark) {
    return `${mark.chapter_id}#${Number(mark.paragraph_index) || 0}`;
  }

  function normalizeBookmark(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const chapterId = String(raw.chapter_id || raw.item_id || '').trim();
    if (!/^\d{1,32}$/.test(chapterId)) return null;
    return {
      chapter_id: chapterId,
      chapter_title: String(raw.chapter_title || '').slice(0, 120),
      paragraph_index: Math.max(0, Math.floor(Number(raw.paragraph_index) || 0)),
      excerpt: String(raw.excerpt || '').slice(0, 120),
      created_at: Number(raw.created_at) || Date.now(),
      cloud_id: String(raw.cloud_id || '').replace(/\D/g, ''),
    };
  }

  function bookmarksFor(bookId, store = loadBookmarkStore()) {
    const list = Array.isArray(store[bookId]) ? store[bookId] : [];
    return list.map(normalizeBookmark).filter(Boolean);
  }

  // 把云端书签（ApiBookmarkData）合并进本机列表：同一章同一段只留一个，补上 cloud_id。
  function mergeCloudBookmarks(local, cloudList) {
    const byKey = new Map(local.map((mark) => [bookmarkKey(mark), { ...mark }]));
    for (const raw of Array.isArray(cloudList) ? cloudList : []) {
      const form = Number(raw?.bookmark_form_type || 1);
      if (form !== 1) continue; // 只要书签，划线和笔记另算
      const mark = normalizeBookmark({
        chapter_id: raw.item_id,
        chapter_title: raw.item_info?.title || raw.item_info?.item_title || '',
        paragraph_index: raw.line_pos?.start_para_index,
        excerpt: raw.para_content,
        created_at: Number(raw.modify_time) > 1e12 ? Number(raw.modify_time) : Number(raw.modify_time) * 1000,
        cloud_id: raw.bookmark_id,
      });
      if (!mark) continue;
      const key = bookmarkKey(mark);
      const existing = byKey.get(key);
      if (existing) {
        existing.cloud_id = existing.cloud_id || mark.cloud_id;
        existing.excerpt = existing.excerpt || mark.excerpt;
        existing.chapter_title = existing.chapter_title || mark.chapter_title;
      } else {
        byKey.set(key, mark);
      }
    }
    return [...byKey.values()].sort((a, b) => b.created_at - a.created_at).slice(0, BOOKMARK_LIMIT_PER_BOOK);
  }

  function cloudBookmarkPayload(bookId, mark) {
    return {
      book_id: String(bookId),
      item_id: mark.chapter_id,
      bookmark_form_type: 1,
      line_pos: {
        start_para_index: mark.paragraph_index,
        end_para_index: mark.paragraph_index,
        start_word_pos: 0,
        end_word_pos: 0,
      },
      para_content: mark.excerpt,
      modify_time: mark.created_at,
    };
  }

  async function pullCloudBookmarks(bookId) {
    if (!loggedIn()) return null;
    try {
      const all = [];
      let nextId = 0;
      for (let page = 0; page < 10; page += 1) {
        const result = await call('bookmark_list', { book_id: bookId, next_id: nextId });
        if (!result?.ok) return null;
        const data = result.data || {};
        all.push(...(Array.isArray(data.bookmark_data) ? data.bookmark_data : []));
        if (!data.has_more || !Number(data.next_id)) break;
        nextId = Number(data.next_id);
      }
      return all;
    } catch (_) {
      return null;
    }
  }

  async function addBookmark(bookId, mark) {
    const store = loadBookmarkStore();
    const list = bookmarksFor(bookId, store);
    const normalized = normalizeBookmark(mark);
    if (!normalized) return null;
    if (list.some((item) => bookmarkKey(item) === bookmarkKey(normalized))) return 'exists';
    list.unshift(normalized);
    store[bookId] = list.slice(0, BOOKMARK_LIMIT_PER_BOOK);
    saveBookmarkStore(store);
    if (loggedIn()) {
      try {
        const result = await call('bookmark_add', { bookmark_data: [cloudBookmarkPayload(bookId, normalized)] });
        const cloudId = String(result?.data?.bookmark_data?.[0]?.bookmark_id || '').replace(/\D/g, '');
        if (cloudId) {
          const fresh = loadBookmarkStore();
          const target = bookmarksFor(bookId, fresh).map((item) => (bookmarkKey(item) === bookmarkKey(normalized) ? { ...item, cloud_id: cloudId } : item));
          fresh[bookId] = target;
          saveBookmarkStore(fresh);
        }
      } catch (_) { /* 云端失败不影响本机书签 */ }
    }
    return 'added';
  }

  async function removeBookmark(bookId, key) {
    const store = loadBookmarkStore();
    const list = bookmarksFor(bookId, store);
    const target = list.find((item) => bookmarkKey(item) === key);
    store[bookId] = list.filter((item) => bookmarkKey(item) !== key);
    if (!store[bookId].length) delete store[bookId];
    saveBookmarkStore(store);
    if (target?.cloud_id && loggedIn()) {
      try { await call('bookmark_del', { bookmark_ids: [Number(target.cloud_id)] }); } catch (_) {}
    }
  }

  /* ---------------- 短剧官方追剧书架 ---------------- */
  const videoShelfState = { ids: new Set(), items: [], loadedFor: '' };

  function videoShelfItems(data) {
    const list = Array.isArray(data?.video_shelf_info) ? data.video_shelf_info : [];
    return list.map((item) => ({
      id: String(item?.video_data?.series_id || item?.book_id || '').trim(),
      title: String(item?.series_title || ''),
      cover: String(item?.series_cover_url || ''),
      episodes: Number(item?.video_data?.episode_cnt || 0),
      watched: Number(item?.video_data?.vid_index || 0),
      contentType: Number(item?.video_data?.content_type ?? item?.content_type ?? 0),
      genreType: Number(item?.video_data?.genre_type ?? item?.genre_type ?? 0),
      group: String(item?.group_name || ''),
      collectTime: Number(item?.collect_time || 0),
    })).filter((item) => /^\d{1,32}$/.test(item.id));
  }

  async function loadVideoShelf(force = false) {
    if (!loggedIn()) {
      videoShelfState.ids = new Set();
      videoShelfState.items = [];
      videoShelfState.loadedFor = '';
      return videoShelfState.items;
    }
    if (!force && videoShelfState.loadedFor === 'logged_in') return videoShelfState.items;
    const items = [];
    let offset = 0;
    for (let page = 0; page < 10; page += 1) {
      const result = await call('video_shelf_info', { offset, limit: 100 });
      if (!result?.ok) break;
      items.push(...videoShelfItems(result.data));
      if (!result.data?.has_more) break;
      offset = Number(result.data?.next_offset || 0);
      if (!offset) break;
    }
    videoShelfState.items = items;
    videoShelfState.ids = new Set(items.map((item) => item.id));
    videoShelfState.loadedFor = 'logged_in';
    return items;
  }

  // video_shelf_operate_type：0 加入书架，1 移出书架（官方 VideoShelfOperateType）。
  function videoShelfUpdatePayload(seriesId, operate) {
    return {
      update_bookshelf_video_list: [{
        book_id: String(seriesId),
        book_type: 2,
        video_shelf_operate_type: operate,
        modify_time: Date.now(),
      }],
    };
  }

  async function updateVideoShelf(seriesId, operate) {
    if (!loggedIn()) throw new Error(t('请先登录番茄账号（设置 → 账号）'));
    const result = await call('video_shelf_update', videoShelfUpdatePayload(seriesId, operate));
    if (!result?.ok) throw new Error(t('官方追剧书架暂时不可用'));
    if (operate === 0) videoShelfState.ids.add(String(seriesId));
    else videoShelfState.ids.delete(String(seriesId));
    void loadVideoShelf(true).catch(() => {});
  }

  /* ---------------- 官方阅读 / 观看历史 ---------------- */
  function historyItems(data) {
    const list = Array.isArray(data?.data_list) ? data.data_list : [];
    return list.filter((item) => !item?.is_delete).map((item) => ({
      id: String(item?.book_id_str || item?.book_id || '').trim(),
      title: String(item?.book_name || ''),
      cover: String(item?.thumb_url || ''),
      chapterIndex: Number(item?.chapter_index || 0),
      vidIndex: Number(item?.vid_index || item?.video_data?.vid_index || 0),
      episodes: Number(item?.episode_cnt || item?.video_data?.episode_cnt || 0),
      readAt: Number(item?.read_timestamp_ms || 0),
    })).filter((item) => /^\d{1,32}$/.test(item.id));
  }

  async function loadHistory(bookType) {
    if (!loggedIn()) return { loginRequired: true, items: [] };
    const result = await call('read_history_list', { book_type: bookType, limit: 50, offset: 0, is_first_load: true, full_field: true });
    if (result?.login_required) return { loginRequired: true, items: [] };
    return { loginRequired: false, items: historyItems(result?.data) };
  }

  /* ---------------- 通用弹窗 ---------------- */
  let dialog = null;
  let returnFocus = null;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.className = 'dialog-overlay hidden rx-dialog-overlay oc-dialog-overlay';
    dialog.id = 'officialOverlay';
    dialog.setAttribute('aria-hidden', 'true');
    dialog.innerHTML = `<section class="dialog-card panel-shell rx-dialog oc-dialog" role="dialog" aria-modal="true">
      <div class="rx-dialog-head"><h2 class="section-title" data-oc-title></h2><button class="ghost-button" type="button" data-oc-close>${esc(t('关闭'))}</button></div>
      <div class="rx-dialog-body oc-body"></div></section>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest?.('[data-oc-close]')) close();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    });
    return dialog;
  }

  function open(title, html, trigger) {
    const node = ensureDialog();
    returnFocus = trigger || document.activeElement;
    node.querySelector('[data-oc-title]').textContent = t(title);
    node.querySelector('.oc-dialog').setAttribute('aria-label', t(title));
    node.querySelector('.oc-body').innerHTML = html;
    document.body.appendChild(node);
    node.classList.remove('hidden');
    node.setAttribute('aria-hidden', 'false');
    node.querySelector('[data-oc-close]')?.focus();
    return node.querySelector('.oc-body');
  }

  function close() {
    if (!dialog || dialog.classList.contains('hidden')) return;
    dialog.classList.add('hidden');
    dialog.setAttribute('aria-hidden', 'true');
    returnFocus?.focus?.();
  }

  const empty = (text) => `<p class="settings-hint oc-empty">${esc(t(text))}</p>`;
  const loading = () => `<p class="settings-hint oc-empty">${esc(t('正在读取…'))}</p>`;

  /* ---------------- 书签面板（阅读器底栏“书签”） ---------------- */
  function renderBookmarks(body, bookId, list) {
    const current = window.fanqieReaderBridge?.current?.();
    body.innerHTML = `
      <div class="button-row"><button class="primary-button" type="button" data-oc-bookmark-add ${current ? '' : 'disabled'}>${esc(t('把当前位置加为书签'))}</button></div>
      <p class="settings-hint">${esc(t(loggedIn() ? '书签会同步到番茄账号，官方 App 里加的也会出现在这里。' : '没登录时书签只存在本机，登录后新加的会同步到账号。'))}</p>
      ${list.length ? `<ol class="rs-list oc-list">${list.map((mark) => `
        <li class="rs-row oc-row">
          <button class="oc-row-main" type="button" data-oc-bookmark-go="${esc(bookmarkKey(mark))}">
            <span class="rs-row-name">${esc(mark.chapter_title || t('章节'))} · ${esc(fill('第 {n} 段', mark.paragraph_index + 1))}</span>
            <span class="rs-row-meta">${esc(mark.excerpt)}</span>
          </button>
          <button class="ghost-button" type="button" data-oc-bookmark-del="${esc(bookmarkKey(mark))}" aria-label="${esc(t('删除书签'))}">${esc(t('删除'))}</button>
        </li>`).join('')}</ol>` : empty('这本书还没有书签。')}`;
    body.onclick = async (event) => {
      if (event.target.closest('[data-oc-bookmark-add]')) {
        const now = window.fanqieReaderBridge?.current?.();
        if (!now) return;
        const result = await addBookmark(bookId, {
          chapter_id: now.chapterId, chapter_title: now.chapterTitle,
          paragraph_index: now.paragraphIndex, excerpt: now.excerpt,
        });
        toast(result === 'exists' ? '这一段已经有书签了' : '已加书签', result === 'exists' ? '' : 'success');
        renderBookmarks(body, bookId, bookmarksFor(bookId));
        return;
      }
      const del = event.target.closest('[data-oc-bookmark-del]');
      if (del) {
        await removeBookmark(bookId, del.dataset.ocBookmarkDel);
        renderBookmarks(body, bookId, bookmarksFor(bookId));
        return;
      }
      const go = event.target.closest('[data-oc-bookmark-go]');
      if (go) {
        const mark = bookmarksFor(bookId).find((item) => bookmarkKey(item) === go.dataset.ocBookmarkGo);
        if (mark && window.fanqieReaderBridge?.jump?.(mark.chapter_id, mark.paragraph_index)) close();
        else toast('目录里找不到这一章', 'error');
      }
    };
  }

  async function openBookmarks(trigger) {
    const current = window.fanqieReaderBridge?.current?.();
    const bookId = current?.bookId;
    if (!bookId) return;
    const body = open('书签', loading(), trigger);
    renderBookmarks(body, bookId, bookmarksFor(bookId));
    const cloud = await pullCloudBookmarks(bookId);
    if (cloud) {
      const store = loadBookmarkStore();
      store[bookId] = mergeCloudBookmarks(bookmarksFor(bookId, store), cloud);
      if (!store[bookId].length) delete store[bookId];
      saveBookmarkStore(store);
      if (!dialog.classList.contains('hidden')) renderBookmarks(body, bookId, bookmarksFor(bookId));
    }
  }

  /* ---------------- 官方历史 + 追剧书架（书架页“官方记录”） ---------------- */
  const TABS = [
    { id: 'novel', label: '小说阅读历史' },
    { id: 'drama', label: '看过的短剧' },
    { id: 'shelf', label: '追剧书架' },
    { id: 'chase', label: '追更' },
    { id: 'stats', label: '阅读统计' },
  ];

  // 官方阅读统计（read_stat_detail）必须带一本书的 id：取本机阅读历史或书架里第一本番茄书。
  function statsBookId(s) {
    const rows = [...(Array.isArray(s?.readingHistory) ? s.readingHistory : []), ...(Array.isArray(s?.bookshelf) ? s.bookshelf : [])];
    for (const row of rows) {
      const id = String(row?.book_id || row?.bookId || '').trim();
      if (/^\d{6,}$/.test(id)) return id;
    }
    return '';
  }

  // GetReadStatDetailData：total_read_time 是秒（官方客户端乘 1000 后显示，不到 1 分钟按 1 分钟）；
  // 日期是 yyyymmdd 整数。
  function statsView(data) {
    if (!data || typeof data !== 'object') return null;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const day = (v) => {
      const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(v || ''));
      return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
    };
    const seconds = num(data.total_read_time);
    const minutes = Math.max(1, Math.floor(seconds / 60));
    const time = minutes < 60 ? fill('{n} 分钟', minutes) : fill('{n} 小时', (minutes / 60).toFixed(minutes < 600 ? 1 : 0).replace(/\.0$/, ''));
    const rows = [
      ['累计阅读', seconds > 0 ? time : fill('{n} 分钟', 0)],
      ['阅读天数', fill('{n} 天', num(data.read_day))],
      ['在读', fill('{n} 本', num(data.reading_book_num))],
      ['读完', fill('{n} 本', num(data.finish_book_num))],
      ['累计字数', fill('{n} 字', num(data.word_num))],
      ['单日最多', fill('{n} 字', num(data.max_word_num_oneday))],
      ['书评', fill('{n} 条', num(data.comment_num))],
      ['段评', fill('{n} 条', num(data.para_comment_num))],
    ];
    if (day(data.first_read_day)) rows.push(['第一次阅读', day(data.first_read_day)]);
    if (day(data.last_read_day)) rows.push(['最近阅读', day(data.last_read_day)]);
    return rows;
  }

  async function renderStats(body, tabs) {
    const s = typeof state !== 'undefined' ? state : null; // app.js 的全局 state
    const bookId = statsBookId(s);
    if (!bookId) {
      body.innerHTML = `${tabs}${empty('先在这里读一本番茄的书，就能看到官方的阅读统计。')}`;
      return;
    }
    body.innerHTML = `${tabs}${loading()}`;
    const result = await call('read_stat_detail', { book_id: bookId }).catch(() => null);
    if (body.dataset.ocTab !== 'stats') return;
    const rows = result?.ok ? statsView(result.data) : null;
    if (!rows) {
      body.innerHTML = `${tabs}${empty('读取失败，稍后再试。')}`;
      return;
    }
    const note = loggedIn() ? '数据来自你的番茄账号，和官方 App 里的阅读统计是同一份。' : '没登录时是这台设备在番茄服务器上的统计，登录后显示账号的。';
    body.innerHTML = `${tabs}<dl class="oc-stats">${rows.map(([k, v]) => `<div class="rs-row"><dt>${esc(t(k))}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="settings-hint">${esc(t(note))}</p>`;
    // 登录后在下面接着显示书单和年度报告（official_tail.js，没数据不显示）。
    void window.fanqieOfficialTail?.appendStatsExtras?.(body);
  }

  // 官方追更列表：ShelfChaseBookData { book_id, book_name, last_chapter_title, last_publish_time(秒), thumb_url }。
  function chaseItems(data) {
    const list = Array.isArray(data?.data_list) ? data.data_list : [];
    return list.map((row) => ({
      id: String(row?.book_id || ''),
      title: String(row?.book_name || ''),
      cover: String(row?.thumb_url || ''),
      latest: String(row?.last_chapter_title || ''),
      readAt: Number(row?.last_publish_time || 0) * 1000,
      novel: Number(row?.book_type || 0) === 0,
    })).filter((item) => item.id && /^\d+$/.test(item.id));
  }

  async function loadChase() {
    if (!loggedIn()) return [];
    const result = await call('chase_book_list', {});
    if (result?.login_required) return [];
    const items = chaseItems(result?.data);
    for (const item of items) item.updated = chaseState.updated.has(item.id);
    return items;
  }

  /* 追更更新提醒：登录后每次启动拉一次官方追更列表，和上次记下的最新章节比，
   * 有变化就提示一次，并在“追更”栏标出来。第一次只记下，不提示。 */
  const CHASE_SNAPSHOT_KEY = 'fanqie.official.chase_snapshot.v1';
  const chaseState = { updated: new Set(), checked: false };

  function chaseUpdates(snapshot, items) {
    const next = {};
    const updated = [];
    for (const item of items) {
      const mark = `${item.latest}|${item.readAt}`;
      next[item.id] = mark;
      if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, item.id) && snapshot[item.id] !== mark && item.latest) updated.push(item);
    }
    return { next, updated };
  }

  async function checkChaseUpdates(storage = window.localStorage) {
    if (chaseState.checked || !loggedIn()) return;
    chaseState.checked = true;
    let items = [];
    try { items = await loadChase(); } catch (_) { return; }
    if (!items.length) return;
    let snapshot = null;
    try { snapshot = JSON.parse(storage?.getItem(CHASE_SNAPSHOT_KEY) || 'null'); } catch (_) {}
    const { next, updated } = chaseUpdates(snapshot && typeof snapshot === 'object' ? snapshot : null, items);
    try { storage?.setItem(CHASE_SNAPSHOT_KEY, JSON.stringify(next)); } catch (_) {}
    if (!updated.length) return;
    for (const item of updated) chaseState.updated.add(item.id);
    const names = updated.slice(0, 3).map((item) => `《${item.title || item.id}》`).join('');
    toast(`${fill('追更的书有 {n} 本更新了', updated.length)}：${names}${updated.length > 3 ? '…' : ''}`);
  }

  function formatTime(ms) {
    if (!ms) return '';
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function recordRow(kind, item) {
    const meta = [];
    if (kind === 'novel' && item.chapterIndex) meta.push(fill('读到第 {n} 章', item.chapterIndex));
    if (kind !== 'novel' && item.vidIndex) meta.push(fill('看到第 {n} 集', item.vidIndex));
    if (kind !== 'novel' && item.watched) meta.push(fill('看到第 {n} 集', item.watched));
    if (item.episodes) meta.push(fill('共 {n} 集', item.episodes));
    if (item.group) meta.push(item.group);
    if (item.updated) meta.push(t('有更新'));
    if (item.latest) meta.push(fill('最新：{n}', item.latest));
    const time = formatTime(item.readAt || item.collectTime);
    if (time) meta.push(time);
    return `<li class="rs-row oc-row">
      <button class="oc-row-main" type="button" data-oc-open="${kind === 'novel' || kind === 'chase' ? 'novel' : 'drama'}" data-oc-id="${esc(item.id)}">
        ${item.cover ? `<img class="oc-cover" src="${esc(item.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <span class="oc-row-text"><span class="rs-row-name">${esc(item.title || item.id)}</span><span class="rs-row-meta">${esc(meta.join(' · '))}</span></span>
      </button>
      ${kind === 'shelf' ? `<button class="ghost-button" type="button" data-oc-unshelf="${esc(item.id)}">${esc(t('移出'))}</button>` : ''}
    </li>`;
  }

  async function renderRecords(body, tab) {
    const tabs = `<div class="format-toggle oc-tabs" role="tablist">${TABS.map((item) => `<button class="format-toggle-button${item.id === tab ? ' active' : ''}" type="button" role="tab" aria-selected="${item.id === tab}" data-oc-tab="${item.id}">${esc(t(item.label))}</button>`).join('')}</div>`;
    if (tab === 'stats') {
      await renderStats(body, tabs);
      return;
    }
    if (!loggedIn()) {
      body.innerHTML = `${tabs}${empty('登录番茄账号后，这里会显示你在官方 App 里的阅读历史、看过的短剧、追剧书架和追更的书。（设置 → 账号）')}`;
      return;
    }
    body.innerHTML = `${tabs}${loading()}`;
    let items = [];
    try {
      if (tab === 'shelf') items = await loadVideoShelf(true);
      else if (tab === 'chase') items = await loadChase();
      else items = (await loadHistory(tab === 'novel' ? 0 : 2)).items;
    } catch (error) {
      body.innerHTML = `${tabs}${empty('读取失败，稍后再试。')}`;
      return;
    }
    if (body.dataset.ocTab !== tab) return;
    body.innerHTML = `${tabs}${items.length ? `<ol class="rs-list oc-list">${items.map((item) => recordRow(tab, item)).join('')}</ol>` : empty('这里还没有记录。')}`;
  }

  function openRecords(trigger, tab = 'novel') {
    const body = open('官方记录', loading(), trigger);
    body.dataset.ocTab = tab;
    body.onclick = async (event) => {
      const tabButton = event.target.closest('[data-oc-tab]');
      if (tabButton) {
        body.dataset.ocTab = tabButton.dataset.ocTab;
        void renderRecords(body, tabButton.dataset.ocTab);
        return;
      }
      const unshelf = event.target.closest('[data-oc-unshelf]');
      if (unshelf) {
        try {
          await updateVideoShelf(unshelf.dataset.ocUnshelf, 1);
          toast('已从官方追剧移出');
          unshelf.closest('li')?.remove();
        } catch (error) {
          window.showErrorToast?.(error, t('官方追剧操作失败'));
        }
        return;
      }
      const openButton = event.target.closest('[data-oc-open]');
      if (openButton) {
        const id = openButton.dataset.ocId;
        close();
        if (openButton.dataset.ocOpen === 'novel') window.fanqieReaderBridge?.openBook?.(id);
        else window.openMediaFromShelf?.('drama', id);
      }
    };
    void renderRecords(body, tab);
  }

  /* ---------------- 漫画每话评论 ---------------- */
  function commentRow(comment) {
    const user = comment?.user_info?.user_name || comment?.user_name || t('番茄读者');
    const text = comment?.text || comment?.content || '';
    const likes = Number(comment?.digg_count || 0);
    const time = formatTime(Number(comment?.create_timestamp || 0) * 1000);
    return `<li class="oc-comment"><div class="rs-row"><span class="rs-row-name">${esc(user)}</span><span class="rs-row-meta">${esc([likes ? fill('{n} 赞', likes) : '', time].filter(Boolean).join(' · '))}</span></div><p>${esc(text)}</p></li>`;
  }

  async function openComicChapterComments(trigger) {
    const current = window.fanqieComicReaderBridge?.current?.();
    if (!current?.chapterId) {
      toast('先打开一话漫画', 'error');
      return;
    }
    const body = open(`${t('本话评论')} · ${current.chapterTitle}`, loading(), trigger);
    // 官方话尾推荐有数据时拼在评论上面（official_tail.js 只给 HTML，render 每次都带上，刷新不丢）。
    const tailMarkup = window.fanqieOfficialTail?.comicTailMarkup;
    let tailHtml = '';
    let loaded = false;
    let failed = false;
    const comments = [];
    let offset = 0;
    let hasMore = true;
    const render = () => {
      if (failed) {
        body.innerHTML = tailHtml + empty('评论读取失败，稍后再试。');
        return;
      }
      body.innerHTML = tailHtml + (comments.length
        ? `<ol class="oc-list oc-comments">${comments.map(commentRow).join('')}</ol>${hasMore ? `<div class="button-row"><button class="ghost-button" type="button" data-oc-more>${esc(t('加载更多'))}</button></div>` : ''}`
        : empty('这一话还没有评论。'));
    };
    const loadMore = async () => {
      try {
        const result = await call('comic_item_comment', { book_id: current.comicId, item_id: current.chapterId, count: 20, offset });
        const data = result?.data || {};
        comments.push(...(Array.isArray(data.comment) ? data.comment : []));
        hasMore = Boolean(data.has_more);
        offset = Number(data.next_offset || comments.length);
        failed = false;
      } catch (error) {
        failed = comments.length === 0;
      }
      loaded = true;
      render();
    };
    if (typeof tailMarkup === 'function') {
      void Promise.resolve(tailMarkup(current)).then((html) => {
        if (!html || !body.isConnected) return;
        tailHtml = html;
        if (loaded) render();
      }).catch(() => {});
    }
    body.onclick = (event) => {
      if (event.target.closest('[data-oc-more]')) void loadMore();
    };
    await loadMore();
  }

  /* ---------------- 入口按钮 ---------------- */
  function addButton(anchor, id, label, handler, before = false) {
    if (!anchor || document.getElementById(id)) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = anchor.classList.contains('player-icon-button') ? 'player-icon-button' : 'ghost-button';
    button.textContent = t(label);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      handler(button);
    });
    if (before) anchor.before(button); else anchor.after(button);
    return button;
  }

  function installButtons() {
    addButton(document.getElementById('readerParaCommentsButton'), 'readerBookmarkButton', '书签', openBookmarks);
    addButton(document.getElementById('bookshelfCompactButton'), 'bookshelfOfficialRecordsButton', '官方记录', (button) => openRecords(button));
    addButton(document.getElementById('comicReaderModeButton'), 'comicReaderChapterCommentsButton', '本话评论', openComicChapterComments, true);
  }

  // 账号状态变化（登录 / 退出）时重新拉追剧书架，短剧详情页的“加入官方追剧”才准。
  let lastStatus = '';
  function watchAccount() {
    const status = loggedIn() ? 'logged_in' : 'logged_out';
    if (status === lastStatus) return;
    lastStatus = status;
    void loadVideoShelf(true).catch(() => {});
    if (status === 'logged_in') void checkChaseUpdates().catch(() => {});
    else chaseState.checked = false;
  }

  const api = {
    call,
    loggedIn,
    openBookmarks,
    openRecords,
    openComicChapterComments,
    videoShelf: {
      ids: () => new Set(videoShelfState.ids),
      has: (id) => videoShelfState.ids.has(String(id)),
      items: () => videoShelfState.items.slice(),
      load: loadVideoShelf,
      add: (id) => updateVideoShelf(id, 0),
      remove: (id) => updateVideoShelf(id, 1),
    },
    bookmarks: { list: bookmarksFor, add: addBookmark, remove: removeBookmark },
    // 给 official_extras.js 复用的弹窗和小工具。
    ui: { open, close, empty, loading, esc, t, fill, toast, isOpen: () => Boolean(dialog && !dialog.classList.contains('hidden')) },
    I18N,
    // 给测试用的纯函数。
    _internals: { chaseItems, chaseUpdates, statsBookId, statsView,
      normalizeBookmark, mergeCloudBookmarks, cloudBookmarkPayload, bookmarkKey,
      videoShelfItems, videoShelfUpdatePayload, historyItems, loadBookmarkStore, saveBookmarkStore,
    },
  };
  window.fanqieOfficial = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document !== 'undefined' && document.addEventListener) {
    const start = () => {
      installButtons();
      watchAccount();
      window.setInterval?.(watchAccount, 5000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
})();
