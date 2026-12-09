/* 短剧 HEVC 兼容播放：内核解不了 HEVC 时，用 hevc.js 在 Web Worker 里把画面实时转成 H.264 再播。
 *
 * 背景见 drama_video_check.js：Windows 的 WebView2 没装「HEVC 视频扩展」时，HEVC 短剧只有声音。
 * hevc.js（MIT，https://github.com/lid-labs/hevc.js）是 WebAssembly 的 HEVC 解码器，配合
 * WebCodecs 的 H.264 编码器把每段 HEVC 转成 H.264 fMP4。它只吃 fMP4 分段，而解密出来的短剧是
 * 普通 MP4（moov + mdat），所以这里自己把整集切成分段：
 * - 视频轨按关键帧切段，交给 vendor/hevcjs/transcode-worker.js 转码，再喂给 MSE；
 * - 音轨（AAC）不用转，原样切段直接喂给 MSE。
 * 原始文件的编辑列表（elst）用 SourceBuffer.timestampOffset 还原，音画才对得上。
 *
 * bvc2 是字节给 VVC（H.266）起的名字，码流本身是标准 VVC（Main 10 档次，参数集随关键帧在码流里）。
 * 这种集换成 vvdec（Fraunhofer HHI，BSD-3-Clause-Clear）编出来的 vendor/hevcjs/vvc-decode.wasm：
 * 它对外提供和 hevc-decode.wasm 一样的 hevc_decoder_* 接口，转码 Worker 不用改，只是换一个解码器。
 * 有两份：vvc-decode-simd.wasm 用 WASM SIMD，解码快两倍多；内核不支持 SIMD 时退回不带 SIMD 的 vvc-decode.wasm。
 * 源码与构建方法见 vendor/hevcjs/README-vvc.md。
 *
 * 纯计算部分（MP4 解析、切段、拼 fMP4）导出给 Node 测试；播放部分在浏览器里挂到
 * window.FanqieDramaHevcFallback。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaHevcFallback = api;
})(typeof window !== 'undefined' ? window : null, function () {
  /** 转码 Worker（hevc.js 的 transcode-worker.js，同目录下有 hevc-decode.js / .wasm）。 */
  const WORKER_URL = './vendor/hevcjs/transcode-worker.js';
  /** bvc2（VVC）用的解码器胶水脚本，相对 Worker 所在目录：带 SIMD 的快，不支持时用普通版。 */
  const VVC_WASM_URL = './vvc-decode.js';
  const VVC_SIMD_WASM_URL = './vvc-decode-simd.js';
  /** 最小的 WASM 模块，里面用了 SIMD 指令（i8x16.splat + i8x16.popcnt）；能通过校验就说明内核支持 SIMD。 */
  const WASM_SIMD_PROBE = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];
  /** 第一段只放一个 GOP，尽快出画面；之后每段至少这么多秒，减少来回。 */
  const SEGMENT_MIN_SECONDS = 2;
  /** 音轨每段的大概时长。 */
  const AUDIO_SEGMENT_SECONDS = 10;
  /** 已转好的画面领先播放位置这么多秒就先停一停，省 CPU 和内存。 */
  const BUFFER_AHEAD_SECONDS = 30;
  /**
   * 同时开几个转码 Worker。每段都从 IDR 关键帧开始（闭合 GOP），各段互不依赖，
   * 可以分给多个 Worker 并行解码 + 编码，再按顺序放进播放器。手机单核跑 wasm 解 VVC
   * 跟不上实时，多核并行才够用。
   */
  const MAX_TRANSCODE_WORKERS = 4;
  /** 某个 Worker 出错（比如手机硬件编码器路数不够）后，记下能用的个数，下次直接按这个开。 */
  const WORKER_LIMIT_KEY = 'fanqie.drama.transcodeWorkers';
  /** Worker 加载 WASM / 初始化编码器的最长等待。 */
  const WORKER_TIMEOUT_MS = 20000;
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf']);

  // ---------- MP4 解析 ----------

  function view(bytes) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  function readType(bytes, offset) {
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  }

  /** 列出 [start, end) 里的盒子：{ type, start, end, body }，body 是去掉盒头后的起点。 */
  function listBoxes(bytes, start, end) {
    const dv = view(bytes);
    const boxes = [];
    let offset = start;
    while (offset + 8 <= end) {
      let size = dv.getUint32(offset);
      const type = readType(bytes, offset + 4);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) break;
        size = Number(dv.getBigUint64(offset + 8));
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) break;
      boxes.push({ type, start: offset, end: offset + size, body: offset + header });
      offset += size;
    }
    return boxes;
  }

  function child(bytes, box, type) {
    if (!box) return null;
    return listBoxes(bytes, box.body, box.end).find((item) => item.type === type) || null;
  }

  function path(bytes, box, types) {
    let current = box;
    for (const type of types) {
      current = child(bytes, current, type);
      if (!current) return null;
    }
    return current;
  }

  function fullBoxVersion(bytes, box) {
    return bytes[box.body];
  }

  function readTrack(bytes, trak, movieTimescale) {
    const dv = view(bytes);
    const tkhd = child(bytes, trak, 'tkhd');
    const mdia = child(bytes, trak, 'mdia');
    const mdhd = child(bytes, mdia, 'mdhd');
    const hdlr = child(bytes, mdia, 'hdlr');
    const minf = child(bytes, mdia, 'minf');
    const stbl = child(bytes, minf, 'stbl');
    if (!tkhd || !mdhd || !hdlr || !minf || !stbl) return null;
    const stsd = child(bytes, stbl, 'stsd');
    if (!stsd) return null;
    const trackId = dv.getUint32(tkhd.body + (fullBoxVersion(bytes, tkhd) === 1 ? 20 : 12));
    const timescale = dv.getUint32(mdhd.body + (fullBoxVersion(bytes, mdhd) === 1 ? 20 : 12));
    const handler = readType(bytes, hdlr.body + 8);
    const kind = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : '';
    const codec = stsd.body + 16 <= stsd.end ? readType(bytes, stsd.body + 12) : '';

    // 编辑列表：开头的空编辑是延后，media_time 是从媒体时间轴的哪里开始放。
    let editOffsetSeconds = 0;
    const elst = path(bytes, trak, ['edts', 'elst']);
    if (elst) {
      const version = fullBoxVersion(bytes, elst);
      const count = dv.getUint32(elst.body + 4);
      let cursor = elst.body + 8;
      let delay = 0;
      for (let index = 0; index < count; index += 1) {
        const duration = version === 1 ? Number(dv.getBigUint64(cursor)) : dv.getUint32(cursor);
        const mediaTime = version === 1 ? Number(dv.getBigInt64(cursor + 8)) : dv.getInt32(cursor + 4);
        cursor += version === 1 ? 20 : 12;
        if (mediaTime === -1) {
          delay += duration / (movieTimescale || 1);
          continue;
        }
        editOffsetSeconds = mediaTime / timescale - delay;
        break;
      }
    }

    const samples = readSamples(bytes, stbl);
    return {
      id: trackId,
      kind,
      codec,
      timescale,
      editOffsetSeconds,
      tkhd: bytes.subarray(tkhd.start, tkhd.end),
      mdhd: bytes.subarray(mdhd.start, mdhd.end),
      hdlr: bytes.subarray(hdlr.start, hdlr.end),
      mediaHeader: (() => {
        const box = child(bytes, minf, kind === 'video' ? 'vmhd' : 'smhd');
        return box ? bytes.subarray(box.start, box.end) : null;
      })(),
      dinf: (() => {
        const box = child(bytes, minf, 'dinf');
        return box ? bytes.subarray(box.start, box.end) : null;
      })(),
      stsd: bytes.subarray(stsd.start, stsd.end),
      samples,
    };
  }

  /** 展开 stbl：每个 sample 的 { offset, size, dts, duration, cts, sync }。 */
  function readSamples(bytes, stbl) {
    const dv = view(bytes);
    const stsz = child(bytes, stbl, 'stsz');
    const stts = child(bytes, stbl, 'stts');
    const stsc = child(bytes, stbl, 'stsc');
    const stco = child(bytes, stbl, 'stco') || child(bytes, stbl, 'co64');
    if (!stsz || !stts || !stsc || !stco) return [];
    const count = dv.getUint32(stsz.body + 8);
    const fixedSize = dv.getUint32(stsz.body + 4);
    const samples = new Array(count);
    for (let index = 0; index < count; index += 1) {
      samples[index] = {
        offset: 0,
        size: fixedSize || dv.getUint32(stsz.body + 12 + index * 4),
        dts: 0,
        duration: 0,
        cts: 0,
        sync: true,
      };
    }

    // 时间：stts 是解码时长，ctts 是显示时间相对解码时间的偏移。
    let sampleIndex = 0;
    let dts = 0;
    const sttsCount = dv.getUint32(stts.body + 4);
    for (let entry = 0; entry < sttsCount && sampleIndex < count; entry += 1) {
      const run = dv.getUint32(stts.body + 8 + entry * 8);
      const delta = dv.getUint32(stts.body + 12 + entry * 8);
      for (let step = 0; step < run && sampleIndex < count; step += 1) {
        samples[sampleIndex].dts = dts;
        samples[sampleIndex].duration = delta;
        dts += delta;
        sampleIndex += 1;
      }
    }
    const ctts = child(bytes, stbl, 'ctts');
    if (ctts) {
      sampleIndex = 0;
      const cttsCount = dv.getUint32(ctts.body + 4);
      for (let entry = 0; entry < cttsCount && sampleIndex < count; entry += 1) {
        const run = dv.getUint32(ctts.body + 8 + entry * 8);
        // version 0 按规范是无符号，但负值也见过；按有符号读两种都对。
        const offset = dv.getInt32(ctts.body + 12 + entry * 8);
        for (let step = 0; step < run && sampleIndex < count; step += 1) {
          samples[sampleIndex].cts = offset;
          sampleIndex += 1;
        }
      }
    }
    const stss = child(bytes, stbl, 'stss');
    if (stss) {
      for (const sample of samples) sample.sync = false;
      const syncCount = dv.getUint32(stss.body + 4);
      for (let entry = 0; entry < syncCount; entry += 1) {
        const number = dv.getUint32(stss.body + 8 + entry * 4);
        if (number >= 1 && number <= count) samples[number - 1].sync = true;
      }
    }

    // 位置：stsc 说每个 chunk 有几个 sample，stco/co64 给 chunk 的起点。
    const is64 = stco.type === 'co64';
    const chunkCount = dv.getUint32(stco.body + 4);
    const chunkOffset = (chunk) => (is64
      ? Number(dv.getBigUint64(stco.body + 8 + chunk * 8))
      : dv.getUint32(stco.body + 8 + chunk * 4));
    const stscCount = dv.getUint32(stsc.body + 4);
    sampleIndex = 0;
    for (let entry = 0; entry < stscCount && sampleIndex < count; entry += 1) {
      const firstChunk = dv.getUint32(stsc.body + 8 + entry * 12) - 1;
      const perChunk = dv.getUint32(stsc.body + 12 + entry * 12);
      const nextFirst = entry + 1 < stscCount
        ? dv.getUint32(stsc.body + 8 + (entry + 1) * 12) - 1
        : chunkCount;
      for (let chunk = firstChunk; chunk < nextFirst && sampleIndex < count; chunk += 1) {
        let offset = chunkOffset(chunk);
        for (let step = 0; step < perChunk && sampleIndex < count; step += 1) {
          samples[sampleIndex].offset = offset;
          offset += samples[sampleIndex].size;
          sampleIndex += 1;
        }
      }
    }
    return samples;
  }

  /** 解析普通 MP4：返回 { timescale, duration, tracks }。不是 MP4 或缺 moov 时抛错。 */
  function parseMp4(bytes) {
    const top = listBoxes(bytes, 0, bytes.byteLength);
    const moov = top.find((box) => box.type === 'moov');
    if (!moov) throw new Error('不是可识别的 MP4（缺少 moov）');
    const dv = view(bytes);
    const mvhd = child(bytes, moov, 'mvhd');
    let timescale = 1000;
    let duration = 0;
    if (mvhd) {
      const v1 = fullBoxVersion(bytes, mvhd) === 1;
      timescale = dv.getUint32(mvhd.body + (v1 ? 20 : 12)) || 1000;
      duration = v1 ? Number(dv.getBigUint64(mvhd.body + 24)) : dv.getUint32(mvhd.body + 16);
    }
    const tracks = listBoxes(bytes, moov.body, moov.end)
      .filter((box) => box.type === 'trak')
      .map((trak) => readTrack(bytes, trak, timescale))
      .filter((track) => track && track.kind && track.samples.length);
    return { timescale, duration: duration / timescale, tracks };
  }

  // ---------- 切段 ----------

  function presentationRange(track, start, end) {
    let first = Infinity;
    let last = -Infinity;
    for (let index = start; index < end; index += 1) {
      const sample = track.samples[index];
      const pts = sample.dts + sample.cts;
      if (pts < first) first = pts;
      if (pts + sample.duration > last) last = pts + sample.duration;
    }
    return {
      startTime: first / track.timescale - track.editOffsetSeconds,
      endTime: last / track.timescale - track.editOffsetSeconds,
    };
  }

  /** 视频按关键帧切段：第一段一个 GOP，之后每段至少 SEGMENT_MIN_SECONDS。 */
  function planVideoSegments(track, minSeconds = SEGMENT_MIN_SECONDS) {
    const { samples, timescale } = track;
    const syncs = [];
    samples.forEach((sample, index) => { if (sample.sync) syncs.push(index); });
    if (!syncs.length || syncs[0] !== 0) syncs.unshift(0);
    const segments = [];
    let start = 0;
    for (let k = 1; k <= syncs.length; k += 1) {
      const end = k < syncs.length ? syncs[k] : samples.length;
      const seconds = (samples[end - 1].dts + samples[end - 1].duration - samples[start].dts) / timescale;
      const isFirst = segments.length === 0;
      if (end === samples.length || isFirst || seconds >= minSeconds) {
        segments.push({ start, end, ...presentationRange(track, start, end) });
        start = end;
      }
    }
    return segments;
  }

  /** 音轨按时长切段（AAC 每帧都能独立解）。 */
  function planAudioSegments(track, seconds = AUDIO_SEGMENT_SECONDS) {
    const { samples, timescale } = track;
    const segments = [];
    let start = 0;
    for (let index = 0; index < samples.length; index += 1) {
      const span = (samples[index].dts + samples[index].duration - samples[start].dts) / timescale;
      if (span >= seconds || index === samples.length - 1) {
        segments.push({ start, end: index + 1, ...presentationRange(track, start, index + 1) });
        start = index + 1;
      }
    }
    return segments;
  }

  /** 找包含 time（秒）的分段；在所有分段之后就返回最后一段。 */
  function segmentIndexAt(segments, time) {
    for (let index = 0; index < segments.length; index += 1) {
      if (time < segments[index].endTime) return index;
    }
    return Math.max(0, segments.length - 1);
  }

  // ---------- 拼 fMP4 ----------

  function concat(parts) {
    let length = 0;
    for (const part of parts) length += part.byteLength;
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.byteLength;
    }
    return out;
  }

  function box(type, ...payload) {
    const body = concat(payload);
    const out = new Uint8Array(8 + body.byteLength);
    const dv = view(out);
    dv.setUint32(0, out.byteLength);
    for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index);
    out.set(body, 8);
    return out;
  }

  function u32(...values) {
    const out = new Uint8Array(values.length * 4);
    const dv = view(out);
    values.forEach((value, index) => dv.setUint32(index * 4, value >>> 0));
    return out;
  }

  function zeros(length) {
    return new Uint8Array(length);
  }

  const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);

  /** 单轨 init 段：ftyp + moov（原样保留 tkhd/mdhd/hdlr/stsd，样本表留空，加 mvex）。 */
  function buildInitSegment(track) {
    const ftyp = box('ftyp', new TextEncoder().encode('isom'), u32(0x200), new TextEncoder().encode('isomiso6mp41'));
    const mvhd = box('mvhd', u32(0, 0, 0, track.timescale, 0, 0x00010000), new Uint8Array([0x01, 0x00, 0, 0]),
      zeros(8), MATRIX, zeros(24), u32(track.id + 1));
    const emptyTable = (type) => box(type, u32(0, 0));
    // mp4box.js（转码 Worker 里的解封装）不认字节的 bvc2 样本入口，会把整条视频轨丢掉；
    // 码流就是 VVC，换成标准的 vvc1 它就能正常取样本（参数集在码流里，不靠配置盒）。
    let stsd = track.stsd;
    if (isVvcCodec(track.codec) && stsd.length >= 24 && readType(stsd, 20) === 'bvc2') {
      stsd = stsd.slice();
      stsd.set(new TextEncoder().encode('vvc1'), 20);
    }
    const stbl = box('stbl', stsd, emptyTable('stts'), emptyTable('stsc'), box('stsz', u32(0, 0, 0)), emptyTable('stco'));
    const minfParts = [];
    if (track.mediaHeader) minfParts.push(track.mediaHeader);
    minfParts.push(track.dinf || box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))));
    minfParts.push(stbl);
    const trak = box('trak', track.tkhd, box('mdia', track.mdhd, track.hdlr, box('minf', ...minfParts)));
    const mvex = box('mvex', box('trex', u32(0, track.id, 1, 0, 0, 0)));
    return concat([ftyp, box('moov', mvhd, trak, mvex)]);
  }

  /** 媒体段：moof + mdat，样本 [start, end)。 */
  function buildMediaSegment(bytes, track, start, end, sequence) {
    const samples = track.samples.slice(start, end);
    const isVideo = track.kind === 'video';
    const negativeCts = isVideo && samples.some((sample) => sample.cts < 0);
    // trun：data-offset + 时长 + 大小 + 标志（+ 显示偏移）。
    const flags = 0x000001 | 0x000100 | 0x000200 | 0x000400 | (isVideo ? 0x000800 : 0);
    const perSample = isVideo ? 16 : 12;
    const trunBody = new Uint8Array(12 + samples.length * perSample);
    const tv = view(trunBody);
    tv.setUint32(0, ((negativeCts ? 1 : 0) << 24) | flags);
    tv.setUint32(4, samples.length);
    samples.forEach((sample, index) => {
      const at = 12 + index * perSample;
      tv.setUint32(at, sample.duration);
      tv.setUint32(at + 4, sample.size);
      // 关键帧：不依赖别的帧；其他：依赖别的帧 + 非同步样本。
      tv.setUint32(at + 8, sample.sync ? 0x02000000 : 0x01010000);
      if (isVideo) tv.setInt32(at + 12, sample.cts);
    });
    const tfdtBody = new Uint8Array(12);
    const fv = view(tfdtBody);
    fv.setUint32(0, 0x01000000);
    fv.setBigUint64(4, BigInt(samples[0].dts));
    const build = () => box('moof',
      box('mfhd', u32(0, sequence)),
      box('traf', box('tfhd', u32(0x020000, track.id)), box('tfdt', tfdtBody), box('trun', trunBody)));
    let moof = build();
    tv.setUint32(8, moof.byteLength + 8);
    moof = build();
    const payload = new Uint8Array(samples.reduce((sum, sample) => sum + sample.size, 0));
    let cursor = 0;
    for (const sample of samples) {
      payload.set(bytes.subarray(sample.offset, sample.offset + sample.size), cursor);
      cursor += sample.size;
    }
    return concat([moof, box('mdat', payload)]);
  }

  // ---------- 能力判断 ----------

  function isHevcCodec(codec) {
    const value = String(codec || '').trim().toLowerCase();
    return value === 'hvc1' || value === 'hev1';
  }

  /** 字节的 bvc2 = 标准 VVC / H.266（样本入口 bvc2，配置盒 bv2C）。 */
  function isVvcCodec(codec) {
    const value = String(codec || '').trim().toLowerCase();
    return value === 'bvc2' || value === 'vvc1' || value === 'vvi1';
  }

  /** 兼容播放（转成 H.264 再播）能处理的编码：HEVC 和 bvc2。 */
  function isTranscodableCodec(codec) {
    return isHevcCodec(codec) || isVvcCodec(codec);
  }

  /** 内核支不支持 WASM SIMD（Chrome / Android WebView 91 起支持）。 */
  function wasmSimdSupported(scope) {
    const g = scope || (typeof window !== 'undefined' ? window : globalThis);
    try {
      return Boolean(g && g.WebAssembly && typeof g.WebAssembly.validate === 'function'
        && g.WebAssembly.validate(new Uint8Array(WASM_SIMD_PROBE)));
    } catch (_) {
      return false;
    }
  }

  /** bvc2 用哪一份 vvdec：支持 SIMD 用快的，不支持退回普通版。 */
  function vvcDecoderUrl(scope) {
    return wasmSimdSupported(scope) ? VVC_SIMD_WASM_URL : VVC_WASM_URL;
  }

  /** 兼容播放需要的浏览器能力都在不在（不含 H.264 编码器，那个要异步问）。 */
  function environmentReady(scope) {
    const g = scope || (typeof window !== 'undefined' ? window : globalThis);
    return Boolean(g
      && g.isSecureContext
      && typeof g.MediaSource === 'function'
      && typeof g.Worker === 'function'
      && typeof g.WebAssembly === 'object'
      && typeof g.VideoEncoder === 'function'
      && typeof g.VideoFrame === 'function');
  }

  let encoderSupport = null;
  /** WebCodecs 有没有 H.264 编码器（结果缓存）。 */
  function canTranscode(width = 720, height = 1280) {
    if (!environmentReady()) return Promise.resolve(false);
    if (!encoderSupport) {
      encoderSupport = (async () => {
        try {
          if (!window.MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01F"')) return false;
          const result = await window.VideoEncoder.isConfigSupported({
            codec: 'avc1.640028', width, height, bitrate: 2000000, framerate: 25, avc: { format: 'avc' },
          });
          return Boolean(result && result.supported);
        } catch (_) {
          return false;
        }
      })();
    }
    return encoderSupport;
  }

  // ---------- 播放 ----------

  function once(target, event) {
    return new Promise((resolve) => target.addEventListener(event, resolve, { once: true }));
  }

  /**
   * #523：这一段最后一帧在文件里的结束偏移。边下边播时水位到这儿，这段才够转码。
   */
  function segmentBytesEnd(track, start, end) {
    let limit = 0;
    for (let index = start; index < end; index += 1) {
      const sample = track.samples[index];
      const tail = sample.offset + sample.size;
      if (tail > limit) limit = tail;
    }
    return limit;
  }

  function appendTo(sourceBuffer, data) {
    return new Promise((resolve, reject) => {
      const done = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error('画面数据写入失败')); };
      const cleanup = () => {
        sourceBuffer.removeEventListener('updateend', done);
        sourceBuffer.removeEventListener('error', fail);
      };
      sourceBuffer.addEventListener('updateend', done);
      sourceBuffer.addEventListener('error', fail);
      try {
        sourceBuffer.appendBuffer(data);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  function bufferedEnd(sourceBuffer, time) {
    try {
      const ranges = sourceBuffer.buffered;
      for (let index = 0; index < ranges.length; index += 1) {
        if (time >= ranges.start(index) - 0.25 && time <= ranges.end(index)) return ranges.end(index);
      }
    } catch (_) {
      /* SourceBuffer 已移除 */
    }
    return null;
  }

  /** 和 transcode-worker.js 对话：一次只发一条，等它回。 */
  function createWorkerChannel(url) {
    const worker = new Worker(url);
    let waiting = null;
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (!waiting) return;
      if (message.type === 'error') {
        const { reject } = waiting;
        waiting = null;
        reject(new Error(message.message || '转码失败'));
        return;
      }
      if (waiting.types.includes(message.type)) {
        const { resolve } = waiting;
        waiting = null;
        resolve(message);
      }
    };
    worker.onerror = (event) => {
      if (!waiting) return;
      const { reject } = waiting;
      waiting = null;
      reject(new Error(event?.message || '转码组件加载失败'));
    };
    function request(message, types, transfer, timeoutMs) {
      return new Promise((resolve, reject) => {
        let timer = null;
        waiting = {
          types,
          resolve: (value) => { if (timer) clearTimeout(timer); resolve(value); },
          reject: (error) => { if (timer) clearTimeout(timer); reject(error); },
        };
        if (timeoutMs) {
          timer = setTimeout(() => {
            if (!waiting) return;
            waiting = null;
            reject(new Error('转码组件响应超时'));
          }, timeoutMs);
        }
        worker.postMessage(message, transfer || []);
      });
    }
    return {
      request,
      close() {
        if (waiting) {
          const { reject } = waiting;
          waiting = null;
          reject(new Error('已停止'));
        }
        try { worker.postMessage({ type: 'destroy' }); } catch (_) { /* 忽略 */ }
        try { worker.terminate(); } catch (_) { /* 忽略 */ }
      },
    };
  }

  function workerLimitStore(scope) {
    try {
      const g = scope || (typeof window !== 'undefined' ? window : globalThis);
      return g.localStorage || null;
    } catch (_) {
      return null;
    }
  }

  function rememberWorkerLimit(count, scope) {
    const store = workerLimitStore(scope);
    if (!store) return;
    try {
      const old = Number(store.getItem(WORKER_LIMIT_KEY)) || MAX_TRANSCODE_WORKERS;
      if (count < old) store.setItem(WORKER_LIMIT_KEY, String(Math.max(1, count)));
    } catch (_) { /* 忽略 */ }
  }

  /** 按 CPU 核数和内存决定开几个转码 Worker：8 核 4 个，6 核 3 个，4 核 2 个，再少就 1 个；内存 8 GB 以下相应减少。 */
  function transcodeWorkerCount(scope) {
    const g = scope || (typeof window !== 'undefined' ? window : globalThis);
    const cores = Number(g?.navigator?.hardwareConcurrency) || 2;
    let count = Math.max(1, Math.min(MAX_TRANSCODE_WORKERS, Math.floor(cores / 2)));
    // 每个 Worker 的 VVC 解码器要占 130 MB 左右内存，内存小的手机少开几个。
    const memory = Number(g?.navigator?.deviceMemory) || 0;
    if (memory > 0) count = Math.min(count, memory >= 8 ? 4 : memory >= 6 ? 3 : memory >= 4 ? 2 : 1);
    const store = workerLimitStore(g);
    try {
      const limit = Number(store?.getItem(WORKER_LIMIT_KEY));
      if (limit >= 1) count = Math.min(count, Math.floor(limit));
    } catch (_) { /* 忽略 */ }
    return count;
  }

  /**
   * 在 <video> 上用转码方式播放一整集 HEVC MP4。
   * options: { startAt, workerUrl, workers, bufferAheadSeconds, onReady(), onError(error), onStats({ speed, index, workers }) }
   * 返回 { stop(), workers }。出错时调 onError，并停止转码。
   */
  function play(video, input, options = {}) {
    // #523 边下边播：既接受整集字节，也接受「还在下载的那一集」——
    // { bytes: Uint8Array, onprogress: fn }，bytes 随下载增长，分段按已到齐的 sample 起播。
    const source = input && !ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer)
      ? input
      : { bytes: input };
    const movie = parseMp4(source.bytes);
    const videoTrack = movie.tracks.find((track) => track.kind === 'video');
    const audioTrack = movie.tracks.find((track) => track.kind === 'audio');
    if (!videoTrack || !isTranscodableCodec(videoTrack.codec)) throw new Error('这一集不是 HEVC / BVC2 编码');
    const workerConfig = isVvcCodec(videoTrack.codec) ? { wasmUrl: vvcDecoderUrl() } : {};
    const videoSegments = planVideoSegments(videoTrack);
    const audioSegments = audioTrack ? planAudioSegments(audioTrack) : [];
    const mediaSource = new window.MediaSource();
    const objectUrl = URL.createObjectURL(mediaSource);
    let stopped = false;
    let videoBuffer = null;
    let wakeLoop = null;
    let seekTarget = null;
    const startAt = Math.max(0, Number(options.startAt) || 0);
    const bufferAhead = Number(options.bufferAheadSeconds) > 0 ? Number(options.bufferAheadSeconds) : BUFFER_AHEAD_SECONDS;
    const workerCount = Math.max(1, Math.min(videoSegments.length,
      Math.floor(Number(options.workers) || transcodeWorkerCount())));
    const workerUrl = options.workerUrl || WORKER_URL;
    /** 每个 Worker：{ channel, ready(Promise), ok, busy, needInit, initSegment, retired }。 */
    let pool = [];
    /** 换一次起点（拖到没转好的地方）就加一，旧的结果全部作废。 */
    let generation = 0;
    const results = new Map();
    const inflight = new Set();
    let lastInit = null;
    const handle = { stop, workers: workerCount };

    /** 这一段的所有 sample 都在手里了吗（边下边播时按字节水位判断）。 */
    function segmentBuffered(track, segment) {
      return source.bytes.byteLength >= segmentBytesEnd(track, segment.start, segment.end);
    }

    const wake = () => {
      if (wakeLoop) {
        const resolve = wakeLoop;
        wakeLoop = null;
        resolve();
      }
    };
    // 字节有新进展就叫醒分段循环，不用等定时器。
    source.onprogress = wake;
    const onSeeking = () => {
      if (!videoBuffer || bufferedEnd(videoBuffer, video.currentTime) === null) seekTarget = video.currentTime;
      wake();
    };
    video.addEventListener('timeupdate', wake);
    video.addEventListener('seeking', onSeeking);

    function stop() {
      if (stopped) return;
      stopped = true;
      video.removeEventListener('timeupdate', wake);
      video.removeEventListener('seeking', onSeeking);
      wake();
      for (const worker of pool) {
        worker.retired = true;
        worker.channel.close();
      }
      pool = [];
      results.clear();
      // #523：边下边播时把后台下载一起停掉，别让它在停播之后继续吃带宽。
      try { source.stop?.(); } catch (_) { /* 忽略 */ }
      try { URL.revokeObjectURL(objectUrl); } catch (_) { /* 忽略 */ }
    }

    function spawnWorker() {
      const worker = { channel: createWorkerChannel(workerUrl), ok: false, busy: true, needInit: true, initSegment: null, retired: false };
      worker.ready = (async () => {
        await worker.channel.request({ type: 'init', config: workerConfig }, ['ready'], null, WORKER_TIMEOUT_MS);
        const init = buildInitSegment(videoTrack);
        await worker.channel.request({ type: 'initSegment', data: init.buffer }, ['initParsed'], [init.buffer], WORKER_TIMEOUT_MS);
      })().then(() => {
        worker.ok = true;
        worker.busy = false;
        wake();
      }, (error) => {
        worker.busy = false;
        retireWorker(worker, error);
      });
      return worker;
    }

    /** 一个 Worker 起不来或出错：关掉它，剩下的接着干；一个都不剩才算失败。 */
    let fatalError = null;
    function retireWorker(worker, error) {
      if (worker.retired) return;
      worker.retired = true;
      worker.channel.close();
      pool = pool.filter((item) => item !== worker);
      if (pool.length) rememberWorkerLimit(pool.length);
      else if (!stopped) fatalError = error || new Error('转码失败');
      wake();
    }

    /** 拖到没转好的地方：正在忙的 Worker 直接换新的，闲着的让它从头接收。 */
    function restartPool() {
      generation += 1;
      results.clear();
      inflight.clear();
      lastInit = null;
      pool = pool.map((worker) => {
        if (worker.busy || !worker.ok) {
          worker.retired = true;
          worker.channel.close();
          return spawnWorker();
        }
        worker.busy = true;
        worker.needInit = true;
        worker.ready = (async () => {
          await worker.channel.request({ type: 'abort' }, ['aborted'], null, WORKER_TIMEOUT_MS);
          const init = buildInitSegment(videoTrack);
          await worker.channel.request({ type: 'initSegment', data: init.buffer }, ['initParsed'], [init.buffer], WORKER_TIMEOUT_MS);
        })().then(() => {
          worker.busy = false;
          wake();
        }, (error) => {
          worker.busy = false;
          retireWorker(worker, error);
        });
        return worker;
      });
    }

    function dispatch(worker, index) {
      const gen = generation;
      const segment = videoSegments[index];
      const data = buildMediaSegment(source.bytes, videoTrack, segment.start, segment.end, index + 1);
      // id 为 0 时 Worker 会附上它自己的 H.264 初始化段。
      const id = worker.needInit ? 0 : index + 1;
      worker.busy = true;
      inflight.add(index);
      const began = Date.now();
      worker.channel.request({ type: 'mediaSegment', data: data.buffer, id }, ['transcoded'], [data.buffer]).then((reply) => {
        worker.busy = false;
        if (worker.retired || gen !== generation || stopped) { wake(); return; }
        inflight.delete(index);
        if (reply.initSegment) {
          worker.initSegment = new Uint8Array(reply.initSegment);
          worker.codec = reply.codec;
          worker.needInit = false;
        }
        const elapsed = (Date.now() - began) / 1000;
        if (elapsed > 0) options.onStats?.({ speed: (segment.endTime - segment.startTime) / elapsed, index, workers: pool.length, perf: reply.perf || null });
        results.set(index, { reply, worker, initSegment: worker.initSegment, codec: worker.codec });
        wake();
      }, (error) => {
        worker.busy = false;
        if (gen === generation) inflight.delete(index);
        if (worker.retired || stopped) { wake(); return; }
        retireWorker(worker, error);
      });
    }

    /** 给闲着的 Worker 派活：从下一段起，领先播放位置不超过 bufferAhead 的都可以先转。 */
    function fill() {
      let candidate = next;
      for (const worker of pool) {
        if (!worker.ok || worker.busy || worker.retired) continue;
        while (candidate < videoSegments.length && (results.has(candidate) || inflight.has(candidate))) candidate += 1;
        if (candidate >= videoSegments.length) return;
        if (candidate !== next && videoSegments[candidate].startTime - video.currentTime > bufferAhead) return;
        // 这一段还没下载完就等下一块字节（onprogress 会叫醒循环），别拿半段去转码。
        if (!segmentBuffered(videoTrack, videoSegments[candidate])) return;
        dispatch(worker, candidate);
        candidate += 1;
      }
    }

    async function appendResult(entry) {
      // 每个 Worker 有自己的编码器；换到另一个 Worker 的段之前先补它的初始化段。
      if (entry.initSegment && entry.initSegment !== lastInit) {
        await appendTo(videoBuffer, entry.initSegment);
        lastInit = entry.initSegment;
      }
      if (entry.reply.h264) await appendTo(videoBuffer, new Uint8Array(entry.reply.h264));
    }

    const sleep = () => new Promise((resolve) => { wakeLoop = resolve; });
    let next = segmentIndexAt(videoSegments, startAt);

    async function run() {
      await once(mediaSource, 'sourceopen');
      if (stopped) return;
      for (let index = 0; index < workerCount; index += 1) pool.push(spawnWorker());

      // 第一段：等它转好才知道 H.264 的 codec 串，才能建 SourceBuffer。
      while (!stopped && !results.has(next)) {
        if (fatalError) throw fatalError;
        fill();
        if (results.has(next)) break;
        await sleep();
      }
      if (stopped) return;
      const first = results.get(next);
      if (!first.initSegment || !first.codec) throw new Error('转码器没有给出 H.264 初始化段');
      const videoType = `video/mp4; codecs="${first.codec}"`;
      if (!window.MediaSource.isTypeSupported(videoType)) throw new Error(`内核不支持 ${first.codec}`);
      videoBuffer = mediaSource.addSourceBuffer(videoType);
      const audioBuffer = audioTrack ? mediaSource.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"') : null;
      const total = Math.max(movie.duration,
        videoSegments[videoSegments.length - 1].endTime,
        audioSegments.length ? audioSegments[audioSegments.length - 1].endTime : 0);
      if (Number.isFinite(total) && total > 0) mediaSource.duration = total;
      // 原文件的编辑列表：把媒体时间轴挪回播放时间轴。
      videoBuffer.timestampOffset = -videoTrack.editOffsetSeconds;
      if (audioBuffer) audioBuffer.timestampOffset = -audioTrack.editOffsetSeconds;
      results.delete(next);
      await appendResult(first);
      next += 1;
      fill();
      if (startAt > 0) {
        try { video.currentTime = startAt; } catch (_) { /* 忽略 */ }
      }
      options.onReady?.();

      // 音轨跟着下载进度走：整集播放时它立刻就绪，边下边播时按段追上，
      // 不会为了最后一段音轨把首帧拖住。
      let audioNext = 0;
      async function pumpAudio() {
        if (!audioBuffer || audioBuffer.updating) return;
        while (audioNext < audioSegments.length && !stopped) {
          const segment = audioSegments[audioNext];
          if (!segmentBuffered(audioTrack, segment)) return;
          await appendTo(audioBuffer, buildMediaSegment(source.bytes, audioTrack, segment.start, segment.end, audioNext + 1));
          audioNext += 1;
          if (audioBuffer.updating) return;
        }
      }
      if (audioBuffer) {
        await appendTo(audioBuffer, buildInitSegment(audioTrack));
        await pumpAudio();
      }

      while (!stopped) {
        if (fatalError) throw fatalError;
        if (seekTarget !== null) {
          const target = seekTarget;
          seekTarget = null;
          if (bufferedEnd(videoBuffer, target) === null) {
            next = segmentIndexAt(videoSegments, target);
            restartPool();
            continue;
          }
        }
        if (results.has(next)) {
          const entry = results.get(next);
          results.delete(next);
          await appendResult(entry);
          if (stopped) return;
          next += 1;
          continue;
        }
        if (next >= videoSegments.length) {
          if (mediaSource.readyState === 'open' && !videoBuffer.updating && !(audioBuffer && audioBuffer.updating)) {
            try { mediaSource.endOfStream(); } catch (_) { /* 忽略 */ }
          }
          await sleep();
          continue;
        }
        fill();
        await pumpAudio();
        if (results.has(next)) continue;
        await sleep();
      }
    }

    video.src = objectUrl;
    run().catch((error) => {
      if (stopped) return;
      stop();
      options.onError?.(error);
    });
    return handle;
  }

  return {
    WORKER_URL,
    parseMp4,
    planVideoSegments,
    planAudioSegments,
    segmentBytesEnd,
    segmentIndexAt,
    buildInitSegment,
    buildMediaSegment,
    isHevcCodec,
    isVvcCodec,
    isTranscodableCodec,
    wasmSimdSupported,
    vvcDecoderUrl,
    environmentReady,
    canTranscode,
    transcodeWorkerCount,
    MAX_TRANSCODE_WORKERS,
    play,
  };
});
