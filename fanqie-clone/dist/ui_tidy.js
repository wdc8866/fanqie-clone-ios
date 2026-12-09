/*
 * 界面整理（2026-11，统一规范）：长说明默认折成一行。
 *
 * 设置和各弹窗里的 .settings-hint 有很多两三行以上的说明，一页看下来全是字。
 * 这里把超过一行的说明收成一行（末尾省略号 + 展开箭头），点一下或按回车展开全文，
 * 再点收起。只改显示，不改文字、不删说明；警告、状态、空状态和带输入框的提示不折。
 * 动态改写的提示（日志位置、备份状态等）由 MutationObserver 重新判断。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) api.start(root);
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const HINT_SELECTOR = '.settings-hint';
  // 这些提示要一眼看到，不折叠。
  const KEEP_OPEN_SELECTOR = [
    '.oc-empty',
    '.settings-conflict-hint',
    '.reader-theme-warning',
    '.boss-key-status',
    '.bookshelf-status-hint',
    '.error-text',
    '.warning-text',
    '[role="alert"]',
    '[aria-live]',
    '[data-no-fold]',
    'details',
    'summary',
    'label',
  ].join(',');
  const INTERACTIVE_SELECTOR = 'input, select, textarea, button, br, ul, ol, table, details';
  // 按显示宽度算：汉字记 1，拉丁字母、数字和空格记 0.55。超过这个宽度就折。
  const FOLD_WEIGHT = 30;
  const FOLD_CLASS = 'ds-fold-hint';
  const OPEN_CLASS = 'is-open';

  function textWeight(text) {
    let weight = 0;
    for (const ch of String(text || '').replace(/\s+/g, ' ').trim()) {
      weight += ch.charCodeAt(0) > 0x2e7f ? 1 : 0.55;
    }
    return weight;
  }

  /** 这条提示要不要折：够长、是块级、不是警告或状态、里面没有输入控件。 */
  function shouldFold(element, getStyle) {
    if (!element || !element.matches || !element.matches(HINT_SELECTOR)) return false;
    if (element.matches(KEEP_OPEN_SELECTOR)) return false;
    if (element.closest('summary, .settings-search-results')) return false;
    if (element.querySelector(INTERACTIVE_SELECTOR)) return false;
    if (textWeight(element.textContent) <= FOLD_WEIGHT) return false;
    const display = getStyle ? getStyle(element).display : 'block';
    return display !== 'inline' && display !== 'contents';
  }

  function setOpen(element, open) {
    element.classList.toggle(OPEN_CLASS, open);
    element.setAttribute('aria-expanded', String(open));
  }

  function applyFold(element, fold) {
    const folded = element.classList.contains(FOLD_CLASS);
    if (fold === folded) return;
    if (fold) {
      element.classList.add(FOLD_CLASS);
      if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '0');
      if (!element.querySelector('a')) element.setAttribute('role', 'button');
      element.dataset.foldHint = '1';
      setOpen(element, false);
    } else {
      element.classList.remove(FOLD_CLASS, OPEN_CLASS);
      element.removeAttribute('aria-expanded');
      if (element.dataset.foldHint) {
        element.removeAttribute('tabindex');
        element.removeAttribute('role');
        delete element.dataset.foldHint;
      }
    }
  }

  // 已经判断过、文字也没变的提示不再重算，阅读器翻页时不额外触发样式计算。
  const seen = typeof WeakMap === 'function' ? new WeakMap() : null;

  function scan(doc, getStyle) {
    const hints = doc.querySelectorAll(HINT_SELECTOR);
    for (const element of hints) {
      const text = element.textContent;
      if (seen && seen.get(element) === text) continue;
      applyFold(element, shouldFold(element, getStyle));
      if (seen) seen.set(element, text);
    }
    return hints.length;
  }

  function toggleFromEvent(event) {
    const target = event.target;
    if (!target || !target.closest) return;
    const hint = target.closest(`.${FOLD_CLASS}`);
    if (!hint) return;
    // 说明里的链接照常打开，不顺带展开或收起。
    if (target.closest('a')) return;
    if (event.type === 'keydown') {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
    } else {
      // 用户在选文字时不当作点击。
      const selection = hint.ownerDocument.defaultView?.getSelection?.();
      if (selection && String(selection).length && hint.contains(selection.anchorNode)) return;
    }
    setOpen(hint, !hint.classList.contains(OPEN_CLASS));
  }

  function start(win) {
    const doc = win.document;
    const getStyle = (element) => win.getComputedStyle(element);
    let timer = 0;
    const run = () => {
      timer = 0;
      // 熄屏或切后台时不做（#495 熄屏听书不重画界面），回来再补一次。
      if (doc.hidden) return;
      try { scan(doc, getStyle); } catch (_) { /* 只影响显示，出错就保持原样 */ }
    };
    const schedule = () => {
      if (!timer) timer = win.setTimeout(run, 120);
    };
    const boot = () => {
      run();
      doc.addEventListener('click', toggleFromEvent);
      doc.addEventListener('keydown', toggleFromEvent);
      doc.addEventListener('visibilitychange', schedule);
      if (typeof win.MutationObserver === 'function' && doc.body) {
        new win.MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, characterData: true });
      }
    };
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }

  return { start, _internals: { textWeight, shouldFold, scan, applyFold, FOLD_WEIGHT, FOLD_CLASS } };
});
