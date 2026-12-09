// 正文替换规则：普通文本或正则，按顺序处理每一段正文，默认关闭。
// 替换只在段内进行、替换结果不允许带换行，所以段落序号（阅读位置、段评、划线）不会错位。
// 思路参考 fqapp 的替换引擎（按段处理、规则数量和长度上限），代码从头写。
// 默认在本机处理（下面这套引擎）；打开“交给后端处理”后改由 Rust 层处理，见文件后半部分。
(() => {
  const STORAGE_KEY = 'fanqie.reader.replace';
  const MAX_RULES = 50;
  const MAX_PATTERN = 512;
  const MAX_REPLACEMENT = 512;
  // 一条规则在一段上耗时超过这个毫秒数，本次运行里就停用它，免得每章都卡。
  const SLOW_RULE_MS = 50;

  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 嵌套重复（如 (a+)+、(\w*)*）在不匹配时会指数级回溯，浏览器里的正则没法中途打断，直接拒绝。
  function hasNestedQuantifier(pattern) {
    return /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d*,?\d*\})/.test(pattern);
  }

  function validateRule(input) {
    const rule = input && typeof input === 'object' ? input : {};
    const pattern = typeof rule.pattern === 'string' ? rule.pattern : '';
    const replacement = typeof rule.replacement === 'string' ? rule.replacement : '';
    if (!pattern) return { ok: false, error: '查找内容不能为空' };
    if (pattern.length > MAX_PATTERN || replacement.length > MAX_REPLACEMENT) return { ok: false, error: '内容太长' };
    if (/[\r\n]/.test(replacement)) return { ok: false, error: '替换为不能包含换行' };
    if (rule.regex) {
      let compiled;
      try { compiled = new RegExp(pattern, rule.ignore_case ? 'giu' : 'gu'); } catch (_) { return { ok: false, error: '正则表达式有误' }; }
      if (hasNestedQuantifier(pattern)) return { ok: false, error: '正则里有嵌套重复，可能卡住' };
      compiled.lastIndex = 0;
      if (compiled.test('')) return { ok: false, error: '正则会匹配空内容' };
    }
    return { ok: true, error: '' };
  }

  function normalizeRule(input, index) {
    const rule = input && typeof input === 'object' ? input : {};
    return {
      id: typeof rule.id === 'string' && rule.id ? rule.id.slice(0, 64) : `r${Date.now().toString(36)}${index}`,
      name: typeof rule.name === 'string' ? rule.name.slice(0, 80) : '',
      pattern: typeof rule.pattern === 'string' ? rule.pattern : '',
      replacement: typeof rule.replacement === 'string' ? rule.replacement : '',
      regex: rule.regex === true,
      ignore_case: rule.ignore_case === true,
      enabled: rule.enabled !== false,
    };
  }

  function normalizeConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const rules = (Array.isArray(source.rules) ? source.rules : [])
      .map(normalizeRule)
      .filter((rule) => validateRule(rule).ok)
      .slice(0, MAX_RULES);
    return { enabled: source.enabled === true, rules };
  }

  // 把规则编译成可以重复使用的替换器列表；无效或停用的规则直接跳过。
  function compileRules(rules) {
    const compiled = [];
    for (const rule of Array.isArray(rules) ? rules : []) {
      if (!rule || rule.enabled === false || !validateRule(rule).ok) continue;
      const flags = rule.ignore_case ? 'giu' : 'gu';
      if (rule.regex) {
        compiled.push({ id: rule.id, regex: new RegExp(rule.pattern, flags), replacement: rule.replacement, literal: false });
      } else {
        compiled.push({ id: rule.id, regex: new RegExp(escapeRegExp(rule.pattern), flags), replacement: rule.replacement, literal: true });
      }
    }
    return compiled;
  }

  // 纯函数：按顺序把规则应用到一段文字上。普通文本里的 $ 原样保留，正则可以用 $1 引用分组。
  // 替换结果里的换行会被换成空格（正则分组可能引入换行），段落结构保持不变。
  function applyRules(text, rules, options) {
    if (typeof text !== 'string' || !text) return typeof text === 'string' ? text : '';
    const compiled = Array.isArray(rules) && rules.length && rules[0] && rules[0].regex instanceof RegExp ? rules : compileRules(rules);
    const now = options?.now || (() => Date.now());
    const onSlow = options?.onSlow;
    let result = text;
    for (const rule of compiled) {
      if (options?.skip?.has?.(rule.id)) continue;
      const started = now();
      rule.regex.lastIndex = 0;
      result = rule.literal
        ? result.replace(rule.regex, () => rule.replacement)
        : result.replace(rule.regex, rule.replacement);
      if (onSlow && now() - started > SLOW_RULE_MS) onSlow(rule.id);
    }
    return result.replace(/[\r\n]+/g, ' ');
  }

  function load(storage) {
    try { return normalizeConfig(JSON.parse(storage?.getItem(STORAGE_KEY) || 'null')); } catch (_) { return normalizeConfig(null); }
  }

  function save(storage, config) {
    const clean = normalizeConfig(config);
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  function moveRule(rules, id, delta) {
    const list = Array.isArray(rules) ? rules.slice() : [];
    const from = list.findIndex((rule) => rule.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return list;
    const [rule] = list.splice(from, 1);
    list.splice(to, 0, rule);
    return list;
  }

  // ---- “交给后端处理”（默认关闭） ------------------------------------------------
  // 打开后规则存在 Rust 层（src-tauri/src/backend/replace.rs），由后端在返回章节时替换，
  // 还可以在导出 TXT/EPUB 和命令行下载时应用；前端这时不再替换第二遍。
  // 关闭时就是上面这套本机引擎，和以前完全一样。
  // “规则放后端、导出也能用”参考 Legado 的替换净化（只学思路）。
  // 打开时本机规则改存到这个键备份，启动时还没读到后端设置也不会在前端再替换一遍。
  const MIGRATED_KEY = 'fanqie.reader.replace.migrated';

  // 后端保留下来但停用的无效规则（例如用了后端不支持的正则）带着原因。
  function normalizeBackendRule(input, index) {
    const rule = normalizeRule(input, index);
    if (input && typeof input === 'object' && input.error) {
      rule.error = String(input.error);
      rule.enabled = false;
    }
    return rule;
  }

  function normalizeBackendConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const rules = (Array.isArray(source.rules) ? source.rules : [])
      .filter((rule) => rule && typeof rule.pattern === 'string' && rule.pattern)
      .slice(0, MAX_RULES)
      .map(normalizeBackendRule);
    return {
      use_backend: source.use_backend === true,
      enabled: source.enabled === true,
      apply_on_export: source.apply_on_export === true,
      rules,
    };
  }

  // 把后端的规则写回本机格式：后端因为不支持而停用的规则，在本机引擎里重新启用。
  function backendToLocal(config) {
    const source = normalizeBackendConfig(config);
    return normalizeConfig({
      enabled: source.enabled,
      rules: source.rules.map(({ error, ...rule }) => (error ? { ...rule, enabled: true } : rule)),
    });
  }

  // 当前生效的规则。`call(command, payload)` 在浏览器里就是 app.js 的 api()，测试里可以换成假的。
  function createController({ call, storage, onChange, onError, onSlow } = {}) {
    let local = load(storage);
    let compiled = compileRules(local.rules);
    const slow = new Set();
    let backend = normalizeBackendConfig(null);
    let pending = Promise.resolve();
    const setLocal = (next) => {
      local = save(storage, next);
      compiled = compileRules(local.rules);
      slow.clear();
    };
    const acceptBackend = (result) => { backend = normalizeBackendConfig(result?.config); };
    const reloadBackend = async () => {
      try { acceptBackend(await call('reader_replace_get', {})); } catch (_) {}
    };
    const queue = (job) => {
      pending = pending.then(job, job);
      return pending;
    };
    const controller = {
      backendEnabled: () => backend.use_backend,
      config() {
        if (backend.use_backend) return backend;
        return { use_backend: false, enabled: local.enabled, apply_on_export: false, rules: local.rules };
      },
      async refresh() {
        acceptBackend(await call('reader_replace_get', {}));
        onChange?.(controller.config());
        return controller.config();
      },
      // 关闭“交给后端处理”时存在本机；打开时先改副本让界面立刻响应，再按顺序交给后端保存。
      setConfig(next) {
        if (!backend.use_backend) {
          setLocal(next);
          onChange?.(controller.config());
          return Promise.resolve(controller.config());
        }
        backend = normalizeBackendConfig({ ...next, use_backend: true });
        const snapshot = backend;
        onChange?.(controller.config());
        return queue(async () => {
          try {
            acceptBackend(await call('reader_replace_save', { config: snapshot }));
          } catch (error) {
            onError?.(error);
            await reloadBackend();
          }
          onChange?.(controller.config());
          return controller.config();
        });
      },
      // 打开：把本机规则交给后端，导出时也应用仍然是关着的。关闭：把后端的规则写回本机，后端停手。
      setBackendEnabled(on) {
        const want = on === true;
        return queue(async () => {
          if (want === backend.use_backend) return controller.config();
          try {
            if (want) {
              const config = { use_backend: true, enabled: local.enabled, apply_on_export: false, rules: local.rules };
              acceptBackend(await call('reader_replace_save', { config }));
              try {
                const raw = storage?.getItem(STORAGE_KEY);
                if (raw) storage.setItem(MIGRATED_KEY, raw);
                storage?.removeItem(STORAGE_KEY);
              } catch (_) {}
              local = normalizeConfig(null);
              compiled = [];
              slow.clear();
            } else {
              // 先写回本机再让后端停手：中途失败时后端还开着，前端不会重复替换。
              setLocal(backendToLocal(backend));
              acceptBackend(await call('reader_replace_save', { config: { ...backend, use_backend: false } }));
            }
          } catch (error) {
            onError?.(error);
            await reloadBackend();
          }
          onChange?.(controller.config());
          return controller.config();
        });
      },
      // 阅读器渲染段落时调用。交给后端时章节正文已经替换过，这里原样返回；
      // 否则开关关闭或没有规则时也原样返回。
      applyActive(text) {
        if (backend.use_backend || !local.enabled || !compiled.length) return text;
        return applyRules(text, compiled, {
          skip: slow,
          onSlow(id) {
            if (slow.has(id)) return;
            slow.add(id);
            onSlow?.(id);
          },
        });
      },
      async preview(rules, text) {
        const sample = String(text ?? '');
        if (!backend.use_backend) return { output: applyRules(sample, rules || []), errors: [] };
        const result = await call('reader_replace_preview', { rules: (rules || []).map(normalizeBackendRule), text: sample });
        return { output: String(result?.output ?? ''), errors: Array.isArray(result?.errors) ? result.errors : [] };
      },
    };
    return controller;
  }

  const I18N = Object.freeze({
    '正文替换': ['Text replacement', 'Замена текста'],
    '启用正文替换': ['Enable text replacement', 'Включить замену текста'],
    '按顺序在本机处理每一段正文，不改动已下载的文件。修改后重新打开章节生效。': ['Rules run in order on each paragraph on this device; downloaded files are not changed. Changes apply when a chapter is opened again.', 'Правила применяются по порядку к каждому абзацу на этом устройстве; скачанные файлы не меняются. Изменения действуют при повторном открытии главы.'],
    '交给后端处理（可用于导出和命令行下载）': ['Process on the backend (also usable for exports and CLI downloads)', 'Обрабатывать на серверной части (можно и для экспорта и загрузок через CLI)'],
    '导出时也应用（TXT、EPUB 和命令行下载）': ['Also apply when exporting (TXT, EPUB and CLI downloads)', 'Применять и при экспорте (TXT, EPUB и загрузки через CLI)'],
    '打开后规则由后端处理，部分正则写法（前后查找、反向引用）会被停用。': ['When on, the backend runs the rules; some regex syntax (look-around, backreferences) is disabled.', 'Когда включено, правила выполняет серверная часть; часть синтаксиса (просмотр вперёд/назад, обратные ссылки) отключается.'],
    '查找': ['Find', 'Найти'],
    '替换为': ['Replace with', 'Заменить на'],
    '正则': ['Regex', 'Рег. выражение'],
    '忽略大小写': ['Ignore case', 'Без учёта регистра'],
    '添加规则': ['Add rule', 'Добавить правило'],
    '上移': ['Move up', 'Выше'],
    '下移': ['Move down', 'Ниже'],
    '删除': ['Delete', 'Удалить'],
    '启用': ['Enabled', 'Включено'],
    '还没有规则': ['No rules yet', 'Правил пока нет'],
    '试一试': ['Try it', 'Проверить'],
    '输入一段文字查看替换结果': ['Type some text to preview', 'Введите текст для проверки'],
    '查找内容不能为空': ['Find text cannot be empty', 'Строка поиска не может быть пустой'],
    '内容太长': ['Text is too long', 'Слишком длинный текст'],
    '替换为不能包含换行': ['Replacement cannot contain line breaks', 'Замена не может содержать переносы строк'],
    '正则表达式有误': ['Invalid regular expression', 'Неверное регулярное выражение'],
    '正则表达式太复杂': ['The regular expression is too complex', 'Регулярное выражение слишком сложное'],
    '正则用了不支持的写法（前后查找或反向引用）': ['The regex uses unsupported syntax (look-around or backreferences)', 'Выражение использует неподдерживаемый синтаксис (просмотр вперёд/назад или обратные ссылки)'],
    '正则里有嵌套重复，可能卡住': ['Nested repetition in the regex could hang', 'Вложенные повторы в выражении могут зависнуть'],
    '正则会匹配空内容': ['The regex matches empty text', 'Выражение совпадает с пустым текстом'],
    '规则已达上限': ['Rule limit reached', 'Достигнут предел правил'],
    '一条替换规则太慢，已暂时停用': ['A replacement rule was too slow and has been paused', 'Правило замены работало слишком медленно и приостановлено'],
    '替换规则保存失败': ['Could not save replacement rules', 'Не удалось сохранить правила замены'],
    '这条规则已停用：': ['This rule is disabled: ', 'Правило отключено: '],
  });

  const api = {
    STORAGE_KEY, MIGRATED_KEY, MAX_RULES, MAX_PATTERN, MAX_REPLACEMENT, SLOW_RULE_MS, I18N,
    escapeRegExp, hasNestedQuantifier, validateRule, normalizeRule, normalizeConfig, compileRules, applyRules, load, save, moveRule,
    normalizeBackendRule, normalizeBackendConfig, backendToLocal, createController,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    window.FanqieI18n?.extend?.(I18N);
    const t = (text) => (window.FanqieI18n?.t || ((s) => s))(text);
    const toast = (text, type) => { if (typeof window.showToast === 'function') window.showToast(t(text), type); };
    let storage = null;
    try { storage = window.localStorage; } catch (_) {}
    const listeners = new Set();
    const controller = createController({
      call: (command, payload) => window.api(command, payload),
      storage,
      onChange(config) {
        // 已经取过的章节可能是后端按旧规则替换的，清掉缓存，重新打开章节时按新规则取。
        try { if (typeof state !== 'undefined' && state?.reader) state.reader.chapterCache = {}; } catch (_) {}
        listeners.forEach((listener) => { try { listener(config); } catch (_) {} });
      },
      onError() { toast('替换规则保存失败', 'error'); },
      onSlow() { toast('一条替换规则太慢，已暂时停用', 'warning'); },
    });
    Object.assign(api, controller);
    api.subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
    // 交给后端时，后端返回的章节里带着本次新停用的慢规则。
    api.notePaused = (ids) => { if (Array.isArray(ids) && ids.length) toast('一条替换规则太慢，已暂时停用', 'warning'); };
    window.ReaderReplace = api;
    // 只读后端的开关状态，不迁移、不写入：开关关着时什么都不变。
    const start = () => {
      if (typeof window.api !== 'function') return;
      controller.refresh().catch(() => {});
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else setTimeout(start, 0);
  }
})();
