/* 短剧「有声音、画面全黑」检测。
 *
 * 解密后的短剧是普通 MP4，但视频轨是 HEVC（hvc1）或字节自研的 bvc2。
 * 内核解不了视频轨时 <video> 不会报错：音轨照常播、进度条照常走，画面一直是黑的。
 * - Windows 的 WebView2 走系统 Media Foundation 解 HEVC，没装「HEVC 视频扩展」就解不了；
 * - bvc2 没有任何浏览器内核能解。
 * 这里按「播了几秒还一帧画面都没解出来」判断，不信 canPlayType：Edge 系内核在能解 HEVC
 * 时也可能报不支持。
 *
 * 纯计算部分导出给 Node 测试；DOM 部分在浏览器里挂到 window.FanqieDramaVideoCheck。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.FanqieDramaVideoCheck = api;
})(typeof window !== 'undefined' ? window : null, function () {
  /** 播放前进这么多秒还没有一帧画面，就判定解不出画面。 */
  const NO_PICTURE_AFTER_SECONDS = 2;
  /** 两次 timeupdate 之间跳得比这个远，算拖进度，不计入播放时长。 */
  const MAX_STEP_SECONDS = 1.5;

  function normalizeCodec(codec) {
    return String(codec || '').trim().toLowerCase();
  }

  function isHevc(codec) {
    const value = normalizeCodec(codec);
    return value === 'hvc1' || value === 'hev1';
  }

  function isBvc2(codec) {
    return normalizeCodec(codec) === 'bvc2';
  }

  /** 状态栏里显示的编码名；认不出来时返回空串。 */
  function codecLabel(codec) {
    const value = normalizeCodec(codec);
    if (isHevc(value)) return 'HEVC';
    if (value === 'bvc2') return 'BVC2';
    if (value === 'avc1' || value === 'avc3') return 'H.264';
    if (value === 'av01') return 'AV1';
    if (value === 'vp09') return 'VP9';
    return '';
  }

  function isWindows(userAgent) {
    return /Windows/i.test(String(userAgent || ''));
  }

  /**
   * bvc2（字节对 VVC / H.266 的叫法）任何浏览器内核都不能原生解，只能走兼容播放（vvdec 转码）。
   * 这条说明只在兼容播放用不了（内核缺 WebCodecs H.264 编码器 / MSE）或转码失败时给出。
   */
  function unsupportedCodecMessage(codec) {
    if (!isBvc2(codec)) return '';
    return '这一集番茄只给了 BVC2（字节对 H.266/VVC 的叫法）编码，系统内核不能直接解，需要兼容播放把画面转成 H.264；但当前内核缺少兼容播放需要的视频编码能力（WebCodecs H.264 / MSE）。请把 Android System WebView（或 Chrome）更新到最新版后再试。';
  }

  /** 播了几秒仍然没有画面时给用户的说明。 */
  function noPictureMessage(codec, userAgent) {
    const bvc2 = unsupportedCodecMessage(codec);
    if (bvc2) return bvc2;
    if (isHevc(codec)) {
      if (isWindows(userAgent)) {
        return '这一集是 HEVC（H.265）编码。Windows 版用的 WebView2 内核要靠系统的「HEVC 视频扩展」才能解画面，这台电脑没有它，所以只有声音、画面全黑。到微软应用商店安装「HEVC 视频扩展」后，完全退出并重新打开本程序就能看；也可以先下载这一集，用 VLC、PotPlayer 这类自带 HEVC 解码的播放器看。';
      }
      return '这一集是 HEVC（H.265）编码，当前系统的网页内核解不了它的画面，所以只有声音、画面全黑。可以先下载这一集，用 VLC 这类自带 HEVC 解码的播放器看。';
    }
    return '视频在播，但当前系统的网页内核解不出它的画面，所以只有声音、画面全黑。可以先下载这一集，换一个播放器看。';
  }

  /** 已解码的视频帧数。内核一个计数都不提供时返回 null（那就不下结论）。 */
  function decodedFrameCount(video) {
    if (!video) return null;
    const counts = [];
    try {
      const quality = typeof video.getVideoPlaybackQuality === 'function'
        ? video.getVideoPlaybackQuality()
        : null;
      if (quality && Number.isFinite(quality.totalVideoFrames)) counts.push(quality.totalVideoFrames);
    } catch (_) {
      /* 忽略 */
    }
    if (Number.isFinite(video.webkitDecodedFrameCount)) counts.push(video.webkitDecodedFrameCount);
    return counts.length ? Math.max(...counts) : null;
  }

  /**
   * 是否判定为「有声音、没画面」：真正播了够久、内核报了帧数且是 0、
   * 也没有任何一帧画面走到 requestVideoFrameCallback。
   */
  function noPictureVerdict({ playedSeconds, frames, rendered }) {
    if (rendered) return false;
    if (!(playedSeconds >= NO_PICTURE_AFTER_SECONDS)) return false;
    return frames === 0;
  }

  /** 两次 timeupdate 之间真正播放的时长；拖进度、倒退都算 0。 */
  function playedStep(previous, current) {
    if (!Number.isFinite(previous) || !Number.isFinite(current)) return 0;
    const step = current - previous;
    return step > 0 && step <= MAX_STEP_SECONDS ? step : 0;
  }

  /** 监视一个 <video>：换源时调 reset()，判定没画面时只回调一次 onNoPicture。 */
  function watch(video, { onNoPicture } = {}) {
    const state = { played: 0, last: NaN, rendered: false, fired: false, frameRequest: 0 };

    function requestFrame() {
      if (typeof video.requestVideoFrameCallback !== 'function') return;
      try {
        state.frameRequest = video.requestVideoFrameCallback(() => {
          state.frameRequest = 0;
          state.rendered = true;
        });
      } catch (_) {
        state.frameRequest = 0;
      }
    }

    function cancelFrame() {
      if (state.frameRequest && typeof video.cancelVideoFrameCallback === 'function') {
        try { video.cancelVideoFrameCallback(state.frameRequest); } catch (_) { /* 忽略 */ }
      }
      state.frameRequest = 0;
    }

    function reset() {
      cancelFrame();
      state.played = 0;
      state.last = NaN;
      state.rendered = false;
      state.fired = false;
      requestFrame();
    }

    function onTimeUpdate() {
      if (state.fired || state.rendered || video.paused) {
        state.last = video.currentTime;
        return;
      }
      state.played += playedStep(state.last, video.currentTime);
      state.last = video.currentTime;
      const verdict = noPictureVerdict({
        playedSeconds: state.played,
        frames: decodedFrameCount(video),
        rendered: state.rendered,
      });
      if (!verdict) return;
      state.fired = true;
      if (typeof onNoPicture === 'function') onNoPicture();
    }

    function onSeeking() {
      state.last = NaN;
    }

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('seeking', onSeeking);
    reset();
    return {
      reset,
      detach() {
        cancelFrame();
        video.removeEventListener('timeupdate', onTimeUpdate);
        video.removeEventListener('seeking', onSeeking);
      },
    };
  }

  return {
    NO_PICTURE_AFTER_SECONDS,
    codecLabel,
    isHevc,
    isBvc2,
    unsupportedCodecMessage,
    noPictureMessage,
    decodedFrameCount,
    noPictureVerdict,
    playedStep,
    watch,
  };
});
