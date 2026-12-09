// 【短剧离线下载队列】“下载全部”把整部剧放进队列，一集一集在后台下。
// - 可以暂停、继续、重试失败的集、移出队列。暂停时正在下的那一集会下完再停。
// - 队列存在本机（localStorage），关掉应用再打开还在；没下完的剧先标成“已暂停”，
//   点“继续”从没下完的集接着下（后端遇到已经存在的文件直接跳过）。
// - 下好的集后端会登记，应用里播放时优先读本地文件，不联网、不要登录。
// - 下载要登录：遇到“未登录”一类错误时整部剧暂停，说清楚原因，不再一集集地失败下去。
(function () {
  'use strict';

  const KEY = 'fanqie.dramaQueue.v1';
  const MAX_JOBS = 50;
  const t = (text) => (typeof window !== 'undefined' && window.FanqieI18n?.t?.(text)) || text;
  const fill = (template, values) => Object.entries(values).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), t(template));
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  /* ---------------- 纯逻辑（测试里直接调） ---------------- */

  function normalizeEpisode(raw) {
    const id = String(raw?.id ?? '').trim();
    if (!/^[0-9A-Za-z]{1,64}$/.test(id)) return null;
    const status = ['pending', 'done', 'failed'].includes(raw?.status) ? raw.status : 'pending';
    return { id, index: Math.max(0, Number(raw?.index) || 0), status, error: status === 'failed' ? String(raw?.error || '').slice(0, 200) : '' };
  }

  function normalizeJob(raw) {
    const id = String(raw?.id ?? '').trim();
    const saveDir = String(raw?.saveDir ?? '').trim();
    if (!/^[0-9A-Za-z]{1,64}$/.test(id) || !saveDir) return null;
    const seen = new Set();
    const episodes = (Array.isArray(raw?.episodes) ? raw.episodes : [])
      .map(normalizeEpisode)
      .filter((ep) => ep && !seen.has(ep.id) && seen.add(ep.id));
    if (!episodes.length) return null;
    return {
      id,
      title: String(raw?.title || '').trim().slice(0, 120) || t('短剧'),
      saveDir,
      paused: Boolean(raw?.paused),
      error: String(raw?.error || '').slice(0, 200),
      episodes,
    };
  }

  // 从本机读回来的队列：没下完的剧一律先暂停，等用户点“继续”。
  function restore(text) {
    let parsed = null;
    try { parsed = JSON.parse(text || 'null'); } catch (_) { parsed = null; }
    const jobs = (Array.isArray(parsed?.jobs) ? parsed.jobs : []).map(normalizeJob).filter(Boolean).slice(0, MAX_JOBS);
    for (const job of jobs) {
      if (job.episodes.some((ep) => ep.status === 'pending')) job.paused = true;
    }
    return jobs;
  }

  // 加入队列：同一部剧合并，已经下好的集保持“已下载”，失败的集重新排队。
  function mergeJob(jobs, incoming) {
    const job = normalizeJob(incoming);
    if (!job) return { jobs, job: null };
    job.paused = false;
    job.error = '';
    const existing = jobs.find((item) => item.id === job.id);
    if (!existing) {
      const next = jobs.concat([job]);
      return { jobs: next.slice(Math.max(0, next.length - MAX_JOBS)), job };
    }
    const old = new Map(existing.episodes.map((ep) => [ep.id, ep]));
    existing.episodes = job.episodes.map((ep) => (old.get(ep.id)?.status === 'done' ? old.get(ep.id) : ep));
    existing.saveDir = job.saveDir;
    existing.title = job.title;
    existing.paused = false;
    existing.error = '';
    return { jobs, job: existing };
  }

  function nextTask(jobs) {
    for (const job of jobs) {
      if (job.paused) continue;
      const episode = job.episodes.find((ep) => ep.status === 'pending');
      if (episode) return { job, episode };
    }
    return null;
  }

  function counts(job) {
    const out = { total: job.episodes.length, done: 0, failed: 0, pending: 0 };
    for (const ep of job.episodes) out[ep.status] += 1;
    return out;
  }

  // #470/#505：上游明确拒绝或返回空响应时，整部剧暂停，避免逐集重复请求。
  // 空响应只证明没有拿到播放地址，不据此认定是风控。
  function isNonRetryablePlaybackError(message) {
    return /番茄的风控|空响应/.test(String(message || ''));
  }

  // 播放接口明确拒绝或回空时，暂停当前剧和其它待处理的剧。
  function pauseForPlaybackError(jobs, current, text) {
    for (const other of jobs) {
      if (other === current || counts(other).pending) {
        other.paused = true;
        other.error = text;
      }
    }
  }

  // 让整部剧暂停的错误：登录类错误和风控。
  function isLoginError(message) {
    return isNonRetryablePlaybackError(message) || /登录|登陆|session|cookie|login/i.test(String(message || ''));
  }

  // 整部剧暂停时显示的话。风控和“登录已失效”原样显示后端的话，
  // 别让已经登录的人“先登录”。
  function loginPauseText(message) {
    const text = String(message || '');
    return isNonRetryablePlaybackError(text) || /登录已失效/.test(text)
      ? t(text)
      : t('下载短剧要先登录番茄账号（设置 → 账号），登录后点“继续”。');
  }

  function jobState(job, runningId) {
    const c = counts(job);
    if (runningId === job.id) return 'running';
    if (!c.pending) return c.failed ? 'failed' : 'done';
    return job.paused ? 'paused' : 'waiting';
  }

  /* ---------------- 队列本身 ---------------- */

  const state = { jobs: [], running: false, currentJob: '', currentEpisode: '', bodyOpen: false };

  function storage() {
    try { return window.localStorage; } catch (_) { return null; }
  }

  function save() {
    try { storage()?.setItem(KEY, JSON.stringify({ jobs: state.jobs })); } catch (_) { /* 存不下就只在内存里 */ }
  }

  function load() {
    state.jobs = restore(storage()?.getItem(KEY));
  }

  function toast(text, kind) {
    window.showToast?.(t(text), kind || 'info');
  }

  function notifyDownloaded(dramaId, itemId) {
    try {
      window.dispatchEvent(new CustomEvent('fanqie:drama-offline-changed', { detail: { dramaId, itemId } }));
    } catch (_) { /* 老内核没有 CustomEvent 就不通知 */ }
  }

  async function pump() {
    if (state.running) return;
    state.running = true;
    try {
      for (;;) {
        const task = nextTask(state.jobs);
        if (!task) break;
        const { job, episode } = task;
        state.currentJob = job.id;
        state.currentEpisode = episode.id;
        render();
        try {
          await window.api('drama_download', {
            drama_id: job.id,
            item_id: episode.id,
            index: episode.index,
            save_dir: job.saveDir,
            overwrite_existing: false,
          });
          episode.status = 'done';
          episode.error = '';
          notifyDownloaded(job.id, episode.id);
        } catch (error) {
          const message = window.userErrorText ? window.userErrorText(error, '下载失败') : String(error?.message || error || '下载失败');
          if (isNonRetryablePlaybackError(message)) {
            // 番茄风控：继续请求只会越来越被限制。队列里所有没下完的剧都暂停，
            // 这一集留在队列里，等用户过一段时间再点“继续”。
            const text = loginPauseText(message);
            pauseForPlaybackError(state.jobs, job, text);
            toast(text, 'error');
          } else if (isLoginError(message)) {
            // 没登录时后面的集也一样会失败：整部暂停，这一集留在队列里。
            job.paused = true;
            job.error = loginPauseText(message);
            toast(job.error, 'error');
          } else {
            episode.status = 'failed';
            episode.error = message.slice(0, 200);
          }
        }
        // 下载时被移出队列的剧，结果不再写回去。
        if (!state.jobs.includes(job)) continue;
        if (!counts(job).pending && !job.paused) {
          const c = counts(job);
          toast(fill(c.failed ? '《{title}》下载完成：{done}/{total}，失败 {failed}' : '《{title}》下载完成：{done}/{total}', { title: job.title, done: c.done, total: c.total, failed: c.failed }), c.failed ? 'error' : 'success');
        }
        save();
      }
    } finally {
      state.running = false;
      state.currentJob = '';
      state.currentEpisode = '';
      save();
      render();
    }
  }

  function find(id) {
    return state.jobs.find((job) => job.id === String(id || ''));
  }

  function enqueue(input) {
    const merged = mergeJob(state.jobs, input);
    state.jobs = merged.jobs;
    if (!merged.job) return null;
    save();
    const c = counts(merged.job);
    toast(fill(c.pending ? '《{title}》已加入下载队列：{n} 集' : '《{title}》已经全部下载过了', { title: merged.job.title, n: c.pending }), 'success');
    render();
    void pump();
    return merged.job;
  }

  function pause(id) {
    const job = find(id);
    if (!job) return;
    job.paused = true;
    save();
    render();
  }

  function resume(id) {
    const job = find(id);
    if (!job) return;
    job.paused = false;
    job.error = '';
    save();
    render();
    void pump();
  }

  function retry(id) {
    const job = find(id);
    if (!job) return;
    for (const ep of job.episodes) if (ep.status === 'failed') { ep.status = 'pending'; ep.error = ''; }
    resume(id);
  }

  function remove(id) {
    state.jobs = state.jobs.filter((job) => job.id !== String(id || ''));
    save();
    render();
  }

  function clearFinished() {
    state.jobs = state.jobs.filter((job) => counts(job).pending);
    save();
    render();
  }

  /* ---------------- 界面 ---------------- */

  const STATE_TEXT = { running: '下载中', waiting: '排队中', paused: '已暂停', done: '已完成', failed: '有失败' };

  function markup() {
    return `<div data-dq-root>${innerMarkup()}</div>`;
  }

  function innerMarkup() {
    if (!state.jobs.length) {
      return `<p class="settings-hint oc-empty">${esc(t('下载队列是空的。在短剧详情页点“下载全部”，整部剧会放进这里一集一集下。'))}</p>`;
    }
    const rows = state.jobs.map((job) => {
      const c = counts(job);
      const st = jobState(job, state.currentJob);
      const current = st === 'running' ? job.episodes.find((ep) => ep.id === state.currentEpisode) : null;
      const meta = [
        t(STATE_TEXT[st]),
        `${c.done}/${c.total}`,
        c.failed ? fill('失败 {n}', { n: c.failed }) : '',
        current ? fill('正在下第 {n} 集', { n: current.index }) : '',
      ].filter(Boolean).join(' · ');
      const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
      const buttons = [];
      if (c.pending && !job.paused) buttons.push(`<button type="button" class="ghost-button" data-dq-pause="${esc(job.id)}">${esc(t('暂停'))}</button>`);
      if (c.pending && job.paused) buttons.push(`<button type="button" class="primary-button" data-dq-resume="${esc(job.id)}">${esc(t('继续'))}</button>`);
      if (c.failed) buttons.push(`<button type="button" class="ghost-button" data-dq-retry="${esc(job.id)}">${esc(t('重试失败的集'))}</button>`);
      buttons.push(`<button type="button" class="ghost-button" data-dq-remove="${esc(job.id)}">${esc(t('移出队列'))}</button>`);
      return `
        <li class="rs-row oc-row dq-row" data-dq-job="${esc(job.id)}">
          <div class="dq-main">
            <strong>${esc(job.title)}</strong>
            <span class="rs-row-meta">${esc(meta)}</span>
            <div class="dq-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
            ${job.error ? `<span class="rs-row-meta dq-error">${esc(job.error)}</span>` : ''}
            <span class="rs-row-meta dq-dir">${esc(job.saveDir)}</span>
          </div>
          <div class="button-row dq-actions">${buttons.join('')}</div>
        </li>`;
    }).join('');
    const finished = state.jobs.some((job) => !counts(job).pending);
    return `
      <p class="settings-hint">${esc(t('一次下一集。关掉应用后队列还在，再点“继续”从没下完的集接着下。下好的集在应用里播放时直接读本地文件。'))}</p>
      <ol class="rs-list oc-list dq-list">${rows}</ol>
      ${finished ? `<div class="button-row"><button type="button" class="ghost-button" data-dq-clear>${esc(t('清除已完成'))}</button></div>` : ''}`;
  }

  let body = null;

  function render() {
    const ui = window.fanqieOfficial?.ui;
    // 同一个对话框也给书签、书圈等面板用：只有队列还开着时才重画。
    const root = body && ui?.isOpen?.() ? body.querySelector('[data-dq-root]') : null;
    if (!root) {
      body = null;
      return;
    }
    root.innerHTML = innerMarkup();
  }

  function open(trigger) {
    const ui = window.fanqieOfficial?.ui;
    if (!ui?.open) return;
    body = ui.open(t('下载队列'), markup(), trigger);
    if (!body || body.dataset.dqBound === '1') return;
    body.dataset.dqBound = '1';
    body.addEventListener('click', (event) => {
      if (!event.target.closest('[data-dq-root]')) return;
      const pick = (attr) => event.target.closest(`[${attr}]`)?.getAttribute(attr);
      let id;
      if ((id = pick('data-dq-pause'))) pause(id);
      else if ((id = pick('data-dq-resume'))) resume(id);
      else if ((id = pick('data-dq-retry'))) retry(id);
      else if ((id = pick('data-dq-remove'))) remove(id);
      else if (event.target.closest('[data-dq-clear]')) clearFinished();
    });
  }

  function init() {
    load();
    const waiting = state.jobs.filter((job) => counts(job).pending).length;
    if (waiting) {
      save();
      setTimeout(() => toast(fill('有 {n} 部短剧没下完，在短剧详情页的“下载队列”里点“继续”接着下。', { n: waiting }), 'info'), 1500);
    }
  }

  const api = { enqueue, open, pause, resume, retry, remove, clearFinished, jobs: () => state.jobs };
  if (typeof window !== 'undefined') {
    window.fanqieDramaQueue = api;
    if (typeof document !== 'undefined' && document.addEventListener) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
      else init();
    }
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { _internals: { normalizeJob, restore, mergeJob, nextTask, counts, isLoginError, isNonRetryablePlaybackError, pauseForPlaybackError, loginPauseText, jobState } };
  }
})();
