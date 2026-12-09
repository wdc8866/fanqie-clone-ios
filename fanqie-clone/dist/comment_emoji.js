// Comment emoji rendering (issue #300).
// Original app behavior (fanqie.apk v7.2.5.32, com.dragon.read):
// - Built-in table: assets/emoji_config.json {id -> code}, 53 entries, loaded by
//   EmojiDataManager.initEmojiMapData into ConcurrentHashMap<code, EmojiData>.
// - Render regex: /\[[A-Z\u4e00-\u9fa5]+\]/ -> ImageSpan; unknown codes stay raw.
// - Codes outside the 53 (e.g. [坏笑]) come from GET
//   /reading/ugc/comment/emoticon/ (CDN web_url/dynamic_url), not the local table.
// Full 53-entry table below, verbatim from assets/emoji_config.json.
// GLYPH maps each code to the nearest Unicode stand-in glyph. The APK's exact
// PNGs live in resguard'd drawables / Gecko packs and cannot ship here, so
// meme codes without a Unicode equivalent (null) keep the text pill.
(() => {
  const GLYPH = Object.freeze({
    '[微笑]': '🙂', '[偷笑]': '🤭', '[笑]': '😄', '[什么]': '😯',
    '[害羞]': '😊', '[爱慕]': '😍', '[飞吻]': '😘', '[奸笑]': '😏',
    '[尬笑]': '😅', '[思考]': '🤔', '[撇嘴]': '😒', '[做鬼脸]': '😜',
    '[酷]': '😎', '[翻白眼]': '🙄', '[惊呆]': '😳', '[震惊]': '😱',
    '[送心]': '💝', '[委屈]': '😔', '[快哭了]': '😭', '[笑哭]': '😂',
    '[哭]': '😢', '[大笑]': '🤣', '[舔屏]': '🤤', '[怒]': '😠',
    '[捂脸]': '🤦', '[吐]': '🤮', '[恐惧]': '😨', '[抓狂]': '🤯',
    '[敬礼]': '🫡', '[石化]': '🗿', '[OK]': '👌', '[赞]': '👍',
    '[爱心]': '❤️', '[伤心]': '💔', '[KISS]': '💋', '[懂了]': '💡',
    '[探究]': '🔍', '[重拳出击]': '👊', '[吃瓜]': '🍉', '[盯]': '👀',
    '[你细品]': '🧐', '[赶稿中]': '✍️', '[注意]': '⚠️', '[饱了]': '😋',
    '[码住]': '📌', '[学会了]': '🎓', '[顶帖]': '⬆️', '[求爆更]': '📢',
    '[求关注]': '➕', '[我也强推]': '🔥', '[雀食神作]': null, '[已种草]': '🌱',
    '[书架加一]': '📚',
  });
  // Keep the id->code table name for compatibility; values are glyphs or null.
  const MAP = GLYPH;

  const CODE_PATTERN = /\[[A-Z\u4e00-\u9fa5]+\]/g;

  // Server pack (GET /reading/ugc/comment/emoticon/): image_name -> CDN url.
  // image_name may arrive with or without brackets; both spellings are indexed.
  let serverMap = Object.create(null);

  function setServerMap(entries) {
    const next = Object.create(null);
    for (const entry of Array.isArray(entries) ? entries : []) {
      const name = String(entry && (entry.image_name || entry.name || '')).trim();
      const url = String(entry && (entry.dynamic_url || entry.web_url || '')).trim();
      if (!name || !url || !/^https?:\/\//.test(url)) continue;
      next[name] = url;
      const bare = name.replace(/^\[|\]$/g, '');
      if (bare && bare !== name) next[bare] = url;
      if (bare && !name.startsWith('[')) next[`[${bare}]`] = url;
    }
    serverMap = next;
    return serverMap;
  }

  function serverUrlFor(code) {
    if (serverMap[code]) return serverMap[code];
    const bare = String(code).replace(/^\[|\]$/g, '');
    return serverMap[bare] || '';
  }

  function render(text, escapeHtml, server) {
    const escape = typeof escapeHtml === 'function'
      ? escapeHtml
      : (value) => String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    const lookup = (code) => {
      if (server && typeof server === 'object') {
        if (server[code]) return server[code];
        const bare = String(code).replace(/^\[|\]$/g, '');
        if (server[bare]) return server[bare];
      }
      return serverUrlFor(code);
    };
    return escape(text).replace(CODE_PATTERN, (code) => {
      const url = lookup(code);
      if (url) {
        return `<img class="comment-emoticon" src="${escape(url)}" alt="${escape(code)}" loading="lazy" referrerpolicy="no-referrer">`;
      }
      if (Object.hasOwn(GLYPH, code)) {
        const glyph = GLYPH[code];
        if (glyph) {
          return `<span class="comment-glyph" title="${escape(code)}" aria-label="${escape(code)}">${escape(glyph)}</span>`;
        }
        return `<span class="comment-emoji" title="${escape(code)}">${escape(code)}</span>`;
      }
      return code;
    });
  }

  const api = { MAP, GLYPH, CODE_PATTERN, render, setServerMap, serverUrlFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.CommentEmojis = api;
})();
