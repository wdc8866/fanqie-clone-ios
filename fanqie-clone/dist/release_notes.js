// 更新弹窗里的「版本说明」：从 Release 说明里取出给用户看的那一段，再安全地渲染成排版好的内容。
//
// 以前弹窗把 GitHub Release 的整段正文当纯文本塞进去：去掉几个 Markdown 符号、压成一行、
// 截 260 个字。CI 生成的 Release 正文其实是整张发布页（签名说明、下载表格、常见问题），
// 真正的更新内容在「## 本次修复」小节里，于是弹窗里只看到开头那段签名说明的残骸。
//
// 现在分两步：
// 1. extract：有「本次修复 / 本次更新 / 更新内容」这类小节时只取这一节；正文是 CI 发布页
//    但没有这一节时返回空（不拿签名说明充数）；手写的短说明原样保留。
// 2. render：自己写的轻量 Markdown 渲染，只用 createElement / createTextNode 拼 DOM，
//    从不写 innerHTML，正文里的 HTML 标签只当文字处理或直接丢掉，所以不会有 XSS，
//    也不需要放宽 CSP。只用 Chrome 80 起就有的语法和内置功能。
(function initReleaseNotes(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FanqieReleaseNotes = api;
})(typeof window !== 'undefined' ? window : null, () => {
  // 正文很长时只渲染前面这么多，弹窗里的说明区域本身可以滚动。
  const MAX_LINES = 160;
  const MAX_CHARS = 12000;

  // CI 给 latest.json 填的固定文字，不是更新内容。
  const PLACEHOLDER_PATTERNS = [/^Rust \+ Tauri v2 全平台正式构建/];

  // 「本次修复」这类给用户看的小节标题。
  const SECTION_HEADING = /^(#{1,4})\s*(?:本次(?:更新|修复|改动|变更)|更新(?:内容|说明|日志)|新增与修复|what'?s\s+(?:changed|new)|changelog|release\s+notes)(?:\s|[:：（(]|$)/i;

  // 出现这些标记说明正文是 CI 生成的整张发布页，不是手写的更新说明。
  const RELEASE_PAGE_MARKERS = [
    'fanqie:unsigned-finalizer',
    'fanqie:unsigned-draft',
    '## 下载地址',
    '## 下载与安装',
    '## 平台状态与安装限制',
  ];

  const ALERT_LABELS = {
    NOTE: '说明',
    TIP: '提示',
    IMPORTANT: '重要',
    WARNING: '注意',
    CAUTION: '注意',
  };

  function normalize(value) {
    return String(value == null ? '' : value).replace(/\r\n?/g, '\n');
  }

  function headingLevel(line) {
    const match = /^(#{1,6})\s/.exec(line);
    return match ? match[1].length : 0;
  }

  function isRule(line) {
    return /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line);
  }

  // 去掉 GitHub 的提示块（> [!IMPORTANT] …）：Release 里的这类块是每版都有的固定提醒
  // （比如旧便携版迁移），不是这次的更新内容。
  function dropAlertBlocks(lines) {
    const out = [];
    let skipping = false;
    for (const line of lines) {
      if (/^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(line)) {
        skipping = true;
        continue;
      }
      if (skipping && /^\s*>/.test(line)) continue;
      skipping = false;
      out.push(line);
    }
    return out;
  }

  function trimBlankEdges(lines) {
    let start = 0;
    let end = lines.length;
    while (start < end && !lines[start].trim()) start += 1;
    while (end > start && !lines[end - 1].trim()) end -= 1;
    return lines.slice(start, end);
  }

  function isPlaceholder(text) {
    return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(text));
  }

  function looksLikeReleasePage(text) {
    return RELEASE_PAGE_MARKERS.some((marker) => text.indexOf(marker) >= 0);
  }

  // 从 Release 正文里取出给用户看的更新内容，取不到时返回空字符串。
  function extract(value) {
    const raw = normalize(value);
    const releasePage = looksLikeReleasePage(raw);
    const text = raw.replace(/<!--[\s\S]*?-->/g, '').trim();
    if (!text || isPlaceholder(text)) return '';
    const lines = text.split('\n');
    let start = -1;
    let level = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const match = SECTION_HEADING.exec(lines[index].trim());
      if (match) {
        start = index + 1;
        level = match[1].length;
        break;
      }
    }
    if (start < 0) return releasePage ? '' : limit(text);
    const section = [];
    let inFence = false;
    for (let index = start; index < lines.length; index += 1) {
      const line = lines[index];
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (!inFence) {
        const lineLevel = headingLevel(line.trim());
        if (lineLevel && lineLevel <= level) break;
        if (isRule(line) || /^\s*<details\b/i.test(line)) break;
      }
      section.push(line);
    }
    return limit(trimBlankEdges(dropAlertBlocks(section)).join('\n'));
  }

  function limit(text) {
    let out = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
    const lines = out.split('\n');
    if (lines.length > MAX_LINES) out = lines.slice(0, MAX_LINES).join('\n');
    return out === text ? text : `${out.replace(/\s+$/, '')}\n…`;
  }

  // 纯文本版本：给不支持 DOM 的地方（以及 aria 描述）用。
  function toPlainText(value) {
    return extract(value)
      .split('\n')
      .map((line) => stripInline(line.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')))
      .filter((line) => line.trim() && !/^\s*\|?\s*:?-{3,}/.test(line))
      .join('\n');
  }

  function stripInline(text) {
    const parts = [];
    walkInline(text, {
      text: (value) => parts.push(value),
      code: (value) => parts.push(value),
      wrap: (_kind, inner) => parts.push(stripInline(inner)),
    });
    return parts.join('');
  }

  // 行内语法：`代码`、**粗体**、__粗体__、*斜体*、~~删除线~~、[文字](链接)、![图](链接)、
  // <https://…>，以及要丢掉的 HTML 标签。链接只保留文字，不生成可点的地址。
  const INLINE = /(`+)([^`][\s\S]*?)\1|!\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\([^)]*\)|<(https?:\/\/[^>\s]+)>|\*\*(?=\S)([\s\S]+?)\*\*|__(?=\S)([\s\S]+?)__|~~(?=\S)([\s\S]+?)~~|\*(?=[^\s*])([^*]+?)\*|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;

  function unescapeText(text) {
    return text.replace(/\\([\\`*_{}\[\]()#+\-.!|>~<])/g, '$1');
  }

  function walkInline(text, visitor) {
    const source = String(text || '');
    INLINE.lastIndex = 0;
    const matches = [];
    let match = INLINE.exec(source);
    while (match) {
      matches.push(match);
      if (match[0].length === 0) INLINE.lastIndex += 1;
      match = INLINE.exec(source);
    }
    let cursor = 0;
    for (const item of matches) {
      if (item.index < cursor) continue;
      // 前面是反斜杠的符号按原样显示。
      if (item.index > 0 && source[item.index - 1] === '\\') continue;
      if (item.index > cursor) visitor.text(unescapeText(source.slice(cursor, item.index)));
      if (item[1] !== undefined) visitor.code(item[2].trim() ? item[2].replace(/^ (.*) $/, '$1') : item[2]);
      else if (item[3] !== undefined) { if (item[3].trim()) visitor.text(item[3]); }
      else if (item[4] !== undefined) visitor.wrap('link', item[4]);
      else if (item[5] !== undefined) visitor.text(item[5]);
      else if (item[6] !== undefined) visitor.wrap('strong', item[6]);
      else if (item[7] !== undefined) visitor.wrap('strong', item[7]);
      else if (item[8] !== undefined) visitor.wrap('del', item[8]);
      else if (item[9] !== undefined) visitor.wrap('em', item[9]);
      else if (/^<br\s*\/?>$/i.test(item[0])) visitor.text('\n');
      // 其余 HTML 标签直接丢掉，只留它包着的文字。
      cursor = item.index + item[0].length;
    }
    if (cursor < source.length) visitor.text(unescapeText(source.slice(cursor)));
  }

  function appendInline(doc, parent, text) {
    walkInline(text, {
      text: (value) => {
        const pieces = value.split('\n');
        pieces.forEach((piece, index) => {
          if (index > 0) parent.appendChild(doc.createElement('br'));
          if (piece) parent.appendChild(doc.createTextNode(piece));
        });
      },
      code: (value) => {
        const node = doc.createElement('code');
        node.textContent = value;
        parent.appendChild(node);
      },
      wrap: (kind, inner) => {
        const tag = kind === 'link' ? 'span' : kind;
        const node = doc.createElement(tag);
        if (kind === 'link') node.className = 'release-notes-link';
        appendInline(doc, node, inner);
        parent.appendChild(node);
      },
    });
  }

  const LIST_ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;

  function tableCells(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
  }

  function isTableSeparator(line) {
    return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
  }

  // 把 Markdown 渲染成 DocumentFragment。doc 是 document（测试里可以传假的）。
  function render(doc, markdown) {
    const fragment = doc.createDocumentFragment();
    const lines = normalize(markdown).split('\n');
    let paragraph = null;
    let listStack = [];

    const closeParagraph = () => { paragraph = null; };
    const closeLists = () => { listStack = []; };

    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      const trimmed = line.trim();

      if (!trimmed) {
        closeParagraph();
        // 列表项之间的空行不打断列表。
        const next = lines.slice(index + 1).find((value) => value.trim());
        if (!next || !LIST_ITEM.test(next)) closeLists();
        index += 1;
        continue;
      }

      const fence = /^\s*(```|~~~)/.exec(line);
      if (fence) {
        closeParagraph();
        closeLists();
        const code = [];
        index += 1;
        while (index < lines.length && lines[index].trim().indexOf(fence[1]) !== 0) {
          code.push(lines[index]);
          index += 1;
        }
        index += 1;
        const pre = doc.createElement('pre');
        pre.textContent = code.join('\n');
        fragment.appendChild(pre);
        continue;
      }

      const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(trimmed);
      if (heading) {
        closeParagraph();
        closeLists();
        const node = doc.createElement('div');
        node.className = 'release-notes-heading';
        appendInline(doc, node, heading[2]);
        fragment.appendChild(node);
        index += 1;
        continue;
      }

      if (isRule(line)) {
        closeParagraph();
        closeLists();
        index += 1;
        continue;
      }

      if (/^\s*>/.test(line)) {
        closeParagraph();
        closeLists();
        const quoted = [];
        while (index < lines.length && /^\s*>/.test(lines[index])) {
          quoted.push(lines[index].replace(/^\s*>\s?/, ''));
          index += 1;
        }
        const node = doc.createElement('div');
        node.className = 'release-notes-quote';
        const alert = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(quoted[0] || '');
        if (alert) {
          quoted.shift();
          const label = doc.createElement('strong');
          label.textContent = ALERT_LABELS[alert[1].toUpperCase()];
          node.appendChild(label);
          if (quoted.length) node.appendChild(doc.createElement('br'));
        }
        appendInline(doc, node, quoted.join('\n').trim());
        fragment.appendChild(node);
        continue;
      }

      // 表格：每行渲染成一段「单元格 · 单元格」，表头加粗，分隔行跳过。
      if (/^\s*\|/.test(line) && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
        closeParagraph();
        closeLists();
        const node = doc.createElement('div');
        node.className = 'release-notes-table';
        const header = doc.createElement('strong');
        appendInline(doc, header, tableCells(line).join(' · '));
        node.appendChild(header);
        index += 2;
        while (index < lines.length && /^\s*\|/.test(lines[index])) {
          node.appendChild(doc.createElement('br'));
          appendInline(doc, node, tableCells(lines[index]).join(' · '));
          index += 1;
        }
        fragment.appendChild(node);
        continue;
      }

      const item = LIST_ITEM.exec(line);
      if (item) {
        closeParagraph();
        const indent = item[1].replace(/\t/g, '    ').length;
        const ordered = /\d/.test(item[2]);
        while (listStack.length && indent < listStack[listStack.length - 1].indent) listStack.pop();
        let current = listStack[listStack.length - 1];
        if (!current || indent > current.indent + 1) {
          const list = doc.createElement(ordered ? 'ol' : 'ul');
          if (current && current.lastItem) current.lastItem.appendChild(list);
          else fragment.appendChild(list);
          current = { list, indent, lastItem: null };
          listStack.push(current);
        }
        const li = doc.createElement('li');
        appendInline(doc, li, item[3].replace(/^\[[ xX]\]\s+/, ''));
        current.list.appendChild(li);
        current.lastItem = li;
        index += 1;
        continue;
      }

      // 列表项的续行（缩进的普通文字）接在上一项后面。
      if (listStack.length && /^\s{2,}\S/.test(line)) {
        const last = listStack[listStack.length - 1].lastItem;
        if (last) {
          last.appendChild(doc.createElement('br'));
          appendInline(doc, last, trimmed);
          index += 1;
          continue;
        }
      }

      closeLists();
      if (!paragraph) {
        paragraph = doc.createElement('p');
        fragment.appendChild(paragraph);
      } else {
        paragraph.appendChild(doc.createElement('br'));
      }
      appendInline(doc, paragraph, trimmed);
      index += 1;
    }
    return fragment;
  }

  // 把 Release 正文里的更新内容渲染进 container。返回是否有内容可显示。
  function renderInto(container, value) {
    if (!container) return false;
    const doc = container.ownerDocument;
    while (container.firstChild) container.removeChild(container.firstChild);
    const notes = extract(value);
    if (!notes) return false;
    container.appendChild(render(doc, notes));
    return Boolean(container.firstChild);
  }

  return {
    MAX_LINES,
    MAX_CHARS,
    extract,
    toPlainText,
    render,
    renderInto,
  };
});
