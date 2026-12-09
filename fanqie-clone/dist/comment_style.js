// Issue #431：段评标记、分隔线、标题和书评页的设置（设置 → 下载 → 段评导出）。
// 全部可选，默认值和以前的导出一致。后端会再校验一遍（comment_style.rs）。
(function () {
  'use strict';

  const DEFAULTS = Object.freeze({
    book_reviews: false,
    book_review_count: 20,
    book_review_filters: [],
    marker: 'number',
    marker_icon: 'bubble',
    marker_icon_text: '评',
    marker_icon_image: '',
    marker_icon_color: '#9a9a9a',
    marker_count_color: '#9a9a9a',
    marker_count_mode: 'reported',
    marker_count_position: 'inside',
    marker_offset_x: 0,
    marker_offset_y: 0,
    marker_size: 'medium',
    separator: 'none',
    separator_text: '—',
    separator_image: '',
    heading: 'classic',
    export_report: true,
    show_exported_count: false,
  });
  const CHOICES = {
    marker: ['number', 'bubble'],
    marker_icon: ['bubble', 'bubble_filled', 'circle', 'square', 'text', 'image'],
    marker_count_mode: ['reported', 'exported'],
    marker_count_position: ['inside', 'right', 'left', 'top_right', 'bottom_right'],
    marker_size: ['small', 'medium', 'large'],
    separator: ['none', 'line', 'text', 'image'],
    heading: ['classic', 'clean', 'hidden'],
  };
  const MAX_FILTERS = 50;
  const MAX_IMAGE_BYTES = 128 * 1024;
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  const clampInt = (value, min, max, fallback) => {
    const number = Math.trunc(Number(value));
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  const cleanText = (value, limit) => Array.from(String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, limit).join('');
  const validColor = (value) => /^#[0-9a-f]{6}$/i.test(String(value || ''));
  const validImage = (value) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(String(value || ''))
    && String(value).length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 40;

  function normalize(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const pick = (key) => (CHOICES[key].includes(source[key]) ? source[key] : DEFAULTS[key]);
    const count = clampInt(source.book_review_count, 1, 100, DEFAULTS.book_review_count) || DEFAULTS.book_review_count;
    const filters = (Array.isArray(source.book_review_filters) ? source.book_review_filters : [])
      .map((filter) => ({
        keyword: cleanText(filter?.keyword, 20),
        count: clampInt(filter?.count, 1, count, 1),
      }))
      .filter((filter) => filter.keyword)
      .slice(0, MAX_FILTERS);
    const iconImage = validImage(source.marker_icon_image) ? source.marker_icon_image : '';
    const separatorImage = validImage(source.separator_image) ? source.separator_image : '';
    return {
      book_reviews: source.book_reviews === true,
      book_review_count: count,
      book_review_filters: filters,
      marker: pick('marker'),
      marker_icon: pick('marker_icon'),
      marker_icon_text: cleanText(source.marker_icon_text, 4) || DEFAULTS.marker_icon_text,
      marker_icon_image: iconImage,
      marker_icon_color: validColor(source.marker_icon_color) ? source.marker_icon_color.toLowerCase() : DEFAULTS.marker_icon_color,
      marker_count_color: validColor(source.marker_count_color) ? source.marker_count_color.toLowerCase() : DEFAULTS.marker_count_color,
      marker_count_mode: pick('marker_count_mode'),
      marker_count_position: pick('marker_count_position'),
      marker_offset_x: clampInt(source.marker_offset_x, -20, 20, 0),
      marker_offset_y: clampInt(source.marker_offset_y, -20, 20, 0),
      marker_size: pick('marker_size'),
      separator: pick('separator'),
      separator_text: cleanText(source.separator_text, 40) || DEFAULTS.separator_text,
      separator_image: separatorImage,
      heading: pick('heading'),
      // Issue #439：老设置没有这个字段时照旧显示完整说明。
      export_report: source.export_report !== false,
      // Issue #453：独立显示筛选后真正写入的数量，默认关闭以保持既有输出。
      show_exported_count: source.show_exported_count === true,
    };
  }

  const $ = (id) => document.getElementById(id);
  const t = (text) => (window.FanqieI18n?.t ? window.FanqieI18n.t(text) : text);

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  // 和后端生成的 SVG 形状一致，用来在设置里预览。
  function shapeSvg(style, width) {
    const color = style.marker_icon_color;
    const inner = width - 10;
    const bubble = `M5 2h${inner}a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H12l-5 4v-4H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z`;
    switch (style.marker_icon) {
      case 'bubble_filled': return `<path d="${bubble}" fill="${color}"/>`;
      case 'circle': return `<rect x="2" y="2" width="${width - 4}" height="20" rx="10" fill="none" stroke="${color}" stroke-width="1.8"/>`;
      case 'square': return `<rect x="2" y="2" width="${width - 4}" height="20" rx="4" fill="none" stroke="${color}" stroke-width="1.8"/>`;
      case 'image': return style.marker_icon_image ? `<image x="0" y="0" width="${width}" height="24" preserveAspectRatio="xMidYMid meet" href="${style.marker_icon_image}"/>` : '';
      default: return `<path d="${bubble}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>`;
    }
  }

  function previewMarkup(style, count = 12) {
    const label = String(count);
    const height = { small: '1em', medium: '1.25em', large: '1.6em' }[style.marker_size] || '1.25em';
    const inside = style.marker_count_position === 'inside' && style.marker_icon !== 'text';
    if (inside) {
      const width = Math.max(28, 12 + 7 * label.length);
      const baseline = style.marker_icon.startsWith('bubble') ? 14 : 16;
      return `<svg viewBox="0 0 ${width} 24" style="height:${height};width:auto;vertical-align:middle">${shapeSvg(style, width)}`
        + `<text x="${width / 2 + style.marker_offset_x}" y="${baseline + style.marker_offset_y}" font-family="sans-serif" font-size="11" font-weight="bold" text-anchor="middle" fill="${style.marker_count_color}">${label}</text></svg>`;
    }
    const icon = style.marker_icon === 'text'
      ? `<span style="color:${style.marker_icon_color};font-size:.85em">${escapeHtml(style.marker_icon_text)}</span>`
      : `<svg viewBox="0 0 28 24" style="height:${height};width:auto;vertical-align:middle">${shapeSvg(style, 28)}</svg>`;
    const position = style.marker_count_position === 'inside' ? 'right' : style.marker_count_position;
    const align = position === 'top_right' ? 'super' : position === 'bottom_right' ? 'sub' : 'baseline';
    const number = `<span style="color:${style.marker_count_color};font-size:.75em;position:relative;left:${style.marker_offset_x}px;top:${style.marker_offset_y}px;vertical-align:${align};margin:0 .1em">${label}</span>`;
    return position === 'left' ? number + icon : icon + number;
  }

  function setValue(element, value) {
    if (!element || document.activeElement === element) return;
    if (element.type === 'checkbox') element.checked = Boolean(value);
    else element.value = String(value);
  }

  // 刚加上、还没填关键词的筛选行只在界面上，填了关键词才写进设置。
  let pendingRows = 0;

  function filterRows(style) {
    return [...style.book_review_filters, ...Array.from({ length: pendingRows }, () => ({ keyword: '', count: 1 }))];
  }

  function renderFilters(style, disabled) {
    const list = $('commentStyleFilters');
    if (!list) return;
    const rows = filterRows(style);
    const editing = list.contains(document.activeElement);
    if (editing && list.children.length === rows.length) return;
    list.innerHTML = rows.map((filter, index) => `
      <div class="comment-style-filter" data-filter-index="${index}">
        <span>${escapeHtml(t('其中含'))}</span>
        <input class="text-input" type="text" maxlength="20" data-filter-field="keyword" value="${escapeHtml(filter.keyword)}" placeholder="${escapeHtml(t('关键词'))}" aria-label="${escapeHtml(t('关键词'))}" ${disabled ? 'disabled' : ''}>
        <input class="text-input" type="number" min="1" max="${style.book_review_count}" step="1" inputmode="numeric" data-filter-field="count" value="${filter.count}" aria-label="${escapeHtml(t('条数'))}" ${disabled ? 'disabled' : ''}>
        <span>${escapeHtml(t('条'))}</span>
        <button class="ghost-button" type="button" data-filter-remove="${index}" aria-label="${escapeHtml(t('删除这条筛选'))}" ${disabled ? 'disabled' : ''}>×</button>
      </div>`).join('');
  }

  function render(raw, disabled) {
    const style = normalize(raw);
    const root = $('settingsCommentStyle');
    if (!root) return;
    root.querySelectorAll('[data-comment-style]').forEach((element) => {
      setValue(element, style[element.dataset.commentStyle]);
      element.disabled = Boolean(disabled);
    });
    root.querySelectorAll('button').forEach((button) => { button.disabled = Boolean(disabled); });
    const bubble = style.marker === 'bubble';
    $('commentStyleBubbleOptions').hidden = !bubble;
    $('commentStyleIconTextField').hidden = !(bubble && style.marker_icon === 'text');
    // Keep the picker visible whenever bubble markers are enabled. Mobile WebViews can keep
    // a select focused through a re-render, which used to leave the custom-image row hidden.
    $('commentStyleIconImageField').hidden = !bubble;
    $('commentStyleSeparatorTextField').hidden = style.separator !== 'text';
    $('commentStyleSeparatorImageField').hidden = style.separator !== 'image';
    $('commentStyleReviewOptions').hidden = !style.book_reviews;
    $('commentStyleIconImageStatus').textContent = t(style.marker_icon_image ? '已选择' : '未选择');
    $('commentStyleSeparatorImageStatus').textContent = t(style.separator_image ? '已选择' : '未选择');
    const preview = $('commentStylePreview');
    if (preview && bubble) preview.innerHTML = previewMarkup(style);
    renderFilters(style, disabled);
  }

  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!file) { reject(new Error('')); return; }
      if (!IMAGE_TYPES.includes(file.type)) { reject(new Error(t('只支持 PNG、JPEG、WebP 图片'))); return; }
      if (file.size > MAX_IMAGE_BYTES) { reject(new Error(t('图片不能超过 128KB'))); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result || '');
        const image = new Image();
        image.onload = () => (image.naturalWidth <= 512 && image.naturalHeight <= 512
          ? resolve(url)
          : reject(new Error(t('图片边长不能超过 512 像素'))));
        image.onerror = () => reject(new Error(t('图片无法读取')));
        image.src = url;
      };
      reader.onerror = () => reject(new Error(t('图片无法读取')));
      reader.readAsDataURL(file);
    });
  }

  // getStyle() 返回当前设置，save(next) 写回设置，notify(message) 提示错误。
  function bind({ getStyle, save, notify }) {
    const root = $('settingsCommentStyle');
    if (!root) return;
    const update = (patch) => save(normalize({ ...normalize(getStyle()), ...patch }));
    root.querySelectorAll('[data-comment-style]').forEach((element) => {
      const key = element.dataset.commentStyle;
      const handler = () => {
        if (element.type === 'checkbox') update({ [key]: element.checked });
        else if (element.type === 'number') update({ [key]: Number(element.value) });
        else update({ [key]: element.value });
      };
      element.addEventListener(element.type === 'text' ? 'change' : 'input', handler);
      if (element.type !== 'text') element.addEventListener('change', handler);
    });
    const pickImage = (button, input, key, iconValue) => {
      $(button)?.addEventListener('click', () => $(input)?.click());
      $(input)?.addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        try {
          const url = await readImage(file);
          update({ [key]: url, ...(iconValue ? iconValue : {}) });
        } catch (error) {
          if (error?.message) notify(error.message);
        }
      });
    };
    pickImage('commentStyleIconImageButton', 'commentStyleIconImageInput', 'marker_icon_image', { marker_icon: 'image' });
    pickImage('commentStyleSeparatorImageButton', 'commentStyleSeparatorImageInput', 'separator_image', { separator: 'image' });
    $('commentStyleAddFilter')?.addEventListener('click', () => {
      const style = normalize(getStyle());
      if (style.book_review_filters.length + pendingRows >= MAX_FILTERS) return;
      pendingRows += 1;
      renderFilters(style, false);
      requestAnimationFrame(() => {
        const inputs = root.querySelectorAll('[data-filter-field="keyword"]');
        inputs[inputs.length - 1]?.focus();
      });
    });
    const list = $('commentStyleFilters');
    list?.addEventListener('change', (event) => {
      const row = event.target.closest('[data-filter-index]');
      if (!row) return;
      const style = normalize(getStyle());
      const rows = filterRows(style).map((filter) => ({ ...filter }));
      const index = Number(row.dataset.filterIndex);
      if (!rows[index]) return;
      const field = event.target.dataset.filterField;
      rows[index][field] = field === 'count' ? Number(event.target.value) : event.target.value;
      const kept = rows.filter((filter) => cleanText(filter.keyword, 20));
      pendingRows = rows.length - kept.length;
      update({ book_review_filters: kept });
    });
    list?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter-remove]');
      if (!button) return;
      const style = normalize(getStyle());
      const index = Number(button.dataset.filterRemove);
      if (index >= style.book_review_filters.length) {
        pendingRows = Math.max(0, pendingRows - 1);
        renderFilters(style, false);
        return;
      }
      update({ book_review_filters: style.book_review_filters.filter((_, i) => i !== index) });
    });
  }

  window.CommentStyle = { DEFAULTS, normalize, render, bind, previewMarkup };
})();
