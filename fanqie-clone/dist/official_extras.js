// 对照官方客户端补上的第二批小说功能（接口都在 client/official.rs 的白名单里，签名沿用现有那一套）：
//   - 阅读器“搜索”：书内全文搜索。在线书走官方 search/reader_content；本地导入的书、或者官方
//     搜不到时，在本机已有的章节里搜。
//   - 阅读器“本章热门”：作者说、热门段落、全站热门划线；热门段落在正文里也会标出来。
//   - 详情页“相似书”和“催更”（催更要登录）。
//   - 搜索框里滚动的官方推荐词：搜索框是空的时直接回车就搜它。
//   - 阅读器“本地字体”（#457）：从本机导入 TTF / OTF / TTC / WOFF / WOFF2，和在线字体一样只用于正文。
// 没登录或接口失败时都安静退回：不弹错、不影响原来的功能。
(() => {
  const I18N = {
    '搜索': ['Search', 'Поиск'],
    '书内搜索': ['Search in book', 'Поиск по книге'],
    '输入要在这本书里找的字词': ['Words to find in this book', 'Что найти в этой книге'],
    '搜索结果来自番茄服务器，覆盖全书。': ['Results come from the Fanqie server and cover the whole book.', 'Результаты с сервера Fanqie, по всей книге.'],
    '在本机已有的 {n} 章里搜索。': ['Searched the {n} chapters on this device.', 'Поиск по главам на этом устройстве: {n}.'],
    '没找到。': ['No matches.', 'Ничего не найдено.'],
    '共 {n} 处': ['{n} matches', 'совпадений: {n}'],
    '{n} 处': ['{n} hits', '{n} раз'],
    '本章热门': ['Hot in chapter', 'Популярное'],
    '本章摘要': ['Chapter summary', 'Краткое содержание главы'],
    '作者说': ['Author\'s note', 'Слово автора'],
    '热门段落': ['Popular paragraphs', 'Популярные абзацы'],
    '热门划线': ['Popular highlights', 'Популярные цитаты'],
    '{n} 条段评': ['{n} comments', 'комментариев: {n}'],
    '这一章暂时没有摘要、作者说、热门段落或热门划线。': ['No summary, author\'s note or popular passages for this chapter yet.', 'Для этой главы пока нет краткого содержания, слова автора и популярных мест.'],
    '本地导入的书没有官方数据。': ['Imported books have no official data.', 'У импортированных книг нет официальных данных.'],
    '相似书': ['Similar books', 'Похожие книги'],
    '催更': ['Ask for updates', 'Поторопить автора'],
    '已催更': ['Update requested', 'Запрос отправлен'],
    '催更失败，稍后再试': ['Could not ask for updates, try again later', 'Не удалось, попробуйте позже'],
    '大家都在搜：{n}': ['Trending: {n}', 'Ищут: {n}'],
    '查词': ['Dictionary', 'Словарь'],
    '在线字体': ['Online fonts', 'Онлайн-шрифты'],
    '在线字体…': ['Online fonts…', 'Онлайн-шрифты…'],
    '字体来自番茄官方，下载后存在本机，只用于阅读器正文。': ['Fonts come from Fanqie, are stored on this device after download, and are used only for the reader text.', 'Шрифты из Fanqie; после загрузки хранятся на устройстве и используются только для текста в читалке.'],
    '暂时拿不到官方字体列表。': ['The official font list is unavailable right now.', 'Список официальных шрифтов сейчас недоступен.'],
    '使用中': ['In use', 'Используется'],
    '换回系统字体': ['Back to system font', 'Вернуть системный шрифт'],
    '使用': ['Use', 'Использовать'],
    '下载并使用': ['Download and use', 'Скачать и использовать'],
    '删除': ['Delete', 'Удалить'],
    '下载中…': ['Downloading…', 'Загрузка…'],
    '字体下载失败，稍后再试。': ['Font download failed. Try again later.', 'Не удалось скачать шрифт. Повторите позже.'],
    '本地字体': ['Local fonts', 'Локальные шрифты'],
    '从本机选择 TTF、OTF、TTC、WOFF 或 WOFF2 字体文件，复制一份存在本应用里，只用于阅读器正文；单个最多 32 MiB。': ['Pick a TTF, OTF, TTC, WOFF or WOFF2 font file on this device. A copy is kept in the app and used only for the reader text; up to 32 MiB each.', 'Выберите файл шрифта TTF, OTF, TTC, WOFF или WOFF2. Копия хранится в приложении и используется только для текста в читалке; до 32 МиБ.'],
    '导入本地字体…': ['Import local font…', 'Импортировать шрифт…'],
    '还没有导入字体。': ['No fonts imported yet.', 'Шрифты ещё не импортированы.'],
    '导入中…': ['Importing…', 'Импорт…'],
    '字体文件太大，最多支持 32 MiB': ['The font file is too large (32 MiB max)', 'Файл шрифта слишком большой (до 32 МиБ)'],
    '字体导入失败，请换一个字体文件试试。': ['Could not import the font. Try another font file.', 'Не удалось импортировать шрифт. Попробуйте другой файл.'],
    '这个字体文件浏览器用不了，请换一个试试。': ['This font file cannot be used. Try another one.', 'Этот файл шрифта нельзя использовать. Попробуйте другой.'],
    '输入要查的字或词': ['Character or word to look up', 'Иероглиф или слово'],
    '查不到这个词。': ['No dictionary entry for this word.', 'Слово не найдено в словаре.'],
    '释义来自抖音汉语。': ['Definitions from Douyin Hanyu.', 'Толкования: Douyin Hanyu.'],
    '在抖音汉语查看': ['Open in Douyin Hanyu', 'Открыть в Douyin Hanyu'],
    '例：': ['e.g. ', 'напр.: '],
    '纠错': ['Report typo', 'Опечатка'],
    '有错的字词': ['Wrong text', 'Ошибка'],
    '应该改成': ['Should be', 'Как правильно'],
    '先在正文里选中，或直接输入': ['Select it in the text, or type it', 'Выделите в тексте или введите'],
    '提交给番茄': ['Send to Fanqie', 'Отправить в Fanqie'],
    '会把这一章和你填的内容发给番茄官方，和官方 App 里的“纠错”一样。': ['Sends this chapter and what you entered to Fanqie, like the official app\'s typo report.', 'Отправляет главу и введённый текст в Fanqie, как в официальном приложении.'],
    '请填上有错的字词和应该改成的字词': ['Fill in the wrong text and the correction', 'Укажите ошибку и исправление'],
    '已提交，谢谢': ['Sent, thanks', 'Отправлено, спасибо'],
    '提交失败，稍后再试': ['Could not send, try again later', 'Не удалось отправить, повторите позже'],
  };
  window.FanqieI18n?.extend?.(I18N);

  const official = () => window.fanqieOfficial;
  const ui = () => official()?.ui || {};
  const t = (text) => (typeof window !== 'undefined' && window.FanqieI18n?.t?.(text)) || text;
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fill = (template, n) => t(template).replace('{n}', String(n));
  const call = async (name, params) => {
    try {
      return (await official()?.call?.(name, params)) || { ok: false };
    } catch (_) {
      return { ok: false };
    }
  };
  const appState = () => (typeof state !== 'undefined' ? state : null); // app.js 的全局 state
  const isLocal = (bookId) => (typeof isLocalBook === 'function' ? isLocalBook(bookId) : /^local[_:-]/.test(String(bookId)));

  /* ---------------- 书内搜索 ---------------- */

  // 官方 search/reader_content 的一页结果 -> 我们的行。
  function officialSearchRows(data) {
    const list = Array.isArray(data?.search_result) ? data.search_result : [];
    return list.map((item) => {
      const hits = Array.isArray(item.search_high_light) ? item.search_high_light : [];
      return {
        chapterId: String(item.item_id || ''),
        chapterTitle: String(item.chapter_title || ''),
        count: Number(item.search_count || hits.length || 0),
        hits: hits.map((hit) => {
          const pos = hit?.content_highlight_list?.[0]?.content_redirect_position || {};
          const v2 = hit?.content_highlight_list?.[0]?.content_redirect_position_v2 || {};
          const para = Number.isFinite(Number(pos.startParaId)) ? Number(pos.startParaId) : Number(v2.start_container_index || 0);
          return { text: String(hit?.text || ''), paragraph: para, upstream: true };
        }).filter((hit) => hit.text),
      };
    }).filter((row) => row.chapterId);
  }

  // 把正文拆成段，和阅读器 data-para-index 的编号一致（按非空行计）。
  function paragraphsOf(content) {
    const text = String(content || '')
      .replace(/<\/(p|div|h\d)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    return text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  }

  function snippet(paragraph, query, radius = 28) {
    const at = paragraph.toLowerCase().indexOf(query.toLowerCase());
    if (at < 0) return paragraph.slice(0, radius * 2);
    const start = Math.max(0, at - radius);
    const end = Math.min(paragraph.length, at + query.length + radius);
    return `${start > 0 ? '...' : ''}${paragraph.slice(start, end)}${end < paragraph.length ? '...' : ''}`;
  }

  // 在一组 { chapterId, chapterTitle, content } 里搜，结果和官方的行同一个样子。
  function localSearchRows(chapters, query, limitPerChapter = 20) {
    const q = String(query || '').trim();
    if (!q) return [];
    const rows = [];
    for (const chapter of chapters) {
      const paras = paragraphsOf(chapter.content);
      const hits = [];
      let count = 0;
      paras.forEach((para, index) => {
        const n = para.toLowerCase().split(q.toLowerCase()).length - 1;
        if (!n) return;
        count += n;
        if (hits.length < limitPerChapter) hits.push({ text: snippet(para, q), paragraph: index });
      });
      if (count) rows.push({ chapterId: String(chapter.chapterId), chapterTitle: chapter.chapterTitle, count, hits });
    }
    return rows;
  }

  function highlight(text, query) {
    const safe = esc(text);
    const q = esc(String(query || '').trim());
    if (!q) return safe;
    return safe.split(q).join(`<mark>${q}</mark>`);
  }

  function renderSearchRows(rows, query, append) {
    return rows.map((row) => `
      <li class="rs-row oc-search-chapter">
        <div class="oc-row-text">
          <strong>${esc(row.chapterTitle)}</strong>
          <span class="rs-row-meta">${esc(fill('{n} 处', row.count))}</span>
        </div>
        <ul class="oc-search-hits">${row.hits.map((hit) => `
          <li><button type="button" class="oc-search-hit" data-oc-jump="${esc(row.chapterId)}" data-oc-para="${hit.paragraph}"${hit.upstream ? ' data-oc-upstream="1"' : ''}>${highlight(hit.text, query)}</button></li>`).join('')}
        </ul>
      </li>`).join('') + (append || '');
  }

  async function localChapters(bookId, onlyCached) {
    const s = appState();
    if (!s?.reader) return [];
    const chapters = s.reader.chapters || [];
    const out = [];
    for (const chapter of chapters) {
      const key = typeof readerChapterCacheKey === 'function' ? readerChapterCacheKey(bookId, chapter.item_id) : '';
      let result = key ? s.reader.chapterCache?.[key] : null;
      if (!result && !onlyCached && typeof fetchReaderChapterResult === 'function') {
        try { result = await fetchReaderChapterResult(bookId, chapter); } catch (_) { result = null; }
      }
      if (result?.content) out.push({ chapterId: chapter.item_id, chapterTitle: chapter.title || '', content: result.content });
    }
    return out;
  }

  async function openInBookSearch(trigger) {
    const current = window.fanqieReaderBridge?.current?.();
    const bookId = current?.bookId;
    const { open, loading } = ui();
    if (!bookId || !open) return;
    const body = open('书内搜索', `
      <form class="oc-search-form" data-oc-search-form>
        <input class="text-input" type="search" name="q" enterkeyhint="search" autocomplete="off" placeholder="${esc(t('输入要在这本书里找的字词'))}" aria-label="${esc(t('书内搜索'))}">
        <button class="primary-button" type="submit">${esc(t('搜索'))}</button>
      </form>
      <div data-oc-search-out></div>`, trigger);
    const form = body.querySelector('[data-oc-search-form]');
    const out = body.querySelector('[data-oc-search-out]');
    const input = form.querySelector('input');
    input.focus();
    let page = null;

    async function runOfficial(query, offset) {
      const res = await call('search_reader_content', {
        book_id: bookId, query, count: 20, nextOffset: offset || 0, search_scene: 2, search_id: page?.searchId || '',
      });
      const data = res?.ok ? res.data : null;
      if (!data || !Array.isArray(data.search_result)) return null;
      return {
        rows: officialSearchRows(data),
        hasMore: Boolean(Number(data.has_more || 0)),
        next: Number(data.nextOffset ?? data.next_offset ?? 0),
        total: Number(data.total_search_count || 0),
        searchId: String(data.search_id || ''),
      };
    }

    async function search(query) {
      out.innerHTML = loading();
      page = null;
      let result = isLocal(bookId) ? null : await runOfficial(query, 0);
      if (result && (result.rows.length || !isLocal(bookId))) {
        page = { ...result, query };
        paint(result.rows, false);
        return;
      }
      const chapters = await localChapters(bookId, !isLocal(bookId));
      const rows = localSearchRows(chapters, query);
      const total = rows.reduce((sum, row) => sum + row.count, 0);
      out.innerHTML = `<p class="settings-hint">${esc(fill('在本机已有的 {n} 章里搜索。', chapters.length))}${total ? ` ${esc(fill('共 {n} 处', total))}` : ''}</p>${rows.length ? `<ol class="rs-list oc-list">${renderSearchRows(rows, query)}</ol>` : `<p class="settings-hint oc-empty">${esc(t('没找到。'))}</p>`}`;
    }

    function paint(rows, append) {
      const more = page?.hasMore ? `<li class="oc-more-row"><button class="ghost-button" type="button" data-oc-search-more>${esc(t('加载更多'))}</button></li>` : '';
      if (!append) {
        out.innerHTML = `<p class="settings-hint">${esc(t('搜索结果来自番茄服务器，覆盖全书。'))}${page?.total ? ` ${esc(fill('共 {n} 处', page.total))}` : ''}</p>${rows.length ? `<ol class="rs-list oc-list" data-oc-search-list>${renderSearchRows(rows, page.query, more)}</ol>` : `<p class="settings-hint oc-empty">${esc(t('没找到。'))}</p>`}`;
        return;
      }
      const list = out.querySelector('[data-oc-search-list]');
      list?.querySelector('.oc-more-row')?.remove();
      list?.insertAdjacentHTML('beforeend', renderSearchRows(rows, page.query, more));
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const query = input.value.trim();
      if (query) void search(query);
    });
    out.addEventListener('click', async (event) => {
      const more = event.target.closest('[data-oc-search-more]');
      if (more && page) {
        more.disabled = true;
        const result = await runOfficial(page.query, page.next);
        if (!result) { more.disabled = false; return; }
        Object.assign(page, { hasMore: result.hasMore, next: result.next, searchId: result.searchId || page.searchId });
        paint(result.rows, true);
        return;
      }
      const jump = event.target.closest('[data-oc-jump]');
      if (!jump) return;
      const bridge = window.fanqieReaderBridge;
      const para = Number(jump.dataset.ocPara || 0);
      const ok = jump.dataset.ocUpstream ? await bridge?.jumpUpstream?.(jump.dataset.ocJump, para) : bridge?.jump?.(jump.dataset.ocJump, para);
      if (ok !== false) ui().close?.();
      else ui().toast?.('目录里找不到这一章', 'warning');
    });
  }

  /* ---------------- 本章热门：作者说 + 热门段落 + 热门划线 ---------------- */

  function authorSpeakText(data) {
    const topic = data?.topic || {};
    const title = String(topic.topic_title || '').trim();
    const content = String(topic.pure_content || topic.topic_content || data?.fake_author_text || '').trim();
    if (!title && !content) return null;
    return { title, content };
  }

  // reader/book/highlight 一次返回好几章的热门段落（实测），按章节过滤；段落给的是原文和
  // container 序号（和段评的段落号不是一套），所以用原文去对正文。
  function hotParagraphs(data, chapterId) {
    const items = Array.isArray(data?.highlight_items) ? data.highlight_items : [];
    const out = [];
    for (const item of items) {
      if (chapterId && item?.item_id && String(item.item_id) !== String(chapterId)) continue;
      for (const para of Array.isArray(item?.highlight_paras) ? item.highlight_paras : []) {
        const content = String(para?.content || '').trim();
        if (!content) continue;
        out.push({ content, comments: Number(para?.comment_cnt || 0) });
      }
    }
    return out.sort((a, b) => b.comments - a.comments);
  }

  // CellViewData 结构很宽，只取里面的文字。
  function excerptTexts(data) {
    const items = Array.isArray(data?.excerpt_data) ? data.excerpt_data : [];
    const pick = (obj) => {
      if (!obj || typeof obj !== 'object') return '';
      for (const key of ['excerpt_content', 'content', 'text', 'para_content', 'quote_content']) {
        if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
      }
      for (const value of Object.values(obj)) {
        if (value && typeof value === 'object') {
          const found = pick(value);
          if (found) return found;
        }
      }
      return '';
    };
    return items.map((item) => ({ text: pick(item), count: Number(item?.count || item?.excerpt_count || item?.user_count || 0) })).filter((x) => x.text);
  }

  // reader/item_summary/mget：item_ids 只能放一个（多个返回 PARAM_INVALID，2026-11-07 实测）。
  function chapterSummary(data, chapterId) {
    const list = Array.isArray(data?.summary_item_data) ? data.summary_item_data : [];
    const hit = list.find((x) => !chapterId || String(x?.item_id || '') === String(chapterId)) || null;
    return String(hit?.summary || '').trim();
  }

  const hotCache = new Map();
  async function chapterHot(bookId, chapterId) {
    const key = `${bookId}:${chapterId}`;
    if (hotCache.has(key)) return hotCache.get(key);
    const [speak, high, excerpt, summary] = await Promise.all([
      call('author_speak', { book_id: bookId, item_id: chapterId, required_type: 1 }),
      call('book_highlight', { book_id: bookId, item_id: chapterId }),
      call('excerpt_list', { book_id: bookId, item_id: chapterId, offset: 0, count: 20 }),
      call('item_summary', { book_id: bookId, item_ids: chapterId }),
    ]);
    const value = {
      summary: summary?.ok ? chapterSummary(summary.data, chapterId) : '',
      speak: speak?.ok ? authorSpeakText(speak.data) : null,
      paragraphs: high?.ok ? hotParagraphs(high.data, chapterId) : [],
      excerpts: excerpt?.ok ? excerptTexts(excerpt.data) : [],
    };
    hotCache.set(key, value);
    if (hotCache.size > 60) hotCache.delete(hotCache.keys().next().value);
    return value;
  }

  const chapterSection = (chapterIndex) => document.querySelector(`.reader-chapter-section[data-chapter-index="${Number(chapterIndex)}"]`);
  const squash = (text) => String(text || '').replace(/\s+/g, '');

  async function openChapterHot(trigger) {
    const current = window.fanqieReaderBridge?.current?.();
    const { open, loading } = ui();
    if (!current?.bookId || !open) return;
    if (isLocal(current.bookId)) {
      open('本章热门', `<p class="settings-hint oc-empty">${esc(t('本地导入的书没有官方数据。'))}</p>`, trigger);
      return;
    }
    const body = open('本章热门', loading(), trigger);
    const hot = await chapterHot(current.bookId, current.chapterId);
    const parts = [];
    if (hot.summary) parts.push(`<h4>${esc(t('本章摘要'))}</h4><p class="oc-author-speak">${esc(hot.summary)}</p>`);
    if (hot.speak) parts.push(`<h4>${esc(t('作者说'))}</h4>${hot.speak.title ? `<p><strong>${esc(hot.speak.title)}</strong></p>` : ''}<p class="oc-author-speak">${esc(hot.speak.content)}</p>`);
    if (hot.paragraphs.length) {
      parts.push(`<h4>${esc(t('热门段落'))}</h4><ol class="rs-list oc-list">${hot.paragraphs.slice(0, 20).map((p) => `
        <li><button type="button" class="oc-search-hit" data-oc-jump="${esc(current.chapterId)}" data-oc-text="${esc(p.content.slice(0, 40))}">
          ${p.comments ? `<span class="rs-row-meta">${esc(fill('{n} 条段评', p.comments))}</span> ` : ''}${esc(p.content.slice(0, 90))}
        </button></li>`).join('')}</ol>`);
    }
    if (hot.excerpts.length) parts.push(`<h4>${esc(t('热门划线'))}</h4><ol class="rs-list oc-list">${hot.excerpts.map((x) => `<li class="rs-row"><span>${esc(x.text)}</span></li>`).join('')}</ol>`);
    body.innerHTML = parts.length ? parts.join('') : `<p class="settings-hint oc-empty">${esc(t('这一章暂时没有摘要、作者说、热门段落或热门划线。'))}</p>`;
    body.onclick = (event) => {
      const jump = event.target.closest('[data-oc-jump]');
      if (!jump) return;
      void window.fanqieReaderBridge?.jumpUpstream?.(jump.dataset.ocJump, jump.dataset.ocText || 0);
      ui().close?.();
    };
  }

  // 正文里标出热门段落（虚线下划线）。只在章节变化时取一次。
  let markedChapter = '';
  async function markHotParagraphs() {
    const current = window.fanqieReaderBridge?.current?.();
    if (!current?.chapterId || isLocal(current.bookId)) return;
    const key = `${current.bookId}:${current.chapterId}`;
    if (key === markedChapter) return;
    markedChapter = key;
    const hot = await chapterHot(current.bookId, current.chapterId);
    const section = chapterSection(current.chapterIndex) || document.getElementById('readerContentInner');
    const needles = hot.paragraphs.map((p) => squash(p.content).slice(0, 16)).filter(Boolean);
    if (!section || !needles.length) return;
    for (const node of section.querySelectorAll('.reader-paragraph')) {
      const text = squash(node.textContent);
      if (needles.some((needle) => text.includes(needle))) node.classList.add('oc-hot-para');
    }
  }

  /* ---------------- 详情页：相似书 + 催更 ---------------- */

  function relatedBooks(data) {
    const list = Array.isArray(data?.related_book_list) ? data.related_book_list : [];
    return list.map((b) => ({
      bookId: String(b.book_id || ''),
      title: String(b.book_name || b.original_book_name || ''),
      author: String(b.author || ''),
      cover: String(b.thumb_url || b.detail_page_thumb_url || ''),
      score: String(b.score || ''),
      category: String(b.category || ''),
    })).filter((b) => b.bookId && b.title);
  }

  const relatedCache = new Map();
  async function relatedFor(bookId) {
    if (relatedCache.has(bookId)) return relatedCache.get(bookId);
    const res = await call('related_book', { book_id: bookId });
    const value = res?.ok ? { title: String(res.data?.title || ''), books: relatedBooks(res.data) } : { title: '', books: [] };
    relatedCache.set(bookId, value);
    return value;
  }

  function relatedMarkup(bookId, related) {
    if (!related.books.length) return '';
    return `
      <section class="oc-related" data-oc-related="${esc(bookId)}" aria-label="${esc(t('相似书'))}">
        <h3 class="oc-related-title">${esc(related.title || t('相似书'))}</h3>
        <div class="oc-related-row">${related.books.slice(0, 12).map((b) => `
          <button type="button" class="oc-related-card" data-oc-related-book="${esc(b.bookId)}" title="${esc(`${b.title} · ${b.author}`)}">
            ${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<span class="oc-related-cover"></span>'}
            <span class="oc-related-name">${esc(b.title)}</span>
            <span class="rs-row-meta">${esc([b.category, b.score ? `${b.score}分` : ''].filter(Boolean).join(' · '))}</span>
          </button>`).join('')}
        </div>
      </section>`;
  }

  async function decorateDetail() {
    const s = appState();
    const panel = document.getElementById('bookDetailPanel');
    const detail = s?.currentDetail;
    const shell = panel?.querySelector('.detail-content-shell');
    if (!detail?.book_id || !shell || isLocal(detail.book_id)) return;
    const bookId = String(detail.book_id);
    // 催更：连载中、登录后才显示，放在“更多”里。
    const more = shell.querySelector('.detail-more-list');
    const serial = String(detail.creation_status ?? '') === '1' || /连载/.test(String(detail.creation_status_text || detail.status || ''));
    if (more && serial && official()?.loggedIn?.() && !more.querySelector('[data-oc-urge]')) {
      more.insertAdjacentHTML('afterbegin', `<button class="ghost-button" type="button" data-oc-urge="${esc(bookId)}">${esc(t('催更'))}</button>`);
    }
    if (shell.querySelector(`[data-oc-related="${CSS.escape(bookId)}"]`)) return;
    const related = await relatedFor(bookId);
    if (String(appState()?.currentDetail?.book_id || '') !== bookId) return;
    const freshShell = document.querySelector('#bookDetailPanel .detail-content-shell');
    if (!freshShell || freshShell.querySelector('.oc-related')) return;
    freshShell.insertAdjacentHTML('beforeend', relatedMarkup(bookId, related));
  }

  async function urge(button) {
    const s = appState();
    const detail = s?.currentDetail || {};
    const chapters = Array.isArray(detail.chapters) ? detail.chapters : [];
    const last = chapters[chapters.length - 1] || {};
    button.disabled = true;
    const res = await call('urge_update_add', { book_id: button.dataset.ocUrge, item_id: String(last.item_id || ''), urge_type: 1 });
    if (res?.ok) {
      button.textContent = t('已催更');
      ui().toast?.('已催更', 'success');
    } else {
      button.disabled = false;
      ui().toast?.(res?.login_required ? '请先登录番茄账号（设置 → 账号）' : '催更失败，稍后再试', 'warning');
    }
  }

  /* ---------------- 搜索框推荐词 ---------------- */

  function cueWords(payload) {
    const list = Array.isArray(payload?.data_v1) ? payload.data_v1 : (payload?.data ? [payload.data] : []);
    const seen = new Set();
    return list.map((x) => String(x?.text || x?.display_text || '').trim()).filter((text) => text && !seen.has(text) && seen.add(text)).slice(0, 10);
  }

  const cue = { words: [], index: 0, fetchedAt: 0, original: '' };
  async function refreshCue() {
    if (Date.now() - cue.fetchedAt < 10 * 60 * 1000) return;
    cue.fetchedAt = Date.now();
    const res = await call('search_cue', {});
    // 后端把顶层的 data_v1（完整推荐词列表）放进了 data 里。
    const words = cueWords({ data_v1: res?.data?.data_v1, data: res?.data });
    if (words.length) cue.words = words;
  }

  // #488：框里正显示着的推荐词。按作者搜时占位文字换成了“作者名”，这时没有推荐词。
  function shownCue(input) {
    const word = String(input?.dataset?.ocCue || '').trim();
    if (!word || input.getAttribute('placeholder') !== fill('大家都在搜：{n}', word)) return '';
    return word;
  }

  function rotateCue() {
    const input = document.getElementById('searchKeywordInput');
    if (!input) return;
    if (!cue.original) cue.original = input.getAttribute('placeholder') || '';
    if (!cue.words.length || document.activeElement === input || input.value) return;
    if (input.closest('form')?.classList.contains('author-mode')) return;
    cue.index = (cue.index + 1) % cue.words.length;
    input.setAttribute('placeholder', fill('大家都在搜：{n}', cue.words[cue.index]));
    input.dataset.ocCue = cue.words[cue.index];
  }

  function installCue() {
    const input = document.getElementById('searchKeywordInput');
    if (!input || input.dataset.ocCueBound) return;
    input.dataset.ocCueBound = '1';
    // 搜索框是空的时提交，就搜当前显示的推荐词（和官方一样）。
    // #488：以前只管回车，点“搜索”按钮会提示“请输入搜索关键词”。现在在提交这一步处理，
    // 回车和点按钮都一样；捕获阶段先于 app.js 在表单上的提交处理执行。
    document.addEventListener('submit', (event) => {
      if (event.target !== input.form || input.value.trim()) return;
      const word = shownCue(input);
      if (!word) return;
      input.value = word;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, true);
    void refreshCue().then(rotateCue);
    window.setInterval?.(() => { void refreshCue(); rotateCue(); }, 8000);
  }

  /* ---------------- 查词 ---------------- */

  // 官方 query_dictionary 的返回 -> { title, url, readings: [{ pinyin, senses: [{ pos, text, words, sentences }] }] }。
  function dictionaryEntry(data) {
    if (!data || typeof data !== 'object') return null;
    const module = data.pinyin_module && typeof data.pinyin_module === 'object' ? data.pinyin_module : {};
    const order = Array.isArray(data.pinyin_list) && data.pinyin_list.length ? data.pinyin_list : Object.keys(module);
    const strings = (list, max) => (Array.isArray(list) ? list.map((x) => String(x || '').trim()).filter(Boolean).slice(0, max) : []);
    const readings = order.map((pinyin) => {
      const block = module[pinyin] || {};
      const senses = [...(block.level_one_paraphrase || []), ...(block.level_two_paraphrase || [])]
        .map((sense) => ({
          pos: String(sense?.part_of_speech || ''),
          text: String(sense?.paraphrase || '').trim(),
          words: strings(sense?.combine_word_list, 6),
          sentences: strings(sense?.sentence_list, 1),
        }))
        .filter((sense) => sense.text);
      return { pinyin: String(pinyin || ''), senses };
    }).filter((reading) => reading.senses.length);
    if (!readings.length) return null;
    const url = /^https:\/\/[a-z0-9.-]*douyinhanyu\.com\//i.test(String(data.url || '')) ? String(data.url) : '';
    return { title: String(data.title || ''), url, readings };
  }

  function dictionaryMarkup(entry) {
    if (!entry) return `<p class="settings-hint oc-empty">${esc(t('查不到这个词。'))}</p>`;
    const readings = entry.readings.map((reading) => `
      <h4>${esc(entry.title)} <span class="oc-dict-pinyin">${esc(reading.pinyin)}</span></h4>
      <ol class="rs-list oc-list oc-dict">${reading.senses.map((sense) => `<li class="rs-row"><span>
        ${sense.pos ? `<span class="rs-row-meta">${esc(sense.pos)}</span> ` : ''}${esc(sense.text)}
        ${sense.words.length ? `<br><span class="rs-row-meta">${esc(sense.words.join('、'))}</span>` : ''}
        ${sense.sentences.length ? `<br><span class="rs-row-meta">${esc(t('例：'))}${esc(sense.sentences[0])}</span>` : ''}
      </span></li>`).join('')}</ol>`).join('');
    const link = entry.url ? ` <a href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer">${esc(t('在抖音汉语查看'))}</a>` : '';
    return `${readings}<p class="settings-hint">${esc(t('释义来自抖音汉语。'))}${link}</p>`;
  }

  // 选中的文字（限 12 个字以内），连同前后各 20 个字的上下文。
  // 手机上点开底栏时选区往往已经被清掉了，所以记住正文里最近一次的选区（1 分钟内有效）。
  let lastPicked = null;
  function rememberSelection() {
    const picked = readSelection();
    const inReader = picked.node?.parentElement?.closest?.('#readerContentInner');
    if (picked.word && inReader) lastPicked = { ...picked, at: Date.now() };
  }

  function selectedWord() {
    const picked = readSelection();
    if (picked.word) return picked;
    if (lastPicked && Date.now() - lastPicked.at < 60000) return lastPicked;
    return { word: '', pre: '', post: '' };
  }

  function readSelection() {
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    const word = String(selection?.toString?.() || '').trim();
    if (!word || word.length > 12 || /\s/.test(word)) return { word: '', pre: '', post: '' };
    const node = selection.anchorNode;
    const text = String(node?.textContent || '');
    const at = text.indexOf(word);
    if (at < 0) return { word, pre: '', post: '', node };
    return { word, pre: text.slice(Math.max(0, at - 20), at), post: text.slice(at + word.length, at + word.length + 20), node };
  }

  async function lookUp(body, bookId, query) {
    const word = String(query.word || '').trim().slice(0, 12);
    const result = body.querySelector('[data-oc-dict-result]');
    if (!word || !result) return;
    result.innerHTML = ui().loading?.() || '';
    const params = { query_word: word, query_type: 0 };
    if (bookId && !isLocal(bookId)) params.book_id = String(bookId);
    if (query.pre) params.query_pre_context = String(query.pre).slice(-20);
    if (query.post) params.query_post_context = String(query.post).slice(0, 20);
    const res = await call('query_dictionary', params);
    result.innerHTML = dictionaryMarkup(res?.ok ? dictionaryEntry(res.data) : null);
    // AI 词典“你可能想问”（official_tail.js，没数据不显示）。
    const current = window.fanqieReaderBridge?.current?.() || {};
    void window.fanqieOfficialTail?.appendDictGuess?.(result, { ...query, word, bookId, chapterId: current.chapterId });
  }

  function openDictionary(trigger) {
    const current = window.fanqieReaderBridge?.current?.() || {};
    const picked = selectedWord();
    const { open } = ui();
    if (!open) return;
    const body = open('查词', `
      <form class="oc-search-form" data-oc-dict-form>
        <input type="search" class="text-input" maxlength="12" data-oc-dict-input placeholder="${esc(t('输入要查的字或词'))}" value="${esc(picked.word)}">
        <button type="submit" class="primary-button">${esc(t('查词'))}</button>
      </form>
      <div data-oc-dict-result></div>`, trigger);
    const form = body.querySelector('[data-oc-dict-form]');
    const input = body.querySelector('[data-oc-dict-input]');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const word = input.value.trim();
      void lookUp(body, current.bookId, word === picked.word ? picked : { word });
      lastPicked = null;
    });
    if (picked.word) void lookUp(body, current.bookId, picked);
    else input?.focus?.();
  }

  /* ---------------- 纠错（错别字反馈，官方 reader/feedback/typo） ---------------- */

  // 官方 TyposFeedbackRequest：{ feedback_data: { book_id, item_id, written_report_data: WronglyWrittenReport } }。
  // id 以字符串传，后端换成 int64。
  function typoPayload(bookId, chapterId, picked, correct) {
    const wrong = String(picked?.word || '').trim().slice(0, 30);
    const fixed = String(correct || '').trim().slice(0, 30);
    if (!/^\d{6,}$/.test(String(bookId || '')) || !/^\d{6,}$/.test(String(chapterId || '')) || !wrong || !fixed || wrong === fixed) return null;
    const report = { wrong_words: wrong, correct_words: fixed, press_word: wrong };
    const context = `${picked?.pre || ''}${wrong}${picked?.post || ''}`;
    if (context !== wrong) {
      report.context_content = context.slice(0, 80);
      report.word_offset = String(picked?.pre || '').length;
      report.press_word_offset = report.word_offset;
    }
    return { feedback_data: { book_id: String(bookId), item_id: String(chapterId), written_report_data: report } };
  }

  function openTypo(trigger) {
    const current = window.fanqieReaderBridge?.current?.() || {};
    const { open, close, toast } = ui();
    if (!open) return;
    if (!current.bookId || isLocal(current.bookId)) {
      open('纠错', `<p class="settings-hint oc-empty">${esc(t('本地导入的书没有官方数据。'))}</p>`, trigger);
      return;
    }
    const picked = selectedWord();
    const body = open('纠错', `
      <form class="oc-typo-form" data-oc-typo-form>
        <label class="settings-hint">${esc(t('有错的字词'))}<input type="text" class="text-input" maxlength="30" data-oc-typo-wrong value="${esc(picked.word)}" placeholder="${esc(t('先在正文里选中，或直接输入'))}"></label>
        <label class="settings-hint">${esc(t('应该改成'))}<input type="text" class="text-input" maxlength="30" data-oc-typo-fix></label>
        <button type="submit" class="primary-button">${esc(t('提交给番茄'))}</button>
      </form>
      <p class="settings-hint">${esc(t('会把这一章和你填的内容发给番茄官方，和官方 App 里的“纠错”一样。'))}</p>`, trigger);
    const form = body.querySelector('[data-oc-typo-form]');
    const wrongInput = body.querySelector('[data-oc-typo-wrong]');
    const fixInput = body.querySelector('[data-oc-typo-fix]');
    (picked.word ? fixInput : wrongInput)?.focus?.();
    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const wrong = wrongInput.value.trim();
      const payload = typoPayload(current.bookId, current.chapterId, wrong === picked.word ? picked : { word: wrong }, fixInput.value);
      if (!payload) {
        toast?.('请填上有错的字词和应该改成的字词', 'warning');
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      if (button) button.disabled = true;
      const res = await call('feedback_typo', payload);
      if (res?.ok) {
        lastPicked = null;
        toast?.('已提交，谢谢', 'success');
        close?.();
      } else {
        if (button) button.disabled = false;
        toast?.(res?.login_required ? '请先登录番茄账号（设置 → 账号）' : '提交失败，稍后再试', 'warning');
      }
    });
  }

  /* ---------------- 在线字体 ---------------- */

  // 官方 reader/font/get_font_types 的返回 -> 可下载的字体列表。
  function fontList(data) {
    const list = Array.isArray(data) ? data : [];
    return list.map((row) => ({
      id: String(row?.id ?? ''),
      name: String(row?.name || '').trim(),
      url: String(row?.download_url || ''),
      file: String(row?.regular_file_name || ''),
      size: Number(row?.font_size || 0),
      preview: /^https:\/\//.test(String(row?.font_pic_url || '')) ? String(row.font_pic_url) : '',
    })).filter((font) => /^\d{1,9}$/.test(font.id) && font.name && /^https?:\/\//.test(font.url));
  }

  const loadedFonts = new Set();
  // 把本机字体文件注册成 CSS 字体：在线字体 fanqie-font-<id>，本地导入的 fanqie-local-font-<id>（#457）。
  // 读不到（被删了）或浏览器解析不了就返回 false。
  async function registerFont(id, local = false) {
    const family = local ? `fanqie-local-font-${id}` : `fanqie-font-${id}`;
    if (loadedFonts.has(family)) return true;
    if (typeof FontFace !== 'function' || !document.fonts) return false;
    try {
      const res = await window.api(local ? 'reader_local_font_data' : 'reader_font_data', { id });
      if (!res?.ok || !res.data) return false;
      const binary = atob(res.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const face = new FontFace(family, bytes.buffer);
      await face.load();
      document.fonts.add(face);
      loadedFonts.add(family);
      return true;
    } catch (_) {
      return false;
    }
  }

  function currentOnlineFont() {
    const family = String(window.ReaderExtras?.prefs?.font_family || '');
    return /^online:\d+$/.test(family) ? family.slice(7) : '';
  }

  function currentLocalFont() {
    const family = String(window.ReaderExtras?.prefs?.font_family || '');
    return /^local:\d+$/.test(family) ? family.slice(6) : '';
  }

  // 启动时：选着在线字体或本地字体就先注册上；文件不在了退回系统默认。
  async function restoreOnlineFont() {
    const id = currentOnlineFont();
    const localId = currentLocalFont();
    if (id && !(await registerFont(id))) window.ReaderExtras?.update?.({ font_family: 'system' });
    if (localId && !(await registerFont(localId, true))) window.ReaderExtras?.update?.({ font_family: 'system' });
  }

  function fontRows(fonts, installed, inUse) {
    if (!fonts.length) return `<p class="settings-hint oc-empty">${esc(t('暂时拿不到官方字体列表。'))}</p>`;
    return `<ul class="rs-list oc-list">${fonts.map((font) => {
      const has = installed.has(font.id);
      const size = font.size ? ` · ${(font.size / 1048576).toFixed(1)} MB` : '';
      const action = font.id === inUse
        ? `<span class="rs-row-meta">${esc(t('使用中'))}</span> <button type="button" class="ghost-button" data-oc-font-reset>${esc(t('换回系统字体'))}</button>`
        : `<button type="button" class="ghost-button" data-oc-font-use="${esc(font.id)}">${esc(t(has ? '使用' : '下载并使用'))}</button>`;
      const remove = has && font.id !== inUse ? ` <button type="button" class="ghost-button" data-oc-font-remove="${esc(font.id)}">${esc(t('删除'))}</button>` : '';
      const preview = font.preview ? `<img class="oc-font-preview" src="${esc(font.preview)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
      return `<li class="rs-row"><span>${esc(font.name)}<span class="rs-row-meta">${esc(size)}</span>${preview}</span><span>${action}${remove}</span></li>`;
    }).join('')}</ul>`;
  }

  async function openOnlineFonts(trigger) {
    const { open } = ui();
    if (!open) return;
    const body = open('在线字体', `<p class="settings-hint">${esc(t('字体来自番茄官方，下载后存在本机，只用于阅读器正文。'))}</p><div data-oc-font-list>${ui().loading?.() || ''}</div>`, trigger);
    const list = body.querySelector('[data-oc-font-list]');
    const res = await call('reader_font_types', {});
    const fonts = res?.ok ? fontList(res.data) : [];
    let installed = new Set();
    const refresh = async () => {
      try {
        const got = await window.api('reader_font_installed', {});
        installed = new Set(Array.isArray(got?.ids) ? got.ids.map(String) : []);
      } catch (_) {
        installed = new Set();
      }
      list.innerHTML = fontRows(fonts, installed, currentOnlineFont());
    };
    await refresh();
    list.addEventListener('click', async (event) => {
      const use = event.target.closest?.('[data-oc-font-use]');
      const remove = event.target.closest?.('[data-oc-font-remove]');
      if (event.target.closest?.('[data-oc-font-reset]')) {
        window.ReaderExtras?.update?.({ font_family: 'system' });
        await refresh();
        return;
      }
      if (remove) {
        try { await window.api('reader_font_remove', { id: remove.dataset.ocFontRemove }); } catch (_) {}
        await refresh();
        return;
      }
      if (!use) return;
      const font = fonts.find((item) => item.id === use.dataset.ocFontUse);
      if (!font) return;
      use.disabled = true;
      use.textContent = t('下载中…');
      try {
        await window.api('reader_font_install', { id: font.id, url: font.url, file_name: font.file });
        if (!(await registerFont(font.id))) throw new Error('font');
        window.ReaderExtras?.update?.({ font_family: `online:${font.id}` });
      } catch (_) {
        ui().toast?.('字体下载失败，稍后再试。', 'error');
      }
      await refresh();
    });
  }

  /* ---------------- 本地字体（#457） ---------------- */

  const MAX_LOCAL_FONT_BYTES = 32 * 1024 * 1024;

  function bytesToBase64(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const chunks = [];
    for (let index = 0; index < bytes.length; index += 0x8000) {
      chunks.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)));
    }
    return btoa(chunks.join(''));
  }

  function localFontList(value) {
    return (Array.isArray(value) ? value : []).map((font) => ({
      id: String(font?.id || ''),
      name: String(font?.name || ''),
      size: Number(font?.size || 0),
    })).filter((font) => /^\d{1,20}$/.test(font.id) && font.name);
  }

  function localFontRows(fonts, inUse) {
    if (!fonts.length) return `<p class="settings-hint oc-empty">${esc(t('还没有导入字体。'))}</p>`;
    return `<ul class="rs-list oc-list">${fonts.map((font) => {
      const size = font.size ? ` · ${(font.size / 1048576).toFixed(1)} MB` : '';
      const action = font.id === inUse
        ? `<span class="rs-row-meta">${esc(t('使用中'))}</span> <button type="button" class="ghost-button" data-oc-font-reset>${esc(t('换回系统字体'))}</button>`
        : `<button type="button" class="ghost-button" data-oc-local-font-use="${esc(font.id)}">${esc(t('使用'))}</button>`;
      const remove = font.id !== inUse ? ` <button type="button" class="ghost-button" data-oc-local-font-remove="${esc(font.id)}">${esc(t('删除'))}</button>` : '';
      return `<li class="rs-row"><span>${esc(font.name)}<span class="rs-row-meta">${esc(size)}</span></span><span>${action}${remove}</span></li>`;
    }).join('')}</ul>`;
  }

  async function useLocalFont(id) {
    if (!(await registerFont(id, true))) {
      ui().toast?.('这个字体文件浏览器用不了，请换一个试试。', 'error');
      return false;
    }
    window.ReaderExtras?.update?.({ font_family: `local:${id}` });
    return true;
  }

  async function openLocalFonts(trigger) {
    const { open } = ui();
    if (!open) return;
    // 手机上的文件选择器常认不出字体的 MIME 类型，按扩展名过滤会把字体文件变灰，所以只在桌面端过滤。
    const mobile = document.body?.classList?.contains('mobile-shell');
    const accept = mobile ? '' : ' accept=".ttf,.otf,.ttc,.woff,.woff2"';
    const body = open('本地字体', `<p class="settings-hint">${esc(t('从本机选择 TTF、OTF、TTC、WOFF 或 WOFF2 字体文件，复制一份存在本应用里，只用于阅读器正文；单个最多 32 MiB。'))}</p>`
      + `<div class="rx-row"><button type="button" class="ghost-button" data-oc-local-font-import>${esc(t('导入本地字体…'))}</button>`
      + `<input type="file" data-oc-local-font-file${accept} hidden></div>`
      + `<div data-oc-local-font-list>${ui().loading?.() || ''}</div>`, trigger);
    const list = body.querySelector('[data-oc-local-font-list]');
    const input = body.querySelector('[data-oc-local-font-file]');
    const importButton = body.querySelector('[data-oc-local-font-import]');
    let fonts = [];
    const render = () => { list.innerHTML = localFontRows(fonts, currentLocalFont()); };
    const refresh = async () => {
      try {
        fonts = localFontList((await window.api('reader_local_font_list', {}))?.fonts);
      } catch (_) {
        fonts = [];
      }
      render();
    };
    await refresh();
    importButton?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      if (file.size > MAX_LOCAL_FONT_BYTES) {
        ui().toast?.('字体文件太大，最多支持 32 MiB', 'error');
        return;
      }
      importButton.disabled = true;
      importButton.textContent = t('导入中…');
      try {
        const data_base64 = bytesToBase64(await file.arrayBuffer());
        const res = await window.api('reader_local_font_import', { filename: file.name, data_base64 });
        fonts = localFontList(res?.fonts);
        if (res?.font?.id) await useLocalFont(String(res.font.id));
      } catch (error) {
        ui().toast?.(error?.message || '字体导入失败，请换一个字体文件试试。', 'error');
      }
      importButton.disabled = false;
      importButton.textContent = t('导入本地字体…');
      render();
    });
    list.addEventListener('click', async (event) => {
      const use = event.target.closest?.('[data-oc-local-font-use]');
      const remove = event.target.closest?.('[data-oc-local-font-remove]');
      if (event.target.closest?.('[data-oc-font-reset]')) {
        window.ReaderExtras?.update?.({ font_family: 'system' });
        render();
        return;
      }
      if (remove) {
        try {
          fonts = localFontList((await window.api('reader_local_font_remove', { id: remove.dataset.ocLocalFontRemove }))?.fonts);
        } catch (_) {
          await refresh();
          return;
        }
        render();
        return;
      }
      if (!use) return;
      use.disabled = true;
      await useLocalFont(use.dataset.ocLocalFontUse);
      render();
    });
  }

  /* ---------------- 入口 ---------------- */

  function addButton(anchorId, id, label, handler) {
    const anchor = document.getElementById(anchorId);
    if (!anchor || document.getElementById(id)) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'ghost-button';
    button.textContent = t(label);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      handler(button);
    });
    anchor.after(button);
  }

  function start() {
    addButton('readerBookmarkButton', 'readerInBookSearchButton', '搜索', openInBookSearch);
    addButton('readerInBookSearchButton', 'readerChapterHotButton', '本章热门', openChapterHot);
    addButton('readerChapterHotButton', 'readerDictionaryButton', '查词', openDictionary);
    addButton('readerDictionaryButton', 'readerTypoButton', '纠错', openTypo);
    document.addEventListener('selectionchange', rememberSelection);
    void restoreOnlineFont();
    installCue();
    const panel = document.getElementById('bookDetailPanel');
    if (panel && typeof MutationObserver === 'function') {
      let queued = false;
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        window.setTimeout(() => { queued = false; void decorateDetail(); }, 50);
      }).observe(panel, { childList: true, subtree: false });
      panel.addEventListener('click', (event) => {
        const card = event.target.closest('[data-oc-related-book]');
        if (card && typeof loadBookDetail === 'function') {
          event.stopPropagation();
          panel.scrollTop = 0;
          void loadBookDetail(card.dataset.ocRelatedBook);
          return;
        }
        const urgeButton = event.target.closest('[data-oc-urge]');
        if (urgeButton) {
          event.stopPropagation();
          void urge(urgeButton);
        }
      }, true);
    }
    const content = document.getElementById('readerContentInner');
    if (content && typeof MutationObserver === 'function') {
      let timer = 0;
      new MutationObserver(() => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { void markHotParagraphs(); }, 600);
      }).observe(content, { childList: true });
    }
  }

  const api = {
    openInBookSearch,
    openChapterHot,
    openDictionary,
    openOnlineFonts,
    openLocalFonts,
    openTypo,
    _internals: { chapterSummary, typoPayload, fontList, localFontList, localFontRows, bytesToBase64, dictionaryEntry, dictionaryMarkup, officialSearchRows, localSearchRows, paragraphsOf, authorSpeakText, hotParagraphs, excerptTexts, relatedBooks, cueWords, relatedMarkup },
  };
  window.fanqieOfficialExtras = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined' && document.addEventListener) {
    // official.js 先装好“书签”按钮，这里的按钮排在它后面。
    const boot = () => window.setTimeout(start, 0);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})();
