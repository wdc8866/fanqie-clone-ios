// 设置搜索：按设置名称和关键词搜（“段评”“日志”“长条”“阅读历史”），点结果直接跳到那一项并高亮。
// 索引在搜索时从设置页的 DOM 实时生成，新加的设置自动能搜到，界面是什么语言就按什么语言匹配；
// 别名的目标同时按中文原文和当前语言的译文匹配。
// 还有一些常用的叫法和设置名不一样（比如“日志”“书评”“气泡”），放在 ALIASES 里。
(function () {
  'use strict';

  // 关键词 → 要匹配的设置文字（中文原文里的一段）。
  const ALIASES = {
    存储: ['存储管理'],
    空间: ['存储管理', '存储占用'],
    占用: ['存储管理', '存储占用'],
    缓存: ['存储管理', '缓存超过容量时自动清理'],
    清理: ['清理可重建数据', '定时自动清理'],
    storage: ['存储管理'],
    cleanup: ['清理可重建数据', '定时自动清理'],
    日志: ['诊断日志'],
    log: ['诊断日志'],
    logs: ['诊断日志'],
    报错: ['诊断日志'],
    反馈: ['诊断日志'],
    评论: ['段评', '书评'],
    comment: ['段评', '书评'],
    comments: ['段评', '书评'],
    书评: ['书评'],
    气泡: ['段评标记样式'],
    分隔线: ['分隔线'],
    避雷: ['关键词筛选'],
    长条: ['跨话连续长条', '滑到底自动进入下一话'],
    漫画: ['跨话连续长条', '滑到底自动进入下一话'],
    历史: ['阅读历史', '搜索记录'],
    导航栏: ['导航栏显示的入口'],
    底栏: ['导航栏显示的入口'],
    状态栏: ['沉浸式', '状态栏'],
    全屏: ['沉浸式'],
    主题: ['主题', '深色'],
    夜间: ['深色', '主题'],
    字体: ['字体', '字号'],
    封面: ['封面'],
    路径: ['保存位置', '保存目录'],
    文件夹: ['保存位置', '保存目录'],
    备份: ['备份', 'WebDAV'],
    同步: ['WebDAV', '备份'],
    更新: ['检查更新', '更新'],
    听书: ['听书', '朗读'],
    朗读: ['听书', '朗读'],
    语言: ['语言', 'Language'],
    language: ['语言', 'Language'],
    老板键: ['老板键'],
    托盘: ['托盘'],
    // Issue #435：出错自动重试和失败通知。
    重试: ['重试次数', '重试间隔'],
    自动重试: ['重试次数', '重试间隔'],
    retry: ['重试次数', '重试间隔'],
    повтор: ['重试次数', '重试间隔'],
    通知: ['下载失败时弹系统通知'],
    提醒: ['下载失败时弹系统通知'],
    notification: ['下载失败时弹系统通知'],
    notify: ['下载失败时弹系统通知'],
    уведомление: ['下载失败时弹系统通知'],
    失败: ['重试次数', '下载失败时弹系统通知'],
  };
  const ITEM_SELECTOR = [
    '.switch-row',
    'label.field-label',
    'span.field-label',
    '.settings-card-title',
    '.settings-fold-title',
    '.format-toggle-button',
    'button.ghost-button',
    'button.accent-button',
  ].join(',');
  const MAX_RESULTS = 30;

  const t = (text) => (window.FanqieI18n?.t ? window.FanqieI18n.t(text) : text);
  const norm = (text) => String(text || '').toLowerCase().replace(/\s+/g, '');

  function isUsable(element) {
    // 平台不支持而隐藏的设置（hidden）不出现在结果里；收起的折叠和未选中的分类不算隐藏。
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      if (node.hidden && !node.classList.contains('settings-search-skip-hidden')) {
        // 气泡等可选子项会在没开启时 hidden，但还是要能搜到并跳到它的开关。
        return Boolean(node.closest('#settingsCommentStyle'));
      }
    }
    return true;
  }

  function targetOf(element) {
    const hiddenOption = element.closest('#settingsCommentStyle [hidden]');
    if (hiddenOption) {
      // 可选子项还没显示时，跳到控制它的那一项。
      if (hiddenOption.closest('#commentStyleReviewOptions')) return document.getElementById('commentStyleBookReviews')?.closest('.field');
      return document.getElementById('commentStyleMarkerField');
    }
    return element.closest('.field, .switch-row, .settings-fold, .settings-card') || element;
  }

  function buildIndex() {
    const tabs = {};
    document.querySelectorAll('#settingsCategoryTabs .settings-tab').forEach((tab) => {
      tabs[tab.dataset.category] = tab.textContent.trim();
    });
    const items = [];
    const seen = new Set();
    document.querySelectorAll('.settings-card[data-settings-category]').forEach((card) => {
      const category = card.dataset.settingsCategory;
      card.querySelectorAll(ITEM_SELECTOR).forEach((element) => {
        if (!isUsable(element)) return;
        if (element.closest('.settings-search')) return;
        const label = (element.matches('.switch-row') ? element.querySelector('span') : element)?.textContent?.trim();
        if (!label || label.length > 40) return;
        const target = targetOf(element);
        const key = `${label}\u0000${target?.id || ''}`;
        if (!target || seen.has(key)) return;
        seen.add(key);
        const fold = element.closest('details.settings-fold');
        const foldTitle = fold?.querySelector('.settings-fold-title, .settings-card-title')?.textContent?.trim() || '';
        const cardTitle = card.querySelector('.settings-card-title')?.textContent?.trim() || '';
        const hint = target.querySelector?.('.settings-hint')?.textContent?.trim() || '';
        items.push({
          label,
          category,
          path: [tabs[category], foldTitle || (cardTitle !== label ? cardTitle : '')].filter(Boolean),
          haystack: norm(`${label} ${foldTitle} ${cardTitle} ${hint}`),
          labelKey: norm(label),
          target,
        });
      });
    });
    return items;
  }

  function search(query) {
    const q = norm(query);
    if (!q) return [];
    const aliases = Object.entries(ALIASES)
      .filter(([alias]) => norm(alias).includes(q) || q.includes(norm(alias)))
      .flatMap(([, targets]) => targets.flatMap((target) => [norm(target), norm(t(target))]));
    const scored = [];
    for (const item of buildIndex()) {
      let score = 0;
      if (item.labelKey.includes(q)) score = 3;
      else if (aliases.some((alias) => item.labelKey.includes(alias))) score = 2;
      else if (item.haystack.includes(q)) score = 1;
      if (score) scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, MAX_RESULTS).map(({ item }) => item);
  }

  function reveal(item, applyCategory) {
    applyCategory(item.category);
    for (let node = item.target; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    requestAnimationFrame(() => {
      item.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      item.target.classList.remove('settings-search-highlight');
      // 重新触发动画。
      void item.target.offsetWidth;
      item.target.classList.add('settings-search-highlight');
      window.setTimeout(() => item.target.classList.remove('settings-search-highlight'), 2400);
      const focusable = item.target.querySelector?.('input:not([type=hidden]):not([disabled]), select:not([disabled]), button:not([disabled])');
      focusable?.focus({ preventScroll: true });
    });
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function bind({ applyCategory }) {
    const input = document.getElementById('settingsSearchInput');
    const list = document.getElementById('settingsSearchResults');
    const clear = document.getElementById('settingsSearchClear');
    if (!input || !list) return;
    let results = [];
    let active = -1;
    const close = () => {
      list.hidden = true;
      list.innerHTML = '';
      input.setAttribute('aria-expanded', 'false');
      active = -1;
    };
    const paint = () => {
      if (!input.value.trim()) {
        close();
        if (clear) clear.hidden = true;
        return;
      }
      if (clear) clear.hidden = false;
      results = search(input.value);
      input.setAttribute('aria-expanded', 'true');
      list.hidden = false;
      list.innerHTML = results.length
        ? results.map((item, index) => `<li role="option" id="settingsSearchResult${index}" class="settings-search-result${index === active ? ' active' : ''}" data-index="${index}" aria-selected="${index === active}">
            <span class="settings-search-result-label">${escapeHtml(item.label)}</span>
            <span class="settings-search-result-path">${escapeHtml(item.path.join(' → '))}</span>
          </li>`).join('')
        : `<li class="settings-search-empty" role="presentation">${escapeHtml(t('没有找到匹配的设置'))}</li>`;
      if (active >= 0) input.setAttribute('aria-activedescendant', `settingsSearchResult${active}`);
      else input.removeAttribute('aria-activedescendant');
    };
    const choose = (index) => {
      const item = results[index];
      if (!item) return;
      close();
      reveal(item, applyCategory);
    };
    input.addEventListener('input', () => { active = -1; paint(); });
    input.addEventListener('focus', () => { if (input.value.trim()) paint(); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!results.length) return;
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
        paint();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        choose(active >= 0 ? active : 0);
      } else if (event.key === 'Escape') {
        input.value = '';
        paint();
      }
    });
    // pointerdown 先于输入框失焦，手机上点结果不会被收起的键盘吃掉。
    list.addEventListener('pointerdown', (event) => event.preventDefault());
    list.addEventListener('click', (event) => {
      const row = event.target.closest('[data-index]');
      if (row) choose(Number(row.dataset.index));
    });
    clear?.addEventListener('click', () => { input.value = ''; paint(); input.focus(); });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.settings-search')) close();
    });
  }

  window.SettingsSearch = { bind, search, ALIASES };
})();
