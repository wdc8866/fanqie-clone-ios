/*
 * 听书：真人/AI 音色（后端 audio_* 命令）和系统朗读（Web Speech，Android 走原生 TTS）。
 *
 * 交互思路参考 fqapp 的听书页和 Legado 的朗读服务，代码按本项目结构从头写。
 * 依赖 app.js 的全局：api、state、loadReaderChapter、fetchReaderChapterResult、
 * chapterParagraphEntries、isLocalBook、showToast；都用 typeof 判断，缺了只降级。
 * 纯函数在 Node 里通过 module.exports 暴露给 tests/test_listen.js。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) {
    root.FanqieListen = api;
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', () => api.mount(), { once: true });
    } else {
      api.mount();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis, (root) => {
  'use strict';

  const PREFS_KEY = 'fanqie.listen.prefs';
  const PROGRESS_KEY = 'fanqie.listen.progress';
  // #478：每本书上次取到的音色列表。断网时 audio_tones 取不到，靠它接着用有声书音频
  // （下载过的章节后端直接读本地文件），不再退回系统朗读。每条几 KB，最多留 200 本。
  const TONES_KEY = 'fanqie.listen.tones';
  const TONES_LIMIT = 200;
  // #479：听书目录一次最多画这么多行，章节很多时按当前章前后截一段，其余靠跳转输入。
  const TOC_WINDOW = 400;
  // 以前只留最近 50 本，书架大的用户老书的听书进度会被挤掉。每条不到 200 字节，
  // 2000 本也只占约 400 KB，只当防止无限增长的保险。
  const PROGRESS_LIMIT = 2000;
  // #413：播放音频时隔多久记一次进度，应用被直接划掉也只丢这么一点。
  const PROGRESS_SAVE_MS = 10000;
  const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const SLEEP_OPTIONS = ['off', 'min:15', 'min:30', 'min:45', 'min:60', 'min:90', 'ch:1', 'ch:2', 'ch:3', 'ch:5'];
  const MAX_SENTENCE = 160;
  const PREFETCH_CHAPTERS = 1;
  // 上一章、当前章、下一章，再多留一章给来回切。#485 起按最近用过的顺序淘汰。
  const AUDIO_CACHE_ENTRIES = 4;
  // #485：正在放时音频自己出错，同一章这么久之内只自动重新装一次，再出错就停下等用户点播放。
  const AUDIO_ERROR_RETRY_MS = 60000;
  /** #495：系统播放器连着出错这么多次（中间没放出来过）就退回 WebView 播放。 */
  const NATIVE_AUDIO_MAX_FAILURES = 2;
  // #485：取一章音频最多等这么久。后端单次请求 120 秒超时，这里再留一点余量；超时按取不到处理，
  // 并从缓存里拿掉，下次点播放重新取，不会一直卡在“正在加载”。
  const AUDIO_FETCH_TIMEOUT_MS = 150000;
  // 系统朗读一句最多等这么多轮 wait（原生端每轮最多 30 秒），超过按出错处理。
  const NATIVE_WAIT_MAX_ROUNDS = 20;
  // Issue #467：自动跟随翻页一次最多连翻几页（一句话跨好几页的情况很少，防止死循环）。
  const FOLLOW_MAX_PAGE_TURNS = 8;
  // 用户翻页后等这么久没再翻，才按新的一页重新起读；跨章时最多等新章加载这么久。
  const READER_NAV_SETTLE_MS = 300;
  const READER_NAV_WAIT_MS = 20000;
  // 正文给播放条让位时，在播放条上面再多留的一点空。
  const READER_RESERVE_GAP = 6;
  // 有声书下载（参考 #406）：设置 → 阅读 → 听书里的开关，只存在本机。2026-11 起默认打开：
  // 只是在听书面板里多一块“下载音频”，点了才下载。'1' 开、'0' 关，没设置过按默认。
  const DOWNLOAD_FLAG_KEY = 'audioDownload';
  const DOWNLOAD_DEFAULT_ON = true;
  // 两章之间至少停这么久（命中本地缓存或已存在的章节不停），不并发。
  const DOWNLOAD_GAP_MS = 1500;

  // ------------------------------------------------------------ 纯函数 ----

  /** 有声书下载的章节范围：from/to 是从 1 开始的章序号，返回从 0 开始的 {start,end}，无效时 null。 */
  function downloadRange(count, from, to) {
    const total = Math.floor(Number(count)) || 0;
    if (total <= 0) return null;
    const clamp = (value, fallback) => {
      const number = Math.floor(Number(value));
      return Number.isFinite(number) && number > 0 ? Math.min(number, total) : fallback;
    };
    const start = clamp(from, 1);
    const end = clamp(to, total);
    if (end < start) return null;
    return { start: start - 1, end: end - 1 };
  }

  function downloadEnabled(store) {
    try {
      const value = store?.getItem?.(DOWNLOAD_FLAG_KEY);
      if (value === '1') return true;
      if (value === '0') return false;
    } catch (_) { /* 存储不可用时按默认 */ }
    return DOWNLOAD_DEFAULT_ON;
  }

  function tr(text) {
    return root.FanqieI18n?.t ? root.FanqieI18n.t(text) : String(text ?? '');
  }

  function normalizeRate(value) {
    const rate = Number(value);
    if (!Number.isFinite(rate)) return 1;
    return Math.min(3, Math.max(0.5, Math.round(rate * 100) / 100));
  }

  /** 按句末标点切句，超长的句子再按逗号、最后按长度切；返回 [{text,start,end}]。 */
  function splitSentences(text, maxLen = MAX_SENTENCE) {
    const source = String(text || '');
    const out = [];
    const push = (start, end) => {
      const raw = source.slice(start, end);
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) return;
      out.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
    };
    const pieces = [];
    const re = /[^。！？!?；;…]+(?:[。！？!?；;…]+[”’"'」』）)】]*)?|[。！？!?；;…]+[”’"'」』）)】]*/gu;
    let match;
    while ((match = re.exec(source))) pieces.push([match.index, match.index + match[0].length]);
    for (const [start, end] of pieces) {
      if (end - start <= maxLen) {
        push(start, end);
        continue;
      }
      let cursor = start;
      while (end - cursor > maxLen) {
        const window = source.slice(cursor, cursor + maxLen);
        const comma = Math.max(window.lastIndexOf('，'), window.lastIndexOf(','), window.lastIndexOf('、'));
        const cut = comma > maxLen / 3 ? cursor + comma + 1 : cursor + maxLen;
        push(cursor, cut);
        cursor = cut;
      }
      push(cursor, end);
    }
    return out;
  }

  /** paragraphs: [{index,text}] → 全章句子计划 [{para,text,start,end}]。 */
  function buildSentencePlan(paragraphs) {
    const plan = [];
    for (const paragraph of paragraphs || []) {
      for (const sentence of splitSentences(paragraph.text)) {
        plan.push({ para: paragraph.index, text: sentence.text, start: sentence.start, end: sentence.end });
      }
    }
    return plan;
  }

  function compactText(text) {
    return String(text || '').replace(/[\s\p{P}\p{S}]+/gu, '');
  }

  /**
   * 把字幕句子顺序对到正文段落：只向前找（最多跳 8 段），对不上就沿用上一段。
   * 返回与 cues 等长的段落序号数组（-1 表示还没对上）。
   */
  function matchCuesToParagraphs(cues, paragraphs) {
    const compacted = (paragraphs || []).map((paragraph) => ({ index: paragraph.index, text: compactText(paragraph.text) }));
    const result = [];
    let pointer = 0;
    let current = -1;
    for (const cue of cues || []) {
      const probe = compactText(cue.text).slice(0, 12);
      if (probe) {
        for (let offset = 0; offset <= 8 && pointer + offset < compacted.length; offset += 1) {
          if (compacted[pointer + offset].text.includes(probe)) {
            pointer += offset;
            current = compacted[pointer].index;
            break;
          }
        }
      }
      result.push(current);
    }
    return result;
  }

  /** start_ms 升序的字幕里，找最后一条已经开始的。 */
  function cueIndexAt(cues, ms) {
    let lo = 0;
    let hi = (cues || []).length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start_ms <= ms) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found;
  }

  /** 'min:30' / 'ch:2' / 'off' → 定时状态。 */
  function parseSleepOption(option, now = Date.now()) {
    const [kind, raw] = String(option || 'off').split(':');
    const amount = Number(raw);
    if (kind === 'min' && Number.isFinite(amount) && amount > 0) {
      return { mode: 'time', deadline: now + amount * 60000, chaptersLeft: 0, option };
    }
    if (kind === 'ch' && Number.isInteger(amount) && amount > 0) {
      return { mode: 'chapter', deadline: 0, chaptersLeft: amount, option };
    }
    return { mode: 'off', deadline: 0, chaptersLeft: 0, option: 'off' };
  }

  /** 一章播完后定时器怎么变：返回 { sleep, stop }。 */
  function sleepAfterChapter(sleep) {
    if (!sleep || sleep.mode !== 'chapter') return { sleep, stop: false };
    const left = sleep.chaptersLeft - 1;
    if (left <= 0) return { sleep: parseSleepOption('off'), stop: true };
    return { sleep: { ...sleep, chaptersLeft: left }, stop: false };
  }

  function sleepExpired(sleep, now = Date.now()) {
    return Boolean(sleep && sleep.mode === 'time' && now >= sleep.deadline);
  }

  function sleepOptionLabel(option) {
    const [kind, raw] = String(option).split(':');
    if (kind === 'min') return tr('{n} 分钟后').replace('{n}', raw);
    if (kind === 'ch') return raw === '1' ? tr('本章播完') : tr('{n} 章后').replace('{n}', raw);
    return tr('不定时');
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(h ? 2 : 1, '0');
    return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
  }

  function readJson(storage, key, fallback) {
    try {
      const raw = storage?.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return value && typeof value === 'object' ? value : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(storage, key, value) {
    try {
      storage?.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* 配额满或隐私模式：听书照常播，只是不记。 */
    }
  }

  const DEFAULT_PREFS = { source: 'auto', toneId: '', voiceURI: '', rate: 1, follow: true, prefetch: true, dlChapterTitle: true };

  function sanitizePrefs(raw) {
    const prefs = { ...DEFAULT_PREFS, ...(raw || {}) };
    prefs.source = ['auto', 'tts', 'audio', 'narrator'].includes(prefs.source) ? prefs.source : 'auto';
    prefs.toneId = /^\d{1,32}$/.test(String(prefs.toneId)) ? String(prefs.toneId) : '';
    prefs.voiceURI = String(prefs.voiceURI || '').slice(0, 300);
    prefs.rate = normalizeRate(prefs.rate);
    prefs.follow = prefs.follow !== false;
    prefs.prefetch = prefs.prefetch !== false;
    prefs.dlChapterTitle = prefs.dlChapterTitle !== false;
    return prefs;
  }

  /** #478：只留音色列表里听书要用的字段，体积小、断网时够 chooseSource 用。 */
  function compactTones(tones) {
    if (!tones || typeof tones !== 'object') return null;
    const ttsTones = Array.isArray(tones.tts_tones)
      ? tones.tts_tones.filter((tone) => tone && /^\d{1,32}$/.test(String(tone.id))).slice(0, 60)
        .map((tone) => ({ id: String(tone.id), title: String(tone.title || '').slice(0, 60) }))
      : [];
    const fixedTone = Boolean(tones.fixed_tone);
    if (!fixedTone && !ttsTones.length) return null;
    return {
      fixed_tone: fixedTone,
      tts_tones: ttsTones,
      recommended_tone: /^\d{1,32}$/.test(String(tones.recommended_tone || '')) ? String(tones.recommended_tone) : '',
      // 真人讲书要另取目录，断网时用不上，不记。
      narrators: [],
    };
  }

  /** 音色表：{ [bookId]: {tones, updated} }，最多留最近 200 本。 */
  function updateTonesStore(store, bookId, tones, now = Date.now()) {
    const next = { ...(store || {}) };
    const compact = compactTones(tones);
    if (!bookId || !compact) return next;
    next[bookId] = { tones: compact, updated: now };
    const ids = Object.keys(next).sort((a, b) => (next[b]?.updated || 0) - (next[a]?.updated || 0));
    for (const id of ids.slice(TONES_LIMIT)) delete next[id];
    return next;
  }

  function cachedTones(store, bookId) {
    return compactTones(store?.[bookId]?.tones);
  }

  /** #479：听书目录要画的那一段（章节很多时以当前章为中心截 TOC_WINDOW 行）。 */
  function tocWindow(count, current, size = TOC_WINDOW) {
    const total = Math.max(0, Math.floor(Number(count)) || 0);
    if (!total) return { start: 0, end: -1 };
    const span = Math.max(1, Math.floor(size));
    const index = Math.min(Math.max(0, Math.floor(Number(current)) || 0), total - 1);
    let start = Math.max(0, index - Math.floor(span / 2));
    const end = Math.min(total - 1, start + span - 1);
    start = Math.max(0, end - span + 1);
    return { start, end };
  }

  /** 进度表：{ [bookId]: {index, sentence, position, source, toneId, updated} }，最多留最近 2000 本。 */
  function updateProgressStore(store, bookId, entry, now = Date.now()) {
    const next = { ...(store || {}) };
    if (!bookId) return next;
    next[bookId] = { ...entry, updated: now };
    const ids = Object.keys(next).sort((a, b) => (next[b].updated || 0) - (next[a].updated || 0));
    for (const id of ids.slice(PROGRESS_LIMIT)) delete next[id];
    return next;
  }

  function validProgress(entry, chapterCount) {
    if (!entry || typeof entry !== 'object') return null;
    const index = Number(entry.index);
    if (!Number.isInteger(index) || index < 0 || index >= chapterCount) return null;
    return {
      index,
      sentence: Math.max(0, Number.parseInt(entry.sentence, 10) || 0),
      position: Math.max(0, Number(entry.position) || 0),
      source: String(entry.source || ''),
      toneId: String(entry.toneId || ''),
      narratorId: String(entry.narratorId || ''),
      chapterId: String(entry.chapterId || ''),
      chapterTitle: String(entry.chapterTitle || ''),
    };
  }

  /**
   * #413：打开听书时找出上次听到的地方。
   *
   * 按章节 ID 找回位置（目录有增删时序号会变），找不到再用记下的序号。真人讲书的目录
   * 和小说不是一份，序号要等讲书目录加载后再核对，这里只看它的主播还在不在。
   * 返回 null 表示没有可以接着听的记录。
   */
  function resumePoint(entry, chapters, narrators = []) {
    if (!entry || typeof entry !== 'object') return null;
    if (String(entry.source || '') === 'narrator') {
      const narratorId = String(entry.narratorId || '');
      const index = Number(entry.index);
      if (!narratorId || !Number.isInteger(index) || index < 0) return null;
      if (!(narrators || []).some((item) => String(item?.id) === narratorId)) return null;
      return validProgress(entry, Number.MAX_SAFE_INTEGER);
    }
    const list = Array.isArray(chapters) ? chapters : [];
    const chapterId = String(entry.chapterId || '');
    const found = chapterId ? list.findIndex((chapter) => String(chapter?.item_id || '') === chapterId) : -1;
    return validProgress(found >= 0 ? { ...entry, index: found } : entry, list.length);
  }

  /**
   * 上次听到的地方和阅读器当前章不一样时要不要问一句：同一章直接接着听；真人讲书的
   * 目录对不上阅读器，只要有记录就问。
   */
  function resumeNeedsChoice(point, readerIndex) {
    if (!point) return false;
    if (point.source === 'narrator') return true;
    return point.index !== readerIndex;
  }

  /** 选来源：用户偏好优先，其次有声书/AI 音色，最后系统朗读。 */
  function chooseSource(prefs, tones, ttsAvailable) {
    const ttsTones = tones?.tts_tones || [];
    const hasAudio = Boolean(tones && (tones.fixed_tone || ttsTones.length));
    if (prefs.source === 'tts' && ttsAvailable) return { source: 'tts', toneId: '' };
    if (hasAudio && (prefs.source === 'audio' || prefs.source === 'auto' || !ttsAvailable)) {
      if (tones.fixed_tone) return { source: 'audio', toneId: '0' };
      const keep = ttsTones.find((tone) => tone.id === prefs.toneId);
      return { source: 'audio', toneId: keep ? keep.id : tones.recommended_tone || ttsTones[0].id };
    }
    if (ttsAvailable) return { source: 'tts', toneId: '' };
    return { source: '', toneId: '' };
  }

  /** #485：promise 超过 ms 还没结果就以 code=timeout 拒绝；晚到的结果直接丢掉。 */
  function withTimeout(promise, ms, setTimer = root.setTimeout, clearTimer = root.clearTimeout) {
    let timer = 0;
    const timeout = new Promise((_, reject) => {
      timer = setTimer(() => {
        const error = new Error('timeout');
        error.code = 'timeout';
        reject(error);
      }, ms);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimer(timer));
  }

  function base64ToBytes(data) {
    const binary = root.atob(String(data || ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // ------------------------------------------------------------ 朗读引擎 ----

  /** 桌面和 iOS：Web Speech API。 */
  function createWebSpeechEngine() {
    const synth = root.speechSynthesis;
    const Utterance = root.SpeechSynthesisUtterance;
    if (!synth || typeof Utterance !== 'function') return null;
    let current = null;
    return {
      kind: 'web',
      voices() {
        return (synth.getVoices?.() || []).map((voice) => ({ id: voice.voiceURI, name: voice.name, lang: voice.lang }));
      },
      speak(text, { rate, voiceURI, onend, onerror }) {
        const utterance = new Utterance(text);
        utterance.rate = normalizeRate(rate);
        const voices = synth.getVoices?.() || [];
        const voice = voices.find((item) => item.voiceURI === voiceURI)
          || voices.find((item) => /^zh/i.test(item.lang || ''));
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = 'zh-CN';
        }
        current = utterance;
        utterance.onend = () => { if (current === utterance) onend?.(); };
        utterance.onerror = (event) => {
          if (current !== utterance) return;
          // cancel() 引发的 interrupted/canceled 不是错误。
          if (event?.error === 'interrupted' || event?.error === 'canceled') return;
          onerror?.(event?.error || 'tts-error');
        };
        synth.speak(utterance);
      },
      stop() {
        current = null;
        synth.cancel();
      },
    };
  }

  /**
   * Android：WebView 没有 speechSynthesis，走原生 TextToSpeech（native_tts 命令）。
   *
   * 一句读完靠 wait 长等待：原生端在这句读完、出错或被打断时才回复（最多等
   * NATIVE_WAIT_MAX_ROUNDS 轮，每轮原生端 30 秒没结果就回 pending 再等）。
   * 以前用 setInterval 每 250ms 轮询 status，锁屏、切到后台后 WebView 被隐藏，
   * Chromium 把定时器压到每秒一次，隐藏 5 分钟后系统朗读又不算页面在出声，
   * 再压到每分钟一次：一句读完要等很久才接下一句，看起来就是读完停住了（#420）。
   * 原生回复走 IPC，不受定时器节流影响。
   */
  function createNativeEngine(call) {
    let currentId = '';
    let sequence = 0;
    async function waitFor(id, { onend, onerror }) {
      for (let round = 0; round < NATIVE_WAIT_MAX_ROUNDS; round += 1) {
        const result = await call('native_tts', { op: 'wait', id });
        // 已经换了下一句或停了：旧句子的结果谁也不报。
        if (currentId !== id) return;
        const state = result?.state;
        if (state === 'done') return onend?.();
        if (state === 'error') return onerror?.('native-tts-error');
        // 被通知栏暂停、来电或拔耳机打断：既不算读完也不算出错，等前端按动作处理。
        if (state === 'stopped') return;
      }
      if (currentId === id) onerror?.('native-tts-timeout');
    }
    return {
      kind: 'native',
      voices: () => [],
      speak(text, { rate, onend, onerror }) {
        sequence += 1;
        const id = `u${Date.now()}_${sequence}`;
        currentId = id;
        call('native_tts', { op: 'speak', text, id, rate: normalizeRate(rate) })
          .then(() => (currentId === id ? waitFor(id, { onend, onerror }) : undefined))
          .catch((error) => { if (currentId === id) onerror?.(error); });
      },
      stop() {
        currentId = '';
        call('native_tts', { op: 'stop' }).catch(() => {});
      },
    };
  }

  /** 系统朗读用不了时给用户看的提示，按原生端 probe 返回的 reason 区分。 */
  function ttsUnavailableMessage(reason) {
    if (reason === 'missing_data') return '当前设备缺少中文语音包，请先在系统设置里安装中文语音包';
    if (reason === 'timeout' || reason === 'init_failed' || reason === 'error') return '系统朗读引擎启动失败，请稍后再试';
    return '当前设备不支持系统朗读';
  }

  /**
   * 听书音频的 blob URL 缓存，最多 limit 条，淘汰最久没用过的（get、set 都算用过，#485）。
   * 淘汰时释放 URL；被淘汰的正好是正在播放的那段时先留着（释放了 audio 元素就读不到了），
   * 等 setPlaying 换到别的音频或 clear 停止听书时再释放。以前这种情况直接跳过释放，
   * 之后再也没人引用它，整章音频就一直占着内存。
   */
  function createAudioUrlCache(limit, revoke = (url) => root.URL?.revokeObjectURL?.(url)) {
    const entries = new Map();
    const deferred = new Set();
    let playing = '';
    const release = (url) => {
      if (!url) return;
      try { revoke(url); } catch (_) { /* 已释放或环境不支持 */ }
    };
    const evicted = (url) => {
      if (!url) return;
      if (url === playing) deferred.add(url);
      else release(url);
    };
    return {
      get size() { return entries.size; },
      has: (key) => entries.has(key),
      get(key) {
        const promise = entries.get(key);
        if (promise) {
          entries.delete(key);
          entries.set(key, promise);
        }
        return promise;
      },
      set(key, promise) {
        entries.delete(key);
        entries.set(key, promise);
        promise.catch(() => { if (entries.get(key) === promise) entries.delete(key); });
        while (entries.size > limit) {
          const [oldKey, oldPromise] = entries.entries().next().value;
          entries.delete(oldKey);
          oldPromise.then((item) => evicted(item?.url)).catch(() => {});
        }
        return promise;
      },
      /** #485：这一条的音频坏了，拿掉并释放，下次重新取。正在放的那段等换掉后再释放。 */
      drop(key) {
        const promise = entries.get(key);
        if (!promise) return;
        entries.delete(key);
        promise.then((item) => evicted(item?.url)).catch(() => {});
      },
      setPlaying(url) {
        playing = url || '';
        for (const pending of [...deferred]) {
          if (pending === playing) continue;
          deferred.delete(pending);
          release(pending);
        }
      },
      clear() {
        const all = [...entries.values()];
        entries.clear();
        for (const promise of all) promise.then((item) => release(item?.url)).catch(() => {});
        for (const url of deferred) release(url);
        deferred.clear();
        playing = '';
      },
    };
  }

  /**
   * 原生朗读探测。同时发起的几次共用一个请求；支持就一直记住，平台明确回答不支持
   * （没有 reason，如桌面端）也记住。带 reason 的失败（缺语音包、引擎启动超时或失败）和
   * 调用出错都不记，下次再问：NativeTtsPlugin 失败后会重新绑定引擎，用户装好语音包
   * 不用重启应用。
   */
  function createTtsProbe(call) {
    let pending = null;
    let settled = null;
    return function probe() {
      if (settled) return Promise.resolve(settled);
      if (pending) return pending;
      const current = Promise.resolve()
        .then(() => call('native_tts', { op: 'probe' }))
        .then((result) => ({ supported: Boolean(result?.supported), reason: String(result?.reason || '') }))
        .catch((error) => {
          root.console?.warn?.('系统朗读检测失败', error);
          return { supported: false, reason: 'error' };
        })
        .then((outcome) => {
          if (pending === current) pending = null;
          if (outcome.supported || !outcome.reason) settled = outcome;
          else if (outcome.reason !== 'error') root.console?.warn?.('系统朗读不可用', outcome.reason);
          return outcome;
        });
      pending = current;
      return current;
    };
  }

  // ---- 听书锁屏和后台控制（参考 fqapp，仅 Android） ----
  //
  // 设置 → 阅读 → 听书里的开关，只存在本机，Android 上默认打开（#420）。打开时听书由前台服务
  // ListenPlaybackService 显示通知栏和锁屏控制、接耳机键和音频焦点（来电、拔耳机自动暂停），
  // 按下的按钮经 `native_media` 的 poll 取回，仍由这里的 pause / resume / step / stop 执行。
  // 前台服务同时让锁屏、切到后台后能接着播下一章：没有它时 Android 15 起后台应用申请不到
  // 音频焦点，WebView 放不了下一章；更早的版本进程会被冻结、断网。
  // 用户手动关掉后（存 '0'）一次也不调用 `native_media`，听书和原来完全一样。

  const NATIVE_MEDIA_FLAG_KEY = 'listenNativeMedia';
  const NATIVE_MEDIA_POLL_MS = 500;
  /** `wait` 连续失败这么多次就退回定时 poll（#474）。 */
  const NATIVE_MEDIA_WAIT_MAX_FAILURES = 3;
  const NATIVE_MEDIA_ACTIONS = ['play', 'pause', 'prev', 'next', 'stop'];

  /** '1' 开、'0' 关；没设置过时用 defaultOn（Android 外壳里为 true，见 nativeMediaDefault）。 */
  function nativeMediaEnabled(store, defaultOn = false) {
    try {
      const value = store?.getItem?.(NATIVE_MEDIA_FLAG_KEY);
      if (value === '1') return true;
      if (value === '0') return false;
      return defaultOn === true;
    } catch (_) {
      return false;
    }
  }

  /** 只有 Android 外壳默认打开；桌面、iOS 和浏览器里没有前台服务，保持关闭。 */
  function nativeMediaDefault() {
    try {
      return typeof root.isAndroidShell === 'function' && root.isAndroidShell() === true;
    } catch (_) {
      return false;
    }
  }

  /** 推给通知栏的状态；没在听书时是 null。 */
  function nativeMediaState(current, { title = '', rate = 1, media = null } = {}) {
    if (!current?.active) return null;
    const isAudio = current.source !== 'tts';
    const duration = isAudio && media && Number.isFinite(media.duration) && media.duration > 0
      ? Math.round(media.duration * 1000)
      : 0;
    const position = duration && Number.isFinite(media.currentTime)
      ? Math.min(duration, Math.max(0, Math.round(media.currentTime * 1000)))
      : -1;
    const count = Array.isArray(current.chapters) ? current.chapters.length : 0;
    return {
      title: String(title || ''),
      subtitle: String(current.bookName || ''),
      playing: Boolean(current.playing || current.loading),
      canPrev: current.index > 0,
      canNext: current.index + 1 < count,
      positionMs: position,
      durationMs: duration,
      rate: normalizeRate(rate),
      source: isAudio ? 'audio' : 'tts',
      // #495：有声书交给系统播放器放时，服务替它申请音频焦点、被打断时直接停声。
      engine: isAudio && media?.isNativeAudio ? 'native' : 'web',
      // 有声书：要播了但还没真正出声（加载中、或 play() 还没等到 playing 事件）。
      // 原生层据此在锁屏显示“缓冲中”，并决定什么时候把临时叫醒的页面放回后台（#482）。
      starting: isAudio && Boolean(current.loading || (current.playing && !current.audible)),
    };
  }

  /**
   * #495：Android 上有声书交给系统播放器（MediaPlayer）放的“音频元素”。
   *
   * 小米 HyperOS 熄屏后每隔 10 到 25 分钟查一次各应用的 CPU，超过阈值就把应用结束
   * （ScreenOffCPUCheckKill），省电策略改成无限制也不管用。音频在 WebView 里放时解码、
   * 混音和页面都算在应用头上；交给系统播放器后这些在系统的媒体进程里，熄屏时应用几乎不占 CPU。
   *
   * 这里模仿 HTMLAudioElement 用到的那部分（src、play、pause、currentTime、duration、
   * playbackRate、paused、ended、error，以及 timeupdate / play / playing / pause / ended /
   * error / loadedmetadata / emptied 事件），listen.js 其余部分照旧当音频元素用。
   * src 是 `audio_chapter`（want_path）写出的本机文件路径。播放位置在页面里按时钟推算，
   * 每次和原生打交道时校准；放完、出错、被系统暂停经 `wait` 长等待取回。
   */
  function createNativeAudioElement(call, { now = () => Date.now(), setTimer = root.setInterval, clearTimer = root.clearInterval } = {}) {
    const listeners = new Map();
    const native = (op, payload = {}) => call('native_audio', { op, ...payload });
    let src = '';
    let loadId = '';
    let loadSeq = 0;
    let loaded = false;
    let loadPromise = null;
    let wantPlay = false;
    let duration = NaN;
    let rate = 1;
    let paused = true;
    let ended = false;
    let error = null;
    let base = { ms: 0, at: now(), playing: false };
    let tick = 0;
    let waiting = false;
    let lastSeq = 0;
    let waitFailures = 0;

    function dispatch(type) {
      const list = listeners.get(type);
      if (!list) return;
      for (const entry of [...list]) {
        if (entry.once) list.delete(entry);
        try { entry.fn.call(element, { type, target: element }); } catch (_) { /* 和真的音频元素一样，监听出错不影响别的 */ }
      }
    }

    function currentMs() {
      const elapsed = base.playing ? Math.max(0, now() - base.at) * rate : 0;
      const ms = base.ms + elapsed;
      return Number.isFinite(duration) ? Math.min(ms, duration * 1000) : ms;
    }

    function calibrate(status, fallbackMs = null) {
      if (!status || (status.id && status.id !== loadId)) return;
      const reported = Number(status.positionMs);
      const ms = fallbackMs != null && !(reported > 0) ? fallbackMs : (Number.isFinite(reported) ? reported : currentMs());
      base = { ms, at: now(), playing: Boolean(status.playing) };
      const total = Number(status.durationMs);
      if (total > 0) duration = total / 1000;
    }

    function setTicking(on) {
      if (on && !tick) tick = setTimer(() => dispatch('timeupdate'), 250);
      if (!on && tick) { clearTimer(tick); tick = 0; }
    }

    function markPlaying() {
      const wasPaused = paused;
      paused = false;
      ended = false;
      setTicking(true);
      if (wasPaused) dispatch('play');
      dispatch('playing');
    }

    function markPaused({ silent = false } = {}) {
      base = { ms: currentMs(), at: now(), playing: false };
      setTicking(false);
      if (paused) return;
      paused = true;
      if (!silent) dispatch('pause');
    }

    function fail(code) {
      error = { code: Number(code) || 3 };
      loaded = false;
      markPaused({ silent: true });
      dispatch('error');
    }

    function onEvent(event) {
      if (!event || event.id !== loadId) return;
      calibrate(event);
      if (event.type === 'ended') {
        base = { ms: Number.isFinite(duration) ? duration * 1000 : currentMs(), at: now(), playing: false };
        ended = true;
        markPaused({ silent: true });
        // 和网页音频一样：放完先报 pause 再报 ended。
        paused = true;
        dispatch('pause');
        dispatch('ended');
      } else if (event.type === 'error') {
        fail(event.code);
      } else if (event.type === 'pause') {
        markPaused();
      } else if (event.type === 'playing' && paused) {
        markPlaying();
      }
    }

    async function waitLoop() {
      if (waiting) return;
      waiting = true;
      try {
        while (src) {
          let result;
          try {
            result = await native('wait', { after: lastSeq });
            waitFailures = 0;
          } catch (_) {
            waitFailures += 1;
            if (waitFailures >= 3) break;
            continue;
          }
          if (!src) break;
          lastSeq = Math.max(lastSeq, Number(result?.seq) || 0);
          const events = Array.isArray(result?.events) ? result.events : [];
          for (const event of events) onEvent(event);
          if (!events.length) calibrate(result);
          // 隐藏页面的定时器被节流时，至少每次长等待回来报一次进度（睡眠定时、记进度靠它）。
          if (!paused) dispatch('timeupdate');
        }
      } finally {
        waiting = false;
      }
    }

    function startLoad(startMs) {
      const seq = ++loadSeq;
      loadId = `a${seq}`;
      loaded = false;
      const id = loadId;
      const path = src;
      const play = wantPlay;
      loadPromise = native('load', { path, id, positionMs: Math.round(startMs), rate, play })
        .then((result) => {
          if (id !== loadId) return false;
          if (!result?.ok) {
            if (result?.aborted) return false;
            fail(result?.code || 3);
            return false;
          }
          loaded = true;
          calibrate(result, startMs);
          dispatch('loadedmetadata');
          dispatch('canplay');
          if (result.playing && !wantPlay) {
            // 装的时候要放，装好前又按了暂停。
            native('pause').then((status) => calibrate(status)).catch(() => {});
          } else if (result.playing) {
            markPlaying();
          }
          void waitLoop();
          return true;
        }, (err) => {
          if (id !== loadId) return false;
          fail(2);
          throw err;
        });
      loadPromise.catch(() => {});
      return loadPromise;
    }

    function clear() {
      const had = Boolean(src);
      src = '';
      loadId = '';
      loaded = false;
      loadPromise = null;
      wantPlay = false;
      duration = NaN;
      ended = false;
      error = null;
      markPaused({ silent: true });
      paused = true;
      base = { ms: 0, at: now(), playing: false };
      if (had) {
        native('stop').catch(() => {});
        dispatch('emptied');
      }
    }

    let pendingStart = null;
    const element = {
      isNativeAudio: true,
      preload: 'auto',
      get src() { return src; },
      set src(value) {
        const path = String(value || '');
        if (!path) return clear();
        src = path;
        ended = false;
        error = null;
        duration = NaN;
        paused = true;
        setTicking(false);
        base = { ms: 0, at: now(), playing: false };
        wantPlay = false;
        pendingStart = 0;
        // 和网页音频一样稍后才真正去装：紧跟着的 play() 和 currentTime 一起带过去，只发一次。
        const id = ++loadSeq;
        loadId = `pending${id}`;
        Promise.resolve().then(() => {
          if (loadId !== `pending${id}` || !src) return;
          const start = pendingStart || 0;
          pendingStart = null;
          startLoad(start);
        });
      },
      removeAttribute(name) { if (name === 'src') clear(); },
      load() {},
      get currentTime() { return currentMs() / 1000; },
      set currentTime(value) {
        const ms = Math.max(0, Number(value) * 1000 || 0);
        ended = false;
        base = { ms, at: now(), playing: base.playing };
        if (pendingStart != null) { pendingStart = ms; return; }
        if (loaded) native('seek', { positionMs: Math.round(ms) }).then((status) => calibrate(status, ms)).catch(() => {});
      },
      get duration() { return duration; },
      get playbackRate() { return rate; },
      set playbackRate(value) {
        const next = normalizeRate(value);
        if (next === rate) return;
        base = { ms: currentMs(), at: now(), playing: base.playing };
        rate = next;
        if (loaded) native('rate', { rate }).catch(() => {});
      },
      get paused() { return paused; },
      get ended() { return ended; },
      get error() { return error; },
      play() {
        if (!src) return Promise.reject(Object.assign(new Error('no source'), { name: 'NotSupportedError' }));
        if (error) return Promise.reject(Object.assign(new Error('media error'), { name: 'NotSupportedError' }));
        if (pendingStart != null) {
          wantPlay = true;
          return Promise.resolve().then(() => loadPromise).then((ok) => {
            if (!ok && error) throw Object.assign(new Error('media error'), { name: 'NotSupportedError' });
          });
        }
        if (!loaded) {
          wantPlay = true;
          return Promise.resolve(loadPromise).then((ok) => {
            if (!ok) throw Object.assign(new Error('media error'), { name: 'NotSupportedError' });
            if (paused) return element.play();
            return undefined;
          });
        }
        if (ended) { base = { ms: 0, at: now(), playing: false }; ended = false; native('seek', { positionMs: 0 }).catch(() => {}); }
        const id = loadId;
        return native('play').then((status) => {
          if (id !== loadId) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
          calibrate(status);
          if (status && status.playing === false) throw Object.assign(new Error('not playing'), { name: 'NotSupportedError' });
          if (paused) markPlaying();
          void waitLoop();
        });
      },
      pause() {
        wantPlay = false;
        if (loaded && !paused) native('pause').then((status) => calibrate(status)).catch(() => {});
        markPaused();
      },
      addEventListener(type, fn, options) {
        if (typeof fn !== 'function') return;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add({ fn, once: Boolean(options && options.once) });
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        for (const entry of list) if (entry.fn === fn) list.delete(entry);
      },
    };
    return element;
  }

  /** #495：系统播放器在不在（只问一次）。 */
  function createNativeAudioProbe(call) {
    let pending = null;
    return () => {
      if (!pending) {
        pending = Promise.resolve()
          .then(() => call('native_audio', { op: 'probe' }))
          .then((result) => result?.supported === true, () => false);
      }
      return pending;
    };
  }

  /**
   * 和原生层打交道：只在 enabled() 为真时调用 native_media。调用按顺序串行，
   * 状态没变（不算播放位置）就不重发。
   *
   * 按钮靠 `wait` 长等待取回（#474）：原生端有按钮按下马上回复，没有就最多挂 25 秒再回空，
   * 这里接着再发。以前每 500 毫秒用定时器 `poll` 一次，锁屏暂停一阵子后页面被隐藏、又不在
   * 出声，Chromium 把定时器压到每分钟一次：锁屏点播放，进度条在走却要等很久、甚至解锁后
   * 才出声。原生回复走 IPC，不受定时器节流影响。`wait` 调用出错时退回原来的定时 `poll`。
   */
  function createNativeMediaController(call, enabled, setTimer = root.setInterval, clearTimer = root.clearInterval) {
    let probe = null;
    let active = false;
    let lastKey = '';
    let pollTimer = 0;
    let polling = false;
    let waiting = false;
    // 连续出错几次就不再用 wait，退回定时 poll；成功一次就清零。
    let waitFailures = 0;
    let handler = () => {};
    let queue = Promise.resolve();

    // 平台明确回答的支不支持记住；调用本身出错（插件还没就绪、一次偶发失败）不记，
    // 下次同步时再问，不然整个会话都不会再出现锁屏控制。
    const ensureProbe = () => {
      if (probe) return probe;
      const pending = Promise.resolve()
        .then(() => call('native_media', { op: 'probe' }))
        .then((result) => result?.supported === true)
        .catch((error) => {
          if (probe === pending) probe = null;
          root.console?.warn?.('听书锁屏控制检测失败', error);
          return false;
        });
      probe = pending;
      return pending;
    };
    const stopPolling = () => {
      if (pollTimer) clearTimer(pollTimer);
      pollTimer = 0;
    };
    const dispatch = (result) => {
      const actions = Array.isArray(result?.actions) ? result.actions : [];
      for (const action of actions) {
        if (NATIVE_MEDIA_ACTIONS.includes(action)) {
          handler(action, String(result?.interruption || ''), result?.woke === true);
        }
      }
    };
    async function pollOnce() {
      if (polling || !active) return;
      polling = true;
      try {
        dispatch(await call('native_media', { op: 'poll' }));
      } catch (_) {
        // 取不到就等下一次，听书本身不受影响。
      } finally {
        polling = false;
      }
    }
    const startPolling = () => {
      if (!pollTimer && active) pollTimer = setTimer(() => void pollOnce(), NATIVE_MEDIA_POLL_MS);
    };
    /** 一直挂着 wait，直到听书结束；同一时间只有一个循环。 */
    async function waitLoop() {
      if (waiting) return;
      waiting = true;
      try {
        while (active && waitFailures < NATIVE_MEDIA_WAIT_MAX_FAILURES) {
          let result;
          try {
            result = await call('native_media', { op: 'wait' });
          } catch (_) {
            waitFailures += 1;
            continue;
          }
          waitFailures = 0;
          if (!active) break;
          dispatch(result);
          // 原生端已经没有在听的内容（服务被关、应用被划掉）：再等也不会有按钮，
          // 停下来，下一次 update 再接着等，免得空转。
          if (result?.active !== true) break;
        }
      } finally {
        waiting = false;
      }
      // wait 一直失败（比如原生端还没有这个命令）：退回定时 poll，锁屏控制至少还能用。
      if (active && waitFailures >= NATIVE_MEDIA_WAIT_MAX_FAILURES) startPolling();
    }
    async function release() {
      stopPolling();
      lastKey = '';
      if (!active) return;
      active = false;
      try { await call('native_media', { op: 'stop' }); } catch (_) { /* 服务已经不在 */ }
    }
    async function apply(state, force) {
      if (!state || !enabled()) return release();
      if (!(await ensureProbe()) || !enabled()) return undefined;
      const { positionMs, ...rest } = state;
      const key = JSON.stringify(rest);
      if (active && !force && key === lastKey) return undefined;
      lastKey = key;
      active = true;
      try {
        await call('native_media', { op: 'update', ...rest, positionMs });
      } catch (_) {
        lastKey = '';
      }
      // update 之后再挂 wait：原生端先有了在听的内容，wait 才会挂着等按钮。
      if (waitFailures >= NATIVE_MEDIA_WAIT_MAX_FAILURES) startPolling();
      else void waitLoop();
      return undefined;
    }
    return {
      /** state 为 null 或开关关着时收起通知；force 时即使状态没变也重发一次。 */
      sync(state, { force = false } = {}) {
        queue = queue.then(() => apply(state, force), () => apply(state, force));
        return queue;
      },
      pollOnce,
      waitLoop,
      onAction(fn) { handler = typeof fn === 'function' ? fn : () => {}; },
      get active() { return active; },
    };
  }

  // ------------------------------------------------------------ 会话 ----

  let lastProgressSave = 0;
  // 每次从阅读器开始听书加一；等待接口或用户选择时换了书、退出了，旧的这次就不再继续。
  let startSeq = 0;

  const session = {
    active: false,
    bookId: '',
    bookName: '',
    chapters: [],
    index: 0,
    source: '',
    toneId: '',
    narratorId: '',
    tones: null,
    playing: false,
    loading: false,
    // 有声书真正在出声：收到 playing 事件才算，暂停、换音频、等数据时清掉（#482）。
    audible: false,
    paragraphs: [],
    sentences: [],
    sentenceIndex: 0,
    cues: [],
    cueParagraphs: [],
    cueIndex: -1,
    // 音色朗读跨章跟随用户翻页时，新章字幕加载好后要跳到的段落（#467）。
    pendingSeek: null,
    sleep: parseSleepOption('off'),
    token: 0,
    error: '',
  };
  let prefs = { ...DEFAULT_PREFS };
  // 有声书下载的进度；running 时再点按钮就是停止。
  const download = { running: false, stopRequested: false, done: 0, total: 0, message: '' };
  let ttsEngine = null;
  let nativeEngineProbe = null;
  let ttsUnavailableReason = '';
  let audio = null;
  let blobUrl = '';
  // #485：audio 元素里现在装的是哪一章、哪个音色的音频；换章没装好就被暂停时，再点播放不能接着放上一章。
  let loadedAudioKey = '';
  // #485：最近一次放到的位置（哪一章、第几秒），和各章上次出错后自动重新装的时间。
  let audioPosition = { key: '', seconds: 0 };
  const audioErrorReloads = new Map();
  // #496：刚加载的音频是不是本机存的（缓存或下载好的文件）；本机那份解码失败后要联网重取的章节。
  let loadedAudioInfo = { local: false, offline: false, mime: '', size: 0 };
  const refetchOnline = new Set();
  const refetchedKeys = new Set();
  const audioCache = createAudioUrlCache(AUDIO_CACHE_ENTRIES); // key → Promise<{url}>
  let sleepTimer = 0;
  let dom = {};
  let resumeAfterInterruption = false;
  let nativeMedia = null;
  // #495：有声书是不是交给系统播放器放；系统播放器连着出错就退回 WebView 播放。
  const nativeAudioProbe = createNativeAudioProbe((action, payload) => callApi(action, payload));
  let audioOnNative = false;
  let nativeAudioDisabled = false;
  let nativeAudioFailures = 0;

  const storage = () => { try { return root.localStorage; } catch (_) { return null; } };
  const hasApi = () => typeof root.api === 'function' || typeof api === 'function';
  const callApi = (action, payload) => (typeof root.api === 'function' ? root.api(action, payload) : api(action, payload)); // eslint-disable-line no-undef
  const appState = () => (typeof root.state === 'object' && root.state) || (typeof state === 'object' ? state : null); // eslint-disable-line no-undef
  const readerState = () => appState()?.reader || null;
  const toast = (message, type = 'info') => {
    if (typeof root.showToast === 'function') root.showToast(tr(message), type);
  };

  function savePrefs() {
    writeJson(storage(), PREFS_KEY, prefs);
  }

  function saveProgress() {
    if (!session.active || !session.bookId || !session.source) return;
    const chapter = chapterAt(session.index);
    const entry = {
      index: session.index,
      sentence: session.sentenceIndex,
      position: audio && session.source !== 'tts' ? Number(audio.currentTime || 0) : 0,
      source: session.source,
      toneId: session.toneId,
      narratorId: session.source === 'narrator' ? session.narratorId : '',
      chapterId: String(chapter?.item_id || ''),
      chapterTitle: String(chapter?.title || ''),
    };
    lastProgressSave = Date.now();
    writeJson(storage(), PROGRESS_KEY, updateProgressStore(readJson(storage(), PROGRESS_KEY, {}), session.bookId, entry));
  }

  async function resolveTtsEngine() {
    if (ttsEngine) return ttsEngine;
    const web = createWebSpeechEngine();
    if (web) {
      ttsEngine = web;
      return web;
    }
    if (!hasApi()) return null;
    if (!nativeEngineProbe) nativeEngineProbe = createTtsProbe(callApi);
    const outcome = await nativeEngineProbe();
    ttsUnavailableReason = outcome.supported ? '' : outcome.reason;
    if (outcome.supported && !ttsEngine) ttsEngine = createNativeEngine(callApi);
    return ttsEngine;
  }

  function chapterAt(index) {
    return session.chapters[index] || null;
  }

  function chapterTitle(index = session.index) {
    const chapter = chapterAt(index);
    return String(chapter?.title || tr('第{n}章').replace('{n}', index + 1));
  }

  function readerShowsBook() {
    const reader = readerState();
    return Boolean(reader?.open && reader.bookId === session.bookId && session.source !== 'narrator');
  }

  function paragraphElement(paraIndex, chapterIndex = session.index) {
    if (!readerShowsBook() || paraIndex < 0) return null;
    return root.document?.querySelector(
      `#readerContentInner .reader-chapter-section[data-chapter-index="${chapterIndex}"] .reader-paragraph[data-para-index="${paraIndex}"]`,
    ) || null;
  }

  /** 一章的文字段落：阅读器已渲染就读 DOM，否则走和阅读器同一个取章接口。 */
  async function chapterParagraphs(index) {
    if (readerShowsBook()) {
      const nodes = root.document?.querySelectorAll(
        `#readerContentInner .reader-chapter-section[data-chapter-index="${index}"] .reader-paragraph[data-para-index]:not(.reader-image-paragraph)`,
      ) || [];
      const fromDom = [...nodes]
        .map((node) => ({ index: Number(node.dataset.paraIndex), text: (node.querySelector('.reader-paragraph-text') || node).textContent.trim() }))
        .filter((entry) => entry.text);
      if (fromDom.length) return fromDom;
    }
    const chapter = chapterAt(index);
    if (!chapter || typeof root.fetchReaderChapterResult !== 'function') return [];
    const result = await root.fetchReaderChapterResult(session.bookId, chapter);
    const local = typeof root.isLocalBook === 'function' && root.isLocalBook(session.bookId);
    const entries = typeof root.chapterParagraphEntries === 'function'
      ? root.chapterParagraphEntries(String(result?.content || ''), { plainText: local, paragraphIndices: result?.paragraph_indices || [] })
      : String(result?.content || '').split('\n').map((text, i) => ({ index: i, text: text.trim() }));
    return entries.filter((entry) => entry.text && !entry.imageUrl).map((entry) => ({ index: entry.index, text: entry.text }));
  }

  // ---- 高亮与跟随 ----

  let highlighted = null;
  function clearHighlight() {
    pendingHighlight = null;
    highlighted?.classList.remove('listen-active');
    highlighted = null;
    try { root.CSS?.highlights?.delete('listen-sentence'); } catch (_) { /* 旧内核 */ }
  }

  /**
   * Issue #467：一句话在段落里的 DOM Range。段落文字可能被拆成好几个文本节点
   * （替换规则、搜索高亮等），所以按字符数沿着文本节点走；句子偏移是按 trim 之后的
   * 段落文字算的（见 chapterParagraphs），先跳过开头的空白。
   */
  function textRange(element, start, end) {
    const doc = root.document;
    const container = element?.querySelector?.('.reader-paragraph-text') || element;
    if (!doc || !container || !(end > start)) return null;
    const walker = doc.createTreeWalker?.(container, 4 /* NodeFilter.SHOW_TEXT */);
    if (!walker) return null;
    const nodes = [];
    let raw = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      nodes.push({ node, from: raw.length });
      raw += node.nodeValue || '';
    }
    const lead = raw.length - raw.replace(/^\s+/, '').length;
    const from = lead + start;
    const to = lead + end;
    if (!nodes.length || to > raw.length) return null;
    const locate = (offset, preferNext) => {
      for (let i = 0; i < nodes.length; i += 1) {
        const item = nodes[i];
        const length = (item.node.nodeValue || '').length;
        const inside = preferNext ? offset < item.from + length : offset <= item.from + length;
        if (offset >= item.from && inside) return { node: item.node, offset: offset - item.from };
      }
      return null;
    };
    const head = locate(from, true);
    const tail = locate(to, false);
    if (!head || !tail) return null;
    try {
      const range = doc.createRange();
      range.setStart(head.node, head.offset);
      range.setEnd(tail.node, tail.offset);
      return range;
    } catch (_) {
      return null;
    }
  }

  /**
   * #495：锁屏、切到后台时页面看不见，不再改界面。小米 HyperOS 熄屏 25 分钟里 CPU 超过 2%
   * 就结束应用（ScreenOffCPUCheckKill），“省电策略”改成“无限制”也照样杀。听书时音频每秒报
   * 好几次进度，以前每次都改进度条、高亮正在读的段落、让正文跟着滚，播放条还每 0.6 秒量一次
   * 底栏，全是没人看的重排。现在看不见时只记位置，回到前台再一次画好。
   */
  function pageHidden() {
    return root.document?.visibilityState === 'hidden';
  }

  let pendingHighlight = null;
  let uiStale = false;

  function highlight(paraIndex, range) {
    if (pageHidden()) {
      pendingHighlight = { paraIndex, range };
      return;
    }
    pendingHighlight = null;
    const element = paragraphElement(paraIndex);
    if (element !== highlighted) {
      highlighted?.classList.remove('listen-active');
      highlighted = element;
      element?.classList.add('listen-active');
    }
    if (!element) return;
    const domRange = range ? textRange(element, range.start, range.end) : null;
    if (domRange && root.CSS?.highlights && typeof root.Highlight === 'function') {
      try { root.CSS.highlights.set('listen-sentence', new root.Highlight(domRange)); } catch (_) { /* 旧内核 */ }
    }
    if (prefs.follow) followElement(element, domRange);
  }

  /**
   * 正文里真正看得见的那一段（视口坐标）。翻页模式要扣掉上下页边距（页底遮罩盖住的地方），
   * 两种模式都要扣掉浮在正文上的听书播放条。
   */
  function readerViewport(box, paged) {
    const boxRect = box.getBoundingClientRect();
    let top = boxRect.top;
    let bottom = boxRect.bottom;
    if (paged) {
      const style = root.getComputedStyle?.(box);
      top += parseFloat(style?.paddingTop) || 0;
      bottom -= parseFloat(style?.paddingBottom) || 0;
    }
    const bar = dom.bar;
    if (bar && !bar.classList.contains('hidden')) {
      const barRect = bar.getBoundingClientRect();
      const overlaps = barRect.height > 0 && barRect.left < boxRect.right && barRect.right > boxRect.left;
      if (overlaps && barRect.top > top + 40 && barRect.top < bottom) bottom = barRect.top;
    }
    return { top, bottom: Math.max(top + 1, bottom) };
  }

  /** 正在读的那一句（系统朗读）或那一段（音色）在屏幕上的位置：首行的上下沿和末行的下沿。 */
  function followTarget(element, domRange) {
    const rects = domRange ? [...(domRange.getClientRects?.() || [])].filter((rect) => rect.height > 0) : [];
    if (rects.length) {
      return { top: rects[0].top, firstBottom: rects[0].bottom, bottom: rects[rects.length - 1].bottom };
    }
    const rect = element.getBoundingClientRect();
    const lineHeight = parseFloat(root.getComputedStyle?.(element)?.lineHeight) || 0;
    return { top: rect.top, firstBottom: lineHeight > 0 ? Math.min(rect.bottom, rect.top + lineHeight) : rect.bottom, bottom: rect.bottom };
  }

  /**
   * 自动跟随翻页。
   * 翻页模式：正在读的这一句第一行不在这一页上就翻页（可能连翻几页），直到它出现。
   * 以前按整段算，而且拿正文框（含页边距）比：段落跨页时要等下一段开始才翻，
   * 读到页底遮罩或播放条底下的那几行时也不翻（#467）。
   * 滚动模式：这一句不在看得见的范围里，就平滑滚到上三分之一。
   */
  function followElement(element, domRange = null) {
    const box = root.document?.getElementById('readerContent');
    if (!box || !element) return;
    const paged = readerState()?.pageMode === 'paged';
    if (paged) {
      if (typeof root.turnReaderPage !== 'function') return;
      for (let round = 0; round < FOLLOW_MAX_PAGE_TURNS; round += 1) {
        const view = readerViewport(box, true);
        const target = followTarget(element, domRange);
        const before = Number(box.scrollTop || 0);
        const max = box.scrollHeight - box.clientHeight;
        let direction = 0;
        if (target.firstBottom > view.bottom + 1 && before < max - 1) direction = 1;
        // 整句都在这一页上面才往回翻：从上一页接过来的半句不算。
        else if (target.bottom <= view.top + 1 && before > 1) direction = -1;
        if (!direction) return;
        root.turnReaderPage(direction, { source: 'listen' });
        if (Math.abs(Number(box.scrollTop || 0) - before) < 1) return;
      }
      return;
    }
    const view = readerViewport(box, false);
    const target = followTarget(element, domRange);
    if (target.top >= view.top && target.bottom <= view.bottom) return;
    const boxRect = box.getBoundingClientRect();
    const top = box.scrollTop + (target.top - boxRect.top) - (view.top - boxRect.top) - (view.bottom - view.top) * 0.3;
    if (typeof box.scrollTo === 'function') box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    else box.scrollTop = Math.max(0, top);
  }

  /**
   * Issue #467：阅读器当前这一页从哪儿开始，换成「第几章、第几段、段里第几个字」。
   * 取第一个末行还露在这一页上的段落；段落是从上一页接过来的，就找这一页第一行
   * 在段里的位置（按句子的 Range 量）。
   */
  function readerPageStart() {
    const box = root.document?.getElementById('readerContent');
    if (!box || !readerShowsBook()) return null;
    const paged = readerState()?.pageMode === 'paged';
    const view = readerViewport(box, paged);
    const nodes = root.document.querySelectorAll(
      '#readerContentInner .reader-chapter-section .reader-paragraph[data-para-index]:not(.reader-image-paragraph)',
    );
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= view.top + 1) continue;
      if (rect.top >= view.bottom) return null;
      const section = node.closest('.reader-chapter-section');
      const chapterIndex = Number(section?.dataset?.chapterIndex);
      const para = Number(node.dataset.paraIndex);
      if (!Number.isInteger(chapterIndex) || !Number.isInteger(para)) continue;
      const text = (node.querySelector('.reader-paragraph-text') || node).textContent.trim();
      if (!text) continue;
      let offset = 0;
      if (rect.top < view.top - 1) {
        // 段落从上一页接过来。翻页模式：从末行露在这一页上的那一句读起（跨页的那句整句读）。
        // 滚动模式：从第一句开头就在屏幕里的句子读起，免得为了半句话又往回滚。
        offset = -1;
        for (const sentence of splitSentences(text)) {
          const range = textRange(node, sentence.start, sentence.end);
          const rects = range ? [...(range.getClientRects?.() || [])].filter((item) => item.height > 0) : [];
          if (!rects.length) continue;
          const visible = paged
            ? rects[rects.length - 1].bottom > view.top + 1
            : rects[0].top >= view.top - 1;
          if (visible) {
            offset = sentence.start;
            break;
          }
        }
        // 这一段剩下的句子开头都不在屏幕里：从下一段读起。
        if (offset < 0) continue;
      }
      return { chapterIndex, para, offset };
    }
    return null;
  }

  /** 句子计划里，从 start 这个位置开始读的那一句（包含这个位置或在它后面的第一句）。 */
  function sentenceIndexAt(sentences, start) {
    if (!start) return -1;
    return (sentences || []).findIndex((sentence) => sentence.para > start.para
      || (sentence.para === start.para && sentence.end > start.offset));
  }

  let readerNavTimer = 0;
  let readerNavStarted = 0;

  /** 阅读器通知：用户自己翻了页或换了章（见 app.js noteReaderNavigation）。 */
  function onReaderNavigated() {
    if (!session.active || !prefs.follow || !readerShowsBook()) return;
    if (readerNavTimer) root.clearTimeout(readerNavTimer);
    else readerNavStarted = Date.now();
    // 连着翻好几页只在停下来以后重新起读一次；也给翻页对齐、图片排版留一点时间。
    readerNavTimer = root.setTimeout(() => {
      readerNavTimer = 0;
      void syncToReaderPage();
    }, READER_NAV_SETTLE_MS);
  }

  async function syncToReaderPage() {
    if (!session.active || !prefs.follow || !readerShowsBook()) return;
    if (readerState()?.loading || session.loading) {
      if (Date.now() - readerNavStarted < READER_NAV_WAIT_MS) {
        readerNavTimer = root.setTimeout(() => { readerNavTimer = 0; void syncToReaderPage(); }, READER_NAV_SETTLE_MS);
      }
      return;
    }
    const start = readerPageStart();
    if (!start || !chapterAt(start.chapterIndex)) return;
    if (session.source === 'tts') {
      const sameChapter = start.chapterIndex === session.index;
      const sentences = sameChapter
        ? session.sentences
        : buildSentencePlan(await chapterParagraphs(start.chapterIndex).catch(() => []));
      const index = Math.max(0, sentenceIndexAt(sentences, start));
      if (sameChapter && index === session.sentenceIndex) return;
      if (!session.playing) {
        // 暂停着：只把位置挪过去，点继续时从这一页读。
        if (!sameChapter) {
          session.index = start.chapterIndex;
          session.sentences = sentences;
        }
        session.sentenceIndex = index;
        saveProgress();
        updateUi();
        return;
      }
      if (!sameChapter) {
        await playChapter(start.chapterIndex, { sentence: index });
        return;
      }
      const token = ++session.token;
      // 原生朗读的 speak 自己会打断上一句（QUEUE_FLUSH）；网页朗读要先 cancel，否则排在后面。
      if (ttsEngine?.kind !== 'native') ttsEngine?.stop();
      session.sentenceIndex = index;
      saveProgress();
      speakNext(token);
      return;
    }
    if (session.source === 'audio') {
      if (start.chapterIndex !== session.index) {
        if (!session.playing) return;
        session.pendingSeek = { index: start.chapterIndex, para: start.para };
        await playChapter(start.chapterIndex);
        return;
      }
      seekAudioToParagraph(start.para);
    }
  }

  /** 音色朗读：跳到这一段对应的第一条字幕。还没有字幕（没对上）就不动。 */
  function seekAudioToParagraph(para) {
    if (!audio || !session.cues.length) return false;
    const cueIndex = session.cueParagraphs.findIndex((value) => value >= para);
    if (cueIndex < 0) return false;
    const target = Number(session.cues[cueIndex]?.start_ms || 0) / 1000;
    const current = Number(audio.currentTime || 0);
    // 已经在读这一段：不来回跳。
    if (session.cueParagraphs[session.cueIndex] === session.cueParagraphs[cueIndex] && current >= target) return false;
    try { audio.currentTime = target; } catch (_) { return false; }
    saveProgress();
    return true;
  }

  /** 听到下一章时，阅读器也跟着翻过去。 */
  async function followChapter(index) {
    const reader = readerState();
    if (!prefs.follow || !readerShowsBook() || reader.currentIndex === index) return;
    if (typeof root.loadReaderChapter === 'function') {
      try { await root.loadReaderChapter(index); } catch (_) { /* 阅读器自己会报错 */ }
    }
  }

  // ---- 系统朗读 ----

  function speakNext(token) {
    if (token !== session.token || !session.playing) return;
    if (checkSleepTimer()) return;
    const sentence = session.sentences[session.sentenceIndex];
    if (!sentence) {
      void chapterFinished(token);
      return;
    }
    highlight(sentence.para, sentence);
    updateUi();
    ttsEngine.speak(sentence.text, {
      rate: prefs.rate,
      voiceURI: prefs.voiceURI,
      onend: () => {
        if (token !== session.token) return;
        session.sentenceIndex += 1;
        if (session.sentenceIndex % 5 === 0) saveProgress();
        speakNext(token);
      },
      onerror: (error) => {
        if (token !== session.token) return;
        session.playing = false;
        session.error = String(error || '');
        toast('系统朗读出错，已暂停', 'error');
        updateUi();
      },
    });
  }

  async function startTtsChapter(index, sentence = 0) {
    const token = ++session.token;
    const engine = await resolveTtsEngine();
    if (!engine) {
      toast(ttsUnavailableMessage(ttsUnavailableReason), 'error');
      return stop();
    }
    session.loading = true;
    updateUi();
    const paragraphs = await chapterParagraphs(index).catch(() => []);
    if (token !== session.token) return;
    session.loading = false;
    session.paragraphs = paragraphs;
    session.sentences = buildSentencePlan(paragraphs);
    session.sentenceIndex = Math.min(sentence, Math.max(0, session.sentences.length - 1));
    session.playing = true;
    updateMediaSession();
    speakNext(token);
  }

  // ---- 真人 / AI 音色 ----

  function audioKey(bookId, chapter, toneId) {
    return `${bookId}:${chapter?.item_id}:${toneId}`;
  }

  function audioBookId() {
    return session.source === 'narrator' ? session.narratorId : session.bookId;
  }

  function chapterAudioKey(index) {
    const chapter = chapterAt(index);
    if (!chapter) return '';
    return audioKey(audioBookId(), chapter, session.source === 'narrator' ? '0' : session.toneId);
  }

  function logListenState(detail) {
    try {
      root.fanqieClientLog?.('info', `listen_state ${detail}`, 'listen_media');
    } catch (_) {
      // 日志不能影响听书。
    }
  }

  function requestChapterAudio(bookId, chapter, toneId, localOnly, skipLocal = false) {
    const payload = { book_id: bookId, item_id: String(chapter.item_id), tone_id: toneId };
    // #495：交给系统播放器时后端把音频写成本机文件，只回路径，不再转 base64。
    const native = audioOnNative;
    if (native) payload.want_path = true;
    // local_only：只查后端缓存和“下载音频”存下的文件，没有就报错，不联网（#485）。
    if (localOnly) payload.local_only = true;
    // skip_local：本机那份放不出来，跳过缓存和下载好的文件直接联网（#496）。
    if (skipLocal) payload.skip_local = true;
    return withTimeout(callApi('audio_chapter', payload), AUDIO_FETCH_TIMEOUT_MS)
      .catch((error) => {
        if (error?.code === 'timeout') logListenState(`audio_chapter_timeout ms=${AUDIO_FETCH_TIMEOUT_MS}`);
        throw error;
      })
      .then((result) => {
        const info = {
          duration: Number(result.duration) || 0,
          local: Boolean(result.offline || result.cached),
          offline: Boolean(result.offline),
          mime: String(result.mime || ''),
          size: Number(result.size) || 0,
        };
        if (native) {
          if (!result?.path) throw new Error('no audio path');
          return { url: String(result.path), native: true, ...info };
        }
        const blob = new Blob([base64ToBytes(result.data)], { type: result.mime || 'audio/mp4' });
        return {
          url: URL.createObjectURL(blob),
          duration: Number(result.duration) || 0,
          local: Boolean(result.offline || result.cached),
          offline: Boolean(result.offline),
          mime: String(result.mime || ''),
          size: Number(result.size) || 0,
        };
      });
  }

  function fetchChapterAudio(index, { localOnly = false } = {}) {
    const chapter = chapterAt(index);
    if (!chapter) return Promise.reject(new Error('no chapter'));
    const bookId = audioBookId();
    const toneId = session.source === 'narrator' ? '0' : session.toneId;
    const key = audioKey(bookId, chapter, toneId);
    if (refetchOnline.delete(key)) {
      if (localOnly) return Promise.reject(new Error('local audio damaged'));
      const fresh = requestChapterAudio(bookId, chapter, toneId, false, true);
      audioCache.set(key, fresh);
      return fresh;
    }
    const existing = audioCache.get(key);
    if (existing && (localOnly || !existing.localOnly)) return existing;
    if (existing) {
      // 只查本地的预取还在跑（或已经取到）：取到就用它，本地没有再照常去取。
      const chained = existing.catch(() => requestChapterAudio(bookId, chapter, toneId, false));
      audioCache.set(key, chained);
      return chained;
    }
    const promise = requestChapterAudio(bookId, chapter, toneId, localOnly);
    if (localOnly) promise.localOnly = true;
    audioCache.set(key, promise);
    return promise;
  }

  /** 提前取后面几章的音频（Legado 的做法），切章不用等。 */
  function prefetchAhead(index) {
    if (!prefs.prefetch || session.source === 'tts') return;
    for (let step = 1; step <= PREFETCH_CHAPTERS; step += 1) {
      if (chapterAt(index + step)) fetchChapterAudio(index + step).catch(() => {});
    }
  }

  /**
   * #485：上一章以前不预取，点“上一章”要等读文件或联网，“下一章”却是秒出。
   * 现在也提前把上一章准备好，但只用后端缓存和下载好的文件，不为它多发联网请求。
   */
  function prefetchBehind(index) {
    if (!prefs.prefetch || session.source === 'tts' || !chapterAt(index - 1)) return;
    fetchChapterAudio(index - 1, { localOnly: true }).catch(() => {});
  }

  /** 记下这一章放到哪里；音频坏了重新装时从这里接着放（#485）。 */
  function audioPositionFor(key) {
    return key && audioPosition.key === key ? audioPosition.seconds : 0;
  }

  /** #485：audio 里的这段音频不能再用了：再点播放要重新装，缓存里的也拿掉重新取。 */
  function invalidateLoadedAudio(key = loadedAudioKey) {
    if (key) audioCache.drop(key);
    if (loadedAudioKey === key) loadedAudioKey = '';
  }

  function canAutoReload(key) {
    const last = audioErrorReloads.get(key) || 0;
    if (last && Date.now() - last < AUDIO_ERROR_RETRY_MS) return false;
    audioErrorReloads.set(key, Date.now());
    if (audioErrorReloads.size > 20) audioErrorReloads.delete(audioErrorReloads.keys().next().value);
    return true;
  }

  /** #495：有声书用系统播放器还是 WebView 放。系统播放器要锁屏控制开着（服务替它管音频焦点）。 */
  async function resolveAudioEngine() {
    if (nativeAudioDisabled || !hasApi() || !nativeMediaEnabled(storage(), nativeMediaDefault())) return false;
    return nativeAudioProbe();
  }

  /** 换播放方式：旧的音频元素停掉，缓存里的音频（路径或 blob）对新方式没用，一起清掉。 */
  function switchAudioEngine(native) {
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
    }
    audio = null;
    audioCache.clear();
    blobUrl = '';
    loadedAudioKey = '';
    audioOnNative = native;
    logListenState(`audio_engine native=${native ? 1 : 0}`);
  }

  function ensureAudioElement() {
    if (audio) return audio;
    const element = audioOnNative ? createNativeAudioElement(callApi) : new root.Audio();
    audio = element;
    audio.preload = 'auto';
    // 换过播放方式后，旧元素上迟到的事件不算数。
    const current = (fn) => (...args) => { if (audio === element) return fn(...args); return undefined; };
    audio.addEventListener('timeupdate', current(onAudioTime));
    audio.addEventListener('ended', current(() => { void chapterFinished(session.token); }));
    audio.addEventListener('pause', current(() => {
      // 系统抢走音频（来电、别的应用开始放声音、拔耳机）时浏览器会自己暂停。
      // 音频出错导致的暂停交给 error 处理（#485）。
      if (session.playing && !audio.ended && !audio.error && session.source !== 'tts') {
        logListenState(`system_pause hidden=${root.document?.visibilityState === 'hidden'}`);
        session.playing = false;
        resumeAfterInterruption = false;
        saveProgress();
        updateUi();
      }
    }));
    audio.addEventListener('play', current(() => {
      if (!session.playing && session.source !== 'tts') {
        session.playing = true;
        updateUi();
      }
    }));
    // 真正出声了：告诉原生层不用再“缓冲中”，临时叫醒的页面也可以放回后台（#482）。
    audio.addEventListener('playing', current(() => {
      if (session.source === 'tts') return;
      if (element.isNativeAudio) nativeAudioFailures = 0;
      session.audible = true;
      syncNativeMedia();
    }));
    const notAudible = current(() => {
      if (!session.audible) return;
      session.audible = false;
      syncNativeMedia();
    });
    audio.addEventListener('pause', notAudible);
    audio.addEventListener('waiting', notAudible);
    audio.addEventListener('emptied', notAudible);
    // #485：以前出错后只把 playing 改成 false，audio 里还是那段坏掉的音频，再点播放
    // 只会对它调 play()，怎么点都没声音，只有关掉听书（stop 清掉 src 和缓存）才恢复。
    // 现在出错就把这段音频作废；正在放时自己出错的，按原位置重新装一次接着放。
    audio.addEventListener('error', current(() => {
      if (session.source === 'tts') return;
      const key = loadedAudioKey;
      const wasPlaying = session.playing;
      const code = Number(element.error?.code || 0);
      const hidden = root.document?.visibilityState === 'hidden';
      const info = loadedAudioInfo;
      logListenState(`audio_error code=${code} playing=${wasPlaying} hidden=${hidden} local=${info.local ? 1 : 0} offline=${info.offline ? 1 : 0} mime=${info.mime || '-'} size=${info.size || 0} native=${element.isNativeAudio ? 1 : 0}`);
      session.playing = false;
      if (!session.active || !key) return updateUi();
      invalidateLoadedAudio(key);
      // #495：系统播放器连着出错（重取、重装都不行）就退回 WebView 播放，这次打开应用不再用它。
      if (element.isNativeAudio) {
        nativeAudioFailures += 1;
        if (nativeAudioFailures >= NATIVE_AUDIO_MAX_FAILURES && key === chapterAudioKey(session.index)) {
          logListenState('native_audio_fallback');
          nativeAudioDisabled = true;
          const position = audioPositionFor(key);
          switchAudioEngine(false);
          if (wasPlaying || session.loading) void playChapter(session.index, { position });
          else updateUi();
          return;
        }
      }
      // #496：本机存的这一章解码失败（文件坏了或不完整），重新装还是同一份、还是失败，
      // 以前连着失败两次就停下。现在跳过本机那份联网重取一次；取不到（比如断网）会像音色不可用一样
      // 改用系统朗读。用户刚点了播放、音频还没响就报错的也算。
      if ((code === 3 || code === 4) && info.local && key === chapterAudioKey(session.index)
        && (wasPlaying || session.loading) && !refetchedKeys.has(key)) {
        refetchedKeys.add(key);
        if (refetchedKeys.size > 20) refetchedKeys.delete(refetchedKeys.values().next().value);
        refetchOnline.add(key);
        logListenState('audio_error_refetch');
        void playChapter(session.index, { position: audioPositionFor(key) });
        return;
      }
      if (wasPlaying && key === chapterAudioKey(session.index) && canAutoReload(key)) {
        logListenState('audio_error_reload');
        void playChapter(session.index, { position: audioPositionFor(key) });
        return;
      }
      toast('音频播放失败', 'error');
      updateUi();
    }));
    return audio;
  }

  function onAudioTime() {
    if (!audio || session.source === 'tts') return;
    if (checkSleepTimer()) return;
    const ms = audio.currentTime * 1000;
    if (loadedAudioKey && !audio.error) audioPosition = { key: loadedAudioKey, seconds: Number(audio.currentTime) || 0 };
    const cueIndex = cueIndexAt(session.cues, ms);
    if (cueIndex !== session.cueIndex) {
      session.cueIndex = cueIndex;
      const para = session.cueParagraphs[cueIndex] ?? -1;
      if (para >= 0) highlight(para, null);
    }
    updateProgressUi();
    // #413：边听边记，不只在暂停、切章和切后台时记。
    if (session.playing && Date.now() - lastProgressSave >= PROGRESS_SAVE_MS) saveProgress();
  }

  async function startAudioChapter(index, position = 0) {
    const token = ++session.token;
    session.loading = true;
    session.cues = [];
    session.cueParagraphs = [];
    session.cueIndex = -1;
    clearHighlight();
    updateUi();
    const useNative = await resolveAudioEngine();
    if (token !== session.token) return;
    if (useNative !== audioOnNative) switchAudioEngine(useNative);
    let item;
    try {
      item = await fetchChapterAudio(index);
    } catch (error) {
      if (token !== session.token) return;
      session.loading = false;
      session.playing = false;
      session.error = String(error?.message || error || '');
      // AI 音色取不到时自动改用系统朗读，尽量不断。
      if (session.source === 'audio' && (await resolveTtsEngine())) {
        toast('音色暂不可用，已改用系统朗读', 'warning');
        session.source = 'tts';
        return startTtsChapter(index, 0);
      }
      toast('听书音频加载失败', 'error');
      return updateUi();
    }
    if (token !== session.token) return;
    const element = ensureAudioElement();
    blobUrl = item.url;
    loadedAudioKey = chapterAudioKey(index);
    loadedAudioInfo = { local: Boolean(item.local), offline: Boolean(item.offline), mime: item.mime || '', size: item.size || 0 };
    audioPosition = { key: loadedAudioKey, seconds: position > 0 ? position : 0 };
    session.audible = false;
    element.src = item.url;
    // 先换掉 src 再放掉上一段：播放中被淘汰的那段音频这时才释放。
    audioCache.setPlaying(item.url);
    element.playbackRate = prefs.rate;
    if (position > 0 && element.isNativeAudio) {
      // 系统播放器装的时候就从这里开始。
      element.currentTime = position;
    } else if (position > 0) {
      element.addEventListener('loadedmetadata', () => { element.currentTime = position; }, { once: true });
    }
    session.loading = false;
    session.playing = true;
    updateMediaSession();
    try {
      await element.play();
    } catch (error) {
      // 自动播放策略：等用户再点一次播放。
      if (token === session.token) logListenState(`play_rejected name=${String(error?.name || 'unknown')} hidden=${root.document?.visibilityState === 'hidden'}`);
      session.playing = false;
    }
    updateUi();
    prefetchAhead(index);
    prefetchBehind(index);
    void loadTimeline(token, index);
  }

  async function loadTimeline(token, index) {
    const chapter = chapterAt(index);
    if (!chapter || session.source === 'narrator') return;
    try {
      const [timeline, paragraphs] = await Promise.all([
        callApi('audio_timeline', { item_id: String(chapter.item_id), tone_id: session.toneId || '0', genre: '1' }),
        chapterParagraphs(index),
      ]);
      if (token !== session.token) return;
      session.paragraphs = paragraphs;
      session.cues = Array.isArray(timeline?.cues) ? timeline.cues : [];
      session.cueParagraphs = matchCuesToParagraphs(session.cues, paragraphs);
      const pending = session.pendingSeek;
      session.pendingSeek = null;
      if (pending && pending.index === index && pending.para > 0) seekAudioToParagraph(pending.para);
    } catch (_) {
      /* 没有字幕只是不高亮。 */
    }
  }

  // ---- 公共流程 ----

  function stopEngines() {
    ttsEngine?.stop();
    if (audio) {
      audio.pause();
    }
  }

  async function playChapter(index, { sentence = 0, position = 0 } = {}) {
    if (!chapterAt(index)) return stop();
    stopEngines();
    session.index = index;
    session.error = '';
    void followChapter(index);
    if (session.source === 'tts') await startTtsChapter(index, sentence);
    else await startAudioChapter(index, position);
    saveProgress();
  }

  async function chapterFinished(token) {
    if (token !== session.token) return;
    const result = sleepAfterChapter(session.sleep);
    session.sleep = result.sleep;
    if (result.stop) {
      pause();
      toast('定时已到，听书已暂停');
      return;
    }
    if (!chapterAt(session.index + 1)) {
      session.playing = false;
      clearHighlight();
      toast('已经听完最后一章');
      updateUi();
      return;
    }
    await playChapter(session.index + 1);
  }

  function checkSleepTimer() {
    if (!sleepExpired(session.sleep)) return false;
    session.sleep = parseSleepOption('off');
    pause();
    toast('定时已到，听书已暂停');
    return true;
  }

  function setSleep(option) {
    session.sleep = parseSleepOption(option);
    if (sleepTimer) root.clearInterval(sleepTimer);
    sleepTimer = session.sleep.mode === 'time' ? root.setInterval(() => {
      if (session.playing) checkSleepTimer();
      if (!pageHidden()) updateSleepUi();
    }, 1000) : 0;
    updateUi();
  }

  function pause() {
    // #485：正在取下一章时暂停，那次加载会因为 token 变了半路退出，不会再把 loading 清掉。
    // 以前这里不清，界面一直停在“正在加载…”，播放、暂停都没反应，只能关掉听书重开。
    if (session.loading) logListenState('cancel_loading');
    session.loading = false;
    session.playing = false;
    session.token += 1;
    ttsEngine?.stop();
    audio?.pause();
    saveProgress();
    updateUi();
  }

  async function resume() {
    if (!session.active) return;
    // 只有 audio 里装的就是当前这一章时才原地接着放；换章没装好就暂停了，要重新取这一章（#485）。
    // 音频出过错（audio.error）的不能再对它 play()，要按原位置重新装。
    const key = session.source !== 'tts' ? chapterAudioKey(session.index) : '';
    if (key && audio?.src && !audio.ended && !audio.error && blobUrl && loadedAudioKey === key) {
      const token = ++session.token;
      session.playing = true;
      session.audible = false;
      try {
        await audio.play();
      } catch (error) {
        const name = String(error?.name || '');
        if (token === session.token) logListenState(`play_rejected name=${name || 'unknown'} hidden=${root.document?.visibilityState === 'hidden'}`);
        session.playing = false;
        // 不是自动播放策略拦下的，也不是用户马上又按了暂停：这段音频已经放不了，重新装。
        if (token === session.token && name !== 'NotAllowedError' && name !== 'AbortError') {
          invalidateLoadedAudio(key);
          await playChapter(session.index, { position: audioPositionFor(key) });
          return;
        }
      }
      updateUi();
      return;
    }
    // 放完了的（比如最后一章）从头放；换章没装好的新章也从头，记下的位置只属于那一章。
    const position = audio?.ended ? 0 : audioPositionFor(key);
    await playChapter(session.index, { sentence: session.sentenceIndex, position });
  }

  function togglePlay() {
    if (session.playing || session.loading) pause();
    else void resume();
  }

  function step(direction) {
    const target = session.index + direction;
    if (!chapterAt(target)) {
      toast(direction > 0 ? '已经是最后一章' : '已经是第一章');
      return;
    }
    void playChapter(target);
  }

  function setRate(value) {
    prefs.rate = normalizeRate(value);
    savePrefs();
    if (audio) audio.playbackRate = prefs.rate;
    // 系统朗读改语速要从当前句重新开始。
    if (session.source === 'tts' && session.playing) void playChapter(session.index, { sentence: session.sentenceIndex });
    updateUi();
  }

  /** value: 'tts' | 'tone:<id>' | 'narrator:<abookId>' */
  async function setSource(value) {
    const [kind, id = ''] = String(value).split(':');
    const wasPlaying = session.playing;
    pause();
    if (kind === 'tts') {
      session.source = 'tts';
      session.toneId = '';
      prefs.source = 'tts';
    } else if (kind === 'tone') {
      session.source = 'audio';
      session.toneId = id;
      prefs.source = 'audio';
      prefs.toneId = id;
    } else if (kind === 'narrator') {
      const loaded = await loadNarrator(id);
      if (!loaded) return updateUi();
    }
    if (kind !== 'narrator') await restoreBookChapters();
    savePrefs();
    if (wasPlaying || kind === 'narrator') await playChapter(session.index);
    else updateUi();
  }

  /**
   * #478：取音色列表；取到就记下来，取不到（断网）时用上次记下的，这样下载过的
   * 有声书章节断网也照样用音频听，而不是退回系统朗读。
   */
  async function loadTones(bookId) {
    try {
      const tones = await callApi('audio_tones', { book_id: bookId });
      if (compactTones(tones)) {
        writeJson(storage(), TONES_KEY, updateTonesStore(readJson(storage(), TONES_KEY, {}), bookId, tones));
      }
      return tones;
    } catch (_) {
      return cachedTones(readJson(storage(), TONES_KEY, {}), bookId);
    }
  }

  /** 真人讲书是另一本有声书：用它自己的目录，尽量停在同一序号。 */
  async function loadNarrator(abookId) {
    try {
      const detail = await callApi('book_detail', { book_id: abookId, include_chapters: true });
      const chapters = detail?.chapters || detail?.directory?.chapters || [];
      if (!chapters.length) throw new Error('empty');
      if (!session.bookChapters) session.bookChapters = session.chapters;
      session.chapters = chapters;
      session.narratorId = abookId;
      session.source = 'narrator';
      session.toneId = '0';
      session.index = Math.min(session.index, chapters.length - 1);
      return true;
    } catch (_) {
      toast('真人讲书目录加载失败', 'error');
      return false;
    }
  }

  async function restoreBookChapters() {
    if (session.bookChapters) {
      session.chapters = session.bookChapters;
      session.bookChapters = null;
      session.narratorId = '';
      session.index = Math.min(session.index, session.chapters.length - 1);
    }
  }

  function seek(seconds) {
    if (!audio || session.source === 'tts' || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.min(Math.max(0, seconds), audio.duration);
    updateProgressUi();
    syncNativeMedia({ force: true });
  }

  function stop() {
    saveProgress();
    session.token += 1;
    session.active = false;
    session.playing = false;
    session.loading = false;
    stopEngines();
    clearHighlight();
    if (audio) audio.removeAttribute('src');
    audioCache.clear();
    blobUrl = '';
    loadedAudioKey = '';
    audioPosition = { key: '', seconds: 0 };
    audioErrorReloads.clear();
    setSleep('off');
    closePanel();
    if (root.navigator?.mediaSession) root.navigator.mediaSession.playbackState = 'none';
    updateUi();
  }

  /** #413：上次听到的地方和阅读器当前章不同，问用户从哪里开始；没法问时接着上次听。 */
  async function askResume(point, readerIndex) {
    const title = point.chapterTitle || tr('第{n}章').replace('{n}', point.index + 1);
    if (typeof root.showConfirm !== 'function') return true;
    const lines = [tr('上次听到：{title}').replace('{title}', title)];
    if (point.source !== 'narrator' && session.chapters[readerIndex]) {
      lines.push(tr('正在阅读：{title}').replace('{title}', chapterTitle(readerIndex)));
    }
    try {
      const choice = await root.showConfirm({
        title: tr('继续听书'),
        message: lines.join('\n'),
        confirmText: tr('接着上次听'),
        cancelText: tr('从当前章节听'),
        tone: 'default',
      });
      return choice === true;
    } catch (_) {
      return true;
    }
  }

  /**
   * 从阅读器开始听书：同一本书只是打开面板；换书时如果记得上次听到哪里（#413），
   * 和阅读器当前章一样就直接接着听，不一样就问一句，否则从阅读器当前章开始。
   */
  async function startFromReader() {
    const reader = readerState();
    if (!reader?.bookId || !reader.chapters?.length) {
      toast('请先打开一本书');
      return;
    }
    if (session.active && session.bookId === reader.bookId) {
      openPanel();
      return;
    }
    if (session.active) stop();
    const readerIndex = Math.max(0, reader.currentIndex);
    Object.assign(session, {
      active: true,
      bookId: reader.bookId,
      bookName: reader.bookName || '',
      chapters: reader.chapters.slice(),
      bookChapters: null,
      narratorId: '',
      index: readerIndex,
      tones: null,
      source: '',
      toneId: '',
      sentenceIndex: 0,
    });
    const startId = ++startSeq;
    openPanel();
    session.loading = true;
    updateUi();
    const local = typeof root.isLocalBook === 'function' && root.isLocalBook(session.bookId);
    const bookId = session.bookId;
    const [tones, engine] = await Promise.all([
      local ? Promise.resolve(null) : loadTones(bookId),
      resolveTtsEngine(),
    ]);
    if (startId !== startSeq || !session.active) return;
    session.tones = tones;
    const choice = chooseSource(prefs, tones, Boolean(engine));
    if (!choice.source) {
      session.loading = false;
      toast('这本书暂时没有可用的听书方式', 'error');
      return stop();
    }
    session.source = choice.source;
    session.toneId = choice.toneId;
    const point = resumePoint(readJson(storage(), PROGRESS_KEY, {})[session.bookId], session.chapters, tones?.narrators);
    let resume = Boolean(point);
    if (resumeNeedsChoice(point, readerIndex)) {
      resume = await askResume(point, readerIndex);
      if (startId !== startSeq || !session.active) return;
    }
    if (resume && point.source === 'narrator') {
      if (await loadNarrator(point.narratorId)) {
        if (startId !== startSeq || !session.active) return;
        const found = point.chapterId
          ? session.chapters.findIndex((chapter) => String(chapter?.item_id || '') === point.chapterId)
          : -1;
        session.index = found >= 0 ? found : Math.min(point.index, session.chapters.length - 1);
        renderSourceOptions();
        await playChapter(session.index, { position: found >= 0 || point.index < session.chapters.length ? point.position : 0 });
        return;
      }
      resume = false;
    }
    let options = {};
    if (resume) {
      session.index = point.index;
      // 换过音源（系统朗读 ⇄ 音频）时只接回章节，句子和播放位置对不上。
      const sameSource = point.source === session.source;
      options = sameSource ? { sentence: point.sentence, position: point.position } : {};
      if (point.index !== readerIndex) toast(tr('接着上次听：{title}').replace('{title}', chapterTitle(point.index)));
    }
    renderSourceOptions();
    await playChapter(session.index, options);
  }

  // ---- 锁屏 / 通知栏 / 耳机按键（Media Session） ----

  function updateMediaSession() {
    const mediaSession = root.navigator?.mediaSession;
    if (!mediaSession) return;
    try {
      if (typeof root.MediaMetadata === 'function') {
        mediaSession.metadata = new root.MediaMetadata({
          title: chapterTitle(),
          artist: session.bookName,
          album: tr('听书'),
        });
      }
      mediaSession.playbackState = session.playing ? 'playing' : 'paused';
    } catch (_) { /* 部分 WebView 只实现了一半 */ }
  }

  function bindMediaSession() {
    const mediaSession = root.navigator?.mediaSession;
    if (!mediaSession?.setActionHandler) return;
    const handlers = {
      play: () => { if (session.active) void resume(); },
      pause: () => { if (session.active) pause(); },
      stop: () => { if (session.active) stop(); },
      previoustrack: () => { if (session.active) step(-1); },
      nexttrack: () => { if (session.active) step(1); },
      seekto: (details) => seek(Number(details?.seekTime)),
      seekbackward: () => seek((audio?.currentTime || 0) - 15),
      seekforward: () => seek((audio?.currentTime || 0) + 15),
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { mediaSession.setActionHandler(action, handler); } catch (_) { /* 不支持的动作 */ }
    }
  }

  // ---- 听书锁屏和后台控制（参考 fqapp）：开关打开时才同步给原生层 ----

  function nativeMediaController() {
    if (!nativeMedia && hasApi()) {
      nativeMedia = createNativeMediaController(callApi, () => nativeMediaEnabled(storage(), nativeMediaDefault()));
      nativeMedia.onAction(onNativeMediaAction);
    }
    return nativeMedia;
  }

  function syncNativeMedia(options) {
    // 开关关着且从没开过通知时什么也不做，连控制器都不建。
    if (!nativeMedia?.active && !nativeMediaEnabled(storage(), nativeMediaDefault())) return;
    const state = nativeMediaState(session, { title: chapterTitle(), rate: prefs.rate, media: audio });
    void nativeMediaController()?.sync(state, options);
  }

  /** 通知栏、锁屏、耳机键和音频焦点产生的动作。 */
  /**
   * 锁屏、通知栏、耳机按钮进诊断日志（#474）：按了什么、页面是不是在后台、
   * 点播放后有没有真的播起来。只记状态，不记书名和正文。
   */
  function logNativeMediaAction(action, interruption, extra = '') {
    try {
      const hidden = root.document?.visibilityState === 'hidden';
      const detail = [
        `action=${action}`,
        `source=${session.source || ''}`,
        `hidden=${hidden}`,
        session.loading ? 'loading=true' : '',
        interruption ? `interruption=${interruption}` : '',
        extra,
      ].filter(Boolean).join(' ');
      root.fanqieClientLog?.('info', `listen_media ${detail}`, 'listen_media');
    } catch (_) {
      // 日志不能影响听书。
    }
  }

  function onNativeMediaAction(action, interruption = '', woke = false) {
    if (!session.active) return;
    // woke：原生层为这次按键把后台页面临时叫醒了（#482）。
    logNativeMediaAction(action, interruption, woke ? 'woke=true' : '');
    if (action === 'play') {
      if (!session.playing && !session.loading) {
        const startedAt = Date.now();
        const report = (failed) => logNativeMediaAction(
          'play_result',
          '',
          [
            `playing=${!failed && Boolean(session.playing || session.loading)}`,
            `audible=${!failed && session.audible}`,
            `ms=${Date.now() - startedAt}`,
            woke ? 'woke=true' : '',
            failed ? 'failed=true' : '',
          ].filter(Boolean).join(' '),
        );
        void resume().then(() => report(false), () => report(true));
      }
    } else if (action === 'pause') {
      if (session.playing || session.loading) pause();
    } else if (action === 'prev') {
      step(-1);
    } else if (action === 'next') {
      step(1);
    } else if (action === 'stop') {
      stop();
      return;
    }
    // 原生层会先把按钮状态改掉，这里再把真实状态写回去。
    syncNativeMedia({ force: true });
  }

  /** 设置里切换开关后调用：打开就把正在听的推过去，关掉就收起通知。 */
  function refreshNativeMedia() {
    syncNativeMedia({ force: true });
  }

  // ------------------------------------------------------------ 界面 ----

  function el(tag, attrs = {}, text = '') {
    const node = root.document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'className') node.className = value;
      else node.setAttribute(key, value);
    }
    if (text) node.textContent = text;
    return node;
  }

  function buildUi() {
    const doc = root.document;
    const bar = el('div', { className: 'listen-bar hidden', id: 'listenBar', role: 'region', 'aria-label': tr('听书') });
    const info = el('button', { className: 'listen-bar-info', type: 'button', id: 'listenBarInfo', 'aria-label': tr('打开听书面板') });
    const title = el('span', { className: 'listen-bar-title' });
    const sub = el('span', { className: 'listen-bar-sub' });
    info.append(title, sub);
    const prev = el('button', { className: 'ghost-button listen-icon', type: 'button', 'aria-label': tr('上一章') }, '⏮');
    const play = el('button', { className: 'ghost-button listen-icon listen-play', type: 'button', 'aria-label': tr('收听') }, '▶');
    const next = el('button', { className: 'ghost-button listen-icon', type: 'button', 'aria-label': tr('下一章') }, '⏭');
    const close = el('button', { className: 'ghost-button listen-icon', type: 'button', 'aria-label': tr('关闭听书') }, '✕');
    const progress = el('div', { className: 'listen-bar-progress', 'aria-hidden': 'true' });
    const progressFill = el('span');
    progress.append(progressFill);
    bar.append(info, prev, play, next, close, progress);

    const panel = el('section', { className: 'listen-panel panel-shell hidden', id: 'listenPanel', role: 'dialog', 'aria-label': tr('听书') });
    panel.innerHTML = `
      <div class="listen-panel-head">
        <div class="listen-panel-titles"><strong class="listen-panel-chapter"></strong><span class="listen-panel-book"></span></div>
        <button class="ghost-button listen-open-reader" type="button" data-listen="open-reader" hidden></button>
        <button class="ghost-button" type="button" data-listen="collapse"></button>
      </div>
      <div class="listen-panel-status" aria-live="polite"></div>
      <div class="listen-seek-row"><span class="listen-time-current">0:00</span><input type="range" class="listen-seek" min="0" max="1000" value="0"><span class="listen-time-total">0:00</span></div>
      <div class="listen-transport">
        <button class="ghost-button" type="button" data-listen="prev"></button>
        <button class="primary-button listen-panel-play" type="button" data-listen="play"></button>
        <button class="ghost-button" type="button" data-listen="next"></button>
      </div>
      <label class="listen-field"><span data-label="朗读来源"></span><select data-listen="source"></select></label>
      <label class="listen-field listen-voice-field"><span data-label="系统语音"></span><select data-listen="voice"></select></label>
      <label class="listen-field"><span data-label="倍速"></span><select data-listen="rate"></select></label>
      <label class="listen-field"><span data-label="定时关闭"></span><select data-listen="sleep"></select></label>
      <div class="listen-checks">
        <label class="listen-field listen-check"><input type="checkbox" data-listen="follow"><span data-label="自动跟随翻页"></span></label>
        <label class="listen-field listen-check"><input type="checkbox" data-listen="prefetch"><span data-label="预取下一章音频"></span></label>
      </div>
      <div class="listen-actions">
      <div class="listen-toc">
        <button class="ghost-button listen-toc-toggle" type="button" data-listen="toc-toggle" aria-expanded="false"></button>
        <div class="listen-toc-body" hidden>
          <div class="listen-toc-note"></div>
          <div class="listen-toc-jump">
            <label><span data-label="跳到第几章"></span> <input class="text-input" type="number" min="1" inputmode="numeric" data-listen="toc-jump"></label>
            <button type="button" class="ghost-button" data-listen="toc-go"></button>
          </div>
          <ol class="listen-toc-list" role="list"></ol>
        </div>
      </div>
      <button class="ghost-button listen-stop" type="button" data-listen="stop"></button>
      </div>`;
    // 有声书下载（参考 #406）：开关关着时整块隐藏，系统朗读时也隐藏。
    const downloadBox = el('div', { className: 'listen-download', hidden: '' });
    downloadBox.innerHTML = `
      <div class="listen-download-title" data-label="下载音频"></div>
      <div class="listen-download-range">
        <label><span data-label="起始章"></span> <input class="text-input" type="number" min="1" inputmode="numeric" data-listen="dl-from"></label>
        <label><span data-label="结束章"></span> <input class="text-input" type="number" min="1" inputmode="numeric" data-listen="dl-to"></label>
        <button type="button" class="ghost-button" data-listen="dl-start"></button>
      </div>
      <label class="listen-download-name"><span data-label="文件夹名称"></span> <input class="text-input" type="text" maxlength="80" autocomplete="off" data-listen="dl-name"></label>
      <label class="listen-field listen-check"><input type="checkbox" data-listen="dl-title"><span data-label="文件名带章名"></span></label>
      <div class="listen-download-status" aria-live="polite"></div>`;
    panel.append(downloadBox);
    doc.body.append(bar, panel);
    const q = (name) => panel.querySelector(`[data-listen="${name}"]`);
    dom = {
      bar, title, sub, prev, play, next, close, progressFill, panel,
      chapter: panel.querySelector('.listen-panel-chapter'),
      book: panel.querySelector('.listen-panel-book'),
      status: panel.querySelector('.listen-panel-status'),
      seek: panel.querySelector('.listen-seek'),
      timeCurrent: panel.querySelector('.listen-time-current'),
      timeTotal: panel.querySelector('.listen-time-total'),
      seekRow: panel.querySelector('.listen-seek-row'),
      panelPrev: q('prev'), panelPlay: q('play'), panelNext: q('next'),
      source: q('source'), voice: q('voice'), voiceField: panel.querySelector('.listen-voice-field'),
      rate: q('rate'), sleep: q('sleep'), follow: q('follow'), prefetch: q('prefetch'),
      stop: q('stop'), collapse: q('collapse'), openReader: q('open-reader'),
      download: downloadBox, dlFrom: q('dl-from'), dlTo: q('dl-to'), dlStart: q('dl-start'),
      dlName: q('dl-name'), dlTitle: q('dl-title'),
      dlStatus: downloadBox.querySelector('.listen-download-status'),
      tocToggle: q('toc-toggle'), tocBody: panel.querySelector('.listen-toc-body'),
      tocNote: panel.querySelector('.listen-toc-note'), tocList: panel.querySelector('.listen-toc-list'),
      tocJump: q('toc-jump'), tocGo: q('toc-go'),
    };
    dom.dlStart.addEventListener('click', () => void toggleDownload());
    dom.dlTitle.addEventListener('change', () => { prefs.dlChapterTitle = dom.dlTitle.checked; savePrefs(); });
    dom.tocToggle.addEventListener('click', () => toggleToc());
    dom.tocGo.addEventListener('click', () => jumpFromToc());
    dom.tocJump.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); jumpFromToc(); } });
    dom.tocList.addEventListener('click', (event) => {
      const button = event.target?.closest?.('[data-toc-index]');
      if (button) void playFromToc(Number(button.dataset.tocIndex));
    });
    info.addEventListener('click', () => (dom.panel.classList.contains('hidden') ? openPanel() : closePanel()));
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    play.addEventListener('click', togglePlay);
    close.addEventListener('click', stop);
    dom.panelPrev.addEventListener('click', () => step(-1));
    dom.panelNext.addEventListener('click', () => step(1));
    dom.panelPlay.addEventListener('click', togglePlay);
    dom.stop.addEventListener('click', stop);
    dom.collapse.addEventListener('click', closePanel);
    dom.openReader.addEventListener('click', () => void openReaderFromListen());
    dom.source.addEventListener('change', () => void setSource(dom.source.value));
    dom.voice.addEventListener('change', () => {
      prefs.voiceURI = dom.voice.value;
      savePrefs();
      if (session.source === 'tts' && session.playing) void playChapter(session.index, { sentence: session.sentenceIndex });
    });
    dom.rate.addEventListener('change', () => setRate(dom.rate.value));
    dom.sleep.addEventListener('change', () => setSleep(dom.sleep.value));
    dom.follow.addEventListener('change', () => { prefs.follow = dom.follow.checked; savePrefs(); });
    dom.prefetch.addEventListener('change', () => { prefs.prefetch = dom.prefetch.checked; savePrefs(); });
    dom.seek.addEventListener('change', () => {
      if (audio && Number.isFinite(audio.duration)) seek((Number(dom.seek.value) / 1000) * audio.duration);
    });
    panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') closePanel(); });
    root.speechSynthesis?.addEventListener?.('voiceschanged', renderVoiceOptions);
  }

  function renderStaticLabels() {
    for (const node of dom.panel.querySelectorAll('[data-label]')) node.textContent = tr(node.dataset.label);
    dom.panelPrev.textContent = tr('上一章');
    dom.panelNext.textContent = tr('下一章');
    dom.stop.textContent = tr('退出听书');
    dom.tocGo.textContent = tr('播放');
    renderToc();
    dom.collapse.textContent = tr('收起');
    dom.openReader.textContent = tr('回到正文');
    dom.rate.replaceChildren(...RATES.map((rate) => el('option', { value: String(rate) }, `${rate}×`)));
    dom.sleep.replaceChildren(...SLEEP_OPTIONS.map((option) => el('option', { value: option }, sleepOptionLabel(option))));
  }

  function renderSourceOptions() {
    if (!dom.source) return;
    const options = [];
    if (ttsEngine) options.push(el('option', { value: 'tts' }, tr('系统朗读')));
    const tones = session.tones;
    if (tones?.fixed_tone) options.push(el('option', { value: 'tone:0' }, tr('有声书原音')));
    for (const tone of tones?.tts_tones || []) {
      const label = `${tr('AI 音色')} · ${tone.title || tone.id}${tone.multi_role ? ` (${tr('多角色')})` : ''}`;
      options.push(el('option', { value: `tone:${tone.id}` }, label));
    }
    for (const narrator of tones?.narrators || []) {
      options.push(el('option', { value: `narrator:${narrator.id}` }, `${tr('真人讲书')} · ${narrator.title || narrator.id}`));
    }
    dom.source.replaceChildren(...options);
    dom.source.value = session.source === 'tts' ? 'tts' : session.source === 'narrator' ? `narrator:${session.narratorId}` : `tone:${session.toneId}`;
    renderVoiceOptions();
  }

  function renderVoiceOptions() {
    if (!dom.voice) return;
    const voices = ttsEngine?.voices?.() || [];
    const sorted = voices.slice().sort((a, b) => Number(/^zh/i.test(b.lang)) - Number(/^zh/i.test(a.lang)));
    dom.voice.replaceChildren(el('option', { value: '' }, tr('默认')), ...sorted.map((voice) => el('option', { value: voice.id }, `${voice.name} (${voice.lang})`)));
    dom.voice.value = sorted.some((voice) => voice.id === prefs.voiceURI) ? prefs.voiceURI : '';
    dom.voiceField.hidden = session.source !== 'tts' || !voices.length;
  }

  function openPanel() {
    if (!dom.panel || !session.active) return;
    renderStaticLabels();
    renderSourceOptions();
    dom.panel.classList.remove('hidden');
    updateUi();
    dom.panelPlay.focus?.();
  }

  function closePanel() {
    dom.panel?.classList.add('hidden');
  }

  /**
   * #491：退出阅读器后听书还在播，以前只能从书架或历史记录重新打开这本书。
   * 听书面板里多一个「回到正文」：打开阅读器，跳到正在听的那一章。真人讲书的章节
   * 不是小说的章节，只打开这本书（停在上次读到的位置）。阅读器已经开着这本书时不显示。
   */
  function readerOpenForSession() {
    const reader = readerState();
    return Boolean(reader?.open && String(reader.bookId) === String(session.bookId));
  }

  function canOpenReaderFromListen() {
    return Boolean(session.active && session.bookId && typeof root.openReader === 'function' && !readerOpenForSession());
  }

  async function openReaderFromListen() {
    if (!canOpenReaderFromListen()) return false;
    const chapterId = session.source === 'narrator' ? '' : String(chapterAt(session.index)?.item_id || '');
    closePanel();
    await root.openReader(session.bookId, session.bookName, chapterId ? { chapterId } : undefined);
    return true;
  }

  function statusText() {
    if (session.loading) return tr('正在加载…');
    if (session.error && !session.playing) return tr('加载失败');
    if (session.source === 'tts') {
      const total = session.sentences.length;
      return total ? `${tr('系统朗读')} · ${Math.min(session.sentenceIndex + 1, total)}/${total}` : tr('系统朗读');
    }
    if (session.source === 'narrator') return tr('真人讲书');
    const tone = (session.tones?.tts_tones || []).find((item) => item.id === session.toneId);
    return tone ? `${tr('AI 音色')} · ${tone.title}` : tr('有声书原音');
  }

  function updateSleepUi() {
    if (!dom.sleep) return;
    dom.sleep.value = session.sleep.option || 'off';
    const selected = dom.sleep.selectedOptions?.[0];
    if (selected && session.sleep.mode === 'time') {
      selected.textContent = `${sleepOptionLabel(session.sleep.option)} · ${formatClock((session.sleep.deadline - Date.now()) / 1000)}`;
    }
  }

  function updateProgressUi() {
    if (!dom.bar) return;
    if (pageHidden()) {
      uiStale = true;
      return;
    }
    let ratio = 0;
    if (session.source === 'tts') {
      ratio = session.sentences.length ? session.sentenceIndex / session.sentences.length : 0;
    } else if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
      ratio = audio.currentTime / audio.duration;
      dom.timeCurrent.textContent = formatClock(audio.currentTime);
      dom.timeTotal.textContent = formatClock(audio.duration);
      if (root.document.activeElement !== dom.seek) dom.seek.value = String(Math.round(ratio * 1000));
    }
    dom.progressFill.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
  }

  // Issue #442：播放条固定在屏幕底部，手机上会盖住底部导航栏（和漫画阅读器底栏）。
  // 量出贴在屏幕底部、固定定位且看得见的栏，把播放条和面板抬到它们上面。
  const BAR_LIFT_SELECTORS = ['#navList', '.comic-reader-footer', '.reader-footer', '.media-player-controls'];
  /** 栏的中间那一点最上面是不是别的东西（听书自己的播放条、面板、提示不算）。 */
  function coveredByOverlay(node, rect, doc) {
    if (typeof doc?.elementsFromPoint !== 'function') return false;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    let hits = [];
    try { hits = doc.elementsFromPoint(x, y) || []; } catch (_) { return false; }
    for (const hit of hits) {
      if (hit.closest?.('.listen-bar, .listen-panel, .toast-stack, #toastStack')) continue;
      return !(node === hit || node.contains?.(hit));
    }
    return false;
  }

  function measureBottomObstruction(doc = root.document, win = root) {
    const height = Number(win?.innerHeight) || 0;
    if (!doc || !height) return 0;
    let lift = 0;
    for (const selector of BAR_LIFT_SELECTORS) {
      for (const node of doc.querySelectorAll(selector)) {
        if (!node || node.hidden || node.closest?.('[hidden], .hidden')) continue;
        const style = win.getComputedStyle?.(node);
        if (!style || style.display === 'none' || style.visibility === 'hidden') continue;
        if (style.position !== 'fixed' && style.position !== 'sticky') continue;
        const rect = node.getBoundingClientRect?.();
        if (!rect || rect.height <= 0 || rect.width <= 0) continue;
        // 只算贴底的栏：底边接近屏幕底，顶边在屏幕下半部分。
        if (rect.bottom < height - 4 || rect.top < height / 2) continue;
        // Issue #467：被别的全屏层盖住的栏不算。手机上打开阅读器后，底部导航还在阅读器下面
        // （看不见），以前播放条照样为它抬高 100 多像素，盖住正文最后几行。
        if (coveredByOverlay(node, rect, doc)) continue;
        lift = Math.max(lift, Math.ceil(height - rect.top));
      }
    }
    return lift;
  }

  /**
   * Issue #467：阅读器工具栏藏起来时，播放条直接浮在正文最底下，翻页模式每页最后几行
   * 被它盖住，朗读读到那几行也看不见。量出播放条（不算为别的底栏抬起的那段）占了屏幕
   * 底部多高，写进 --listen-reader-reserve；app.js 在工具栏藏起来时让正文的下边距让开它。
   */
  let readerReserveValue = '';
  function updateReaderReserve(lift = 0) {
    const body = root.document?.body;
    if (!body) return;
    let reserve = 0;
    const height = Number(root.innerHeight) || 0;
    if (session.active && dom.bar && !dom.bar.classList.contains('hidden') && readerState()?.open && height) {
      const rect = dom.bar.getBoundingClientRect();
      if (rect.height > 0) reserve = Math.max(0, Math.ceil(height - (rect.top + lift) + READER_RESERVE_GAP));
    }
    const value = reserve > 0 ? `${reserve}px` : '';
    if (value === readerReserveValue) return;
    readerReserveValue = value;
    if (value) body.style.setProperty('--listen-reader-reserve', value);
    else body.style.removeProperty('--listen-reader-reserve');
    // 可视阅读区变了：翻页模式重新对齐到行首。
    if (typeof root.scheduleReaderPagedSnap === 'function') root.scheduleReaderPagedSnap();
  }

  let barLiftTimer = 0;
  function updateBarLift() {
    const body = root.document?.body;
    if (!body) return;
    const lift = session.active ? measureBottomObstruction() : 0;
    const value = lift > 0 ? `${lift}px` : '';
    if (body.style.getPropertyValue('--listen-bar-lift') !== value) {
      if (value) body.style.setProperty('--listen-bar-lift', value);
      else body.style.removeProperty('--listen-bar-lift');
    }
    body.classList.toggle('listen-bar-lifted', lift > 0);
    updateReaderReserve(lift);
    if (session.active && !barLiftTimer && typeof root.setInterval === 'function') {
      // 切页面、开关阅读器都会改底栏，低频复查就够了。看不见时不量（#495）。
      barLiftTimer = root.setInterval(() => { if (!pageHidden()) updateBarLift(); }, 600);
    } else if (!session.active && barLiftTimer) {
      root.clearInterval(barLiftTimer);
      barLiftTimer = 0;
    }
  }

  function updateUi() {
    syncNativeMedia();
    if (!dom.bar) return;
    if (pageHidden()) {
      // #495：通知栏、锁屏和系统媒体会话照常更新，界面等回到前台再画。
      uiStale = true;
      updateMediaSession();
      return;
    }
    uiStale = false;
    dom.bar.classList.toggle('hidden', !session.active);
    root.document.body?.classList.toggle('listen-active-session', session.active);
    updateBarLift();
    if (!session.active) return;
    const playing = session.playing || session.loading;
    const playLabel = tr(playing ? '暂停' : '收听');
    dom.title.textContent = chapterTitle();
    dom.sub.textContent = `${session.bookName} · ${statusText()}`;
    dom.play.textContent = playing ? '⏸' : '▶';
    dom.play.setAttribute('aria-label', playLabel);
    dom.panelPlay.textContent = playLabel;
    dom.chapter.textContent = chapterTitle();
    dom.book.textContent = session.bookName;
    dom.status.textContent = statusText();
    dom.seekRow.hidden = session.source === 'tts';
    dom.rate.value = String(prefs.rate);
    if (!dom.rate.value) dom.rate.value = '1';
    dom.follow.checked = prefs.follow;
    dom.prefetch.checked = prefs.prefetch;
    dom.voiceField.hidden = session.source !== 'tts' || !(ttsEngine?.voices?.() || []).length;
    if (dom.openReader) dom.openReader.hidden = !canOpenReaderFromListen();
    updateSleepUi();
    updateProgressUi();
    updateMediaSession();
    updateDownloadUi();
    renderToc();
  }

  // ------------------------------------------------------ 听书目录 ----

  /**
   * #479：听书自己的目录。列的是正在听的那份目录：真人讲书时是讲书自己的章节，
   * 不是小说的；点哪章就从哪章开始听，阅读器不打开目录也能换章。
   */
  function toggleToc(open) {
    if (!dom.tocBody) return;
    const next = typeof open === 'boolean' ? open : dom.tocBody.hidden;
    dom.tocBody.hidden = !next;
    dom.tocToggle.setAttribute('aria-expanded', String(next));
    dom.tocBody.dataset.key = '';
    renderToc();
    if (next) {
      const current = dom.tocList.querySelector('[aria-current="true"]');
      current?.scrollIntoView?.({ block: 'center' });
    }
  }

  function renderToc() {
    if (!dom.tocToggle) return;
    const total = session.chapters.length;
    const open = !dom.tocBody.hidden;
    dom.tocToggle.textContent = `${tr(open ? '收起听书目录' : '听书目录')}${total ? ` (${total})` : ''}`;
    dom.tocToggle.disabled = !session.active || !total;
    if (!open) return;
    const range = tocWindow(total, session.index);
    const key = `${audioBookId()}:${session.source === 'narrator' ? 'n' : 'b'}:${total}:${range.start}:${session.index}`;
    if (dom.tocBody.dataset.key === key) return;
    dom.tocBody.dataset.key = key;
    dom.tocJump.max = String(total);
    dom.tocNote.textContent = session.source === 'narrator' ? tr('这是真人讲书自己的目录，和小说章节不一定一一对应。') : '';
    dom.tocNote.hidden = !dom.tocNote.textContent;
    const rows = [];
    for (let index = range.start; index <= range.end; index += 1) {
      const current = index === session.index;
      const button = el('button', {
        type: 'button',
        className: `listen-toc-item${current ? ' is-current' : ''}`,
        'data-toc-index': String(index),
      }, `${index + 1}. ${chapterTitle(index)}`);
      if (current) button.setAttribute('aria-current', 'true');
      const item = el('li');
      item.append(button);
      rows.push(item);
    }
    dom.tocList.replaceChildren(...rows);
    if (range.start > 0 || range.end < total - 1) {
      dom.tocNote.textContent = [dom.tocNote.textContent, tr('章节太多，这里只列出当前章前后 {n} 章，其余的用上面的“跳到第几章”。').replace('{n}', String(TOC_WINDOW))].filter(Boolean).join('\n');
      dom.tocNote.hidden = false;
    }
  }

  async function playFromToc(index) {
    if (!session.active || !chapterAt(index)) return;
    session.sentenceIndex = 0;
    await playChapter(index);
    const current = dom.tocList?.querySelector('[aria-current="true"]');
    current?.focus?.({ preventScroll: true });
  }

  function jumpFromToc() {
    const number = Math.floor(Number(dom.tocJump.value));
    if (!Number.isFinite(number) || number < 1 || number > session.chapters.length) {
      toast(tr('章节范围不对。'), 'warning');
      return;
    }
    dom.tocJump.value = '';
    void playFromToc(number - 1);
  }

  // ------------------------------------------------------ 有声书下载 ----

  function downloadAvailable() {
    return downloadEnabled(storage()) && session.active && session.source !== 'tts' && session.chapters.length > 0;
  }

  function updateDownloadUi() {
    if (!dom.download) return;
    const available = downloadAvailable() || download.running;
    dom.download.hidden = !available;
    if (!available) return;
    const total = session.chapters.length;
    for (const input of [dom.dlFrom, dom.dlTo]) input.max = String(total);
    const key = `${audioBookId()}:${session.source}:${total}`;
    if (!download.running && dom.download.dataset.key !== key) {
      // 换了书或音源时重新填默认范围：当前章到最后一章。
      dom.dlFrom.value = '';
      dom.dlTo.value = '';
      download.message = '';
      dom.dlName.value = '';
      dom.download.dataset.key = key;
    }
    if (!download.running) {
      if (!dom.dlFrom.value) dom.dlFrom.value = String(session.index + 1);
      if (!dom.dlTo.value) dom.dlTo.value = String(total);
    }
    dom.dlFrom.disabled = download.running;
    dom.dlTo.disabled = download.running;
    dom.dlName.disabled = download.running;
    dom.dlTitle.disabled = download.running;
    dom.dlTitle.checked = prefs.dlChapterTitle;
    // #478：文件夹名称留空时用默认名，框里灰字提示默认名是什么。
    dom.dlName.placeholder = defaultSaveName();
    dom.dlStart.textContent = tr(download.running ? '停止下载' : '开始下载');
    dom.dlStatus.textContent = download.message;
  }

  function downloadSourceLabel() {
    if (session.source === 'narrator') {
      const narrator = (session.tones?.narrators || []).find((item) => String(item.id) === String(session.narratorId));
      return narrator?.title ? `真人讲书·${narrator.title}` : '真人讲书';
    }
    const tone = (session.tones?.tts_tones || []).find((item) => item.id === session.toneId);
    return tone ? `AI 音色·${tone.title}` : '原音';
  }

  /** 和后端 audio_book_folder_name 一致的默认保存名称，只用来做输入框提示。 */
  function defaultSaveName() {
    const book = String(session.bookName || '').trim() || tr('有声书');
    const label = downloadSourceLabel();
    return label ? `${book}（有声书·${label}）` : `${book}（有声书）`;
  }

  /** 保存目录：用 app.js 的 ensureSaveDirectoryChosen（弹窗选目录并保存到设置）。 */
  async function ensureDownloadDirectory() {
    if (typeof root.ensureSaveDirectoryChosen !== 'function') return true;
    download.message = '';
    try {
      return Boolean(await root.ensureSaveDirectoryChosen((message) => {
        download.message = tr(String(message || ''));
        updateDownloadUi();
      }));
    } catch (error) {
      download.message = String(error?.message || error || '');
      updateDownloadUi();
      return false;
    }
  }

  /** 按顺序逐章下载到保存目录；同一时间只下一章，两章之间停一下。 */
  async function toggleDownload() {
    if (download.running) {
      download.stopRequested = true;
      download.message = tr('正在停止…');
      updateDownloadUi();
      return;
    }
    if (!downloadAvailable()) return;
    const range = downloadRange(session.chapters.length, dom.dlFrom.value, dom.dlTo.value);
    if (!range) {
      download.message = tr('章节范围不对。');
      updateDownloadUi();
      return;
    }
    // #413：和下载小说一样，没选过保存目录时先让用户选一个；以前直接报
    // “下载失败（0/N）：请先选择保存目录后再下载”，第一章都下不了。
    if (!(await ensureDownloadDirectory())) return;
    if (download.running || !downloadAvailable()) return;
    const plan = {
      bookId: audioBookId(),
      toneId: session.source === 'narrator' ? '0' : session.toneId,
      bookName: session.bookName,
      label: downloadSourceLabel(),
      saveName: String(dom.dlName.value || '').trim().slice(0, 80),
      chapterTitleInName: prefs.dlChapterTitle,
      chapters: session.chapters.slice(),
    };
    Object.assign(download, { running: true, stopRequested: false, done: 0, total: range.end - range.start + 1, message: '' });
    let lastPath = '';
    try {
      for (let index = range.start; index <= range.end; index += 1) {
        if (download.stopRequested) break;
        const chapter = plan.chapters[index];
        download.message = `${tr('正在下载')} ${download.done + 1}/${download.total}：${chapter?.title || index + 1}`;
        updateDownloadUi();
        const result = await callApi('audio_save_chapter', {
          book_id: plan.bookId,
          item_id: String(chapter?.item_id || ''),
          tone_id: plan.toneId,
          book_title: plan.bookName,
          tone_label: plan.label,
          save_name: plan.saveName,
          chapter_title_in_name: plan.chapterTitleInName,
          chapter_title: String(chapter?.title || ''),
          index: index + 1,
          total: plan.chapters.length,
        });
        download.done += 1;
        lastPath = String(result?.output_path || lastPath);
        // #494：跳过的章节要是联网补取了字幕时间轴，也按下载节奏停一下。
        const fetchedUpstream = (!result?.cached && !result?.skipped) || result?.timeline_fetched === true;
        if (index < range.end && fetchedUpstream && !download.stopRequested) {
          await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS));
        }
      }
      download.message = download.stopRequested
        ? `${tr('已停止，下好了')} ${download.done}/${download.total}`
        : `${tr('下载完成')} ${download.done}/${download.total}${lastPath ? ` · ${lastPath}` : ''}`;
    } catch (error) {
      // 出错就停，不连续重试；已经存好的章节下次会跳过，改好后再点就能接着下。
      const reason = String(error?.message || error);
      download.message = `${tr('下载失败')}（${download.done}/${download.total}）：${reason.includes('请先选择保存目录') ? tr('请先在“设置 → 保存目录”选择目录，再点开始下载') : reason}`;
      // #435：打开了“下载失败时弹系统通知”就弹一条（后端按开关决定，关着什么也不做）。
      if (!reason.includes('请先选择保存目录')) {
        Promise.resolve()
          .then(() => callApi('notify_download_failure', { book_name: plan.bookName, reason }))
          .catch(() => {});
      }
    } finally {
      download.running = false;
      download.stopRequested = false;
      updateDownloadUi();
    }
  }

  /** 设置里切换开关后刷新面板。 */
  function refreshDownloadUi() {
    updateDownloadUi();
  }

  /** #495：回到前台，把看不见时没画的进度、高亮和播放条一次补上。 */
  function refreshAfterHidden() {
    if (pageHidden()) return;
    if (uiStale) updateUi();
    else updateBarLift();
    const pending = pendingHighlight;
    if (pending && session.active) highlight(pending.paraIndex, pending.range);
    pendingHighlight = null;
  }

  let mounted = false;
  function mount() {
    if (mounted || !root.document?.body) return;
    mounted = true;
    prefs = sanitizePrefs(readJson(storage(), PREFS_KEY, {}));
    buildUi();
    renderStaticLabels();
    bindMediaSession();
    root.document.getElementById('readerListenButton')?.addEventListener('click', () => void startFromReader());
    // 页面切到后台时记一次进度；系统朗读在后台仍由引擎自己继续。
    root.document.addEventListener('visibilitychange', () => {
      if (root.document.hidden) saveProgress();
      else refreshAfterHidden();
    });
    root.addEventListener?.('beforeunload', saveProgress);
    root.addEventListener?.('pagehide', saveProgress);
  }

  return {
    mount,
    startFromReader,
    togglePlay,
    pause,
    resume,
    stop,
    step,
    setRate,
    setSleep,
    setSource,
    openPanel,
    session,
    // 阅读器在用户自己翻页、换章后调用（#467）。
    onReaderNavigated,
    // 听书弹幕（official_more.js）用：当前音频播放到第几毫秒，系统朗读时为 0。
    currentTimeMs: () => (audio && session.source !== 'tts' ? Math.round(Number(audio.currentTime || 0) * 1000) : 0),
    refreshDownloadUi,
    refreshNativeMedia,
    // 以下供测试
    withTimeout,
    downloadRange,
    downloadEnabled,
    nativeMediaEnabled,
    nativeMediaState,
    createNativeMediaController,
    createNativeAudioElement,
    createNativeAudioProbe,
    createTtsProbe,
    createAudioUrlCache,
    ttsUnavailableMessage,
    RATES,
    SLEEP_OPTIONS,
    normalizeRate,
    splitSentences,
    buildSentencePlan,
    matchCuesToParagraphs,
    cueIndexAt,
    parseSleepOption,
    sleepAfterChapter,
    sleepExpired,
    formatClock,
    sanitizePrefs,
    updateProgressStore,
    updateTonesStore,
    cachedTones,
    compactTones,
    tocWindow,
    validProgress,
    resumePoint,
    resumeNeedsChoice,
    chooseSource,
    createNativeEngine,
    createWebSpeechEngine,
    sentenceIndexAt,
    measureBottomObstruction,
  };
});
