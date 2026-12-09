// 对照官方客户端补上的第十批功能（接口都在 client/official.rs 的白名单里，请求格式照官方定义）：
//   - 无版权书订阅：详情页按官方的判断（书的 genre / genre_type 是 2660，且 uncopyrighted_subscribe_data
//     说能订阅）显示订阅入口；订阅会写进番茄账号，要登录，点之前先确认。
//   - 求书：搜索结果里服务端下发了“未收录”订阅卡片（SubscribeItem）时，在结果上方显示入口；要登录、先确认。
//   - 只读：人物百科（详情页）、书单和年度报告（书架“官方记录 → 阅读统计”下面，登录后）、
//     AI 词典“你可能想问”（查词面板）、漫画话尾推荐（本话评论面板顶部）、话题联想（书圈下面）。
// 没登录、接口失败或没有数据时都不显示，不弹错、不影响原来的功能。
(() => {
  const I18N = {
    '人物百科': ['Character wiki', 'Персонажи'],
    '无版权书订阅': ['Out-of-copyright book alerts', 'Подписка на книгу без лицензии'],
    '这本书暂时没有版权，订阅后上架时番茄会通知你。': ['This book has no license yet. Subscribe and Fanqie will notify you when it is available.', 'У этой книги пока нет лицензии. Подпишитесь, и Fanqie сообщит, когда она появится.'],
    '{n} 人已订阅': ['{n} subscribed', 'подписались: {n}'],
    '订阅上架提醒': ['Notify me', 'Сообщить мне'],
    '取消订阅': ['Unsubscribe', 'Отписаться'],
    '已订阅，上架时会通知你。': ['Subscribed. You will be notified.', 'Подписка оформлена.'],
    '已取消订阅。': ['Unsubscribed.', 'Подписка отменена.'],
    '订阅失败，稍后再试。': ['Could not subscribe, try again later.', 'Не удалось подписаться, попробуйте позже.'],
    '请先登录番茄账号（设置 → 账号）': ['Sign in to Fanqie first (Settings → Account)', 'Сначала войдите в Fanqie (Настройки → Аккаунт)'],
    '求书': ['Request a book', 'Запросить книгу'],
    '番茄还没收录这本书，订阅后上架时会通知你。': ['Fanqie does not have this book yet. Subscribe to be notified when it arrives.', 'Этой книги пока нет в Fanqie. Подпишитесь, чтобы узнать о её появлении.'],
    '确定要订阅吗？这会写进你的番茄账号，和在官方 App 里订阅一样。': ['Subscribe? This is saved to your Fanqie account, the same as in the official app.', 'Подписаться? Это сохранится в вашем аккаунте Fanqie, как в официальном приложении.'],
    '订阅': ['Subscribe', 'Подписаться'],
    '我的书单': ['My book lists', 'Мои подборки'],
    '{n} 本': ['{n} books', 'книг: {n}'],
    '年度报告': ['Annual report', 'Годовой отчёт'],
    '你可能想问': ['You might ask', 'Возможно, вы спросите'],
    '看完这话推荐': ['Recommended after this chapter', 'Рекомендуем после главы'],
    '相关话题': ['Related topics', 'Похожие темы'],
    'AI 搜书': ['AI book search', 'ИИ-поиск книг'],
    '内容来自番茄 AI 搜书，仅供参考。': ['From Fanqie AI book search, for reference only.', 'Ответ ИИ-поиска Fanqie, только для справки.'],
  };
  window.FanqieI18n?.extend?.(I18N);

  const official = () => window.fanqieOfficial;
  const ui = () => official()?.ui || {};
  const t = (text) => (typeof window !== 'undefined' && window.FanqieI18n?.t?.(text)) || text;
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fill = (template, n) => t(template).replace('{n}', String(n));
  const loggedIn = () => Boolean(official()?.loggedIn?.());
  const call = async (name, params) => {
    try {
      return (await official()?.call?.(name, params)) || { ok: false };
    } catch (_) {
      return { ok: false };
    }
  };
  const appState = () => (typeof state !== 'undefined' ? state : null);
  const isLocal = (bookId) => (typeof isLocalBook === 'function' ? isLocalBook(bookId) : /^local[_:-]/.test(String(bookId)));
  const toast = (text, tone = 'info') => ui().toast?.(t(text), tone);
  const str = (value) => (value === null || value === undefined ? '' : String(value).trim());
  const confirmWrite = async (title) => {
    if (typeof window.showConfirm === 'function') {
      return window.showConfirm({ title: t(title), message: t('确定要订阅吗？这会写进你的番茄账号，和在官方 App 里订阅一样。'), confirmText: t('订阅'), tone: 'info' });
    }
    return typeof window.confirm === 'function' ? window.confirm(t('确定要订阅吗？这会写进你的番茄账号，和在官方 App 里订阅一样。')) : false;
  };

  /* ---------------- 纯函数（有测试） ---------------- */

  // 官方 NewDetailFragment：genre == UNCOPYRIGHTED_PUBLISH_GENRE_TYPE(2660) 时才是无版权书；
  // uncopyrighted_subscribe_data.can_be_subscribed 为真才给订阅入口。
  function uncopyrightedInfo(detail) {
    const d = detail && typeof detail === 'object' ? detail : {};
    const genre = str(d.genre);
    const genreType = str(d.genre_type);
    if (genre !== '2660' && genreType !== '2660') return null;
    const sub = d.uncopyrighted_subscribe_data;
    if (!sub || typeof sub !== 'object' || !sub.can_be_subscribed) return null;
    return { count: Math.max(0, Number(sub.subscribed_count) || 0), subscribed: Boolean(sub.user_has_subscribed) };
  }

  function uncopyrightedPayload(bookId, cancel) {
    return { book_id: str(bookId), is_cancel: Boolean(cancel) };
  }

  // 后端透传的 SubscribeItem -> 入口需要的字段。op_type 1 订阅、2 取消（官方 SubscribeOpType）。
  function uncoverCards(items) {
    return (Array.isArray(items) ? items : []).map((item) => {
      const id = str(item?.item_id_str || item?.item_id);
      if (!id || id === '0') return null;
      return {
        id,
        type: Number(item.item_type) || 0,
        title: str(item.item_desc || item.sub_info_title) || id,
        info: str(item.sub_info),
        count: Math.max(0, Number(item.subscribe_num) || 0),
        subscribed: Boolean(item.is_subscribed || item.has_subscribed),
      };
    }).filter(Boolean).slice(0, 3);
  }

  function uncoverPayload(card, subscribe) {
    return { item_id_str: card.id, item_type: card.type, op_type: subscribe ? 1 : 2, shark_param: '' };
  }

  // 官方 WikiData.sections：[{ id, name, content, type, data }]；只要有名字或内容的。
  function wikiSections(data) {
    const sections = data?.sections || data?.data?.sections || [];
    return (Array.isArray(sections) ? sections : [])
      .map((s) => ({ name: str(s?.name), content: str(s?.content).slice(0, 400) }))
      .filter((s) => s.name || s.content)
      .slice(0, 20);
  }

  // 官方 MGetTopicBooklistData.topic_booklist。
  function booklists(data) {
    const rows = data?.topic_booklist || [];
    return (Array.isArray(rows) ? rows : []).map((row) => {
      const info = row?.publish_booklist_info || {};
      const books = Array.isArray(row?.book_list) ? row.book_list : [];
      return {
        id: str(row?.booklist_id),
        title: str(info.title || info.booklist_title || row?.postdata?.title) || books.map((b) => str(b?.book_name)).filter(Boolean).slice(0, 2).join('、'),
        count: Math.max(Number(row?.book_count) || 0, books.length),
        books: books.map((b) => ({ id: str(b?.book_id), name: str(b?.book_name) })).filter((b) => b.name).slice(0, 6),
      };
    }).filter((row) => row.title || row.books.length).slice(0, 20);
  }

  // 官方 AnnualReportData：{ content, report_type }，content 是 JSON 字符串或文字。
  function annualReport(data) {
    const content = data?.content;
    if (!content) return null;
    if (typeof content === 'object') return content;
    try {
      const parsed = JSON.parse(content);
      return parsed && typeof parsed === 'object' ? parsed : { text: String(content) };
    } catch (_) {
      return { text: String(content) };
    }
  }

  function annualRows(report) {
    if (!report) return [];
    if (report.text) return [['', report.text.slice(0, 500)]];
    return Object.entries(report)
      .filter(([, v]) => ['string', 'number'].includes(typeof v) && str(v))
      .slice(0, 16)
      .map(([k, v]) => [k, str(v).slice(0, 120)]);
  }

  function guessQueries(data) {
    const list = data?.guess_your_query || [];
    return (Array.isArray(list) ? list : []).map(str).filter(Boolean).slice(0, 6);
  }

  // 官方 ComicItemTailRecommendData：{ rec_book_title, rec_book_data: [ApiBookInfo] }。
  function comicTail(data) {
    const books = (Array.isArray(data?.rec_book_data) ? data.rec_book_data : [])
      .map((b) => ({ id: str(b?.book_id), name: str(b?.book_name), author: str(b?.author) }))
      .filter((b) => b.id && b.name)
      .slice(0, 10);
    return books.length ? { title: str(data.rec_book_title) || t('看完这话推荐'), books } : null;
  }

  function topicSuggestions(data) {
    const list = data?.suggest_result || [];
    return (Array.isArray(list) ? list : [])
      .map((x) => ({ id: str(x?.topic_id), title: str(x?.topic_title), comments: Number(x?.comment_count) || 0 }))
      .filter((x) => x.id && x.title)
      .slice(0, 8);
  }

  /* ---------------- 详情页：无版权书订阅、人物百科、相关话题 ---------------- */

  const detailCache = new Map();
  const remember = (key, value) => {
    detailCache.set(key, value);
    if (detailCache.size > 60) detailCache.delete(detailCache.keys().next().value);
    return value;
  };

  async function detailExtras(bookId) {
    if (detailCache.has(bookId)) return detailCache.get(bookId);
    const [detail, wiki, topics] = await Promise.all([
      call('book_detail_official', { book_id: bookId }),
      call('book_wiki', { relative_id: bookId, relative_type: 1, source_type: 2 }),
      call('topic_suggest', { book_id: bookId, topic_type: 9 }),
    ]);
    return remember(bookId, {
      uncopyrighted: detail?.ok ? uncopyrightedInfo(detail.data) : null,
      wiki: wiki?.ok ? wikiSections(wiki.data) : [],
      topics: topics?.ok ? topicSuggestions(topics.data) : [],
    });
  }

  function uncopyrightedMarkup(info) {
    return `
      <section class="oc-related ot-uncopyrighted" aria-label="${esc(t('无版权书订阅'))}">
        <h3 class="oc-related-title">${esc(t('无版权书订阅'))}</h3>
        <p class="settings-hint">${esc(t('这本书暂时没有版权，订阅后上架时番茄会通知你。'))}${info.count ? ` ${esc(fill('{n} 人已订阅', info.count))}` : ''}</p>
        <div class="button-row"><button type="button" class="${info.subscribed ? 'ghost-button' : 'primary-button'}" data-ot-uncopyrighted>${esc(t(info.subscribed ? '取消订阅' : '订阅上架提醒'))}</button></div>
      </section>`;
  }

  async function toggleUncopyrighted(bookId, info, button) {
    if (!loggedIn()) {
      toast('请先登录番茄账号（设置 → 账号）', 'warning');
      return;
    }
    const cancel = info.subscribed;
    if (!cancel && !(await confirmWrite('无版权书订阅'))) return;
    button.disabled = true;
    const res = await call('uncopyrighted_subscribe', uncopyrightedPayload(bookId, cancel));
    button.disabled = false;
    if (!res?.ok) {
      toast('订阅失败，稍后再试。', 'error');
      return;
    }
    info.subscribed = !cancel;
    info.count = Math.max(0, info.count + (cancel ? -1 : 1));
    button.closest('.ot-uncopyrighted')?.replaceWith(htmlNode(uncopyrightedMarkup(info)));
    bindUncopyrighted(bookId, info);
    toast(cancel ? '已取消订阅。' : '已订阅，上架时会通知你。', 'success');
  }

  function htmlNode(markup) {
    const box = document.createElement('div');
    box.innerHTML = markup.trim();
    return box.firstElementChild;
  }

  function bindUncopyrighted(bookId, info) {
    const button = document.querySelector('#bookDetailPanel .ot-uncopyrighted [data-ot-uncopyrighted]');
    button?.addEventListener('click', (event) => {
      event.stopPropagation();
      void toggleUncopyrighted(bookId, info, button);
    });
  }

  async function decorateDetail() {
    const detail = appState()?.currentDetail;
    const shell = document.querySelector('#bookDetailPanel .detail-content-shell');
    if (!detail?.book_id || !shell || isLocal(detail.book_id) || shell.dataset.otDone === String(detail.book_id)) return;
    const bookId = String(detail.book_id);
    shell.dataset.otDone = bookId;
    const extras = await detailExtras(bookId);
    const fresh = document.querySelector('#bookDetailPanel .detail-content-shell');
    if (!fresh || String(appState()?.currentDetail?.book_id || '') !== bookId || fresh.querySelector('.ot-section')) return;
    const parts = [];
    if (extras.uncopyrighted) parts.push(uncopyrightedMarkup(extras.uncopyrighted));
    if (extras.wiki.length) {
      parts.push(`<section class="oc-related ot-wiki" aria-label="${esc(t('人物百科'))}"><h3 class="oc-related-title">${esc(t('人物百科'))}</h3>
        <dl class="oc-stats">${extras.wiki.map((s) => `<div class="rs-row"><dt>${esc(s.name)}</dt><dd>${esc(s.content)}</dd></div>`).join('')}</dl></section>`);
    }
    if (extras.topics.length) {
      parts.push(`<section class="oc-related ot-topic-suggest" aria-label="${esc(t('相关话题'))}"><h3 class="oc-related-title">${esc(t('相关话题'))}</h3>
        <ol class="oc-list">${extras.topics.map((x) => `<li class="rs-row"><span class="rs-row-name">${esc(x.title)}</span>${x.comments ? `<span class="rs-row-meta">${esc(x.comments)}</span>` : ''}</li>`).join('')}</ol></section>`);
    }
    if (!parts.length) return;
    fresh.insertAdjacentHTML('beforeend', `<div class="ot-section">${parts.join('')}</div>`);
    if (extras.uncopyrighted) bindUncopyrighted(bookId, extras.uncopyrighted);
  }

  /* ---------------- 搜索：求书 ---------------- */

  function renderSearchCards(items) {
    document.getElementById('otUncoverCards')?.remove();
    const cards = uncoverCards(items);
    const results = document.getElementById('searchResults');
    if (!cards.length || !results) return;
    const box = htmlNode(`
      <section id="otUncoverCards" class="oc-related ot-uncover" aria-label="${esc(t('求书'))}">
        <h3 class="oc-related-title">${esc(t('求书'))}</h3>
        <p class="settings-hint">${esc(t('番茄还没收录这本书，订阅后上架时会通知你。'))}</p>
        <ol class="oc-list">${cards.map((c, i) => `<li class="rs-row"><span class="rs-row-name">${esc(c.title)}${c.info ? ` · ${esc(c.info)}` : ''}</span>
          <span class="rs-row-meta">${c.count ? esc(fill('{n} 人已订阅', c.count)) : ''}</span>
          <button type="button" class="${c.subscribed ? 'ghost-button' : 'primary-button'}" data-ot-uncover="${i}">${esc(t(c.subscribed ? '取消订阅' : '订阅上架提醒'))}</button></li>`).join('')}</ol>
      </section>`);
    results.parentNode.insertBefore(box, results);
    box.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-ot-uncover]');
      if (!button) return;
      const card = cards[Number(button.dataset.otUncover)];
      if (!loggedIn()) {
        toast('请先登录番茄账号（设置 → 账号）', 'warning');
        return;
      }
      const subscribe = !card.subscribed;
      if (subscribe && !(await confirmWrite('求书'))) return;
      button.disabled = true;
      const res = await call('search_uncover_subscribe', uncoverPayload(card, subscribe));
      button.disabled = false;
      if (!res?.ok) {
        toast('订阅失败，稍后再试。', 'error');
        return;
      }
      card.subscribed = subscribe;
      button.className = subscribe ? 'ghost-button' : 'primary-button';
      button.textContent = t(subscribe ? '取消订阅' : '订阅上架提醒');
      toast(subscribe ? '已订阅，上架时会通知你。' : '已取消订阅。', 'success');
    });
  }

  /* ---------------- 阅读统计下面：书单、年度报告（要登录） ---------------- */

  async function appendStatsExtras(body) {
    if (!loggedIn() || !body || body.dataset.ocTab !== 'stats') return;
    const [lists, report] = await Promise.all([
      call('topic_booklist', { book_list_types: '5', show_update_notify: false }),
      call('annual_report', { ugc_type: 2 }),
    ]);
    if (body.dataset.ocTab !== 'stats' || body.querySelector('.ot-stats-extra')) return;
    const rows = lists?.ok ? booklists(lists.data) : [];
    const annual = report?.ok ? annualRows(annualReport(report.data)) : [];
    const parts = [];
    if (annual.length) {
      parts.push(`<section class="oc-related"><h3 class="oc-related-title">${esc(t('年度报告'))}</h3><dl class="oc-stats">${annual.map(([k, v]) => `<div class="rs-row">${k ? `<dt>${esc(k)}</dt>` : ''}<dd>${esc(v)}</dd></div>`).join('')}</dl></section>`);
    }
    if (rows.length) {
      parts.push(`<section class="oc-related"><h3 class="oc-related-title">${esc(t('我的书单'))}</h3><ol class="oc-list">${rows.map((r) => `<li><div class="rs-row"><span class="rs-row-name">${esc(r.title)}</span><span class="rs-row-meta">${esc(fill('{n} 本', r.count))}</span></div>${r.books.length ? `<p class="settings-hint">${r.books.map((b) => `《${esc(b.name)}》`).join(' ')}</p>` : ''}</li>`).join('')}</ol></section>`);
    }
    if (parts.length) body.insertAdjacentHTML('beforeend', `<div class="ot-stats-extra">${parts.join('')}</div>`);
  }

  /* ---------------- 查词：AI 词典“你可能想问” ---------------- */

  async function appendDictGuess(result, query) {
    const word = str(query?.word);
    const bookId = str(query?.bookId);
    if (!result || !word || !bookId || isLocal(bookId)) return;
    const res = await call('ai_dict_guess', {
      book_id: bookId,
      item_id: str(query.chapterId),
      query: word,
      pre_ctx: str(query.pre).slice(-20),
      post_ctx: str(query.post).slice(0, 20),
      req_id: `${Date.now()}`,
      session_id: `dict-${bookId}`,
    });
    const list = res?.ok ? guessQueries(res.data) : [];
    if (!list.length || !result.isConnected || result.querySelector('.ot-dict-guess')) return;
    result.insertAdjacentHTML('beforeend', `<section class="oc-related ot-dict-guess"><h3 class="oc-related-title">${esc(t('你可能想问'))}</h3><ul class="oc-list">${list.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></section>`);
  }

  /* ---------------- 漫画：话尾推荐（本话评论面板顶部） ---------------- */

  // 只拼 HTML，不碰 DOM：评论面板每次刷新都会整体重写 innerHTML，
  // 所以由 official.js 的 render() 把它拼在评论列表前面，刷新也不会丢。
  function comicTailHtml(tail) {
    if (!tail || !Array.isArray(tail.books) || !tail.books.length) return '';
    return `<section class="oc-related ot-comic-tail"><h3 class="oc-related-title">${esc(tail.title)}</h3><ol class="oc-list">${tail.books.map((b) => `<li class="rs-row"><span class="rs-row-name">${esc(b.name)}</span><span class="rs-row-meta">${esc(b.author)}</span></li>`).join('')}</ol></section>`;
  }

  function comicTailReadMode(current) {
    const mode = String(current?.mode || '');
    return mode.includes('page') || mode.includes('rtl') ? 2 : 1;
  }

  async function comicTailMarkup(current) {
    if (!current?.comicId || !current?.chapterId) return '';
    const res = await call('comic_item_tail', { book_id: str(current.comicId), item_id: str(current.chapterId), read_mode: comicTailReadMode(current), req_type: 1 });
    return res?.ok ? comicTailHtml(comicTail(res.data)) : '';
  }

  // AI 搜书：后端照官方做法只在登录后、官方搜索结果下发 AI 卡片时才返回内容；
  // 没登录、被拒、被撤回都不显示，也不打断普通搜索。
  function aiSearchAnswer(data) {
    if (!data || typeof data !== 'object') return null;
    const paragraphs = (Array.isArray(data.paragraphs) ? data.paragraphs : []).map((p) => String(p || '').trim()).filter(Boolean).slice(0, 20);
    const books = (Array.isArray(data.books) ? data.books : [])
      .map((b) => ({ id: str(b?.book_id), name: String(b?.book_name || '').trim(), author: String(b?.author || '').trim() }))
      .filter((b) => b.id && b.id !== '0')
      .slice(0, 10);
    if (!paragraphs.length && !books.length) return null;
    return { paragraphs, books };
  }

  function aiSearchHtml(answer) {
    if (!answer) return '';
    return `<section id="otAiSearch" class="oc-related ot-ai-search" aria-label="${esc(t('AI 搜书'))}">
      <h3 class="oc-related-title">${esc(t('AI 搜书'))}</h3>
      ${answer.paragraphs.map((p) => `<p class="ot-ai-search-text">${esc(p)}</p>`).join('')}
      ${answer.books.length ? `<ol class="oc-list">${answer.books.map((b) => `<li class="rs-row"><button type="button" class="ghost-button" data-ot-ai-book="${esc(b.id)}">${esc(b.name || b.id)}</button><span class="rs-row-meta">${esc(b.author)}</span></li>`).join('')}</ol>` : ''}
      <p class="settings-hint">${esc(t('内容来自番茄 AI 搜书，仅供参考。'))}</p>
    </section>`;
  }

  let aiSearchToken = 0;
  async function renderAiSearch(query) {
    const token = ++aiSearchToken;
    if (typeof document === 'undefined') return '';
    document.getElementById('otAiSearch')?.remove();
    const text = String(query || '').trim();
    if (!text || !loggedIn() || typeof window.api !== 'function') return '';
    let res = null;
    try {
      res = await window.api('official_ai_search', { query: text });
    } catch (error) {
      return '';
    }
    if (token !== aiSearchToken) return '';
    const html = aiSearchHtml(aiSearchAnswer(res?.data));
    const results = document.getElementById('searchResults');
    if (!html || !results) return '';
    const box = htmlNode(html);
    results.parentNode.insertBefore(box, document.getElementById('otUncoverCards') || results);
    box.addEventListener('click', (event) => {
      const button = event.target.closest('[data-ot-ai-book]');
      if (button && typeof window.loadBookDetail === 'function') void window.loadBookDetail(button.dataset.otAiBook);
    });
    return html;
  }

  function start() {
    const panel = document.getElementById('bookDetailPanel');
    if (panel && typeof MutationObserver === 'function') {
      let queued = false;
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        window.setTimeout(() => { queued = false; void decorateDetail(); }, 120);
      }).observe(panel, { childList: true, subtree: false });
    }
  }

  const api = {
    renderSearchCards, renderAiSearch, appendStatsExtras, appendDictGuess, comicTailMarkup, decorateDetail,
    _internals: { uncopyrightedInfo, uncopyrightedPayload, uncoverCards, uncoverPayload, wikiSections, booklists, annualReport, annualRows, guessQueries, comicTail, comicTailHtml, comicTailReadMode, topicSuggestions, aiSearchAnswer, aiSearchHtml },
  };
  window.fanqieOfficialTail = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined' && document.addEventListener) {
    const boot = () => window.setTimeout(start, 0);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})();
