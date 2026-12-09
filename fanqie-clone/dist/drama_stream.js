/* 短剧边下边播的字节来源（#523）。
 *
 * 后端一边下载一边按 sample 解密，前端只需要「已经解成明文的那一段」：
 * - open(itemId)：等索引到手，拿到编码和总长度；
 * - 之后由 pump() 一段段把新解出来的字节追加进来，bytes 只增不减；
 * - 播放器（drama_hevc_fallback.js）按 sample 偏移判断某一段是否到齐，到齐才转码，
 *   所以首帧不用等整集下载完。
 *
 * 纯逻辑部分导出给 Node 测试用。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaStream = api;
})(typeof window !== 'undefined' ? window : null, function () {
  /** 每次往界面搬多少字节：太大会让单次 IPC 变重，太小会把轮询拖慢。 */
  const READ_CHUNK_BYTES = 2 * 1024 * 1024;
  /** 后端还在下载但暂时没有新字节时的轮询间隔。 */
  const POLL_MS = 120;

  function base64ToBytes(text) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function concatBytes(head, tail) {
    if (!tail || !tail.byteLength) return head;
    const out = new Uint8Array(head.byteLength + tail.byteLength);
    out.set(head, 0);
    out.set(tail, head.byteLength);
    return out;
  }

  /**
   * request(action, payload) → Promise 是唯一的外部依赖（Tauri / 本地服务都走同一个 api）。
   * 返回的 source 直接交给 FanqieDramaHevcFallback.play()。
   */
  function create(request, options = {}) {
    const readChunk = Number(options.readChunk) || READ_CHUNK_BYTES;
    const pollMs = Number(options.pollMs) || POLL_MS;
    const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const state = { itemId: '', codec: '', total: 0, done: false, error: null, stopped: false };
    let bytes = new Uint8Array(0);
    let pumpTask = null;

    const source = {
      // 播放器每段都拿最新的前缀，所以这里必须是 getter，不能缓存一份快照。
      get bytes() { return bytes; },
      get codec() { return state.codec; },
      get total() { return state.total; },
      get done() { return state.done; },
      get error() { return state.error; },
      /** 有新字节/结束/出错时叫醒播放器的分段循环。 */
      onprogress: null,
      async open(itemId) {
        state.itemId = String(itemId);
        const reply = await request('drama_stream_open', { item_id: state.itemId });
        state.codec = String(reply?.codec || '');
        state.total = Number(reply?.total) || 0;
        pumpTask = pump();
        return { codec: state.codec, total: state.total };
      },
      /** 停止拉取（切集、关播放器、失败回退时调）。 */
      stop() {
        if (state.stopped) return;
        state.stopped = true;
        source.onprogress?.();
        void Promise.resolve(request('drama_stream_close', { item_id: state.itemId })).catch(() => {});
      },
      /** 测试和诊断用：等本次拉取循环结束。 */
      async finished() {
        if (pumpTask) await pumpTask.catch(() => {});
      },
    };

    async function pump() {
      while (!state.stopped) {
        let reply = null;
        try {
          reply = await request('drama_stream_read', {
            item_id: state.itemId,
            from: bytes.byteLength,
            max: readChunk,
          });
        } catch (error) {
          state.error = String(error?.message || error || '读取播放进度失败');
          state.done = true;
          break;
        }
        if (state.stopped) break;
        if (reply?.codec) state.codec = String(reply.codec);
        if (Number(reply?.total) > 0) state.total = Number(reply.total);
        if (reply?.data) {
          const fresh = base64ToBytes(reply.data);
          if (fresh.byteLength) {
            const before = bytes.byteLength;
            bytes = concatBytes(bytes, fresh);
            if (bytes.byteLength > before) source.onprogress?.();
          }
        }
        if (reply?.error) {
          state.error = String(reply.error);
          state.done = true;
          break;
        }
        if (reply?.done) {
          state.done = true;
          break;
        }
        await sleep(pollMs);
      }
      state.done = true;
      source.onprogress?.();
    }

    return source;
  }

  return { create, base64ToBytes, concatBytes, READ_CHUNK_BYTES, POLL_MS };
});
