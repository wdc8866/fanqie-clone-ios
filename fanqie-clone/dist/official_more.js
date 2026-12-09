// 对照官方客户端补上的第七批功能（接口都在 client/official.rs 的白名单里，都是只读、不用登录）：
//   - 互动短剧：有剧情图（interactive/series）的剧，每集看完弹出官方的选项，按选择跳到对应的一集；
//     走到结局可以重新开始。选择记录只存在本机。
//   - 详情页“书圈”：这本书的话题（ugc/topic/list），点开看话题下的帖子（novel_comment/topic）。
//   - 听书弹幕：用番茄 AI 音色听书时（系统朗读、真人有声书不显示），听书面板里按播放时间滚动显示官方听书弹幕。
// 没有数据或接口失败时安静退回，不弹错、不影响原来的功能。
(() => {
  const I18N = {
    '互动剧': ['Interactive', 'Интерактив'],
    '你会如何选择？': ['What will you choose?', 'Что выберете?'],
    '重新开始': ['Start over', 'Начать сначала'],
    '回到上一个选择': ['Back to last choice', 'К прошлому выбору'],
    '结局': ['Ending', 'Концовка'],
    '这是一部互动剧：每集看完会让你选择剧情走向。': ['Interactive drama: you choose the plot after each episode.', 'Интерактив: после каждой серии вы выбираете сюжет.'],
    '这一集不在剧集列表里': ['This episode is not in the list', 'Этой серии нет в списке'],
    '书圈': ['Book circle', 'Клуб книги'],
    '{n} 个帖子': ['{n} posts', 'постов: {n}'],
    '加载更多': ['Load more', 'Ещё'],
    '这个话题还没有帖子。': ['No posts in this topic yet.', 'В этой теме пока нет постов.'],
    '听书弹幕': ['Listening comments', 'Комментарии при прослушивании'],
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
  const appState = () => (typeof state !== 'undefined' ? state : null);
  const isLocal = (bookId) => (typeof isLocalBook === 'function' ? isLocalBook(bookId) : /^local[_:-]/.test(String(bookId)));

  /* ---------------- 互动短剧 ---------------- */

  // 官方剧情图 -> { title, start, nodes: Map(vid -> { title, chapter, prompt, choices[] }) }。
  // 实测《诡舍AI真人互动剧》：47 章 115 个视频；选项的 ending_type 0 是继续，1 是坏结局，2 是好结局。
  function interactiveGraph(data) {
    const chapters = Array.isArray(data?.interactive_chapter_list) ? data.interactive_chapter_list : [];
    const nodes = new Map();
    let start = '';
    for (const chapter of chapters) {
      for (const video of Array.isArray(chapter?.interactive_video_list) ? chapter.interactive_video_list : []) {
        const vid = String(video?.vid ?? '').trim();
        if (!vid || vid === '0') continue;
        if (!start) start = vid;
        const points = video.interactive_points && typeof video.interactive_points === 'object' ? Object.values(video.interactive_points) : [];
        const point = points.find((p) => Array.isArray(p?.interactive_choice) && p.interactive_choice.length) || null;
        nodes.set(vid, {
          vid,
          title: String(video.title || ''),
          chapter: String(chapter.title || ''),
          prompt: String(point?.choice_desc || ''),
          choices: (point?.interactive_choice || []).map((c) => ({
            text: String(c?.content || '').trim(),
            vid: String(c?.vid ?? '').trim(),
            ending: Number(c?.ending_type || 0),
            ad: Boolean(c?.need_ad_play),
          })).filter((c) => c.text),
        });
      }
    }
    if (!nodes.size) return null;
    return { title: String(data?.title || ''), start, nodes };
  }

  const INTERACTIVE_KEY = (dramaId) => `fanqie.drama.interactive.${dramaId}`;
  function loadPath(dramaId) {
    try {
      const list = JSON.parse(window.localStorage.getItem(INTERACTIVE_KEY(dramaId)) || '[]');
      return Array.isArray(list) ? list.map(String).slice(-200) : [];
    } catch (_) {
      return [];
    }
  }
  function savePath(dramaId, path) {
    try { window.localStorage.setItem(INTERACTIVE_KEY(dramaId), JSON.stringify(path.slice(-200))); } catch (_) { /* 存不下就算了 */ }
  }

  // 选了一个选项后要做什么：播下一个 vid，或者（结局、没有下一集时）停下。
  function choiceTarget(graph, choice) {
    if (!choice) return { action: 'none' };
    if (choice.vid && choice.vid !== '0') return { action: 'play', vid: choice.vid, ending: choice.ending };
    return { action: choice.ending ? 'ending' : 'none', ending: choice.ending };
  }

  const interactive = { ctx: null, graph: null, path: [], token: 0, box: null };

  function closeChoiceBox() {
    interactive.box?.remove();
    interactive.box = null;
  }

  function play(vid) {
    closeChoiceBox();
    const ok = interactive.ctx?.playById?.(vid);
    if (!ok) ui().toast?.('这一集不在剧集列表里', 'warning');
    return ok;
  }

  function showChoices(node) {
    closeChoiceBox();
    const host = interactive.ctx?.overlay;
    if (!host || !node) return false;
    const box = document.createElement('div');
    box.className = 'drama-interactive-box';
    box.setAttribute('role', 'dialog');
    const canBack = interactive.path.length > 1;
    box.innerHTML = `
      <p class="drama-interactive-prompt">${esc(node.prompt || t('你会如何选择？'))}</p>
      <div class="drama-interactive-choices">${node.choices.map((c, i) => `
        <button type="button" class="primary-button" data-di-choice="${i}">${esc(c.text)}${c.ending ? ` <small>（${esc(t('结局'))}）</small>` : ''}</button>`).join('')}
      </div>
      <div class="drama-interactive-tools">
        ${canBack ? `<button type="button" class="ghost-button" data-di-back>${esc(t('回到上一个选择'))}</button>` : ''}
        <button type="button" class="ghost-button" data-di-restart>${esc(t('重新开始'))}</button>
      </div>`;
    box.addEventListener('click', (event) => {
      event.stopPropagation();
      const choiceButton = event.target.closest('[data-di-choice]');
      if (choiceButton) {
        const choice = node.choices[Number(choiceButton.dataset.diChoice)];
        const target = choiceTarget(interactive.graph, choice);
        if (target.action === 'play') {
          interactive.path.push(target.vid);
          savePath(interactive.ctx.dramaId, interactive.path);
          play(target.vid);
        } else {
          closeChoiceBox();
        }
        return;
      }
      if (event.target.closest('[data-di-back]')) {
        interactive.path.pop();
        const prev = interactive.path[interactive.path.length - 1];
        savePath(interactive.ctx.dramaId, interactive.path);
        if (prev) play(prev);
        return;
      }
      if (event.target.closest('[data-di-restart]')) {
        interactive.path = [interactive.graph.start];
        savePath(interactive.ctx.dramaId, interactive.path);
        play(interactive.graph.start);
      }
    });
    host.appendChild(box);
    interactive.box = box;
    box.querySelector('[data-di-choice]')?.focus?.();
    return true;
  }

  const graphCache = new Map();
  async function attach(ctx) {
    detach();
    if (!ctx?.dramaId) return;
    interactive.ctx = ctx;
    const token = ++interactive.token;
    let graph = graphCache.get(ctx.dramaId);
    if (graph === undefined) {
      const res = await call('interactive_series', { series_id: ctx.dramaId });
      graph = res?.ok ? interactiveGraph(res.data) : null;
      graphCache.set(ctx.dramaId, graph);
    }
    if (token !== interactive.token || !graph) return;
    interactive.graph = graph;
    interactive.path = loadPath(ctx.dramaId);
    if (!interactive.path.length) interactive.path = [graph.start];
    ctx.overlay?.classList.add('is-interactive');
    ui().toast?.('这是一部互动剧：每集看完会让你选择剧情走向。', 'info');
  }

  function detach() {
    interactive.token += 1;
    closeChoiceBox();
    interactive.ctx?.overlay?.classList.remove('is-interactive');
    interactive.ctx = null;
    interactive.graph = null;
    interactive.path = [];
  }

  // 播放器一集播完时调用：这一集有选项就弹出来并返回 true（播放器不再自动播下一集）。
  function onEnded(vid) {
    const node = interactive.graph?.nodes.get(String(vid || ''));
    if (!node || !node.choices.length) return false;
    if (interactive.path[interactive.path.length - 1] !== node.vid) {
      interactive.path.push(node.vid);
      savePath(interactive.ctx.dramaId, interactive.path);
    }
    return showChoices(node);
  }

  window.fanqieDramaInteractive = { attach, detach, onEnded };

  /* ---------------- 详情页“书圈” ---------------- */

  function topicRows(data) {
    const list = Array.isArray(data?.topic) ? data.topic : (Array.isArray(data?.topic_list) ? data.topic_list : []);
    return list.map((x) => ({
      id: String(x?.topic_id || ''),
      title: String(x?.topic_title || x?.tag_topic_tag || '').trim(),
      content: String(x?.pure_content || '').trim(),
      count: Number(x?.comment_count || 0),
      visits: Number(x?.visit_count || 0),
    })).filter((x) => x.id && (x.title || x.content));
  }

  function topicPosts(data) {
    const list = Array.isArray(data?.comment) ? data.comment : [];
    return {
      posts: list.map((c) => ({
        id: String(c?.comment_id || ''),
        user: String(c?.user_info?.user_name || ''),
        text: String(c?.text || '').trim(),
        likes: Number(c?.digg_count || 0),
        time: Number(c?.create_timestamp || 0),
      })).filter((p) => p.text),
      hasMore: Boolean(data?.has_more),
      next: Number(data?.next_offset || 0),
    };
  }

  const day = (sec) => {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  function postsMarkup(posts) {
    return posts.map((p) => `
      <li class="oc-comment"><span class="rs-row-meta">${esc([p.user, day(p.time), p.likes ? `赞 ${p.likes}` : ''].filter(Boolean).join(' · '))}</span><p>${esc(p.text)}</p></li>`).join('');
  }

  async function openTopic(bookId, topic, trigger) {
    const { open, loading } = ui();
    if (!open) return;
    const body = open(topic.title || t('书圈'), loading?.() || '', trigger);
    let offset = 0;
    const loadPage = async () => {
      const res = await call('topic_comments', { book_id: bookId, forum_book_id: bookId, topic_id: topic.id, offset, count: 20, service_id: 6 });
      return res?.ok ? topicPosts(res.data) : { posts: [], hasMore: false, next: 0 };
    };
    const first = await loadPage();
    const head = topic.content && topic.content !== topic.title ? `<p class="oc-author-speak">${esc(topic.content)}</p>` : '';
    if (!first.posts.length) {
      body.innerHTML = `${head}<p class="settings-hint oc-empty">${esc(t('这个话题还没有帖子。'))}</p>`;
      return;
    }
    body.innerHTML = `${head}<ol class="oc-list" data-om-posts>${postsMarkup(first.posts)}</ol>${first.hasMore ? `<button type="button" class="ghost-button" data-om-more>${esc(t('加载更多'))}</button>` : ''}`;
    offset = first.next;
    body.onclick = async (event) => {
      const more = event.target.closest('[data-om-more]');
      if (!more) return;
      more.disabled = true;
      const page = await loadPage();
      body.querySelector('[data-om-posts]')?.insertAdjacentHTML('beforeend', postsMarkup(page.posts));
      offset = page.next;
      if (page.hasMore && page.posts.length) more.disabled = false;
      else more.remove();
    };
  }

  const topicCache = new Map();
  async function decorateDetail() {
    const detail = appState()?.currentDetail;
    const shell = document.querySelector('#bookDetailPanel .detail-content-shell');
    if (!detail?.book_id || !shell || isLocal(detail.book_id)) return;
    const bookId = String(detail.book_id);
    if (shell.querySelector('.om-topics')) return;
    let rows = topicCache.get(bookId);
    if (!rows) {
      const res = await call('topic_list', { forum_book_id: bookId, relative_id: bookId, relative_type: 1, offset: 0, count: 10 });
      rows = res?.ok ? topicRows(res.data) : [];
      topicCache.set(bookId, rows);
      if (topicCache.size > 40) topicCache.delete(topicCache.keys().next().value);
    }
    if (!rows.length || String(appState()?.currentDetail?.book_id || '') !== bookId) return;
    const fresh = document.querySelector('#bookDetailPanel .detail-content-shell');
    if (!fresh || fresh.querySelector('.om-topics')) return;
    fresh.insertAdjacentHTML('beforeend', `
      <section class="oc-related om-topics" aria-label="${esc(t('书圈'))}">
        <h3 class="oc-related-title">${esc(t('书圈'))}</h3>
        <ol class="oc-list">${rows.slice(0, 10).map((r, i) => `
          <li><button type="button" class="oc-search-hit" data-om-topic="${i}"><strong>${esc(r.title || r.content.slice(0, 30))}</strong>
            <span class="rs-row-meta">${esc(fill('{n} 个帖子', r.count))}</span></button></li>`).join('')}
        </ol>
      </section>`);
    fresh.querySelector('.om-topics').addEventListener('click', (event) => {
      const button = event.target.closest('[data-om-topic]');
      if (!button) return;
      event.stopPropagation();
      void openTopic(bookId, rows[Number(button.dataset.omTopic)], button);
    });
  }

  /* ---------------- 听书弹幕 ---------------- */

  const DANMAKU_PREF = 'fanqie.listen.danmaku';
  const danmakuOn = () => {
    try { return window.localStorage.getItem(DANMAKU_PREF) !== '0'; } catch (_) { return true; }
  };

  // 官方 ugc/audio/item/danmaku 一次返回一个时间窗口（实测 20 秒、最多 99 条），
  // offset_time 是毫秒；next_start_time 是下一个窗口的起点。
  function danmakuWindow(data) {
    const list = Array.isArray(data?.comments) ? data.comments : [];
    return {
      items: list.map((c) => ({ at: Number(c?.offset_time || 0), text: String(c?.text || '').trim(), id: String(c?.comment_id || '') }))
        .filter((c) => c.text && Number.isFinite(c.at))
        .sort((a, b) => a.at - b.at),
      end: Number(data?.cur_end_time || 0),
      next: Number(data?.next_start_time || 0),
      hasMore: Boolean(data?.has_more),
    };
  }

  // 最近播过的几条：时间在 (now - span, now] 里的。
  function danmakuAround(items, nowMs, span = 8000, limit = 3) {
    return items.filter((c) => c.at <= nowMs && c.at > nowMs - span).slice(-limit);
  }

  const dm = { key: '', items: [], fetchedTo: -1, next: 0, hasMore: true, busy: false, box: null, wasHidden: false };

  async function danmakuTick() {
    // #495：锁屏、切到后台时弹幕没人看，不取也不画。以前照样每秒重写一次、每 20 秒联网取一批，
    // 小米 HyperOS 熄屏时 CPU 用多了会把应用结束。
    if (document.visibilityState === 'hidden') {
      dm.wasHidden = true;
      return;
    }
    const listen = window.FanqieListen;
    const session = listen?.session;
    if (!dm.box || !dm.box.isConnected) {
      dm.box = null;
      installListenDanmaku();
    }
    const box = dm.box;
    if (!box) return;
    const chapter = session?.chapters?.[session.index];
    const show = session?.active && session.source === 'audio' && danmakuOn() && chapter?.item_id && !isLocal(session.bookId);
    if (!show) {
      box.hidden = true;
      return;
    }
    const key = `${session.bookId}:${chapter.item_id}`;
    if (key !== dm.key) Object.assign(dm, { key, items: [], fetchedTo: -1, next: 0, hasMore: true });
    const now = Number(listen.currentTimeMs?.() || 0);
    if (dm.wasHidden) {
      // 后台时音频往前走了一大截：从现在的位置重新取，不从上次的窗口一批批往后追。
      dm.wasHidden = false;
      if (!dm.busy && now - 20000 > dm.fetchedTo) Object.assign(dm, { items: [], fetchedTo: -1, next: 0, hasMore: true });
    }
    if (!dm.busy && dm.hasMore && now + 5000 > dm.fetchedTo) {
      dm.busy = true;
      const start = dm.fetchedTo < 0 ? Math.max(0, now - 1000) : dm.next;
      const res = await call('audio_danmaku', { book_id: session.bookId, item_id: chapter.item_id, start_time: start, total_time: 600000 });
      dm.busy = false;
      if (key !== dm.key) return;
      if (res?.ok) {
        const w = danmakuWindow(res.data);
        const seen = new Set(dm.items.map((c) => c.id));
        dm.items = dm.items.concat(w.items.filter((c) => !seen.has(c.id))).sort((a, b) => a.at - b.at).slice(-600);
        dm.fetchedTo = Math.max(w.end, start + 1);
        dm.next = w.next || w.end || start + 20000;
        dm.hasMore = w.hasMore;
      } else {
        dm.hasMore = false;
      }
    }
    const lines = danmakuAround(dm.items, now);
    box.hidden = !lines.length;
    box.innerHTML = lines.map((c) => `<span>${esc(c.text)}</span>`).join('');
  }

  function installListenDanmaku() {
    const panel = document.getElementById('listenPanel');
    if (!panel) return false;
    if (panel.querySelector('[data-om-danmaku]')) {
      dm.box = panel.querySelector('.listen-danmaku');
      return true;
    }
    const status = panel.querySelector('.listen-panel-status');
    const box = document.createElement('div');
    box.className = 'listen-danmaku';
    box.setAttribute('aria-live', 'off');
    box.hidden = true;
    status?.after(box);
    dm.box = box;
    const label = document.createElement('label');
    label.className = 'listen-field listen-check';
    label.innerHTML = `<input type="checkbox" data-om-danmaku><span>${esc(t('听书弹幕'))}</span>`;
    const input = label.querySelector('input');
    input.checked = danmakuOn();
    input.addEventListener('change', () => {
      try { window.localStorage.setItem(DANMAKU_PREF, input.checked ? '1' : '0'); } catch (_) { /* 忽略 */ }
      void danmakuTick();
    });
    const prefetch = panel.querySelector('[data-listen="prefetch"]')?.closest('label');
    (prefetch || panel.querySelector('.listen-stop'))?.after(label);
    return true;
  }

  function start() {
    // 听书面板是第一次听书时才建的，所以每秒检查一次（没在听书时什么都不做）。
    window.setInterval(() => { void danmakuTick(); }, 1000);
    const panel = document.getElementById('bookDetailPanel');
    if (panel && typeof MutationObserver === 'function') {
      let queued = false;
      new MutationObserver(() => {
        if (queued) return;
        queued = true;
        window.setTimeout(() => { queued = false; void decorateDetail(); }, 80);
      }).observe(panel, { childList: true, subtree: false });
    }
  }

  const api = {
    attach, detach, onEnded,
    _internals: { interactiveGraph, choiceTarget, topicRows, topicPosts, danmakuWindow, danmakuAround },
  };
  window.fanqieOfficialMore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined' && document.addEventListener) {
    const boot = () => window.setTimeout(start, 0);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})();
