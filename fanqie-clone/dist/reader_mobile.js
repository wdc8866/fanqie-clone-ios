/* Mobile reader skin (Fanqie-app style) for narrow windows.
 * Reuses the existing reader controls: TOC, paragraph comments, theme sheet,
 * listen panel, font size, page mode, line height, width, auto read.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const overlay = $('readerOverlay');
  if (!overlay) return;
  const narrow = () => true; // official mobile skin for every reader window
  let built = false;

  const ICON_TOC = '<svg viewBox="0 0 24 24"><path d="M5 6h10M5 12h10M5 18h10M18 6h1M18 12h1M18 18h1"/></svg>';
  const ICON_NIGHT = '<svg viewBox="0 0 24 24"><path d="M20 14.5A7.5 7.5 0 0 1 9.5 4a7.5 7.5 0 1 0 10.5 10.5Z"/></svg>';
  const ICON_SETTINGS = '<svg viewBox="0 0 24 24"><path d="M12 3.2 19 7.3v9.4L12 20.8 5 16.7V7.3z"/><circle cx="12" cy="12" r="2.1"/></svg>';
  const ICON_LISTEN = '<svg viewBox="0 0 24 24"><path d="M5 14v-2a7 7 0 0 1 14 0v2"/><path d="M5 14h2.4v5H5zM16.6 14H19v5h-2.4z"/></svg>';
  const ICON_ADAPT = '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>';

  function build() {
    if (built) return;
    if (localStorage.getItem('mread_off') === '1') return;
    built = true;
    const header = $('readerHeader');
    const footer = $('readerFooter');
    const content = $('readerContent');
    const inner = $('readerContentInner');

    if (header && !$('mReaderJoin')) {
      const actions = document.createElement('div');
      actions.className = 'm-reader-actions';
      actions.innerHTML = `
        <button type="button" class="m-reader-btn m-join" id="mReaderJoin">加入书架</button>
        <button type="button" class="m-reader-btn m-icon" id="mReaderDownload" aria-label="缓存">
          <svg viewBox="0 0 24 24"><path d="M12 4v10m0 0 4-4m-4 4-4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" class="m-reader-btn m-icon" id="mReaderComment" aria-label="段评">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="10" r="1"/><circle cx="15" cy="10" r="1"/><path d="M9 14c.9 1.1 1.9 1.6 3 1.6s2.1-.5 3-1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          <span class="m-badge">热评</span>
        </button>
        <button type="button" class="m-reader-btn m-icon" id="mReaderSearch" aria-label="搜索">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="m-reader-btn m-icon" id="mReaderMore" aria-label="阅读设置">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="6" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="18" r="1.5" fill="currentColor"/></svg>
        </button>`;
      header.appendChild(actions);
      const coin = document.createElement('button');
      coin.type = 'button';
      coin.id = 'mCoinPill';
      coin.className = 'm-coin-pill';
      coin.innerHTML = '金币 <span aria-hidden="true">›</span>';
      header.appendChild(coin);
    }

    if (footer && !$('mReaderSlider')) {
      const nav = footer.querySelector('.reader-navigation');
      if (nav) {
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '1000';
        slider.step = '1';
        slider.value = '0';
        slider.id = 'mReaderSlider';
        slider.className = 'm-reader-slider';
        slider.setAttribute('aria-label', '阅读进度');
        nav.insertBefore(slider, $('readerNextButton'));
      }
      const tabs = document.createElement('div');
      tabs.className = 'm-reader-tabs';
      tabs.innerHTML = `
        <button type="button" data-mact="toc">${ICON_TOC}<span>目录</span></button>
        <button type="button" data-mact="night">${ICON_NIGHT}<span>夜间</span></button>
        <button type="button" data-mact="settings">${ICON_SETTINGS}<span>设置</span></button>
        <button type="button" data-mact="adapt">${ICON_ADAPT}<span>改编剧场</span></button>`;
      footer.appendChild(tabs);
    }

    if (!$('mReaderListen')) {
      const listen = document.createElement('button');
      listen.type = 'button';
      listen.id = 'mReaderListen';
      listen.className = 'm-reader-listen';
      listen.textContent = '听';
      overlay.appendChild(listen);
    }
    if (!$('mReaderDim')) {
      const dim = document.createElement('div');
      dim.id = 'mReaderDim';
      dim.className = 'm-reader-dim';
      overlay.appendChild(dim);
    }
    if (!$('mReaderStatus')) {
      const status = document.createElement('div');
      status.id = 'mReaderStatus';
      status.className = 'm-reader-status';
      overlay.appendChild(status);
    }

    // The sheet must stack inside the reader overlay; otherwise the reader
    // (higher z-index) covers it and "设置" looks dead.
    const themeLayer = $('readerThemeOverlay');
    if (themeLayer && themeLayer.parentElement !== overlay) {
      themeLayer.__origParent = themeLayer.parentElement;
      overlay.appendChild(themeLayer);
    }
    if (localStorage.getItem('mread_noext') !== '1') extendSettings();
    const click = (id) => $(id)?.click();
    $('mReaderJoin')?.addEventListener('click', joinShelf);
    $('mReaderComment')?.addEventListener('click', () => click('readerParaCommentsButton'));
    $('mReaderMore')?.addEventListener('click', () => openSettings());
    $('mReaderDownload')?.addEventListener('click', () => click('readerBookDetailsButton'));
    $('mReaderSearch')?.addEventListener('click', () => {
      click('readerCloseButton');
      window.setTimeout(() => {
        document.querySelector('[data-view="discover"]')?.click();
        const input = $('searchKeywordInput');
        if (input) { input.focus(); }
        window.setTimeout(() => $('searchKeywordInput')?.focus(), 300);
      }, 200);
    });
    $('mReaderListen')?.addEventListener('click', () => click('readerListenButton'));
    footer?.querySelector('.m-reader-tabs')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mact]');
      if (!btn) return;
      const act = btn.dataset.mact;
      if (act === 'toc') click('readerTocToggleButton');
      else if (act === 'night') void toggleNight();
      else if (act === 'settings') openSettings();
      else if (act === 'adapt') toast('该书暂无改编剧场');
    });

    const slider = $('mReaderSlider');
    if (content && slider) {
      let dragging = false;
      slider.addEventListener('input', () => {
        dragging = true;
        const max = content.scrollHeight - content.clientHeight;
        if (max > 0) content.scrollTop = max * (Number(slider.value) / 1000);
      });
      slider.addEventListener('change', () => { dragging = false; });
      content.addEventListener('scroll', () => {
        if (dragging) return;
        const max = content.scrollHeight - content.clientHeight;
        slider.value = String(max > 0 ? Math.round((content.scrollTop / max) * 1000) : 0);
      }, { passive: true });
    }

    const status = $('mReaderStatus');
    window.setInterval(() => {
      if (!status) return;
      const pos = $('readerChapterPosition');
      const txt = (pos?.textContent || '').trim().replace(/\s*\/\s*/g, '/');
      if (txt && status.textContent !== txt) status.textContent = txt;
    }, 800);

    if (inner) {
      const mark = () => markChapterTitles(inner);
      mark();
      new MutationObserver(mark).observe(inner, { childList: true, subtree: true });
    }
  }

  function toast(text) {
    let el = document.getElementById('mToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mToast';
      el.className = 'm-toast';
      overlay.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('show');
    window.clearTimeout(toast._t);
    toast._t = window.setTimeout(() => el.classList.remove('show'), 1600);
  }

  function openSettings() {
    const btn = $('readerThemeSettingsButton');
    if (!btn) return;
    if (btn.disabled) btn.disabled = false;
    btn.click();
    window.setTimeout(() => {
      const order = ['paper', 'sepia', 'green', 'blue', 'dark', 'rose', 'default', 'custom'];
      const presets = $('readerThemePresets');
      if (presets) {
        const rank = (el) => {
          const i = order.indexOf(el.dataset.readerPreset);
          return i < 0 ? order.length : i;
        };
        [...presets.querySelectorAll('[data-reader-preset]')]
          .sort((a, b) => rank(a) - rank(b))
          .forEach((el) => presets.appendChild(el));
        // Official sheet shows the white/paper swatch selected; "跟随应用" can
        // resolve to a dark shell, so pin paper on first open in the skin.
        const pressed = presets.querySelector('[aria-pressed="true"]');
        if (pressed && pressed.dataset.readerPreset === 'default') {
          presets.querySelector('[data-reader-preset="paper"]')?.click();
        }
      }
      const tabs = document.querySelector('.m-reader-tabs');
      const dlg = document.querySelector('#readerThemeOverlay .reader-theme-dialog');
      if (tabs && dlg) dlg.style.bottom = `${Math.round(tabs.getBoundingClientRect().height)}px`;
      document.querySelectorAll('.m-reader-tabs [data-mact]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.mact === 'settings');
      });
    }, 60);
  }

  function clearSettingsActive() {
    document.querySelectorAll('.m-reader-tabs [data-mact]').forEach((b) => {
      if (b.dataset.mact === 'settings') b.classList.remove('is-active');
    });
  }

  function syncDark() {
    // "跟随应用" defaults to the official paper look; explicit dark/custom dark wins.
    const theme = overlay.getAttribute('data-reader-theme') || '';
    if (theme === 'default') {
      overlay.classList.remove('m-dark');
      return;
    }
    if (theme === 'dark') {
      overlay.classList.add('m-dark');
      return;
    }
    const raw = getComputedStyle(overlay).getPropertyValue('--reader-bg').trim();
    let r = 255, g = 255, b = 255;
    let m = raw.match(/^#([0-9a-f]{6})$/i);
    if (m) {
      r = parseInt(m[1].slice(0, 2), 16); g = parseInt(m[1].slice(2, 4), 16); b = parseInt(m[1].slice(4, 6), 16);
    } else if ((m = raw.match(/^#([0-9a-f]{3})$/i))) {
      r = parseInt(m[1][0] + m[1][0], 16); g = parseInt(m[1][1] + m[1][1], 16); b = parseInt(m[1][2] + m[1][2], 16);
    } else if ((m = raw.match(/rgba?\(([^)]+)\)/i))) {
      const parts = m[1].split(',').map((x) => parseFloat(x));
      r = parts[0] || 0; g = parts[1] || 0; b = parts[2] || 0;
    }
    overlay.classList.toggle('m-dark', (0.2126 * r + 0.7152 * g + 0.0722 * b) < 90);
  }

  function joinShelf() {
    const cur = window.fanqieReaderBridge?.current?.();
    const id = cur?.bookId ? String(cur.bookId) : '';
    if (!id) return;
    const btn = $('mReaderJoin');
    if (btn) { btn.disabled = true; btn.textContent = '加入中'; }
    window.api('bookshelf_add', {
      book_id: id,
      book: { book_id: id, book_name: cur.bookName || '' },
    }).then(() => {
      if (btn) btn.textContent = '已加入书架';
    }).catch(() => {
      if (btn) { btn.disabled = false; btn.textContent = '加入书架'; }
    });
  }

  async function toggleNight() {
    const presets = $('readerThemePresets');
    if (!presets) return;
    let dark = presets.querySelector('[data-reader-preset="dark"]');
    const paper = presets.querySelector('[data-reader-preset="paper"]');
    if (!dark || !paper) {
      $('readerThemeSettingsButton')?.click();
      await new Promise((r) => setTimeout(r, 200));
      dark = presets.querySelector('[data-reader-preset="dark"]');
    }
    const darkBtn = presets.querySelector('[data-reader-preset="dark"]');
    const lightBtn = presets.querySelector('[data-reader-preset="paper"]');
    if (!darkBtn || !lightBtn) return;
    const isDark = darkBtn.getAttribute('aria-pressed') === 'true';
    (isDark ? lightBtn : darkBtn).click();
    if ($('readerThemeOverlay') && !$('readerThemeOverlay').classList.contains('hidden')) {
      $('readerThemeCloseButton')?.click();
    }
  }

  function markChapterTitles(root) {
    root.querySelectorAll('.reader-chapter-section').forEach((sec) => {
      const first = sec.querySelector('.reader-paragraph');
      if (!first) return;
      const text = (first.textContent || '').trim();
      const looksTitle = /^第[0-9零一二三四五六七八九十百千万两〇]+[章节回卷话]/.test(text) && text.length <= 40;
      first.classList.toggle('m-chapter-title', looksTitle);
    });
  }

  function extendSettings() {
    const dlg = document.querySelector('#readerThemeOverlay .reader-theme-dialog');
    if (!dlg || dlg.querySelector('.m-settings-rows')) return;
    const top = document.createElement('div');
    top.className = 'm-settings-rows m-settings-top';
    top.innerHTML = `
      <div class="m-settings-row m-bright-row">
        <span class="m-row-label">亮度</span>
        <input type="range" id="mBrightness" min="20" max="100" step="1" value="100" aria-label="亮度">
        <button type="button" class="m-eye" id="mEyeMode" aria-pressed="false">护眼模式 ☾</button>
      </div>
      <div class="m-settings-row m-font-row">
        <span class="m-row-label">字号</span>
        <span class="m-font-pill">
          <button type="button" class="m-step" data-mclick="readerFontDecButton">A-</button>
          <span class="m-font-value" id="mFontValue">—</span>
          <button type="button" class="m-step" data-mclick="readerFontIncButton">A+</button>
        </span>
        <span class="m-row-tail">系统字体 ›</span>
      </div>
      <div class="m-settings-row m-color-row" id="mColorRow"><span class="m-row-label">颜色</span></div>`;
    const presets = dlg.querySelector('.reader-theme-presets');
    const bottom = document.createElement('div');
    bottom.className = 'm-settings-rows m-settings-bottom';
    bottom.innerHTML = `
      <div class="m-settings-row m-bg-row">
        <span class="m-row-label">背景</span>
        <div class="m-bg-strip" id="mBgStrip">
          <span class="m-bg-thumb is-active" data-bg="paper" role="button" tabindex="0"></span>
          <span class="m-bg-thumb m-bg-leaf" data-bg="leaf" role="button" tabindex="0"></span>
          <span class="m-bg-thumb m-bg-hill" data-bg="hill" role="button" tabindex="0"></span>
          <span class="m-bg-thumb m-bg-wind" data-bg="wind" role="button" tabindex="0"></span>
          <button type="button" class="m-bg-tile" id="mBgPick">+<span>自定义</span></button>
        </div>
      </div>
      <div class="m-settings-row m-page-row">
        <span class="m-row-label">翻页</span>
        <div class="m-seg" id="mPageSeg">
          <button type="button" data-anim="仿真">仿真</button>
          <button type="button" data-anim="覆盖">覆盖</button>
          <button type="button" data-anim="平移">平移</button>
          <button type="button" data-anim="上下">上下</button>
          <button type="button" data-anim="无动画">无动画</button>
        </div>
      </div>
      <div class="m-settings-row m-other-row">
        <span class="m-row-label">其他</span>
        <span class="m-other-pill">
          <button type="button" data-mclick="readerLineHeightButton">间距设置</button>
          <i class="m-other-divider" aria-hidden="true"></i>
          <button type="button" data-mclick="readerParaCommentsButton">评论设置</button>
        </span>
        <button type="button" class="m-more-pill" id="mMore2">更多 ›</button>
      </div>
      <button type="button" class="m-auto-row" id="mAutoRead">开启自动阅读 <span aria-hidden="true">▷</span></button>`;
    if (presets) {
      dlg.insertBefore(top, presets);
      const colorRow = top.querySelector('#mColorRow');
      colorRow.appendChild(presets);
      dlg.appendChild(bottom);
    } else {
      dlg.appendChild(top);
      dlg.appendChild(bottom);
    }

    top.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mclick]');
      if (btn) $(btn.dataset.mclick)?.click();
    });
    bottom.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mclick]');
      if (btn) $(btn.dataset.mclick)?.click();
    });

    // 翻页动画：仿真=翻页模式，其余走滚动；选中项仅作本机视觉偏好。
    const seg = bottom.querySelector('#mPageSeg');
    const storedAnim = (() => { try { return localStorage.getItem('fanqie.mobile.pageanim'); } catch (_) { return null; } })() || '仿真';
    const markSeg = (anim) => {
      seg?.querySelectorAll('[data-anim]').forEach((b) => b.classList.toggle('is-active', b.dataset.anim === anim));
    };
    markSeg(storedAnim);
    seg?.addEventListener('click', (event) => {
      const b = event.target.closest('[data-anim]');
      if (!b) return;
      const anim = b.dataset.anim;
      try { localStorage.setItem('fanqie.mobile.pageanim', anim); } catch (_) {}
      markSeg(anim);
      // Real mapping onto the existing engine: paged snap (slide/fade/instant)
      // or continuous vertical scrolling.
      const MAP = {
        仿真: { paged: true, anim: 'slide' },
        覆盖: { paged: true, anim: 'fade' },
        平移: { paged: true, anim: 'slide' },
        上下: { paged: false, anim: 'none' },
        无动画: { paged: true, anim: 'none' },
      };
      const cfg = MAP[anim];
      if (cfg) {
        try { window.ReaderExtras?.update?.({ page_turn: cfg.anim }); } catch (_) {}
        const modeBtn = $('readerPageModeButton');
        const paged = modeBtn?.getAttribute('aria-pressed') === 'true';
        if (cfg.paged !== paged) modeBtn?.click();
      }
    });

    $('mBgPick')?.addEventListener('click', () => $('readerBackgroundPickButton')?.click());
    bottom.querySelector('#mBgStrip')?.addEventListener('click', (event) => {
      const thumb = event.target.closest('.m-bg-thumb');
      if (!thumb) return;
      bottom.querySelectorAll('.m-bg-thumb').forEach((t) => t.classList.toggle('is-active', t === thumb));
      if (thumb.dataset.bg !== 'paper') toast('内置背景暂未提供，可用自定义图片');
    });
    $('mAutoRead')?.addEventListener('click', () => $('readerAutoButton')?.click());
    $('mMore2')?.addEventListener('click', () => toast('更多设置见系统设置页'));
    $('mEyeMode')?.addEventListener('click', () => {
      const presetsRow = $('readerThemePresets');
      const sepia = presetsRow?.querySelector('[data-reader-preset="sepia"]');
      const paper = presetsRow?.querySelector('[data-reader-preset="paper"]');
      const active = $('mEyeMode').getAttribute('aria-pressed') === 'true';
      if (active) paper?.click(); else sepia?.click();
      $('mEyeMode').setAttribute('aria-pressed', String(!active));
    });

    const bright = top.querySelector('#mBrightness');
    const apply = () => {
      const value = Math.max(20, Math.min(100, Number(bright?.value || 100)));
      try { localStorage.setItem('fanqie.mobile.brightness', String(value)); } catch (_) {}
      const dim = $('mReaderDim');
      if (dim) dim.style.opacity = String(((100 - value) / 100) * 0.6);
      const fv = top.querySelector('#mFontValue');
      const inner = $('readerContentInner');
      if (fv && inner) {
        const px = parseFloat(getComputedStyle(inner).fontSize);
        fv.textContent = Number.isFinite(px) ? String(Math.round(px)) : '—';
      }
    };
    bright?.addEventListener('input', apply);
    $('readerThemeSettingsButton')?.addEventListener('click', () => window.setTimeout(apply, 250));
    try {
      const saved = Number(localStorage.getItem('fanqie.mobile.brightness'));
      if (Number.isFinite(saved) && saved > 0 && bright) bright.value = String(saved);
    } catch (_) {}
    apply();
  }

  let lastSkin = null;
  let lastTheme = null;

  function tick() {
    if (!overlay) return;
    const wantSkin = narrow() && localStorage.getItem('mread_off') !== '1';
    if (wantSkin !== lastSkin) {
      lastSkin = wantSkin;
      if (wantSkin) {
        build();
        overlay.classList.add('reader-mobile-skin');
      } else {
        overlay.classList.remove('reader-mobile-skin');
        const layer = $('readerThemeOverlay');
        if (layer && layer.__origParent) {
          layer.__origParent.appendChild(layer);
          layer.__origParent = null;
        }
      }
    }
    if (!wantSkin) return;
    const theme = overlay.getAttribute('data-reader-theme') || '';
    if (theme !== lastTheme) {
      lastTheme = theme;
      syncDark();
    }
    const themeOverlay = $('readerThemeOverlay');
    if (themeOverlay) {
      const open = !themeOverlay.classList.contains('hidden');
      document.querySelectorAll('.m-reader-tabs [data-mact]').forEach((b) => {
        b.classList.toggle('is-active', open && b.dataset.mact === 'settings');
      });
    }
  }

  window.addEventListener('resize', tick);
  window.setInterval(tick, 300);
  tick();
})();
