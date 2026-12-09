(() => {
  const MAX_BACKGROUND_BYTES = 1024 * 1024;
  const MAX_BACKGROUND_EDGE = 4096;
  const BACKGROUND_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
  const DEFAULT_SETTINGS = Object.freeze({
    reader_theme: 'default', reader_sync_app_theme: false, reader_text_color: '#1c2622',
    reader_background_color: '#f7f8f7', reader_background_image: '',
  });
  // Keep the existing sepia/dark palettes; explicit presets never follow shell changes.
  const PRESETS = Object.freeze([
    { id: 'default', label: '跟随应用' },
    { id: 'sepia', label: '羊皮纸', colors: ['#f7f0dd', '#53462f', '#77664a', '#eee4cb', '#e7dbc0', '#d3c39e', '#9b5d17'] },
    { id: 'dark', label: '深夜', colors: ['#141718', '#e5e9e7', '#aab6b1', '#1d2224', '#252c2f', '#353e42', '#ff886f'] },
    { id: 'paper', label: '素白', colors: ['#ffffff', '#242424', '#535353', '#f5f5f5', '#ededed', '#d7d7d7', '#b63827'] },
    { id: 'green', label: '豆沙绿', colors: ['#dcebd8', '#233528', '#435e48', '#d3e3cf', '#c8dcc3', '#adc4a8', '#315c3d'] },
    { id: 'blue', label: '雾蓝', colors: ['#e2edf5', '#253747', '#4c6275', '#d8e6f0', '#ccdce9', '#aec4d5', '#315e80'] },
    { id: 'rose', label: '淡粉', colors: ['#f5e6e8', '#493139', '#735560', '#efdcdf', '#e8cfd5', '#cfafb8', '#883e58'] },
    { id: 'custom', label: '自定义' },
  ].map((preset) => Object.freeze(preset)));
  const COLOR_VARIABLES = ['--reader-bg', '--reader-text-1', '--reader-text-2',
    '--reader-surface-1', '--reader-surface-2', '--reader-border', '--reader-accent'];
  // Shell tokens overridden for app-theme synchronization. M3 roles are
  // included so Material components follow the reader palette as well.
  // Every color role tokens.css / appearance.css declare per theme is listed here:
  // a role left out keeps the app theme's value, e.g. --m3-surface-variant left the
  // segmented-control track dark under a light reader palette (dark ink on dark).
  const UI_VARIABLES = ['--bg-0', '--bg-1', '--bg-2', '--panel', '--panel-strong', '--panel-2', '--panel-3',
    '--line', '--line-strong', '--text', '--text-2', '--text-3', '--muted', '--accent', '--accent-2',
    '--accent-text', '--accent-2-text', '--accent-strong', '--on-accent', '--mint', '--mint-text',
    '--danger', '--danger-text', '--warning', '--info', '--scrollbar-track', '--scrollbar-thumb',
    '--scrollbar-thumb-strong', '--overlay-soft', '--shadow', 'color-scheme',
    '--m3-primary', '--m3-on-primary', '--m3-primary-container', '--m3-on-primary-container',
    '--m3-secondary-container', '--m3-on-secondary-container', '--m3-tertiary-container',
    '--m3-on-tertiary-container', '--m3-error', '--m3-on-error', '--m3-error-container',
    '--m3-on-error-container', '--m3-surface', '--m3-on-surface', '--m3-on-surface-variant',
    '--m3-surface-container-low', '--m3-surface-container', '--m3-surface-container-high',
    '--m3-surface-container-highest', '--m3-outline', '--m3-outline-variant',
    '--m3-inverse-surface', '--m3-inverse-on-surface', '--m3-secondary', '--m3-on-secondary',
    '--m3-tertiary', '--m3-on-tertiary', '--m3-surface-variant', '--m3-surface-container-lowest',
    '--m3-inverse-primary', '--m3-scrim', '--m3-shadow', '--danger-solid', '--on-danger-solid'];
  // Shell text sits on any of these surfaces; foundation.css draws hints and
  // placeholders (--ds-text-subtle) at 78% of --m3-on-surface-variant.
  const SUBTLE_ALPHA = 0.78;
  const MIN_TEXT_CONTRAST = 4.6; // 4.5:1 plus rounding headroom for alpha compositing

  function isColor(value) {
    return typeof value === 'string' && value.length === 7 && /^#[0-9a-fA-F]{6}$/.test(value);
  }

  function validDimensions(width, height) {
    return width > 0 && height > 0 && width <= MAX_BACKGROUND_EDGE && height <= MAX_BACKGROUND_EDGE;
  }

  // Read dimensions before handing compressed data to a WebView decoder. MIME alone
  // (including File.type) is not trusted. Rust checks the same bounded raster headers.
  function rasterDimensions(bytes, mime) {
    const matches = (offset, text) => [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (mime === 'image/png' && bytes.length >= 33 && matches(0, '\x89PNG\r\n\x1a\n')
      && view.getUint32(8) === 13 && matches(12, 'IHDR')) {
      return [view.getUint32(16), view.getUint32(20)];
    }
    if (mime === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 3 < bytes.length) {
        if (bytes[offset++] !== 0xff) return null;
        while (bytes[offset] === 0xff) offset += 1;
        const marker = bytes[offset++];
        if (marker === 0xd9 || marker === 0xda || offset + 2 > bytes.length) return null;
        const length = view.getUint16(offset);
        if (length < 2 || offset + length > bytes.length) return null;
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return length >= 8 ? [view.getUint16(offset + 5), view.getUint16(offset + 3)] : null;
        }
        offset += length;
      }
    }
    if (mime === 'image/webp' && bytes.length >= 30 && matches(0, 'RIFF') && matches(8, 'WEBP')
      && view.getUint32(4, true) === bytes.length - 8) {
      if (matches(12, 'VP8 ') && matches(23, '\x9d\x01\x2a')) {
        return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
      }
      if (matches(12, 'VP8L') && bytes[20] === 0x2f) {
        const bits = view.getUint32(21, true);
        return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
      }
      if (matches(12, 'VP8X')) {
        return [1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(26, true) >>> 8)];
      }
    }
    return null;
  }

  let lastImage = ''; let lastImageValid = true;
  function isBackgroundImage(value) {
    if (typeof value !== 'string') return false;
    if (value === '') return true;
    if (value === lastImage) return lastImageValid;
    let valid = false;
    if (value.length <= Math.ceil(MAX_BACKGROUND_BYTES / 3) * 4 + 32) {
      const comma = value.indexOf(',');
      const mime = value.slice(5, comma - 7);
      const encoded = value.slice(comma + 1);
      if (BACKGROUND_MIMES.includes(mime) && value.slice(0, comma) === `data:${mime};base64`
        && encoded.length > 0 && encoded.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
        try {
          const binary = atob(encoded);
          if (binary.length <= MAX_BACKGROUND_BYTES && btoa(binary) === encoded) {
            const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
            const dimensions = rasterDimensions(bytes, mime);
            valid = Boolean(dimensions && validDimensions(...dimensions));
          }
        } catch (_) {}
      }
    }
    lastImage = value;
    lastImageValid = valid;
    return valid;
  }

  function normalizeSettings(values = {}) {
    if (!values || typeof values !== 'object') values = {};
    return {
      reader_theme: PRESETS.some((preset) => preset.id === values.reader_theme) ? values.reader_theme : 'default',
      reader_sync_app_theme: values.reader_sync_app_theme === true,
      reader_text_color: isColor(values.reader_text_color) ? values.reader_text_color.toLowerCase() : DEFAULT_SETTINGS.reader_text_color,
      reader_background_color: isColor(values.reader_background_color) ? values.reader_background_color.toLowerCase() : DEFAULT_SETTINGS.reader_background_color,
      reader_background_image: values.reader_background_image === '' || isBackgroundImage(values.reader_background_image) ? values.reader_background_image : '',
    };
  }

  function rgb(color) {
    return [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16));
  }

  function blend(first, second, amount) {
    const other = rgb(second);
    return `#${rgb(first).map((value, index) => Math.round(value * (1 - amount) + other[index] * amount).toString(16).padStart(2, '0')).join('')}`;
  }

  function luminance(color) {
    return rgb(color).map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  }

  function contrastRatio(foreground, background) {
    const first = luminance(foreground); const second = luminance(background);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  }

  // Lowest contrast of ink drawn at `alpha` over each surface.
  function minContrast(ink, surfaces, alpha = 1) {
    return Math.min(...surfaces.map((surface) => contrastRatio(blend(surface, ink, alpha), surface)));
  }

  // Move ink toward `toward` (then toward the extreme) just far enough to reach
  // `target` on every surface. Palettes that already pass keep their exact color.
  function legibleInk(ink, surfaces, target, alpha = 1, toward) {
    if (minContrast(ink, surfaces, alpha) >= target) return ink;
    const extreme = contrastRatio('#000000', surfaces[0]) >= contrastRatio('#ffffff', surfaces[0]) ? '#000000' : '#ffffff';
    for (const goal of [toward, extreme]) {
      if (!goal) continue;
      for (let step = 1; step <= 40; step += 1) {
        const candidate = blend(ink, goal, step / 40);
        if (minContrast(candidate, surfaces, alpha) >= target) return candidate;
      }
    }
    return extreme;
  }

  function palette(settings) {
    const preset = PRESETS.find((item) => item.id === settings.reader_theme);
    const bg = settings.reader_background_color; const text = settings.reader_text_color;
    return preset.id === 'custom'
      ? [bg, text, blend(text, bg, 0.2), blend(bg, text, 0.04), blend(bg, text, 0.08), blend(bg, text, 0.25), text]
      : preset.colors;
  }

  function setProperties(element, properties) {
    for (const [key, value] of Object.entries(properties)) {
      if (element.style.getPropertyValue(key) === value) continue;
      if (value) element.style.setProperty(key, value);
      else element.style.removeProperty(key);
    }
  }

  // Shared controls (comments, window buttons, native scrollbars, dialogs) use
  // shell tokens. Override them at the same scope as the reader, not on body.
  // The shell opts in separately; local background images never enter its CSS.
  let cachedUiPaletteKey = null;
  let cachedUiProperties = null;

  function applyUiTo(element, values) {
    if (!element) return;
    const settings = normalizeSettings(values);
    const key = [settings.reader_theme, settings.reader_text_color, settings.reader_background_color].join('|');
    if (key === cachedUiPaletteKey && cachedUiProperties) {
      setProperties(element, cachedUiProperties);
      return;
    }
    const colors = palette(settings);
    if (!colors) {
      cachedUiPaletteKey = key;
      cachedUiProperties = Object.fromEntries(UI_VARIABLES.map((variable) => [variable, '']));
      setProperties(element, cachedUiProperties);
      return;
    }
    const [bg, rawText, rawSecondary, surface, raised, border, rawAccent] = colors;
    const dark = luminance(bg) < 0.18;
    const extreme = dark ? '#ffffff' : '#000000';
    const high = blend(raised, rawText, 0.04);
    const highest = blend(raised, rawText, 0.08);
    // Settings rows, fields, segmented tracks and selected segments: the surfaces
    // shell text actually lands on. Field = 55% highest over a card; selected =
    // 13% accent over the track (calm.css).
    const surfaces = [bg, surface, raised, blend(surface, rawText, 0.025), high, highest,
      blend(raised, highest, 0.55), blend(highest, rawAccent, 0.13), blend(raised, rawAccent, 0.13)];
    const bodyInk = legibleInk(rawText, surfaces, MIN_TEXT_CONTRAST, 1, extreme);
    // Hints (78% secondary) sit on page and card surfaces; muted labels, values
    // and placeholders (full secondary) also sit on fields and selected segments.
    const cards = [bg, surface, raised, blend(surface, rawText, 0.025), high];
    const secondary = legibleInk(legibleInk(rawSecondary, surfaces, MIN_TEXT_CONTRAST, 1, bodyInk),
      cards, MIN_TEXT_CONTRAST, SUBTLE_ALPHA, bodyInk);
    // Where even running text at 78% is too faint (sepia), hints had to go past it;
    // shell text then takes the same ink so labels never read lighter than hints.
    const text = contrastRatio(secondary, bg) > contrastRatio(bodyInk, bg) ? secondary : bodyInk;
    const accent = legibleInk(rawAccent, surfaces, MIN_TEXT_CONTRAST, 1, extreme);
    const onAccent = contrastRatio('#ffffff', accent) >= contrastRatio('#000000', accent) ? '#ffffff' : '#000000';
    const danger = legibleInk(dark ? '#e76363' : '#c84141', surfaces, 3, 1, extreme);
    const dangerText = legibleInk(dark ? '#ff9b9b' : '#a82f2f', surfaces, MIN_TEXT_CONTRAST, 1, extreme);
    // Switch tracks, checkbox and field edges: non-text UI needs 3:1 (WCAG 1.4.11).
    const outline = legibleInk(blend(border, text, 0.25), cards, 3.1, 1, text);
    const status = (color) => legibleInk(color, surfaces, MIN_TEXT_CONTRAST, 1, extreme);
    // Legible ink on an arbitrary container: prefer running text, else extremes.
    const inkOn = (container) => contrastRatio(text, container) >= 4.5 ? text
      : (contrastRatio('#ffffff', container) >= contrastRatio('#000000', container) ? '#ffffff' : '#000000');
    const primaryContainer = blend(accent, bg, 0.78);
    const tertiaryContainer = blend(accent, bg, 0.88);
    const errorContainer = blend(danger, bg, 0.85);
    const inverseSurface = dark ? blend(bg, '#ffffff', 0.88) : blend(bg, '#000000', 0.88);
    const inversePrimary = legibleInk(accent, [inverseSurface], MIN_TEXT_CONTRAST, 1, dark ? '#000000' : '#ffffff');
    cachedUiProperties = {
      '--bg-0': bg, '--bg-1': surface, '--bg-2': raised,
      '--panel': surface, '--panel-strong': blend(surface, rawText, 0.025),
      '--panel-2': raised, '--panel-3': high,
      '--line': border, '--line-strong': blend(border, text, 0.25),
      '--text': text, '--text-2': secondary, '--text-3': secondary, '--muted': secondary,
      '--accent': accent, '--accent-2': accent, '--accent-text': accent, '--accent-2-text': accent,
      '--accent-strong': accent,
      '--on-accent': onAccent,
      '--m3-primary': accent, '--m3-on-primary': onAccent,
      '--m3-primary-container': primaryContainer, '--m3-on-primary-container': inkOn(primaryContainer),
      '--m3-secondary-container': raised, '--m3-on-secondary-container': inkOn(raised),
      '--m3-tertiary-container': tertiaryContainer, '--m3-on-tertiary-container': inkOn(tertiaryContainer),
      '--m3-error': danger, '--m3-on-error': inkOn(danger),
      '--m3-error-container': errorContainer, '--m3-on-error-container': inkOn(errorContainer),
      '--m3-surface': bg, '--m3-on-surface': text, '--m3-on-surface-variant': secondary,
      '--m3-surface-container-low': surface, '--m3-surface-container': raised,
      '--m3-surface-container-high': high,
      '--m3-surface-container-highest': highest,
      '--m3-outline': outline, '--m3-outline-variant': border,
      '--m3-inverse-surface': inverseSurface, '--m3-inverse-on-surface': inkOn(inverseSurface),
      '--m3-secondary': secondary, '--m3-on-secondary': inkOn(secondary),
      '--m3-tertiary': accent, '--m3-on-tertiary': onAccent,
      '--m3-surface-variant': highest, '--m3-surface-container-lowest': dark ? blend(bg, '#000000', 0.25) : blend(bg, '#ffffff', 0.6),
      '--m3-inverse-primary': inversePrimary, '--m3-scrim': '#000000', '--m3-shadow': '#000000',
      '--danger-solid': dark ? '#b3261e' : '#ba1a1a', '--on-danger-solid': '#ffffff',
      '--mint': status(dark ? '#32b393' : '#168268'), '--mint-text': status(dark ? '#5ad2b2' : '#106b57'),
      '--danger': danger, '--danger-text': dangerText,
      '--warning': status(dark ? '#e3b341' : '#9a6b00'), '--info': status(dark ? '#6aa8e8' : '#286aa8'),
      '--scrollbar-track': surface, '--scrollbar-thumb': blend(bg, text, 0.5),
      '--scrollbar-thumb-strong': blend(bg, text, 0.65),
      '--overlay-soft': `rgba(${rgb(bg).join(',')},0.9)`,
      '--shadow': `0 12px 34px rgba(0,0,0,${dark ? '0.28' : '0.1'})`,
      'color-scheme': dark ? 'dark' : 'light',
    };
    cachedUiPaletteKey = key;
    setProperties(element, cachedUiProperties);
  }

  function applyTo(element, values) {
    if (!element) return;
    const settings = normalizeSettings(values);
    const colors = palette(settings);
    const bg = settings.reader_background_color;
    element.setAttribute('data-reader-theme', settings.reader_theme);
    const properties = Object.fromEntries(COLOR_VARIABLES.map((key, index) => [key, colors?.[index] || '']));
    properties['--reader-background-image'] = settings.reader_theme === 'custom' && settings.reader_background_image
      ? `linear-gradient(rgba(${rgb(bg).join(',')},0.85),rgba(${rgb(bg).join(',')},0.85)), url("${settings.reader_background_image}")` : '';
    setProperties(element, properties);
    applyUiTo(element, settings);
  }

  async function readBackgroundFile(file) {
    if (!BACKGROUND_MIMES.includes(file?.type)) throw new Error('背景图片仅支持 PNG、JPEG 或 WebP，不支持 SVG');
    if (!file.size || file.size > MAX_BACKGROUND_BYTES) throw new Error('背景图片必须大于 0 且不超过 1 MiB');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dimensions = bytes.length === file.size && rasterDimensions(bytes, file.type);
    if (!dimensions || !validDimensions(...dimensions)) throw new Error('背景图片格式无效或尺寸超过 4096 × 4096');
    const chunks = [];
    for (let index = 0; index < bytes.length; index += 0x8000) {
      chunks.push(String.fromCharCode(...bytes.subarray(index, index + 0x8000)));
    }
    return `data:${file.type};base64,${btoa(chunks.join(''))}`;
  }

  const api = { MAX_BACKGROUND_BYTES, MAX_BACKGROUND_EDGE, BACKGROUND_MIMES, DEFAULT_SETTINGS, PRESETS, UI_VARIABLES, SUBTLE_ALPHA,
    isColor, validDimensions, rasterDimensions, isBackgroundImage, normalizeSettings, contrastRatio, applyTo, applyUiTo, readBackgroundFile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ReaderThemes = api;
})();
