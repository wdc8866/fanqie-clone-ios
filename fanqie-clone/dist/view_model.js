// 原来的 TXT 导入（默认）：前端解码后整串交给后端，最多 32 MiB。
const MAX_LOCAL_TXT_BYTES = 32 * 1024 * 1024;
// 增强 TXT 导入（设置里打开后）：分块传给后端，由后端流式识别编码、选目录规则并切章，
// 整本文字不会读进内存，最多 256 MiB。
const MAX_LOCAL_TXT_UPLOAD_BYTES = 256 * 1024 * 1024;
const MAX_LOCAL_EPUB_BYTES = 32 * 1024 * 1024;
const LOCAL_TXT_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

// ---------------------------------------------------------------- 书架细节（参考 fqapp 书架页的思路）

// 最后一章读到这个比例就算读完：章末常有一两行留白或作者的话，滚不到 100%。
const BOOKSHELF_FINISHED_PROGRESS = 0.95;

function wholeNumber(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * 书架卡片上的阅读进度那一句。
 * - 读完最后一章时显示“共 N 章 · 已读完”，不再显示“读到第 N/N 章”。
 * - 百分比向下取整、最多 99%：99.6% 不会被四舍五入成 100% 却没读完。
 * officialOrder 是官方进度（1-based 章序），localIndex 是本机进度（0-based），
 * readProgress 是本机在那一章里的位置（0~1），没有就传 null。
 */
function bookshelfReadingLine({ officialOrder, chapterTotal, localIndex, readProgress } = {}) {
  const total = wholeNumber(chapterTotal);
  const official = wholeNumber(officialOrder);
  const indexNumber = Number(localIndex);
  const hasLocal = localIndex !== null && localIndex !== undefined && localIndex !== ''
    && Number.isFinite(indexNumber) && indexNumber >= 0;
  const local = hasLocal ? Math.floor(indexNumber) + 1 : 0;
  const progressNumber = Number(readProgress);
  const progress = readProgress === null || readProgress === undefined || !Number.isFinite(progressNumber)
    ? null
    : Math.min(1, Math.max(0, progressNumber));
  const finishedText = `共 ${total} 章 · 已读完`;
  if (official > 0) {
    if (total > 0 && official >= total) {
      // 官方进度只有章序；本机在同一章还没读到章末时以本机为准。
      const sameChapterUnfinished = local === official && progress !== null && progress < BOOKSHELF_FINISHED_PROGRESS;
      if (!sameChapterUnfinished) return { text: finishedText, finished: true };
    }
    return { text: total > 0 ? `读到第 ${official}/${total} 章` : `读到第 ${official} 章`, finished: false };
  }
  if (local > 0) {
    if (total > 0 && local >= total && progress !== null && progress >= BOOKSHELF_FINISHED_PROGRESS) {
      return { text: finishedText, finished: true };
    }
    const base = total > 0 ? `读到第 ${Math.min(local, total)}/${total} 章` : `读到第 ${local} 章`;
    const percent = progress === null ? 0 : Math.min(99, Math.floor(progress * 100));
    return { text: percent >= 1 && progress < 1 ? `${base} · ${percent}%` : base, finished: false };
  }
  if (total > 0) return { text: `共 ${total} 章`, finished: false };
  return { text: '', finished: false };
}

/** 封面角上的新章节数：0 不显示，超过 99 显示 99+。 */
function newChapterBadgeText(count) {
  const value = wholeNumber(count);
  if (!value) return '';
  return value > 99 ? '99+' : String(value);
}

/** 本地日期 YYYY-MM-DD（按用户所在时区，不是 UTC）。 */
function localDateKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 累加“今日已读”：跨天就从 0 重新算。record 形如 { date, seconds }。 */
function addTodayReadingSeconds(record, seconds, now = new Date()) {
  const today = localDateKey(now);
  const add = Math.max(0, Math.floor(Number(seconds) || 0));
  const previous = record && typeof record === 'object' && record.date === today
    ? Math.max(0, Math.floor(Number(record.seconds) || 0))
    : 0;
  // 一天最多 24 小时，防止坏数据把数字撑爆。
  return { date: today, seconds: Math.min(86400, previous + add) };
}

/** 今日已读分钟数：不是今天的记录算 0；正在读的这段（还没落账）由 extraSeconds 传入。 */
function todayReadingMinutes(record, now = new Date(), extraSeconds = 0) {
  const today = localDateKey(now);
  const stored = record && typeof record === 'object' && record.date === today
    ? Math.max(0, Number(record.seconds) || 0)
    : 0;
  return Math.floor((stored + Math.max(0, Number(extraSeconds) || 0)) / 60);
}

/** “检查更新”结束后的提示和语气。 */
function bookshelfUpdateCheckMessage(result = {}) {
  const checked = wholeNumber(result.checked);
  const failed = wholeNumber(result.failed);
  const skipped = wholeNumber(result.skipped_recent);
  const books = wholeNumber(result.updated_books);
  const chapters = wholeNumber(result.new_chapters);
  if (!checked && !failed) {
    return skipped
      ? { text: '刚刚检查过，请稍后再试', tone: 'info' }
      : { text: '书架上没有可以检查更新的小说', tone: 'info' };
  }
  if (!checked) return { text: `检查更新失败（${failed} 本），请稍后重试`, tone: 'error' };
  const head = books ? `${books} 本书有更新，共 ${chapters} 章` : '没有新章节';
  const tail = failed ? `（${failed} 本检查失败）` : '';
  return { text: `${head}${tail}`, tone: failed ? 'info' : 'success' };
}

/** 书架按连载状态分类（参考 #410）：断更标准的可选天数和默认值。 */
const SHELF_STALLED_DAYS_OPTIONS = Object.freeze([30, 60, 90, 180]);
const SHELF_STALLED_DAYS_DEFAULT = 90;
const SHELF_STATUS_KEYS = Object.freeze(['serial', 'finished', 'stalled', 'removed']);

function normalizeShelfStalledDays(value) {
  const days = Number(value);
  return SHELF_STALLED_DAYS_OPTIONS.includes(days) ? days : SHELF_STALLED_DAYS_DEFAULT;
}

/**
 * 一本书在“按连载状态分类”里落到哪一类：
 * - removed：最近一次检查更新时番茄找不到这本书（多半已下架）；
 * - finished：已完结；
 * - stalled：番茄标了停更，或连载中但最新章节已经超过 stalledDays 天（本地书要先检查更新才知道最新章节时间）；
 * - serial：连载中；
 * - ''：不知道状态，只出现在“全部”里。
 */
function bookshelfStatusCategory(book, nowSeconds = Date.now() / 1000, stalledDays = SHELF_STALLED_DAYS_DEFAULT) {
  if (!book || typeof book !== 'object') return '';
  if (book.unavailable === true) return 'removed';
  // #461：官方书架的 status 是原始码（0=已完结、1=连载中、4=停更），
  // 书页标了停更的书直接算断更，不用等检查更新。
  const status = String(book.status ?? '').trim();
  if (status === '0' || /完结|完本/.test(status)) return 'finished';
  if (status === '4' || /停更|断更/.test(status)) return 'stalled';
  if (status !== '1' && !/连载/.test(status)) return '';
  const last = Number(book.last_chapter_at) || Number(book.last_chapter_update_time) || 0;
  const now = Number(nowSeconds) || 0;
  if (last > 0 && now - last > normalizeShelfStalledDays(stalledDays) * 86400) return 'stalled';
  return 'serial';
}

/** 各分类的本数，all 是全部。 */
function bookshelfStatusCounts(books, nowSeconds = Date.now() / 1000, stalledDays = SHELF_STALLED_DAYS_DEFAULT) {
  const counts = { all: 0, serial: 0, finished: 0, stalled: 0, removed: 0 };
  for (const book of Array.isArray(books) ? books : []) {
    counts.all += 1;
    const key = bookshelfStatusCategory(book, nowSeconds, stalledDays);
    if (key) counts[key] += 1;
  }
  return counts;
}

/** 长按过程中手指移动超过这个距离就当作滚动，不再触发长按。 */
function longPressMoved(start, current, tolerance = 10) {
  if (!start || !current) return false;
  const dx = Number(current.x) - Number(start.x);
  const dy = Number(current.y) - Number(start.y);
  return Math.hypot(dx, dy) > tolerance;
}

/**
 * 书架增强打开、书架为空时的下一步：断网且离线缓存里还有书 → 查看离线书库；
 * 断网没书 → 重试；在线时只在发现页增强打开时给“去发现页”，否则返回 null（只显示原来的说明）。
 */
function shelfEmptyState({ online = true, offlineCount = 0, discoverEnabled = false } = {}) {
  if (!online) {
    return offlineCount > 0
      ? { action: 'open-offline-library', actionLabel: '查看离线书库', message: '当前离线，书架是空的。离线缓存里还有书可以读。' }
      : { action: 'retry', actionLabel: '重试', message: '当前离线，书架是空的。联网后可以去发现页找书。' };
  }
  return discoverEnabled ? { action: 'go-discover', actionLabel: '去发现页', message: '' } : null;
}

function isLocalBookId(value) {
  return /^local-[0-9a-f]{64}$/.test(String(value || ''));
}

function encodeBytesBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)));
  }
  return btoa(chunks.join(''));
}

function decodeLocalTxt(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength > MAX_LOCAL_TXT_BYTES) throw new Error('TXT 文件过大，单本最多支持 32 MiB');
  let text;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      text = new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
    } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      text = new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
    } else {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (_) {
        text = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
      }
    }
  } catch (_) {
    throw new Error('无法识别 TXT 编码，请另存为 UTF-8 后重试');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text)) {
    throw new Error('文件包含非文本内容，请选择有效的 TXT 小说');
  }
  if (!text.trim()) throw new Error('TXT 文件没有可阅读的正文');
  if (new TextEncoder().encode(text).byteLength > MAX_LOCAL_TXT_BYTES) {
    throw new Error('TXT 文件过大，单本最多支持 32 MiB');
  }
  return text;
}

async function uploadLocalTxt(file, call) {
  const size = Number(file?.size) || 0;
  if (size <= 0) throw new Error('TXT 文件没有可阅读的正文');
  if (size > MAX_LOCAL_TXT_UPLOAD_BYTES) throw new Error('TXT 文件过大，单本最多支持 256 MiB');
  const begin = await call('import_local_upload', { op: 'begin', filename: file.name, size });
  const uploadId = String(begin?.upload_id || '');
  if (!uploadId) throw new Error('本地导入失败');
  const suggested = Number(begin?.chunk_bytes) || LOCAL_TXT_UPLOAD_CHUNK_BYTES;
  const chunkBytes = Math.max(64 * 1024, Math.min(LOCAL_TXT_UPLOAD_CHUNK_BYTES, suggested));
  try {
    for (let offset = 0; offset < size; offset += chunkBytes) {
      const buffer = await file.slice(offset, Math.min(size, offset + chunkBytes)).arrayBuffer();
      await call('import_local_upload', {
        op: 'chunk',
        upload_id: uploadId,
        offset,
        data_base64: encodeBytesBase64(buffer),
      });
    }
    return await call('import_local_upload', { op: 'finish', upload_id: uploadId });
  } catch (error) {
    try {
      await call('import_local_upload', { op: 'cancel', upload_id: uploadId });
    } catch (_) {
      // 后端会在超时后自己清理临时文件。
    }
    throw error;
  }
}

function encodeLocalEpub(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length > MAX_LOCAL_EPUB_BYTES) throw new Error('EPUB 文件过大，单本最多支持 32 MiB');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('不是有效的 EPUB 压缩包');
  return encodeBytesBase64(bytes);
}

function resolveStartupPage(value, accountStatus = 'logged_out', cachedItems = []) {
  if (value === 'local_bookshelf') return { view: 'bookshelf', source: 'local', needsLogin: false };
  if (value === 'official_bookshelf') {
    const available = canOpenOfficialBookshelf(accountStatus, cachedItems);
    return { view: 'bookshelf', source: available ? 'official' : 'local', needsLogin: !available };
  }
  return { view: 'discover', source: '', needsLogin: false };
}

function chapterWordCount(chapter = {}) {
  for (const value of [chapter.word_count, chapter.chapter_word_number, chapter.chapterWordNumber, chapter.wordCount, chapter.word_number, chapter.wordNumber]) {
    const count = Number(value);
    if (Number.isSafeInteger(count) && count > 0) return count;
  }
  return 0;
}

function normalizeReaderPosition(value, chapterId = '') {
  if (!value || typeof value !== 'object') return null;
  const id = String(value.chapter_id || '');
  const ratio = Number(value.read_progress);
  if (!id || (chapterId && id !== String(chapterId)) || !Number.isFinite(ratio)) return null;
  const index = Number(value.paragraph_index);
  const fraction = Number(value.paragraph_fraction);
  return {
    chapter_id: id, read_progress: Math.min(1, Math.max(0, ratio)),
    paragraph_index: value.paragraph_index != null && Number.isInteger(index) && index >= 0 && index <= 1000000 ? index : null,
    paragraph_fraction: Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0,
    updated_at: Math.max(0, Number(value.updated_at) || 0),
  };
}

function readerPositionScrollTop(position, metrics = {}) {
  const maximum = Math.max(0, Number(metrics.maximum) || 0);
  const ratio = Math.min(1, Math.max(0, Number(position?.read_progress) || 0));
  const anchor = ratio > 0 && position?.paragraph_index != null && Number.isFinite(metrics.paragraphTop);
  const target = anchor
    ? metrics.paragraphTop + Math.max(0, Number(metrics.paragraphHeight) || 0) * Math.min(1, Math.max(0, Number(position.paragraph_fraction) || 0))
    : maximum * ratio;
  return Math.min(maximum, Math.max(0, target));
}

function toNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toInt(value, fallback = 0) {
  return Math.max(0, Math.round(toNumber(value, fallback)));
}

function formatStoragePath(value) {
  const text = String(value ?? '').trim();
  if (!/^content:\/\//i.test(text)) return text;

  try {
    const uri = new URL(text);
    const decodedPath = decodeURIComponent(uri.pathname);
    const documentMarker = '/document/';
    const treeMarker = '/tree/';
    const marker = decodedPath.lastIndexOf(documentMarker);
    const treeIndex = decodedPath.lastIndexOf(treeMarker);
    let documentId = marker >= 0
      ? decodedPath.slice(marker + documentMarker.length)
      : treeIndex >= 0
        ? decodedPath.slice(treeIndex + treeMarker.length)
        : '';
    documentId = documentId.replace(/^\/+/, '');
    const storageSeparator = documentId.indexOf(':');
    if (storageSeparator >= 0) documentId = documentId.slice(storageSeparator + 1);
    return documentId || '已授权目录';
  } catch (_) {
    return '已授权目录';
  }
}

function formatBookshelfControlsSummary(source = 'local', filter = 'all', translate = (value) => value) {
  // 折叠头左边固定写“筛选与操作”，这里只给右侧的状态读数：“本地 · 全部”。
  // 以前直接写“本地书架”，和下面分段控件里的“本地书架”重复。
  const official = String(source || '').trim().toLowerCase() === 'official';
  const sourceLabel = official ? '官方' : '本地';
  const filterLabels = {
    all: '全部',
    novel: '小说',
    comic: '漫画',
    drama: '短剧',
    group: '分组',
    publish: '出版',
  };
  const filterLabel = filterLabels[String(filter || '').trim().toLowerCase()] || filterLabels.all;
  return `${translate(sourceLabel)} · ${translate(filterLabel)}`;
}

function resolveReaderChapterTime(chapter = {}, book = {}) {
  const firstPositive = (values) => {
    for (const value of values) {
      const timestamp = Number(value);
      if (Number.isFinite(timestamp) && timestamp > 0) return timestamp;
    }
    return 0;
  };
  const chapterTimestamp = firstPositive([
    chapter?.first_pass_time,
    chapter?.firstPassTime,
    chapter?.chapter_update_time,
    chapter?.chapterUpdateTime,
    chapter?.update_time,
    chapter?.updateTime,
  ]);
  if (chapterTimestamp) return { timestamp: chapterTimestamp, scope: 'chapter' };
  const bookTimestamp = firstPositive([
    book?.last_chapter_first_pass_time,
    book?.lastChapterFirstPassTime,
    book?.last_chapter_update_time,
    book?.lastChapterUpdateTime,
  ]);
  if (bookTimestamp) return { timestamp: bookTimestamp, scope: 'book' };
  return { timestamp: 0, scope: '' };
}

function isDefaultVolumeTitle(title) {
  const label = String(title || '').normalize('NFKC').trim()
    .replace(/^第\s*[0-9〇零一二三四五六七八九十百千万两]+\s*卷\s*:?\s*/, '');
  return /^(?:默认(?:分?卷)?|未分卷|default\s+volume)$/i.test(label);
}

function buildReaderCatalogTree(chapters = []) {
  const source = Array.isArray(chapters) ? chapters : [];
  const roots = [];
  const nodesByKey = new Map();
  const parentByKey = new Map();
  let legacyVolumeName = '';
  let legacyVolumeNumber = 0;

  const ensureNode = (key, title, parentKey = null) => {
    let node = nodesByKey.get(key);
    if (!node) {
      node = { key, title: String(title || ''), chapterIndex: null, children: [] };
      nodesByKey.set(key, node);
    } else if (!node.title && title) {
      node.title = String(title);
    }
    if (!parentByKey.has(key)) {
      parentByKey.set(key, parentKey);
      if (parentKey) {
        const parent = nodesByKey.get(parentKey);
        if (parent && !parent.children.some((child) => child.key === key)) {
          parent.children.push(node);
        }
      } else if (!roots.some((root) => root.key === key)) {
        roots.push(node);
      }
    }
    return node;
  };

  for (let chapterIndex = 0; chapterIndex < source.length; chapterIndex += 1) {
    const chapter = source[chapterIndex] || {};
    const catalogId = String(chapter.catalog_id ?? chapter.catalogId ?? '').trim();
    const chapterKey = catalogId
      ? `catalog:${catalogId}`
      : `chapter:${String(chapter.item_id ?? chapter.itemId ?? chapterIndex)}`;
    const rawPath = Array.isArray(chapter.catalog_path)
      ? chapter.catalog_path
      : (Array.isArray(chapter.catalogPath) ? chapter.catalogPath : []);
    let path = rawPath
      .map((ancestor) => ({
        catalogId: String(ancestor?.catalog_id ?? ancestor?.catalogId ?? '').trim(),
        title: String(ancestor?.title || '').trim(),
      }))
      .filter((ancestor) => ancestor.title || ancestor.catalogId);

    if (!path.length) {
      const volumeName = String(chapter.volume_name ?? chapter.volumeName ?? '').trim();
      if (volumeName) {
        if (legacyVolumeName !== volumeName) {
          legacyVolumeNumber += 1;
          legacyVolumeName = volumeName;
        }
        path = [{
          catalogId: `legacy-volume-${legacyVolumeNumber}`,
          title: volumeName,
        }];
      } else {
        legacyVolumeName = '';
      }
    } else {
      legacyVolumeName = '';
    }

    let parentKey = null;
    const seenPathKeys = new Set();
    for (const ancestor of path) {
      const key = ancestor.catalogId
        ? `catalog:${ancestor.catalogId}`
        : `path:${parentKey || 'root'}:${ancestor.title}`;
      if (key === chapterKey || seenPathKeys.has(key)) break;
      seenPathKeys.add(key);
      ensureNode(key, ancestor.title, parentKey);
      parentKey = key;
    }
    const node = ensureNode(
      chapterKey,
      String(chapter.title || `第${chapterIndex + 1}章`).trim(),
      parentKey,
    );
    if (node.chapterIndex === null) node.chapterIndex = chapterIndex;
  }
  // Only unwrap the outermost sole, non-readable placeholder in the UI tree.
  // Leave raw chapter metadata and child hierarchies (even default-named ones) intact.
  if (roots.length === 1 && roots[0].chapterIndex === null
    && isDefaultVolumeTitle(roots[0].title)) {
    roots.splice(0, 1, ...roots[0].children);
  }
  return roots;
}

const READER_AUTO_SCROLL_RATIO = 0.85;
const READER_AUTO_SPEED_SECONDS = Object.freeze({
  slow: 45,
  normal: 30,
  fast: 18,
  turbo: 10,
});
const READER_AUTO_RESUME_DELAY_MS = 3000;
const READER_AUTO_PRELOAD_SCREENS = 1.5;

function normalizeReaderAutoSpeed(speed) {
  const value = String(speed || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(READER_AUTO_SPEED_SECONDS, value) ? value : 'normal';
}

function readerAutoSpeedDurationMs(speed = 'normal') {
  return READER_AUTO_SPEED_SECONDS[normalizeReaderAutoSpeed(speed)] * 1000;
}

function readerAutoViewportStep(viewportHeight = 0) {
  return Math.max(0, Number(viewportHeight) || 0) * READER_AUTO_SCROLL_RATIO;
}

function readerAutoContinuousDelta(elapsedMs = 0, viewportHeight = 0, speed = 'normal') {
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  return readerAutoViewportStep(viewportHeight) * elapsed / readerAutoSpeedDurationMs(speed);
}

function readerAutoNextScrollTarget(
  previousTarget = 0,
  actualScrollTop = 0,
  delta = 0,
  maximumScrollTop = Number.POSITIVE_INFINITY,
) {
  const actual = Math.max(0, Number(actualScrollTop) || 0);
  const previous = Math.max(0, Number(previousTarget) || 0);
  const maximum = Number.isFinite(Number(maximumScrollTop))
    ? Math.max(0, Number(maximumScrollTop) || 0)
    : Number.POSITIVE_INFINITY;
  const base = Math.abs(previous - actual) > 2
    ? actual
    : Math.max(actual, previous);
  return Math.min(maximum, base + Math.max(0, Number(delta) || 0));
}

function readerTocAnchoredScrollTop(
  scrollTop = 0,
  beforeAnchorTop = null,
  afterAnchorTop = null,
  maximumScrollTop = Number.POSITIVE_INFINITY,
) {
  const current = Math.max(0, Number(scrollTop) || 0);
  const maximum = Number.isFinite(Number(maximumScrollTop))
    ? Math.max(0, Number(maximumScrollTop) || 0)
    : Number.POSITIVE_INFINITY;
  const before = beforeAnchorTop == null ? Number.NaN : Number(beforeAnchorTop);
  const after = afterAnchorTop == null ? Number.NaN : Number(afterAnchorTop);
  const adjusted = Number.isFinite(before) && Number.isFinite(after)
    ? current + after - before
    : current;
  return Math.min(maximum, Math.max(0, adjusted));
}

function readerAutoNeedsNextChapter(
  scrollTop = 0,
  scrollHeight = 0,
  viewportHeight = 0,
  preloadScreens = READER_AUTO_PRELOAD_SCREENS,
) {
  const viewport = Math.max(0, Number(viewportHeight) || 0);
  const remaining = Math.max(
    0,
    (Number(scrollHeight) || 0) - viewport - Math.max(0, Number(scrollTop) || 0),
  );
  return remaining <= viewport * Math.max(0, Number(preloadScreens) || 0);
}

function readerAutoReachedEnd(scrollTop = 0, scrollHeight = 0, viewportHeight = 0, epsilon = 1) {
  const maximum = Math.max(0, (Number(scrollHeight) || 0) - (Number(viewportHeight) || 0));
  return maximum <= Math.max(0, Number(epsilon) || 0)
    || (Number(scrollTop) || 0) >= maximum - Math.max(0, Number(epsilon) || 0);
}

function classifyReaderGesture(start = {}, end = {}, bounds = {}) {
  const startX = toNumber(start.x, 0);
  const startY = toNumber(start.y, 0);
  const endX = toNumber(end.x, startX);
  const endY = toNumber(end.y, startY);
  const elapsed = Math.max(0, toNumber(end.time, 0) - toNumber(start.time, 0));
  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const horizontal = Math.abs(deltaX);
  const vertical = Math.abs(deltaY);
  const left = toNumber(bounds.left, 0);
  const width = Math.max(0, toNumber(bounds.width, 0));
  // Issue #315：翻页模式下左右滑动按屏翻页（page-next/page-previous），
  // 到边界才跨章；调用方按 pageMode 决定走按屏翻还是直接跳章。
  // 边缘起始保留给系统/目录手势，不触发滑动翻页。
  const paged = start.pageMode === 'paged' || end.pageMode === 'paged'
    || bounds.pageMode === 'paged';
  const startedNearEdge = width > 0
    && (startX <= left + width * 0.08 || startX >= left + width * 0.92);

  if (!startedNearEdge && elapsed <= 900 && horizontal >= 64 && horizontal > vertical * 1.35) {
    if (paged) return deltaX < 0 ? 'page-next' : 'page-previous';
    return deltaX < 0 ? 'next' : 'previous';
  }

  const insideCenter = width > 0
    && endX >= left + width * 0.25
    && endX <= left + width * 0.75;
  if (elapsed <= 600 && horizontal <= 12 && vertical <= 12 && insideCenter) {
    return 'toggle';
  }
  // Issue #382: in paged mode a tap on the outer margin turns the page, the way
  // every desktop reader does it, and the center keeps toggling the chrome.
  // The near-edge guard above only applies to swipes, which would collide with
  // the browser's back/forward gestures; a plain tap carries no such gesture.
  if (paged && elapsed <= 600 && horizontal <= 12 && vertical <= 12 && width > 0) {
    return endX < left + width * 0.5 ? 'page-previous' : 'page-next';
  }
  return 'none';
}

// ===== 漫画阅读器：章节内位置、翻页预加载、双击判定 =====
// 位置用「页号 + 页内比例」记（2.25 = 第 3 页往下四分之一），不记像素：
// 图片尺寸后到、窗口旋转或换了单页/连续模式，页高都会变，页号不会。
// 思路参考 fqapp 的 comic-page 位置单位，代码按我们的 DOM 结构自己写。
const COMIC_POSITION_UNIT = 'comic-page';
const COMIC_POSITION_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const COMIC_PRELOAD_AHEAD = 3;
const COMIC_PRELOAD_ENCRYPTED_AHEAD = 2;
const COMIC_PRELOAD_BEHIND = 1;
const COMIC_DOUBLE_TAP_MS = 320;
const COMIC_DOUBLE_TAP_DISTANCE = 40;

function comicPageBoxes(pages) {
  return (Array.isArray(pages) ? pages : []).map((page) => ({
    top: toNumber(page && page.top, 0),
    height: Math.max(0, toNumber(page && page.height, 0)),
  }));
}

// offset 是视口顶边在内容里的位置（scrollTop）。atEnd 表示已经滚到底，
// 这时记成「整话读完」（等于页数），重开时直接落到最后。
function comicPositionAtOffset(pages, offset, options = {}) {
  const boxes = comicPageBoxes(pages);
  const total = boxes.length;
  if (!total) return 0;
  if (options.atEnd) return total;
  const top = toNumber(offset, 0);
  if (top <= 0) return 0;
  let found = -1;
  for (let index = 0; index < total; index += 1) {
    if (boxes[index].height <= 0) continue;
    if (boxes[index].top <= top) found = index;
    else break;
  }
  if (found < 0) return 0;
  const box = boxes[found];
  const fraction = Math.min(0.999, Math.max(0, (top - box.top) / box.height));
  return Math.round((found + fraction) * 1000) / 1000;
}

function comicOffsetForPosition(pages, position) {
  const boxes = comicPageBoxes(pages);
  const total = boxes.length;
  const value = toNumber(position, 0);
  if (!total || value <= 0) return 0;
  if (value >= total) {
    const last = boxes[total - 1];
    return last.top + last.height;
  }
  const page = Math.floor(value);
  const box = boxes[page];
  return box.top + (value - page) * box.height;
}

function comicPositionRecord(chapterId, position, total, now = Date.now()) {
  const pages = toInt(total, 0);
  const chapter = String(chapterId || '').trim();
  if (!chapter || !pages) return null;
  const value = Math.min(pages, Math.max(0, toNumber(position, 0)));
  return {
    unit: COMIC_POSITION_UNIT,
    chapter_id: chapter,
    position: Math.round(value * 1000) / 1000,
    total: pages,
    updated_at: toInt(now, 0),
  };
}

// 读回保存的位置：只认同一话、同一单位、半年内的记录；页数变了按新页数截断。
function normalizeComicPosition(saved, chapterId, total, now = Date.now()) {
  let record = saved;
  if (typeof record === 'string') {
    try {
      record = JSON.parse(record);
    } catch (_) {
      return null;
    }
  }
  if (!record || typeof record !== 'object') return null;
  if (record.unit !== COMIC_POSITION_UNIT) return null;
  const chapter = String(chapterId || '').trim();
  if (!chapter || String(record.chapter_id || '') !== chapter) return null;
  const pages = toInt(total, 0);
  if (!pages) return null;
  const updated = toNumber(record.updated_at, 0);
  if (updated > 0 && toNumber(now, 0) - updated > COMIC_POSITION_MAX_AGE_MS) return null;
  const value = Number(record.position);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(pages, value);
}

// 单页模式翻到 current 时要提前准备的页：先往后 ahead 页（由近到远），再往回 behind 页。
function comicPreloadIndices(current, total, ahead = COMIC_PRELOAD_AHEAD, behind = COMIC_PRELOAD_BEHIND) {
  const pages = toInt(total, 0);
  if (!pages) return [];
  const page = Math.min(pages - 1, toInt(current, 0));
  const result = [];
  for (let step = 1; step <= toInt(ahead, 0); step += 1) {
    if (page + step < pages) result.push(page + step);
  }
  for (let step = 1; step <= toInt(behind, 0); step += 1) {
    if (page - step >= 0) result.push(page - step);
  }
  return result;
}

function isComicDoubleTap(previous, tap, options = {}) {
  if (!previous || !tap) return false;
  const maxDelay = toNumber(options.maxDelay, COMIC_DOUBLE_TAP_MS);
  const maxDistance = toNumber(options.maxDistance, COMIC_DOUBLE_TAP_DISTANCE);
  const elapsed = toNumber(tap.time, 0) - toNumber(previous.time, 0);
  if (elapsed < 0 || elapsed > maxDelay) return false;
  const distance = Math.hypot(toNumber(tap.x, 0) - toNumber(previous.x, 0), toNumber(tap.y, 0) - toNumber(previous.y, 0));
  return distance <= maxDistance;
}

function canOpenOfficialBookshelf(accountStatus, cachedItems = []) {
  const hasCache = Array.isArray(cachedItems)
    ? cachedItems.length > 0
    : Math.max(0, Number(cachedItems) || 0) > 0;
  return String(accountStatus || 'logged_out') === 'logged_in' || hasCache;
}

function resolveBookshelfSource(currentSource, accountStatus, options = {}) {
  const current = currentSource === 'official' ? 'official' : 'local';
  const status = String(accountStatus || 'logged_out');
  if (!options.initialized) return status === 'logged_in' ? 'official' : 'local';
  if (options.lastAccountStatus !== 'logged_in' && status === 'logged_in') return 'official';
  if (status === 'logged_out' && current === 'official' && !options.hasOfficialCache) return 'local';
  // expired/error retain the official cache as an offline-readable source.
  return current;
}

function paginateItems(items = [], visibleCount = 0, pageSize = 24) {
  const source = Array.isArray(items) ? items : [];
  const size = Math.max(1, toInt(pageSize, 24));
  const count = Math.max(size, toInt(visibleCount, size));
  const visibleItems = source.slice(0, count);
  return {
    visibleItems,
    remaining: Math.max(0, source.length - visibleItems.length),
  };
}

function formatReadingDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(toNumber(seconds, 0)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remain = total % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${remain} 秒`;
  return `${remain} 秒`;
}

function shouldSendReaderProgress(lastSentAt = 0, now = Date.now(), force = false, minimumIntervalMs = 15000) {
  if (force) return true;
  const previous = Math.max(0, toNumber(lastSentAt, 0));
  const current = Math.max(0, toNumber(now, 0));
  const minimumInterval = Math.max(1000, toNumber(minimumIntervalMs, 15000));
  return previous <= 0 || current - previous >= minimumInterval;
}

function enqueueLatestReaderProgress(queue = [], update = {}) {
  const pending = Array.isArray(queue) ? queue : [];
  const bookId = String(update?.bookId || '');
  const chapterId = String(update?.chapterId || '');
  if (bookId && chapterId) {
    const duplicateIndex = pending.findIndex((item) => (
      String(item?.bookId || '') === bookId && String(item?.chapterId || '') === chapterId
    ));
    if (duplicateIndex >= 0) pending.splice(duplicateIndex, 1);
  }
  pending.push(update);
  return pending;
}

function downloadUpdateLabel(item = {}) {
  if (item.update_error) return item.update_status === 'available' ? '有更新（本次检查失败）' : '检查失败，可重试';
  return ({ available: '有更新', current: '目录无变化', unknown: '旧记录，需重下建立基线' })[item.update_status] || '尚未检查书籍更新';
}

function filenameTemplatePreview(template = '') {
  if (/[\x00-\x1f\x7f]/.test(String(template))) return '';
  const value = String(template || '').trim() || '{title} - {author}';
  const remaining = value.replace(/\{(?:title|original_title|author|book_id|status|chapter_count|word_count|last_update)\}/g, '');
  if (new TextEncoder().encode(value).length > 120 || /[{}<>:"/\\|?*\x00-\x1f\x7f]/.test(remaining)
      || !/\{(?:title|original_title|book_id)\}/.test(value) || (value.match(/\{/g) || []).length > 10) return '';
  // Issue #440：{original_title} 是作者起的原书名，没改过名时就是书名。
  return value.replace(/\{(title|original_title|author|book_id|status|chapter_count|word_count|last_update)\}/g, (_, token) => ({ title: '示例书名', original_title: '示例原名', author: '示例作者', book_id: '7143038691944959011', status: '连载中', chapter_count: '1200', word_count: '52.3万字', last_update: '2026-01-01' })[token]) + '.txt';
}

// Issue #398：官方书架「分组」内的排序。只使用书架接口与本机记录里真实存在的字段：
// - app：保持后端给出的顺序（置顶优先，其次按 last_operate_time 最近操作在前，
//   与番茄 App 书架的默认顺序一致）；
// - title：书名（multidetail 的 book_name）；
// - added：加入书架时间（bookshelf/info 的 add_shelf_time）；
// - read：最近阅读（reader/book/progress 的 read_timestamp，与本机阅读进度取较新者）；
// - updated：最近更新（multidetail 的 last_chapter_update_time）；
// - duration：本机阅读时长（本机 reading_time.total_seconds，不是官方累计时长）。
// 缺值的书（例如从未读过、接口没给时间）不论升降序都排在最后，同值保持 App 顺序。
const OFFICIAL_GROUP_SORT_KEYS = ['app', 'title', 'added', 'read', 'updated', 'duration'];
const OFFICIAL_GROUP_SORT_DEFAULT_DIRECTION = {
  app: 'asc',
  title: 'asc',
  added: 'desc',
  read: 'desc',
  updated: 'desc',
  duration: 'desc',
};

function normalizeOfficialGroupSort(value) {
  const source = value && typeof value === 'object' ? value : {};
  const key = OFFICIAL_GROUP_SORT_KEYS.includes(source.key) ? source.key : 'app';
  const direction = key !== 'app' && ['asc', 'desc'].includes(source.direction)
    ? source.direction
    : OFFICIAL_GROUP_SORT_DEFAULT_DIRECTION[key];
  return { key, direction };
}

function officialSortSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  // 接口时间戳有秒和毫秒两种，统一换算成秒再比较。
  return number > 10_000_000_000 ? Math.floor(number / 1000) : Math.floor(number);
}

function officialGroupSortValue(book, key, context = {}) {
  const bookId = String(book?.book_id || '');
  if (key === 'title') return String(book?.title || '').trim();
  if (key === 'added') return officialSortSeconds(book?.add_shelf_time);
  if (key === 'updated') return officialSortSeconds(book?.last_chapter_update_time);
  if (key === 'read') {
    return Math.max(
      officialSortSeconds(book?.official_read_at),
      officialSortSeconds(book?.local_progress?.updated_at),
      officialSortSeconds(context.readingProgress?.[bookId]?.updated_at),
    );
  }
  if (key === 'duration') {
    const seconds = Number(context.readingTime?.[bookId]?.total_seconds);
    return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  }
  return 0;
}

function sortOfficialGroupBooks(items = [], sort = {}, context = {}) {
  const source = Array.isArray(items) ? items : [];
  const { key, direction } = normalizeOfficialGroupSort(sort);
  if (key === 'app') return [...source];
  const sign = direction === 'asc' ? 1 : -1;
  const collator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
    : null;
  return source
    .map((book, index) => ({ book, index, value: officialGroupSortValue(book, key, context) }))
    .sort((left, right) => {
      const leftMissing = key === 'title' ? !left.value : left.value <= 0;
      const rightMissing = key === 'title' ? !right.value : right.value <= 0;
      if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
      let order = 0;
      if (!leftMissing) {
        order = key === 'title'
          ? (collator ? collator.compare(left.value, right.value) : String(left.value).localeCompare(String(right.value)))
          : left.value - right.value;
      }
      return order * sign || left.index - right.index;
    })
    .map((entry) => entry.book);
}

// Issue #421：单本自定义文件名（下载前填写 / 下载后改名）。
// 规则和后端 validate_export_filename / safe_filename 保持一致：不能为空、不能含
// < > : " / \ | ? * 和控制字符、不能以点或空格开头结尾，加上扩展名后不超过
// EXPORT_FILENAME_MAX_BYTES 字节。扩展名由程序补上，用户多写了 .txt/.epub 会去掉。
const EXPORT_FILENAME_ILLEGAL = /[<>:"/\\|?*\u0000-\u001f\u007f]/;
const EXPORT_FILENAME_MAX_BYTES = 180; // 后端 parser::MAX_EXPORT_FILENAME_BYTES
const EXPORT_FILENAME_DEFAULT_TEMPLATE = '{title} - {author}';
const exportFilenameBytes = (value) => new TextEncoder().encode(String(value)).length;

function exportFilenameSafePart(value) {
  const replaced = String(value ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_');
  const trimmed = replaced.replace(/^[.\s]+|[.\s]+$/g, '');
  return Array.from(trimmed).slice(0, 120).join('');
}

// 按全局“导出文件名格式”给出单本书的默认文件名（不含扩展名），用作输入框初值。
// 只是预填：用户没改时不会把它发给后端，实际文件名仍由后端按模板生成。
function exportFilenameStem(template, meta = {}) {
  const title = exportFilenameSafePart(meta.title || meta.book_name || meta.book_id || '') || 'book';
  const author = String(meta.author || '').trim() ? exportFilenameSafePart(meta.author) : '';
  const tpl = String(template || '').trim();
  if (!tpl || tpl === EXPORT_FILENAME_DEFAULT_TEMPLATE || !filenameTemplatePreview(tpl)) {
    return author && author !== 'book' ? `${title} - ${author}` : title;
  }
  const lastUpdate = Number(meta.last_update || 0);
  const lastUpdateText = lastUpdate > 0
    ? (() => {
      const date = new Date(lastUpdate * 1000);
      const pad = (n) => String(n).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    })()
    : '';
  const chapterCount = Number(meta.chapter_count || 0);
  const originalTitle = String(meta.original_title || '').trim() ? exportFilenameSafePart(meta.original_title) : title;
  const rendered = tpl
    .replaceAll('{original_title}', originalTitle)
    .replaceAll('{title}', title)
    .replaceAll('{author}', author)
    .replaceAll('{book_id}', exportFilenameSafePart(meta.book_id || ''))
    .replaceAll('{status}', String(meta.status || '').trim() ? exportFilenameSafePart(meta.status) : '')
    .replaceAll('{chapter_count}', chapterCount > 0 ? String(chapterCount) : '')
    .replaceAll('{word_count}', String(meta.word_count || '').trim() ? exportFilenameSafePart(meta.word_count) : '')
    .replaceAll('{last_update}', lastUpdateText);
  return exportFilenameSafePart(rendered) || title;
}

// Windows 设备名（CON、PRN、AUX、NUL、COM1–9、LPT1–9）带扩展名也是保留的。
function isWindowsReservedFilename(fileName) {
  const device = String(fileName || '').split('.')[0].trimEnd().toUpperCase();
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(device);
}

// 搜索框里填的是书的链接或书籍 ID 时直接打开详情，不再先出一条搜索结果。
// 纯数字至少 10 位才算 ID（番茄书籍 ID 是 19 位），免得把《1984》当成 ID。
function searchInputBookTarget(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/^https?:\/\/\S+$/i.test(text)) return 'link';
  if (/^\d{10,}$/.test(text)) return 'id';
  return '';
}

// 文件名格式里点字段按钮：把占位符插到光标处（替换选中的文字），返回新值和光标位置。
// 模板最长 120 字，超出就不插。
function insertFilenameToken(value, start, end, token, maxLength = 120) {
  const text = String(value ?? '');
  const from = Math.max(0, Math.min(Number(start) || 0, text.length));
  const to = Math.max(from, Math.min(Number.isFinite(Number(end)) ? Number(end) : from, text.length));
  const next = `${text.slice(0, from)}${token}${text.slice(to)}`;
  if (next.length > maxLength) return { value: text, caret: to };
  return { value: next, caret: from + String(token).length };
}

// #422：自定义简介。统一换行、去掉首尾空白，长度上限和后端一致。
const CUSTOM_SYNOPSIS_MAX_CHARS = 5000;

function normalizeCustomSynopsis(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

function validateCustomSynopsis(value) {
  const text = normalizeCustomSynopsis(value);
  if ([...text].length > CUSTOM_SYNOPSIS_MAX_CHARS) {
    return { ok: false, value: text, message: `简介最多 ${CUSTOM_SYNOPSIS_MAX_CHARS} 字，请删短一些` };
  }
  return { ok: true, value: text, message: '' };
}

function validateExportFilenameStem(value, format = 'txt') {
  const extension = String(format || '').toLowerCase() === 'epub' ? 'epub' : 'txt';
  let stem = String(value ?? '').trim();
  const suffix = new RegExp(`\\.(?:${extension}|txt|epub)$`, 'i');
  stem = stem.replace(suffix, '').trim();
  if (!stem) return { ok: false, value: '', fileName: '', message: '文件名不能为空' };
  if (EXPORT_FILENAME_ILLEGAL.test(stem)) {
    return { ok: false, value: stem, fileName: '', message: '文件名不能包含 < > : " / \\ | ? * 等字符' };
  }
  if (/^[.\s]|[.\s]$/.test(stem)) {
    return { ok: false, value: stem, fileName: '', message: '文件名不能以点或空格开头或结尾' };
  }
  const fileName = `${stem}.${extension}`;
  // #421：和自动生成文件名同一条规则（parser.rs is_windows_reserved_name）。
  if (isWindowsReservedFilename(fileName)) {
    return { ok: false, value: stem, fileName, message: '这是 Windows 系统保留的名字（如 CON、NUL、COM1），请换一个文件名' };
  }
  if (exportFilenameBytes(fileName) > EXPORT_FILENAME_MAX_BYTES) {
    return { ok: false, value: stem, fileName, message: '文件名太长，请删短一些' };
  }
  return { ok: true, value: stem, fileName, message: '' };
}

// 设置互斥：两项设置不能同时生效时，开启一项会自动关闭另一项，并用同一句话提示。
// 规则只在这里定义一次，设置页、阅读器面板、启动时的旧配置修正都读这一份。
// keep 表示加载旧配置时两项都开着要保留哪一项：选的是此前实际生效的那一项，
// 修正后界面表现不变，只是把被压住的那一项如实关掉。
const SETTINGS_CONFLICT_RULES = [
  {
    id: 'simple-mode-para-badges',
    a: { key: 'reader_simple_mode', label: '简洁阅读模式' },
    b: { key: 'show_para_badges', label: '显示文中段评气泡' },
    reason: '简洁阅读模式会隐藏正文里的段评气泡',
    keep: 'a',
  },
  {
    id: 'eink-page-turn',
    a: { key: 'display_mode_eink', label: '墨水屏显示模式' },
    b: { key: 'page_turn_animated', label: '翻页动效' },
    reason: '墨水屏模式不播放翻页动画',
    keep: 'a',
  },
  // 后两组的另一边是“选择型”设置（阅读配色、外观总有一个值），不存在“两项都开着”。
  // “OLED 纯黑 + 羊皮纸”“跟随阅读配色 + 深色外观”都是正常组合：前者关掉 OLED
  // 就回到羊皮纸，后者正是跟随功能本身。加载时改掉任何一边都会误伤，所以加载时
  // 不改值，而是在对应的设置处如实说明哪一项暂不生效（fixedPaletteHint、
  // readerSyncAppearanceHint）；用户主动换配色 / 外观时才关掉另一项并弹提示。
  {
    id: 'fixed-palette-reader-theme',
    a: { key: 'display_mode_fixed_palette', label: 'OLED 纯黑 / 墨水屏显示模式' },
    b: { key: 'reader_theme_choice', label: '阅读配色' },
    reason: 'OLED 纯黑和墨水屏会用固定配色盖住阅读配色',
    keep: null,
  },
  {
    id: 'reader-sync-app-appearance',
    a: { key: 'reader_sync_app_theme', label: '应用界面跟随阅读配色' },
    b: { key: 'app_appearance_choice', label: '外观' },
    reason: '跟随阅读配色时主界面不使用“外观”里的明暗模式和配色',
    keep: null,
  },
];

// OLED 纯黑 / 墨水屏各自的名字和冲突原因：提示里点明是哪一个模式、盖成了什么样。
const FIXED_PALETTE_MODES = Object.freeze({
  oled: Object.freeze({ label: 'OLED 纯黑显示模式', reason: 'OLED 纯黑模式会用固定的黑底灰字盖住阅读配色' }),
  eink: Object.freeze({ label: '墨水屏显示模式', reason: '墨水屏模式会用固定的白底黑字盖住阅读配色' }),
});

function fixedPaletteMode(mode) {
  return FIXED_PALETTE_MODES[String(mode || '')] || null;
}

function settingsConflictRule(id) {
  return SETTINGS_CONFLICT_RULES.find((rule) => rule.id === id) || null;
}

// 统一提示：已开启“X”，已自动关闭“Y”（二者冲突：……）
function settingsConflictMessage(onLabel, offLabel, reason) {
  return `已开启“${onLabel}”，已自动关闭“${offLabel}”（二者冲突：${reason}）`;
}

// 加载旧配置时的提示：已保留“X”，已自动关闭“Y”（二者冲突：……）
function settingsConflictLoadMessage(keptLabel, offLabel, reason) {
  return `已保留“${keptLabel}”，已自动关闭“${offLabel}”（二者冲突：${reason}）`;
}

// 选择型设置换了值：已切换到阅读配色“羊皮纸”，已自动关闭“OLED 纯黑显示模式”（二者冲突：……）
function settingsChoiceConflictMessage(kindLabel, choiceLabel, offLabel, reason) {
  return `已切换到${kindLabel}“${choiceLabel}”，已自动关闭“${offLabel}”（二者冲突：${reason}）`;
}

// 在 OLED 纯黑 / 墨水屏下换了阅读配色（themeLabel 是新配色的名字）。不是固定配色模式返回空串。
function fixedPaletteConflictMessage(mode, themeLabel) {
  const info = fixedPaletteMode(mode);
  if (!info) return '';
  return settingsChoiceConflictMessage('阅读配色', themeLabel || '自定义', info.label, info.reason);
}

// 跟随阅读配色生效时换了明暗模式或界面配色（kindLabel：“明暗模式”/“界面配色”）。
function readerSyncConflictMessage(kindLabel, choiceLabel) {
  const rule = settingsConflictRule('reader-sync-app-appearance');
  return settingsChoiceConflictMessage(kindLabel, choiceLabel, rule.a.label, rule.reason);
}

// 阅读主题面板里的常驻说明：固定配色模式下，这里选的配色在阅读器里暂不显示。
function fixedPaletteHint(mode) {
  const info = fixedPaletteMode(mode);
  if (!info) return '';
  return `当前是“${info.label}”，阅读器里暂不显示这里的配色；选择配色会自动切回普通显示。`;
}

// 外观设置里的常驻说明：跟随阅读配色生效时，明暗模式和界面配色暂不生效。
// 阅读配色是“跟随应用”时跟随不起作用，外观照常生效，返回空串。
function readerSyncAppearanceHint(syncOn, readerTheme, themeLabel) {
  if (!syncOn || !readerTheme || readerTheme === 'default') return '';
  return `已开启“应用界面跟随阅读配色”，主界面正在使用阅读配色“${themeLabel || readerTheme}”，下面的明暗模式和配色暂不生效；在这里重新选择会自动关闭跟随。`;
}

// 用户刚把 changedKey 打开：返回需要关闭的另一项和提示文案；没有冲突返回 null。
function resolveSettingsConflictOnEnable(changedKey, values = {}) {
  for (const rule of SETTINGS_CONFLICT_RULES) {
    const pair = rule.a.key === changedKey ? [rule.a, rule.b] : rule.b.key === changedKey ? [rule.b, rule.a] : null;
    if (!pair) continue;
    const [on, other] = pair;
    if (!values[other.key]) continue;
    return { rule: rule.id, turnOff: other.key, message: settingsConflictMessage(on.label, other.label, rule.reason) };
  }
  return null;
}

// 启动时修正旧配置：两项都开着的，按 keep 关掉另一项。
function normalizeSettingsConflicts(values = {}) {
  const turnOff = [];
  const messages = [];
  for (const rule of SETTINGS_CONFLICT_RULES) {
    if (!rule.keep) continue;
    if (!values[rule.a.key] || !values[rule.b.key]) continue;
    const kept = rule.keep === 'a' ? rule.a : rule.b;
    const off = rule.keep === 'a' ? rule.b : rule.a;
    turnOff.push(off.key);
    messages.push(settingsConflictLoadMessage(kept.label, off.label, rule.reason));
  }
  return { turnOff, messages };
}

// 原始异常不上屏：后端或 WebView 抛出的英文/技术性报错（reqwest、os error、
// JSON 解析、TypeError……）换成一句人话；已经是中文业务文案的原样放行。
// keepDetail 用于下载、文件、设置这类用户需要看到具体原因的地方：技术性报错
// 仍给友好说明，但在括号里附上截短的原文。
const USER_ERROR_TIMEOUT = '加载超时，请检查网络后重试';
const USER_ERROR_NETWORK = '网络连接异常，请稍后重试';
const USER_ERROR_PARSE = '内容解析失败，请稍后重试';
const USER_ERROR_FILE = '文件读写失败：没有权限或磁盘空间不足，请检查保存目录';
const USER_ERROR_BUSY = '请求太频繁，请稍后再试';
const USER_ERROR_SERVER = '服务器暂时不可用，请稍后重试';
const USER_ERROR_DEFAULT = '操作失败，请稍后重试';
const TECHNICAL_ERROR_PATTERN = /error sending request|reqwest|hyper::|tokio|os error \d+|errno|\bE(?:CONN\w+|TIMEDOUT|NOTFOUND|AI_AGAIN|PIPE)\b|dns error|tcp connect|connection (?:refused|reset|closed|aborted)|broken pipe|tls|certificate|\bssl\b|invalid type:|missing field|line \d+ column \d+|unexpected (?:token|end|character|eof)|\bjson\b|failed to fetch|networkerror|load failed|typeerror|referenceerror|syntaxerror|rangeerror|undefined is not|cannot read propert|is not a function|is not defined|panicked|backtrace|status code \d{3}|\bhttp\s?\d{3}\b|permission denied|access is denied|read-only file system|no space left|timed out|deadline (?:has )?elapsed|\[object /i;

function userFacingErrorRaw(error) {
  if (error === null || error === undefined) return '';
  if (typeof error === 'string') return error.trim();
  const message = error.message || error.detail || error.error || (error.payload && (error.payload.message || error.payload.detail)) || '';
  return String(message || (typeof error.toString === 'function' && error.toString !== Object.prototype.toString ? error : '') || '').trim();
}

function userFacingErrorCategory(raw, status) {
  const text = String(raw || '');
  if (status === 504 || /timed? ?out|timeout|deadline (?:has )?elapsed|ETIMEDOUT|超时/i.test(text)) return USER_ERROR_TIMEOUT;
  if (/permission denied|access is denied|os error (?:5|13|28|30|112)\b|read-only file system|no space left|disk (?:is )?full/i.test(text)) return USER_ERROR_FILE;
  if (status === 429 || /too many requests|rate limit|\b429\b/i.test(text)) return USER_ERROR_BUSY;
  if (/error sending request|failed to fetch|networkerror|load failed|network|dns|tcp connect|connect(?:ion)? (?:refused|reset|closed|aborted|error)|\bE(?:CONN\w+|NOTFOUND|AI_AGAIN|PIPE)\b|broken pipe|socket|tls|certificate|\bssl\b|offline|unreachable/i.test(text)) return USER_ERROR_NETWORK;
  if (/\bjson\b|parse|unexpected (?:token|end|character|eof)|invalid type:|missing field|deserializ|decode|line \d+ column \d+|syntaxerror/i.test(text)) return USER_ERROR_PARSE;
  if ((status >= 500 && status < 600 && status !== 500) || /status code 5\d\d|\bhttp\s?5\d\d\b|bad gateway|service unavailable/i.test(text)) return USER_ERROR_SERVER;
  return '';
}

function userFacingError(error, fallback = USER_ERROR_DEFAULT, options = {}) {
  const fallbackText = String(fallback || USER_ERROR_DEFAULT);
  const raw = userFacingErrorRaw(error);
  if (!raw) return fallbackText;
  const status = Number(error && typeof error === 'object' ? error.status : 0) || 0;
  const hasChinese = /[\u4e00-\u9fff]/.test(raw);
  const technical = TECHNICAL_ERROR_PATTERN.test(raw);
  // 中文且不夹带技术细节：后端/前端自己写的业务提示，原样给用户。
  if (hasChinese && !technical) return raw;
  const friendly = userFacingErrorCategory(raw, status) || fallbackText;
  if (!options.keepDetail) return friendly;
  const detail = raw.replace(/\s+/g, ' ').slice(0, 120);
  return detail && detail !== friendly ? `${friendly}（${detail}）` : friendly;
}

// 设置页里只存在本机的几项偏好（启动时检查新版本、搜索记录……）。
// 默认值就是原来写死的行为：用户什么都不改，体验和以前一样。
const EXTRA_PREFS_STORAGE_KEY = 'fanqie.prefs.extra';
const SEARCH_HISTORY_LIMITS = Object.freeze([5, 10, 20, 30]);
const COMIC_PRELOAD_AHEAD_OPTIONS = Object.freeze([1, 2, 3, 5]);
const PLAYER_CONTROLS_IDLE_OPTIONS = Object.freeze([2, 3, 5, 8]);
const EXTRA_PREF_DEFAULTS = Object.freeze({
  auto_check_app_update: true,
  search_history_enabled: true,
  search_history_limit: 10,
  // Issue #430：记录本地阅读历史（“历史 → 阅读历史”），默认开启。
  reading_history_enabled: true,
  // Issue #521：短剧 / 漫画的观看记录也进同一份历史，各自一个开关，默认开启。
  record_drama_history: true,
  record_comic_history: true,
  // Issue #522：手机上把书城 / 短剧 / 漫画折叠成一个「内容」入口，默认折叠。
  nav_fold_media: true,
  // #521：把「继续阅读」和「继续播放」拆成两个入口。默认关闭，保持原来的单入口。
  resume_split: false,
  // 漫画：每次启动后第一次打开用连续滚动；单页模式提前加载 3 页（COMIC_PRELOAD_AHEAD）。
  comic_default_paged: false,
  // 单页模式按日漫习惯从右往左翻：点左边 / 向右滑 / ← 是下一页。
  comic_rtl: false,
  // Issue #428：连续模式滑到底自动进入下一话，默认关闭。
  comic_auto_next: false,
  // Issue #428：跨话连续长条，上下滚动时把下一话接在下面连成一条，默认关闭。
  comic_continuous_strip: false,
  comic_preload_ahead: 3,
  // 漫画下载格式：images 逐页存图片（原来的做法），cbz 每话一个 CBZ 压缩包。
  comic_download_format: 'images',
  // 短剧沉浸播放时 3 秒不操作收起控件（原 PLAYER_CONTROLS_IDLE_MS）。
  player_controls_idle_seconds: 3,
  // Issue #426: 导航栏（手机上是底栏）里隐藏的入口，逗号分隔；默认空 = 全部显示。
  hidden_nav_views: '',
});

// Issue #426: 可以隐藏的导航入口；搜索和设置始终显示（设置要能把隐藏的改回来）。
// #522：「继续阅读 / 播放」也是可隐藏的入口，它没有自己的视图，用 resume 这个键。
// #522：「继续阅读」和「继续播放」拆开之后，后者也是一个可隐藏的入口。
const HIDEABLE_NAV_VIEWS = Object.freeze(['drama', 'comic', 'bookshelf', 'resume', 'resume_watch', 'history']);

function normalizeHiddenNavViews(value) {
  const items = Array.isArray(value) ? value : String(value ?? '').split(',');
  const wanted = new Set(items.map((item) => String(item).trim()));
  // 固定顺序，同一组选择只有一种写法，和默认值比较时不受顺序影响。
  return HIDEABLE_NAV_VIEWS.filter((view) => wanted.has(view)).join(',');
}

function pickOption(options, value, fallback) {
  const number = Number(value);
  return options.includes(number) ? number : fallback;
}

function normalizeExtraPrefs(values) {
  const source = values && typeof values === 'object' ? values : {};
  return {
    auto_check_app_update: source.auto_check_app_update !== false,
    search_history_enabled: source.search_history_enabled !== false,
    search_history_limit: pickOption(SEARCH_HISTORY_LIMITS, source.search_history_limit,
      EXTRA_PREF_DEFAULTS.search_history_limit),
    reading_history_enabled: source.reading_history_enabled !== false,
    record_drama_history: source.record_drama_history !== false,
    record_comic_history: source.record_comic_history !== false,
    nav_fold_media: source.nav_fold_media !== false,
    resume_split: source.resume_split === true,
    comic_default_paged: source.comic_default_paged === true,
    comic_rtl: source.comic_rtl === true,
    comic_auto_next: source.comic_auto_next === true,
    comic_continuous_strip: source.comic_continuous_strip === true,
    comic_preload_ahead: pickOption(COMIC_PRELOAD_AHEAD_OPTIONS, source.comic_preload_ahead,
      EXTRA_PREF_DEFAULTS.comic_preload_ahead),
    comic_download_format: ['cbz', 'pdf'].includes(source.comic_download_format) ? source.comic_download_format : 'images',
    player_controls_idle_seconds: pickOption(PLAYER_CONTROLS_IDLE_OPTIONS, source.player_controls_idle_seconds,
      EXTRA_PREF_DEFAULTS.player_controls_idle_seconds),
    hidden_nav_views: normalizeHiddenNavViews(source.hidden_nav_views),
  };
}

function loadExtraPrefs(storage) {
  try {
    const raw = storage?.getItem(EXTRA_PREFS_STORAGE_KEY);
    return normalizeExtraPrefs(raw ? JSON.parse(raw) : null);
  } catch (_) {
    return normalizeExtraPrefs(null);
  }
}

// 只改传进来的几项，其余保持原值；全部等于默认值时删掉存储，回到“从没改过”。
function saveExtraPrefs(storage, patch) {
  const next = normalizeExtraPrefs({ ...loadExtraPrefs(storage), ...(patch && typeof patch === 'object' ? patch : {}) });
  const defaults = normalizeExtraPrefs(null);
  try {
    if (Object.keys(defaults).every((key) => defaults[key] === next[key])) storage?.removeItem(EXTRA_PREFS_STORAGE_KEY);
    else storage?.setItem(EXTRA_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

// 书架“最近看过的放上面”：本地书架按最近阅读（没读过按加入时间）从新到旧，和
// backend/state.rs 的 bookshelf_list 一样；官方书架置顶优先，再按最近阅读或操作时间，
// 和 backend/account.rs 的 sort_official_bookshelf_items 一样。都是稳定排序，时间相同保持原顺序。
// 阅读器保存进度后前端立刻用这两个函数重排，不用等下次刷新书架。
function sortLocalBookshelfByRecent(items) {
  const list = Array.isArray(items) ? items.slice() : [];
  const recency = (book) => Number(book?.last_read_at || book?.added_at || 0) || 0;
  return list
    .map((book, index) => ({ book, index }))
    .sort((left, right) => (recency(right.book) - recency(left.book)) || (left.index - right.index))
    .map(({ book }) => book);
}

function sortOfficialBookshelfByRecent(items) {
  const list = Array.isArray(items) ? items.slice() : [];
  const pinned = (book) => (book?.is_pin === true ? 1 : 0);
  const recency = (book) => Number(book?.last_operate_time || 0) || 0;
  return list
    .map((book, index) => ({ book, index }))
    .sort((left, right) => (
      (pinned(right.book) - pinned(left.book))
      || (recency(right.book) - recency(left.book))
      || (left.index - right.index)
    ))
    .map(({ book }) => book);
}

// 「恢复默认」按设置分类各自恢复。form 是随设置一起存进后端的项，值和
// backend/model.rs、reader_theme.js、app_appearance.js 里的默认值一致；
// extra 是上面这组本机偏好；local 是段评两个开关和书架、听书的本机开关。保存目录、下载渠道、
// 账号、应用伪装、快捷键和托盘不在任何一组里，恢复默认不会动它们。
const SETTINGS_RESET_DEFAULTS = Object.freeze({
  download: Object.freeze({
    form: Object.freeze({
      file_format: 'txt',
      filename_template: '{title} - {author}',
      auto_check_download_updates: true,
      include_chapter_update_time: false,
      include_paragraph_comments: false,
      paragraph_comment_min_likes: 0,
      paragraph_comments_per_paragraph: 5,
      save_cover_file: false,
      embed_epub_cover: true,
      include_epub_volumes: true,
      include_epub_images: true,
      epub_line_height: '',
      epub_paragraph_spacing: '',
      epub_image_mode: '',
      epub_split: '',
      experimental_novelfm_bulk: true,
    }),
    extra: Object.freeze({}),
    local: Object.freeze({}),
  }),
  reading: Object.freeze({
    form: Object.freeze({
      startup_page: 'search',
      reader_immersive_default: false,
      comic_immersive_default: false,
      reader_option_size: 'medium',
      reader_simple_mode: false,
      reader_theme: 'default',
      reader_sync_app_theme: false,
      reader_text_color: '#1c2622',
      reader_background_color: '#f7f8f7',
      reader_background_image: '',
    }),
    extra: Object.freeze({
      comic_default_paged: false,
      comic_rtl: false,
      comic_auto_next: false,
      comic_continuous_strip: false,
      comic_preload_ahead: 3,
      comic_download_format: 'images',
      player_controls_idle_seconds: 3,
    }),
    // 书架与发现、听书两块的本机开关也在这里；listen_native_media 的值不用，
    // 恢复时删掉存的值、回到平台默认（只有 Android 默认打开）。
    local: Object.freeze({
      para_comments_enabled: true,
      show_para_badges: true,
      discover_enhanced: true,
      shelf_enhanced: true,
      shelf_status_filter: true,
      shelf_stalled_days: 90,
      txt_import_enhanced: true,
      audio_download: true,
      listen_native_media: 'platform',
    }),
  }),
  appearance: Object.freeze({
    form: Object.freeze({ app_appearance: 'classic', app_accent: 'default', app_density: 'compact' }),
    extra: Object.freeze({ hidden_nav_views: '' }),
    local: Object.freeze({}),
  }),
  system: Object.freeze({
    form: Object.freeze({
      task_progress_scope: 'history',
      immersive_system_bars: true,
      immersive_keep_nav_bar: true,
      hide_status_bar: true,
    }),
    extra: Object.freeze({
      auto_check_app_update: true,
      search_history_enabled: true,
      search_history_limit: 10,
      reading_history_enabled: true,
      // Issue #521：短剧 / 漫画的观看记录也归在「系统」这一组里重置。
      record_drama_history: true,
      record_comic_history: true,
      nav_fold_media: true,
      resume_split: false,
    }),
    local: Object.freeze({}),
  }),
});

function settingsResetPlan(category) {
  const plan = Object.hasOwn(SETTINGS_RESET_DEFAULTS, category) ? SETTINGS_RESET_DEFAULTS[category] : null;
  if (!plan) return null;
  return { form: { ...plan.form }, extra: { ...plan.extra }, local: { ...plan.local } };
}

// Issue #430：本地阅读历史（“历史 → 阅读历史”）。后端在每次保存阅读进度时记一笔，
// 这里只负责显示：和最新的阅读进度合并、筛选、把时间写成人话。
const HISTORY_MODES = Object.freeze(['downloads', 'reading']);

function normalizeHistoryMode(value) {
  return HISTORY_MODES.includes(value) ? value : 'downloads';
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

// 秒级时间戳 → “刚刚 / 5 分钟前 / 3 小时前 / 昨天 21:05 / 10月3日 21:05 / 2025-10-03”。
function formatReadingHistoryTime(seconds, nowMs = Date.now()) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return '';
  const when = new Date(value * 1000);
  const now = new Date(nowMs);
  const diff = Math.max(0, nowMs - when.getTime());
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  const time = `${pad2(when.getHours())}:${pad2(when.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (when.getTime() >= startOfToday) {
    return diff < 6 * 60 * 60 * 1000 ? `${Math.floor(diff / 3600000)} 小时前` : `今天 ${time}`;
  }
  if (when.getTime() >= startOfToday - 24 * 60 * 60 * 1000) return `昨天 ${time}`;
  if (when.getFullYear() === now.getFullYear()) return `${when.getMonth() + 1}月${when.getDate()}日 ${time}`;
  return `${when.getFullYear()}-${pad2(when.getMonth() + 1)}-${pad2(when.getDate())}`;
}

// 一条历史要显示的内容。阅读进度在别处更新过（比如账号进度同步拉到了更新的位置），
// 就以更新的那份为准，点进去也会从那里接着读。
function readingHistoryEntryView(item, progress, nowMs = Date.now()) {
  const source = item && typeof item === 'object' ? item : {};
  // Issue #521：这条是书、短剧还是漫画；老存档没有 kind，按书处理。
  const kind = ['drama', 'comic'].includes(String(source.kind || '')) ? String(source.kind) : 'book';
  const unit = kind === 'drama' ? '集' : kind === 'comic' ? '话' : '章';
  const bookId = String(source.book_id || '').trim();
  let chapterTitle = String(source.chapter_title || '').trim();
  let chapterIndex = Number.isInteger(source.chapter_index) ? source.chapter_index : null;
  let ratio = Number(source.read_progress) || 0;
  let lastReadAt = Number(source.last_read_at) || 0;
  // 阅读进度只有书才有；短剧/漫画的进度不进 reading_progress。
  const latest = kind === 'book' && progress && typeof progress === 'object' ? progress : null;
  if (latest && Number(latest.updated_at) > lastReadAt && String(latest.chapter_id || '').trim()) {
    const sameChapter = String(latest.chapter_id) === String(source.chapter_id || '');
    chapterTitle = String(latest.chapter_title || '').trim() || (sameChapter ? chapterTitle : '');
    chapterIndex = Number.isInteger(latest.chapter_index) ? latest.chapter_index : (sameChapter ? chapterIndex : null);
    ratio = Number(latest.read_progress) || 0;
    lastReadAt = Number(latest.updated_at) || lastReadAt;
  }
  const total = Number(source.chapter_total) || 0;
  const chapterText = chapterTitle
    || (chapterIndex !== null ? `第 ${chapterIndex + 1} ${unit}` : '');
  const parts = [];
  if (chapterText) parts.push(`${kind === 'book' ? '读到' : '看到'} ${chapterText}`);
  if (chapterIndex !== null && total > 0) parts.push(`${Math.min(chapterIndex + 1, total)}/${total} ${unit}`);
  const percent = Math.round(Math.min(Math.max(ratio, 0), 1) * 100);
  if (percent > 0 && percent < 100) parts.push(`本章 ${percent}%`);
  const title = String(source.book_name || '').trim();
  const fallbackTitle = kind === 'drama' ? `短剧 ${bookId}` : kind === 'comic' ? `漫画 ${bookId}` : `书籍 ${bookId}`;
  const emptyPosition = kind === 'book' ? '还没读完第一章' : '还没看过';
  return {
    kind,
    kindLabel: kind === 'drama' ? '短剧' : kind === 'comic' ? '漫画' : '',
    bookId,
    title: title || fallbackTitle,
    hasTitle: Boolean(title),
    author: String(source.author || '').trim(),
    coverUrl: /^https?:\/\//i.test(String(source.cover_url || '')) ? String(source.cover_url) : '',
    positionText: parts.join(' · ') || emptyPosition,
    timeText: formatReadingHistoryTime(lastReadAt, nowMs),
    lastReadAt,
  };
}

function filterReadingHistory(items, query) {
  const list = Array.isArray(items) ? items : [];
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return list;
  return list.filter((item) => [item?.book_name, item?.author, item?.chapter_title]
    .some((text) => String(text || '').toLowerCase().includes(needle)));
}

const exported = {
  userFacingError,
  userFacingErrorRaw,
  OFFICIAL_GROUP_SORT_KEYS,
  normalizeOfficialGroupSort,
  sortOfficialGroupBooks,
  downloadUpdateLabel,
  filenameTemplatePreview,
  exportFilenameStem,
  validateExportFilenameStem,
  SETTINGS_CONFLICT_RULES,
  settingsConflictRule,
  settingsConflictMessage,
  settingsConflictLoadMessage,
  settingsChoiceConflictMessage,
  FIXED_PALETTE_MODES,
  fixedPaletteConflictMessage,
  readerSyncConflictMessage,
  fixedPaletteHint,
  readerSyncAppearanceHint,
  resolveSettingsConflictOnEnable,
  normalizeSettingsConflicts,
  MAX_LOCAL_TXT_BYTES,
  MAX_LOCAL_EPUB_BYTES,
  isLocalBookId,
  decodeLocalTxt,
  MAX_LOCAL_TXT_UPLOAD_BYTES,
  uploadLocalTxt,
  encodeLocalEpub,
  resolveStartupPage,
  chapterWordCount,
  normalizeReaderPosition,
  readerPositionScrollTop,
  classifyReaderGesture,
  COMIC_POSITION_UNIT,
  COMIC_PRELOAD_AHEAD,
  COMIC_PRELOAD_ENCRYPTED_AHEAD,
  COMIC_PRELOAD_BEHIND,
  COMIC_DOUBLE_TAP_MS,
  comicPositionAtOffset,
  comicOffsetForPosition,
  comicPositionRecord,
  normalizeComicPosition,
  comicPreloadIndices,
  isComicDoubleTap,
  formatStoragePath,
  formatBookshelfControlsSummary,
  resolveReaderChapterTime,
  buildReaderCatalogTree,
  READER_AUTO_SCROLL_RATIO,
  READER_AUTO_SPEED_SECONDS,
  READER_AUTO_RESUME_DELAY_MS,
  READER_AUTO_PRELOAD_SCREENS,
  normalizeReaderAutoSpeed,
  readerAutoSpeedDurationMs,
  readerAutoViewportStep,
  readerAutoContinuousDelta,
  readerAutoNextScrollTarget,
  readerTocAnchoredScrollTop,
  readerAutoNeedsNextChapter,
  readerAutoReachedEnd,
  canOpenOfficialBookshelf,
  resolveBookshelfSource,
  paginateItems,
  isWindowsReservedFilename,
  CUSTOM_SYNOPSIS_MAX_CHARS,
  normalizeCustomSynopsis,
  validateCustomSynopsis,
  searchInputBookTarget,
  insertFilenameToken,
  formatReadingDuration,
  shouldSendReaderProgress,
  enqueueLatestReaderProgress,
  EXTRA_PREFS_STORAGE_KEY,
  EXTRA_PREF_DEFAULTS,
  SEARCH_HISTORY_LIMITS,
  COMIC_PRELOAD_AHEAD_OPTIONS,
  PLAYER_CONTROLS_IDLE_OPTIONS,
  HIDEABLE_NAV_VIEWS,
  normalizeHiddenNavViews,
  normalizeExtraPrefs,
  loadExtraPrefs,
  saveExtraPrefs,
  SETTINGS_RESET_DEFAULTS,
  settingsResetPlan,
  sortLocalBookshelfByRecent,
  sortOfficialBookshelfByRecent,
  BOOKSHELF_FINISHED_PROGRESS,
  bookshelfReadingLine,
  newChapterBadgeText,
  localDateKey,
  addTodayReadingSeconds,
  todayReadingMinutes,
  bookshelfUpdateCheckMessage,
  SHELF_STALLED_DAYS_OPTIONS,
  SHELF_STALLED_DAYS_DEFAULT,
  SHELF_STATUS_KEYS,
  normalizeShelfStalledDays,
  bookshelfStatusCategory,
  bookshelfStatusCounts,
  longPressMoved,
  shelfEmptyState,
  HISTORY_MODES,
  normalizeHistoryMode,
  formatReadingHistoryTime,
  readingHistoryEntryView,
  filterReadingHistory,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = exported;
}

if (typeof window !== 'undefined') {
  window.LocalBackendViewModel = exported;
}
