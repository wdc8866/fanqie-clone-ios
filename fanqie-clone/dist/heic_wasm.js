/* HEIC 封面转换：后端取字节 → 前端 libheif wasm 解码 → JPEG data URI。
 * 自动扫描/监听 img[src*=*.heic]，转换完成后原地替换。 */
(function () {
  'use strict';
  if (window.FanqieHeic) return;

  var BUNDLE = './vendor/libheif/libheif-bundle.js';
  var cache = new Map();
  var loading = null;
  var queue = [];
  var active = 0;
  var MAX_PARALLEL = 2;

  function loadBundle() {
    if (window.__fqHeifModule) return Promise.resolve(window.__fqHeifModule);
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = BUNDLE;
      s.onload = function () {
        if (!window.libheif) { reject(new Error('libheif 未挂载')); return; }
        // wasm bundle 的全局是 Emscripten 工厂函数：调用后返回带 HeifDecoder 的模块。
        Promise.resolve(window.libheif()).then(function (mod) {
          if (mod && mod.HeifDecoder) { window.__fqHeifModule = mod; resolve(mod); }
          else reject(new Error('libheif 模块无 HeifDecoder'));
        }).catch(reject);
      };
      s.onerror = function () { reject(new Error('libheif 加载失败')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function decodeToDataUrl(lib, bytes) {
    var decoder = new lib.HeifDecoder();
    var images = decoder.decode(bytes);
    if (!images || !images.length) throw new Error('HEIC 无图像');
    var image = images[0];
    var width = image.get_width();
    var height = image.get_height();
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext('2d');
    var imageData = ctx.createImageData(width, height);
    return new Promise(function (resolve, reject) {
      try {
        image.display(imageData, function (data) {
          try {
            if (!data) { reject(new Error('HEIC 解码失败')); return; }
            ctx.putImageData(data, 0, 0);
            var uri = canvas.toDataURL('image/jpeg', 0.86);
            try { image.free && image.free(); } catch (_) {}
            resolve(uri);
          } catch (e) { reject(e); }
        });
      } catch (e) { reject(e); }
    });
  }

  function convert(url) {
    if (!url) return Promise.reject(new Error('空 URL'));
    if (cache.has(url)) return Promise.resolve(cache.get(url));
    return loadBundle().then(function (lib) {
      return window.api('cover_fetch', { url: url }).then(function (r) {
        if (!r || !r.data) throw new Error('取图失败');
        return decodeToDataUrl(lib, b64ToBytes(r.data));
      }).then(function (uri) {
        cache.set(url, uri);
        return uri;
      });
    });
  }

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      (function (job) {
        active += 1;
        job.fn().then(job.resolve, job.reject).finally(function () {
          active -= 1;
          pump();
        });
      })(queue.shift());
    }
  }

  function schedule(url) {
    if (cache.has(url)) return Promise.resolve(cache.get(url));
    return new Promise(function (resolve, reject) {
      queue.push({ fn: function () { return convert(url); }, resolve: resolve, reject: reject });
      pump();
    });
  }

  // URL 可能是后端 normalize 过的（去掉 query 的签名？）这里只处理带 .heic 的。
  function heicSrc(img) {
    var src = img.getAttribute('src') || img.currentSrc || img.src || '';
    if (!src) return '';
    if (/^data:/i.test(src)) return '';
    return /\.heic(\?|#|$)/i.test(src) || /~tplv-[^/]*\.heic/i.test(src) ? src : '';
  }

  function handleImg(img) {
    if (!img || img.dataset.heicState) return;
    var src = heicSrc(img);
    if (!src) return;
    img.dataset.heicState = 'pending';
    schedule(src).then(function (uri) {
      if (uri) {
        img.src = uri;
        img.dataset.heicState = 'done';
      } else {
        img.dataset.heicState = 'failed';
      }
    }).catch(function () { img.dataset.heicState = 'failed'; });
  }

  function sweep(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.tagName === 'IMG') handleImg(root);
    var list = root.querySelectorAll('img');
    for (var i = 0; i < list.length; i += 1) handleImg(list[i]);
  }

  function startObserver() {
    sweep(document);
    var mo = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i += 1) {
        var r = records[i];
        if (r.type === 'attributes') {
          if (r.target && r.target.tagName === 'IMG') handleImg(r.target);
        } else {
          for (var j = 0; j < r.addedNodes.length; j += 1) {
            var n = r.addedNodes[j];
            if (n.nodeType === 1) sweep(n);
          }
        }
      }
    });
    mo.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src']
    });
  }

  window.FanqieHeic = {
    resolve: function (url) { return schedule(url); },
    convertBytes: function (u8) {
      return loadBundle().then(function (lib) { return decodeToDataUrl(lib, u8); });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();
