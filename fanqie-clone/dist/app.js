const state = {
  app: null,
  localSessionToken: '',
  jobs: [],
  jobDrawerCollapsed: (() => {
    let stored = null;
    // A WebView with storage disabled throws here, and this runs while app.js
    // is still being evaluated: one throw would stop the whole UI from loading.
    try { stored = localStorage.getItem('jobDrawerCollapsed'); } catch (_) {}
    if (stored === '1') return true;
    if (stored === '0') return false;
    // UI refresh：手机竖屏同样默认收起为简报条，避免进度卡片压住内容。
    return Boolean(window.matchMedia?.('(max-width: 720px), (max-width: 980px) and (max-height: 500px)').matches);
  })(),
  jobDrawerHistoryExpanded: false,
  jobProgressMode: (() => {
    try {
      const stored = String(localStorage.getItem('jobProgressMode') || '').trim().toLowerCase();
      return ['percent', 'chapters', 'groups'].includes(stored) ? stored : 'chapters';
    } catch (_) { return 'chapters'; }
  })(),
  history: { items: [], summary: { total: 0, existing: 0, missing: 0 } },
  searchResults: [],
  // Issue #415: upstream pages search results by 20; these carry the next page.
  searchHasMore: false,
  searchLoadingMore: false,
  // 'idle' | 'loading' | 'error'：搜索请求没回来前，状态推送重画时也要保持骨架。
  searchStatus: 'idle',
  searchError: '',
  searchPaging: { keyword: '', nextOffset: 0, searchId: '' },
  // #477 搜作者：'book' 按书名搜（原来的搜索），'author' 先列同名作者，点开再列作品。
  searchMode: (() => {
    try { return localStorage.getItem('searchMode') === 'author' ? 'author' : 'book'; } catch (_) { return 'book'; }
  })(),
  authorSearch: { active: false, status: 'idle', keyword: '', authors: [], error: '', author: null },
  discoverCategory: null,
  detailCache: Object.create(null),
  bookCacheVersions: Object.create(null),
  catalogRefreshes: Object.create(null),
  catalogReads: Object.create(null),
  catalogSyncTimers: Object.create(null),
  currentDetail: null,
  selectedBookId: '',
  loadingBookId: '',
  uiBusy: false,
  localTxtImportBusy: false,
  busyMessage: '',
  detailLoading: false,
  detailLoadingMessage: '',
  activeView: 'discover',
  startupPageApplied: false,
  // Issue #388: while true, the boot overlay stays up because the startup page
  // has not been applied yet. Cleared as soon as it has.
  startupPageDeferred: false,
  mobileStatus: {
    battery_percent: null,
    charging: false,
    network_type: 'none',
    online: false,
  },
  mobileStatusTimer: 0,
  // Cached so applyAppearance only pushes the native switch when it changes.
  immersiveSystemBarsApplied: null,
  // Last resolved data-theme value, mirrored to localStorage for pre-paint.
  appliedAppAppearance: '',
  updateStatus: {
    checking: true,
    checked: false,
    has_update: false,
    current_version: '',
    latest_version: '',
    release_name: '',
    releases_url: '',
    manual_update_url: '',
    package_kind: 'manual',
    asset_name: '',
    can_update: false,
    update_syncing: false,
    sync_note: '',
    published_at: '',
    note: '',
    error: '',
  },
  updatePromptInFlight: false,
  promptedUpdateVersion: '',
  bookCleanupDialog: {
    open: false,
    bookId: '',
    bookIds: [],
    bookName: '',
    source: '',
    returnFocus: null,
  },
  bookComments: {
    open: false,
    bookId: '',
    bookName: '',
    items: [],
    cursor: '',
    hasMore: false,
    total: 0,
    bookScore: '',
    scoreText: '',
    scoreCount: 0,
    sort: 'hot',
    loading: false,
    error: '',
    filter: '',
    requestId: 0,
    returnFocus: null,
    threads: Object.create(null),
    ownCommentIds: new Set(),
    dislikedIds: new Set(),
    composeSending: false,
  },
  paraComments: {
    open: false,
    bookId: '',
    bookName: '',
    itemId: '',
    chapterTitle: '',
    items: [],
    cursor: '0',
    hasMore: false,
    total: 0,
    sort: 'hot',
    paraIndex: null,
    paraContent: '',
    paraOptions: [],
    keyword: '',
    threads: Object.create(null),
    ownCommentIds: new Set(),
    dislikedIds: new Set(),
    loading: false,
    sending: false,
    error: '',
    requestId: 0,
    returnFocus: null,
  },
  paraCommentCounts: Object.create(null),
  paraCommentCountsPending: Object.create(null),
  emoticons: { loaded: false, loading: null, map: Object.create(null) },
  updateChoiceDialog: {
    open: false,
    resolve: null,
    returnFocus: null,
  },
  historyFilter: '',
  historySelection: new Set(),
  downloadUpdateTimer: 0,
  settingsLoaded: false,
  settingsDirty: false,
  settingsRevision: 0,
  settingsSaveTimer: 0,
  settingsSavePromise: null,
  settingsSaveStatus: 'idle',
  settingsSaveError: '',
  settingsSaveToast: null,
  settingsFilenameComposing: false,
  settingsDraftRestored: false,
  settingsSavedDefaults: { save_dir: '', file_format: 'txt' },
  readerThemePanel: { open: false, returnFocus: null, imageBusy: false, imageRequestId: 0, imageError: '', presetSyncState: null },
  detailForm: {
    save_dir: '',
    file_format: 'txt',
    chapter_start: '',
    chapter_end: '',
    download_options_expanded: false,
  },
  settingsForm: {
    save_dir: '',
    file_format: 'txt',
    // The diagnostic log is always on; kept in the form only because the
    // backend payload and old drafts still carry the key.
    log_enabled: true,
    filename_template: '{title} - {author}',
    auto_check_download_updates: true,
    reader_immersive_default: false,
    comic_immersive_default: false,
    reader_simple_mode: false,
    // Issue #369: reader toolbar option size, one of small/medium/large.
    reader_option_size: 'medium',
    reader_theme: 'default',
    reader_sync_app_theme: false,
    reader_text_color: '#1c2622',
    reader_background_color: '#f7f8f7',
    reader_background_image: '',
    startup_page: 'search',
    include_chapter_update_time: false,
    include_paragraph_comments: false,
    paragraph_comment_min_likes: 0,
    paragraph_comments_per_paragraph: 5,
    // Issue #431: optional comment / book-review styling.
    comment_style: window.CommentStyle?.normalize?.() || {},
    save_cover_file: false,
    embed_epub_cover: true,
    include_epub_volumes: true,
    include_epub_images: true,
    // 下载方式：番茄畅听整本批量接口，默认开。（“多设备轮换”已去掉：轮换设备号绕过番茄风控不可取。）
    experimental_novelfm_bulk: true,
    // Issue #435: 出错自动重试和失败通知，默认不重试、不通知。
    auto_retry_count: 0,
    auto_retry_interval_seconds: 30,
    notify_on_download_failure: false,
    // Issue #368: empty means "let the e-reader decide" (default).
    epub_line_height: '',
    // Issue #368 (reopened): empty keeps the stylesheet's built-in 0.6em
    // paragraph spacing; whitelisted values tighten it.
    epub_paragraph_spacing: '',
    // EPUB 图片兼容模式，默认保留原图。
    epub_image_mode: '',
    // EPUB 分册导出，默认不分册。
    epub_split: '',
    // Issue #492：书名和封面显示哪一版。空 = 番茄现在给的（默认），original = 原名和原封面。
    title_display: '',
    // Issue #321: shell appearance defaults; stored user choices still take precedence.
    ...window.AppAppearance?.DEFAULTS,
  },
  directoryPicker: {
    open: false,
    nativeBusy: false,
    target: '',
    currentPath: '',
    parentPath: '',
    roots: [],
    items: [],
    loading: false,
    error: '',
    resolver: null,
  },
  bookshelf: [],
  offlineBooks: {},
  readingTime: {},
  readingDaily: {},
  readingProgress: {},
  readerPositions: {},
  // #422：用户自己改过的书籍简介（book_id → 文本），导出 TXT / EPUB 时代替原简介。
  customSynopses: {},
  // Issue #430：本地阅读历史（后端 reading_history），以及“历史”页当前分页和筛选词。
  readingHistory: [],
  readingHistoryFilter: '',
  historyMode: 'downloads',
  account: { status: 'logged_out', user: null, message: '' },
  passport: { logged_in: false, token_present: false, session_key_present: false, user_id: '', cookie_names: [], updated_at: 0 },
  officialBookshelf: { items: [], groups: [], last_refreshed_at: '', stale: false },
  officialProgress: {},
  pendingProgress: {},
  pendingReadingTime: {},
  providerStatus: [],
  bookshelfSource: 'local',
  bookshelfSourceInitialized: false,
  detailSource: 'search',
  bookshelfControlsExpanded: false,
  bookshelfBatch: { active: false, selected: new Set() },
  bookshelfUpdateCheck: { active: false },
  shelfOfflineLibraryOpen: false,
  // 设置 → 阅读 → 书架与发现 → 书架增强，只存在本机，默认打开（见 shelfEnhancedEnabled）。
  // '1' 开、'0' 关，没设置过按默认打开；写在这里是因为 state 早于 readLocalFeatureFlag 求值。
  shelfEnhanced: (() => {
    try { return localStorage.getItem('shelfEnhanced') !== '0'; } catch (_) { return true; }
  })(),
  // 设置 → 阅读 → 书架与发现 → 书架按连载状态分类（参考 #410），只存在本机，默认打开。
  // #463：电脑版小窗模式是否打开，以 Rust 端返回的为准。
  miniWindow: false,
  shelfStatusFilter: (() => {
    try { return localStorage.getItem('shelfStatusFilter') !== '0'; } catch (_) { return true; }
  })(),
  shelfStalledDays: (() => {
    let raw = null;
    try { raw = localStorage.getItem('shelfStalledDays'); } catch (_) { /* 用默认值 */ }
    const normalize = window.LocalBackendViewModel?.normalizeShelfStalledDays;
    return typeof normalize === 'function' ? normalize(raw) : 90;
  })(),
  // 当前选中的连载状态分类，'' 表示全部；不保存。
  localBookshelfStatus: '',
  // #461：官方书架的连载状态筛选，和本地书架分开记，不跨启动保存。
  officialBookshelfStatus: '',
  // Issue #355：记住上次的官方书架筛选（全部/分组/出版）和打开的分组。
  officialBookshelfFilter: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('officialBookshelfView') || 'null');
      return ['all', 'novel', 'comic', 'drama', 'group', 'publish'].includes(stored?.filter) ? stored.filter : 'all';
    } catch (_) { return 'all'; }
  })(),
  officialBookshelfGroup: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('officialBookshelfView') || 'null');
      return stored?.filter === 'group' ? String(stored.group || '').trim().slice(0, 200) : '';
    } catch (_) { return ''; }
  })(),
  // Issue #402：本地书架也能分组。记住上次的筛选（全部/分组）和打开的分组；
  // 分组名只存在本机书架条目上（group_name），和官方书架分组互不影响。
  localBookshelfFilter: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('localBookshelfView') || 'null');
      return stored?.filter === 'group' ? 'group' : 'all';
    } catch (_) { return 'all'; }
  })(),
  localBookshelfKindFilter: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('localBookshelfView') || 'null');
      return ['all', 'novel', 'drama', 'comic'].includes(stored?.kind) ? stored.kind : 'all';
    } catch (_) { return 'all'; }
  })(),
  localBookshelfGroup: (() => {
    try {
      const stored = JSON.parse(localStorage.getItem('localBookshelfView') || 'null');
      return stored?.filter === 'group' ? String(stored.group || '').slice(0, 200) : '';
    } catch (_) { return ''; }
  })(),
  // Issue #398：分组内的排序方式（跟随 App / 书名 / 加入时间 / 最近阅读 / 最近更新 /
  // 本机阅读时长 + 升降序），跨启动记住，所有分组共用同一设置。
  officialGroupSort: (() => {
    const normalize = window.LocalBackendViewModel?.normalizeOfficialGroupSort;
    try {
      const stored = JSON.parse(localStorage.getItem('officialGroupSort') || 'null');
      return normalize ? normalize(stored) : { key: 'app', direction: 'asc' };
    } catch (_) { return { key: 'app', direction: 'asc' }; }
  })(),
  officialBookshelfVisibleCount: 24,
  reader: {
    open: false,
    bookId: '',
    bookName: '',
    bookLastChapterFirstPassTime: 0,
    chapters: [],
    tocExpandedNodes: new Set(),
    tocInitialized: false,
    autoSpeed: 'normal',
    autoRunning: false,
    autoSuspended: false,
    autoFrame: 0,
    autoLastFrameAt: 0,
    autoScrollTarget: 0,
    autoResumeTimer: 0,
    autoPanelOpen: false,
    autoStreamGeneration: 0,
    autoStreamLastIndex: -1,
    autoStreamLoadingIndex: -1,
    autoStreamFailedIndex: -1,
    autoStreamEntries: Object.create(null),
    continuousScroll: true,
    currentIndex: -1,
    loading: false,
    content: '',
    paragraphIndices: [],
    contentTitle: '',
    source: 'online',
    contentReady: false,
    sessionSeconds: 0,
    timingLastNow: 0,
    timingActive: false,
    timingTimer: 0,
    timingFlushInFlight: false,
    timingFlushQueued: false,
    lastProgressSentAt: 0,
    lastProgressSignature: '',
    progressQueue: [],
    progressFlushInFlight: false,
    chapterCache: Object.create(null),
    fontSize: 16,
    lineHeight: 1.9,
    contentWidth: 'standard',
    spreadEnabled: false,
    theme: 'default',
    immersive: false,
    controlsVisible: true,
    gesture: null,
    sessionId: 0,
    requestId: 0,
    catalogCheckedAt: 0,
    catalogRefreshTimer: 0,
    catalogRefreshPromise: null,
    pendingCatalog: null,
    returnFocus: null,
    origin: null,
    imagePreview: {
      open: false,
      src: '',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      drag: null,
      pinch: null,
      lastTap: null,
      lastDoubleTapAt: 0,
      gestureHadMultiplePointers: false,
      returnFocus: null,
    },
  },
  stateStream: null,
  stateStreamRetryTimer: 0,
  stateStreamWaiters: [],
  stateRequestSeq: 0,
};

const pendingRequests = new Map();

const dom = {
  bootMessage: document.getElementById('bootMessage'),
  navList: document.getElementById('navList'),
  topbarUpdateCard: document.getElementById('topbarUpdateCard'),
  topbarUpdateLabel: document.getElementById('topbarUpdateLabel'),
  topbarUpdateValue: document.getElementById('topbarUpdateValue'),
  updateActionButton: document.getElementById('updateActionButton'),
  updateProgress: document.getElementById('updateProgress'),
  updateProgressBar: document.getElementById('updateProgressBar'),
  mobileSystemBar: document.getElementById('mobileSystemBar'),
  mobileSystemTime: document.getElementById('mobileSystemTime'),
  mobileNetworkStatus: document.getElementById('mobileNetworkStatus'),
  mobileNetworkLabel: document.getElementById('mobileNetworkLabel'),
  mobileBatteryStatus: document.getElementById('mobileBatteryStatus'),
  mobileBatteryLevel: document.getElementById('mobileBatteryLevel'),
  mobileBatteryLabel: document.getElementById('mobileBatteryLabel'),
  themeToggle: document.getElementById('themeToggle'),
  windowMinimizeButton: document.getElementById('windowMinimizeButton'),
  windowMaximizeButton: document.getElementById('windowMaximizeButton'),
  windowMiniButton: document.getElementById('windowMiniButton'),
  windowCloseButton: document.getElementById('windowCloseButton'),
  searchForm: document.getElementById('searchForm'),
  searchKeywordInput: document.getElementById('searchKeywordInput'),
  discoverCategoryButton: document.getElementById('discoverCategoryButton'),
  searchModeToggle: document.getElementById('searchModeToggle'),
  discoverCategoryPanel: document.getElementById('discoverCategoryPanel'),
  searchMeta: document.getElementById('searchMeta'),
  searchResults: document.getElementById('searchResults'),
  bookDetailPanel: document.getElementById('bookDetailPanel'),
  discoverGrid: document.querySelector('.discover-grid'),
  discoverSearchPanel: document.querySelector('.discover-search-panel'),
  discoverDetailPanel: document.querySelector('.discover-detail-panel'),
  backToSearchButton: document.getElementById('backToSearchButton'),
  bookshelfList: document.getElementById('bookshelfList'),
  importLocalTxtButton: document.getElementById('importLocalTxtButton'),
  localTxtFileInput: document.getElementById('localTxtFileInput'),
  bookshelfControlsDisclosure: document.getElementById('bookshelfControlsDisclosure'),
  bookshelfControlsSummary: document.getElementById('bookshelfControlsSummary'),
  officialBookshelfTab: document.getElementById('officialBookshelfTab'),
  localBookshelfTab: document.getElementById('localBookshelfTab'),
  officialBookshelfFilters: document.getElementById('officialBookshelfFilters'),
  localBookshelfFilters: document.getElementById('localBookshelfFilters'),
  localBookshelfKindFilters: document.getElementById('localBookshelfKindFilters'),
  officialBookshelfRefreshButton: document.getElementById('officialBookshelfRefreshButton'),
  bookshelfBatchToggleButton: document.getElementById('bookshelfBatchToggleButton'),
  bookshelfCompactButton: document.getElementById('bookshelfCompactButton'),
  bookshelfBatchBar: document.getElementById('bookshelfBatchBar'),
  bookshelfBatchCount: document.getElementById('bookshelfBatchCount'),
  officialBookshelfMeta: document.getElementById('officialBookshelfMeta'),
  historyRefreshButton: document.getElementById('historyRefreshButton'),
  historyCheckUpdatesButton: document.getElementById('historyCheckUpdatesButton'),
  historyRedownloadUpdatedButton: document.getElementById('historyRedownloadUpdatedButton'),
  historyRedownloadSelectedButton: document.getElementById('historyRedownloadSelectedButton'),
  historyRemoveSelectedButton: document.getElementById('historyRemoveSelectedButton'),
  historySelectAllButton: document.getElementById('historySelectAllButton'),
  historyInvertSelectionButton: document.getElementById('historyInvertSelectionButton'),
  historySelectUpdatableButton: document.getElementById('historySelectUpdatableButton'),
  historyClearButton: document.getElementById('historyClearButton'),
  historyDeleteSelectedButton: document.getElementById('historyDeleteSelectedButton'),
  // Issue #373: the header's redownload / selection / delete entries live in
  // three sub-option menus; these are the anchors and their popups.
  historyRedownloadMenuButton: document.getElementById('historyRedownloadMenuButton'),
  historyRedownloadMenu: document.getElementById('historyRedownloadMenu'),
  historySelectionMenuButton: document.getElementById('historySelectionMenuButton'),
  historySelectionMenu: document.getElementById('historySelectionMenu'),
  historyDeleteMenuButton: document.getElementById('historyDeleteMenuButton'),
  historyDeleteMenu: document.getElementById('historyDeleteMenu'),
  historyMoreMenuButton: document.getElementById('historyMoreMenuButton'),
  historyMoreMenu: document.getElementById('historyMoreMenu'),
  // Issue #374: floating "back to the top" button for the non-reader pages.
  scrollTopButton: document.getElementById('scrollTopButton'),
  historyFilterInput: document.getElementById('historyFilterInput'),
  historySummary: document.getElementById('historySummary'),
  historyTableWrap: document.getElementById('historyTableWrap'),
  historyModeSwitch: document.getElementById('historyModeSwitch'),
  readingHistoryPane: document.getElementById('readingHistoryPane'),
  readingHistoryList: document.getElementById('readingHistoryList'),
  readingHistoryFilterInput: document.getElementById('readingHistoryFilterInput'),
  readingHistoryClearButton: document.getElementById('readingHistoryClearButton'),
  settingsSaveButton: document.getElementById('settingsSaveButton'),
  settingsResetDefaultsButton: document.getElementById('settingsResetDefaultsButton'),
  settingsAutoCheckAppUpdate: document.getElementById('settingsAutoCheckAppUpdate'),
  settingsSearchHistoryEnabled: document.getElementById('settingsSearchHistoryEnabled'),
  settingsReadingHistoryEnabled: document.getElementById('settingsReadingHistoryEnabled'),
  settingsNavFoldMedia: document.getElementById('settingsNavFoldMedia'),
  settingsResumeSplit: document.getElementById('settingsResumeSplit'),
  settingsRecordDramaHistory: document.getElementById('settingsRecordDramaHistory'),
  settingsRecordComicHistory: document.getElementById('settingsRecordComicHistory'),
  settingsSearchHistoryLimit: document.getElementById('settingsSearchHistoryLimit'),
  settingsComicDefaultMode: document.getElementById('settingsComicDefaultMode'),
  settingsComicDownloadFormat: document.getElementById('settingsComicDownloadFormat'),
  settingsComicAutoNext: document.getElementById('settingsComicAutoNext'),
  settingsComicContinuousStrip: document.getElementById('settingsComicContinuousStrip'),
  settingsNavVisibility: document.getElementById('settingsNavVisibility'),
  settingsComicPreloadAhead: document.getElementById('settingsComicPreloadAhead'),
  settingsPlayerControlsIdle: document.getElementById('settingsPlayerControlsIdle'),
  settingsCategoryTabs: document.getElementById('settingsCategoryTabs'),
  settingsSaveStatus: document.getElementById('settingsSaveStatus'),
  settingsPickDirButton: document.getElementById('settingsPickDirButton'),
  settingsSaveDirDisplay: document.getElementById('settingsSaveDirDisplay'),
  settingsFormatTxt: document.getElementById('settingsFormatTxt'),
  settingsFormatEpub: document.getElementById('settingsFormatEpub'),
  settingsLogPath: document.getElementById('settingsLogPath'),
  settingsOpenLogDirButton: document.getElementById('settingsOpenLogDirButton'),
  settingsExportLogButton: document.getElementById('settingsExportLogButton'),
  settingsReaderImmersiveDefault: document.getElementById('settingsReaderImmersiveDefault'),
  settingsComicImmersiveDefault: document.getElementById('settingsComicImmersiveDefault'),
  settingsReaderSimpleMode: document.getElementById('settingsReaderSimpleMode'),
  settingsReaderThemeButton: document.getElementById('settingsReaderThemeButton'),
  settingsReaderSyncAppTheme: document.getElementById('settingsReaderSyncAppTheme'),
  settingsDisguiseEnabled: document.getElementById('settingsDisguiseEnabled'),
  settingsDisguiseTitle: document.getElementById('settingsDisguiseTitle'),
  settingsDisguisePin: document.getElementById('settingsDisguisePin'),
  settingsDisguisePreviewButton: document.getElementById('settingsDisguisePreviewButton'),
  // Issue #375: opt-in launcher and recents-card disguise skins.
  settingsLauncherSkin: document.getElementById('settingsLauncherSkin'),
  settingsTaskCardSkin: document.getElementById('settingsTaskCardSkin'),
  settingsShowParaBadges: document.getElementById('settingsShowParaBadges'),
  settingsParaCommentsEnabled: document.getElementById('settingsParaCommentsEnabled'),
  disguiseOverlay: document.getElementById('disguiseOverlay'),
  disguiseDisplay: document.getElementById('disguiseDisplay'),
  disguiseKeys: document.getElementById('disguiseKeys'),
  settingsStartupPage: document.getElementById('settingsStartupPage'),
  settingsTitleDisplay: document.getElementById('settingsTitleDisplay'),
  settingsFilenameTemplate: document.getElementById('settingsFilenameTemplate'),
  settingsFilenameTokens: document.getElementById('settingsFilenameTokens'),
  settingsFilenamePreview: document.getElementById('settingsFilenamePreview'),
  settingsAutoCheckDownloadUpdates: document.getElementById('settingsAutoCheckDownloadUpdates'),
  settingsIncludeChapterUpdateTime: document.getElementById('settingsIncludeChapterUpdateTime'),
  settingsIncludeParagraphComments: document.getElementById('settingsIncludeParagraphComments'),
  settingsParagraphCommentMinLikes: document.getElementById('settingsParagraphCommentMinLikes'),
  settingsParagraphCommentsPerParagraph: document.getElementById('settingsParagraphCommentsPerParagraph'),
  settingsSaveCoverFile: document.getElementById('settingsSaveCoverFile'),
  settingsEmbedEpubCover: document.getElementById('settingsEmbedEpubCover'),
  settingsIncludeEpubVolumes: document.getElementById('settingsIncludeEpubVolumes'),
  settingsIncludeEpubImages: document.getElementById('settingsIncludeEpubImages'),
  settingsAutoRetryCount: document.getElementById('settingsAutoRetryCount'),
  settingsAutoRetryInterval: document.getElementById('settingsAutoRetryInterval'),
  settingsNotifyOnDownloadFailure: document.getElementById('settingsNotifyOnDownloadFailure'),
  settingsDiscoverEnhanced: document.getElementById('settingsDiscoverEnhanced'),
  settingsShelfEnhanced: document.getElementById('settingsShelfEnhanced'),
  settingsShelfStatusFilter: document.getElementById('settingsShelfStatusFilter'),
  miniWindowSettingsCard: document.getElementById('miniWindowSettingsCard'),
  settingsMiniWindowButton: document.getElementById('settingsMiniWindowButton'),
  settingsMiniWindowOnTop: document.getElementById('settingsMiniWindowOnTop'),
  settingsAudioDownload: document.getElementById('settingsAudioDownload'),
  settingsListenNativeMedia: document.getElementById('settingsListenNativeMedia'),
  settingsListenNativeMediaField: document.getElementById('settingsListenNativeMediaField'),
  settingsShelfStalledDays: document.getElementById('settingsShelfStalledDays'),
  settingsTxtImportEnhanced: document.getElementById('settingsTxtImportEnhanced'),
  settingsEpubLineHeight: document.getElementById('settingsEpubLineHeight'),
  settingsEpubParagraphSpacing: document.getElementById('settingsEpubParagraphSpacing'),
  settingsEpubImageMode: document.getElementById('settingsEpubImageMode'),
  settingsEpubSplit: document.getElementById('settingsEpubSplit'),
  settingsReaderOptionSize: document.getElementById('settingsReaderOptionSize'),
  settingsCheckUpdateButton: document.getElementById('settingsCheckUpdateButton'),
  settingsUpdateHint: document.getElementById('settingsUpdateHint'),
  // Issue #321 appearance options.
  settingsTaskProgressScope: document.getElementById('settingsTaskProgressScope'),
  settingsImmersiveSystemBars: document.getElementById('settingsImmersiveSystemBars'),
  settingsImmersiveSystemBarsHint: document.getElementById('settingsImmersiveSystemBarsHint'),
  settingsImmersiveKeepNavBar: document.getElementById('settingsImmersiveKeepNavBar'),
  settingsHideStatusBar: document.getElementById('settingsHideStatusBar'),
  settingsAppAccent: document.getElementById('settingsAppAccent'),
  settingsAppDensity: document.getElementById('settingsAppDensity'),
  settingsAppAppearance: document.getElementById('settingsAppAppearance'),
  settingsAppAppearanceSyncHint: document.getElementById('settingsAppAppearanceSyncHint'),
  settingsOpenRepoButton: document.getElementById('settingsOpenRepoButton'),
  settingsAboutName: document.getElementById('settingsAboutName'),
  settingsAboutVersion: document.getElementById('settingsAboutVersion'),
  settingsAboutSystem: document.getElementById('settingsAboutSystem'),
  accountSettingsContent: document.getElementById('accountSettingsContent'),
  jobDrawer: document.getElementById('jobDrawer'),
  toastStack: document.getElementById('toastStack'),
  busyOverlay: document.getElementById('busyOverlay'),
  busyMessage: document.getElementById('busyMessage'),
  dialogOverlay: document.getElementById('dialogOverlay'),
  dialogTitle: document.getElementById('dialogTitle'),
  dialogMessage: document.getElementById('dialogMessage'),
  dialogConfirmButton: document.getElementById('dialogConfirmButton'),
  dialogAltButton: document.getElementById('dialogAltButton'),
  dialogCancelButton: document.getElementById('dialogCancelButton'),
  bookCleanupOverlay: document.getElementById('bookCleanupOverlay'),
  bookCleanupTitle: document.getElementById('bookCleanupTitle'),
  bookCleanupDescription: document.getElementById('bookCleanupDescription'),
  cleanupTemporaryCache: document.getElementById('cleanupTemporaryCache'),
  cleanupOfflineContent: document.getElementById('cleanupOfflineContent'),
  cleanupOfflineOption: document.getElementById('cleanupOfflineOption'),
  cleanupOfflineAvailability: document.getElementById('cleanupOfflineAvailability'),
  cleanupDownloadedAudio: document.getElementById('cleanupDownloadedAudio'),
  cleanupAudioOption: document.getElementById('cleanupAudioOption'),
  cleanupAudioAvailability: document.getElementById('cleanupAudioAvailability'),
  bookCleanupCancelButton: document.getElementById('bookCleanupCancelButton'),
  bookCleanupExecuteButton: document.getElementById('bookCleanupExecuteButton'),
  bookCommentsOverlay: document.getElementById('bookCommentsOverlay'),
  bookCommentsTitle: document.getElementById('bookCommentsTitle'),
  bookCommentsScore: document.getElementById('bookCommentsScore'),
  bookCommentsSort: document.getElementById('bookCommentsSort'),
  bookCommentsFilterInput: document.getElementById('bookCommentsFilterInput'),
  bookCommentsFilterClear: document.getElementById('bookCommentsFilterClear'),
  bookCommentsList: document.getElementById('bookCommentsList'),
  bookCommentsStatus: document.getElementById('bookCommentsStatus'),
  bookCommentsLoadMoreButton: document.getElementById('bookCommentsLoadMoreButton'),
  bookCommentsCloseButton: document.getElementById('bookCommentsCloseButton'),
  bookCommentsLoginHint: document.getElementById('bookCommentsLoginHint'),
  bookCommentsCompose: document.getElementById('bookCommentsCompose'),
  bookCommentScoreSelect: document.getElementById('bookCommentScoreSelect'),
  bookCommentText: document.getElementById('bookCommentText'),
  bookCommentsComposeHint: document.getElementById('bookCommentsComposeHint'),
  bookCommentSubmitButton: document.getElementById('bookCommentSubmitButton'),
  paragraphCommentsOverlay: document.getElementById('paragraphCommentsOverlay'),
  paragraphCommentsTitle: document.getElementById('paragraphCommentsTitle'),
  paragraphCommentsSubtitle: document.getElementById('paragraphCommentsSubtitle'),
  paragraphCommentsSort: document.getElementById('paragraphCommentsSort'),
  paragraphCommentsFilterChip: document.getElementById('paragraphCommentsFilterChip'),
  paragraphCommentsFilterText: document.getElementById('paragraphCommentsFilterText'),
  paragraphCommentsFilterClear: document.getElementById('paragraphCommentsFilterClear'),
  paragraphCommentsFilterInput: document.getElementById('paragraphCommentsFilterInput'),
  paragraphCommentsQuote: document.getElementById('paragraphCommentsQuote'),
  paragraphCommentsLoginHint: document.getElementById('paragraphCommentsLoginHint'),
  paragraphCommentsCompose: document.getElementById('paragraphCommentsCompose'),
  paragraphCommentParaSelect: document.getElementById('paragraphCommentParaSelect'),
  paragraphCommentText: document.getElementById('paragraphCommentText'),
  paragraphCommentsComposeHint: document.getElementById('paragraphCommentsComposeHint'),
  paragraphCommentSubmitButton: document.getElementById('paragraphCommentSubmitButton'),
  paragraphCommentsList: document.getElementById('paragraphCommentsList'),
  paragraphCommentsStatus: document.getElementById('paragraphCommentsStatus'),
  paragraphCommentsLoadMoreButton: document.getElementById('paragraphCommentsLoadMoreButton'),
  paragraphCommentsCloseButton: document.getElementById('paragraphCommentsCloseButton'),
  readerParaCommentsButton: document.getElementById('readerParaCommentsButton'),
  updateChoiceOverlay: document.getElementById('updateChoiceOverlay'),
  updateChoiceTitle: document.getElementById('updateChoiceTitle'),
  updateChoiceSummary: document.getElementById('updateChoiceSummary'),
  updatePackageKind: document.getElementById('updatePackageKind'),
  updateChoiceDescription: document.getElementById('updateChoiceDescription'),
  updateChoiceNote: document.getElementById('updateChoiceNote'),
  updateChoiceNoteTitle: document.getElementById('updateChoiceNoteTitle'),
  updateChoiceNoteBody: document.getElementById('updateChoiceNoteBody'),
  updateChoiceProgress: document.getElementById('updateChoiceProgress'),
  updateChoiceProgressText: document.getElementById('updateChoiceProgressText'),
  updateChoiceProgressBar: document.getElementById('updateChoiceProgressBar'),
  updateChoiceCancelButton: document.getElementById('updateChoiceCancelButton'),
  updateChoiceManualButton: document.getElementById('updateChoiceManualButton'),
  updateChoiceAutoButton: document.getElementById('updateChoiceAutoButton'),
  directoryPickerOverlay: document.getElementById('directoryPickerOverlay'),
  directoryPickerTitle: document.getElementById('directoryPickerTitle'),
  directoryPickerCurrent: document.getElementById('directoryPickerCurrent'),
  directoryPickerRoots: document.getElementById('directoryPickerRoots'),
  directoryPickerList: document.getElementById('directoryPickerList'),
  directoryPickerParentButton: document.getElementById('directoryPickerParentButton'),
  directoryPickerCancelButton: document.getElementById('directoryPickerCancelButton'),
  directoryPickerSelectButton: document.getElementById('directoryPickerSelectButton'),
  // 阅读器
  readerOverlay: document.getElementById('readerOverlay'),
  readerHeader: document.getElementById('readerHeader'),
  readerFooter: document.getElementById('readerFooter'),
  readerCloseButton: document.getElementById('readerCloseButton'),
  readerWindowMinimizeButton: document.getElementById('readerWindowMinimizeButton'),
  readerWindowMaximizeButton: document.getElementById('readerWindowMaximizeButton'),
  readerWindowMiniButton: document.getElementById('readerWindowMiniButton'),
  readerWindowCloseButton: document.getElementById('readerWindowCloseButton'),
  readerBookTitle: document.getElementById('readerBookTitle'),
  readerChapterTitle: document.getElementById('readerChapterTitle'),
  readerChapterTime: document.getElementById('readerChapterTime'),
  readerSourceLabel: document.getElementById('readerSourceLabel'),
  readerReadingTime: document.getElementById('readerReadingTime'),
  readerTocList: document.getElementById('readerTocList'),
  readerTocCurrentVolume: document.getElementById('readerTocCurrentVolume'),
  readerTocBookCover: document.getElementById('readerTocBookCover'),
  readerBookDetailsButton: document.getElementById('readerBookDetailsButton'),
  readerTocImmersiveButton: document.getElementById('readerTocImmersiveButton'),
  readerToc: document.getElementById('readerToc'),
  readerTocToggleButton: document.getElementById('readerTocToggleButton'),
  readerPageModeButton: document.getElementById('readerPageModeButton'),
  readerTocCloseButton: document.getElementById('readerTocCloseButton'),
  readerCatalogRefreshButton: document.getElementById('readerCatalogRefreshButton'),
  readerCopyChapterButton: document.getElementById('readerCopyChapterButton'),
  readerTocBackdrop: document.getElementById('readerTocBackdrop'),
  readerContent: document.getElementById('readerContent'),
  readerContentInner: document.getElementById('readerContentInner'),
  readerPrevButton: document.getElementById('readerPrevButton'),
  readerNextButton: document.getElementById('readerNextButton'),
  readerChapterPosition: document.getElementById('readerChapterPosition'),
  readerFontDecButton: document.getElementById('readerFontDecButton'),
  readerFontIncButton: document.getElementById('readerFontIncButton'),
  readerLineHeightButton: document.getElementById('readerLineHeightButton'),
  readerWidthButton: document.getElementById('readerWidthButton'),
  readerSpreadButton: document.getElementById('readerSpreadButton'),
  readerThemeSettingsButton: document.getElementById('readerThemeSettingsButton'),
  readerThemeOverlay: document.getElementById('readerThemeOverlay'),
  readerThemePresets: document.getElementById('readerThemePresets'),
  readerThemePreview: document.getElementById('readerThemePreview'),
  readerThemeCloseButton: document.getElementById('readerThemeCloseButton'),
  readerThemeResetButton: document.getElementById('readerThemeResetButton'),
  readerThemeSaveButton: document.getElementById('readerThemeSaveButton'),
  readerThemeSaveStatus: document.getElementById('readerThemeSaveStatus'),
  readerThemeContrastWarning: document.getElementById('readerThemeContrastWarning'),
  readerThemeFixedModeHint: document.getElementById('readerThemeFixedModeHint'),
  readerTextColor: document.getElementById('readerTextColor'),
  readerTextColorValue: document.getElementById('readerTextColorValue'),
  readerBackgroundColor: document.getElementById('readerBackgroundColor'),
  readerBackgroundColorValue: document.getElementById('readerBackgroundColorValue'),
  readerTextEyedropperButton: document.getElementById('readerTextEyedropperButton'),
  readerBackgroundEyedropperButton: document.getElementById('readerBackgroundEyedropperButton'),
  readerEyedropperStatus: document.getElementById('readerEyedropperStatus'),
  readerBackgroundPickButton: document.getElementById('readerBackgroundPickButton'),
  readerBackgroundRemoveButton: document.getElementById('readerBackgroundRemoveButton'),
  readerBackgroundFile: document.getElementById('readerBackgroundFile'),
  readerBackgroundStatus: document.getElementById('readerBackgroundStatus'),
  readerAutoButton: document.getElementById('readerAutoButton'),
  readerAutoPanel: document.getElementById('readerAutoPanel'),
  readerAutoSpeed: document.getElementById('readerAutoSpeed'),
  readerContinuousScroll: document.getElementById('readerContinuousScroll'),
  readerAutoStartButton: document.getElementById('readerAutoStartButton'),
  readerImagePreview: document.getElementById('readerImagePreview'),
  readerImageViewport: document.getElementById('readerImageViewport'),
  readerImageCanvas: document.getElementById('readerImageCanvas'),
  readerImagePreviewImage: document.getElementById('readerImagePreviewImage'),
  readerImagePreviewError: document.getElementById('readerImagePreviewError'),
  readerImageZoomOutButton: document.getElementById('readerImageZoomOutButton'),
  readerImageResetButton: document.getElementById('readerImageResetButton'),
  readerImageScaleLabel: document.getElementById('readerImageScaleLabel'),
  readerImageZoomInButton: document.getElementById('readerImageZoomInButton'),
  readerImageCloseButton: document.getElementById('readerImageCloseButton'),
};
const renderCache = Object.create(null);
// Raw (pre-translation) markup per render slot. For non-Chinese locales
// translateHTML parses and walks the whole fragment, so unchanged sections are
// recognised before translating instead of after.
const renderSourceCache = Object.create(null);
const OFFICIAL_BOOKSHELF_PAGE_SIZE = 24;
// 新版本只支持一本一本下载（一次批量下载多本容易触发番茄的风控，导致设备号被拒）。
// 和后端 download_tracking::MULTI_BOOK_DOWNLOAD_DISABLED 一字不差，i18n.js 按原文翻译。
const MULTI_BOOK_DOWNLOAD_DISABLED_TEXT = '当前版本一次只允许下载一本书，以降低触发番茄风控的风险；单本多章或全章仍可一起下载。如需多本批量下载，请查看 GitHub Releases 中支持该功能且适配设备的旧版本。';
let officialBookshelfObserver = null;
let officialReadingTimeSyncInFlight = false;
const LOCAL_SESSION_STORAGE_KEY = 'fanqie.localSessionToken';
const UPDATE_PROMPT_STORAGE_KEY = 'fanqie.updatePromptedVersion';
const PENDING_READING_LEDGER_KEY = 'fanqie.pendingReadingSeconds';
const READER_IMAGE_MIN_SCALE = 1;
const READER_IMAGE_MAX_SCALE = 5;
const READER_IMAGE_SCALE_STEP = 0.25;
const READER_AUTO_SPEED_STORAGE_KEY = 'readerAutoSpeed';
const READER_CONTINUOUS_SCROLL_STORAGE_KEY = 'readerContinuousScroll';
const READER_FONT_SIZE_STORAGE_KEY = 'fanqie.reader.fontSize';
const READER_LINE_HEIGHT_STORAGE_KEY = 'fanqie.reader.lineHeight';
// Issue #446：电脑上正文宽度可调。标准 720px（原来的固定宽度）、较宽 960px、宽 1200px、铺满。
const READER_WIDTH_STORAGE_KEY = 'fanqie.reader.contentWidth';
const READER_SPREAD_STORAGE_KEY = 'fanqie.reader.spreadEnabled';
const READER_PAGE_MODE_STORAGE_KEY = 'fanqie.reader.pageMode';
// Issue #317：书架紧凑模式。首次安装默认开启；用户手动切换后记住选择。
const BOOKSHELF_COMPACT_STORAGE_KEY = 'fanqie.bookshelf.compact';
// Issue #317：首次安装默认主题。classic 是 M3 紫色基线之前的老番茄红配色，
// 报告者抱怨的“默认紫色 M3 观感差”只有在它成为默认值时才算真正解决。
// 'dark' 的表达方式是「不设 data-theme」，所以这里只存 light/classic/dark 三态。
const DEFAULT_APP_THEME = 'classic';
const readerImagePointers = new Map();

function translateUiText(text) {
  return window.FanqieI18n?.t ? window.FanqieI18n.t(text) : String(text ?? '');
}

function translateUiHtml(html) {
  return window.FanqieI18n?.translateHTML ? window.FanqieI18n.translateHTML(html) : String(html ?? '');
}

function translateUiElement(element) {
  if (element && window.FanqieI18n?.translateElement) window.FanqieI18n.translateElement(element);
}

function currentUiLocale() {
  return window.FanqieI18n?.getLocale ? window.FanqieI18n.getLocale() : 'zh-CN';
}

function setHtmlIfChanged(element, cacheKey, html) {
  if (!element) return false;
  const source = String(html ?? '');
  const locale = currentUiLocale();
  const previous = renderSourceCache[cacheKey];
  if (previous && previous.source === source && previous.locale === locale && renderCache[cacheKey] === previous.markup) return false;
  const markup = translateUiHtml(source);
  renderSourceCache[cacheKey] = { source, locale, markup };
  if (renderCache[cacheKey] === markup) return false;
  element.innerHTML = markup;
  renderCache[cacheKey] = markup;
  translateUiElement(element);
  return true;
}

function setTextIfChanged(element, cacheKey, text) {
  if (!element) return false;
  const value = translateUiText(text);
  if (renderCache[cacheKey] === value) return false;
  element.textContent = value;
  renderCache[cacheKey] = value;
  return true;
}

function setInputValueIfChanged(element, value) {
  if (!element) return false;
  const normalized = String(value ?? '');
  if (element.value === normalized) return false;
  element.value = normalized;
  return true;
}

function setClassNameIfChanged(element, cacheKey, className) {
  if (!element) return false;
  const value = String(className ?? '');
  if (renderCache[cacheKey] === value) return false;
  element.className = value;
  renderCache[cacheKey] = value;
  return true;
}

function isDesktopShell() {
  return Boolean(
    (window.runtime && typeof window.runtime.Quit === 'function')
    || (isTauriRuntime() && !hasMobilePlatformSignature())
  );
}

function isTauriRuntime() {
  return Boolean(
    window.__TAURI_INTERNALS__
    && window.__TAURI__
    && window.__TAURI__.core
    && typeof window.__TAURI__.core.invoke === 'function'
  );
}

function isMobileShell() {
  return isTauriRuntime() && hasMobilePlatformSignature();
}

function isAndroidShell() {
  return isTauriRuntime() && /Android/i.test(String(navigator.userAgent || ''));
}

// #305: Windows desktops get Fluent-style tokens (Segoe UI, tighter radii,
// Win11 accent) instead of the Android M3 baseline. Detection is UA-based
// and styling-only; layout and behavior stay shared across platforms.
function isWindowsShell() {
  return /Windows/i.test(String((typeof navigator !== 'undefined' && navigator.userAgent) || ''));
}

function hasMobilePlatformSignature() {
  const userAgent = String(navigator.userAgent || '');
  const iPadDesktopMode = navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1;
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || iPadDesktopMode;
}

// UI refresh: one platform family class per window so each platform's layout
// layer (styles/refresh/<platform>.css) can follow its own conventions —
// macOS traffic lights, Windows caption buttons, GNOME header bar, Android
// Material navigation, iOS safe areas — without touching the shared tokens,
// components or page styles. Styling-only: behavior never branches on it.
function platformFamily() {
  const userAgent = String((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  const iPadDesktopMode = typeof navigator !== 'undefined'
    && navigator.platform === 'MacIntel'
    && Number(navigator.maxTouchPoints || 0) > 1;
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent) || iPadDesktopMode) return 'ios';
  if (/Windows/i.test(userAgent)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos';
  if (/Linux|X11|CrOS/i.test(userAgent)) return 'linux';
  return 'web';
}

function setupPlatformShell() {
  if (isMobileShell()) document.body.classList.add('mobile-shell');
  if (isAndroidShell()) {
    document.body.classList.add('android-shell');
    applyStoredAndroidNavBarHeight();
    // #436：原生层在页面加载前就推送过的值优先，没有就用上次缓存的。
    if (!applyNativeSafeArea(window.__fanqieNativeInsets)) applyStoredNativeSafeArea();
  }
  try {
    const family = platformFamily();
    document.body.classList.add(`platform-${family}`);
    if (family === 'ios' && isMobileShell()) document.body.classList.add('ios-shell');
  } catch (_) {}
  try {
    if (isWindowsShell()) document.body.classList.add('windows-shell');
  } catch (_) {}
  // Issue #385: switches that only do something on Android (immersive system
  // bars, always-hidden status bar, the #375 launcher-icon group) must not be
  // offered on desktop or iOS. Hiding them is better than leaving a switch that
  // has to explain in its hint that it does nothing on this platform.
  document.querySelectorAll('.android-only-field').forEach((field) => {
    field.hidden = !isAndroidShell();
  });
}

function mobileNetworkLabel(status) {
  const type = String(status.network_type || '').trim().toLowerCase();
  const labels = {
    wifi: 'Wi-Fi',
    cellular: '移动网络',
    ethernet: '有线网络',
    vpn: 'VPN',
  };
  // Android can report a usable transport without VALIDATED when its
  // connectivity-check endpoint is blocked. Show the real transport while
  // the muted class still communicates that validation is unavailable.
  if (labels[type]) return labels[type];
  return status?.online ? '在线' : '离线';
}

function renderMobileSystemBar() {
  if (!dom.mobileSystemBar || !isAndroidShell()) return;
  // Issue #321: with the platform status bar restored the in-page strip would
  // duplicate it, so it stays hidden regardless of the polling state.
  // Issue #354: the same applies to the always-hidden status bar switch, which
  // hides the native bar but left this strip painted over the reader header.
  if (state.settingsForm?.immersive_system_bars === false
    || state.settingsForm?.hide_status_bar === true) {
    dom.mobileSystemBar.hidden = true;
    return;
  }
  const now = new Date();
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const status = state.mobileStatus || {};
  const battery = Number(status.battery_percent);
  const batteryKnown = Number.isFinite(battery) && battery >= 0;
  const batteryValue = batteryKnown ? Math.max(0, Math.min(100, Math.round(battery))) : 0;
  const networkLabel = mobileNetworkLabel(status);
  dom.mobileSystemBar.hidden = false;
  setTextIfChanged(dom.mobileSystemTime, 'mobileSystemTime', time);
  setTextIfChanged(dom.mobileNetworkLabel, 'mobileNetworkLabel', networkLabel);
  setTextIfChanged(dom.mobileBatteryLabel, 'mobileBatteryLabel', batteryKnown ? `${batteryValue}%` : '--%');
  if (dom.mobileBatteryLevel) dom.mobileBatteryLevel.style.width = `${batteryValue}%`;
  dom.mobileNetworkStatus?.classList.toggle('offline', !status.online);
  dom.mobileNetworkStatus?.setAttribute('aria-label', `网络：${networkLabel}`);
  dom.mobileNetworkStatus?.setAttribute('data-network-type', String(status.network_type || 'none'));
  dom.mobileBatteryStatus?.classList.toggle('charging', Boolean(status.charging));
  dom.mobileBatteryStatus?.setAttribute('aria-label', batteryKnown
    ? `电量 ${batteryValue}%${status.charging ? '，充电中' : ''}`
    : '电量未知');
}

// Issue #391: the fixed bottom tab bar must clear the real Android navigation
// bar even when the WebView cannot expose env(safe-area-inset-bottom). The
// native shell reports the measured height in CSS pixels, or a negative value
// when it could not measure it. A measured 0 is real (gesture navigation with
// the hint bar hidden, or no navigation bar) and must be applied: dropping it
// left the stylesheet's 56px placeholder in place as an empty band under the
// tab bar. Only an unknown height falls back to the stylesheet floor.
//
// Issue #411: the measured height is also remembered, so the next launch starts
// from the last real answer instead of the 56px / 48px placeholder. On a device
// without a navigation bar (e-ink readers, gesture phones) that placeholder
// showed up as an empty band under the tab bar until get_mobile_status came
// back, and for the whole session when it never did (2026.10.26: the command
// was routed to the wrong native plugin, #412). Only measured values are
// stored; an unknown height leaves the stored one alone.
const ANDROID_NAV_BAR_HEIGHT_STORAGE_KEY = 'androidNavBarHeight';

function applyAndroidNavBarHeight(rawHeight) {
  const height = rawHeight == null || rawHeight === '' ? NaN : Number(rawHeight);
  const root = document.documentElement;
  if (Number.isFinite(height) && height >= 0) {
    const rounded = Math.round(height * 100) / 100;
    root.style.setProperty('--android-nav-bar-height', `${rounded}px`);
    try { localStorage.setItem(ANDROID_NAV_BAR_HEIGHT_STORAGE_KEY, String(rounded)); } catch (_) { /* 只是缓存 */ }
  } else {
    root.style.removeProperty('--android-nav-bar-height');
  }
}

// 启动时先用上次量到的导航栏高度（#411），get_mobile_status 回来后以实测为准。
function applyStoredAndroidNavBarHeight() {
  let stored = null;
  try { stored = localStorage.getItem(ANDROID_NAV_BAR_HEIGHT_STORAGE_KEY); } catch (_) { return; }
  const height = stored == null || stored === '' ? NaN : Number(stored);
  if (!Number.isFinite(height) || height < 0 || height > 400) return;
  document.documentElement.style.setProperty('--android-nav-bar-height', `${Math.round(height * 100) / 100}px`);
}

// #436: the safe area measured by the Android shell with WindowInsetsCompat,
// in CSS pixels. Android WebView often reports env(safe-area-inset-*) as 0 and
// ignores padding on the WebView itself (Honor 500 / Android 17: 138 + 136 px
// of WebView padding, yet the page still got the whole screen), so the shell
// hands the real insets to the page as --native-inset-*; tokens.css takes
// max(env(), native) and adds the user's 额外留白 on top. MainActivity pushes a
// new value on every change (rotation, bars shown / hidden, gesture navigation)
// through window.__fanqieApplyNativeInsets; get_mobile_status carries the same
// value for start-up. The last value is cached so a cold start does not flash
// under the bars before the first push arrives.
const NATIVE_SAFE_AREA_STORAGE_KEY = 'nativeSafeAreaInsets';
const NATIVE_SAFE_AREA_SIDES = ['top', 'right', 'bottom', 'left'];

function normalizeNativeSafeArea(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const result = {};
  for (const side of NATIVE_SAFE_AREA_SIDES) {
    const value = Number(raw[side]);
    if (!Number.isFinite(value) || value < 0 || value > 400) return null;
    result[side] = Math.round(value * 100) / 100;
  }
  return result;
}

function applyNativeSafeArea(raw, { persist = true } = {}) {
  const insets = normalizeNativeSafeArea(raw);
  if (!insets) return false;
  const root = document.documentElement;
  for (const side of NATIVE_SAFE_AREA_SIDES) {
    root.style.setProperty(`--native-inset-${side}`, `${insets[side]}px`);
  }
  // #462：沉浸模式下系统没收起状态栏（部分墨水屏 ROM），原生层已经按它留出顶部，
  // 这里再把应用内状态条收起来，免得在真状态栏下面再画一条。
  const statusBarShown = raw.statusBarShown === true;
  try { document.body?.classList.toggle('platform-status-bar-shown', statusBarShown); } catch (_) { /* 只影响状态条 */ }
  // #481：原生层把 WebView 底边抬到了键盘上沿，导航栏被键盘挡住，底部不用再给它
  // 留位置；键盘开着时也收起底部标签栏，把高度留给正在输入的面板。不缓存这个状态。
  applyAndroidKeyboard(Number(raw.keyboard) > 0);
  state.nativeSafeArea = insets;
  if (persist) {
    try { localStorage.setItem(NATIVE_SAFE_AREA_STORAGE_KEY, JSON.stringify(statusBarShown ? { ...insets, statusBarShown } : insets)); } catch (_) { /* 只是缓存 */ }
  }
  if (typeof updateReaderFooterMetrics === 'function' && state.reader?.open) {
    try { updateReaderFooterMetrics(); } catch (_) { /* 布局刷新失败不影响阅读 */ }
  }
  if (typeof scheduleLayoutDiagnostics === 'function') scheduleLayoutDiagnostics('native-insets');
  return true;
}

function applyStoredNativeSafeArea() {
  let stored = null;
  try { stored = localStorage.getItem(NATIVE_SAFE_AREA_STORAGE_KEY); } catch (_) { return false; }
  if (!stored) return false;
  try { return applyNativeSafeArea(JSON.parse(stored), { persist: false }); } catch (_) { return false; }
}

function applyAndroidKeyboard(open) {
  const body = document.body;
  if (!body) return;
  const was = body.classList.contains('android-keyboard-open');
  body.classList.toggle('android-keyboard-open', open);
  if (open && !was) keepFocusedInputVisible();
}

// #481：WebView 变矮后，把正在输入的框滚到看得见的地方（听书面板这种固定定位、
// 自己滚动的面板，WebView 不一定替它滚）。已经看得见时 nearest 什么也不做。
function keepFocusedInputVisible() {
  const run = () => {
    const el = document.activeElement;
    if (!el || el === document.body || typeof el.scrollIntoView !== 'function') return;
    if (!el.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) { /* 只是滚动 */ }
  };
  // 等 WebView 按新高度排完版再滚；再补一次，防止键盘动画中途测到旧高度。
  requestAnimationFrame(() => requestAnimationFrame(run));
  setTimeout(run, 320);
}

window.addEventListener('resize', () => {
  if (document.body?.classList.contains('android-keyboard-open')) keepFocusedInputVisible();
});

// 原生层随时推送（转屏、显示 / 隐藏导航栏、切换手势导航）。
window.__fanqieApplyNativeInsets = (raw) => applyNativeSafeArea(raw);

// #475：上次是系统省电策略结束了应用（小米 HyperOS 的 ScreenOffCPUCheckKill：熄屏
// 25 分钟里 CPU 超过 2% 就杀）。用户看到的是“听书突然停了、再打开像闪退”，应用自己
// 没法改，只能请用户在系统里放宽。原生层每条退出记录只报一次，所以这里也只弹一次；
// 已经有对话框开着时等它关掉再弹，最多等 2 分钟。
const POWER_SAVER_KILL_TITLE = '听书被系统省电策略停掉了';
const POWER_SAVER_KILL_MESSAGE = '上次锁屏听书时，系统因为“熄屏时耗电”结束了本应用，所以声音停了、再打开要重新启动。想锁屏一直听，请在应用信息页把“省电策略”改成“无限制”（小米 / 红米），或关掉本应用的电池优化。';

function schedulePowerSaverKillNotice(attempt = 0) {
  if (state.powerSaverKillNoticeShown) return;
  const dialogOpen = dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden');
  if (dialogOpen || document.visibilityState === 'hidden') {
    if (attempt < 24) window.setTimeout(() => schedulePowerSaverKillNotice(attempt + 1), 5000);
    return;
  }
  state.powerSaverKillNoticeShown = true;
  void showPowerSaverKillNotice();
}

async function showPowerSaverKillNotice() {
  const open = await showConfirm({
    title: POWER_SAVER_KILL_TITLE,
    message: POWER_SAVER_KILL_MESSAGE,
    confirmText: '去设置',
    cancelText: '知道了',
  });
  if (!open) return;
  try {
    await api('open_app_settings');
  } catch (error) {
    showErrorToast(error, '无法打开应用信息设置页');
  }
}

// #480：上次是系统在后台更新了 WebView（Android System WebView / Chrome），按系统规则
// 正在用它的应用都会被结束。锁屏听书时看上去就是“突然停了、像闪退”，其实不是应用的
// 问题，也不用改设置，告诉用户一声就行。同样每条退出记录只弹一次；和省电策略的提示
// 同时出现时只弹省电策略那条（那条用户能处理）。
const WEBVIEW_UPDATE_KILL_TITLE = '系统更新网页组件时结束了本应用';
const WEBVIEW_UPDATE_KILL_MESSAGE = '上次使用时，系统在后台更新了网页显示组件（Android System WebView），按系统规则会结束所有正在用它的应用，所以听书突然停了、再打开要重新启动。这不是本应用闪退，组件更新完就不会再这样，重新打开接着听就行。';

function scheduleWebViewUpdateKillNotice(attempt = 0) {
  if (state.webViewUpdateKillNoticeShown || state.powerSaverKillNoticeShown) return;
  const dialogOpen = dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden');
  if (dialogOpen || document.visibilityState === 'hidden') {
    if (attempt < 24) window.setTimeout(() => scheduleWebViewUpdateKillNotice(attempt + 1), 5000);
    return;
  }
  state.webViewUpdateKillNoticeShown = true;
  void showConfirm({
    title: WEBVIEW_UPDATE_KILL_TITLE,
    message: WEBVIEW_UPDATE_KILL_MESSAGE,
    confirmText: '知道了',
    hideCancel: true,
  });
}

function scheduleMobileSystemStatus() {
  if (state.mobileStatusTimer) window.clearTimeout(state.mobileStatusTimer);
  state.mobileStatusTimer = window.setTimeout(() => {
    state.mobileStatusTimer = 0;
    void refreshMobileSystemStatus();
  }, 30000);
}

async function refreshMobileSystemStatus() {
  if (!isAndroidShell()) return;
  // #495：锁屏、切到后台时状态栏看不见，不再每 30 秒问一次原生层、量一次布局。
  // 小米 HyperOS 熄屏时 CPU 用多了会结束应用；回到前台时由 visibilitychange 马上刷新。
  if (document.visibilityState === 'hidden' && state.mobileStatus?.checkedOnce) {
    if (state.mobileStatusTimer) window.clearTimeout(state.mobileStatusTimer);
    state.mobileStatusTimer = 0;
    return;
  }
  try {
    const payload = await api('get_mobile_status');
    state.mobileStatus = {
      ...state.mobileStatus,
      ...(payload && typeof payload === 'object' ? payload : {}),
      online: payload?.online == null ? navigator.onLine : Boolean(payload.online),
      checkedOnce: true,
    };
    applyAndroidNavBarHeight(payload?.navigation_bar_height);
    applyNativeSafeArea(payload?.safe_area_insets);
    if (payload?.previous_exit_power_kill) schedulePowerSaverKillNotice();
    else if (payload?.previous_exit_webview_update) scheduleWebViewUpdateKillNotice();
  } catch (_) {
    state.mobileStatus = { ...state.mobileStatus, online: navigator.onLine };
  }
  renderMobileSystemBar();
  scheduleLayoutDiagnostics('mobile-status');
  scheduleMobileSystemStatus();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden' && isAndroidShell() && state.mobileStatus?.checkedOnce && !state.mobileStatusTimer) {
    void refreshMobileSystemStatus();
  }
});

function usesSingleDiscoverPane() {
  return window.matchMedia?.('(max-width: 980px)').matches ?? false;
}

function setDiscoverPane(pane) {
  const detailActive = pane === 'detail';
  const changed = dom.discoverGrid?.classList.contains('detail-active') !== detailActive;
  dom.discoverGrid?.classList.toggle('detail-active', detailActive);
  dom.discoverGrid?.setAttribute('data-pane', detailActive ? 'detail' : 'search');
  const singlePane = usesSingleDiscoverPane();
  for (const [panel, hidden] of [
    [dom.discoverSearchPanel, detailActive],
    [dom.discoverDetailPanel, !detailActive],
  ]) {
    if (!panel) continue;
    if (singlePane) {
      panel.setAttribute('aria-hidden', hidden ? 'true' : 'false');
      panel.inert = hidden;
    } else {
      panel.removeAttribute('aria-hidden');
      panel.inert = false;
    }
  }
  if (detailActive && changed && dom.bookDetailPanel) {
    dom.bookDetailPanel.scrollTop = 0;
  }
}

function currentTauriWindow() {
  try {
    return window.__TAURI__?.window?.getCurrentWindow?.() || null;
  } catch (_) {
    return null;
  }
}

// Issue #463：电脑版小窗模式。标题栏的小窗按钮把窗口缩成竖条（默认 420×640，放在屏幕右下角，
// 可选置顶），再点一下恢复原来的位置和大小；小窗的位置和大小由 Rust 端记住。两个开关只存在本机。
const MINI_WINDOW_BUTTON_STORAGE_KEY = 'miniWindowButton';
const MINI_WINDOW_ON_TOP_STORAGE_KEY = 'miniWindowOnTop';

function readMiniWindowFlag(key) {
  try { return localStorage.getItem(key) !== '0'; } catch (_) { return true; }
}

function writeMiniWindowFlag(key, value) {
  try {
    if (value === false) localStorage.setItem(key, '0');
    else localStorage.removeItem(key);
  } catch (_) { /* 存储不可用时只在本次生效 */ }
}

function miniWindowSupported() {
  return isTauriRuntime() && isDesktopShell();
}

// 和老板键一样是桌面窗口自己的动作，直接走 Tauri dispatch，不经过 api() 的后端接口契约。
async function miniWindowInvoke(action, payload = {}) {
  return window.__TAURI__.core.invoke('dispatch', { action, payload });
}

function syncMiniWindowControls() {
  const supported = miniWindowSupported();
  const active = state.miniWindow === true;
  // 关掉按钮时，正在小窗里也留着它，免得退不出来。
  const show = supported && (active || readMiniWindowFlag(MINI_WINDOW_BUTTON_STORAGE_KEY));
  const label = translateUiText(active ? '退出小窗' : '小窗');
  for (const button of [dom.windowMiniButton, dom.readerWindowMiniButton]) {
    if (!button) continue;
    button.hidden = !show;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  document.body.classList.toggle('mini-window', active);
  if (dom.miniWindowSettingsCard) dom.miniWindowSettingsCard.hidden = !supported;
  if (dom.settingsMiniWindowButton) dom.settingsMiniWindowButton.checked = readMiniWindowFlag(MINI_WINDOW_BUTTON_STORAGE_KEY);
  if (dom.settingsMiniWindowOnTop) dom.settingsMiniWindowOnTop.checked = readMiniWindowFlag(MINI_WINDOW_ON_TOP_STORAGE_KEY);
}

function applyMiniWindowStatus(status) {
  state.miniWindow = status?.mini === true;
  syncMiniWindowControls();
  window.setTimeout(refreshMaximizeButtonState, 120);
}

async function toggleMiniWindow(force) {
  if (!miniWindowSupported()) return;
  const payload = { on_top: readMiniWindowFlag(MINI_WINDOW_ON_TOP_STORAGE_KEY) };
  if (typeof force === 'boolean') payload.mini = force;
  try {
    applyMiniWindowStatus(await miniWindowInvoke('window_mini_set', payload));
  } catch (error) {
    showToast(`${translateUiText('切换小窗失败')}：${error?.message || error}`, 'error');
  }
}

async function initMiniWindow() {
  syncMiniWindowControls();
  if (!miniWindowSupported()) return;
  try {
    // 页面重新加载时窗口可能还在小窗里。
    applyMiniWindowStatus(await miniWindowInvoke('window_mini_get'));
  } catch (_) { /* 旧版本没有这个接口 */ }
}

function setMiniWindowButton(value) {
  writeMiniWindowFlag(MINI_WINDOW_BUTTON_STORAGE_KEY, value === true);
  syncMiniWindowControls();
}

function setMiniWindowOnTop(value) {
  writeMiniWindowFlag(MINI_WINDOW_ON_TOP_STORAGE_KEY, value === true);
  syncMiniWindowControls();
  // 正在小窗里就马上生效。
  if (state.miniWindow) void toggleMiniWindow(true);
}

function setupWindowControls() {
  if (!isDesktopShell()) return;
  document.body.classList.add('desktop-shell');
  void initMiniWindow();
  refreshMaximizeButtonState();
  window.addEventListener('resize', () => {
    window.clearTimeout(setupWindowControls._resizeTimer);
    setupWindowControls._resizeTimer = window.setTimeout(refreshMaximizeButtonState, 150);
  });
}

async function minimizeCurrentWindow() {
  const tauriWindow = currentTauriWindow();
  if (tauriWindow) await tauriWindow.minimize();
  else window.runtime?.WindowMinimise?.();
}

async function closeCurrentWindow() {
  const tauriWindow = currentTauriWindow();
  if (tauriWindow) {
    await tauriWindow.close();
    return;
  }
  if (window.runtime?.Quit) {
    window.runtime.Quit();
    return;
  }
  window.close();
}

// 窗口拖动：topbar 与阅读器标题栏整条都是拖动区，只有交互控件例外。
// 这里刻意不再叠加 data-tauri-drag-region。官方原生处理只认“直接命中”的
// 元素，而本函数用 closest() 判定子树；两者同时命中时会在一次 mousedown 里
// 连续调用两次 startDragging，Windows 上表现为窗口跟手发涩、拖不动。
async function startWindowDragging(event) {
  if (!isTauriRuntime() || event.buttons !== 1 || event.detail > 1) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest('button, input, select, textarea, a, [role="button"], .window-controls')) return;
  const tauriWindow = currentTauriWindow();
  if (!tauriWindow?.startDragging) return;
  event.preventDefault();
  try {
    await tauriWindow.startDragging();
  } catch (_) {
    // Ignore platforms that expose a decorated/native title bar instead.
  }
}

function readLocalSessionToken() {
  try {
    const hash = String(window.location.hash || '').replace(/^#/, '');
    const params = new URLSearchParams(hash);
    const token = String(params.get('session') || window.__FANQIE_LOCAL_SESSION__ || '').trim();
    if (token) {
      window.sessionStorage.setItem(LOCAL_SESSION_STORAGE_KEY, token);
      if (window.location.hash) {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        window.history.replaceState(null, '', cleanUrl);
      }
      return token;
    }
    const cachedToken = window.sessionStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
    if (!cachedToken) return '';
    return cachedToken;
  } catch (error) {
    return '';
  }
}

function setBootMessage(message) {
  setTextIfChanged(dom.bootMessage, 'bootMessage', message || '正在载入...');
}

function setAppReady() {
  document.body.classList.add('app-ready');
  document.body.classList.remove('app-booting');
}

function buildSocketUrl(path) {
  const url = new URL(path, window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (state.localSessionToken) {
    url.searchParams.set('session', state.localSessionToken);
  }
  return url.toString();
}

function rejectPendingRequests(message = '连接已断开，请稍后重试') {
  for (const [requestId, pending] of pendingRequests.entries()) {
    window.clearTimeout(pending.timer);
    pending.reject(createApiError({ message, status: 503 }));
    pendingRequests.delete(requestId);
  }
}

function resolveStateStreamWaiters() {
  const waiters = [...state.stateStreamWaiters];
  state.stateStreamWaiters = [];
  waiters.forEach((waiter) => {
    window.clearTimeout(waiter.timer);
    waiter.resolve();
  });
}

function createApiError(payload = {}) {
  const errorPayload = payload && typeof payload === 'object' ? payload : { message: String(payload || '操作失败，请稍后重试') };
  const message = String(errorPayload.message || errorPayload.detail || '操作失败，请稍后重试');
  const error = new Error(message);
  error.status = Number(errorPayload.status || 500);
  error.retryAfter = Number(errorPayload.retry_after || 0);
  error.payload = errorPayload;
  error.code = errorPayload.code || errorPayload.error_code || '';
  error.conflict = errorPayload.conflict || null;
  return error;
}

// 后端还在启动时，Tauri 在取 dispatch 的 State<AppState> 参数这一步就失败，报的是：
//   state not managed for field `state` on command `dispatch`. You must call `.manage()` before using this command
// （tauri crates/tauri/src/state.rs，lib.rs 里 setup 跑完 app.manage(state) 之前都会这样）。
// 只认这一句：它出现时 dispatch 的函数体一行都没跑，读写操作重试都不会重复执行。
// 其它任何错误（哪怕文字里带 initializ / not ready）都说明请求已经进了后端，
// 写操作可能已经生效，一律不重试，直接报给用户。
const BACKEND_STARTING_ERROR_CODE = 'backend_starting';

function isTransientBootDispatchError(message) {
  const text = String(message || '');
  return /state not managed for field `?state`? on command `?dispatch`?/i.test(text);
}

// api() 把启动期错误换成了人话，外层再判断时看 code，不看文字。
function isBackendStartingError(error) {
  if (!error) return false;
  if (error.code === BACKEND_STARTING_ERROR_CODE) return true;
  return isTransientBootDispatchError(typeof error === 'string' ? error : error.message);
}

function friendlyDispatchErrorMessage(message) {
  if (isTransientBootDispatchError(message)) return '应用正在初始化，请稍后再试';
  return String(message || '操作失败，请稍后重试');
}

function sleepMs(value) {
  return new Promise((resolve) => window.setTimeout(resolve, Math.max(0, Number(value) || 0)));
}

function waitForStateStream(timeoutMs = 10000) {
  if (isTauriRuntime()) return Promise.resolve();
  const stream = state.stateStream;
  if (stream && stream.readyState === WebSocket.OPEN) return Promise.resolve();
  connectStateStream();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      state.stateStreamWaiters = state.stateStreamWaiters.filter((item) => item.resolve !== resolve);
      reject(createApiError({ message: '实时连接暂不可用，请稍后重试', status: 503 }));
    }, timeoutMs);
    state.stateStreamWaiters.push({ resolve, reject, timer });
  });
}

async function api(action, payload = {}) {
  if (isTauriRuntime()) {
    const attempts = action === 'bootstrap' ? 8 : 5;
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await window.__TAURI__.core.invoke('dispatch', { action, payload: payload || {} });
      } catch (error) {
        let parsed = error;
        if (typeof error === 'string') {
          try {
            parsed = JSON.parse(error);
          } catch (_) {
            parsed = { message: error };
          }
        }
        const message = String(parsed?.message || parsed?.detail || error || '');
        lastError = parsed;
        const starting = isTransientBootDispatchError(message);
        // 只有“后端还没 manage 好”这一种错误会重试：那时命令没有执行，重试是安全的。
        if (starting && attempt + 1 < attempts) {
          await sleepMs(250 * (attempt + 1));
          continue;
        }
        const base = (parsed && typeof parsed === 'object') ? parsed : {};
        throw createApiError({
          ...base,
          ...(starting ? { code: BACKEND_STARTING_ERROR_CODE, status: 503 } : {}),
          message: friendlyDispatchErrorMessage(message),
        });
      }
    }
    const fallback = String(lastError?.message || lastError?.detail || '');
    throw createApiError({ message: friendlyDispatchErrorMessage(fallback) });
  }
  await waitForStateStream();
  const requestId = `req-${Date.now()}-${++state.stateRequestSeq}`;
  
  // Dynamically retrieve timeout from server bootstrap configuration, with safe defaults
  let timeoutMs = 120000; // safe fallback (120 seconds)
  if (state.app && state.app.api_timeouts_ms) {
    const configuredTimeout = state.app.api_timeouts_ms[action] || state.app.api_timeouts_ms['default'];
    if (configuredTimeout) {
      // Add a 5-second safety padding to ensure the server-side timeout
      // fires first and propagates its specific error message over the WebSocket
      timeoutMs = configuredTimeout + 5000;
    }
  } else {
    // If not bootstrapped yet, use action-specific hardcoded overrides matching known server limits + padding
    if (action === 'book_detail' || action === 'chapter_content') {
      timeoutMs = 95000; // 90s server timeout + 5s padding
    } else if (action === 'search') {
      timeoutMs = 65000;  // 60s server timeout + 5s padding
    }
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(createApiError({ message: '服务端响应超时，请稍后重试', status: 504 }));
    }, timeoutMs);
    pendingRequests.set(requestId, { resolve, reject, timer });
    try {
      state.stateStream.send(JSON.stringify({ type: 'request', id: requestId, action, payload: payload || {} }));
    } catch (error) {
      window.clearTimeout(timer);
      pendingRequests.delete(requestId);
      reject(createApiError({ message: '实时连接已断开，请稍后重试', status: 503 }));
    }
  });
}

// 无封面时的首字占位：取原文首个字符（按码点，emoji 不劈半）再转义。
// 之前对已转义的书名 slice(0, 1)，“<”“&”开头的书名会只露出一个“&”。
function coverInitialMarkup(text) {
  const first = Array.from(String(text || '').trim())[0] || '书';
  return escapeHtml(first);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Issue #355：官方书架视图（全部/分组/出版 + 当前分组）跨启动保留，
// 无论启动页是哪个，下次进入书架都回到上次的位置（读取见 state 初始化）。
// Issue #402：未分组的本地书在分组墙上也有一张卡，用这个占位值和真实分组名区分。
const LOCAL_UNGROUPED_KEY = '__ungrouped__';

function saveLocalBookshelfView() {
  try {
    localStorage.setItem('localBookshelfView', JSON.stringify({
      filter: state.localBookshelfFilter,
      kind: state.localBookshelfKindFilter,
      group: state.localBookshelfFilter === 'group' ? String(state.localBookshelfGroup || '') : '',
    }));
  } catch (_) { /* 存储不可用时忽略 */ }
}

function saveOfficialBookshelfView() {
  try {
    localStorage.setItem('officialBookshelfView', JSON.stringify({
      filter: state.officialBookshelfFilter,
      group: state.officialBookshelfFilter === 'group' ? String(state.officialBookshelfGroup || '') : '',
    }));
  } catch (_) { /* 存储不可用时忽略 */ }
}

function saveOfficialGroupSort() {
  try {
    localStorage.setItem('officialGroupSort', JSON.stringify(state.officialGroupSort));
  } catch (_) { /* 存储不可用时忽略 */ }
}

function encodeData(value) {
  return encodeURIComponent(String(value ?? ''));
}

function decodeData(value) {
  return decodeURIComponent(String(value ?? ''));
}

function safeExternalUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const url = new URL(text, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.toString();
  } catch (error) {
    return '';
  }
}

function resolveContentUrl(value, baseUrl = '', { allowData = false } = {}) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    const fallbackBase = String(baseUrl || window.location.origin).trim() || window.location.origin;
    const url = new URL(text, fallbackBase);
    const allowedProtocols = allowData ? ['http:', 'https:', 'data:'] : ['http:', 'https:'];
    if (!allowedProtocols.includes(url.protocol)) return '';
    if (url.protocol === 'data:' && !String(text).trim().toLowerCase().startsWith('data:image/')) return '';
    return url.toString();
  } catch (error) {
    return '';
  }
}

function formatDate(value) {
  if (!value) return '--';
  const date = typeof value === 'number' ? new Date(value < 1e12 ? value * 1000 : value) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(currentUiLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function textKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^0-9a-z\u4e00-\u9fa5]+/g, '');
}

function formatVersionLabel(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.toLowerCase().startsWith('v') ? text : `v${text}`;
}

function formatBookDisplayLabel(bookName, author, bookId, fallback = '未知书籍') {
  const parts = [];
  const normalizedBookName = String(bookName || '').trim();
  const normalizedAuthor = String(author || '').trim();
  const normalizedBookId = String(bookId || '').trim();
  if (normalizedBookName) parts.push(normalizedBookName);
  if (normalizedAuthor) parts.push(normalizedAuthor);
  if (normalizedBookId) parts.push(`ID ${normalizedBookId}`);
  return parts.length ? parts.join(' / ') : String(fallback || '').trim();
}

function formatStoragePathForDisplay(value) {
  const formatter = window.LocalBackendViewModel?.formatStoragePath;
  return typeof formatter === 'function' ? formatter(value) : String(value ?? '').trim();
}

function localJobDisplay(job) {
  const payload = job || {};
  if (payload.kind === 'batch') return String(payload.display_label || '批量下载任务').trim();
  return formatBookDisplayLabel(
    payload.book_name || '',
    payload.author || '',
    payload.book_id || '',
    payload.display_label || payload.book_id || '单本下载任务',
  );
}

function parseCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const count = Number(value);
  return Number.isFinite(count) ? count : null;
}

function formatWordCount(value) {
  const count = parseCount(value);
  if (count === null) return translateUiText('字数未知');
  const locale = currentUiLocale();
  if (locale.startsWith('en')) {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M words`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K words`;
    return `${new Intl.NumberFormat(locale).format(count)} words`;
  }
  if (locale.startsWith('ru')) {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)} млн слов`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)} тыс. слов`;
    return `${new Intl.NumberFormat(locale).format(count)} слов`;
  }
  if (count >= 100000000) return `${(count / 100000000).toFixed(1)} 亿字`;
  if (count >= 10000) return `${(count / 10000).toFixed(1)} 万字`;
  return `${count} 字`;
}

function formatNumber(value) {
  return new Intl.NumberFormat(currentUiLocale()).format(Number(value || 0));
}

function formatChapterCount(value) {
  const count = parseCount(value);
  if (count === null) return translateUiText('章节未知');
  const locale = currentUiLocale();
  if (locale.startsWith('en')) return `${formatNumber(count)} chapters`;
  if (locale.startsWith('ru')) return `${formatNumber(count)} глав`;
  return `${formatNumber(count)} 章`;
}

function formatReadingDuration(value) {
  const formatter = window.LocalBackendViewModel?.formatReadingDuration;
  if (typeof formatter === 'function') return translateUiText(formatter(value));
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const formatted = hours > 0
    ? `${hours} 小时 ${minutes} 分`
    : minutes > 0
      ? `${minutes} 分 ${total % 60} 秒`
      : `${total % 60} 秒`;
  return translateUiText(formatted);
}

function isLocalBook(bookId) {
  return Boolean(window.LocalBackendViewModel?.isLocalBookId?.(bookId));
}

async function importLocalTxtFile(file) {
  if (!file || state.localTxtImportBusy) return;
  state.localTxtImportBusy = true;
  if (dom.importLocalTxtButton) dom.importLocalTxtButton.disabled = true;
  try {
    const route = checkLocalImportFile(file);
    const result = await withUserAction('正在导入本地书籍...', () => importCheckedLocalFile(file, route));
    if (!result) return;
    applyLocalImportResult(result);
    state.bookshelfSource = 'local';
    setView('bookshelf');
    renderBookshelf();
    showToast('本地书籍已导入，可离线阅读', 'success');
    openReader(result.book_id, result.book_name);
  } catch (error) {
    showErrorToast(error, '本地书籍导入失败', { keepDetail: true });
  } finally {
    state.localTxtImportBusy = false;
    if (dom.importLocalTxtButton) dom.importLocalTxtButton.disabled = false;
    if (dom.localTxtFileInput) dom.localTxtFileInput.value = '';
  }
}

// #468：导入前的检查（扩展名、大小）。返回这一本走哪条导入路。
// 抛出的错误照旧是已翻译的文字（单本导入直接弹出来）；sourceText 留着中文原文，
// 批量导入的结果对话框按原文再翻译，免得把已经是英文的提示又当成“技术细节”包一层。
function localImportCheckError(source) {
  const error = new Error(translateUiText(source));
  error.sourceText = source;
  return error;
}

function checkLocalImportFile(file) {
  if (!file || !/\.(txt|epub)$/i.test(String(file.name || ''))) throw localImportCheckError('请选择 TXT 或 EPUB 文件');
  // 增强 TXT 导入打开时，TXT 分块上传给后端解析（最多 256 MiB）；EPUB 和关闭时都走原来的路。
  const enhancedTxt = /\.txt$/i.test(file.name) && txtImportEnhancedEnabled();
  if (enhancedTxt) {
    if (file.size > window.LocalBackendViewModel.MAX_LOCAL_TXT_UPLOAD_BYTES) {
      throw localImportCheckError('TXT 文件过大，单本最多支持 256 MiB');
    }
  } else if (file.size > window.LocalBackendViewModel.MAX_LOCAL_TXT_BYTES) {
    throw localImportCheckError('本地文件过大，单本最多支持 32 MiB');
  }
  return { enhancedTxt };
}

async function importCheckedLocalFile(file, { enhancedTxt }) {
  if (enhancedTxt) {
    return window.LocalBackendViewModel.uploadLocalTxt(file, (action, payload) => api(action, payload));
  }
  const buffer = await file.arrayBuffer();
  if (/\.epub$/i.test(file.name)) {
    const data_base64 = window.LocalBackendViewModel.encodeLocalEpub(buffer);
    return api('import_local_epub', { filename: file.name, data_base64 });
  }
  const content = window.LocalBackendViewModel.decodeLocalTxt(buffer);
  return api('import_local_txt', { filename: file.name, content });
}

function applyLocalImportResult(result) {
  if (Array.isArray(result.bookshelf)) state.bookshelf = result.bookshelf;
  if (result.offline_book) state.offlineBooks[result.book_id] = result.offline_book;
}

// #468：一次选了多个文件。按顺序一本一本导入，某一本失败只记下原因、接着导下一本；
// 全部走完后回到本地书架，用一个对话框逐个列出每个文件成功还是失败（失败附原因）。
// 只选了一个文件时照旧：导入完直接打开阅读。
async function importLocalTxtFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length <= 1) {
    await importLocalTxtFile(files[0]);
    return;
  }
  if (state.localTxtImportBusy) return;
  state.localTxtImportBusy = true;
  if (dom.importLocalTxtButton) dom.importLocalTxtButton.disabled = true;
  const outcomes = [];
  try {
    const finished = await withUserAction(localImportProgressText(1, files.length), async () => {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        setGlobalBusy(true, localImportProgressText(index + 1, files.length));
        try {
          const result = await importCheckedLocalFile(file, checkLocalImportFile(file));
          if (!result || !result.book_id) throw new Error('本地书籍导入失败');
          applyLocalImportResult(result);
          outcomes.push({ name: file.name, ok: true, bookName: String(result.book_name || '') });
        } catch (error) {
          const reason = error && error.sourceText ? error.sourceText : userErrorText(error, '本地书籍导入失败', { keepDetail: true });
          outcomes.push({ name: file.name, ok: false, reason });
        }
      }
      return true;
    });
    if (!finished) return;
    if (outcomes.some((item) => item.ok)) {
      state.bookshelfSource = 'local';
      setView('bookshelf');
      renderBookshelf();
    }
    void showConfirm({
      title: '本地导入结果',
      message: localImportReportText(outcomes),
      confirmText: '知道了',
      hideCancel: true,
    });
  } catch (error) {
    showErrorToast(error, '本地书籍导入失败', { keepDetail: true });
  } finally {
    state.localTxtImportBusy = false;
    if (dom.importLocalTxtButton) dom.importLocalTxtButton.disabled = false;
    if (dom.localTxtFileInput) dom.localTxtFileInput.value = '';
  }
}

function localImportProgressText(current, total) {
  return `正在导入本地书籍（${current}/${total}）...`;
}

// 对话框正文按当前语言拼好：每行一个文件，文件名原样保留，失败原因单独翻译。
function localImportReportText(outcomes) {
  const succeeded = outcomes.filter((item) => item.ok);
  const failed = outcomes.filter((item) => !item.ok);
  const colon = currentUiLocale().startsWith('zh') ? '：' : ': ';
  const lines = [translateUiText(`导入完成：成功 ${succeeded.length} 本，失败 ${failed.length} 本`)];
  if (failed.length) {
    lines.push('', translateUiText('导入失败：'));
    failed.forEach((item) => lines.push(`· ${item.name}${colon}${translateUiText(item.reason)}`));
  }
  if (succeeded.length) {
    lines.push('', translateUiText('导入成功：'));
    succeeded.forEach((item) => {
      const stem = item.name.replace(/\.(txt|epub)$/i, '');
      lines.push(item.bookName && item.bookName !== stem ? `· ${item.name} → 《${item.bookName}》` : `· ${item.name}`);
    });
  }
  return lines.join('\n');
}

function offlineBookSummary(bookId) {
  return state.offlineBooks?.[String(bookId || '')] || null;
}

function hasOfflineBookContent(bookId) {
  const summary = offlineBookSummary(bookId);
  return Boolean(summary && Number(summary.cached_chapters || 0) > 0);
}

function readingTimeSummary(bookId) {
  const key = String(bookId || '');
  const value = state.readingTime?.[key];
  return {
    total_seconds: 0,
    cloud_total_seconds: null,
    cloud_updated_at: 0,
    pending_seconds: 0,
    last_sync_error: '',
    ...(value && typeof value === 'object' ? value : {}),
  };
}

// #489：“云端”是番茄账号在官方 App 里读这本书的累计时长。本 App 的阅读时长只记在本机、
// 不上传，只在本 App 里读的书这里永远是 0，显示出来只占地方。所以只有官方那边真有时长
// （大于 0）时才显示；阅读器底栏不再单独显示它，“累计”里已经取了本机和云端里大的那个。
function cloudReadingSeconds(summary) {
  const value = Math.floor(Number(summary?.cloud_total_seconds) || 0);
  return value > 0 ? value : null;
}

function readingTimeProgressMarkup(bookId) {
  const summary = readingTimeSummary(bookId);
  const pendingFromState = Number(state.pendingReadingTime?.[String(bookId || '')]?.seconds || 0);
  const pending = Math.max(
    0,
    Math.floor(Number(summary.pending_seconds || 0) || 0),
    Math.floor(pendingFromState || 0),
  );
  const cloud = cloudReadingSeconds(summary);
  const parts = [escapeHtml(translateUiText(`本机阅读：${formatReadingDuration(summary.total_seconds || 0)}`))];
  if (cloud !== null) parts.push(escapeHtml(translateUiText(`云端：${formatReadingDuration(cloud)}`)));
  // 本机时长只在本机统计，从不上传；有待同步的阅读时，只表示章节进度还没写回官方。
  if (pending > 0) parts.push(`<span class="reading-time-pending">${escapeHtml(translateUiText('官方进度待同步'))}</span>`);
  const retryTitle = summary.last_sync_error ? translateUiText('阅读时长同步待重试') : '';
  return `<div class="bookshelf-card-progress reading-time-progress" title="${escapeHtml(retryTitle)}">${parts.join(' · ')}</div>`;
}

// 段评、章评、书评操作按钮的图标：和导航图标同一套线框 SVG，跟随文字颜色，不用 emoji。
const UI_ICON_THUMB_UP = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.58 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2zM9 9l4.34-4.34L12 10h9v2l-3 7H9V9zM1 9h4v12H1z"/></svg>';
const UI_ICON_THUMB_DOWN = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm0 12l-4.34 4.34L12 14H3v-2l3-7h9v10zm4-12h4v12h-4z"/></svg>';
const UI_ICON_CHAT = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>';

function readingTimeMetaMarkup(bookId) {
  const summary = readingTimeSummary(bookId);
  const pending = Math.max(
    Math.floor(Number(summary.pending_seconds || 0) || 0),
    Math.floor(Number(state.pendingReadingTime?.[String(bookId || '')]?.seconds || 0) || 0),
  );
  const cloud = cloudReadingSeconds(summary);
  const total = Math.max(0, Number(summary.total_seconds || 0) || 0);
  // 还没读过（本机 0 秒、没有云端时长、没有待同步）时不显示这一项，免得详情页挂一个“0 秒”。
  if (total <= 0 && cloud === null && pending <= 0) return '';
  const parts = [translateUiText(`本机阅读 ${formatReadingDuration(total)}`)];
  if (cloud !== null) parts.push(translateUiText(`云端 ${formatReadingDuration(cloud)}`));
  if (pending > 0) parts.push(translateUiText('官方进度待同步'));
  return parts.map((part, index) => `<span class="meta-chip${index === parts.length - 1 && pending > 0 ? ' warning' : ''}">${escapeHtml(part)}</span>`).join('');
}

function offlineCacheLabel(bookId) {
  const summary = offlineBookSummary(bookId);
  if (!summary) return '缓存离线';
  if (summary.complete) return '更新离线';
  return summary.cached_chapters > 0 ? '继续缓存' : '缓存离线';
}

function offlineCacheProgressMarkup(bookId) {
  const summary = offlineBookSummary(bookId);
  if (!summary) return '';
  const cached = Number(summary.cached_chapters || 0);
  const total = Number(summary.total_chapters || 0);
  const label = summary.complete ? '离线可读' : `已缓存 ${formatNumber(cached)}/${formatNumber(total)} 章`;
  return `<div class="bookshelf-card-progress offline-progress" title="${escapeHtml(label)}">${escapeHtml(label)}</div>`;
}

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, Math.max(0, Number(ms || 0)));
  });
}

function applyPreferences(preferences, options = {}) {
  if (!preferences || typeof preferences !== 'object') return;
  // Stream/bootstrap snapshots (including a save's broadcast) must not erase
  // edits made while a debounced or in-flight save is still pending.
  if (state.settingsDirty) return;
  if (preferences.startup_page !== undefined || options.force) {
    state.settingsForm.startup_page = ['search', 'local_bookshelf', 'official_bookshelf'].includes(preferences.startup_page)
      ? preferences.startup_page : 'search';
  }
  const downloadPreferences = preferences.download_preferences;
  if (downloadPreferences && typeof downloadPreferences === 'object') {
    // An empty save directory stays empty: the user picks it, we never guess.
    const saveDir = downloadPreferences.save_dir || '';
    const fileFormat = ['txt', 'epub'].includes(downloadPreferences.file_format) ? downloadPreferences.file_format : 'txt';
    state.settingsForm.save_dir = saveDir;
    state.settingsForm.file_format = fileFormat;
    state.settingsForm.filename_template = downloadPreferences.filename_template ?? '{title} - {author}';
    state.settingsForm.auto_check_download_updates = downloadPreferences.auto_check_download_updates !== false;
    state.settingsForm.log_enabled = true;
    if (downloadPreferences.include_chapter_update_time !== undefined) {
      state.settingsForm.include_chapter_update_time = Boolean(downloadPreferences.include_chapter_update_time);
    }
    state.settingsForm.include_paragraph_comments = Boolean(downloadPreferences.include_paragraph_comments);
    state.settingsForm.paragraph_comment_min_likes = normalizeParagraphCommentMinLikes(downloadPreferences.paragraph_comment_min_likes);
    state.settingsForm.paragraph_comments_per_paragraph = normalizeParagraphCommentsPerParagraph(downloadPreferences.paragraph_comments_per_paragraph);
    state.settingsForm.comment_style = (window.CommentStyle?.normalize(downloadPreferences.comment_style) ?? (downloadPreferences.comment_style || {}));
    if (downloadPreferences.save_cover_file !== undefined) {
      state.settingsForm.save_cover_file = Boolean(downloadPreferences.save_cover_file);
    }
    state.settingsForm.embed_epub_cover = downloadPreferences.embed_epub_cover === undefined
      ? true
      : Boolean(downloadPreferences.embed_epub_cover);
    state.settingsForm.include_epub_volumes = downloadPreferences.include_epub_volumes === undefined
      ? true
      : Boolean(downloadPreferences.include_epub_volumes);
    state.settingsForm.include_epub_images = downloadPreferences.include_epub_images === undefined
      ? true
      : Boolean(downloadPreferences.include_epub_images);
    // #522：整本批量下载不再给开关，一律开启；出错或缺章时后端自动退回逐章。
    state.settingsForm.experimental_novelfm_bulk = true;
    state.settingsForm.auto_retry_count = normalizeAutoRetryCount(downloadPreferences.auto_retry_count);
    state.settingsForm.auto_retry_interval_seconds = normalizeAutoRetryInterval(downloadPreferences.auto_retry_interval_seconds);
    state.settingsForm.notify_on_download_failure = downloadPreferences.notify_on_download_failure === true;
    syncNotificationLanguage(downloadPreferences.notification_language);
    state.settingsForm.epub_line_height = EPUB_LINE_HEIGHT_VALUES.includes(
      String(downloadPreferences.epub_line_height || ''),
    )
      ? String(downloadPreferences.epub_line_height)
      : '';
    state.settingsForm.epub_paragraph_spacing = EPUB_PARAGRAPH_SPACING_VALUES.includes(
      String(downloadPreferences.epub_paragraph_spacing || ''),
    )
      ? String(downloadPreferences.epub_paragraph_spacing)
      : '';
    state.settingsForm.epub_image_mode = EPUB_IMAGE_MODE_VALUES.includes(
      String(downloadPreferences.epub_image_mode || ''),
    )
      ? String(downloadPreferences.epub_image_mode)
      : '';
    state.settingsForm.title_display = downloadPreferences.title_display === 'original' ? 'original' : '';
    state.settingsForm.epub_split = EPUB_SPLIT_VALUES.includes(String(downloadPreferences.epub_split || ''))
      ? String(downloadPreferences.epub_split)
      : '';
    if (options.force || !state.detailForm.save_dir || state.detailForm.save_dir === state.settingsSavedDefaults?.save_dir) {
      state.detailForm.save_dir = saveDir;
    }
    if (options.force || !state.detailForm.file_format || state.detailForm.file_format === state.settingsSavedDefaults?.file_format) {
      state.detailForm.file_format = fileFormat;
    }
    state.settingsSavedDefaults = { save_dir: saveDir, file_format: fileFormat };
    state.settingsLoaded = true;
  }
  const readerPreferences = preferences.reader_preferences;
  if (readerPreferences && typeof readerPreferences === 'object') {
    state.settingsForm.reader_immersive_default = Boolean(readerPreferences.immersive_default);
    state.settingsForm.comic_immersive_default = Boolean(readerPreferences.comic_immersive_default);
    state.settingsForm.reader_simple_mode = Boolean(readerPreferences.simple_mode);
    // Issue #369: older state files carry no option_size; medium is the
    // unchanged default.
    state.settingsForm.reader_option_size = READER_OPTION_SIZES.includes(
      readerPreferences.option_size,
    )
      ? readerPreferences.option_size
      : 'medium';
  } else if (options.force) {
    state.settingsForm.reader_immersive_default = false;
    state.settingsForm.comic_immersive_default = false;
    state.settingsForm.reader_simple_mode = false;
    state.settingsForm.reader_option_size = 'medium';
  }
  if (readerPreferences || options.force) {
    Object.assign(state.settingsForm, window.ReaderThemes.normalizeSettings({
      reader_theme: readerPreferences?.theme,
      reader_sync_app_theme: readerPreferences?.sync_app_theme,
      reader_text_color: readerPreferences?.text_color,
      reader_background_color: readerPreferences?.background_color,
      reader_background_image: readerPreferences?.background_image,
    }));
    applyReaderTheme();
  }
  const appearancePreferences = preferences.appearance_preferences;
  if (appearancePreferences && typeof appearancePreferences === 'object') {
    Object.assign(state.settingsForm, window.AppAppearance.normalizeSettings(appearancePreferences));
  }
  // typeof guard: slice-based harnesses load this function on its own.
  if (typeof applyAppearance === 'function') applyAppearance();
  // 旧配置里本来就同时开着的冲突设置，第一次读到完整设置后按同样的规则修正一次。
  if (state.settingsLoaded && !state.settingsConflictsNormalized && typeof normalizeSettingsConflictsOnLoad === 'function') {
    state.settingsConflictsNormalized = true;
    if (typeof setTimeout === 'function') setTimeout(normalizeSettingsConflictsOnLoad, 1200);
  }
}


function clipText(value, maxLength = 28) {
  const text = String(value || '').trim();
  if (!text || text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 1))}…`;
}

function progressPhaseLabel(value) {
  const phase = String(value || '').trim().toLowerCase();
  if (!phase) return '';
  const labels = {
    preparing: '准备中',
    remote: '接口下载',
    artifact: '定位产物',
    local: '拉取本地',
    finalizing: '整理输出',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
    canceled: '已取消',
  };
  return labels[phase] || '';
}

function formatChapterProgressLabel(label, current, total) {
  const normalizedCurrent = Number(current || 0);
  const normalizedTotal = Number(total || 0);
  if (normalizedCurrent > 0 && normalizedTotal > 0) {
    return `${label} ${formatNumber(normalizedCurrent)}/${formatNumber(normalizedTotal)}`;
  }
  if (normalizedTotal > 0) {
    return `${label} 0/${formatNumber(normalizedTotal)}`;
  }
  if (normalizedCurrent > 0) {
    return `${label} ${formatNumber(normalizedCurrent)}`;
  }
  return '';
}

function localJobDetailText(job) {
  const details = job?.details || {};
  const phase = String(details.progress_phase || '').trim().toLowerCase();
  const primary = String(job?.message || '').trim();
  const remoteMessage = String(details.remote_detail_message || details.remote_message || '').trim();
  const localMessage = String(details.local_message || '').trim();
  const currentTitle = String(details.remote_current_title || '').trim();

  if (currentTitle && !primary.includes(currentTitle) && !remoteMessage.includes(currentTitle)) {
    return `当前章节：${currentTitle}`;
  }
  if (phase === 'remote' && remoteMessage && remoteMessage !== primary) {
    return remoteMessage;
  }
  if (['local', 'finalizing', 'completed'].includes(phase) && localMessage && localMessage !== primary) {
    return localMessage;
  }
  return '';
}

function localJobChipMarkup(job) {
  const details = job?.details || {};
  const chips = [];

  const phaseLabel = progressPhaseLabel(details.progress_phase);
  if (phaseLabel) chips.push(`<span class="meta-chip">${escapeHtml(phaseLabel)}</span>`);

  const remoteChapter = formatChapterProgressLabel(
    '接口章节',
    details.remote_current_chapter || details.remote_progress || 0,
    details.remote_total || 0,
  );
  if (remoteChapter) chips.push(`<span class="meta-chip">${escapeHtml(remoteChapter)}</span>`);

  const localPhase = ['local', 'finalizing', 'completed'].includes(String(details.progress_phase || '').trim().toLowerCase());
  if (localPhase || Number(details.local_percent || 0) > 0) {
    chips.push(`<span class="meta-chip">本地 ${escapeHtml(formatNumber(details.local_percent || 0))}%</span>`);
  }
  if (details.remote_queue_position) {
    chips.push(`<span class="meta-chip">接口排位 ${escapeHtml(formatNumber(details.remote_queue_position || 0))}</span>`);
  }
  return chips.join('');
}

function normalizeJobProgressMode(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ['percent', 'chapters', 'groups'].includes(normalized) ? normalized : 'chapters';
}

function setJobProgressMode(mode) {
  state.jobProgressMode = normalizeJobProgressMode(mode);
  try { localStorage.setItem('jobProgressMode', state.jobProgressMode); } catch (_) {}
  renderJobDrawer();
  renderHistory();
}

function parseJobProgressCounts(job) {
  const count = (value) => {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return 0;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : 0;
  };
  let total = count(job?.progress_total);
  let done = Math.min(count(job?.progress_done), total);
  let groups = count(job?.progress_groups);
  const groupsDone = groups > 0 ? Math.min(count(job?.progress_groups_done), groups) : null;
  // Old jobs have only messages. Match explicit chapter phrases, never a
  // batch's book count, a retry attempt, a file path, or an error's x/y pair.
  const message = String(job?.message || '');
  if (!total) {
    const chapterMatch = message.match(/(?:正在下载章节|正在重试失败章节|章节组请求失败，已保留当前进度|正在缓存离线章节|已缓存|已恢复离线内容)\s+(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
    if (chapterMatch) {
      total = count(chapterMatch[2].replace(/,/g, ''));
      done = Math.min(count(chapterMatch[1].replace(/,/g, '')), total);
    }
  }
  if (!groups) {
    const groupMatch = message.match(/共\s*(\d[\d,]*)\s*组/);
    groups = groupMatch ? count(groupMatch[1].replace(/,/g, '')) : 0;
  }
  return { done, total, groups, groupsDone };
}

function jobProgressModeText(job, mode = state.jobProgressMode) {
  const normalized = normalizeJobProgressMode(mode);
  const counts = parseJobProgressCounts(job);
  const rawPercent = Number(job?.progress || 0);
  const percent = Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, rawPercent)) : 0;
  const percentText = `进度 ${formatNumber(percent)}%`;
  if (normalized === 'percent') return percentText;
  if (normalized === 'groups' && counts.groups > 0) {
    return counts.groupsDone === null
      ? `共 ${formatNumber(counts.groups)} 组`
      : `本轮完成分组 ${formatNumber(counts.groupsDone)}/${formatNumber(counts.groups)}`;
  }
  const chapterText = counts.total > 0
    ? `${String(job?.kind || '').toLowerCase() === 'offline' ? '已缓存' : '已获取'} ${formatNumber(counts.done)}/${formatNumber(counts.total)} 章`
    : `章节计数暂不可用 · ${percentText}`;
  if (normalized === 'groups') {
    return `分组计数暂不可用 · ${counts.total > 0 ? chapterText : percentText}`;
  }
  return chapterText;
}

function jobProgressModeSwitchMarkup() {
  const modes = [['percent', '百分比'], ['chapters', '章节'], ['groups', '分组']];
  return `<div class="job-progress-switch" role="group" aria-label="${escapeHtml(translateUiText('进度显示'))}">`
    + modes.map(([mode, label]) => `<button class="ghost-button history-action${state.jobProgressMode === mode ? ' active' : ''}" type="button" data-action="job-progress-mode" data-mode="${mode}" aria-pressed="${state.jobProgressMode === mode ? 'true' : 'false'}">${escapeHtml(translateUiText(label))}</button>`).join('')
    + '</div>';
}

function formatReleaseDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(currentUiLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function loadingStateMarkup(message) {
  return `
    <div class="loading-state">
      <span class="loading-spinner" aria-hidden="true"></span>
      <span>${escapeHtml(message || '正在处理，请稍候...')}</span>
    </div>
  `;
}

function settingsPreferencesPayload() {
  return {
    save_dir: state.settingsForm.save_dir,
    file_format: state.settingsForm.file_format,
    filename_template: state.settingsForm.filename_template,
    auto_check_download_updates: Boolean(state.settingsForm.auto_check_download_updates),
    log_enabled: true,
    reader_immersive_default: Boolean(state.settingsForm.reader_immersive_default),
    comic_immersive_default: Boolean(state.settingsForm.comic_immersive_default),
    reader_simple_mode: Boolean(state.settingsForm.reader_simple_mode),
    // Issue #369: reader toolbar option size.
    reader_option_size: READER_OPTION_SIZES.includes(state.settingsForm.reader_option_size)
      ? state.settingsForm.reader_option_size
      : 'medium',
    ...window.ReaderThemes.normalizeSettings(state.settingsForm),
    startup_page: state.settingsForm.startup_page,
    include_chapter_update_time: Boolean(state.settingsForm.include_chapter_update_time),
    include_paragraph_comments: Boolean(state.settingsForm.include_paragraph_comments),
    paragraph_comment_min_likes: normalizeParagraphCommentMinLikes(state.settingsForm.paragraph_comment_min_likes),
    paragraph_comments_per_paragraph: normalizeParagraphCommentsPerParagraph(state.settingsForm.paragraph_comments_per_paragraph),
    comment_style: (window.CommentStyle?.normalize(state.settingsForm.comment_style) ?? (state.settingsForm.comment_style || {})),
    save_cover_file: Boolean(state.settingsForm.save_cover_file),
    embed_epub_cover: Boolean(state.settingsForm.embed_epub_cover),
    include_epub_volumes: state.settingsForm.include_epub_volumes !== false,
    include_epub_images: state.settingsForm.include_epub_images !== false,
    experimental_novelfm_bulk: true,
    auto_retry_count: normalizeAutoRetryCount(state.settingsForm.auto_retry_count),
    auto_retry_interval_seconds: normalizeAutoRetryInterval(state.settingsForm.auto_retry_interval_seconds),
    notify_on_download_failure: state.settingsForm.notify_on_download_failure === true,
    // Issue #368: empty clears the forced line height.
    epub_line_height: EPUB_LINE_HEIGHT_VALUES.includes(state.settingsForm.epub_line_height)
      ? state.settingsForm.epub_line_height
      : '',
    // Issue #368 (reopened): empty keeps the built-in 0.6em paragraph spacing.
    epub_paragraph_spacing: EPUB_PARAGRAPH_SPACING_VALUES.includes(state.settingsForm.epub_paragraph_spacing)
      ? state.settingsForm.epub_paragraph_spacing
      : '',
    // EPUB 图片兼容模式：空表示保留原图（默认）。
    epub_image_mode: EPUB_IMAGE_MODE_VALUES.includes(state.settingsForm.epub_image_mode)
      ? state.settingsForm.epub_image_mode
      : '',
    // EPUB 分册导出：空表示不分册（默认）。
    epub_split: EPUB_SPLIT_VALUES.includes(state.settingsForm.epub_split) ? state.settingsForm.epub_split : '',
    title_display: state.settingsForm.title_display === 'original' ? 'original' : '',
    // Issue #321 appearance options.
    task_progress_scope: state.settingsForm.task_progress_scope,
    immersive_system_bars: state.settingsForm.immersive_system_bars !== false,
    immersive_keep_nav_bar: state.settingsForm.immersive_keep_nav_bar !== false,
    // The status bar is hidden by default; an explicit saved choice still wins.
    hide_status_bar: state.settingsForm.hide_status_bar === true,
    app_accent: state.settingsForm.app_accent,
    app_density: state.settingsForm.app_density,
    app_appearance: state.settingsForm.app_appearance,
  };
}

function normalizeParagraphCommentMinLikes(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number))) : 0;
}

// Issue #429: hot comments kept per paragraph in exports; 1-20, default 5.
// Issue #435: 出错自动重试次数 0–10（0 = 不重试），间隔 5–3600 秒，默认 30。
function normalizeAutoRetryCount(value) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(10, number);
}

function normalizeAutoRetryInterval(value) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number <= 0) return 30;
  return Math.min(3600, Math.max(5, number));
}

function currentNotificationLanguage() {
  const language = window.I18n?.getLanguage?.() || '';
  return ['zh-CN', 'en-US', 'ru-RU'].includes(language) ? language : '';
}

// 系统通知由后端发，跟着界面语言走。切换语言会重新载入页面，所以载入设置时对一下。
let notificationLanguageSynced = false;
function syncNotificationLanguage(saved) {
  if (notificationLanguageSynced) return;
  const language = currentNotificationLanguage();
  if (!language || (saved || '') === language) {
    notificationLanguageSynced = true;
    return;
  }
  notificationLanguageSynced = true;
  Promise.resolve()
    .then(() => api('save_download_preferences', { notification_language: language }))
    .catch(() => { notificationLanguageSynced = false; });
}

function normalizeParagraphCommentsPerParagraph(value) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number <= 0) return 5;
  return Math.min(20, number);
}

function settingsFilenameIsValid() {
  return Boolean(window.LocalBackendViewModel.filenameTemplatePreview(state.settingsForm.filename_template));
}

function settingsDraftStorageKey() {
  return `fanqie.settings.draft:${state.app?.config_file || ''}`;
}

function persistSettingsDraft() {
  try {
    if (state.settingsDirty) {
      localStorage.setItem(settingsDraftStorageKey(), JSON.stringify({ version: 1, values: settingsPreferencesPayload() }));
    } else {
      localStorage.removeItem(settingsDraftStorageKey());
    }
  } catch (_) {
    // The backend remains the source of truth if WebView storage is unavailable.
  }
}

function restoreSettingsDraft() {
  if (!state.settingsLoaded || state.settingsDraftRestored) return;
  state.settingsDraftRestored = true;
  if (state.settingsDirty) return;
  try {
    const draft = JSON.parse(localStorage.getItem(settingsDraftStorageKey()) || 'null');
    if (draft?.version !== 1 || !draft.values || typeof draft.values !== 'object') return;
    const values = settingsPreferencesPayload();
    for (const key of Object.keys(values)) {
      // Old drafts predate appearance and comment-export settings; retain loaded values.
      if (!Object.hasOwn(draft.values, key) && (key === 'reader_simple_mode' || key === 'include_paragraph_comments'
        || key === 'paragraph_comment_min_likes'
        || key === 'paragraph_comments_per_paragraph'
        || key === 'comment_style'
        || key === 'comic_immersive_default'
        || key === 'include_epub_images'
        || key === 'epub_image_mode'
        || key === 'epub_split'
        || key === 'title_display'
        || Object.hasOwn(window.ReaderThemes.DEFAULT_SETTINGS, key)
        || Object.hasOwn(window.AppAppearance?.DEFAULTS || {}, key))) continue;
      if (typeof draft.values[key] !== typeof values[key]) return;
      values[key] = draft.values[key];
    }
    if (!['txt', 'epub'].includes(values.file_format)
      || !['search', 'local_bookshelf', 'official_bookshelf'].includes(values.startup_page)) return;
    const theme = window.ReaderThemes.normalizeSettings(values);
    if (Object.keys(theme).some((key) => theme[key] !== values[key])) return;
    const appearance = window.AppAppearance?.normalizeSettings?.(values) || {};
    if (Object.keys(appearance).some((key) => appearance[key] !== values[key])) return;
    values.paragraph_comment_min_likes = normalizeParagraphCommentMinLikes(values.paragraph_comment_min_likes);
    values.paragraph_comments_per_paragraph = normalizeParagraphCommentsPerParagraph(values.paragraph_comments_per_paragraph);
    values.comment_style = (window.CommentStyle?.normalize(values.comment_style) ?? (values.comment_style || {}));
    // A draft from before the log became mandatory may say "off".
    values.log_enabled = true;
    Object.assign(state.settingsForm, values);
    applyReaderTheme();
    if (typeof applyAppearance === 'function') applyAppearance();
    state.settingsDirty = true;
    state.settingsRevision += 1;
    scheduleSettingsSave();
  } catch (_) {
    // Corrupt or inaccessible local drafts never block loading saved preferences.
  }
}

function scheduleSettingsSave(delayMs = 0) {
  window.clearTimeout(state.settingsSaveTimer);
  state.settingsSaveTimer = 0;
  state.settingsSaveError = '';
  state.settingsSaveStatus = state.settingsFilenameComposing || settingsFilenameIsValid() ? 'pending' : 'invalid';
  renderSettingsSaveStatus();
  if (state.settingsFilenameComposing || state.settingsSaveStatus === 'invalid') return;
  if (delayMs > 0) {
    state.settingsSaveTimer = window.setTimeout(() => {
      state.settingsSaveTimer = 0;
      flushSettingsAutosave();
    }, delayMs);
  } else {
    flushSettingsAutosave();
  }
}

function updateSettingsPreference(key, value, delayMs = 0) {
  updateSettingsPreferences({ [key]: value }, delayMs);
}

function updateSettingsPreferences(values, delayMs = 0) {
  if (!state.settingsLoaded || Object.keys(values).every((key) => state.settingsForm[key] === values[key])) return;
  Object.assign(state.settingsForm, values);
  if (Object.keys(values).some((key) => Object.hasOwn(window.ReaderThemes.DEFAULT_SETTINGS, key))) applyReaderTheme();
  if (Object.keys(values).some((key) => Object.hasOwn(window.AppAppearance?.DEFAULTS || {}, key))
    && typeof applyAppearance === 'function') applyAppearance();
  state.settingsDirty = true;
  state.settingsRevision += 1;
  persistSettingsDraft();
  scheduleSettingsSave(delayMs);
  renderSettings();
}

function applyAppearance() {
  const settings = window.AppAppearance.normalizeSettings(state.settingsForm || {});
  Object.assign(state.settingsForm, settings);
  const root = document.documentElement;
  // The 默认/经典 accent swap gave "default" its own explicit block in
  // appearance.css, so the attribute has to be present for every accent value.
  // Removing it for "default" fell through to the purple baseline and silently
  // undid the swap at runtime — the picker said 默认(番茄红), the shell showed
  // the old purple. normalizeSettings always returns one of the six whitelisted
  // values, so writing it unconditionally is safe.
  root.setAttribute('data-app-accent', settings.app_accent || 'default');
  if (settings.app_density === 'comfortable') root.removeAttribute('data-app-density');
  else root.setAttribute('data-app-density', settings.app_density);
  // The top-bar theme button writes app_appearance just like the settings picker,
  // so every refresh resolves from the durable preference instead of a session override.
  const resolved = window.AppAppearance.resolveAppearance(settings.app_appearance);
  if (resolved === 'dark') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', resolved);
  state.appliedAppAppearance = resolved;
  // Restoring the platform status bar has to reach the native window too.
  try { document.body.classList.toggle('immersive-system-bars', settings.immersive_system_bars); } catch (_) {}
  // Issue #354: collapse the in-page status strip too. It mimics the system bar
  // closely enough that users read it as the OS one, and hiding the native bar
  // alone left it sitting over the reader header.
  try { document.body.classList.toggle('hide-status-bar', settings.hide_status_bar === true); } catch (_) {}
  try { syncThemeToggleHint(); } catch (_) {}
  try { syncBookshelfCompact(); } catch (_) {}
  // Issue #343: immersive mode can keep the navigation bar, so the applied
  // native state is keyed on both flags. Issue #351 adds the standalone
  // always-hidden status bar, so it joins the key too.
  const immersiveKey = `${settings.immersive_system_bars}|${settings.immersive_keep_nav_bar}|${settings.hide_status_bar === true}`;
  if (immersiveKey !== state.immersiveSystemBarsApplied) {
    state.immersiveSystemBarsApplied = immersiveKey;
    if (typeof api === 'function') {
      void applyImmersiveSystemBars(
        settings.immersive_system_bars,
        settings.immersive_keep_nav_bar,
        settings.hide_status_bar === true,
      ).catch((error) => {
        // 没设上就别记成「已应用」，下次应用外观时会再发一次。
        if (state.immersiveSystemBarsApplied === immersiveKey) state.immersiveSystemBarsApplied = '';
        console.warn('沉浸式系统栏设置失败', error);
      });
    }
  }
  try { renderAppearanceSettings(); } catch (_) {}
  try { renderJobDrawer(); } catch (_) {}
  try { if (isAndroidShell()) renderMobileSystemBar(); } catch (_) {}
}

async function applyImmersiveSystemBars(enabled, keepNavigationBar, hideStatusBar) {
  await api('set_system_bars_immersive', {
    enabled: Boolean(enabled),
    keep_navigation_bar: keepNavigationBar !== false,
    // Also hide the Android status bar when requested outside immersive mode.
    hide_status_bar: hideStatusBar === true,
  });
  return Boolean(enabled);
}

function renderAppearanceSettings() {
  if (typeof dom === 'undefined') return;
  const settings = window.AppAppearance.normalizeSettings(state.settingsForm);
  if (dom.settingsImmersiveSystemBars) dom.settingsImmersiveSystemBars.checked = settings.immersive_system_bars;
  if (dom.settingsImmersiveKeepNavBar) dom.settingsImmersiveKeepNavBar.checked = settings.immersive_keep_nav_bar !== false;
  if (dom.settingsHideStatusBar) dom.settingsHideStatusBar.checked = settings.hide_status_bar === true;
  if (dom.settingsImmersiveSystemBarsHint) {
    const android = isAndroidShell();
    dom.settingsImmersiveSystemBarsHint.textContent = translateUiText(android
      ? '关闭后恢复 Android 系统状态栏与导航栏，应用顶部不再自绘状态栏'
      : '仅在 Android 客户端生效，其他平台保持原样');
  }
  for (const [control, current] of [
    [dom.settingsTaskProgressScope, settings.task_progress_scope],
    [dom.settingsAppAccent, settings.app_accent],
    [dom.settingsAppDensity, settings.app_density],
    [dom.settingsAppAppearance, settings.app_appearance],
  ]) {
    if (!control) continue;
    for (const button of control.querySelectorAll('[data-value]')) {
      const active = button.dataset.value === current;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  if (typeof renderReaderSyncAppearanceHint === 'function') renderReaderSyncAppearanceHint();
}

/* The pre-paint script can only read localStorage, so the resolved theme is
   mirrored there. Only an explicit user choice writes it: load-time application
   must not turn the storage-empty draft assertions into a write. */
function persistResolvedAppTheme() {
  const resolved = state.appliedAppAppearance;
  if (!resolved) return;
  try {
    if (localStorage.getItem('theme') !== resolved) localStorage.setItem('theme', resolved);
  } catch (_) {}
}

/* Same mirror for the accent: only an explicit user choice writes it, a
   load-time application stays read-only (the storage-empty draft assertions
   depend on that). The pre-paint script reads this so the first paint already
   carries the chosen accent instead of flashing the baseline. */
function persistResolvedAppAccent() {
  const accent = window.AppAppearance.normalizeSettings(state.settingsForm || {}).app_accent;
  try {
    if (localStorage.getItem('appAccent') !== accent) localStorage.setItem('appAccent', accent);
  } catch (_) {}
}

/* And the same for the density, keyed as appDensity. The first-run default is
   compact since October 2026, and the pre-paint script has to agree with that
   or a fresh profile would flash the roomier baseline. */
function persistResolvedAppDensity() {
  const density = window.AppAppearance.normalizeSettings(state.settingsForm || {}).app_density;
  try {
    if (localStorage.getItem('appDensity') !== density) localStorage.setItem('appDensity', density);
  } catch (_) {}
}

function setSettingsAppearance(key, value) {
  const settings = window.AppAppearance.normalizeSettings(state.settingsForm || {});
  const next = window.AppAppearance.normalizeSettings({ ...settings, [key]: value });
  // 跟随阅读配色盖住了明暗模式和配色：用户点了其中一项（包括点当前高亮的那个），
  // 就是想让它生效，先关掉跟随。
  const released = (key === 'app_appearance' || key === 'app_accent')
    && typeof releaseReaderSyncForAppearance === 'function' && releaseReaderSyncForAppearance(key, next[key]);
  if (next[key] === state.settingsForm[key]) {
    if (released && typeof applyAppearance === 'function') applyAppearance();
    if (released && key === 'app_appearance' && typeof persistResolvedAppTheme === 'function') persistResolvedAppTheme();
    return;
  }
  updateSettingsPreference(key, next[key]);
  // Only an explicit choice has to survive a restart, so mirror it for the
  // pre-paint script; a load-time application stays read-only.
  if (key === 'app_appearance' && typeof persistResolvedAppTheme === 'function') persistResolvedAppTheme();
  if (key === 'app_accent' && typeof persistResolvedAppAccent === 'function') persistResolvedAppAccent();
  if (key === 'app_density' && typeof persistResolvedAppDensity === 'function') persistResolvedAppDensity();
}

function flushSettingsAutosave() {
  // Errors remain visible in the settings panel; the save function also emits
  // one toast on failure. Event handlers must not leak rejected promises.
  void saveDownloadPreferences().catch(() => {});
}

function saveDownloadPreferences() {
  window.clearTimeout(state.settingsSaveTimer);
  state.settingsSaveTimer = 0;
  if (state.settingsSavePromise) return state.settingsSavePromise;
  if (!state.settingsDirty) return Promise.resolve(null);

  // Only one request may write preferences at a time. A newer edit is sent
  // after the old request, never overwritten by its response or broadcast.
  state.settingsSavePromise = (async () => {
    let preferences = null;
    while (state.settingsDirty && !state.settingsSaveTimer) {
      if (state.settingsFilenameComposing || !settingsFilenameIsValid()) {
        state.settingsSaveStatus = state.settingsFilenameComposing ? 'pending' : 'invalid';
        break;
      }
      const revision = state.settingsRevision;
      const payload = settingsPreferencesPayload();
      state.settingsSaveStatus = 'saving';
      state.settingsSaveError = '';
      renderSettingsSaveStatus();
      try {
        preferences = await api('save_download_preferences', payload);
      } catch (error) {
        // A corrected/newer edit gets its own attempt, even if the old save
        // failed after its debounce timer had already fired.
        if (revision !== state.settingsRevision) continue;
        throw error;
      }
      if (revision !== state.settingsRevision) continue;
      state.settingsDirty = false;
      persistSettingsDraft();
      state.settingsSaveStatus = 'saved';
      if (state.settingsSaveToast?.isConnected) state.settingsSaveToast.remove();
      state.settingsSaveToast = null;
      applyPreferences(preferences);
      renderSettings();
      renderBookDetail();
    }
    return preferences;
  })().catch((error) => {
    state.settingsSaveStatus = 'error';
    state.settingsSaveError = userErrorText(error, '未知错误', { keepDetail: true });
    state.settingsSaveToast = showToast(`${translateUiText('自动保存失败，请重试')}：${translateUiText(state.settingsSaveError)}`, 'error');
    throw error;
  }).finally(() => {
    state.settingsSavePromise = null;
    renderSettingsSaveStatus();
  });
  renderSettingsSaveStatus();
  return state.settingsSavePromise;
}

function detailDownloadOptionsSummaryText() {
  const format = state.detailForm.file_format === 'epub' ? 'EPUB' : 'TXT';
  const hasRange = Boolean(String(state.detailForm.chapter_start || '').trim() || String(state.detailForm.chapter_end || '').trim());
  return `${format} · ${translateUiText(hasRange ? '指定范围' : '全本')}`;
}

function updateDetailDownloadOptionsSummary() {
  const summary = document.getElementById('detailDownloadOptionsSummary');
  if (summary) summary.textContent = detailDownloadOptionsSummaryText();
}

function setDetailDownloadOptionsOpen(open) {
  const details = dom.bookDetailPanel?.querySelector('.detail-download-options');
  if (!details) return;
  details.open = Boolean(open);
  state.detailForm.download_options_expanded = details.open;
}

function setDetailFormat(format) {
  const normalized = String(format || '').trim().toLowerCase();
  if (!['txt', 'epub'].includes(normalized) || state.detailForm.file_format === normalized) return;
  state.detailForm.file_format = normalized;
  renderBookDetail();
}

function directoryPickerTargetTitle(target) {
  return target === 'settings' ? '选择默认保存目录' : '选择本次保存目录';
}

async function chooseDirectory(initialDir, target = 'detail') {
  if (isAndroidShell()) {
    // Issue #386: if a previous SAF jump was denied, the invoking flow can leave
    // the shell in a busy state (every button greyed out). Recover here: this is
    // the only path that opens the SAF picker, so clearing the stale flags at
    // the start of the next attempt is both sufficient and safe.
    if (state.directoryPicker.nativeBusy) return { selected: false };
    state.directoryPicker.nativeBusy = true;
    try {
      const result = await api('pick_directory', {
        path: initialDir || state.app?.default_download_path || '',
      });
      const selectedPath = result?.path || result?.uri || '';
      if (!result?.selected || !selectedPath) return { selected: false };
      return { selected: true, path: selectedPath };
    } finally {
      state.directoryPicker.nativeBusy = false;
    }
  }
  if (!dom.directoryPickerOverlay) {
    showToast('目录选择器未初始化', 'error');
    return null;
  }
  state.directoryPicker.open = true;
  state.directoryPicker.target = target;
  state.directoryPicker.resolver = null;
  dom.directoryPickerOverlay.classList.remove('hidden');
  dom.directoryPickerOverlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('dialog-open');
  if (dom.directoryPickerTitle) dom.directoryPickerTitle.textContent = directoryPickerTargetTitle(target);
  return new Promise((resolve) => {
    state.directoryPicker.resolver = resolve;
    void loadDirectoryPicker(initialDir || state.app?.default_download_path || '');
  });
}

async function loadDirectoryPicker(path) {
  state.directoryPicker.loading = true;
  state.directoryPicker.error = '';
  renderDirectoryPicker();
  try {
    const payload = await api('browse_directories', { path });
    state.directoryPicker.currentPath = payload.current_path || '';
    state.directoryPicker.parentPath = payload.parent_path || '';
    state.directoryPicker.roots = Array.isArray(payload.roots) ? payload.roots : [];
    state.directoryPicker.items = Array.isArray(payload.items) ? payload.items : [];
    state.directoryPicker.error = payload.error || '';
  } catch (error) {
    state.directoryPicker.error = userErrorText(error, '请稍后重试', { keepDetail: true });
  } finally {
    state.directoryPicker.loading = false;
    renderDirectoryPicker();
  }
}

function closeDirectoryPicker(selectedPath = '') {
  const resolver = state.directoryPicker.resolver;
  state.directoryPicker.open = false;
  state.directoryPicker.resolver = null;
  if (dom.directoryPickerOverlay) {
    dom.directoryPickerOverlay.classList.add('hidden');
    dom.directoryPickerOverlay.setAttribute('aria-hidden', 'true');
  }
  const anotherDialogOpen =
    dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden');
  if (!anotherDialogOpen) document.body.classList.remove('dialog-open');
  if (resolver) resolver(selectedPath ? { selected: true, path: selectedPath } : { selected: false });
}

function renderDirectoryPicker() {
  const picker = state.directoryPicker;
  if (dom.directoryPickerCurrent) {
    dom.directoryPickerCurrent.textContent = picker.currentPath || '未选择目录';
    dom.directoryPickerCurrent.title = picker.currentPath || '';
  }
  if (dom.directoryPickerParentButton) {
    dom.directoryPickerParentButton.disabled = !picker.parentPath || picker.loading;
  }
  if (dom.directoryPickerSelectButton) {
    dom.directoryPickerSelectButton.disabled = !picker.currentPath || picker.loading;
  }
  if (dom.directoryPickerRoots) {
    const roots = picker.roots || [];
    dom.directoryPickerRoots.innerHTML = roots.length ? roots.map((root) => `
      <button class="directory-root-button" type="button" data-directory-path="${encodeData(root.path || '')}">${escapeHtml(root.label || root.path || '')}</button>
    `).join('') : '';
  }
  if (!dom.directoryPickerList) return;
  if (picker.loading) {
    dom.directoryPickerList.innerHTML = loadingStateMarkup('正在读取目录...');
    return;
  }
  if (picker.error) {
    dom.directoryPickerList.innerHTML = `<div class="empty-state">目录读取失败：${escapeHtml(picker.error)}</div>`;
    return;
  }
  const items = picker.items || [];
  if (!items.length) {
    dom.directoryPickerList.innerHTML = '<div class="empty-state">当前目录没有可进入的子目录。</div>';
    return;
  }
  dom.directoryPickerList.innerHTML = items.map((item) => `
    <button class="directory-item" type="button" data-directory-path="${encodeData(item.path || '')}">
      <span class="directory-item-icon" aria-hidden="true">▣</span>
      <span class="directory-item-name">${escapeHtml(item.name || item.path || '')}</span>
    </button>
  `).join('');
}

async function chooseDetailSaveDirectory(onError = showToast) {
  const initialDir = state.detailForm.save_dir || state.app?.default_download_path || '';
  try {
    const result = await chooseDirectory(initialDir, 'detail');
    if (!result?.selected || !result.path) return;
    state.detailForm.save_dir = result.path;
    renderBookDetail();
    showToast('本次保存目录已更新', 'success');
  } catch (error) {
    onError(userErrorText(error, '选择目录失败', { keepDetail: true }), 'error');
  }
}

async function chooseSettingsSaveDirectory() {
  const initialDir = state.settingsForm.save_dir || state.app?.default_download_path || '';
  // Issue #386: pressing 拒绝 on the Android SAF jump must never leave the shell
  // wedged. `chooseDirectory` already clears its own in-flight flag, but a
  // rejection from the native bridging layer can also trip the global busy
  // overlay, which disables every control in the app. Clear it here so a denied
  // picker is a no-op instead of a frozen UI.
  setGlobalBusy(false);
  try {
    const result = await chooseDirectory(initialDir, 'settings');
    if (!result?.selected || !result.path) return;
    updateSettingsPreference('save_dir', result.path);
  } catch (error) {
    setGlobalBusy(false);
    showErrorToast(error, undefined, { keepDetail: true });
  } finally {
    setGlobalBusy(false);
  }
}

// The backend never backfills the save directory. 审查：首次下载不再先弹
// 「请先选择保存目录」拦人——桌面端直接用详情页上已经写明的默认目录
// （…/FanqieNovels），把它存成用户的选择，再给一条可点「更改」的提示；
// Android 默认目录要存储授权，改成在下载流程里直接打开系统目录选择器。
function firstDownloadDefaultDir() {
  if (isAndroidShell()) return '';
  return String(state.app?.default_download_path || '').trim();
}

// 首次下载用了默认目录时，在「下载任务已创建」里写明存到哪，并给一个「更改」。
function showDownloadCreatedToast(message) {
  const dir = state.firstDownloadDir;
  state.firstDownloadDir = '';
  if (!dir) {
    showToast(message, 'success');
    return;
  }
  showToast(`${message}，保存到 ${formatStoragePathForDisplay(dir)}，可在设置里更改`, 'success', {
    actionLabel: '更改',
    onAction: () => chooseSettingsSaveDirectory().then(() => saveDownloadPreferences()),
  });
}

async function ensureSaveDirectoryChosen(onError = showToast) {
  if (state.detailForm.save_dir || state.settingsForm.save_dir) return true;
  const defaultDir = firstDownloadDefaultDir();
  try {
    let chosen = defaultDir;
    if (!chosen) {
      const result = await chooseDirectory(state.app?.default_download_path || '', 'settings');
      if (!result?.selected || !result.path) {
        onError('未选择保存目录，已取消下载', 'info');
        return false;
      }
      chosen = result.path;
    }
    updateSettingsPreference('save_dir', chosen);
    await saveDownloadPreferences();
    if (state.settingsDirty) {
      onError('设置尚未保存，请检查后重试', 'error');
      return false;
    }
    if (defaultDir) {
      // 紧接着会弹「下载任务已创建」，提示要并进那一条，不然一闪就被盖掉。
      state.firstDownloadDir = chosen;
    } else {
      showToast('保存目录已设置', 'success');
    }
    return true;
  } catch (error) {
    onError(userErrorText(error, '选择目录失败', { keepDetail: true }), 'error');
    return false;
  }
}

function isTerminalLocalJobStatus(status) {
  const normalized = String(status || '').toLowerCase();
  return ['success', 'done', 'completed', 'failed', 'error', 'cancelled', 'canceled', 'partial'].includes(normalized);
}

function isSuccessfulLocalJobStatus(status) {
  const normalized = String(status || '').toLowerCase();
  return ['success', 'done', 'completed'].includes(normalized);
}

function isFailedLocalJobStatus(status) {
  const normalized = String(status || '').toLowerCase();
  return ['failed', 'error'].includes(normalized);
}

function isPartialLocalJobStatus(status) {
  return String(status || '').toLowerCase() === 'partial';
}

// 旧版本留下、升级后被停下的多本批量任务（新版本只支持一本一本下载），不再给“重试”。
function isStoppedMultiBookJob(job) {
  return String(job?.kind || '').toLowerCase() === 'batch'
    && String(job?.message || '').startsWith('这是旧版本留下的多本批量下载任务');
}

function isRetryableLocalJob(job) {
  if (isStoppedMultiBookJob(job)) return false;
  return ['single', 'offline', 'batch'].includes(String(job?.kind || '').toLowerCase())
    && (isPartialLocalJobStatus(job?.status) || isFailedLocalJobStatus(job?.status) || job?.status === 'canceled');
}

function isPausedLocalJobStatus(status) {
  return String(status || '').toLowerCase() === 'paused';
}

function currentActiveJob() {
  return state.jobs.find((job) => !isTerminalLocalJobStatus(job.status)) || null;
}

function statusTone(status) {
  const normalized = String(status || '').toLowerCase();
  if (['success', 'done', 'completed'].includes(normalized)) return 'success';
  if (['failed', 'error'].includes(normalized)) return 'danger';
  if (['cancelled', 'canceled', 'warning', 'partial'].includes(normalized)) return 'warning';
  return 'info';
}

function localJobLabel(status) {
  const normalized = String(status || '').toLowerCase();
  if (['success', 'done', 'completed'].includes(normalized)) return '已完成';
  if (normalized === 'failed') return '失败';
  if (normalized === 'partial') return '部分成功';
  if (['cancelled', 'canceled'].includes(normalized)) return '已取消';
  if (normalized === 'paused') return '已暂停';
  if (normalized === 'running') return '进行中';
  return '排队中';
}

// Toasts are fixed to the viewport, while mobile navigation, the job drawer,
// and the reader footer occupy the same bottom edge. Keep the stack above the
// highest visible obstruction so feedback never steals a control's hit area.
function positionToastStack() {
  if (!dom.toastStack) return;
  let bottomOffset = 14;
  for (const selector of ['.tabbar', '.job-drawer:not(.hidden) .job-drawer-surface', '.reader-footer']) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) continue;
    // These elements are all bottom-region surfaces. The job drawer can sit
    // immediately above mobile navigation, so its bottom edge does not have
    // to touch the viewport for a toast to cover it.
    if (rect.top >= window.innerHeight * 0.45 && rect.bottom > 0 && rect.top < window.innerHeight) {
      bottomOffset = Math.max(bottomOffset, Math.ceil(window.innerHeight - rect.top + 12));
    }
  }
  dom.toastStack.style.setProperty('--toast-stack-bottom', `${bottomOffset}px`);
}

function updateReaderFooterMetrics() {
  const footer = dom.readerFooter;
  if (!footer) return;
  const style = getComputedStyle(footer);
  const rect = footer.getBoundingClientRect();
  const height = style.display === 'none' || style.visibility === 'hidden' || rect.height <= 0
    ? 0
    : Math.ceil(rect.height);
  dom.readerOverlay?.style.setProperty('--reader-footer-height', `${height}px`);
  dom.readerContent?.style.setProperty('--reader-footer-height', `${height}px`);
  if (height > 0) {
    dom.readerOverlay?.style.setProperty('--reader-footer-height-last', `${height}px`);
    dom.readerContent?.style.setProperty('--reader-footer-height-last', `${height}px`);
  }
  // Issue #409：工具栏在时它自己让开系统导航栏；工具栏藏起来（沉浸、点击收起）后，
  // 正文直接贴到屏幕底边，这时正文和信息栏要自己让开导航栏。
  // Issue #467：听书播放条浮在屏幕底部；工具栏藏起来时正文还要让开播放条
  // （--listen-reader-reserve 由 listen.js 量出来），否则翻页模式每页最后几行被它盖住，
  // 朗读读到那几行时也看不见。
  dom.readerOverlay?.style.setProperty('--reader-content-bottom-inset', height ? '0px' : 'max(var(--reader-bottom-inset), var(--listen-reader-reserve, 0px))');
  // 工具栏高度变了，可视阅读区也跟着变：翻页模式重新对齐到行首（Issue #397）。
  scheduleReaderPagedSnap();
  if (state.reader?.open) scheduleLayoutDiagnostics('reader-layout');
}

// 布局诊断（#405/#409 阅读器底部截断、#345/#351/#354/#411 系统栏和导航栏留白）。
// 这几类问题都只在特定机型、特定窗口尺寸上出现，以前只能靠截图猜。这里把机型、系统版本、
// 原生 insets、导航栏高度、实际生效的 CSS 变量和阅读器的关键尺寸写进诊断日志：
// 用户开了「安全诊断日志」才会落盘（client_log），内容不变就不重复写。不含书名、正文等个人内容。
const LAYOUT_DIAGNOSTICS_DELAY_MS = 800;
const LAYOUT_DIAGNOSTIC_CLASSES = [
  'android-shell', 'ios-shell', 'mobile-shell', 'desktop-shell', 'windows-shell',
  'immersive-system-bars', 'hide-status-bar', 'reader-paged',
  'immersive-mode', 'reader-chrome-hidden', 'reader-simple',
];
const layoutDiagnosticsState = { timer: 0, reason: '', lastSignature: '' };

function roundLayoutNumber(value) {
  const number = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
}

// CSS 变量里可能是 env()/max()/var() 表达式，getPropertyValue 只给原文；
// 放一个看不见的探针元素量出它在这台设备上真正算出来的像素值。
// 用 margin 是因为它接受负值：变量没定义时量出 -1，和真正的 0px 分得开。
function resolveLayoutCssLengths(host, variables, expressions = {}) {
  const result = {};
  if (!host || typeof document.createElement !== 'function') return result;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden;';
  host.appendChild(probe);
  try {
    for (const [name, variable] of Object.entries(variables)) {
      probe.style.marginBottom = `var(${variable}, -1px)`;
      result[name] = roundLayoutNumber(getComputedStyle(probe).marginBottom);
    }
    for (const [name, expression] of Object.entries(expressions)) {
      probe.style.marginBottom = expression;
      result[name] = roundLayoutNumber(getComputedStyle(probe).marginBottom);
    }
  } finally {
    probe.remove();
  }
  return result;
}

function layoutElementBox(element) {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    top: roundLayoutNumber(rect.top),
    bottom: roundLayoutNumber(rect.bottom),
    height: roundLayoutNumber(rect.height),
    display: style.display,
  };
}

function layoutDiagnosticClasses(element) {
  if (!element?.classList) return [];
  return LAYOUT_DIAGNOSTIC_CLASSES.filter((name) => element.classList.contains(name));
}

function collectLayoutDiagnostics() {
  const viewport = window.visualViewport;
  let storedNavBarHeight = null;
  try { storedNavBarHeight = localStorage.getItem(ANDROID_NAV_BAR_HEIGHT_STORAGE_KEY); } catch (_) { /* 只是诊断 */ }
  const snapshot = {
    build: LOCAL_TEST_BUILD_LABEL,
    userAgent: String(navigator.userAgent || '').slice(0, 240),
    devicePixelRatio: roundLayoutNumber(window.devicePixelRatio),
    window: `${window.innerWidth}x${window.innerHeight}`,
    visualViewport: viewport
      ? `${Math.round(viewport.width)}x${Math.round(viewport.height)}+${Math.round(viewport.offsetTop)}`
      : '',
    screen: window.screen ? `${window.screen.width}x${window.screen.height}` : '',
    classes: [...layoutDiagnosticClasses(document.body), ...layoutDiagnosticClasses(dom.readerOverlay)],
    css: resolveLayoutCssLengths(document.body, {
      safeAreaTop: '--safe-area-top',
      safeAreaBottom: '--safe-area-bottom',
      androidNavBarHeight: '--android-nav-bar-height',
      mobileNavInsetBottom: '--mobile-nav-inset-bottom',
      mobileSystemBarHeight: '--mobile-system-bar-height',
      userInsetTop: '--user-inset-top',
      userInsetBottom: '--user-inset-bottom',
      nativeInsetTop: '--native-inset-top',
      nativeInsetBottom: '--native-inset-bottom',
    }),
    // #436：WebView 自己报告的 env(safe-area-inset-*) 和原生层 WindowInsets
    // 量到的值分开记，哪一边不对一眼就能看出来。
    safeArea: {
      webViewEnv: resolveLayoutCssLengths(document.body, {}, {
        top: 'env(safe-area-inset-top, -1px)',
        right: 'env(safe-area-inset-right, -1px)',
        bottom: 'env(safe-area-inset-bottom, -1px)',
        left: 'env(safe-area-inset-left, -1px)',
      }),
      native: state.nativeSafeArea || null,
      nativePushed: normalizeNativeSafeArea(window.__fanqieNativeInsets),
    },
  };
  if (isAndroidShell()) {
    snapshot.android = {
      navigationBarHeight: state.mobileStatus?.navigation_bar_height ?? null,
      storedNavigationBarHeight: storedNavBarHeight,
      native: state.mobileStatus?.layout_diagnostics ?? null,
    };
  }
  if (state.reader?.open && dom.readerContent) {
    const content = dom.readerContent;
    const contentStyle = getComputedStyle(content);
    snapshot.reader = {
      pageMode: state.reader.pageMode,
      fontSize: state.reader.fontSize,
      lineHeight: state.reader.lineHeight,
      lineHeightPx: roundLayoutNumber(dom.readerContentInner ? getComputedStyle(dom.readerContentInner).lineHeight : ''),
      contentClient: `${content.clientWidth}x${content.clientHeight}`,
      contentScrollHeight: content.scrollHeight,
      contentPadding: [contentStyle.paddingTop, contentStyle.paddingBottom].map(roundLayoutNumber),
      // #490：左右留白也记下来，再加上正文实际排到多宽、排版设置里和左右有关的几项，
      // “右边有问题”这类反馈看日志就知道是边距设置、窗口宽度还是换行造成的。
      horizontal: readerHorizontalDiagnostics(content, contentStyle),
      pageHeight: readerPageHeight(),
      overlay: layoutElementBox(dom.readerOverlay),
      content: layoutElementBox(content),
      footer: layoutElementBox(dom.readerFooter),
      css: resolveLayoutCssLengths(dom.readerOverlay, {
        readerBottomInset: '--reader-bottom-inset',
        readerContentBottomInset: '--reader-content-bottom-inset',
        readerFooterHeight: '--reader-footer-height',
      }),
      footerPadding: dom.readerFooter
        ? [getComputedStyle(dom.readerFooter).paddingTop, getComputedStyle(dom.readerFooter).paddingBottom].map(roundLayoutNumber)
        : null,
    };
  }
  return snapshot;
}

function readerHorizontalDiagnostics(content, contentStyle) {
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return [roundLayoutNumber(rect.left), roundLayoutNumber(rect.right)];
  };
  // 只取几段正文每一行的左右边界，看正文离右边有多远；不记文字本身。
  let lineLeft = null;
  let lineRight = null;
  let lines = 0;
  const host = dom.readerContentInner || content;
  const paragraphs = typeof host?.querySelectorAll === 'function' && typeof document.createRange === 'function'
    ? [...host.querySelectorAll('p')].slice(0, 12)
    : [];
  for (const paragraph of paragraphs) {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    for (const rect of range.getClientRects()) {
      if (!rect.width) continue;
      lines += 1;
      lineLeft = lineLeft === null ? rect.left : Math.min(lineLeft, rect.left);
      lineRight = lineRight === null ? rect.right : Math.max(lineRight, rect.right);
    }
  }
  const sample = paragraphs[0] ? getComputedStyle(paragraphs[0]) : null;
  const prefs = window.ReaderExtras?.prefs || {};
  return {
    padding: [contentStyle.paddingLeft, contentStyle.paddingRight].map(roundLayoutNumber),
    content: box(content),
    inner: box(dom.readerContentInner),
    textLines: lines ? [roundLayoutNumber(lineLeft), roundLayoutNumber(lineRight), lines] : null,
    scrollbar: Number.isFinite(content.offsetWidth - content.clientWidth) ? content.offsetWidth - content.clientWidth : null,
    font: sample ? [sample.fontSize, sample.letterSpacing, sample.textIndent, sample.textAlign].map(String) : null,
    width: state.reader?.contentWidth || '',
    prefs: {
      padLeft: prefs.pad_left ?? null,
      padRight: prefs.pad_right ?? null,
      letterSpacing: prefs.letter_spacing ?? null,
      justify: prefs.justify ?? null,
      fontFamily: typeof prefs.font_family === 'string' ? prefs.font_family.split(':')[0] : null,
      pageTurn: prefs.page_turn ?? null,
    },
  };
}

function logLayoutDiagnostics(reason = '') {
  let snapshot;
  try {
    snapshot = collectLayoutDiagnostics();
  } catch (error) {
    console.warn('[fanqie] layout diagnostics failed', error);
    return false;
  }
  const detail = JSON.stringify(snapshot);
  if (detail === layoutDiagnosticsState.lastSignature) return false;
  layoutDiagnosticsState.lastSignature = detail;
  return sendClientLog('info', `布局诊断：${reason || 'snapshot'}`, 'layout-diagnostics', detail);
}

function scheduleLayoutDiagnostics(reason = '') {
  layoutDiagnosticsState.reason = reason || layoutDiagnosticsState.reason;
  if (layoutDiagnosticsState.timer) return;
  layoutDiagnosticsState.timer = window.setTimeout(() => {
    layoutDiagnosticsState.timer = 0;
    const pending = layoutDiagnosticsState.reason;
    layoutDiagnosticsState.reason = '';
    logLayoutDiagnostics(pending);
  }, LAYOUT_DIAGNOSTICS_DELAY_MS);
}

// 原始错误只进日志：开发者工具控制台 + 最近 50 条的内存记录（fanqieRecentUiErrors()），
// 同时转一份给后端诊断日志（client_log，用户开了诊断日志才会落盘）。
// 界面上统一显示 view_model.js userFacingError 给出的人话。
const recentUiErrors = [];
function logUiError(error, context = '') {
  const raw = window.LocalBackendViewModel?.userFacingErrorRaw?.(error) ?? String(error?.message || error || '');
  const entry = {
    at: new Date().toISOString(),
    context: String(context || ''),
    message: String(raw || '').slice(0, 500),
    code: String(error?.code || ''),
    status: Number(error?.status || 0) || 0,
  };
  recentUiErrors.push(entry);
  if (recentUiErrors.length > 50) recentUiErrors.shift();
  try {
    console.warn('[fanqie]', context || 'error', error);
  } catch (_) {
    // 日志本身不能再抛错。
  }
  const detail = [
    entry.code ? `code=${entry.code}` : '',
    entry.status ? `status=${entry.status}` : '',
    typeof error?.stack === 'string' ? error.stack.split('\n').slice(0, 6).join('\n') : '',
  ].filter(Boolean).join('\n');
  sendClientLog('error', entry.message, entry.context, detail);
}
window.fanqieRecentUiErrors = () => recentUiErrors.slice();

// 把一条前端日志顺手交给后端（client_log）。规则：
// - 不阻塞：下一轮事件循环再发，不等结果；
// - 静默：失败、超时、后端没这个命令都吞掉，绝不弹提示、也不回到 logUiError（防递归）；
// - 前端先挡一道：同一条内容 30 秒内只发一次，每 60 秒最多 20 条（后端另有脱敏和限流）；
// - 网页版实时连接没连上时直接丢掉，不为了写日志去重连。
// 返回值只表示这次有没有排队发送，测试用。
const CLIENT_LOG_DEDUPE_MS = 30000;
const CLIENT_LOG_WINDOW_MS = 60000;
const CLIENT_LOG_MAX_PER_WINDOW = 20;
const clientLogState = { sending: 0, windowStart: 0, sentInWindow: 0, recent: new Map() };
function sendClientLog(level, message, source = '', detail = '') {
  try {
    if (clientLogState.sending > 0) return false;
    const text = String(message || '').trim().slice(0, 1000);
    if (!text) return false;
    const normalizedLevel = ['error', 'warn', 'info'].includes(level) ? level : 'error';
    const origin = String(source || '').slice(0, 120);
    const now = Date.now();
    const key = `${normalizedLevel}|${origin}|${text}`;
    const last = clientLogState.recent.get(key);
    if (last && now - last < CLIENT_LOG_DEDUPE_MS) return false;
    if (!clientLogState.windowStart || now - clientLogState.windowStart >= CLIENT_LOG_WINDOW_MS) {
      clientLogState.windowStart = now;
      clientLogState.sentInWindow = 0;
    }
    if (clientLogState.sentInWindow >= CLIENT_LOG_MAX_PER_WINDOW) return false;
    if (!isTauriRuntime() && state.stateStream?.readyState !== WebSocket.OPEN) return false;
    clientLogState.sentInWindow += 1;
    clientLogState.recent.set(key, now);
    if (clientLogState.recent.size > 100) {
      for (const [itemKey, at] of clientLogState.recent) {
        if (now - at >= CLIENT_LOG_DEDUPE_MS) clientLogState.recent.delete(itemKey);
      }
    }
    // 后端每个字段最多收 4096 个字符（logging.rs CLIENT_LOG_MAX_INPUT_CHARS）；布局诊断一条约 2KB，不能被截断成半个 JSON。
    const payload = { level: normalizedLevel, message: text, source: origin, detail: String(detail || '').slice(0, 4000) };
    window.setTimeout(() => {
      clientLogState.sending += 1;
      try {
        Promise.resolve(api('client_log', payload)).catch(() => {});
      } catch (_) {
        // 同步抛错也一样静默。
      } finally {
        clientLogState.sending -= 1;
      }
    }, 0);
    return true;
  } catch (_) {
    return false;
  }
}
// compat.js 里兜底的未捕获异常也走这一条。
window.fanqieClientLog = sendClientLog;

function userErrorText(error, fallback = '操作失败，请稍后重试', options = {}) {
  logUiError(error, fallback);
  const format = window.LocalBackendViewModel?.userFacingError;
  return typeof format === 'function' ? format(error, fallback, options) : String(fallback || '操作失败，请稍后重试');
}

function showErrorToast(error, fallback = '操作失败，请稍后重试', options = {}) {
  // 设置就近：出错的提示条带一个“导出日志”，不用再去设置里找。导出日志本身失败时不再套娃。
  if (options.noLogAction) {
    showToast(userErrorText(error, fallback, options), 'error');
    return;
  }
  showToast(userErrorText(error, fallback, options), 'error', {
    actionLabel: '导出日志',
    onAction: () => exportDiagnosticLog(),
    duration: 6000,
  });
}

// options: { actionLabel, onAction, duration }。带动作的提示条（如“撤销”）默认停留 5 秒，
// 动作只会触发一次，点完立即收起。
function showToast(message, type = 'info', options = {}) {
  // Keep one current notification. A rapid sequence of actions must not grow
  // a stack high enough to cover the next control the user needs to tap.
  dom.toastStack?.querySelectorAll('.toast').forEach((item) => item.remove());
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const hasAction = Boolean(options?.actionLabel && typeof options.onAction === 'function');
  const duration = Number(options?.duration) > 0 ? Number(options.duration) : (hasAction ? 5000 : 3200);
  if (hasAction) {
    // .toast/.toast-stack 默认 pointer-events: none；has-action 这条在
    // components.css 里单独打开点击，并排好文字和按钮（.toast-message / .toast-action）。
    toast.classList.add('has-action');
    const text = document.createElement('span');
    text.className = 'toast-message';
    text.textContent = translateUiText(message);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = translateUiText(options.actionLabel);
    let fired = false;
    button.addEventListener('click', () => {
      if (fired) return;
      fired = true;
      toast.remove();
      Promise.resolve()
        .then(() => options.onAction())
        .catch((error) => showErrorToast(error));
    });
    toast.append(text, button);
  } else {
    toast.textContent = translateUiText(message);
  }
  dom.toastStack.appendChild(toast);
  positionToastStack();
  window.requestAnimationFrame(positionToastStack);
  window.setTimeout(() => toast.remove(), duration);
  return toast;
}

function clearToastStack() {
  dom.toastStack?.querySelectorAll('.toast').forEach((item) => item.remove());
}

function observeBottomSurfaces() {
  if (typeof ResizeObserver !== 'function' || positionToastStack._observer) return;
  const observer = new ResizeObserver(() => {
    updateReaderFooterMetrics();
    window.requestAnimationFrame(positionToastStack);
  });
  for (const selector of ['.tabbar', '.job-drawer', '.reader-footer']) {
    const element = document.querySelector(selector);
    if (element) observer.observe(element);
  }
  updateReaderFooterMetrics();
  positionToastStack._observer = observer;
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value) return false;
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch (_) {
      // 部分 WebView 拒绝异步剪贴板（没有用户激活或权限），退回下面的选中复制。
    }
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.top = '0';
  document.body.appendChild(input);
  input.focus();
  input.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    input.remove();
  }
  return ok;
}

function isDialogVisible(overlay) {
  return Boolean(overlay && !overlay.classList.contains('hidden'));
}

function isAnyDialogOpen() {
  return [
    dom.dialogOverlay,
    dom.bookCleanupOverlay,
    dom.bookCommentsOverlay,
    dom.updateChoiceOverlay,
    dom.directoryPickerOverlay,
    dom.readerImagePreview,
    dom.readerThemeOverlay,
  ].some(isDialogVisible);
}

function syncDialogOpenState() {
  document.body.classList.toggle('dialog-open', isAnyDialogOpen());
}

// Issue #425: 阅读器里打开段评、书评或确认框时，按键先交给弹窗。弹窗的 keydown
// 先注册、先执行，Esc 关掉段评后弹窗已经隐藏，阅读器的 keydown 再看就以为没有
// 弹窗，接着把阅读器也关了。所以弹窗处理过的按键记在这里，阅读器直接跳过；
// 弹窗还开着时（确认框的 keydown 注册得比阅读器晚）阅读器也不处理任何按键。
const dialogHandledKeyEvents = new WeakSet();

function markKeyHandledByDialog(event) {
  if (event && typeof event === 'object') dialogHandledKeyEvents.add(event);
}

function readerKeysBlockedByDialog(event) {
  if (event && typeof event === 'object' && dialogHandledKeyEvents.has(event)) return true;
  return [
    dom.dialogOverlay,
    dom.bookCleanupOverlay,
    dom.bookCommentsOverlay,
    dom.paragraphCommentsOverlay,
    dom.updateChoiceOverlay,
    dom.directoryPickerOverlay,
  ].some(isDialogVisible);
}

function focusableDialogElements(overlay) {
  if (!overlay) return [];
  return [...overlay.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  )].filter((element) => !element.hidden && element.getAttribute('aria-hidden') !== 'true');
}

function trapDialogTab(event, overlay) {
  if (event.key !== 'Tab' || !isDialogVisible(overlay)) return;
  const focusable = focusableDialogElements(overlay);
  if (!focusable.length) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function restoreDialogFocus(target) {
  if (!target || !target.isConnected || typeof target.focus !== 'function') return;
  window.requestAnimationFrame(() => {
    try { target.focus({ preventScroll: true }); } catch (_) {}
  });
}

function showConfirm(options = {}) {
  const {
    title = '确认操作',
    message = '确定要继续吗？',
    confirmText = '确定',
    cancelText = '取消',
    tone = 'info',
    altConfirm = null,
    input = null,
    hideCancel = false,
  } = options || {};

  if (
    !dom.dialogOverlay
    || !dom.dialogTitle
    || !dom.dialogMessage
    || !dom.dialogConfirmButton
    || !dom.dialogCancelButton
  ) {
    console.warn('Dialog DOM not ready, skipping confirm dialog');
    return Promise.resolve(false);
  }

  const overlay = dom.dialogOverlay;
  const confirmButton = dom.dialogConfirmButton;
  const cancelButton = dom.dialogCancelButton;
  const returnFocus = document.activeElement;

  dom.dialogTitle.textContent = translateUiText(title || '确认操作');
  dom.dialogMessage.textContent = translateUiText(message || '确定要继续吗？');
  confirmButton.textContent = translateUiText(confirmText || '确定');
  cancelButton.textContent = translateUiText(cancelText || '取消');

  confirmButton.className = tone === 'danger' ? 'danger-button' : 'accent-button';
  // hideCancel：只是告知结果的对话框（#468 批量导入结果）只留一个“知道了”。
  cancelButton.className = hideCancel ? 'ghost-button hidden' : 'ghost-button';

  const altButton = dom.dialogAltButton || null;
  const altActive = Boolean(altConfirm && altConfirm.text && altButton);
  if (altButton) {
    if (altActive) {
      altButton.textContent = translateUiText(altConfirm.text);
      altButton.className = altConfirm.tone === 'accent' ? 'accent-button' : 'danger-button';
      altButton.classList.remove('hidden');
    } else {
      altButton.classList.add('hidden');
    }
  }

  // 可选的单行输入（重命名文件等）：确认时先跑 validate，不通过就留在对话框里显示原因；
  // 通过后 Promise 以输入值兑现，取消仍是 false。
  let inputField = null;
  let inputEl = null;
  let inputHint = null;
  if (input) {
    inputField = document.createElement('div');
    inputField.className = 'field dialog-input-field';
    // multiline：多行文本（编辑简介，#422），回车换行，Ctrl/⌘ + 回车确认。
    const control = input.multiline
      ? `<textarea class="text-input dialog-textarea" rows="8" maxlength="${Number(input.maxLength) || 5000}"></textarea>`
      : `<input class="text-input" type="text" autocomplete="off" spellcheck="false" maxlength="${Number(input.maxLength) || 180}">`;
    inputField.innerHTML = `<div class="filename-input-row">${control}<span class="filename-input-ext"></span></div><div class="field-hint" aria-live="polite"></div>`;
    inputEl = inputField.querySelector('input, textarea');
    inputHint = inputField.querySelector('.field-hint');
    inputEl.value = String(input.value ?? '');
    inputEl.setAttribute('aria-label', translateUiText(input.label || title || ''));
    const suffix = inputField.querySelector('.filename-input-ext');
    if (input.suffix) suffix.textContent = input.suffix;
    else suffix.remove();
    inputHint.textContent = input.hint ? translateUiText(input.hint) : '';
    dom.dialogMessage.insertAdjacentElement('afterend', inputField);
  }
  const validateInput = () => {
    if (!input || typeof input.validate !== 'function') return { ok: true, message: '' };
    const result = input.validate(inputEl.value) || { ok: true };
    inputHint.textContent = result.ok ? (input.hint ? translateUiText(input.hint) : '') : translateUiText(result.message || '');
    inputHint.classList.toggle('field-hint-error', !result.ok);
    confirmButton.disabled = !result.ok;
    return result;
  };

  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();

  return new Promise((resolve) => {
    const onInput = () => validateInput();
    const onInputKeydown = (event) => {
      if (input?.multiline && !(event.ctrlKey || event.metaKey)) return;
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        onConfirm();
      }
    };
    if (inputEl) {
      inputEl.addEventListener('input', onInput);
      inputEl.addEventListener('keydown', onInputKeydown);
      validateInput();
      window.setTimeout(() => {
        inputEl.focus();
        if (input.multiline) inputEl.setSelectionRange?.(inputEl.value.length, inputEl.value.length);
        else inputEl.select();
      }, 30);
    }
    const cleanup = () => {
      if (inputField) inputField.remove();
      confirmButton.disabled = false;
      overlay.classList.add('hidden');
      overlay.setAttribute('aria-hidden', 'true');
      syncDialogOpenState();
      overlay.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeydown);
      confirmButton.removeEventListener('click', onConfirm);
      cancelButton.removeEventListener('click', onCancel);
      if (altButton) altButton.removeEventListener('click', onAlt);
      restoreDialogFocus(returnFocus);
      window.setTimeout(() => void maybePromptForUpdate(state.updateStatus), 0);
    };

    const settle = (result) => {
      cleanup();
      resolve(result);
    };

    const onConfirm = () => {
      if (!inputEl) {
        settle(true);
        return;
      }
      if (!validateInput().ok) return;
      settle(inputEl.value);
    };
    const onCancel = () => settle(false);
    const onAlt = () => settle('alt');
    const onBackdrop = (event) => {
      if (event.target === overlay) settle(false);
    };
    const onKeydown = (event) => {
      if (event.key === 'Escape') settle(false);
      if (event.key === 'Enter' && document.activeElement === confirmButton) settle(true);
      trapDialogTab(event, overlay);
    };

    confirmButton.addEventListener('click', onConfirm);
    cancelButton.addEventListener('click', onCancel);
    if (altButton && altActive) altButton.addEventListener('click', onAlt);
    overlay.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeydown);

    window.requestAnimationFrame(() => {
      try {
        confirmButton.focus({ preventScroll: true });
      } catch (error) {}
    });
  });
}

// Issue #377: second confirmation for large-scale or irreversible actions.
// The first dialog already explains *what* happens; this one states the scale
// and that it cannot be undone, which is what stops a mis-tap.
async function confirmDestructive(options = {}) {
  const {
    title = '再次确认',
    message = '此操作规模较大且不可逆，确定要继续吗？',
    confirmText = '继续执行',
    cancelText = '再想想',
    ...rest
  } = options || {};
  return showConfirm({ ...rest, title, message, confirmText, cancelText, tone: 'danger' });
}

function storageCategoryAction(name) {
  if (name === '短剧播放缓存') return 'drama_cache';
  if (name === '听书缓存') return 'audio_cache';
  if (name === '诊断日志') return 'logs';
  if (name === '共享导出中的 APK 临时副本') return 'shared_export_apks';
  if (name === '短剧临时文件（可清理）') return 'drama_temp';
  if (name === '听书临时文件（可清理）') return 'audio_temp';
  return '';
}

function storageFormatBytes(value) {
  let bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let unit = -1;
  do { bytes /= 1024; unit += 1; } while (bytes >= 1024 && unit < units.length - 1);
  return `${bytes.toFixed(bytes < 10 ? 1 : 0)} ${units[unit]}`;
}

function updateStoragePolicySummary() {
  const summary = document.getElementById('storagePolicySummary');
  if (!summary) return;
  const interval = document.getElementById('storageCleanupInterval');
  const threshold = document.getElementById('storageCleanupThreshold');
  const intervalLabel = interval?.selectedOptions?.[0]?.textContent?.trim() || translateUiText('关闭');
  const thresholdLabel = threshold?.selectedOptions?.[0]?.textContent?.trim() || translateUiText('关闭');
  summary.textContent = `${translateUiText('定时')}：${intervalLabel} · ${translateUiText('超限')}：${thresholdLabel}`;
}

async function refreshStorageOverview() {
  const total = document.getElementById('storageOverviewTotal');
  const list = document.getElementById('storageCategoryList');
  const status = document.getElementById('storageManagementStatus');
  try {
    const result = await api('storage_overview');
    if (!result || !Array.isArray(result.categories)) throw new Error('读取失败');
    if (total) total.textContent = `应用数据 ${storageFormatBytes(result.total_bytes)}`;
    if (list) list.innerHTML = result.categories.map((item) => `
      <div class="storage-category-row">
        <div class="storage-category-label"><span>${escapeHtml(item.name)}</span><small>${Number(item.files || 0).toLocaleString('zh-CN')} 个文件${item.protected ? ' · 保留' : ''}</small></div>
        <strong>${storageFormatBytes(item.bytes)}</strong>
        ${item.clearable && Number(item.bytes) > 0 ? `<button class="ghost-button storage-clear-one" type="button" data-category="${storageCategoryAction(item.name)}" data-label="${escapeHtml(item.name)}">清理</button>` : ''}
        ${Array.isArray(item.details) && item.details.length ? `<details class="storage-breakdown"><summary>查看构成</summary><div class="storage-breakdown-list">${item.details.map((part) => `<div class="storage-breakdown-item"><span>${escapeHtml(part.name)}</span><small>${Number(part.files || 0).toLocaleString('zh-CN')} 个文件</small><strong>${storageFormatBytes(part.bytes)}</strong></div>`).join('')}</div></details>` : ''}
      </div>`).join('');
    const policy = result.policy || {};
    const interval = document.getElementById('storageCleanupInterval');
    const threshold = document.getElementById('storageCleanupThreshold');
    if (interval && document.activeElement !== interval) interval.value = String(policy.interval_days || 0);
    if (threshold && document.activeElement !== threshold) threshold.value = String(policy.threshold_bytes || 0);
    updateStoragePolicySummary();
    list?.querySelectorAll('.storage-clear-one').forEach((button) => button.addEventListener('click', () => {
      void clearStorageCategory(button.dataset.category, button.dataset.label);
    }));
    if (status && result.notice) status.textContent = '播放缓存已较大；可在上方清理，已下载内容会保留。';
    return result;
  } catch (error) {
    if (total) total.textContent = '暂时无法读取存储占用';
    if (status) status.textContent = String(error?.message || error);
    return null;
  }
}

async function refreshStorageCacheDetails() {
  const panel = document.getElementById('storageCacheDetails');
  const button = document.getElementById('storageCacheDetailsButton');
  if (!panel) return;
  panel.hidden = false;
  panel.textContent = translateUiText('正在只读扫描缓存目录…');
  if (button) button.disabled = true;
  try {
    const result = await api('storage_cache_details');
    const directories = Array.isArray(result?.directories) ? result.directories : [];
    if (!result?.exists) {
      panel.textContent = result?.complete === false
        ? translateUiText('无法完整读取缓存目录；统计结果不可用。离线小说目录不会被扫描。')
        : translateUiText('缓存目录当前不存在。离线小说目录不会被扫描。');
      return;
    }
    if (!directories.length || !Number(result.files || 0)) {
      panel.innerHTML = result.complete === false
        ? `${translateUiText('缓存目录部分不可读，暂未统计到可读取文件；不能据此判断缓存为空。')} ${translateUiText('离线小说目录不会被扫描。')}`
        : translateUiText('缓存目录中没有可统计的文件。离线小说目录不会被扫描。');
      return;
    }
    const typeRows = (types) => (Array.isArray(types) ? types : []).map((item) => `
      <div class="storage-cache-type"><span>${escapeHtml(translateUiText(item.extension))}</span><small>${Number(item.files || 0).toLocaleString(currentUiLocale())}${translateUiText('个文件')}</small><strong>${storageFormatBytes(item.bytes)}</strong></div>`).join('');
    panel.innerHTML = `
      <div class="storage-cache-details-heading">${translateUiText('缓存目录共')} ${storageFormatBytes(result.bytes)} · ${Number(result.files || 0).toLocaleString(currentUiLocale())}${translateUiText('个文件')}</div>
      <div class="settings-hint">${translateUiText('只读统计，不列文件名；已下载小说目录完全排除，不会读取或修改。')}</div>
      ${result.complete === false ? `<div class="settings-hint" role="status">${translateUiText('统计不完整：部分目录不可读或包含符号链接，以下仅为可读取部分。')} (${Number(result.skipped_entries || 0).toLocaleString(currentUiLocale())})</div>` : ''}
      <div class="storage-cache-directory-list">${directories.map((directory) => `
        <details class="storage-cache-directory" open>
          <summary><span>${escapeHtml(directory.name)}</span><small>${Number(directory.files || 0).toLocaleString(currentUiLocale())}${translateUiText('个文件')}</small><strong>${storageFormatBytes(directory.bytes)}</strong></summary>
          <div class="storage-cache-types">${typeRows(directory.types)}</div>
        </details>`).join('')}</div>`;
  } catch (error) {
    panel.textContent = `${translateUiText('读取缓存明细失败：')}${String(error?.message || error)}`;
  } finally {
    if (button) button.disabled = false;
  }
}

async function clearStorageCategory(category, label) {
  const whole = category === 'safe_cache';
  const accepted = await confirmDestructive({
    title: whole ? '清理可重建数据' : `清理${label}`,
    message: whole
      ? '将删除短剧播放缓存、听书缓存、过期临时文件、较旧日志和共享导出中的 APK 临时副本；已下载内容、数据库、其他导出文件和最新日志会保留。此操作不可撤销。'
      : (category === 'drama_temp' || category === 'audio_temp')
        ? '将删除超过 1 小时未更新的临时文件；正在写入的文件、已下载内容及数据库会保留。此操作不可撤销。'
        : `将删除${label}中的可重建文件；已下载小说、已登记的短剧下载及数据库会保留。此操作不可撤销。`,
    confirmText: '清理',
  });
  if (!accepted) return;
  const status = document.getElementById('storageManagementStatus');
  try {
    const result = await api('storage_clear', { category });
    if (status) status.textContent = `已清理 ${Number(result?.removed_files || 0).toLocaleString('zh-CN')} 个文件，释放 ${storageFormatBytes(result?.removed_bytes)}。`;
    await refreshStorageOverview();
  } catch (error) {
    if (status) status.textContent = `清理失败：${String(error?.message || error)}`;
  }
}

async function saveStoragePolicy() {
  const interval = Number(document.getElementById('storageCleanupInterval')?.value || 0);
  const threshold = Number(document.getElementById('storageCleanupThreshold')?.value || 0);
  const status = document.getElementById('storageManagementStatus');
  try {
    await api('storage_policy_save', { interval_days: interval, threshold_bytes: threshold });
    updateStoragePolicySummary();
    if (status) status.textContent = '自动清理设置已保存；只在应用运行时检查。';
    void runStorageMaintenance();
  } catch (error) { if (status) status.textContent = `设置保存失败：${String(error?.message || error)}`; }
}

async function runStorageMaintenance() {
  try {
    const result = await api('storage_auto_maintain');
    const status = document.getElementById('storageManagementStatus');
    if (status && result?.cleaned) status.textContent = `已按设置自动清理，释放 ${storageFormatBytes(result.cleared?.removed_bytes)}。`;
    if (status && result?.notice) status.textContent = '播放缓存已较大；可在上方清理，已下载内容会保留。';
    if (result?.cleaned || result?.notice) void refreshStorageOverview();
  } catch (_) { /* 自动维护失败不打扰；设置页刷新时会显示具体错误 */ }
}

function bindStorageManagement() {
  document.getElementById('storageRefreshButton')?.addEventListener('click', () => { void refreshStorageOverview(); });
  document.getElementById('storageCacheDetailsButton')?.addEventListener('click', () => { void refreshStorageCacheDetails(); });
  document.getElementById('storageClearAllButton')?.addEventListener('click', () => { void clearStorageCategory('safe_cache', '可重建数据'); });
  document.getElementById('storageCleanupInterval')?.addEventListener('change', () => {
    updateStoragePolicySummary();
    void saveStoragePolicy();
  });
  document.getElementById('storageCleanupThreshold')?.addEventListener('change', () => {
    updateStoragePolicySummary();
    void saveStoragePolicy();
  });
  updateStoragePolicySummary();
  void refreshStorageOverview();
  void runStorageMaintenance();
  window.setInterval(runStorageMaintenance, 30 * 60 * 1000);
}

if (typeof document !== 'undefined' && document.getElementById) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindStorageManagement, { once: true });
  else bindStorageManagement();
}

function resolveBookCleanupName(bookId, explicitName = '') {
  const key = String(bookId || '').trim();
  const offline = offlineBookSummary(key) || {};
  const local = state.bookshelf.find((book) => String(book.book_id || '') === key) || {};
  const official = (state.officialBookshelf?.items || [])
    .find((book) => String(book.book_id || '') === key) || {};
  const current = String(state.currentDetail?.book_id || '') === key ? state.currentDetail : {};
  return [
    explicitName,
    offline.book_name,
    offline.title,
    local.book_name,
    local.title,
    official.title,
    official.book_name,
    current.book_name,
    current.title,
    key,
  ].map((value) => String(value || '').trim()).find(Boolean) || translateUiText('未知书名');
}

function syncBookCleanupSelection() {
  if (!dom.bookCleanupExecuteButton) return;
  const clearTemporary = Boolean(dom.cleanupTemporaryCache?.checked);
  const removeOffline = Boolean(dom.cleanupOfflineContent?.checked && !dom.cleanupOfflineContent.disabled);
  const removeAudio = Boolean(dom.cleanupDownloadedAudio?.checked && !dom.cleanupDownloadedAudio.disabled);
  dom.bookCleanupExecuteButton.disabled = !clearTemporary && !removeOffline && !removeAudio;
}

// #486：一本书在“下载音频”里存下的有声书章节。传当前详情里的章节 ID，
// 后端才能认出 #486 之前下载、没记下属于哪本书的章节；没有时后端按目录补。
function downloadedAudioRequest(bookId) {
  const key = String(bookId || '').trim();
  const payload = { book_id: key };
  const detail = state.currentDetail;
  if (detail && String(detail.book_id || '') === key && Array.isArray(detail.chapters)) {
    const ids = detail.chapters
      .map((chapter) => String(chapter?.item_id || chapter?.chapter_id || '').trim())
      .filter(Boolean);
    if (ids.length) payload.item_ids = ids;
  }
  return payload;
}

async function countDownloadedAudio(bookIds) {
  const ids = [...new Set((bookIds || []).map((id) => String(id || '').trim()).filter((id) => /^\d+$/.test(id)))];
  const counts = await Promise.all(ids.map(async (bookId) => {
    try {
      const result = await api('audio_offline_book_status', downloadedAudioRequest(bookId));
      return { bookId, chapters: Math.max(0, Number(result?.chapters) || 0) };
    } catch (_) {
      return { bookId, chapters: 0 };
    }
  }));
  return counts.filter((entry) => entry.chapters > 0);
}

function setCleanupAudioAvailability(count, { loading = false } = {}) {
  const available = !loading && count > 0;
  if (dom.cleanupDownloadedAudio) {
    if (!available) dom.cleanupDownloadedAudio.checked = false;
    dom.cleanupDownloadedAudio.disabled = !available;
  }
  dom.cleanupAudioOption?.classList.toggle('disabled', !available);
  dom.cleanupAudioOption?.setAttribute('aria-disabled', available ? 'false' : 'true');
  if (dom.cleanupAudioAvailability) {
    dom.cleanupAudioAvailability.textContent = translateUiText(loading
      ? '正在查找下载的音频...'
      : (available ? `已下载 ${count} 章音频` : '当前没有下载的音频'));
  }
  syncBookCleanupSelection();
}

async function refreshCleanupAudioAvailability(bookIds) {
  const token = Symbol('cleanup-audio');
  state.bookCleanupDialog.audioToken = token;
  setCleanupAudioAvailability(0, { loading: true });
  const found = await countDownloadedAudio(bookIds);
  if (!state.bookCleanupDialog.open || state.bookCleanupDialog.audioToken !== token) return;
  setCleanupAudioAvailability(found.reduce((sum, entry) => sum + entry.chapters, 0));
}

// #486：删掉这些书“下载音频”存下的文件，返回合计结果。
async function removeDownloadedAudio(bookIds) {
  const total = { deleted: 0, missing: 0, failed: 0, error: '' };
  for (const bookId of bookIds) {
    const result = await api('audio_offline_remove_book', downloadedAudioRequest(bookId));
    total.deleted += Number(result?.deleted) || 0;
    total.missing += Number(result?.missing) || 0;
    total.failed += Number(result?.failed) || 0;
    if (!total.error && result?.error) total.error = String(result.error);
  }
  return total;
}

function downloadedAudioRemovedMessage(total) {
  if (!total) return '';
  const removed = total.deleted + total.missing;
  return total.failed
    ? `已删除 ${removed} 个有声书音频文件，另有 ${total.failed} 个未能删除`
    : `已删除 ${removed} 个有声书音频文件`;
}

function openBookCleanupDialog(bookId, options = {}) {
  const key = String(bookId || '').trim();
  if (!key || !dom.bookCleanupOverlay) {
    showToast('请先选择一本书', 'error');
    return;
  }
  const bookName = resolveBookCleanupName(key, options.bookName);
  const bookIds = Array.isArray(options.bookIds) && options.bookIds.length
    ? options.bookIds.map((id) => String(id || '')).filter(Boolean)
    : [key];
  const hasOfflineContent = hasOfflineBookContent(key)
    || bookIds.some((id) => hasOfflineBookContent(id));
  state.bookCleanupDialog = {
    open: true,
    bookId: key,
    bookIds,
    bookName,
    source: options.source === 'detail' ? 'detail' : 'bookshelf',
    returnFocus: options.returnFocus || document.activeElement,
  };
  if (dom.bookCleanupTitle) {
    dom.bookCleanupTitle.textContent = bookIds.length > 1
      ? translateUiText(`批量清理 ${bookIds.length} 本书`)
      : `${translateUiText('清理本书')}：《${bookName}》`;
  }
  if (dom.bookCleanupDescription) {
    dom.bookCleanupDescription.textContent = translateUiText('请选择要清理的内容。默认不会删除任何内容。');
  }
  if (dom.cleanupTemporaryCache) dom.cleanupTemporaryCache.checked = false;
  if (dom.cleanupOfflineContent) {
    dom.cleanupOfflineContent.checked = false;
    dom.cleanupOfflineContent.disabled = !hasOfflineContent;
  }
  dom.cleanupOfflineOption?.classList.toggle('disabled', !hasOfflineContent);
  dom.cleanupOfflineOption?.setAttribute('aria-disabled', hasOfflineContent ? 'false' : 'true');
  dom.cleanupOfflineAvailability?.classList.toggle('hidden', hasOfflineContent);
  syncBookCleanupSelection();
  void refreshCleanupAudioAvailability(bookIds);
  dom.bookCleanupOverlay.classList.remove('hidden');
  dom.bookCleanupOverlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();
  window.requestAnimationFrame(() => {
    try { dom.cleanupTemporaryCache?.focus({ preventScroll: true }); } catch (_) {}
  });
}

function closeBookCleanupDialog({ promptForUpdate = true } = {}) {
  if (!state.bookCleanupDialog.open) return;
  const returnFocus = state.bookCleanupDialog.returnFocus;
  state.bookCleanupDialog = {
    open: false,
    bookId: '',
    bookIds: [],
    bookName: '',
    source: '',
    returnFocus: null,
  };
  dom.bookCleanupOverlay?.classList.add('hidden');
  dom.bookCleanupOverlay?.setAttribute('aria-hidden', 'true');
  syncDialogOpenState();
  restoreDialogFocus(returnFocus);
  if (promptForUpdate) {
    window.setTimeout(() => void maybePromptForUpdate(state.updateStatus), 0);
  }
}

// Issue #402：导出 bookid 以前用 Blob 下载，文件落在 WebView 自己决定的位置
// （Windows 上是系统「下载」文件夹），界面不提示路径，用户在保存目录里找不到。
// 现在由后端写进「设置 → 保存目录」，导出后弹窗给出完整路径和「打开所在文件夹」。
async function exportBookshelfIdsToFile() {
  const source = state.bookshelfSource === 'official' ? 'official' : 'local';
  try {
    const result = await withUserAction('正在导出 bookid...', () => api('bookshelf_export_ids_file', {
      source,
      include_comments: true,
      save_dir: state.settingsForm?.save_dir || '',
    }));
    const count = Number(result?.count || 0);
    const path = String(result?.path || '');
    if (!result?.ok || !count || !path) {
      showToast('当前书架没有可导出的书籍（本地导入的 TXT / EPUB 没有 bookid）', 'error');
      return;
    }
    const open = await showConfirm({
      title: 'bookid 已导出',
      message: `已导出 ${count} 个 bookid，文件保存在：${path}`,
      confirmText: '打开所在文件夹',
      cancelText: '关闭',
      tone: 'default',
    });
    if (open) await openPath(path, true);
  } catch (error) {
    const message = String(error?.message || error || '');
    if (message.includes('请先选择保存目录')) {
      showToast('请先在“设置 → 保存目录”选择目录，导出的 bookid 文件会保存在那里', 'error');
      return;
    }
    showToast(message, 'error');
  }
}

// Issue #402：给本地书架里的书设置分组；留空表示移到未分组。
async function promptLocalBookshelfGroup(bookIds) {
  const ids = (bookIds || []).map((value) => String(value || '')).filter(Boolean);
  if (!ids.length) return;
  const current = ids.length === 1
    ? String(state.bookshelf.find((item) => String(item.book_id || '') === ids[0])?.group_name || '')
    : (state.localBookshelfFilter === 'group' && state.localBookshelfGroup && state.localBookshelfGroup !== LOCAL_UNGROUPED_KEY
      ? state.localBookshelfGroup
      : '');
  const input = window.prompt(translateUiText('请输入分组名称（例如：玄幻、都市、已读完）；留空表示移到未分组：'), current);
  if (input === null) return;
  const groupName = String(input).trim();
  try {
    const result = await withUserAction('正在设置本地书架分组...', () => api('bookshelf_set_group', {
      book_ids: ids,
      group_name: groupName,
    }));
    if (Array.isArray(result?.items)) state.bookshelf = result.items;
    const savedName = String(result?.group_name ?? groupName);
    renderBookshelf();
    showToast(savedName ? `已把 ${ids.length} 本书移到分组“${savedName}”` : `已把 ${ids.length} 本书移到未分组`, 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

function localBookshelfGroupLabel(bookId) {
  const name = String(state.bookshelf.find((item) => String(item.book_id || '') === String(bookId || ''))?.group_name || '').trim();
  return name ? `分组：${name}` : '设置分组';
}

function localBookshelfGroups(items) {
  const groups = officialBookshelfGroups(items);
  const ungrouped = (items || []).filter((book) => !String(book.group_name || '').trim()).length;
  if (ungrouped) groups.push({ name: LOCAL_UNGROUPED_KEY, label: '未分组', count: ungrouped });
  return groups;
}

function localBookshelfGroupWallMarkup(groups) {
  const named = groups.filter((group) => group.name !== LOCAL_UNGROUPED_KEY);
  const hint = named.length
    ? ''
    : `<div class="empty-state">${escapeHtml(translateUiText('还没有分组。点“批量操作”勾选书籍后点“设置分组”，或在书籍卡片上点“分组”，输入名称即可创建分组。'))}</div>`;
  return hint + `<div class="bookshelf-group-wall">` + groups.map((group) => `
    <button class="bookshelf-group-card" type="button" data-action="open-local-group" data-group-name="${escapeHtml(group.name)}">
      <div class="bookshelf-group-name">${escapeHtml(translateUiText(group.label || group.name))}</div>
      <div class="bookshelf-group-count">${formatNumber(group.count)} 本</div>
      <div class="bookshelf-group-hint">点击进入分组</div>
    </button>`).join('') + `</div>`;
}

// ---------------------------------------------------------------- 书架细节（参考 fqapp / Legado）

const TODAY_READING_STORAGE_KEY = 'fanqie.readingToday';

function readTodayReadingRecord() {
  try {
    const raw = window.localStorage.getItem(TODAY_READING_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

// 阅读时长落账时顺带记一笔“今日已读”（本机、按本地日期）。这是展示用的小计数，
// 写不进去就算了，不影响后端的阅读时长统计。
// 每攒 15 秒写一次存储，不在每次计时都写。
let todayReadingUnsavedSeconds = 0;

function flushTodayReadingSeconds() {
  const seconds = Math.floor(todayReadingUnsavedSeconds);
  if (seconds <= 0) return;
  todayReadingUnsavedSeconds -= seconds;
  const vm = window.LocalBackendViewModel;
  if (typeof vm?.addTodayReadingSeconds !== 'function') return;
  const next = vm.addTodayReadingSeconds(readTodayReadingRecord(), seconds);
  try { window.localStorage.setItem(TODAY_READING_STORAGE_KEY, JSON.stringify(next)); } catch (_) { /* 展示用，忽略 */ }
}

function todayReadingMinutesNow() {
  const vm = window.LocalBackendViewModel;
  if (typeof vm?.todayReadingMinutes !== 'function') return 0;
  return vm.todayReadingMinutes(readTodayReadingRecord(), new Date(), todayReadingUnsavedSeconds);
}

function checkableShelfBookIds() {
  return (state.bookshelf || [])
    .filter((book) => {
      const kind = String(book.kind || '').trim();
      if (kind === 'drama' || kind === 'comic') return false;
      return !isLocalBook(book.book_id) && !mediaKindOf(book.book_id);
    })
    .map((book) => String(book.book_id || ''))
    .filter(Boolean);
}

function localBookshelfToolbarMarkup(extraStat = '') {
  if (!shelfEnhancedEnabled()) return '';
  const minutes = todayReadingMinutesNow();
  const busy = Boolean(state.bookshelfUpdateCheck?.active);
  const canCheck = checkableShelfBookIds().length > 0;
  const checkButton = canCheck
    ? `<button class="ghost-button" type="button" data-action="check-bookshelf-updates" title="重新获取目录，看看哪些书出了新章节"${busy ? ' disabled aria-busy="true"' : ''}>${busy ? '正在检查更新…' : '检查更新'}</button>`
    : '';
  const extra = extraStat ? `<span class="bookshelf-today-extra">${escapeHtml(extraStat)}</span>` : '';
  return `<div class="bookshelf-today-row"><span class="bookshelf-today-stats"><span class="bookshelf-today-read">${escapeHtml(`今日已读 ${minutes} 分钟`)}</span>${extra}</span>${checkButton}</div>`;
}

async function checkBookshelfUpdates() {
  if (state.bookshelfUpdateCheck.active) return;
  const bookIds = checkableShelfBookIds();
  if (!bookIds.length) {
    showToast('书架上没有可以检查更新的小说', 'info');
    return;
  }
  state.bookshelfUpdateCheck.active = true;
  renderBookshelf();
  try {
    const result = await api('bookshelf_check_updates', { book_ids: bookIds });
    try {
      const list = await api('bookshelf_list');
      if (Array.isArray(list?.items)) state.bookshelf = list.items;
    } catch (_) { /* 后端会广播新状态，这里只是尽早刷新 */ }
    const message = window.LocalBackendViewModel?.bookshelfUpdateCheckMessage?.(result)
      || { text: '检查完成', tone: 'success' };
    showToast(message.text, message.tone);
  } catch (error) {
    showErrorToast(error, '检查更新失败');
  } finally {
    state.bookshelfUpdateCheck.active = false;
    renderBookshelf();
  }
}

// 桌面端不刷新 mobileStatus（默认 online: false），所以只看 navigator.onLine；
// Android WebView 的 navigator.onLine 也跟系统网络走。
function bookshelfOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

// 书架是空的、但本机还留着离线缓存的书（移出书架时没勾“同时删除离线缓存”）。
function offlineLibraryBooks() {
  return Object.values(state.offlineBooks || {})
    .filter((summary) => summary && summary.book_id && Number(summary.cached_chapters) > 0)
    .sort((left, right) => Number(right.updated_at || 0) - Number(left.updated_at || 0));
}

function offlineLibraryMarkup(books) {
  const rows = books.map((summary) => {
    const id = escapeHtml(String(summary.book_id));
    const name = escapeHtml(summary.book_name || summary.book_id);
    const total = Number(summary.total_chapters) || 0;
    const cached = Number(summary.cached_chapters) || 0;
    const count = total > 0 ? `已缓存 ${cached}/${total} 章` : `已缓存 ${cached} 章`;
    return `<li class="offline-library-item"><span class="offline-library-name" title="${name}">${name}</span><span class="offline-library-count">${escapeHtml(count)}</span><button class="ghost-button" type="button" data-action="read-offline-book" data-book-id="${id}" data-book-name="${name}">阅读</button></li>`;
  }).join('');
  return `<ul class="offline-library-list" aria-label="离线书库">${rows}</ul>`;
}

// 书架空状态（书架增强打开时）：断网时优先引到离线书库。
// 在线时保留原来的说明（提到导入 TXT / EPUB），发现页增强也打开时再加一颗去发现页的按钮。
// 书架增强关闭时和原来完全一样，只有一句说明。
function localBookshelfEmptyMarkup() {
  const legacy = '本地书架为空。可搜索书籍加入书架，或点击“导入 TXT / EPUB”阅读本地小说。';
  // 审查：空状态要有下一步，书架增强关着也给一颗「去搜书」。
  const searchButton = '<div class="empty-state-actions"><button class="accent-button" type="button" data-action="shelf-empty-go-search">去搜书</button></div>';
  if (!shelfEnhancedEnabled()) return `<div class="empty-state bookshelf-empty-state"><div>${legacy}</div>${searchButton}</div>`;
  const offlineBooks = offlineLibraryBooks();
  const decide = window.LocalBackendViewModel?.shelfEmptyState;
  const next = typeof decide === 'function'
    ? decide({ online: bookshelfOnline(), offlineCount: offlineBooks.length, discoverEnabled: discoverEnhancedEnabled() })
    : null;
  if (!next || next.action === 'go-discover') {
    const button = next
      ? `<div class="empty-state-actions"><button class="accent-button" type="button" data-action="shelf-empty-go-discover">${escapeHtml(next.actionLabel || '去发现页')}</button></div>`
      : searchButton;
    return `<div class="empty-state bookshelf-empty-state"><div>${legacy}</div>${button}</div>`;
  }
  const showLibrary = next.action === 'open-offline-library' && state.shelfOfflineLibraryOpen;
  const button = showLibrary
    ? ''
    : `<div class="empty-state-actions"><button class="accent-button" type="button" data-action="shelf-empty-${escapeHtml(next.action)}">${escapeHtml(next.actionLabel || '')}</button></div>`;
  return `<div class="empty-state bookshelf-empty-state"><div>${escapeHtml(next.message || legacy)}</div>${button}${showLibrary ? offlineLibraryMarkup(offlineBooks) : ''}</div>`;
}

// 空书架、空下载记录的「去搜书 / 去找书」：切到发现页的搜索并把光标放进搜索框。
function goFindBooks() {
  setView('discover');
  if (typeof setDiscoverPane === 'function') setDiscoverPane('search');
  window.setTimeout(() => dom.searchKeywordInput?.focus(), 0);
}

function handleShelfEmptyAction(action, button) {
  if (action === 'shelf-empty-go-discover') {
    setView('discover');
  } else if (action === 'shelf-empty-go-search' || action === 'history-empty-go-search') {
    goFindBooks();
  } else if (action === 'shelf-empty-open-offline-library') {
    state.shelfOfflineLibraryOpen = true;
    renderBookshelf();
  } else if (action === 'shelf-empty-retry') {
    renderBookshelf();
    if (!bookshelfOnline()) showToast('仍然连不上网络，请检查网络后再试', 'info');
  } else if (action === 'read-offline-book') {
    const bookId = button?.dataset.bookId;
    if (bookId) openReader(bookId, button.dataset.bookName || bookId);
  }
}

// 长按书架卡片进入多选并选中这一本（参考 fqapp）。只对带批量勾选框的卡片生效；
// 手指移动超过 10px 算滚动，长按触发后吞掉随之而来的那次点击和系统菜单。
const BOOKSHELF_LONG_PRESS_MS = 500;
const bookshelfLongPress = { timer: 0, start: null, card: null, fired: false };

function cancelBookshelfLongPress() {
  if (bookshelfLongPress.timer) clearTimeout(bookshelfLongPress.timer);
  bookshelfLongPress.timer = 0;
  bookshelfLongPress.start = null;
  bookshelfLongPress.card = null;
}

function bookshelfLongPressTarget(event) {
  const card = event.target?.closest?.('.bookshelf-card[data-book-id]');
  // 本地书架上的短剧、漫画卡片没有批量勾选框（批量操作只管小说），长按不进多选。
  if (!card || card.classList.contains('media-bookshelf-card')) return null;
  // 按在卡片上的按钮（详情、下载……）不算，只算封面和标题那一块。
  const control = event.target.closest('button, a, input, select, textarea, label');
  if (control && !control.classList.contains('bookshelf-open-area')) return null;
  return card;
}

function installBookshelfLongPress(list) {
  if (!list || list.dataset.longPressReady) return;
  list.dataset.longPressReady = '1';
  list.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (!shelfEnhancedEnabled()) return;
    const card = bookshelfLongPressTarget(event);
    cancelBookshelfLongPress();
    bookshelfLongPress.fired = false;
    if (!card) return;
    bookshelfLongPress.card = card;
    bookshelfLongPress.start = { x: event.clientX, y: event.clientY };
    bookshelfLongPress.timer = setTimeout(() => {
      const bookId = String(card.dataset.bookId || '');
      cancelBookshelfLongPress();
      if (!bookId) return;
      bookshelfLongPress.fired = true;
      if (!state.bookshelfBatch.active) setBookshelfBatchActive(true);
      state.bookshelfBatch.selected.add(bookId);
      navigator.vibrate?.(12);
      renderBookshelf();
    }, BOOKSHELF_LONG_PRESS_MS);
  });
  list.addEventListener('pointermove', (event) => {
    if (!bookshelfLongPress.timer) return;
    const moved = window.LocalBackendViewModel?.longPressMoved?.(
      bookshelfLongPress.start,
      { x: event.clientX, y: event.clientY },
    );
    if (moved) cancelBookshelfLongPress();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => {
    list.addEventListener(type, cancelBookshelfLongPress);
  });
  list.addEventListener('contextmenu', (event) => {
    if (bookshelfLongPress.fired || bookshelfLongPress.timer) event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    if (!bookshelfLongPress.fired) return;
    bookshelfLongPress.fired = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

function localBookshelfItemsByKind(items, filter = 'all') {
  const source = Array.isArray(items) ? items : [];
  if (filter === 'all') return source.slice();
  return source.filter((book) => {
    const rawKind = String(book?.kind || mediaKindOf(book?.book_id) || '').trim();
    const kind = rawKind === 'drama' || rawKind === 'comic' ? rawKind : 'novel';
    return kind === filter;
  });
}

function renderLocalBookshelfList() {
  const items = localBookshelfItemsByKind(state.bookshelf, state.localBookshelfKindFilter);
  const toolbar = localBookshelfToolbarMarkup();
  if (state.localBookshelfFilter !== 'group') {
    setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', toolbar + localBookshelfStatusBarMarkup(items) + localBookshelfCardsMarkup(items));
    return;
  }
  const groups = localBookshelfGroups(items);
  const selected = String(state.localBookshelfGroup || '');
  if (selected && !groups.some((group) => group.name === selected)) {
    state.localBookshelfGroup = '';
    saveLocalBookshelfView();
  }
  if (!state.localBookshelfGroup) {
    // 分组数和“今日已读”放在同一行统计里，右边是“检查更新”；书架增强关闭、
    // 没有这一行时才单独显示在书架上方。
    const groupCount = translateUiText(`共 ${groups.filter((group) => group.name !== LOCAL_UNGROUPED_KEY).length} 个分组`);
    const statsRow = localBookshelfToolbarMarkup(groupCount);
    if (dom.officialBookshelfMeta) dom.officialBookshelfMeta.textContent = statsRow ? '' : groupCount;
    setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', statsRow + localBookshelfGroupWallMarkup(groups));
    return;
  }
  const ungrouped = state.localBookshelfGroup === LOCAL_UNGROUPED_KEY;
  const groupItems = items.filter((book) => {
    const name = String(book.group_name || '').trim();
    return ungrouped ? !name : name === state.localBookshelfGroup;
  });
  const title = ungrouped ? translateUiText('未分组') : state.localBookshelfGroup;
  const header = `<div class="bookshelf-group-header"><button class="ghost-button" type="button" data-action="close-local-group">← 返回全部分组</button><span class="bookshelf-group-title">${escapeHtml(title)} · ${formatNumber(groupItems.length)} 本</span></div>`;
  setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', toolbar + header + localBookshelfStatusBarMarkup(groupItems) + localBookshelfCardsMarkup(groupItems));
}

/** 书架卡片；按连载状态分类打开时只列选中那一类（参考 #410）。 */
function localBookshelfCardsMarkup(items) {
  const shown = filterBookshelfByStatus(items);
  if (items.length && !shown.length) {
    return `<div class="empty-state">${escapeHtml(translateUiText('这一类里还没有书。'))}</div>`;
  }
  return shown.map((book) => bookshelfCardMarkup(book)).join('');
}

async function handleBookshelfBatchAction(action) {
  if (action === 'select-all') {
    visibleBookshelfBookIds().forEach((bookId) => state.bookshelfBatch.selected.add(bookId));
    renderBookshelf();
    return;
  }
  if (action === 'clear') {
    state.bookshelfBatch.selected.clear();
    renderBookshelf();
    return;
  }
  if (action === 'export-ids') {
    await exportBookshelfIdsToFile();
    return;
  }
  if (action === 'import-ids') {
    const content = window.prompt(translateUiText('请粘贴 bookid 列表（每行一个，支持 fanqie-bookshelf-*.txt 格式、官方 App 分享链接，# 开头为注释）：'), '');
    if (content === null || !String(content).trim()) return;
    try {
      const result = await withUserAction('正在导入到本地书架...', () => api('bookshelf_import_ids', { content }));
      const list = await api('bookshelf_list');
      if (Array.isArray(list?.items)) state.bookshelf = list.items;
      renderBookshelf();
      showToast(`已加入本地书架 ${result?.added || 0} 本`, 'success');
    } catch (error) {
      showErrorToast(error);
    }
    return;
  }
  const bookIds = selectedBookshelfBookIds();
  if (!bookIds.length) {
    showToast('请先勾选要操作的书籍', 'error');
    return;
  }
  if (action === 'move-local') {
    await promptLocalBookshelfGroup(bookIds);
    return;
  }
  if (action === 'add-local') {
    await runBookshelfBatch('正在批量加入本地书架...', bookIds, async (bookId) => {
      const entry = (state.officialBookshelf?.items || []).find((item) => String(item.book_id || '') === bookId) || {};
      const payload = await api('bookshelf_add', {
        book_id: bookId,
        book_name: entry.title || entry.book_name || '',
        author: entry.author || '',
        cover_url: entry.cover_url || '',
        category: '',
        description: entry.description || '',
      });
      if (Array.isArray(payload?.items)) state.bookshelf = payload.items;
    });
    return;
  }
  if (action === 'cache-offline') {
    // 新版本只支持一本一本下载（番茄风控）：一次只缓存一本。
    if (bookIds.length > 1) {
      showToast(MULTI_BOOK_DOWNLOAD_DISABLED_TEXT, 'error', { duration: 10000 });
      return;
    }
    await runBookshelfBatch('正在缓存离线内容...', bookIds, async (bookId) => {
      if (isLocalBook(bookId)) return;
      const entry = state.bookshelf.find((item) => String(item.book_id || '') === bookId)
        || (state.officialBookshelf?.items || []).find((item) => String(item.book_id || '') === bookId)
        || {};
      const job = await api('offline_book_cache', {
        book_id: bookId,
        force_refresh: Boolean(offlineBookSummary(bookId)?.complete),
        book_name: entry.book_name || entry.title || '',
        author: entry.author || '',
      });
      if (Array.isArray(job?.bookshelf)) state.bookshelf = job.bookshelf;
    });
    return;
  }
  if (action === 'cleanup') {
    openBookCleanupDialog(bookIds[0], {
      bookIds,
      source: 'bookshelf',
      returnFocus: dom.bookshelfBatchBar?.querySelector('[data-batch-action="cleanup"]'),
    });
    return;
  }
  if (action === 'move-official') {
    const groupName = window.prompt(translateUiText('请输入目标分组名称；留空表示移到未分组：'), '');
    if (groupName === null) return;
    await runBookshelfBatch('正在批量移动官方书架分组...', bookIds, async (bookId) => {
      const bookshelf = await api('official_bookshelf_move', { book_id: bookId, group_name: groupName.trim() });
      if (bookshelf) state.officialBookshelf = bookshelf;
    });
    return;
  }
  if (action === 'remove-local') {
    // 可逆操作不弹确认：先移出，再给 5 秒“撤销”。本机阅读进度本来就保留。
    const removed = [];
    await runBookshelfBatch('正在批量移出本地书架...', bookIds, async (bookId) => {
      const snapshot = state.bookshelf.find((item) => String(item.book_id || '') === bookId);
      await api('bookshelf_remove', { book_id: bookId });
      if (snapshot) removed.push({ ...snapshot });
      state.bookshelf = state.bookshelf.filter((item) => String(item.book_id || '') !== bookId);
      state.bookshelfBatch.selected.delete(bookId);
    }, {
      successMessage: (count) => `已移出 ${count} 本书`,
      undo: () => restoreBookshelfItems(removed),
    });
    return;
  }
  if (action === 'remove-official') {
    const ok = await showConfirm({
      title: '批量移出官方书架',
      message: `确定将选中的 ${bookIds.length} 本书从官方书架移除吗？本地书架不会被删除。`,
      confirmText: '移除', cancelText: '取消', tone: 'danger',
    });
    if (!ok) return;
    await runBookshelfBatch('正在批量移出官方书架...', bookIds, async (bookId) => {
      const bookshelf = await api('official_bookshelf_remove', { book_id: bookId });
      if (bookshelf) state.officialBookshelf = bookshelf;
      state.bookshelfBatch.selected.delete(bookId);
    });
  }
}

async function refreshBookDetailAfterCleanup(bookId, source, hadCurrentDetail) {
  if (source !== 'detail' && !hadCurrentDetail) return;
  const detail = normalizeDetail(
    await api('book_detail', { book_id: bookId, include_chapters: true }),
    bookId,
  );
  if (!detail) return;
  state.currentDetail = detail;
  state.selectedBookId = detail.book_id;
  if (source === 'detail') setDiscoverPane('detail');
  renderSearchResults();
  renderBookDetail();
}

async function executeBookCleanup() {
  const dialog = { ...state.bookCleanupDialog };
  const clearTemporary = Boolean(dom.cleanupTemporaryCache?.checked);
  const removeOffline = Boolean(dom.cleanupOfflineContent?.checked && !dom.cleanupOfflineContent.disabled);
  // #486：下载的有声书音频单独一项，可以和上面两项一起选，也可以只选它。
  const removeAudio = Boolean(dom.cleanupDownloadedAudio?.checked && !dom.cleanupDownloadedAudio.disabled);
  if (!dialog.open || (!clearTemporary && !removeOffline && !removeAudio)) return;
  const bookIds = Array.isArray(dialog.bookIds) && dialog.bookIds.length ? dialog.bookIds : [dialog.bookId];
  const hadCurrentDetail = bookIds.includes(String(state.currentDetail?.book_id || ''));
  closeBookCleanupDialog({ promptForUpdate: false });
  if (removeAudio) {
    try {
      const total = await withUserAction('正在删除下载的有声书音频...', () => removeDownloadedAudio(bookIds));
      if (total) showToast(downloadedAudioRemovedMessage(total), total.failed ? 'info' : 'success');
    } catch (error) {
      showErrorToast(error, '删除有声书音频失败', { keepDetail: true });
    }
    if (!clearTemporary && !removeOffline) {
      window.setTimeout(() => void maybePromptForUpdate(state.updateStatus), 0);
      return;
    }
  }
  if (bookIds.length > 1) {
    await runBookshelfBatch(
      removeOffline ? '正在批量删除离线正文...' : '正在批量清除临时缓存...',
      bookIds,
      async (bookId) => {
        await api(removeOffline ? 'offline_book_remove' : 'clear_book_cache', { book_id: bookId });
        if (removeOffline) delete state.offlineBooks[bookId];
        clearLocalBookCache(bookId);
      },
    );
    renderSearchResults();
    window.setTimeout(() => void maybePromptForUpdate(state.updateStatus), 0);
    return;
  }
  try {
    await withUserAction(
      removeOffline ? '正在删除离线正文...' : '正在清除临时缓存...',
      () => api(removeOffline ? 'offline_book_remove' : 'clear_book_cache', { book_id: dialog.bookId }),
    );
    if (removeOffline) delete state.offlineBooks[dialog.bookId];
    clearLocalBookCache(dialog.bookId);
    renderBookshelf();
    renderSearchResults();
    renderBookDetail();
    try {
      await refreshBookDetailAfterCleanup(dialog.bookId, dialog.source, hadCurrentDetail);
    } catch (refreshError) {
      showToast(`${translateUiText('清理已完成，但重新加载详情失败')}：${refreshError.message}`, 'error');
    }
    showToast(
      removeOffline
        ? `《${dialog.bookName}》的离线正文已删除；书架、阅读进度、阅读时长和导出文件均已保留`
        : `《${dialog.bookName}》的临时缓存已清除；离线正文未删除`,
      'success',
    );
  } catch (error) {
    showErrorToast(error, '清理失败', { keepDetail: true });
  } finally {
    window.setTimeout(() => void maybePromptForUpdate(state.updateStatus), 0);
  }
}

function setGlobalBusy(active, message = '正在处理，请稍候...') {
  state.uiBusy = Boolean(active);
  state.busyMessage = state.uiBusy ? String(message || '正在处理，请稍候...') : '';
  if (!dom.busyOverlay || !dom.busyMessage) return;
  dom.busyOverlay.classList.toggle('hidden', !state.uiBusy);
  dom.busyOverlay.setAttribute('aria-hidden', state.uiBusy ? 'false' : 'true');
  dom.busyMessage.textContent = translateUiText(state.busyMessage || '正在处理，请稍候...');
}

function setDetailLoading(active, message = '正在载入书籍详情...') {
  state.detailLoading = Boolean(active);
  state.detailLoadingMessage = state.detailLoading ? String(message || '正在载入书籍详情...') : '';
  renderSearchResults();
  renderBookDetail();
}

async function withUserAction(message, action) {
  if (state.uiBusy) return null;
  setGlobalBusy(true, message);
  try {
    return await action();
  } finally {
    setGlobalBusy(false);
  }
}

// 这一版是测试包（#519/#501/#518/#517/#513/#505 的本地构建），版本号写清楚，
// 免得和已发布的 2026.11.26-1351 / 2026.11.27-42 混在一起看诊断日志。
const LOCAL_TEST_BUILD_LABEL = '2026.11.27-test1';

function isMediaHubView(view) {
  return view === 'discover' || view === 'drama' || view === 'comic';
}

// Issue #516: grouping the three destinations behind one tab costs a tap and
// hides which section you are in. Naming the tab after the active view keeps the
// bar compact while the reader still sees a single stable slot, and the dialog
// marks where you already are.
const MEDIA_HUB_LABELS = { discover: '书城', drama: '短剧', comic: '漫画' };
function syncMediaHubLabel() {
  const button = document.querySelector('[data-nav-action="media-hub"]');
  if (!button) return;
  const view = isMediaHubView(state.activeView) ? state.activeView : '';
  const label = translateUiText(MEDIA_HUB_LABELS[view] || '内容');
  const copy = button.querySelector('[data-nav-label]');
  if (copy) copy.textContent = label;
  button.title = label;
  button.setAttribute('aria-label', label);
  document.querySelectorAll('[data-media-nav-choice]').forEach((choice) => {
    if (choice.dataset.mediaNavChoice === view) choice.setAttribute('aria-current', 'true');
    else choice.removeAttribute('aria-current');
  });
}

// 长按多久浮出选择条；手指挪动超过这个距离就当滚动，不再算长按。
const MEDIA_HUB_HOLD_MS = 240;
const MEDIA_HUB_SLOP_PX = 12;
let mediaHubGesture = null;
/** 长按松手会额外触发一次 click，用它把那次点击吃掉，免得选择条又弹回来。 */
let mediaHubSuppressClick = false;

function mediaHubTrigger() {
  return document.querySelector('[data-nav-action="media-hub"]');
}

function mediaHubChoices() {
  return [...document.querySelectorAll('#mediaHubDialog [data-media-nav-choice]')].filter((choice) => !choice.hidden);
}

/** 选择条贴在「内容」按钮正上方：算一次按钮位置，转屏/键盘弹出时重新算。 */
function positionMediaHub() {
  const dialog = document.getElementById('mediaHubDialog');
  const trigger = mediaHubTrigger();
  if (!dialog || !trigger) return;
  const rect = trigger.getBoundingClientRect();
  dialog.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
  dialog.style.bottom = `${Math.round(window.innerHeight - rect.top + 10)}px`;
}

function openMediaHub() {
  const dialog = document.getElementById('mediaHubDialog');
  const trigger = mediaHubTrigger();
  if (!dialog || !trigger) return;
  positionMediaHub();
  // 用非模态的 show()：模态会把它当整页、抢焦点、还贴到左上角，都不是这里想要的。
  if (typeof dialog.show === 'function') {
    if (!dialog.open) dialog.show();
  } else {
    dialog.setAttribute('open', '');
  }
  trigger.setAttribute('aria-expanded', 'true');
}

function closeMediaHub() {
  const dialog = document.getElementById('mediaHubDialog');
  const trigger = mediaHubTrigger();
  if (dialog?.open && typeof dialog.close === 'function') dialog.close();
  else dialog?.removeAttribute('open');
  dialog?.querySelectorAll('.is-target').forEach((el) => el.classList.remove('is-target'));
  trigger?.setAttribute('aria-expanded', 'false');
}

/** 手指底下是哪个选项；落在空隙里就取最近的一个（看得见就能选到）。 */
function mediaHubChoiceAt(x, y) {
  const hit = document.elementFromPoint(x, y)?.closest?.('[data-media-nav-choice]');
  if (hit && !hit.hidden) return hit;
  let best = null;
  let bestDistance = Infinity;
  for (const choice of mediaHubChoices()) {
    const rect = choice.getBoundingClientRect();
    const distance = Math.hypot(rect.left + rect.width / 2 - x, rect.top + rect.height / 2 - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = choice;
    }
  }
  return bestDistance <= 72 ? best : null;
}

function highlightMediaHubChoice(choice) {
  for (const item of mediaHubChoices()) item.classList.toggle('is-target', item === choice);
}

function commitMediaHubChoice(choice) {
  const view = choice?.dataset?.mediaNavChoice;
  closeMediaHub();
  if (!isMediaHubView(view)) return;
  setView(view);
}

function cancelMediaHubGesture(options = {}) {
  const gesture = mediaHubGesture;
  if (!gesture) return;
  mediaHubGesture = null;
  if (gesture.timer) window.clearTimeout(gesture.timer);
  if (!options.keepOpen) highlightMediaHubChoice(null);
}

function bindMediaHubNavigation() {
  const dialog = document.getElementById('mediaHubDialog');
  if (!dialog || dialog.dataset.bound === 'true') return;
  dialog.dataset.bound = 'true';
  // 点一下选项（不滑动也行，键盘 Enter 也走这里）就切换。
  dialog.addEventListener('click', (event) => {
    const choice = event.target.closest('[data-media-nav-choice]');
    if (!choice || choice.hidden) return;
    commitMediaHubChoice(choice);
  });
  dialog.addEventListener('close', () => {
    mediaHubTrigger()?.setAttribute('aria-expanded', 'false');
  });

  const trigger = mediaHubTrigger();
  if (!trigger || trigger.dataset.gestureBound === 'true') return;
  trigger.dataset.gestureBound = 'true';
  trigger.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    cancelMediaHubGesture();
    const gesture = { x0: event.clientX, y0: event.clientY, shown: false, timer: 0 };
    mediaHubGesture = gesture;
    try {
      trigger.setPointerCapture(event.pointerId);
    } catch (_) {
      // 老内核没有指针捕获也能用，只是手指移出按钮后收不到 move。
    }
    gesture.timer = window.setTimeout(() => {
      if (mediaHubGesture !== gesture) return;
      gesture.shown = true;
      openMediaHub();
      highlightMediaHubChoice(mediaHubChoiceAt(event.clientX, event.clientY));
      try {
        navigator.vibrate?.(8);
      } catch (_) {
        // 不支持震动就算了。
      }
    }, MEDIA_HUB_HOLD_MS);
  });
  trigger.addEventListener('pointermove', (event) => {
    const gesture = mediaHubGesture;
    if (!gesture) return;
    if (!gesture.shown) {
      // 手指开始滑动：当成滚页面，不当长按。
      if (Math.hypot(event.clientX - gesture.x0, event.clientY - gesture.y0) > MEDIA_HUB_SLOP_PX) {
        cancelMediaHubGesture();
      }
      return;
    }
    event.preventDefault();
    highlightMediaHubChoice(mediaHubChoiceAt(event.clientX, event.clientY));
  });
  const finish = (event) => {
    const gesture = mediaHubGesture;
    if (!gesture) return;
    cancelMediaHubGesture({ keepOpen: true });
    if (!gesture.shown) return; // 短按交给 click：那一下会打开选择条
    const choice = mediaHubChoiceAt(event.clientX, event.clientY);
    mediaHubSuppressClick = true;
    window.setTimeout(() => {
      mediaHubSuppressClick = false;
    }, 400);
    if (choice) commitMediaHubChoice(choice);
    else closeMediaHub();
  };
  trigger.addEventListener('pointerup', finish);
  trigger.addEventListener('pointercancel', () => {
    const shown = mediaHubGesture?.shown === true;
    cancelMediaHubGesture({ keepOpen: shown });
  });
  // 点到别处就收起。
  document.addEventListener(
    'pointerdown',
    (event) => {
      const box = document.getElementById('mediaHubDialog');
      if (!box?.open) return;
      if (event.target.closest?.('#mediaHubDialog') || event.target.closest?.('[data-nav-action="media-hub"]')) return;
      closeMediaHub();
    },
    true,
  );
}

// Issue #501/#519: the 「继续阅读 / 播放」 nav entry. #516 (one media tab on Android)
// removed the dedicated item that #501 had shipped, so it disappeared in
// 2026.11.26-1351. It comes back here, right under 书架, and it is only shown while
// there is something to resume.
const CONTINUE_KIND_LABELS = { novel: '继续阅读', drama: '继续看剧', comic: '继续看漫画' };

function normalizeResumeTime(value) {
  const number = Number(value) || 0;
  if (number <= 0) return 0;
  // 书架时间是秒，阅读进度可能是毫秒，统一成秒再比较。
  return number > 1e12 ? number / 1000 : number;
}

/// The most recently read/watched item across the local shelf, the official shelf
/// and the reading history. 短剧/漫画 用书架条目的 last_read_at，小说 additionally
/// looks at the reader progress record.
function currentContinueItem(onlyKinds = null) {
  const wanted = Array.isArray(onlyKinds) && onlyKinds.length ? new Set(onlyKinds) : null;
  const progress = state.readingProgress && typeof state.readingProgress === 'object' ? state.readingProgress : {};
  const best = new Map();
  const candidates = [
    ...(Array.isArray(state.bookshelf) ? state.bookshelf : []),
    ...(Array.isArray(state.officialBookshelf?.items) ? state.officialBookshelf.items : []),
    ...(Array.isArray(state.readingHistory) ? state.readingHistory : []),
  ];
  for (const book of candidates) {
    const id = String(book?.book_id || book?.id || '').trim();
    if (!id) continue;
    const rawKind = String(book?.kind || mediaKindOf(id) || '').toLowerCase();
    const kind = rawKind === 'drama' || rawKind === 'comic' ? rawKind : 'novel';
    if (wanted && !wanted.has(kind)) continue;
    const record = kind === 'novel' ? progress[id] : null;
    const at = Math.max(
      normalizeResumeTime(book?.last_read_at),
      normalizeResumeTime(book?.last_operate_time),
      normalizeResumeTime(book?.local_progress?.updated_at),
      normalizeResumeTime(record?.updated_at),
    );
    if (!at) continue;
    if (!best.has(kind) || best.get(kind).at < at) {
      best.set(kind, {
        kind,
        book_id: id,
        title: String(book?.book_name || book?.title || id),
        at,
      });
    }
  }
  return [...best.values()].sort((a, b) => b.at - a.at)[0] || null;
}

/** 当前两个「继续」入口各自绑定的那一条，供点击时直接用，避免重算后不一致。 */
let continueNavItems = { read: null, watch: null };

const CONTINUE_GROUP_KINDS = { read: ['novel'], watch: ['drama', 'comic'] };

function continueItemFor(group) {
  const kinds = CONTINUE_GROUP_KINDS[group];
  return kinds ? currentContinueItem(kinds) : currentContinueItem();
}

function syncCurrentContinueNav() {
  const prefs = readExtraPrefs();
  const hidden = new Set(String(prefs.hidden_nav_views || '').split(',').filter(Boolean));
  // #521：默认只用一个入口；打开「拆成两个入口」后，读书和看剧各占一格。
  const split = prefs.resume_split === true;
  const readItem = split ? continueItemFor('read') : currentContinueItem();
  const watchItem = split ? continueItemFor('watch') : null;
  continueNavItems = { read: readItem, watch: watchItem };
  const entries = [
    {
      node: document.querySelector('[data-nav-action="resume-current"]'),
      item: readItem,
      hiddenKey: 'resume',
      fallbackLabel: '继续阅读',
      visible: Boolean(readItem) && !hidden.has('resume'),
    },
    {
      node: document.querySelector('[data-nav-action="resume-watch"]'),
      item: watchItem,
      hiddenKey: 'resume_watch',
      fallbackLabel: '继续播放',
      visible: split && Boolean(watchItem) && !hidden.has('resume_watch'),
    },
  ];
  for (const entry of entries) {
    const button = entry.node;
    if (!button) continue;
    const label = translateUiText(CONTINUE_KIND_LABELS[entry.item?.kind] || entry.fallbackLabel);
    const accessible = entry.item
      ? `${label}：${entry.item.title}`
      : `${translateUiText('继续')}：${translateUiText('暂无阅读或播放记录')}`;
    button.hidden = !entry.visible;
    button.disabled = !entry.item;
    button.title = accessible;
    button.setAttribute('aria-label', accessible);
    const copy = button.querySelector('[data-nav-label]');
    if (copy) copy.textContent = label;
  }
  applyNavVisibility();
}

function resumeCurrentItem(group = 'read') {
  const item = continueNavItems[group] || null;
  if (!item) return;
  if (item.kind === 'novel') {
    const entry = (state.bookshelf || []).find((book) => String(book.book_id || '') === item.book_id);
    openReader(item.book_id, entry?.book_name || item.title || item.book_id);
    return;
  }
  if (typeof window.openMediaFromShelf === 'function') {
    setView(item.kind);
    void window.openMediaFromShelf(item.kind, item.book_id);
  }
}

function setView(view, options = {}) {
  if (state.activeView === 'settings' && view !== 'settings') flushSettingsAutosave();
  // Issue #388: a startup switch must not count as "the user picked a page".
  // `startup` already skips marking the flag; `deferReady` additionally keeps
  // the boot overlay up so the first real paint is the page the user asked for.
  if (!options.startup) state.startupPageApplied = true;
  if (options.deferReady) state.startupPageDeferred = true;
  if (state.activeView !== view) clearToastStack();
  state.activeView = view;
  syncCurrentContinueNav();
  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.viewPanel === view);
  });
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view || (button.dataset.navGroup === 'media' && isMediaHubView(view)));
  });
  syncMediaHubLabel();
  // Issue #321: the progress drawer can be scoped to one view, so switching
  // views has to re-evaluate it.
  // Issue #321: the progress drawer can be scoped to one view, so switching
  // views has to re-evaluate it.
  if (typeof renderJobDrawer === 'function') renderJobDrawer();
  if (typeof renderStaleView === 'function') renderStaleView(view);
  // Issue #414: the WebDAV status (last backup, background upload errors)
  // changes while the user is elsewhere, so re-read it when settings opens.
  if (view === 'settings' && typeof window.FanqieWebDav?.refresh === 'function') {
    void window.FanqieWebDav.refresh();
  }
}

function applyStartupPage() {
  if (state.startupPageApplied) return;
  state.startupPageApplied = true;
  const target = window.LocalBackendViewModel.resolveStartupPage(
    state.settingsForm.startup_page, state.account?.status, state.officialBookshelf?.items,
  );
  if (target.source) {
    state.bookshelfSource = target.source;
    state.bookshelfSourceInitialized = true;
  }
  setView(target.view, { startup: true });
  if (target.needsLogin) showToast('官方书架需要登录，已先打开本地书架', 'info');
  // Issue #388: this is the first honest paint. Reveal the shell here rather
  // than in bootstrap(), which used to reveal it before this function ran.
  if (state.startupPageDeferred) {
    state.startupPageDeferred = false;
    setAppReady();
  }
}

function focusSearchInput() {
  if (!dom.searchKeywordInput) return;
  window.requestAnimationFrame(() => {
    try {
      dom.searchKeywordInput.focus({ preventScroll: true });
      dom.searchKeywordInput.select();
    } catch (error) {}
  });
}

function setSettingsFormat(format) {
  const normalized = String(format || '').trim().toLowerCase();
  if (!['txt', 'epub'].includes(normalized)) return;
  updateSettingsPreference('file_format', normalized);
}

// Issue #381: the log is useless if the user cannot find it. The path differs
// per platform (Android now uses the external files root, see the backend
// `log_dir_for`), so the UI asks the backend instead of hardcoding one.
async function refreshLogDirectoryInfo() {
  if (!dom.settingsLogPath || !isTauriRuntime()) return;
  try {
    const info = await api('log_directory_info');
    const directory = String(info?.directory || '').trim();
    if (!directory) return;
    dom.settingsLogPath.textContent = directory;
    dom.settingsLogPath.title = directory;
    if (dom.settingsOpenLogDirButton) {
      dom.settingsOpenLogDirButton.hidden = isMobileShell();
      dom.settingsOpenLogDirButton.disabled = !info?.exists;
      dom.settingsOpenLogDirButton.title = info?.exists
        ? directory
        : '日志目录尚未创建，产生首条记录后即可打开';
    }
  } catch (_) {
    if (dom.settingsLogPath) dom.settingsLogPath.textContent = '当前模式不可用';
  }
}

async function openLogDirectory() {
  const directory = String(dom.settingsLogPath?.textContent || '').trim();
  if (!directory || directory === '读取中…' || directory === '当前模式不可用') return;
  try {
    await api('open_path', { path: directory });
  } catch (error) {
    showToast(`${translateUiText(userErrorText(error, '操作失败', { keepDetail: true }))}（${directory}）`, 'error');
  }
}

async function exportDiagnosticLog() {
  try {
    await saveDownloadPreferences();
    const selected = await chooseDirectory(state.settingsForm.save_dir || '', 'log');
    if (!selected?.selected || !selected.path) return;
    const result = await withUserAction('正在导出诊断日志...', () => api('export_diagnostic_log', { save_dir: selected.path }));
    if (result?.ok) showToast('诊断日志已导出', 'success');
  } catch (error) {
    showErrorToast(error, '导出诊断日志失败', { keepDetail: true, noLogAction: true });
  }
}

function setSettingsReaderImmersiveDefault(value) {
  updateSettingsPreference('reader_immersive_default', Boolean(value));
}

function setSettingsComicImmersiveDefault(value) {
  updateSettingsPreference('comic_immersive_default', Boolean(value));
}

function setSettingsReaderSimpleMode(value) {
  updateSettingsPreference('reader_simple_mode', Boolean(value));
  syncReaderSimpleMode();
}

// ---- 设置互斥 ---------------------------------------------------------------
// 规则和提示文案在 view_model.js 的 SETTINGS_CONFLICT_RULES；这里只负责读当前值、
// 关掉另一项、刷新对应的开关并弹出提示。
function settingsConflictValues() {
  const readerPrefs = window.ReaderExtras?.prefs || {};
  const displayMode = String(readerPrefs.display_mode || 'oled');
  return {
    reader_simple_mode: Boolean(state.settingsForm.reader_simple_mode),
    show_para_badges: readShowParaBadges(),
    display_mode_eink: displayMode === 'eink',
    display_mode_fixed_palette: displayMode === 'eink' || displayMode === 'oled',
    page_turn_animated: Boolean(readerPrefs.page_turn) && readerPrefs.page_turn !== 'none',
    reader_theme_choice: true,
  };
}

function turnOffConflictingSetting(key) {
  if (key === 'show_para_badges') {
    writeShowParaBadges(false);
    if (dom.settingsShowParaBadges) dom.settingsShowParaBadges.checked = false;
    decorateVisibleParaBubbles();
  } else if (key === 'reader_simple_mode') {
    setSettingsReaderSimpleMode(false);
    if (dom.settingsReaderSimpleMode) dom.settingsReaderSimpleMode.checked = false;
  } else if (key === 'page_turn_animated') {
    window.ReaderExtras?.update?.({ page_turn: 'none' });
  } else if (key === 'display_mode_eink' || key === 'display_mode_fixed_palette') {
    window.ReaderExtras?.update?.({ display_mode: 'normal' });
  }
}

function showSettingsConflictNotice(messages) {
  const text = (Array.isArray(messages) ? messages : [messages]).filter(Boolean).map((item) => translateUiText(item)).join(' ');
  if (text) showToast(text, 'info', { duration: 5200 });
}

// 用户刚打开 key：有冲突就关掉另一项并提示。返回是否处理了冲突。
function applySettingsConflictOnEnable(key) {
  const vm = window.LocalBackendViewModel;
  const hit = vm?.resolveSettingsConflictOnEnable?.(key, settingsConflictValues());
  if (!hit) return false;
  turnOffConflictingSetting(hit.turnOff);
  showSettingsConflictNotice(hit.message);
  return true;
}

// 阅读配色的显示名（羊皮纸、深夜……），提示里点明具体换成了哪个配色。
function readerThemeLabel(themeId) {
  const preset = window.ReaderThemes?.PRESETS?.find((item) => item.id === themeId);
  return preset ? preset.label : String(themeId || '');
}

// 用户在 OLED 纯黑 / 墨水屏下换阅读配色：固定配色会盖住新配色，所以先切回普通显示。
// nextTheme 是即将切换到的配色 id（自定义颜色、背景图都算 custom）。
function releaseFixedPaletteForReaderTheme(nextTheme = 'custom') {
  const vm = window.LocalBackendViewModel;
  const mode = String(window.ReaderExtras?.prefs?.display_mode || 'oled');
  if (!vm?.fixedPaletteConflictMessage || (mode !== 'oled' && mode !== 'eink')) return;
  turnOffConflictingSetting('display_mode_fixed_palette');
  showSettingsConflictNotice(vm.fixedPaletteConflictMessage(mode, readerThemeLabel(nextTheme)));
}

// 跟随阅读配色真正生效（开关打开且阅读配色不是“跟随应用”）时，明暗模式和界面配色都被盖住。
function readerSyncOverridesAppearance() {
  return Boolean(state.settingsForm.reader_sync_app_theme) && Boolean(state.settingsForm.reader_theme)
    && state.settingsForm.reader_theme !== 'default';
}

// 设置互斥：跟随阅读配色时主界面不用“外观”里的明暗模式和配色，用户主动选了其中
// 一项（哪怕点的就是当前高亮的那个）就先关掉跟随。返回是否关掉了跟随。
function releaseReaderSyncForAppearance(key, value) {
  const vm = window.LocalBackendViewModel;
  if (!vm?.readerSyncConflictMessage || !readerSyncOverridesAppearance()) return false;
  const control = key === 'app_accent' ? dom.settingsAppAccent : dom.settingsAppAppearance;
  const button = control?.querySelector?.(`[data-value="${value}"]`);
  const choiceLabel = String(button?.dataset?.label || button?.textContent || value).trim();
  updateSettingsPreference('reader_sync_app_theme', false);
  if (dom.settingsReaderSyncAppTheme) dom.settingsReaderSyncAppTheme.checked = false;
  try { applyReaderTheme(); } catch (_) {}
  showSettingsConflictNotice(vm.readerSyncConflictMessage(key === 'app_accent' ? '界面配色' : '明暗模式', choiceLabel));
  return true;
}

// 外观设置里的常驻说明：跟随阅读配色生效时点明明暗模式和配色暂不生效。
function renderReaderSyncAppearanceHint() {
  if (typeof dom === 'undefined' || !dom.settingsAppAppearanceSyncHint) return;
  const vm = window.LocalBackendViewModel;
  const text = vm?.readerSyncAppearanceHint?.(
    state.settingsForm.reader_sync_app_theme,
    state.settingsForm.reader_theme,
    readerThemeLabel(state.settingsForm.reader_theme),
  ) || '';
  dom.settingsAppAppearanceSyncHint.hidden = !text;
  dom.settingsAppAppearanceSyncHint.textContent = text ? translateUiText(text) : '';
}

function normalizeSettingsConflictsOnLoad() {
  const vm = window.LocalBackendViewModel;
  const result = vm?.normalizeSettingsConflicts?.(settingsConflictValues());
  if (!result || !result.turnOff.length) return;
  result.turnOff.forEach(turnOffConflictingSetting);
  showSettingsConflictNotice(result.messages);
}

function setSettingsIncludeChapterUpdateTime(value) {
  updateSettingsPreference('include_chapter_update_time', Boolean(value));
}

function setSettingsIncludeParagraphComments(value) {
  updateSettingsPreference('include_paragraph_comments', Boolean(value));
}

function setSettingsParagraphCommentMinLikes(value) {
  updateSettingsPreference('paragraph_comment_min_likes', normalizeParagraphCommentMinLikes(value));
}

function setSettingsParagraphCommentsPerParagraph(value) {
  updateSettingsPreference('paragraph_comments_per_paragraph', normalizeParagraphCommentsPerParagraph(value));
}

function setSettingsSaveCoverFile(value) {
  updateSettingsPreference('save_cover_file', Boolean(value));
}

function setSettingsEmbedEpubCover(value) {
  updateSettingsPreference('embed_epub_cover', Boolean(value));
}

function setSettingsIncludeEpubVolumes(value) {
  updateSettingsPreference('include_epub_volumes', value !== false);
}

function setSettingsIncludeEpubImages(value) {
  updateSettingsPreference('include_epub_images', value !== false);
}

function renderSettingsSaveStatus() {
  const messages = {
    idle: '修改后自动保存',
    pending: '等待自动保存...',
    saving: '正在保存设置...',
    saved: '设置已自动保存',
    invalid: '文件名格式无效，请检查占位符与非法字符',
    error: '自动保存失败，请重试',
  };
  for (const status of [dom.settingsSaveStatus, dom.readerThemeSaveStatus]) {
    if (!status) continue;
    const message = state.settingsLoaded ? messages[state.settingsSaveStatus] : '正在加载设置...';
    status.textContent = translateUiText(message)
      + (state.settingsSaveError ? `：${translateUiText(state.settingsSaveError)}` : '');
    status.dataset.state = state.settingsSaveStatus;
  }
  for (const button of [dom.settingsSaveButton, dom.readerThemeSaveButton]) {
    if (!button) continue;
    button.textContent = translateUiText(state.settingsSaveStatus === 'error' ? '重试保存' : '立即保存');
    button.disabled = !state.settingsLoaded || !state.settingsDirty
      || Boolean(state.settingsSavePromise) || state.settingsFilenameComposing || state.settingsSaveStatus === 'invalid';
    if (button === dom.settingsSaveButton) {
      // The main settings page autosaves; only show the manual action when it
      // can save pending edits or recover a failed save.
      button.hidden = !state.settingsLoaded || (!state.settingsDirty && state.settingsSaveStatus !== 'error');
    }
  }
}

function applySettingsCategory(category, persist = true) {
  const tabs = dom.settingsCategoryTabs
    ? Array.from(dom.settingsCategoryTabs.querySelectorAll('.settings-tab'))
    : [];
  const target = tabs.some((tab) => tab.dataset.category === category) ? category : 'download';
  state.settingsCategory = target;
  for (const tab of tabs) {
    const active = tab.dataset.category === target;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const card of document.querySelectorAll('.settings-card[data-settings-category]')) {
    card.style.display = card.dataset.settingsCategory === target ? '' : 'none';
  }
  if (persist) {
    try { window.localStorage.setItem('settings_category', target); } catch (error) { /* 存储不可用时忽略 */ }
  }
}

// Issue #376: settings with three or four fixed options share one segmented
// "switch" control instead of a native dropdown. These helpers drive the
// .format-toggle groups; the EPUB line height keeps its <select> because six
// values do not fit a segment row.
function syncSettingsToggle(control, value) {
  if (!control || !control.querySelectorAll) return;
  for (const button of control.querySelectorAll('[data-value]')) {
    const active = button.dataset.value === value;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function settingsToggleValue(control) {
  const active = control?.querySelector('[data-value].active');
  return active?.dataset?.value || '';
}

function disableSettingsToggle(control, disabled) {
  if (!control || !control.querySelectorAll) return;
  for (const button of control.querySelectorAll('[data-value]')) button.disabled = Boolean(disabled);
}

function renderSettings() {
  renderSettingsSaveStatus();
  renderReaderThemePanel();
  for (const control of [dom.settingsPickDirButton, dom.settingsFormatTxt, dom.settingsFormatEpub,
    dom.settingsFilenameTemplate, dom.settingsAutoCheckDownloadUpdates, dom.settingsStartupPage,
    dom.settingsReaderImmersiveDefault, dom.settingsComicImmersiveDefault,
    dom.settingsReaderThemeButton,
    dom.settingsReaderSyncAppTheme, dom.settingsIncludeChapterUpdateTime,
    dom.settingsIncludeParagraphComments, dom.settingsParagraphCommentMinLikes,
    dom.settingsParagraphCommentsPerParagraph,
    dom.settingsSaveCoverFile, dom.settingsEmbedEpubCover,
    dom.settingsIncludeEpubImages, dom.settingsEpubLineHeight,
    dom.settingsAutoRetryCount, dom.settingsAutoRetryInterval, dom.settingsNotifyOnDownloadFailure,
    dom.settingsEpubParagraphSpacing, dom.settingsEpubImageMode, dom.settingsEpubSplit,
    dom.settingsReaderOptionSize,
    dom.settingsTaskProgressScope, dom.settingsImmersiveSystemBars, dom.settingsImmersiveKeepNavBar,
    dom.settingsHideStatusBar, dom.settingsAppAccent,
    dom.settingsAppDensity, dom.settingsAppAppearance]) {
    if (control) control.disabled = !state.settingsLoaded;
  }
  // Issue #376: the startup page and option size are segmented switches, so
  // the loop above cannot disable them — each button needs its own state.
  disableSettingsToggle(dom.settingsStartupPage, !state.settingsLoaded);
  disableSettingsToggle(dom.settingsTitleDisplay, !state.settingsLoaded);
  disableSettingsToggle(dom.settingsReaderOptionSize, !state.settingsLoaded);
  if (dom.settingsFilenameTemplate && document.activeElement !== dom.settingsFilenameTemplate) dom.settingsFilenameTemplate.value = state.settingsForm.filename_template;
  if (dom.settingsAutoCheckDownloadUpdates) dom.settingsAutoCheckDownloadUpdates.checked = state.settingsForm.auto_check_download_updates;
  renderFilenamePreview();
  if (dom.settingsStartupPage) {
    syncSettingsToggle(dom.settingsStartupPage, state.settingsForm.startup_page);
  }
  if (dom.settingsTitleDisplay) {
    syncSettingsToggle(dom.settingsTitleDisplay, state.settingsForm.title_display === 'original' ? 'original' : 'current');
  }
  const saveDir = state.settingsForm.save_dir || '';
  const displaySaveDir = formatStoragePathForDisplay(saveDir);
  if (dom.settingsSaveDirDisplay) {
    dom.settingsSaveDirDisplay.textContent = displaySaveDir || '未设置保存目录';
    dom.settingsSaveDirDisplay.title = displaySaveDir || '';
  }
  if (dom.settingsFormatTxt) {
    const active = state.settingsForm.file_format === 'txt';
    dom.settingsFormatTxt.classList.toggle('active', active);
    dom.settingsFormatTxt.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (dom.settingsFormatEpub) {
    const active = state.settingsForm.file_format === 'epub';
    dom.settingsFormatEpub.classList.toggle('active', active);
    dom.settingsFormatEpub.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (dom.settingsReaderImmersiveDefault) {
    dom.settingsReaderImmersiveDefault.checked = Boolean(state.settingsForm.reader_immersive_default);
  }
  if (dom.settingsComicImmersiveDefault) {
    dom.settingsComicImmersiveDefault.checked = Boolean(state.settingsForm.comic_immersive_default);
  }
  if (dom.settingsReaderSimpleMode) {
    dom.settingsReaderSimpleMode.checked = Boolean(state.settingsForm.reader_simple_mode);
  }
  if (dom.settingsReaderSyncAppTheme) {
    dom.settingsReaderSyncAppTheme.checked = Boolean(state.settingsForm.reader_sync_app_theme);
  }
  // Issue #369 / #376: the option size now uses a segmented switch too.
  if (dom.settingsReaderOptionSize) {
    syncSettingsToggle(dom.settingsReaderOptionSize, READER_OPTION_SIZES.includes(
      state.settingsForm.reader_option_size,
    )
      ? state.settingsForm.reader_option_size
      : 'medium');
  }
  syncDisguiseSettingsForm();
  syncExtraPrefsForm();
  syncParaBadgeVisibility();
  syncReaderSimpleMode();
  syncOptionSize();
  if (dom.settingsIncludeChapterUpdateTime) {
    dom.settingsIncludeChapterUpdateTime.checked = Boolean(state.settingsForm.include_chapter_update_time);
  }
  if (dom.settingsIncludeParagraphComments) {
    dom.settingsIncludeParagraphComments.checked = Boolean(state.settingsForm.include_paragraph_comments);
  }
  if (dom.settingsParagraphCommentMinLikes && document.activeElement !== dom.settingsParagraphCommentMinLikes) {
    dom.settingsParagraphCommentMinLikes.value = String(normalizeParagraphCommentMinLikes(state.settingsForm.paragraph_comment_min_likes));
  }
  if (dom.settingsParagraphCommentsPerParagraph && document.activeElement !== dom.settingsParagraphCommentsPerParagraph) {
    dom.settingsParagraphCommentsPerParagraph.value = String(normalizeParagraphCommentsPerParagraph(state.settingsForm.paragraph_comments_per_paragraph));
  }
  if (dom.settingsSaveCoverFile) {
    dom.settingsSaveCoverFile.checked = Boolean(state.settingsForm.save_cover_file);
  }
  window.CommentStyle?.render(state.settingsForm.comment_style, !state.settingsLoaded);
  syncDetailCommentOptions();
  if (dom.settingsEmbedEpubCover) {
    dom.settingsEmbedEpubCover.checked = Boolean(state.settingsForm.embed_epub_cover);
  }
  if (dom.settingsIncludeEpubVolumes) {
    dom.settingsIncludeEpubVolumes.checked = state.settingsForm.include_epub_volumes !== false;
  }
  if (dom.settingsIncludeEpubImages) {
    dom.settingsIncludeEpubImages.checked = state.settingsForm.include_epub_images !== false;
  }
  if (dom.settingsAutoRetryCount && document.activeElement !== dom.settingsAutoRetryCount) {
    dom.settingsAutoRetryCount.value = String(normalizeAutoRetryCount(state.settingsForm.auto_retry_count));
  }
  if (dom.settingsAutoRetryInterval && document.activeElement !== dom.settingsAutoRetryInterval) {
    dom.settingsAutoRetryInterval.value = String(normalizeAutoRetryInterval(state.settingsForm.auto_retry_interval_seconds));
  }
  if (dom.settingsNotifyOnDownloadFailure) {
    dom.settingsNotifyOnDownloadFailure.checked = state.settingsForm.notify_on_download_failure === true;
  }
  if (dom.settingsDiscoverEnhanced) dom.settingsDiscoverEnhanced.checked = discoverEnhancedEnabled();
  if (dom.settingsShelfEnhanced) dom.settingsShelfEnhanced.checked = shelfEnhancedEnabled();
  if (dom.settingsShelfStatusFilter) dom.settingsShelfStatusFilter.checked = shelfStatusFilterEnabled();
  if (dom.settingsAudioDownload) dom.settingsAudioDownload.checked = audioDownloadEnabled();
  if (dom.settingsListenNativeMediaField) dom.settingsListenNativeMediaField.hidden = !isAndroidShell();
  if (dom.settingsListenNativeMedia) dom.settingsListenNativeMedia.checked = listenNativeMediaEnabled();
  syncSettingsToggle(dom.settingsShelfStalledDays, String(state.shelfStalledDays));
  if (dom.settingsTxtImportEnhanced) dom.settingsTxtImportEnhanced.checked = txtImportEnhancedEnabled();
  // Issue #368: reflect the EPUB line-height choice in the picker.
  if (dom.settingsEpubLineHeight) {
    dom.settingsEpubLineHeight.value = EPUB_LINE_HEIGHT_VALUES.includes(
      state.settingsForm.epub_line_height,
    )
      ? state.settingsForm.epub_line_height
      : '';
  }
  // Issue #368 (reopened): reflect the EPUB paragraph-spacing choice too.
  if (dom.settingsEpubParagraphSpacing) {
    dom.settingsEpubParagraphSpacing.value = EPUB_PARAGRAPH_SPACING_VALUES.includes(
      state.settingsForm.epub_paragraph_spacing,
    )
      ? state.settingsForm.epub_paragraph_spacing
      : '';
  }
  if (dom.settingsEpubImageMode) {
    dom.settingsEpubImageMode.value = EPUB_IMAGE_MODE_VALUES.includes(state.settingsForm.epub_image_mode)
      ? state.settingsForm.epub_image_mode
      : '';
  }
  if (dom.settingsEpubSplit) {
    dom.settingsEpubSplit.value = EPUB_SPLIT_VALUES.includes(state.settingsForm.epub_split)
      ? state.settingsForm.epub_split
      : '';
  }
  if (typeof renderAppearanceSettings === 'function') renderAppearanceSettings();
  renderSettingsUpdateStatus();
  renderSettingsAbout();
  renderAccountSettings();
}

function renderFilenamePreview() {
  if (!dom.settingsFilenamePreview) return;
  const preview = window.LocalBackendViewModel.filenameTemplatePreview(state.settingsForm.filename_template);
  dom.settingsFilenamePreview.textContent = preview || translateUiText('文件名格式无效，请检查占位符与非法字符');
}

function renderSettingsUpdateStatus() {
  if (!dom.settingsUpdateHint) return;
  const update = state.updateStatus || {};
  const updating = update.updating || {};
  const isUpdating = Boolean(updating.in_progress);
  const currentVersion = formatVersionLabel(update.current_version || state.app?.version || '');
  const latestVersion = formatVersionLabel(update.latest_version || '');
  let hint;
  if (isUpdating) {
    hint = updating.percent > 0
      ? `${updating.message || translateUiText('正在下载更新')} ${formatNumber(updating.percent)}%`
      : (updating.message || translateUiText('正在下载更新'));
  } else if (update.checking) {
    hint = translateUiText('正在检查更新...');
  } else if (update.has_update) {
    hint = `${translateUiText('发现新版本')}：${currentVersion} → ${latestVersion}`;
    if (update.update_syncing) hint += `（${translateUiText('自动更新包同步中')}）`;
  } else if (update.error) {
    hint = `${translateUiText('更新检查失败')}：${update.error}`;
  } else if (update.checked) {
    hint = `${translateUiText('当前版本')}：${currentVersion || translateUiText('未知')}，${translateUiText('已是最新版本')}`;
  } else {
    hint = translateUiText('尚未检查更新');
  }
  setTextIfChanged(dom.settingsUpdateHint, 'settingsUpdateHint', hint);
  if (dom.settingsCheckUpdateButton) {
    const disabled = isUpdating || Boolean(update.checking) || state.uiBusy;
    dom.settingsCheckUpdateButton.disabled = disabled;
    dom.settingsCheckUpdateButton.textContent = isUpdating
      ? (updating.percent > 0 ? `更新 ${formatNumber(updating.percent)}%` : translateUiText('正在下载更新'))
      : translateUiText('检查更新');
  }
}

function renderSettingsAbout() {
  const version = formatVersionLabel(state.app?.version || '');
  const name = state.app?.name || '番茄小说下载器';
  if (dom.settingsAboutName) setTextIfChanged(dom.settingsAboutName, 'settingsAboutName', name);
  if (dom.settingsAboutVersion) {
    setTextIfChanged(dom.settingsAboutVersion, 'settingsAboutVersion', version ? `${translateUiText('版本')}：${version}` : translateUiText('版本加载中'));
  }
  if (dom.settingsAboutSystem) {
    const system = aboutSystemLine(state.app);
    dom.settingsAboutSystem.hidden = !system;
    setTextIfChanged(dom.settingsAboutSystem, 'settingsAboutSystem', system ? `系统：${system}` : '');
  }
}

// 关于里的系统一行：应用信息的 os_version（如 "Windows 11 (10.0.22631)"）和 arch。
// 两样都读不到（老后端、网页版还没 bootstrap）就整行不显示；架构已经写在系统名里就不重复。
function aboutSystemLine(app) {
  const os = String(app?.os_version || '').trim();
  const arch = String(app?.arch || '').trim();
  if (!os) return arch;
  if (!arch || os.toLowerCase().includes(arch.toLowerCase())) return os;
  return `${os} · ${arch}`;
}

function projectRepositoryUrl() {
  const releasesUrl = String(state.app?.releases_url || '').trim();
  if (releasesUrl) return releasesUrl.replace(/\/releases\/?$/, '');
  return 'https://github.com/POf-L/Fanqie-novel-Downloader';
}

async function openProjectRepository() {
  const url = projectRepositoryUrl();
  if (!url) {
    showToast('未找到 GitHub 仓库地址', 'error');
    return;
  }
  await openPath(url, false);
}

function formatAccountReadTime(value) {
  try {
    const milliseconds = BigInt(String(value || '0'));
    const hours = milliseconds / 3600000n;
    return `${hours.toString()} 小时`;
  } catch (_) {
    return '0 小时';
  }
}

function renderAccountSettings() {
  if (!dom.accountSettingsContent) return;
  const account = state.account || {};
  const user = account.user || {};
  const status = String(account.status || 'logged_out');
  const passport = state.passport || {};
  const passportLoggedIn = Boolean(passport.logged_in);
  const statusLabels = {
    logged_out: '未登录', logging_in: '登录中', logged_in: '已登录', expired: '会话已过期', error: '登录错误',
  };
  const avatar = user.avatar
    ? `<img class="account-avatar" src="${escapeHtml(user.avatar)}" alt="账号头像">`
    : '<div class="account-avatar account-avatar-fallback">番</div>';
  const actions = status === 'logged_in'
    ? `<button class="ghost-button" type="button" data-account-action="refresh">刷新账号</button><button class="danger-button" type="button" data-account-action="logout">退出登录</button>`
    : `<button class="accent-button" type="button" data-account-action="login" ${status === 'logging_in' ? 'disabled' : ''}>${status === 'logging_in' ? '等待登录...' : '登录番茄账号'}</button>`;
  // 审查：只留一张「番茄账号」卡片和一个登录按钮；APP 会话收进「高级」，
  // 说明只写一次。凭据怎么存按平台如实写（Android、macOS 还是明文）。
  const credentialHint = state.app?.credentials_encrypted === false
    ? '登录凭据在本机明文保存（这个平台还没接入系统钥匙串），退出登录会删除。'
    : '登录凭据加密保存在本机，退出登录会删除。';
  const statusLine = status === 'logged_out' && !account.message
    ? ''
    : `<span class="settings-hint">${escapeHtml(statusLabels[status] || status)}${account.message ? ` · ${escapeHtml(account.message)}` : ''}</span>`;
  const passportActions = passportLoggedIn
    ? `<div class="button-row account-actions">
        <button class="ghost-button" type="button" data-account-action="passport-refresh">刷新 App 登录</button>
        <button class="danger-button" type="button" data-account-action="passport-clear">退出 App 登录</button>
      </div>`
    : '';
  const markup = `
    <div class="field">
      <span class="field-label">番茄账号</span>
      <div class="account-card-main">
        ${avatar}
        <div class="account-card-copy">
          <strong>${escapeHtml(status === 'logged_in' ? (user.username || '已登录') : (statusLabels[status] || '未登录'))}</strong>
          ${status === 'logged_in' ? '' : statusLine}
          ${status === 'logged_in' ? `<span class="settings-hint">已读 ${escapeHtml(formatNumber(user.read_book_num || 0))} 本 · ${escapeHtml(formatAccountReadTime(user.read_book_time_ms))}</span>` : ''}
        </div>
      </div>
      <div class="button-row account-actions">${actions}</div>
      <div class="settings-hint">${credentialHint}</div>
    </div>
    <details class="account-advanced account-passport-field">
      <summary class="account-advanced-summary">高级：本工具 Passport 会话 · ${passportLoggedIn ? '已登录' : '未登录'}</summary>
      <div class="settings-hint">这里只表示本工具保存的 Passport 会话，不代表官方番茄 App 的登录状态。阅读时长同步和评论优先使用上方番茄账号；此会话仅在网页会话不可用时作备用。</div>
      ${passportActions}
    </details>
  `;
  setHtmlIfChanged(dom.accountSettingsContent, 'accountSettingsContent', markup);
}

async function refreshPassportSession() {
  try {
    const result = await withUserAction('正在刷新 APP 会话...', () => api('passport_refresh'));
    if (result && typeof result === 'object') state.passport = result;
    await loadBootstrap();
    showToast('APP 会话已刷新', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

async function clearPassportSession() {
  const ok = await showConfirm({
    title: '退出 APP 会话',
    message: '确定删除本机保存的 APP Passport 会话吗？本地阅读进度和阅读时长不会删除。',
    confirmText: '退出',
    cancelText: '取消',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await withUserAction('正在退出 APP 会话...', () => api('passport_clear'));
    state.passport = { logged_in: false, token_present: false, session_key_present: false, user_id: '', cookie_names: [], updated_at: 0 };
    renderSettings();
    showToast('APP 会话已删除', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

function applyStreamState(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.app && typeof payload.app === 'object') state.app = payload.app;
  // 后端只推变了的部分（审查：整份推送）。没带 preferences 就不碰设置表单。
  if (payload.preferences && typeof payload.preferences === 'object') {
    applyPreferences(payload.preferences);
    restoreSettingsDraft();
  }
  if (Array.isArray(payload.jobs)) state.jobs = payload.jobs;
  if (payload.history && typeof payload.history === 'object') state.history = payload.history;
  if (payload.update_status && typeof payload.update_status === 'object') state.updateStatus = { ...(state.updateStatus || {}), ...payload.update_status };
  if (Array.isArray(payload.bookshelf)) state.bookshelf = payload.bookshelf;
  if (payload.offline_books && typeof payload.offline_books === 'object') applyOfflineBookSummaries(payload.offline_books);
  if (payload.reading_time && typeof payload.reading_time === 'object') state.readingTime = payload.reading_time;
  if (payload.reading_daily && typeof payload.reading_daily === 'object') state.readingDaily = payload.reading_daily;
  if (payload.reading_progress) state.readingProgress = payload.reading_progress;
  // 继续阅读胶囊要读书架和阅读进度，两者都更新完再刷新发现页首页。
  const touchesDiscoverHome = ['app', 'preferences', 'bookshelf', 'reading_progress'].some((key) => key in payload);
  if (touchesDiscoverHome && state.app && globalThis.FanqieDiscover && discoverEnhancedEnabled()) initDiscoverHome();
  if (payload.reader_positions) state.readerPositions = payload.reader_positions;
  if (payload.custom_synopses && typeof payload.custom_synopses === 'object') state.customSynopses = payload.custom_synopses;
  if (Array.isArray(payload.reading_history)) state.readingHistory = payload.reading_history;
  if (payload.account && typeof payload.account === 'object') state.account = payload.account;
  if (payload.passport && typeof payload.passport === 'object') state.passport = payload.passport;
  if (payload.official_progress && typeof payload.official_progress === 'object') state.officialProgress = payload.official_progress;
  if (payload.pending_progress && typeof payload.pending_progress === 'object') state.pendingProgress = payload.pending_progress;
  if (payload.pending_reading_time && typeof payload.pending_reading_time === 'object') state.pendingReadingTime = payload.pending_reading_time;
  if (payload.official_bookshelf && typeof payload.official_bookshelf === 'object') {
    const changed = payload.official_bookshelf.last_refreshed_at !== state.officialBookshelf?.last_refreshed_at;
    state.officialBookshelf = payload.official_bookshelf;
    if (changed) state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
  }
  if (Array.isArray(payload.provider_status)) state.providerStatus = payload.provider_status;
  initializeBookshelfSource();
  if (payload.preferences) {
    applyStartupPage();
    scheduleDownloadedBookChecks();
  }
  renderAppState(new Set(Object.keys(payload)));
}

// 页面 → 需要它重画的状态分块。推送只重画当前页面，其他页面记为过期，
// 切过去时再画（setView → renderStaleView）。
const VIEW_STATE_SECTIONS = Object.freeze({
  discover: ['app', 'preferences', 'jobs', 'history', 'bookshelf', 'offline_books', 'account', 'passport', 'provider_status', 'reading_progress', 'custom_synopses'],
  bookshelf: ['app', 'preferences', 'jobs', 'history', 'bookshelf', 'offline_books', 'reading_time', 'reading_daily', 'reading_progress', 'account', 'passport', 'official_bookshelf', 'official_progress'],
  history: ['app', 'preferences', 'jobs', 'history', 'history_summary', 'update_status', 'reading_history', 'reading_progress'],
  settings: ['app', 'preferences', 'account', 'passport', 'update_status', 'provider_status', 'history_summary'],
});

const VIEW_RENDERERS = Object.freeze({
  discover: () => { renderSearchResults(); renderBookDetail(); },
  bookshelf: () => renderBookshelf(),
  history: () => renderHistory(),
  settings: () => renderSettings(),
});

function viewNeedsRender(view, changed) {
  const sections = VIEW_STATE_SECTIONS[view];
  return Boolean(sections && sections.some((key) => changed.has(key)));
}

function renderStaleView(view) {
  if (!state.staleViews?.has(view)) return;
  state.staleViews.delete(view);
  VIEW_RENDERERS[view]?.();
}

function renderAppState(changed) {
  if (!changed || typeof changed.has !== 'function') {
    renderAllAppState();
    return;
  }
  if (!state.staleViews) state.staleViews = new Set();
  renderMobileSystemBar();
  renderSidebar();
  Object.keys(VIEW_RENDERERS).forEach((view) => {
    if (!viewNeedsRender(view, changed)) return;
    if (view === state.activeView) {
      state.staleViews.delete(view);
      VIEW_RENDERERS[view]();
    } else {
      state.staleViews.add(view);
    }
  });
  if (changed.has('jobs')) renderJobDrawer();
}

function renderAllAppState() {
  if (state.staleViews) state.staleViews.clear();
  renderMobileSystemBar();
  renderSidebar();
  renderBookshelf();
  renderSearchResults();
  renderBookDetail();
  renderHistory();
  renderSettings();
  renderJobDrawer();
}

function connectStateStream(showToastOnReconnect = false) {
  if (isTauriRuntime()) {
    if (!connectStateStream._tauriListenerPromise && window.__TAURI__?.event?.listen) {
      connectStateStream._tauriListenerPromise = window.__TAURI__.event.listen('state', (event) => {
        if (event?.payload && typeof event.payload === 'object') {
          applyStreamState(event.payload);
        }
      }).catch((error) => {
        console.error('Failed to subscribe Tauri state events:', error);
      });
      void window.__TAURI__.event.listen('account_status_changed', (event) => {
        if (!event?.payload || typeof event.payload !== 'object') return;
        state.account = event.payload;
        initializeBookshelfSource();
        renderBookshelf();
        renderSettings();
        renderSearchResults();
      }).catch((error) => console.error('Failed to subscribe account status events:', error));
    }
    state.stateStream = { readyState: WebSocket.OPEN, close() {} };
    resolveStateStreamWaiters();
    void loadBootstrap()
      .then(() => {
        if (showToastOnReconnect) showToast('状态已刷新', 'success');
      })
      .catch((error) => showErrorToast(error));
    return;
  }
  if (state.stateStream && !showToastOnReconnect && (state.stateStream.readyState === WebSocket.OPEN || state.stateStream.readyState === WebSocket.CONNECTING)) return;
  if (!state.localSessionToken) {
    showToast('本地会话未初始化，已拒绝建立实时连接', 'error');
    return;
  }
  if (state.stateStream) {
    state.stateStream.close();
    state.stateStream = null;
  }
  if (state.stateStreamRetryTimer) {
    window.clearTimeout(state.stateStreamRetryTimer);
    state.stateStreamRetryTimer = 0;
  }

  const stream = new WebSocket(buildSocketUrl('/ws'));
  state.stateStream = stream;

  stream.onmessage = (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'state' && payload.payload && typeof payload.payload === 'object') {
        applyStreamState(payload.payload);
        return;
      }
      if (payload.type === 'response') {
        const pending = pendingRequests.get(String(payload.id || ''));
        if (!pending) return;
        window.clearTimeout(pending.timer);
        pendingRequests.delete(String(payload.id || ''));
        if (payload.ok) pending.resolve(payload.payload);
        else pending.reject(createApiError(payload.error || {}));
      }
    } catch (error) {
      console.error('Failed to parse websocket payload:', error);
    }
  };

  stream.onopen = () => {
    resolveStateStreamWaiters();
    if (showToastOnReconnect) showToast('实时状态已重新连接', 'success');
  };

  stream.onerror = () => {
    if (state.stateStream !== stream) return;
    stream.close();
  };

  stream.onclose = () => {
    if (state.stateStream !== stream) return;
    rejectPendingRequests('实时连接已断开，请稍后重试');
    state.stateStream = null;
    if (!state.stateStreamRetryTimer) {
      state.stateStreamRetryTimer = window.setTimeout(() => {
        state.stateStreamRetryTimer = 0;
        connectStateStream();
      }, 3000);
    }
  };
}

function renderTopbarUpdate() {
  const update = state.updateStatus || {};
  const updating = update.updating || {};
  const isUpdating = Boolean(updating.in_progress);
  const currentVersion = state.app?.version ? formatVersionLabel(state.app.version) : '版本加载中';
  const latestVersion = update.latest_version ? formatVersionLabel(update.latest_version) : '';
  const releaseName = String(update.release_name || '').trim();
  const releaseUrl = updateManualUrl(update);
  const releaseDate = formatReleaseDate(update.published_at);
  let label = '当前版本';
  let value = currentVersion;
  let clickable = false;
  const releaseNameKey = textKey(releaseName);
  const latestVersionKey = textKey(latestVersion);
  const currentVersionKey = textKey(currentVersion);

  if (isUpdating) {
    label = updating.phase === 'applying' ? '正在安装更新' : updating.phase === 'extracting' ? '正在解压更新' : '正在下载更新';
    value = updating.percent > 0 ? `${updating.message || label} ${formatNumber(updating.percent)}%` : (updating.message || label);
  } else if (update.checking) {
    label = '更新检查';
    value = currentVersion;
  } else if (update.has_update) {
    label = '发现新版本';
    value = latestVersion ? `${currentVersion} → ${latestVersion}` : currentVersion;
    clickable = Boolean(releaseUrl || update.can_update);
  } else if (update.checked) {
    label = update.error ? '更新检查失败' : '当前版本';
    value = currentVersion;
  }

  setTextIfChanged(dom.topbarUpdateLabel, 'topbarUpdateLabel', label);
  setTextIfChanged(dom.topbarUpdateValue, 'topbarUpdateValue', value);
  if (dom.updateActionButton) {
    const hasUpdateOptions = Boolean(update.has_update && (releaseUrl || update.can_update));
    dom.updateActionButton.classList.toggle('hidden', !hasUpdateOptions && !isUpdating);
    dom.updateActionButton.disabled = isUpdating || !hasUpdateOptions || state.uiBusy;
    dom.updateActionButton.textContent = isUpdating && updating.percent > 0 ? `更新 ${formatNumber(updating.percent)}%` : '更新选项';
  }
  if (dom.updateProgress) {
    dom.updateProgress.classList.toggle('hidden', !isUpdating);
  }
  if (dom.updateProgressBar) {
    dom.updateProgressBar.style.width = `${Math.max(2, Math.min(100, Number(updating.percent || 0)))}%`;
  }
  dom.topbarUpdateCard.classList.toggle('has-update', Boolean(update.has_update));
  dom.topbarUpdateCard.classList.toggle('clickable', clickable);
  dom.topbarUpdateCard.setAttribute('role', clickable ? 'button' : 'status');
  dom.topbarUpdateCard.tabIndex = clickable ? 0 : -1;
  renderUpdateChoiceProgress(updating, isUpdating);
}

// 更新弹窗里的进度：点「自动更新」后弹窗不关，下载百分比和「正在覆盖当前程序」
// 就地显示，用户不用去右上角找那条小进度条。
function renderUpdateChoiceProgress(updating, isUpdating) {
  const open = Boolean(state.updateChoiceDialog.open);
  if (dom.updateChoiceProgress) {
    dom.updateChoiceProgress.classList.toggle('hidden', !(open && isUpdating));
  }
  if (!open || !isUpdating) return;
  const phase = String(updating.phase || '');
  const label = phase === 'applying'
    ? '正在覆盖当前程序并重启'
    : phase === 'verifying'
      ? '正在校验更新包'
      : '正在下载更新';
  const percent = Math.max(0, Math.min(100, Number(updating.percent || 0)));
  if (dom.updateChoiceProgressText) {
    dom.updateChoiceProgressText.textContent = percent > 0
      ? `${updating.message || label} ${formatNumber(percent)}%`
      : (updating.message || label);
  }
  if (dom.updateChoiceProgressBar) {
    dom.updateChoiceProgressBar.style.width = `${Math.max(2, percent)}%`;
  }
  if (dom.updateChoiceAutoButton) dom.updateChoiceAutoButton.disabled = true;
}

function renderSidebar() {
  renderTopbarUpdate();
}

function bookshelfBatchCheckboxMarkup(bookId) {
  if (!state.bookshelfBatch.active) return '';
  const checked = state.bookshelfBatch.selected.has(String(bookId || '')) ? ' checked' : '';
  return `
      <label class="bookshelf-card-select" title="选择此书">
        <input type="checkbox" data-action="toggle-batch-select" data-book-id="${bookId}"${checked}>
      </label>`;
}

// Issue #319：书架状态标签。本地书 status 已是“连载中/已完结”，
// 官方书 status 是原始码：0=已完结、1=连载中、4=停更（update_stop）。
function normalizeBookStatus(status) {
  const raw = String(status ?? '').trim();
  if (raw === '0' || raw === '已完结') return '已完结';
  if (raw === '1' || raw === '连载中') return '连载中';
  if (raw === '4') return '停更';
  return raw;
}

function statusChipMarkup(status) {
  const normalized = normalizeBookStatus(status);
  if (!normalized) return '';
  const kind = normalized === '已完结' ? 'status-completed'
    : normalized === '连载中' ? 'status-ongoing'
    : normalized === '停更' ? 'status-halted'
    : 'status-unknown';
  return `<span class="bookshelf-status-chip ${kind}">${escapeHtml(translateUiText(normalized))}</span>`;
}

// Issue #319：阅读进度摘要，一行展示“读到第 N 章 · x%”。
function readingProgressText(book) {
  const progress = state.readingProgress?.[String(book.book_id || '')];
  const index = Number(progress?.chapter_index);
  if (!Number.isFinite(index) || index < 0) return '';
  const chapter = Math.floor(index) + 1;
  const percent = Number(progress?.read_progress);
  if (Number.isFinite(percent) && percent > 0 && percent < 1) {
    return `读到第 ${chapter} 章 · ${Math.round(percent * 100)}%`;
  }
  return `读到第 ${chapter} 章`;
}

// Issue #319：状态 + 进度信息行。官方书显示“连载中 · 读到第 N/M 章”，
// 本地书显示“连载中 · 读到第 N 章”。
// Issue #361：N 是官方阅读进度（1-based 章序），不是已更新章节数，
// 原先写成“更新至”容易误解；后端统一保证 official_chapter_order 为 1-based。
function bookshelfChapterTotal(book) {
  return Math.floor(Number(book?.chapter_count) || Number(book?.chapter_total)
    || Number(offlineBookSummary(book?.book_id)?.total_chapters) || 0);
}

// “读到第 N/M 章”一句：读完最后一章时显示“共 N 章 · 已读完”，百分比不会凑成 100%（参考 fqapp）。
function bookshelfReadingLineFor(book) {
  const vm = window.LocalBackendViewModel;
  if (typeof vm?.bookshelfReadingLine !== 'function') {
    return { text: readingProgressText(book), finished: false };
  }
  const progress = state.readingProgress?.[String(book?.book_id || '')];
  return vm.bookshelfReadingLine({
    officialOrder: book?.official_chapter_order,
    chapterTotal: bookshelfChapterTotal(book),
    localIndex: progress ? progress.chapter_index : null,
    readProgress: progress && progress.read_progress != null ? progress.read_progress : null,
  });
}

// 封面角上的 +N 新章节角标（参考 Legado）：“检查更新”时写入，打开这本书就清零。
function bookshelfNewChapterBadgeMarkup(book) {
  const text = window.LocalBackendViewModel?.newChapterBadgeText?.(book?.new_chapters) || '';
  if (!text) return '';
  const label = `有 ${Math.floor(Number(book.new_chapters))} 个新章节`;
  return `<span class="bookshelf-new-badge" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">+${escapeHtml(text)}</span>`;
}

function bookshelfStatusLineMarkup(book) {
  const parts = [];
  const chip = statusChipMarkup(book.status);
  if (chip) parts.push(chip);
  if (shelfEnhancedEnabled()) {
    const reading = bookshelfReadingLineFor(book);
    if (reading.text) {
      parts.push(reading.finished
        ? `<span class="bookshelf-finished">${escapeHtml(reading.text)}</span>`
        : escapeHtml(reading.text));
    }
  } else {
    const officialOrder = Math.floor(Number(book.official_chapter_order) || 0);
    const chapterTotal = Math.floor(Number(book.chapter_count) || 0);
    if (officialOrder > 0 || chapterTotal > 0) {
      if (officialOrder > 0 && chapterTotal > 0) {
        parts.push(escapeHtml(`读到第 ${officialOrder}/${chapterTotal} 章`));
      } else if (officialOrder > 0) {
        parts.push(escapeHtml(`读到第 ${officialOrder} 章`));
      } else {
        parts.push(escapeHtml(`共 ${chapterTotal} 章`));
      }
    } else {
      const progressText = readingProgressText(book);
      if (progressText) parts.push(escapeHtml(progressText));
    }
  }
  if (!parts.length) return '';
  return `<div class="bookshelf-card-status-line">${parts.join('<span class="bookshelf-status-sep">·</span>')}</div>`;
}

function activeJobForBook(bookId) {
  const key = String(bookId || '').trim();
  if (!key) return null;
  const candidates = (state.jobs || []).filter((job) => String(job.book_id || '') === key && !isTerminalLocalJobStatus(job.status));
  if (!candidates.length) return null;
  candidates.sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
  return candidates[0];
}

function bookshelfDownloadProgressMarkup(bookId) {
  // #323 书内显示下载进度：复用历史页同一 job 数据，不新增通道。
  const job = activeJobForBook(bookId);
  if (!job) return '';
  const percent = Math.max(2, Number(job.progress || 0));
  const detail = translateUiText(jobProgressModeText(job));
  return `<div class="bookshelf-card-progress download-progress-line"><span>下载中 ${escapeHtml(String(Math.round(Number(job.progress || 0))))}% · ${escapeHtml(detail)}</span><div class="progress-track"><div class="progress-bar" style="width:${percent}%"></div></div></div>`;
}

// 【短剧/漫画类型登记】官方书架只有 book_id，没有「这条是小说还是短剧」的字段。
// 用户从本应用把短剧/漫画收藏到官方书耗时，把 id→类型 记在本地，
// 官方书架就能认出它们，点进去是播放器/漫画阅读器，不是小说阅读器。
const MEDIA_KIND_STORAGE_KEY = 'fanqie.mediaKinds';

function readMediaKinds() {
  try {
    const raw = window.localStorage.getItem(MEDIA_KIND_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function registerMediaKind(id, kind) {
  const key = String(id || '').trim();
  if (!key || (kind !== 'drama' && kind !== 'comic')) return;
  const map = readMediaKinds();
  if (map[key] === kind) return;
  map[key] = kind;
  try {
    window.localStorage.setItem(MEDIA_KIND_STORAGE_KEY, JSON.stringify(map));
  } catch (_) {
    /* 存不下就算了，只影响书架上那枚标签 */
  }
}

function mediaKindOf(id) {
  const key = String(id || '').trim();
  if (!key) return '';
  const local = (state.bookshelf || []).find((item) => String(item.book_id || '') === key);
  if (local && (local.kind === 'drama' || local.kind === 'comic')) return local.kind;
  const registered = readMediaKinds()[key];
  return registered === 'drama' || registered === 'comic' ? registered : '';
}

// 短剧/漫画只存在本地书架里；切到「官方书架」时也要把它们一起显示出来，
// 否则加了书架却像没加。已经同时收藏到官方的，交给官方卡片渲染，别重复两张。
function mediaShelfCardsMarkup() {
  const officialIds = state.bookshelfSource === 'official'
    ? new Set((state.officialBookshelf?.items || []).map((item) => String(item.book_id || '')))
    : null;
  return (state.bookshelf || [])
    .filter((book) => book && mediaKindOf(book.book_id))
    .filter((book) => !officialIds || !officialIds.has(String(book.book_id || '')))
    .map((book) => bookshelfCardMarkup(book))
    .join('');
}

// media.js 是独立脚本，拿不到这里的 state；用它跟书架/官方收藏对话。
// official.js（书签、官方历史、追剧书架）用：读阅读器当前位置、跳到某章某段、打开书详情。
window.fanqieReaderBridge = {
  current: () => {
    if (!state.reader.open || state.reader.currentIndex < 0) return null;
    const chapter = state.reader.chapters[state.reader.currentIndex];
    if (!chapter?.item_id) return null;
    const position = rememberReaderPosition(chapter) || state.readerPositions?.[state.reader.bookId] || {};
    const section = readerChapterSectionByIndex(state.reader.currentIndex);
    const paragraphIndex = Number(position.paragraph_index || 0);
    const paragraph = section?.querySelector(`.reader-paragraph[data-para-index="${paragraphIndex}"]`);
    return {
      bookId: String(state.reader.bookId || ''),
      bookName: String(state.reader.bookName || dom.readerBookTitle?.textContent || ''),
      chapterId: String(chapter.item_id),
      chapterIndex: state.reader.currentIndex,
      chapterTitle: String(state.reader.contentTitle || chapter.title || ''),
      paragraphIndex,
      readProgress: Number(position.read_progress || 0),
      excerpt: String(paragraph?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    };
  },
  jump: (chapterId, paragraphIndex = 0) => {
    if (!state.reader.open) return false;
    const index = state.reader.chapters.findIndex((chapter) => String(chapter.item_id) === String(chapterId));
    if (index < 0) return false;
    void loadReaderChapter(index, state.reader.sessionId, {
      chapter_id: String(chapterId), read_progress: 0,
      paragraph_index: Math.max(0, Number(paragraphIndex) || 0), paragraph_fraction: 0,
    });
    return true;
  },
  // 官方接口给的段落号是上游编号（段评用的那套），或者直接给段落原文；先换成本机的 data-para-index 再跳。
  jumpUpstream: async (chapterId, upstreamPara = 0) => {
    if (!state.reader.open) return false;
    const index = state.reader.chapters.findIndex((chapter) => String(chapter.item_id) === String(chapterId));
    if (index < 0) return false;
    let local = 0;
    try {
      const result = await fetchReaderChapterResult(state.reader.bookId, state.reader.chapters[index]);
      const entries = chapterParagraphEntries(String(result?.content || ''), {
        plainText: isLocalBook(state.reader.bookId),
        paragraphIndices: Array.isArray(result?.paragraph_indices) ? result.paragraph_indices : [],
      });
      const needle = typeof upstreamPara === 'string' ? upstreamPara.replace(/\s+/g, '').slice(0, 16) : '';
      const hit = needle
        ? entries.find((entry) => entry.text && entry.text.replace(/\s+/g, '').includes(needle))
        : entries.find((entry) => entry.paraIndex === Number(upstreamPara));
      if (hit) local = hit.index;
    } catch (_) {}
    return window.fanqieReaderBridge.jump(chapterId, local);
  },
  openBook: (bookId) => {
    const id = String(bookId || '').trim();
    if (!id) return;
    setView('discover');
    void loadBookDetail(id);
  },
  // 打开某本书的阅读器并跳到指定章节的上游段落（短剧「从第 N 集接着读原著」用）。
  // 目录要等阅读器自己拉回来，最多等 15 秒；跳不过去就停在阅读器默认的位置。
  openReaderAt: async (bookId, bookName, chapterId, upstreamPara = 0) => {
    const id = String(bookId || '').trim();
    if (!id) return false;
    openReader(id, String(bookName || ''));
    const session = state.reader.sessionId;
    for (let waited = 0; waited < 15000; waited += 250) {
      if (state.reader.sessionId !== session || !state.reader.open) return false;
      if (state.reader.chapters.length) break;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    if (!state.reader.chapters.length) return false;
    // No target chapter means "just open at the default position" (used by the
    // mobile entry point and tests); only a real mapping miss deserves a toast.
    if (!String(chapterId || '').trim()) return true;
    const ok = await window.fanqieReaderBridge.jumpUpstream(String(chapterId || ''), Number(upstreamPara) || 0);
    if (!ok) showToast('原著里没找到这一集对应的章节，已从默认位置打开');
    return ok;
  },
  accountStatus: () => String(state.account?.status || 'logged_out'),
};

window.mediaBridge = {
  accountStatus: () => String(state.account?.status || 'logged_out'),
  officialShelfIds: () => new Set(
    (Array.isArray(state.officialBookshelf?.items) ? state.officialBookshelf.items : [])
      .map((item) => String(item.book_id || ''))
      .filter(Boolean),
  ),
  addOfficial: async (bookId) => {
    state.officialBookshelf = await api('official_bookshelf_add', { book_id: bookId });
    renderBookshelf();
  },
  removeOfficial: async (bookId) => {
    state.officialBookshelf = await api('official_bookshelf_remove', { book_id: bookId });
    renderBookshelf();
  },
  registerKind: (id, kind) => registerMediaKind(id, kind),
  // 短剧/漫画详情页“移出书架”的撤销：移出前拍下书架条目（含分组和看到第几集/话），
  // 撤销时走和小说书架同一套 restoreBookshelfItems。
  localShelfItem: (bookId) => {
    const id = String(bookId || '');
    const item = state.bookshelf.find((entry) => String(entry.book_id || '') === id);
    return item ? { ...item } : null;
  },
  restoreLocal: (items) => restoreBookshelfItems(items),
  // 漫画沉浸模式的默认值放在阅读设置里，和小说的「默认使用沉浸式阅读」并列。
  comicImmersiveDefault: () => Boolean(state.settingsForm.comic_immersive_default),
  kindOf: (id) => mediaKindOf(id),
  // 详情页里「加入/移出书架」是 media.js 直接调后端接口的，这里的 state.bookshelf
  // 不会自己更新；改完让它回来拉一次，书架上的卡片才不会停留在旧状态。
  refreshLocalShelf: async () => {
    try {
      const list = await api('bookshelf_list');
      if (Array.isArray(list?.items)) state.bookshelf = list.items;
      renderBookshelf();
    } catch (_) {
      /* 拉取失败就保持现状，下次进书架会再拉 */
    }
  },
};

function bookshelfCardMarkup(book) {
  const localTxt = isLocalBook(book.book_id);
  const bookId = escapeHtml(book.book_id || '');
  // #492：卡片上的书名和封面按设置显示；data-book-name 照旧是番茄现在的书名。
  const shown = titleDisplayBook(book);
  const realTitle = escapeHtml(book.book_name || '未知书名');
  const title = escapeHtml(shown.book_name || '未知书名');
  const author = escapeHtml(book.author || '未知作者');
  const lastChapter = escapeHtml(book.last_read_chapter_title || '');
  const coverUrl = escapeHtml(shown.cover_url || '');
  const category = escapeHtml(book.category || '');
  const status = book.status ? escapeHtml(book.status) : '';
  const localGroup = escapeHtml(String(book.group_name || '').trim());
  // 书架现在同时放小说、短剧、漫画：kind 为空一律按小说走，老存档行为不变。
  // 但「加入书架」时间早于类型字段的条目、或者服务端没存类型的条目，kind 会是空的；
  // 这种情况再查一次本地 id→类型 登记表，否则短剧/漫画卡片会渲染成小说卡片，
  // 只留一个「详情」，删除/移除按钮全部被紧凑模式藏掉（用户反映「没有删除按钮」）。
  const kind = String(book.kind || '').trim();
  const mediaKind = kind === 'drama' || kind === 'comic' ? kind : mediaKindOf(book.book_id);
  // 短剧/漫画没有「字数」这个概念，番茄给的「0 字」只会碍眼。
  const wordCount = !mediaKind && book.word_number ? escapeHtml(formatWordCount(book.word_number)) : '';
  const kindLabel = mediaKind === 'drama' ? '短剧' : (mediaKind === 'comic' ? '漫画' : '');
  const coverHtml = coverUrl
    ? `<img src="${coverUrl}" alt="${title} 封面" loading="lazy" decoding="async">`
    : `<div style="font-size:2rem;">${coverInitialMarkup(book.title || '未知书名')}</div>`;
  const originalFlag = !mediaKind && book.fanqie_original ? escapeHtml(translateUiText('番茄原创')) : '';
  const extraFlags = [kindLabel, originalFlag, category, wordCount].filter(Boolean).map((part) => `<span>${part}</span>`).join('');
  const localProgressLine = mediaKind
    ? (lastChapter ? `<div class="bookshelf-card-progress local-progress-line" title="${lastChapter}">看到：${lastChapter}</div>` : '')
    : (readingProgressText(book) || (shelfEnhancedEnabled() && bookshelfReadingLineFor(book).finished)
      ? ''
      : (lastChapter ? `<div class="bookshelf-card-progress local-progress-line" title="${lastChapter}">读到：${lastChapter}</div>` : ''));
  const newChapterBadge = mediaKind || localTxt || !shelfEnhancedEnabled() ? '' : bookshelfNewChapterBadgeMarkup(book);
  const downloadProgressLine = mediaKind ? '' : bookshelfDownloadProgressMarkup(book.book_id);
  const openAction = mediaKind ? 'open-shelf-media' : 'read-book';
  const openAttrs = mediaKind
    ? ` data-media-kind="${mediaKind}" data-media-item-id="${escapeHtml(book.last_read_chapter_id || '')}"`
    : '';
  const openVerb = mediaKind === 'drama' ? '播放' : '阅读';
  // 和小说卡对齐：卡面只留一颗「详情」。移出书架 / 取消官方收藏这两件事
  // 挪到详情页里做（那里本来就有同名按钮，还会顺带清进度、刷新书架）。
  const mediaActions = `\n        <button class="ghost-button" type="button" data-action="open-shelf-media-detail" data-book-id="${bookId}" data-media-kind="${mediaKind}">详情</button>`;
  const novelActions = `\n        <button class="ghost-button" type="button" data-action="load-detail" data-book-id="${bookId}">详情</button>
        ${localTxt ? '' : `<button class="ghost-button" type="button" data-action="refresh-bookshelf-meta" data-book-id="${bookId}" title="重新拉取书籍基础信息">刷新信息</button>
        <button class="ghost-button" type="button" data-action="download-bookshelf" data-book-id="${bookId}">下载</button>
        <button class="ghost-button" type="button" data-action="cache-offline-book" data-book-id="${bookId}">${escapeHtml(offlineCacheLabel(book.book_id))}</button>`}
        <button class="ghost-button" type="button" data-action="set-local-group" data-book-id="${bookId}" title="设置本地书架分组">分组</button>
        <button class="ghost-button" type="button" data-action="cleanup-book" data-book-id="${bookId}">清理本书</button>
        <button class="ghost-button" type="button" data-action="remove-bookshelf" data-book-id="${bookId}">移除</button>`;
  return `
    <article class="bookshelf-card${mediaKind ? ' media-bookshelf-card' : ''}" data-book-id="${bookId}" data-book-name="${realTitle}" data-bookshelf-kind="local"${mediaKind ? ` data-media-kind="${mediaKind}"` : ''}>
      ${mediaKind ? '' : bookshelfBatchCheckboxMarkup(bookId)}
      <button class="bookshelf-open-area" type="button" data-action="${openAction}" data-book-id="${bookId}"${openAttrs} title="${openVerb} ${title}">
        <div class="bookshelf-card-cover">${coverHtml}${newChapterBadge}</div>
        <div class="bookshelf-card-title" title="${title}">${title}</div>
      </button>
      <div class="bookshelf-card-meta">${author}${localGroup ? ` · <span class="bookshelf-card-group">${localGroup}</span>` : ''}</div>
      ${bookshelfStatusLineMarkup(book)}
      ${extraFlags ? `<div class="bookshelf-card-flags">${extraFlags}</div>` : ''}
      ${localProgressLine}
      ${downloadProgressLine}
      ${mediaKind ? '' : readingTimeProgressMarkup(book.book_id)}
      <div class="bookshelf-card-actions">${mediaKind ? mediaActions : novelActions}
      </div>
    </article>
  `;
}

function initializeBookshelfSource() {
  const status = String(state.account?.status || 'logged_out');
  const cachedItems = Array.isArray(state.officialBookshelf?.items)
    ? state.officialBookshelf.items
    : [];
  state.bookshelfSource = window.LocalBackendViewModel?.resolveBookshelfSource?.(
    state.bookshelfSource,
    status,
    {
      initialized: state.bookshelfSourceInitialized,
      lastAccountStatus: state.lastAccountStatus,
      hasOfficialCache: cachedItems.length > 0,
    },
  ) || (status === 'logged_in' ? 'official' : 'local');
  state.bookshelfSourceInitialized = true;
  state.lastAccountStatus = status;
}

function usesMobileBookshelfDisclosure() {
  return document.body.classList.contains('mobile-shell')
    && Boolean(window.matchMedia?.('(max-width: 640px)').matches);
}

function updateBookshelfControlsSummary() {
  const formatter = window.LocalBackendViewModel?.formatBookshelfControlsSummary;
  const baseSummary = typeof formatter === 'function'
    ? formatter(
      state.bookshelfSource,
      state.bookshelfSource === 'official' ? state.officialBookshelfFilter : state.localBookshelfFilter,
      translateUiText,
    )
    : translateUiText(state.bookshelfSource === 'official' ? '官方' : '本地');
  const kindLabels = { novel: '小说', drama: '短剧', comic: '漫画' };
  const kindSummary = state.bookshelfSource === 'local' && state.localBookshelfKindFilter !== 'all'
    ? ` · ${translateUiText(kindLabels[state.localBookshelfKindFilter] || '全部类型')}`
    : '';
  const summary = `${baseSummary}${kindSummary}`;
  if (dom.bookshelfControlsSummary) dom.bookshelfControlsSummary.textContent = summary;
  dom.bookshelfControlsDisclosure?.querySelector('summary')?.setAttribute(
    'aria-label',
    `${translateUiText('书架筛选与操作')}：${summary}`,
  );
}

function syncBookshelfControlsDisclosure() {
  if (!dom.bookshelfControlsDisclosure) return;
  dom.bookshelfControlsDisclosure.open = usesMobileBookshelfDisclosure()
    ? state.bookshelfControlsExpanded
    : true;
}

function visibleBookshelfBookIds() {
  return Array.from(dom.bookshelfList?.querySelectorAll('.bookshelf-card[data-book-id]') || [])
    .map((card) => String(card.dataset.bookId || ''))
    .filter(Boolean);
}

function selectedBookshelfBookIds() {
  const visible = new Set(visibleBookshelfBookIds());
  return Array.from(state.bookshelfBatch.selected).filter((bookId) => visible.has(bookId));
}

function renderBookshelfBatchBar() {
  const active = Boolean(state.bookshelfBatch.active);
  const official = state.bookshelfSource === 'official';
  const count = selectedBookshelfBookIds().length;
  dom.bookshelfBatchBar?.classList.toggle('hidden', !active);
  if (dom.bookshelfBatchToggleButton) {
    const label = active ? '退出批量' : '批量操作';
    dom.bookshelfBatchToggleButton.textContent = translateUiText(label);
    dom.bookshelfBatchToggleButton.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (dom.bookshelfBatchCount) {
    dom.bookshelfBatchCount.textContent = translateUiText(`已选 ${count} 本`);
  }
  const officialWritable = official && state.account?.status === 'logged_in';
  dom.bookshelfBatchBar?.querySelectorAll('[data-batch-action]').forEach((button) => {
    const action = button.dataset.batchAction;
    let enabled = count > 0;
    if (action === 'select-all') enabled = true;
    if (action === 'clear') enabled = count > 0;
    if (action === 'add-local') enabled = enabled && official;
    // Issue #402：导出 / 导入针对整个书架，不需要先勾选。
    if (action === 'export-ids' || action === 'import-ids') enabled = true;
    if (action === 'move-local') enabled = enabled && !official;
    if (action === 'move-official' || action === 'remove-official') enabled = enabled && officialWritable;
    button.disabled = !enabled || state.uiBusy;
    button.setAttribute('aria-disabled', button.disabled ? 'true' : 'false');
  });
}

function setBookshelfBatchActive(active) {
  state.bookshelfBatch.active = Boolean(active);
  if (!state.bookshelfBatch.active) state.bookshelfBatch.selected.clear();
  renderBookshelf();
}

// Issue #317：书架紧凑模式只留封面+标题+作者，操作收进“详情”。
// 首次安装即默认开启（报告者抱怨的就是单本书卡片太大），用户手动点过
// 工具栏开关后记住选择，之后不再跟随主题变化。
const DEFAULT_BOOKSHELF_COMPACT = true;
function readBookshelfCompact() {
  try {
    const saved = localStorage.getItem(BOOKSHELF_COMPACT_STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch (_) {}
  return DEFAULT_BOOKSHELF_COMPACT;
}

function syncBookshelfCompact() {
  try {
    const compact = readBookshelfCompact();
    document.body.classList.toggle('bookshelf-compact', compact);
    const button = typeof dom !== 'undefined' ? dom.bookshelfCompactButton : null;
    if (!button) return;
    button.textContent = translateUiText(compact ? '标准书架' : '紧凑书架');
    button.setAttribute('aria-pressed', compact ? 'true' : 'false');
    button.title = translateUiText(compact ? '切换为标准书架显示' : '切换为紧凑书架显示');
  } catch (_) {}
}

function toggleBookshelfCompact() {
  const next = !document.body.classList.contains('bookshelf-compact');
  try { localStorage.setItem(BOOKSHELF_COMPACT_STORAGE_KEY, String(next)); } catch (_) {}
  syncBookshelfCompact();
}

function toggleBookshelfBatchSelection(bookId, checked) {
  const key = String(bookId || '');
  if (!key) return;
  if (checked) state.bookshelfBatch.selected.add(key);
  else state.bookshelfBatch.selected.delete(key);
  renderBookshelfBatchBar();
}

function bookshelfBatchDisplayName(bookId) {
  const local = state.bookshelf.find((item) => String(item.book_id || '') === bookId);
  if (local?.book_name) return local.book_name;
  const official = (state.officialBookshelf?.items || []).find((item) => String(item.book_id || '') === bookId);
  return official?.title || bookId;
}

async function runBookshelfBatch(message, bookIds, worker, options = {}) {
  if (state.uiBusy) return;
  const failures = [];
  let succeeded = 0;
  await withUserAction(message, async () => {
    for (const bookId of bookIds) {
      try {
        await worker(bookId);
        succeeded += 1;
      } catch (error) {
        failures.push(`${bookshelfBatchDisplayName(bookId)}：${translateUiText(userErrorText(error))}`);
      }
    }
  });
  renderBookshelf();
  renderBookDetail();
  const undo = succeeded > 0 && typeof options.undo === 'function' ? options.undo : null;
  const toastOptions = undo ? { actionLabel: '撤销', onAction: undo } : {};
  if (!failures.length) {
    showToast(translateUiText(options.successMessage?.(succeeded) || `批量操作完成，共处理 ${succeeded} 本`), 'success', toastOptions);
  } else {
    showToast(
      `${translateUiText(`批量操作完成 ${succeeded} 本，失败 ${failures.length} 本`)}\n${failures.slice(0, 5).join('\n')}`,
      failures.length === bookIds.length ? 'error' : 'warning',
      toastOptions,
    );
  }
}

function officialBookshelfCardMarkup(book) {
  // 已经知道这是短剧/漫画的，直接渲染成能播放/阅读的卡片。
  const mediaKind = mediaKindOf(book.book_id);
  if (mediaKind) return officialMediaCardMarkup(book, mediaKind);
  const bookId = escapeHtml(book.book_id || '');
  const title = escapeHtml(book.title || '未知书名');
  const author = escapeHtml(book.author || '未知作者');
  const coverUrl = escapeHtml(book.cover_url || '');
  const coverHtml = coverUrl
    ? `<img src="${coverUrl}" alt="${title} 封面" loading="lazy" decoding="async">`
    : `<div style="font-size:2rem;">${coverInitialMarkup(book.title || '未知书名')}</div>`;
  const officialTitle = escapeHtml(book.official_chapter_title || '');
  const localTitle = escapeHtml(book.local_progress?.chapter_title || '');
  const offlineProgress = offlineCacheProgressMarkup(book.book_id);
  const downloadProgress = bookshelfDownloadProgressMarkup(book.book_id);
  const group = escapeHtml(book.group_name || '未分组');
  const isLocal = state.bookshelf.some((item) => String(item.book_id || '') === String(book.book_id || ''));
  const officialWriteDisabled = state.account?.status === 'logged_in' ? '' : ' disabled aria-disabled="true"';
  const officialPending = Boolean(book.official_sync_pending || state.pendingProgress?.[String(book.book_id || '')]);
  const flags = [
    book.is_pin ? '置顶' : '',
    book.asterisked ? '已标记' : '',
    book.has_shown === false ? '已隐藏' : '',
  ].filter(Boolean).join(' · ');
  return `
    <article class="bookshelf-card official-bookshelf-card" data-book-id="${bookId}" data-book-name="${title}" data-bookshelf-kind="official">
      ${bookshelfBatchCheckboxMarkup(bookId)}
      <button class="bookshelf-open-area" type="button" data-action="read-official-book" data-book-id="${bookId}" title="阅读 ${title}">
        <div class="bookshelf-card-cover">${coverHtml}</div>
        <div class="bookshelf-card-title" title="${title}">${title}</div>
      </button>
      <div class="bookshelf-card-meta">${author} · ${group}</div>
      ${bookshelfStatusLineMarkup(book)}
      ${officialTitle ? `<div class="bookshelf-card-progress official-progress-line" title="${officialTitle}">官方进度：${officialTitle}</div>` : '<div class="bookshelf-card-progress official-progress-line muted">官方进度：暂无</div>'}
      ${localTitle ? `<div class="bookshelf-card-progress" title="${localTitle}">本机进度：${localTitle}</div>` : '<div class="bookshelf-card-progress muted">本机进度：暂无</div>'}
      ${offlineProgress}
      ${downloadProgress}
      ${readingTimeProgressMarkup(book.book_id)}
      ${flags ? `<div class="bookshelf-card-progress official-shelf-flags">${escapeHtml(flags)}</div>` : ''}
      ${officialPending ? '<div class="bookshelf-card-progress official-sync-pending">官方进度待同步</div>' : ''}
      <div class="bookshelf-card-actions">
        <button class="ghost-button" type="button" data-action="load-detail" data-book-id="${bookId}">详情</button>
        <button class="ghost-button" type="button" data-action="${isLocal ? 'remove-bookshelf' : 'add-local-bookshelf'}" data-book-id="${bookId}">${isLocal ? '移出本地书架' : '加入本地书架'}</button>
        <button class="ghost-button" type="button" data-action="cache-offline-book" data-book-id="${bookId}">${escapeHtml(offlineCacheLabel(book.book_id))}</button>
        <button class="ghost-button" type="button" data-action="cleanup-book" data-book-id="${bookId}">清理本书</button>
        <button class="ghost-button" type="button" data-action="move-official-book" data-book-id="${bookId}"${officialWriteDisabled}>移动分组</button>
        <button class="ghost-button" type="button" data-action="edit-official-metadata" data-book-id="${bookId}"${officialWriteDisabled}>编辑属性</button>
        <button class="ghost-button" type="button" data-action="toggle-official-pin" data-book-id="${bookId}"${officialWriteDisabled}>${book.is_pin ? '取消置顶' : '置顶'}</button>
        <button class="ghost-button" type="button" data-action="toggle-official-star" data-book-id="${bookId}"${officialWriteDisabled}>${book.asterisked ? '取消标记' : '标记'}</button>
        <button class="ghost-button" type="button" data-action="toggle-official-hidden" data-book-id="${bookId}"${officialWriteDisabled}>${book.has_shown === false ? '显示' : '隐藏'}</button>
        <button class="danger-button" type="button" data-action="remove-official-book" data-book-id="${bookId}"${officialWriteDisabled}>移出官方书架</button>
      </div>
    </article>
  `;
}

// 官方书架里的短剧/漫画：卡片长得跟本地一致，动作是「播放/阅读 + 取消收藏」。
function officialMediaCardMarkup(book, mediaKind) {
  const bookId = escapeHtml(book.book_id || '');
  const title = escapeHtml(book.title || '未知书名');
  const author = escapeHtml(book.author || '未知作者');
  const coverUrl = escapeHtml(book.cover_url || '');
  const kindLabel = mediaKind === 'drama' ? '短剧' : '漫画';
  const verb = mediaKind === 'drama' ? '播放' : '阅读';
  const local = (state.bookshelf || [])
    .find((item) => String(item.book_id || '') === String(book.book_id || ''));
  const lastChapter = escapeHtml(local?.last_read_chapter_title || '');
  const coverHtml = coverUrl
    ? `<img src="${coverUrl}" alt="${title} 封面" loading="lazy" decoding="async">`
    : `<div style="font-size:2rem;">${coverInitialMarkup(book.title || '未知书名')}</div>`;
  return `
    <article class="bookshelf-card official-bookshelf-card media-bookshelf-card" data-book-id="${bookId}" data-book-name="${title}" data-bookshelf-kind="official" data-media-kind="${mediaKind}">
      <button class="bookshelf-open-area" type="button" data-action="open-shelf-media" data-book-id="${bookId}" data-media-kind="${mediaKind}" data-media-item-id="${escapeHtml(local?.last_read_chapter_id || '')}" title="${verb} ${title}">
        <div class="bookshelf-card-cover">${coverHtml}</div>
        <div class="bookshelf-card-title" title="${title}">${title}</div>
      </button>
      <div class="bookshelf-card-meta">${author} · 官方收藏</div>
      <div class="bookshelf-card-flags"><span>${kindLabel}</span><span>官方</span></div>
      ${lastChapter ? `<div class="bookshelf-card-progress local-progress-line" title="${lastChapter}">看到：${lastChapter}</div>` : ''}
      <div class="bookshelf-card-actions">
        <button class="ghost-button" type="button" data-action="open-shelf-media-detail" data-book-id="${bookId}" data-media-kind="${mediaKind}">详情</button>
      </div>
    </article>
  `;
}

function observeOfficialBookshelfSentinel() {
  officialBookshelfObserver?.disconnect();
  officialBookshelfObserver = null;
  const sentinel = dom.bookshelfList?.querySelector('[data-action="load-more-official"]');
  if (!sentinel || typeof IntersectionObserver !== 'function') return;
  officialBookshelfObserver = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    officialBookshelfObserver?.disconnect();
    state.officialBookshelfVisibleCount += OFFICIAL_BOOKSHELF_PAGE_SIZE;
    renderBookshelf();
  }, { rootMargin: '240px 0px' });
  officialBookshelfObserver.observe(sentinel);
}

function renderBookshelf() {
  renderBookshelfList();
  renderBookshelfBatchBar();
  syncCurrentContinueNav();
}

function officialBookshelfGroups(items) {
  const counts = new Map();
  for (const book of items || []) {
    const name = String(book.group_name || '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

const OFFICIAL_GROUP_SORT_LABELS = {
  app: '跟随 App',
  title: '书名',
  added: '加入书架时间',
  read: '最近阅读',
  updated: '最近更新',
  duration: '本机阅读时长',
};

function officialGroupSortControlsMarkup() {
  const sort = state.officialGroupSort || { key: 'app', direction: 'asc' };
  const options = Object.entries(OFFICIAL_GROUP_SORT_LABELS).map(([key, label]) => (
    `<option value="${key}"${key === sort.key ? ' selected' : ''}>${escapeHtml(translateUiText(label))}</option>`
  )).join('');
  const isApp = sort.key === 'app';
  const directionLabel = sort.key === 'title'
    ? (sort.direction === 'asc' ? 'A→Z' : 'Z→A')
    : (sort.direction === 'asc' ? '升序' : '降序');
  const directionTitle = sort.direction === 'asc' ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序';
  return `<div class="bookshelf-group-sort" role="group" aria-label="${escapeHtml(translateUiText('分组内排序'))}">
      <label class="bookshelf-group-sort-label" for="officialGroupSortSelect">${escapeHtml(translateUiText('排序'))}</label>
      <select id="officialGroupSortSelect" data-action="change-official-group-sort" aria-label="${escapeHtml(translateUiText('分组内排序'))}">${options}</select>
      <button class="ghost-button bookshelf-group-sort-direction" type="button" data-action="toggle-official-group-sort-direction"${isApp ? ' disabled aria-disabled="true"' : ''} title="${escapeHtml(translateUiText(isApp ? '跟随 App 顺序：置顶优先，最近操作在前' : directionTitle))}">${escapeHtml(translateUiText(isApp ? '默认' : directionLabel))}</button>
    </div>`;
}

function officialBookshelfGroupWallMarkup(groups) {
  if (!groups.length) {
    return `<div class="empty-state">暂无分组。可在官方书架中使用“移动分组”创建分组。</div>`;
  }
  return `<div class="bookshelf-group-wall">` + groups.map((group) => `
    <button class="bookshelf-group-card" type="button" data-action="open-official-group" data-group-name="${escapeHtml(group.name)}">
      <div class="bookshelf-group-name">${escapeHtml(group.name)}</div>
      <div class="bookshelf-group-count">${formatNumber(group.count)} 本</div>
      <div class="bookshelf-group-hint">点击进入分组</div>
    </button>`).join('') + `</div>`;
}

function officialVideoShelfBooks(items = window.fanqieOfficial?.videoShelf?.items?.() || []) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const genreType = Number(item?.genreType ?? item?.genre_type ?? 0);
    const contentType = Number(item?.contentType ?? item?.content_type ?? 0);
    return {
      book_id: String(item?.id || '').trim(),
      title: String(item?.title || ''),
      author: '',
      cover_url: String(item?.cover || ''),
      group_name: String(item?.group || ''),
      last_operate_time: Number(item?.collectTime || 0),
      _mediaKind: genreType === 2150 || [1004, 1007].includes(contentType) ? 'manju' : 'drama',
    };
  }).filter((item) => /^\d{1,32}$/.test(item.book_id));
}

function officialBookshelfItemKind(item) {
  const genreType = Number(item?.genre_type ?? item?.genreType ?? 0);
  if (genreType === 2150) return 'manju';
  const bookType = Number(item?.book_type ?? item?.bookType);
  if ([1, 3, 4, 6, 7].includes(bookType)) return 'audiobook';
  if (bookType === 5) return 'comic';
  if (bookType === 9) return 'drama';
  if (bookType === 0) return 'novel';
  return item?._mediaKind || mediaKindOf(item?.book_id) || 'novel';
}

function officialBookshelfTypeItems(items, filter, videoItems = officialVideoShelfBooks()) {
  const kindOf = (item) => item?._mediaKind || officialBookshelfItemKind(item);
  if (filter === 'novel') return items.filter((item) => kindOf(item) === 'novel');
  if (filter === 'audiobook') return items.filter((item) => kindOf(item) === 'audiobook');
  if (filter === 'comic') return items.filter((item) => kindOf(item) === 'comic');
  if (filter === 'manju') {
    const combined = [
      ...items.filter((item) => kindOf(item) === 'manju'),
      ...videoItems.filter((item) => kindOf(item) === 'manju'),
    ];
    return [...new Map(combined.map((item) => [String(item.book_id || ''), item])).values()];
  }
  if (filter === 'drama') {
    const combined = [
      ...items.filter((item) => kindOf(item) === 'drama'),
      ...videoItems.filter((item) => kindOf(item) === 'drama'),
    ];
    return [...new Map(combined.map((item) => [String(item.book_id || ''), item])).values()];
  }
  if (filter === 'all') {
    const combined = [...items, ...videoItems];
    return [...new Map(combined.map((item) => [String(item.book_id || ''), item])).values()];
  }
  return items;
}

function renderBookshelfList() {
  if (!dom.bookshelfList) return;
  officialBookshelfObserver?.disconnect();
  officialBookshelfObserver = null;
  initializeBookshelfSource();
  const official = state.bookshelfSource === 'official';
  updateBookshelfControlsSummary();
  dom.officialBookshelfTab?.classList.toggle('active', official);
  dom.localBookshelfTab?.classList.toggle('active', !official);
  dom.officialBookshelfTab?.setAttribute('aria-selected', official ? 'true' : 'false');
  dom.localBookshelfTab?.setAttribute('aria-selected', official ? 'false' : 'true');
  dom.officialBookshelfFilters?.classList.toggle('hidden', !official);
  dom.localBookshelfFilters?.classList.toggle('hidden', official);
  dom.localBookshelfKindFilters?.classList.toggle('hidden', official);
  dom.localBookshelfKindFilters?.querySelectorAll('[data-local-kind-filter]').forEach((button) => {
    const active = button.dataset.localKindFilter === state.localBookshelfKindFilter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  dom.localBookshelfFilters?.querySelectorAll('[data-local-filter]').forEach((button) => {
    const active = button.dataset.localFilter === state.localBookshelfFilter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  dom.officialBookshelfRefreshButton?.classList.toggle('hidden', !official);
  dom.officialBookshelfRefreshButton && (dom.officialBookshelfRefreshButton.disabled = state.account?.status !== 'logged_in' || state.uiBusy);
  dom.officialBookshelfFilters?.querySelectorAll('[data-official-filter]').forEach((button) => {
    const active = button.dataset.officialFilter === state.officialBookshelfFilter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  if (!official) {
    if (dom.officialBookshelfMeta) dom.officialBookshelfMeta.textContent = '';
    if (!state.bookshelf.length) {
      setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', localBookshelfEmptyMarkup());
      return;
    }
    renderLocalBookshelfList();
    return;
  }

  const cachedOfficialItems = Array.isArray(state.officialBookshelf?.items) ? state.officialBookshelf.items : [];
  const officialSessionAvailable = state.account?.status === 'logged_in';
  if (!officialSessionAvailable && !cachedOfficialItems.length) {
    if (dom.officialBookshelfMeta) dom.officialBookshelfMeta.textContent = '';
    setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', `${mediaShelfCardsMarkup()}
      <div class="empty-state account-login-guide">
        <div>登录后可读取并管理官方书架。本地书架不会自动同步。</div>
        <button class="accent-button" type="button" data-action="account-login">登录番茄账号</button>
      </div>
    `);
    return;
  }

  let items = officialBookshelfTypeItems(
    [...cachedOfficialItems],
    state.officialBookshelfFilter,
  );
  if (state.officialBookshelfFilter === 'publish') items = items.filter((book) => Boolean(book.is_publish));
  if (state.officialBookshelfFilter === 'group') {
    const groups = officialBookshelfGroups(cachedOfficialItems);
    // Issue #355：恢复的分组可能已被改名/删除，此时回到分组墙而不是显示空列表。
    if (state.officialBookshelfGroup && !groups.some((group) => group.name === String(state.officialBookshelfGroup))) {
      state.officialBookshelfGroup = '';
      saveOfficialBookshelfView();
    }
    const selected = String(state.officialBookshelfGroup || '');
    if (!selected) {
      if (dom.officialBookshelfMeta) {
        const refreshed = formatReleaseDate(state.officialBookshelf?.last_refreshed_at || '');
        const stale = state.officialBookshelf?.stale ? ' · 当前显示离线缓存' : '';
        dom.officialBookshelfMeta.textContent = refreshed ? `上次刷新：${refreshed}${stale} · 共 ${groups.length} 个分组` : `尚未刷新官方书架${stale}`;
      }
      setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', mediaShelfCardsMarkup() + officialBookshelfGroupWallMarkup(groups));
      return;
    }
    items = items.filter((book) => String(book.group_name || '').trim() === selected);
    // Issue #398：默认保留后端给出的 App 顺序（置顶优先、最近操作在前），其余排序可切换。
    const sortGroup = window.LocalBackendViewModel?.sortOfficialGroupBooks;
    if (sortGroup) {
      items = sortGroup(items, state.officialGroupSort, {
        readingTime: state.readingTime,
        readingProgress: state.readingProgress,
      });
    }
  }
  // #461：“书架按连载状态分类”打开时，官方书架也能按连载中、已完结、断更筛选。
  const statusItems = items.filter((book) => !book._mediaKind);
  const mediaItems = items.filter((book) => Boolean(book._mediaKind));
  const statusBar = localBookshelfStatusBarMarkup(statusItems, 'official');
  const statusUnfiltered = statusItems.length;
  items = [...filterBookshelfByStatus(statusItems, 'official'), ...mediaItems];
  if (dom.officialBookshelfMeta) {
    const refreshed = formatReleaseDate(state.officialBookshelf?.last_refreshed_at || '');
    const stale = state.officialBookshelf?.stale ? ' · 当前显示离线缓存' : '';
    const total = state.officialBookshelfFilter === 'group' || state.officialBookshelfFilter === 'publish'
      ? cachedOfficialItems.length
      : officialBookshelfTypeItems(cachedOfficialItems, state.officialBookshelfFilter).length;
    const limitHint = total >= 2000 ? ' · 已达 2000 本显示上限附近，如数量不符请重新刷新或导出 bookid 核对' : '';
    dom.officialBookshelfMeta.textContent = refreshed ? `上次刷新：${refreshed}${stale} · 共 ${formatNumber(total)} 本${limitHint}` : `尚未刷新官方书架${stale}`;
  }
  if (!items.length && statusUnfiltered) {
    // 只是选中的连载状态里没有书：留着筛选条，方便切回别的类。
    const groupBack = state.officialBookshelfFilter === 'group' && state.officialBookshelfGroup
      ? `<div class="bookshelf-group-header"><button class="ghost-button" type="button" data-action="close-official-group">← 返回全部分组</button><span class="bookshelf-group-title">${escapeHtml(state.officialBookshelfGroup)}</span>${officialGroupSortControlsMarkup()}</div>`
      : '';
    setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', `${mediaShelfCardsMarkup()}${groupBack}${statusBar}<div class="empty-state">${escapeHtml(translateUiText('这一类里还没有书。'))}</div>`);
    return;
  }
  if (!items.length) {
    const message = state.officialBookshelfFilter === 'all' ? '官方书架为空。' : '当前分类没有书籍。';
    const offlineNotice = officialSessionAvailable ? '' : `
      <div class="empty-state account-login-guide">
        <div>官方会话需要重新登录。以下为上次成功取得的离线缓存。</div>
        <button class="accent-button" type="button" data-action="account-login">登录番茄账号</button>
      </div>
    `;
    setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', `${mediaShelfCardsMarkup()}${offlineNotice}<div class="empty-state">${message}</div>`);
    return;
  }
  const visibleCount = Math.max(OFFICIAL_BOOKSHELF_PAGE_SIZE, state.officialBookshelfVisibleCount || 0);
  const page = window.LocalBackendViewModel?.paginateItems?.(
    items,
    visibleCount,
    OFFICIAL_BOOKSHELF_PAGE_SIZE,
  ) || {
    visibleItems: items.slice(0, visibleCount),
    remaining: Math.max(0, items.length - visibleCount),
  };
  const { visibleItems, remaining } = page;
  const offlineNotice = officialSessionAvailable ? '' : `
    <div class="empty-state account-login-guide">
      <div>官方会话需要重新登录。以下为上次成功取得的离线缓存。</div>
      <button class="accent-button" type="button" data-action="account-login">登录番茄账号</button>
    </div>
  `;
  const groupHeader = state.officialBookshelfFilter === 'group' && state.officialBookshelfGroup
    ? `<div class="bookshelf-group-header"><button class="ghost-button" type="button" data-action="close-official-group">← 返回全部分组</button><span class="bookshelf-group-title">${escapeHtml(state.officialBookshelfGroup)} · ${formatNumber(items.length)} 本</span>${officialGroupSortControlsMarkup()}</div>`
    : '';
  const markup = offlineNotice + groupHeader + statusBar + visibleItems.map((book) => (
    book._mediaKind ? officialMediaCardMarkup(book, book._mediaKind) : officialBookshelfCardMarkup(book)
  )).join('')
    + (remaining ? `<button class="ghost-button official-bookshelf-more" type="button" data-action="load-more-official">加载更多（剩余 ${formatNumber(remaining)} 本）</button>` : '');
  setHtmlIfChanged(dom.bookshelfList, 'bookshelfList', mediaShelfCardsMarkup() + markup);
  observeOfficialBookshelfSentinel();
}

function coverMarkup(coverUrl, title) {
  if (coverUrl) {
    return `<img src="${escapeHtml(coverUrl)}" alt="${escapeHtml(title)} 封面" loading="lazy" decoding="async">`;
  }
  return `<div class="cover-fallback">${escapeHtml(String(title || '书').trim().slice(0, 1) || '书')}</div>`;
}

// 分类发现（issue #484）：官方小说分类页。男生 / 女生两个频道，选一个分类，再按完结状态、
// 字数筛选（官方的排序参数上游不认，没接）；书单走 discover 命令的 category，按 offset 一直往下翻，
// 复用搜索结果的卡片、详情和「加载更多」（state.searchPaging.category）。
const NOVEL_CATEGORY_FILTER_ROWS = [
  { key: 'status', label: '状态', options: [['', '不限'], ['creation_status_end', '已完结'], ['creation_status_loading', '连载中'], ['creation_status_3day_update', '3日内更新']] },
  { key: 'words', label: '字数', options: [['', '不限'], ['word_num_gte300', '300万字以上'], ['word_num_gte100', '100万字以上'], ['word_num_50_100', '50-100万字'], ['word_num_under50', '50万字以下'], ['word_num_lte20', '20万字以下']] },
];
const NOVEL_CATEGORY_PREFS_KEY = 'fanqie.novelCategoryPrefs';
const NOVEL_CATEGORY_TABS = [{ tab: 1, name: '男生' }, { tab: 0, name: '女生' }];

function novelCategoryOptionValid(key, value) {
  const row = NOVEL_CATEGORY_FILTER_ROWS.find((item) => item.key === key);
  return Boolean(row && row.options.some(([id]) => id === value));
}

/** 上次的频道、分类和筛选条件（记在本机），下次打开分类发现时照旧。 */
function loadNovelCategoryPrefs() {
  const prefs = { tab: 1, category: null, status: '', words: '' };
  try {
    const saved = JSON.parse(localStorage.getItem(NOVEL_CATEGORY_PREFS_KEY) || '{}') || {};
    if (NOVEL_CATEGORY_TABS.some((item) => item.tab === saved.tab)) prefs.tab = saved.tab;
    const id = String(saved.category?.id || '');
    if (/^\d{1,24}$/.test(id)) prefs.category = { id, name: String(saved.category?.name || '').slice(0, 40) };
    for (const key of ['status', 'words']) {
      if (typeof saved[key] === 'string' && novelCategoryOptionValid(key, saved[key])) prefs[key] = saved[key];
    }
  } catch (_) {
    // 读不到就用默认值。
  }
  return prefs;
}

function saveNovelCategoryPrefs() {
  const { tab, category, status, words } = state.discoverCategory;
  try {
    localStorage.setItem(NOVEL_CATEGORY_PREFS_KEY, JSON.stringify({ tab, category, status, words }));
  } catch (_) {
    // 存不下不影响使用。
  }
}

function discoverCategoryReset() {
  if (state.discoverCategory && 'groupsByTab' in state.discoverCategory) return;
  state.discoverCategory = {
    open: false,
    loading: false,
    error: '',
    expanded: false,
    filtersExpanded: false,
    groupsByTab: {},
    ...loadNovelCategoryPrefs(),
  };
}

/** 发给 discover 命令的分类书单请求；没选分类时返回 null。 */
function novelCategoryRequest() {
  const { tab, category, status, words } = state.discoverCategory;
  if (!category?.id) return null;
  return {
    kind: 'category',
    tab,
    category_ids: [category.id],
    filters: [status, words].filter(Boolean),
  };
}

/** 书单标题：分类名加上选了的筛选条件，例如「穿越 · 已完结 · 100万字以上」。 */
function novelCategoryTitle() {
  const { category } = state.discoverCategory;
  if (!category?.name) return '分类书单';
  const parts = [category.name];
  for (const row of NOVEL_CATEGORY_FILTER_ROWS) {
    const value = state.discoverCategory[row.key];
    if (!value) continue;
    const option = row.options.find(([id]) => id === value);
    if (option) parts.push(option[1]);
  }
  return parts.join(' · ');
}

function novelCategoryFilterSummaryText(view = state.discoverCategory) {
  const selected = NOVEL_CATEGORY_FILTER_ROWS.map((row) => {
    const value = view[row.key] || '';
    if (!value) return '';
    const option = row.options.find(([id]) => id === value);
    return option ? `${row.label}：${option[1]}` : '';
  }).filter(Boolean);
  return selected.length ? selected.join(' · ') : '不限';
}

function novelCategoryChip(label, attrs, active) {
  return `<button class="discover-chip small${active ? ' active' : ''}" type="button" aria-pressed="${active ? 'true' : 'false'}" ${attrs}>${escapeHtml(label)}</button>`;
}

function renderDiscoverCategory() {
  discoverCategoryReset();
  const panel = dom.discoverCategoryPanel;
  if (!panel) return;
  const view = state.discoverCategory;
  panel.classList.toggle('hidden', !view.open);
  dom.discoverCategoryButton?.setAttribute('aria-expanded', view.open ? 'true' : 'false');
  if (!view.open) return;
  const tabs = `<div class="discover-chip-row novel-category-tabs" role="group" aria-label="频道">${NOVEL_CATEGORY_TABS.map((item) => novelCategoryChip(item.name, `data-novel-category-tab="${item.tab}"`, item.tab === view.tab)).join('')}</div>`;
  const groups = view.groupsByTab[view.tab] || [];
  let categories;
  if (view.loading && !groups.length) {
    categories = loadingStateMarkup('正在加载分类...');
  } else if (!groups.length) {
    categories = `<div class="empty-state search-empty-state"><div>${escapeHtml(view.error || '暂无分类数据，可重试。')}</div><button class="ghost-button" type="button" data-novel-category-action="retry">重试</button></div>`;
  } else {
    const shown = view.expanded ? groups : groups.slice(0, 1);
    categories = shown.map((group) => `
      <div class="novel-category-row">
        <span class="novel-category-label">${escapeHtml(group.name)}</span>
        <div class="discover-chip-row categories" role="group" aria-label="${escapeHtml(group.name)}">${(group.items || []).map((item) => novelCategoryChip(item.name, `data-novel-category-id="${escapeHtml(item.id)}" data-novel-category-name="${escapeHtml(item.name)}"`, item.id === view.category?.id)).join('')}</div>
      </div>`).join('')
      + (groups.length > 1 ? `<button class="discover-chip small more" type="button" data-novel-category-action="toggle-groups" aria-expanded="${view.expanded ? 'true' : 'false'}">${view.expanded ? '收起分类' : '更多分类'}</button>` : '');
  }
  const filterRows = NOVEL_CATEGORY_FILTER_ROWS.map((row) => `
    <div class="novel-category-row">
      <span class="novel-category-label">${escapeHtml(row.label)}</span>
      <div class="discover-chip-row categories" role="group" aria-label="${escapeHtml(row.label)}">${row.options.map(([id, label]) => novelCategoryChip(label, `data-novel-category-filter="${row.key}" data-value="${escapeHtml(id)}"`, (view[row.key] || '') === id)).join('')}</div>
    </div>`).join('');
  const filters = `<details class="novel-category-filters"${view.filtersExpanded ? ' open' : ''}>
    <summary><span class="novel-category-filters-title">筛选条件</span><span class="novel-category-filters-summary">${escapeHtml(novelCategoryFilterSummaryText(view))}</span><span class="novel-category-filter-chevron" aria-hidden="true">⌄</span></summary>
    <div class="novel-category-filter-options">${filterRows}</div>
  </details>`;
  const hint = groups.length && !view.category?.id ? '<div class="field-hint">选一个分类查看书单，可以只看已完结的书。</div>' : '';
  setHtmlIfChanged(panel, 'discoverCategory', `<div class="novel-category">${tabs}${categories}${filters}${hint}</div>`);
}

async function loadNovelCategories({ refresh = false } = {}) {
  discoverCategoryReset();
  const tab = state.discoverCategory.tab;
  if (!refresh && state.discoverCategory.groupsByTab[tab]?.length) return;
  state.discoverCategory.loading = true;
  state.discoverCategory.error = '';
  renderDiscoverCategory();
  try {
    const payload = await api('discover', { kind: 'categories', tab, refresh });
    const groups = (Array.isArray(payload?.groups) ? payload.groups : [])
      .map((group) => ({
        name: String(group?.name || ''),
        items: (Array.isArray(group?.items) ? group.items : [])
          .map((item) => ({ id: String(item?.id || ''), name: String(item?.name || '') }))
          .filter((item) => /^\d{1,24}$/.test(item.id) && item.name),
      }))
      .filter((group) => group.name && group.items.length);
    state.discoverCategory.groupsByTab[tab] = groups;
    if (!groups.length) state.discoverCategory.error = '暂无分类数据，可重试。';
  } catch (error) {
    state.discoverCategory.error = userErrorText(error, '分类加载失败，请稍后重试');
  } finally {
    state.discoverCategory.loading = false;
    renderDiscoverCategory();
  }
}

async function toggleDiscoverCategory() {
  discoverCategoryReset();
  state.discoverCategory.open = !state.discoverCategory.open;
  renderDiscoverCategory();
  if (!state.discoverCategory.open) return;
  await loadNovelCategories();
  // 上次选过分类、这次结果区又空着时，直接按上次的条件出书单。
  if (state.discoverCategory.category?.id && !state.searchResults.length && state.searchStatus !== 'loading') {
    void openDiscoverCategory();
  }
}

function handleDiscoverCategoryClick(event) {
  discoverCategoryReset();
  const view = state.discoverCategory;
  const tabButton = event.target.closest('[data-novel-category-tab]');
  if (tabButton) {
    const tab = Number(tabButton.dataset.novelCategoryTab);
    if (tab === view.tab || !NOVEL_CATEGORY_TABS.some((item) => item.tab === tab)) return;
    // 分类 ID 分频道，换频道后原来选的分类不再适用。
    view.tab = tab;
    view.category = null;
    saveNovelCategoryPrefs();
    renderDiscoverCategory();
    void loadNovelCategories();
    return;
  }
  const action = event.target.closest('[data-novel-category-action]')?.dataset.novelCategoryAction;
  if (action === 'toggle-groups') {
    view.expanded = !view.expanded;
    renderDiscoverCategory();
    return;
  }
  if (action === 'retry') {
    void loadNovelCategories({ refresh: true });
    return;
  }
  const categoryButton = event.target.closest('[data-novel-category-id]');
  if (categoryButton) {
    view.category = { id: categoryButton.dataset.novelCategoryId, name: categoryButton.dataset.novelCategoryName || categoryButton.textContent.trim() };
    saveNovelCategoryPrefs();
    renderDiscoverCategory();
    void openDiscoverCategory();
    return;
  }
  const filterButton = event.target.closest('[data-novel-category-filter]');
  if (filterButton) {
    const key = filterButton.dataset.novelCategoryFilter;
    const value = filterButton.dataset.value || '';
    if (!novelCategoryOptionValid(key, value) || view[key] === value) return;
    view.filtersExpanded = Boolean(dom.discoverCategoryPanel?.querySelector('.novel-category-filters')?.open);
    view[key] = value;
    saveNovelCategoryPrefs();
    renderDiscoverCategory();
    if (view.category?.id) void openDiscoverCategory();
  }
}

let searchPagingToken = 0;
let searchMoreObserver = null;

function resetSearchPaging() {
  searchPagingToken += 1;
  state.searchHasMore = false;
  state.searchLoadingMore = false;
  state.searchStatus = 'idle';
  state.searchError = '';
  state.searchPaging = { keyword: '', nextOffset: 0, searchId: '', token: searchPagingToken };
  state.authorSearch = { active: false, status: 'idle', keyword: '', authors: [], error: '', author: null };
}

function applySearchPaging(keyword, payload) {
  const nextOffset = Number(payload?.next_offset) || 0;
  state.searchHasMore = Boolean(payload?.has_more) && nextOffset > 0;
  state.searchPaging = {
    ...state.searchPaging,
    keyword,
    nextOffset,
    searchId: String(payload?.search_id || state.searchPaging.searchId || ''),
  };
}

function searchMetaText() {
  const count = state.searchResults.length;
  if (state.searchPaging.category) {
    const title = state.searchPaging.categoryTitle || '分类书单';
    return state.searchHasMore ? `${title} · 已显示 ${count} 本，滑到底部加载更多` : `${title} · 共 ${count} 本`;
  }
  return state.searchHasMore ? `已显示 ${count} 条结果，滑到底部加载更多` : `共找到 ${count} 条结果`;
}

/** 「加载更多」：接着上一页的 offset / search_id 拿下一页，按书号去重后接在后面。 */
async function loadMoreSearchResults() {
  if (!state.searchHasMore || state.searchLoadingMore) return;
  const { keyword, nextOffset, searchId, token, category } = state.searchPaging;
  if ((!keyword && !category) || !nextOffset) return;
  state.searchLoadingMore = true;
  renderSearchResults();
  try {
    // 分类书单（issue #484）和关键词搜索共用这套翻页，只是取下一页的命令不同。
    const payload = category
      ? await api('discover', { ...category, offset: nextOffset })
      : await api('search', { q: keyword, offset: nextOffset, search_id: searchId });
    if (token !== state.searchPaging.token) return;
    const items = (category ? (payload.books || []).map(authorBookToSearchResult) : payload.items) || [];
    const seen = new Set(state.searchResults.map((book) => String(book.book_id || '')));
    const fresh = items.filter((book) => {
      const id = String(book.book_id || '');
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    state.searchResults = state.searchResults.concat(fresh);
    applySearchPaging(keyword, payload);
    // 上游偶尔整页都是重复的书：还说有下一页就照常留着按钮，一页新书都没有就收手。
    if (!fresh.length && !items.length) state.searchHasMore = false;
    renderSearchMeta(searchMetaText());
    discoverSearchActive(true);
  } catch (error) {
    if (token !== state.searchPaging.token) return;
    // 失败后不再自动触发，免得滑到底部时反复报错；点按钮还能重试。
    state.searchPaging.autoPaused = true;
    showErrorToast(error, '加载更多失败，请稍后重试');
  } finally {
    if (token === state.searchPaging.token) {
      state.searchLoadingMore = false;
      renderSearchResults();
    }
  }
}

function searchMoreMarkup() {
  if (!state.searchHasMore) return '';
  return state.searchLoadingMore
    ? '<div class="search-load-more"><button class="ghost-button" type="button" disabled><span class="inline-spinner" aria-hidden="true"></span>正在加载更多...</button></div>'
    : '<div class="search-load-more"><button class="ghost-button" type="button" data-page-action="search-load-more">加载更多</button></div>';
}

function observeSearchMoreSentinel() {
  searchMoreObserver?.disconnect();
  searchMoreObserver = null;
  const sentinel = dom.searchResults?.querySelector('[data-page-action="search-load-more"]');
  if (!sentinel || state.searchPaging.autoPaused || typeof IntersectionObserver !== 'function') return;
  searchMoreObserver = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    searchMoreObserver?.disconnect();
    searchMoreObserver = null;
    void loadMoreSearchResults();
  }, { rootMargin: '240px 0px' });
  searchMoreObserver.observe(sentinel);
}

/** 按当前选的分类和筛选条件出第一页书单，结果放进搜索结果区，往下滑接着翻页。 */
async function openDiscoverCategory() {
  discoverCategoryReset();
  const request = novelCategoryRequest();
  if (!request) return;
  setDiscoverPane('search');
  state.currentDetail = null;
  state.selectedBookId = '';
  state.loadingBookId = '';
  state.searchResults = [];
  resetSearchPaging();
  discoverModule()?.controller?.resetScoreFilter();
  const token = state.searchPaging.token;
  state.searchPaging.category = request;
  state.searchPaging.categoryTitle = novelCategoryTitle();
  state.searchStatus = 'loading';
  discoverSearchActive(true);
  renderSearchResults();
  renderSearchMeta('正在加载分类书单...');
  try {
    const payload = await api('discover', { ...request, offset: 0 });
    if (token !== state.searchPaging.token) return;
    state.searchStatus = 'idle';
    // 发现页的书卡字段（word_number / read_count）换成搜索结果卡片用的字段。
    state.searchResults = (Array.isArray(payload?.books) ? payload.books : []).map(authorBookToSearchResult);
    applySearchPaging('', payload);
    discoverSearchActive(true);
    renderSearchResults();
    renderSearchMeta(searchMetaText());
  } catch (error) {
    if (token !== state.searchPaging.token) return;
    state.searchStatus = 'error';
    state.searchError = userErrorText(error, '分类书单加载失败，请稍后重试');
    renderSearchResults();
    renderSearchMeta('分类书单加载失败');
  }
}

function renderSearchResults() {
  dom.searchResults.classList.toggle('interaction-locked', Boolean(state.detailLoading));
  dom.searchResults.setAttribute('aria-busy', state.detailLoading ? 'true' : 'false');

  const discover = discoverModule();
  if (state.authorSearch.active) {
    discover?.controller?.updateResultCount(0);
    setHtmlIfChanged(dom.searchResults, 'searchResults', authorSearchMarkup());
    return;
  }
  discover?.controller?.updateResultCount(state.searchResults.length);
  if (state.searchStatus === 'loading' && !state.searchResults.length) {
    setHtmlIfChanged(dom.searchResults, 'searchResults', searchLoadingMarkup());
    return;
  }
  if (state.searchStatus === 'error' && !state.searchResults.length) {
    setHtmlIfChanged(dom.searchResults, 'searchResults', searchErrorMarkup());
    return;
  }
  if (!state.searchResults.length && state.searchPaging.category) {
    setHtmlIfChanged(dom.searchResults, 'searchResults', '<div class="empty-state search-empty-state"><div>这个分类下没有符合条件的书。</div><div class="field-hint">换个分类或放宽筛选条件试试。</div></div>');
    return;
  }
  if (!state.searchResults.length) {
    // 默认小说页没在搜索时显示小说推荐（#419），和短剧、漫画一样。
    if (novelRecommendIdle()) {
      renderNovelRecommend();
      return;
    }
    // 没在搜索时这里留空，让位给发现页首页（discover.js）。
    const idle = discover?.controller && !String(dom.searchKeywordInput?.value || '').trim();
    // 官方 App 搜不到时会提示换个关键词；我们还能直接用链接或书籍 ID 打开。
    setHtmlIfChanged(dom.searchResults, 'searchResults', idle ? '' : `<div class="empty-state search-empty-state"><div>没有找到相关的书。</div><div class="field-hint">换个关键词试试，或者粘贴书的分享链接、书籍 ID 直接打开。</div></div>`);
    return;
  }
  const minScore = discover?.controller?.minScore || 0;
  const visibleResults = discover ? discover.filterBooksByScore(state.searchResults, minScore) : state.searchResults;
  if (!visibleResults.length) {
    setHtmlIfChanged(dom.searchResults, 'searchResults', discover.pageStateMarkup('empty', {
      message: `当前结果里没有${discover.scoreFilterLabel(minScore)}的书`,
      action: 'clear-score-filter',
      actionLabel: '显示全部',
    }, escapeHtml) + searchMoreMarkup());
    return;
  }

  const markup = visibleResults.map((book) => searchResultCardMarkup(book)).join('');
  setHtmlIfChanged(dom.searchResults, 'searchResults', markup + searchMoreMarkup());
  observeSearchMoreSentinel();
}

// ---- #477 搜作者 ----
// 搜作者走 author_search：先列出同名的作者，点开一位再用作者主页（discover 的 author）列出
// 全部作品。作品就放进 state.searchResults，卡片、点开详情、下载都和普通搜索结果一样。
// 不依赖「发现页与搜索增强」，默认的小说页也能用。

function applySearchMode(mode, { persist = true } = {}) {
  state.searchMode = mode === 'author' ? 'author' : 'book';
  if (persist) {
    try { localStorage.setItem('searchMode', state.searchMode); } catch (_) { /* 存储不可用时只在本次生效 */ }
  }
  dom.searchModeToggle?.querySelectorAll('[data-search-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.searchMode === state.searchMode ? 'true' : 'false');
  });
  if (dom.searchKeywordInput) {
    const label = state.searchMode === 'author' ? '作者名' : '书名、作者、链接或编号';
    dom.searchKeywordInput.setAttribute('placeholder', label);
    dom.searchKeywordInput.setAttribute('aria-label', state.searchMode === 'author' ? '作者名' : '关键词、链接或书籍编号');
  }
  dom.searchForm?.classList.toggle('author-mode', state.searchMode === 'author');
}

function authorSearchKey(author) {
  if (!author) return '';
  return author.user_id ? `u:${author.user_id}` : (author.author_id ? `a:${author.author_id}` : '');
}

function authorSearchSummary(author) {
  const summary = String(author?.summary || '').trim();
  if (summary) return summary;
  const books = Array.isArray(author?.books) ? author.books.filter(Boolean) : [];
  return books.length ? `作品：${books.map((title) => `《${title}》`).join('')}` : '';
}

function authorAvatarMarkup(author, name) {
  if (author?.avatar) {
    return `<img class="author-result-avatar" src="${escapeHtml(author.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
  }
  const initial = Array.from(String(name || '').trim())[0] || '';
  return `<span class="author-result-avatar placeholder" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

function authorSearchCardMarkup(author) {
  const name = String(author?.name || '').trim();
  const summary = authorSearchSummary(author);
  const title = String(author?.title || '').trim();
  const description = String(author?.description || '').trim();
  return `
    <article class="result-card author-result-card" data-author-key="${escapeHtml(authorSearchKey(author))}" tabindex="0" role="button">
      ${authorAvatarMarkup(author, name)}
      <div class="author-result-body">
        <div class="result-title">${escapeHtml(name)}${title ? ` <span class="author-result-badge">${escapeHtml(title)}</span>` : ''}</div>
        ${summary ? `<div class="result-meta">${escapeHtml(summary)}</div>` : ''}
        ${description ? `<div class="result-summary">${escapeHtml(description)}</div>` : ''}
      </div>
    </article>
  `;
}

function authorSearchStateMarkup(kind, message, action = '') {
  const discover = discoverModule();
  if (discover) return discover.pageStateMarkup(kind, { count: 3, message, action }, escapeHtml);
  if (kind === 'loading') {
    return `<div class="empty-state search-empty-state" aria-busy="true"><span class="inline-spinner" aria-hidden="true"></span>${escapeHtml(message)}</div>`;
  }
  const button = action ? `<button class="ghost-button" type="button" data-page-action="${escapeHtml(action)}">重试</button>` : '';
  return `<div class="empty-state search-empty-state"><div>${escapeHtml(message)}</div>${button}</div>`;
}

function authorWorksMarkup() {
  const search = state.authorSearch;
  const author = search.author;
  const back = search.authors.length > 1
    ? '<button class="ghost-button author-works-back" type="button" data-page-action="author-back">返回作者列表</button>'
    : '';
  if (author.status === 'loading') {
    return `<div class="author-works-head">${back}</div>${authorSearchStateMarkup('loading', '正在加载作者主页')}`;
  }
  if (author.status === 'error') {
    return `<div class="author-works-head">${back}</div>${authorSearchStateMarkup('error', author.error || '作者主页加载失败', 'author-retry')}`;
  }
  const data = author.data || {};
  const name = String(data.name || author.name || '').trim();
  const books = state.searchResults;
  const total = Number(data.book_count) || books.length;
  const formatCount = novelRecommendModule()?.formatCount;
  const fans = formatCount ? formatCount(data.fans) : String(Number(data.fans) || 0);
  const partial = data.complete === false && books.length < total
    ? `<div class="author-works-note">这里查到其中 ${books.length} 部，其余的可以直接搜书名</div>`
    : '';
  const head = `
    <div class="author-works-head">
      ${back}
      <div class="author-works-profile">
        ${authorAvatarMarkup(data, name)}
        <div>
          <div class="result-title">${escapeHtml(name)}</div>
          <div class="result-meta">${escapeHtml(`粉丝 ${fans} · 作品 ${total}`)}</div>
        </div>
      </div>
      ${data.description ? `<div class="result-summary author-works-desc">${escapeHtml(data.description)}</div>` : ''}
      ${partial}
    </div>
  `;
  if (!books.length) return head + authorSearchStateMarkup('empty', '暂时没有查到这位作者的公开作品');
  return head + books.map(searchResultCardMarkup).join('');
}

function authorSearchMarkup() {
  const search = state.authorSearch;
  if (search.author) return authorWorksMarkup();
  if (search.status === 'loading') return authorSearchStateMarkup('loading', '正在搜索作者');
  if (search.status === 'error') return authorSearchStateMarkup('error', search.error || '作者搜索失败，请稍后重试', 'retry-search');
  if (!search.authors.length) return authorSearchStateMarkup('empty', '没有找到这位作者，换个写法或切到「搜书」试试');
  return search.authors.map(authorSearchCardMarkup).join('');
}

function authorBookToSearchResult(book) {
  return {
    ...book,
    word_count: book.word_count ?? book.word_number,
    read_count_text: book.read_count_text || book.read_count || '',
  };
}

async function handleAuthorSearch(text) {
  setDiscoverPane('search');
  state.currentDetail = null;
  state.selectedBookId = '';
  state.loadingBookId = '';
  state.searchResults = [];
  resetSearchPaging();
  discoverModule()?.controller?.resetScoreFilter();
  const token = searchPagingToken;
  state.authorSearch = { active: true, status: 'loading', keyword: text, authors: [], error: '', author: null };
  discoverSearchActive(true);
  renderSearchResults();
  renderSearchMeta('正在搜索作者...');
  try {
    const payload = await api('author_search', { q: text });
    if (token !== searchPagingToken) return;
    const authors = Array.isArray(payload?.items) ? payload.items.filter((item) => authorSearchKey(item)) : [];
    state.authorSearch = { ...state.authorSearch, status: 'ready', authors };
    // 只有一位、或者有一位名字完全一样时，直接打开他的作品，少点一次。
    const wanted = text.toLowerCase();
    const exact = authors.filter((author) => String(author.name || '').trim().toLowerCase() === wanted);
    const only = authors.length === 1 ? authors[0] : (exact.length === 1 ? exact[0] : null);
    if (only) {
      await openAuthorWorks(only);
      return;
    }
    renderSearchResults();
    renderSearchMeta(authors.length ? `找到 ${authors.length} 位作者` : '没有找到这位作者');
  } catch (error) {
    if (token !== searchPagingToken) return;
    state.authorSearch = { ...state.authorSearch, status: 'error', error: userErrorText(error, '作者搜索失败，请稍后重试') };
    renderSearchResults();
    renderSearchMeta('作者搜索失败');
  }
}

async function openAuthorWorks(author) {
  const key = authorSearchKey(author);
  if (!key || !state.authorSearch.active) return;
  const token = searchPagingToken;
  const name = String(author.name || '').trim();
  state.searchResults = [];
  state.authorSearch = { ...state.authorSearch, author: { key, name, source: author, status: 'loading', data: null, error: '' } };
  renderSearchResults();
  renderSearchMeta('正在加载作者主页...');
  const request = author.user_id ? { kind: 'author', user_id: author.user_id } : { kind: 'author', author_id: author.author_id };
  try {
    const data = await api('discover', request);
    if (token !== searchPagingToken || state.authorSearch.author?.key !== key) return;
    const books = (Array.isArray(data?.books) ? data.books : [])
      .filter((book) => book && book.book_id)
      .map(authorBookToSearchResult);
    state.searchResults = books;
    state.authorSearch = { ...state.authorSearch, author: { ...state.authorSearch.author, status: 'ready', data } };
    renderSearchResults();
    renderSearchMeta(`${String(data?.name || name).trim()} · ${books.length} 部作品`);
  } catch (error) {
    if (token !== searchPagingToken || state.authorSearch.author?.key !== key) return;
    state.authorSearch = { ...state.authorSearch, author: { ...state.authorSearch.author, status: 'error', error: userErrorText(error, '作者主页加载失败') } };
    renderSearchResults();
    renderSearchMeta('作者主页加载失败');
  }
}

function backToAuthorList() {
  state.searchResults = [];
  state.selectedBookId = '';
  state.authorSearch = { ...state.authorSearch, author: null };
  renderSearchResults();
  renderSearchMeta(`找到 ${state.authorSearch.authors.length} 位作者`);
}

function findAuthorSearchItem(key) {
  return state.authorSearch.authors.find((author) => authorSearchKey(author) === key)
    || (state.authorSearch.author?.key === key ? state.authorSearch.author.source : null);
}

function searchLoadingMarkup() {
  const discover = discoverModule();
  if (discover) return discover.pageStateMarkup('loading', { count: 4, message: '正在搜索' }, escapeHtml);
  return '<div class="empty-state search-empty-state" aria-busy="true"><span class="inline-spinner" aria-hidden="true"></span>正在搜索...</div>';
}

function searchErrorMarkup() {
  const message = state.searchError || '搜索失败，请稍后重试';
  const discover = discoverModule();
  if (discover) return discover.pageStateMarkup('error', { message, action: 'retry-search' }, escapeHtml);
  return `<div class="empty-state search-empty-state"><div>${escapeHtml(message)}</div><button class="ghost-button" type="button" data-page-action="retry-search">重试</button></div>`;
}

function searchResultCardMarkup(sourceBook) {
    const book = titleDisplayBook(sourceBook);
    const isActive = state.selectedBookId === book.book_id;
    const isLoading = state.detailLoading && state.loadingBookId === book.book_id;
    const statusMarkup = isLoading
      ? '<span class="inline-spinner" aria-hidden="true"></span>载入中'
      : escapeHtml(book.status || '未知');

    return `
    <article class="result-card ${isActive ? 'active' : ''} ${isLoading ? 'loading' : ''}" data-book-id="${escapeHtml(book.book_id)}" tabindex="0">
      <div class="result-cover">${coverMarkup(book.cover_url, book.book_name)}</div>
      <div>
        <div>
          <div class="result-title">${escapeHtml(book.book_name)}${fanqieOriginalBadgeMarkup(book)}</div>
          ${titleVariantsMarkup(book, { compact: true })}
          ${bookFactsMarkup(book, { className: 'result-meta' })}
          ${bookPopularityMarkup(book, { className: 'result-popularity' })}
        </div>
        <div class="result-summary">${escapeHtml(book.abstract || '点击查看详情')}</div>
      </div>
      <div class="status-pill ${isLoading ? 'info loading-pill' : book.status === '已完结' ? 'success' : 'info'}">${statusMarkup}</div>
    </article>
  `;
}

// ---- 小说推荐（#419）----
// 只在默认小说页（没开「发现页与搜索增强」，那边有自己的发现首页）、没输入关键词、
// 也没有搜索 / 分类结果时显示。推荐卡片就渲染在 #searchResults 里，滚动方式跟
// 搜索结果完全一样：电脑上列表自己滚，手机上随整页滚（见 424badb）。
// 推荐的渲染函数也在 discover.js 里，但 discoverModule() 只在开了增强时才返回它，
// 所以这里直接取模块本身。
function novelRecommendModule() {
  return window.FanqieDiscover || null;
}

function novelRecommendIdle() {
  if (discoverEnhancedEnabled() || !novelRecommendModule()?.novelRecommendMarkup) return false;
  if (state.searchResults.length) return false;
  return !String(dom.searchKeywordInput?.value || '').trim();
}

function novelRecommendOwner() {
  if (state.account?.status !== 'logged_in') return '';
  const user = state.account?.user || {};
  return String(user.id || user.user_id || user.name || 'account');
}

function renderNovelRecommend() {
  const discover = novelRecommendModule();
  const owner = novelRecommendOwner();
  // 登录或退出番茄账号后，推荐来源变了，重新取。
  if (!state.novelRecommend || state.novelRecommend.owner !== owner) {
    state.novelRecommend = discover.novelRecommendInitial(owner);
  }
  setHtmlIfChanged(dom.searchResults, 'searchResults', discover.novelRecommendMarkup(state.novelRecommend, {
    escape: escapeHtml,
    card: searchResultCardMarkup,
    loggedIn: Boolean(owner),
  }));
  if (state.novelRecommend.status === 'idle') void loadNovelRecommend();
}

let novelRecommendRequestSeq = 0;
async function loadNovelRecommend({ refresh = false, more = false } = {}) {
  const discover = novelRecommendModule();
  const current = state.novelRecommend;
  if (!discover || !current || current.status === 'loading' || current.loadingMore) return;
  if (more && !current.hasMore && !current.error) return;
  const owner = current.owner;
  const seq = ++novelRecommendRequestSeq;
  const request = discover.novelRecommendRequest(current, { refresh, more });
  state.novelRecommend = more
    ? { ...current, loadingMore: true, error: '' }
    : { ...discover.novelRecommendInitial(owner), status: 'loading' };
  if (novelRecommendIdle()) renderNovelRecommend();
  try {
    const response = await api('novel_recommend', request);
    if (seq !== novelRecommendRequestSeq || state.novelRecommend?.owner !== owner) return;
    state.novelRecommend = discover.applyNovelRecommend(state.novelRecommend, response, { more });
  } catch (error) {
    if (seq !== novelRecommendRequestSeq || state.novelRecommend?.owner !== owner) return;
    const message = String(error?.message || error || '请稍后重试');
    state.novelRecommend = more
      ? { ...state.novelRecommend, loadingMore: false, error: message }
      : { ...state.novelRecommend, status: 'error', error: message };
  }
  if (novelRecommendIdle()) renderNovelRecommend();
}

// 参考官方 App 的搜索结果：作者 · 分类 · 字数，下面一行是评分和在读人数。
// 每一段单独一个元素，界面翻译才能逐段匹配（「23.0 万字」「评分 9.2」等）。
function bookMetaPartsMarkup(parts, className) {
  const items = parts.filter(Boolean);
  if (!items.length) return '';
  const body = items
    .map((part) => `<span class="book-meta-part">${escapeHtml(part)}</span>`)
    .join('<span class="book-meta-sep" aria-hidden="true"> · </span>');
  return `<div class="${className}">${body}</div>`;
}

function bookFactsMarkup(book, { className = 'result-meta', withId = false } = {}) {
  const words = parseCount(book?.word_count ?? book?.word_number);
  return bookMetaPartsMarkup([
    book?.author || '未知作者',
    book?.category || '',
    words !== null && words > 0 ? formatWordCount(words) : '',
    withId && book?.book_id ? `ID ${book.book_id}` : '',
  ], className);
}

function bookScoreText(book) {
  const score = Number(book?.score);
  return Number.isFinite(score) && score > 0 && score <= 10 ? `评分 ${score.toFixed(1)}` : '';
}

function bookPopularityMarkup(book, { className = 'result-popularity' } = {}) {
  return bookMetaPartsMarkup([bookScoreText(book), String(book?.read_count_text || '').trim()], className);
}

// 详情页「最新章节」：上游给了 last_chapter_title 就用它，否则用目录里最后一章。
function detailLatestChapterMarkup(detail) {
  if (!detail || isLocalBook(detail.book_id)) return '';
  const chapters = Array.isArray(detail.chapters) ? detail.chapters : [];
  const lastChapter = chapters.length ? chapters[chapters.length - 1] : null;
  const title = String(detail.last_chapter_title || lastChapter?.title || '').trim();
  if (!title) return '';
  const rawTime = Number(detail.last_chapter_first_pass_time || lastChapter?.first_pass_time || 0);
  const time = Number.isFinite(rawTime) && rawTime > 0 ? formatDate(rawTime) : '';
  return `<div class="detail-latest"><span class="detail-latest-label">最新章节</span><span class="detail-latest-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>${time ? `<time class="detail-latest-time">${escapeHtml(time)}</time>` : ''}</div>`;
}

function detailTagChipsMarkup(detail) {
  const tags = Array.isArray(detail?.tags) ? detail.tags.filter((tag) => String(tag || '').trim()) : [];
  const list = tags.length ? tags : (detail?.category ? [detail.category] : []);
  return list.slice(0, 8).map((tag) => `<span class="meta-chip tag-chip">${escapeHtml(String(tag).trim())}</span>`).join('');
}

// Issue #492：设置里选了「原名和原封面」时，有原名的书把书名换成原名，有另一版封面
// 的一起换封面；换下来的现名放进 original_title，「原名」那一行改叫「现名」。
// 只换显示用的副本，下载、阅读、文件名照旧用番茄现在给的书名。
function rerenderBookTitles() {
  if (typeof renderBookshelf === 'function') renderBookshelf();
  if (typeof renderSearchResults === 'function') renderSearchResults();
  if (state.currentDetail && typeof renderBookDetail === 'function') renderBookDetail();
  discoverModule()?.controller?.refreshContinue?.();
}

function titleDisplayOriginal() {
  return state.settingsForm?.title_display === 'original';
}

function titleDisplayBook(book) {
  if (!book || !titleDisplayOriginal()) return book;
  const current = String(book.book_name || book.title || '').trim();
  const original = String(book.original_title || '').trim();
  if (!original || titleVariantKey(original) === titleVariantKey(current)) return book;
  const altCover = String(book.alt_cover_url || '').trim();
  const cover = String(book.cover_url || '').trim();
  return {
    ...book,
    book_name: original,
    title: original,
    original_title: current,
    title_swapped: true,
    cover_url: altCover || cover,
    alt_cover_url: altCover ? cover : '',
  };
}

// Issue #492：官方标「番茄原创」的书（上游来源是「番茄小说」），书名旁标出来。
function fanqieOriginalBadgeMarkup(book) {
  return book?.fanqie_original
    ? `<span class="fanqie-original-badge" title="${escapeHtml(translateUiText('番茄小说原创首发，不是从别的网站授权来的'))}">${escapeHtml(translateUiText('番茄原创'))}</span>`
    : '';
}

// 番茄会给同一本书试用不同的书名和封面（书名封面实验），还有搜索别名、短书名。
// 后端把这些名字放在 original_title / other_titles，本地曾用名在 alias（#347）。
// 这里合成「原名 / 又名」，让用户认得出搜到的就是自己在番茄 App 里看到的那本。
function titleVariantKey(value) {
  return String(value || '').toLowerCase().replace(/[^0-9a-z\u3400-\u9fff\uf900-\ufaff]/g, '');
}

function bookTitleVariants(book) {
  const titleKey = titleVariantKey(book?.book_name || book?.title);
  const original = String(book?.original_title || '').trim();
  const originalKey = titleVariantKey(original);
  const seen = new Set([titleKey]);
  if (originalKey) seen.add(originalKey);
  const others = [];
  const candidates = [].concat(Array.isArray(book?.other_titles) ? book.other_titles : [], Array.isArray(book?.alias) ? book.alias : []);
  candidates.forEach((name) => {
    const text = String(name || '').trim();
    const key = titleVariantKey(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    others.push(text);
  });
  return { original: originalKey && originalKey !== titleKey ? original : '', others };
}

function bookHasTitleVariants(book) {
  const variants = bookTitleVariants(book);
  return Boolean(variants.original || variants.others.length || book?.alt_cover_url);
}

function titleVariantsMarkup(book, { compact = false } = {}) {
  const variants = bookTitleVariants(book);
  const matchedKey = titleVariantKey(book?.matched_title);
  let others = variants.others.slice();
  if (matchedKey) {
    const hit = others.findIndex((name) => titleVariantKey(name) === matchedKey);
    if (hit > 0) others.unshift(others.splice(hit, 1)[0]);
  }
  if (compact) others = others.slice(0, 2);
  if (!variants.original && !others.length) return '';
  const nameMarkup = (name) => (matchedKey && titleVariantKey(name) === matchedKey
    ? `<mark class="title-variant-hit">${escapeHtml(name)}</mark>`
    : escapeHtml(name));
  const parts = [];
  if (variants.original) {
    // #492：显示原名时，这一行放的是番茄现在的书名。
    const label = book?.title_swapped ? '现名' : '原名';
    parts.push(`<span class="title-variant"><span class="title-variant-label">${label}</span><span class="title-variant-names">${nameMarkup(variants.original)}</span></span>`);
  }
  if (others.length) {
    parts.push(`<span class="title-variant"><span class="title-variant-label">又名</span><span class="title-variant-names">${others.map(nameMarkup).join(' / ')}</span></span>`);
  }
  return `<div class="title-variants${compact ? ' compact' : ''}">${parts.join('')}</div>`;
}

function titleVariantsNoteMarkup(book) {
  if (!bookHasTitleVariants(book)) return '';
  const altCover = String(book?.alt_cover_url || '').trim();
  return `
        <div class="title-variants-note">
          ${altCover ? `<figure class="alt-cover"><img src="${escapeHtml(altCover)}" alt="另一版封面" loading="lazy" decoding="async"><figcaption>另一版封面</figcaption></figure>` : ''}
          <div class="title-variants-hint">番茄会给同一本书试用不同的书名和封面，你在番茄 App 或网页上看到的可能和这里不一样。书籍 ID 相同就是同一本书，内容完全一样。</div>
        </div>`;
}

// 详情页作者名：有作者编号或作者名时可点，打开作者主页（discover.js）；本地书不可点。
function detailAuthorMarkup(detail) {
  const name = String(detail?.author || '').trim();
  const local = String(detail?.book_id || '').startsWith('local-');
  if (!name || local || !discoverModule()) return escapeHtml(name || '未知作者');
  return `<button class="detail-author-link" type="button" data-action="open-author" data-author-id="${escapeHtml(detail.author_id || '')}" data-author-name="${escapeHtml(name)}" title="查看作者主页">${escapeHtml(name)}</button>`;
}

// #422：详情页简介。改过的简介优先显示，并说明导出时用它。
function customSynopsisFor(bookId) {
  const text = state.customSynopses?.[String(bookId || '')];
  return typeof text === 'string' && text.trim() ? text : '';
}

function detailSynopsisMarkup(detail, localTxt = false) {
  const custom = localTxt ? '' : customSynopsisFor(detail.book_id);
  if (!custom) return `<div class="detail-description">${escapeHtml(detail.description || '暂无简介')}</div>`;
  return `<div class="detail-description detail-description-custom">${escapeHtml(custom)}</div>
        <div class="field-hint detail-synopsis-note"><span class="meta-chip info">自定义简介</span> 导出的 TXT / EPUB 用这段简介；在「更多 → 编辑简介」里可以恢复原简介。</div>`;
}

async function editBookSynopsis(detail) {
  const bookId = String(detail?.book_id || '');
  if (!bookId) return;
  const vm = window.LocalBackendViewModel;
  const custom = customSynopsisFor(bookId);
  const original = String(detail.description || '');
  const answer = await showConfirm({
    title: '编辑简介',
    message: '改过的简介只保存在本机，之后下载或更新这本书时，导出的 TXT / EPUB 都用它。清空后保存就恢复原简介。',
    confirmText: '保存',
    altConfirm: custom ? { text: '恢复原简介', tone: 'accent' } : null,
    input: {
      multiline: true,
      value: custom || original,
      label: '简介',
      maxLength: vm?.CUSTOM_SYNOPSIS_MAX_CHARS || 5000,
      validate: (value) => (vm?.validateCustomSynopsis ? vm.validateCustomSynopsis(value) : { ok: true }),
    },
  });
  if (answer === false || answer === null || answer === undefined) return;
  let synopsis = answer === 'alt' ? '' : String(answer);
  // 原样保存原简介等于没改：不存一份副本，原简介更新时也能跟着变。
  if (vm?.normalizeCustomSynopsis) synopsis = vm.normalizeCustomSynopsis(synopsis);
  if (synopsis && synopsis === (vm?.normalizeCustomSynopsis ? vm.normalizeCustomSynopsis(original) : original.trim())) synopsis = '';
  if (synopsis === custom) return;
  try {
    const result = await withUserAction('正在保存简介...', async () => api('set_book_synopsis', { book_id: bookId, synopsis }));
    state.customSynopses = result?.custom_synopses && typeof result.custom_synopses === 'object'
      ? result.custom_synopses
      : { ...(state.customSynopses || {}), [bookId]: synopsis };
    if (!synopsis) delete state.customSynopses[bookId];
    renderBookDetail();
    showToast(synopsis ? '简介已保存，之后导出会用它' : '已恢复原简介', 'success');
  } catch (error) {
    showErrorToast(error, '保存简介失败');
  }
}

function renderBookDetail() {
  const fromBookshelf = state.detailSource === 'bookshelf';
  if (dom.backToSearchButton) {
    dom.backToSearchButton.setAttribute('aria-label', fromBookshelf ? '返回书架' : '返回搜索结果');
    const backLabel = dom.backToSearchButton.querySelector('span:last-child');
    if (backLabel) backLabel.textContent = fromBookshelf ? '返回书架' : '返回结果';
  }
  const detail = state.currentDetail;
  if (!detail) {
    if (state.detailLoading) {
      setClassNameIfChanged(dom.bookDetailPanel, 'bookDetailPanelClass', 'book-detail-panel detail-loading-panel');
      setHtmlIfChanged(dom.bookDetailPanel, 'bookDetailPanelHtml', loadingStateMarkup(state.detailLoadingMessage || '正在载入书籍详情...'));
      return;
    }
    setClassNameIfChanged(dom.bookDetailPanel, 'bookDetailPanelClass', 'book-detail-empty');
    setHtmlIfChanged(dom.bookDetailPanel, 'bookDetailPanelHtml', '请选择一本书。');
    return;
  }

  const localTxt = isLocalBook(detail.book_id);
  const currentSaveDir = state.detailForm.save_dir || '';
  const displaySaveDir = formatStoragePathForDisplay(currentSaveDir);
  const wordCountValue = parseCount(detail.word_count);
  const wordCountChip = (wordCountValue !== null && wordCountValue > 0)
    ? `<span class="meta-chip">${escapeHtml(formatWordCount(detail.word_count))}</span>`
    : '';
  const onBookshelf = state.bookshelf.some((b) => String(b.book_id || '') === String(detail.book_id || ''));
  const onOfficialBookshelf = (state.officialBookshelf?.items || []).some((b) => String(b.book_id || '') === String(detail.book_id || ''));
  const offlineSummary = offlineBookSummary(detail.book_id);
  const chaptersPending = detail.chapters_loading || (state.detailLoading && !detailHasChapters(detail));
  // #492：书名和封面按设置显示；其余地方（下载、文件名、阅读）照旧用 detail。
  const shownDetail = titleDisplayBook(detail);
  const detailContent = `
    <div class="detail-layout">
      <div class="detail-cover">${coverMarkup(shownDetail.cover_url, shownDetail.book_name)}</div>
      <div class="detail-intro">
        <div class="detail-top">
          <div>
            <div class="detail-title">${escapeHtml(shownDetail.book_name)}${fanqieOriginalBadgeMarkup(detail)}</div>
            ${titleVariantsMarkup(shownDetail)}
            <div class="detail-meta">${detailAuthorMarkup(detail)}</div>
          </div>
          <div class="status-pill ${detail.status === '已完结' ? 'success' : 'info'}">${escapeHtml(detail.status || '未知状态')}</div>
        </div>
        <div class="chip-row">
          ${wordCountChip}
          <span class="meta-chip">${escapeHtml(formatChapterCount(detail.chapter_count))}</span>
          ${chaptersPending ? '<span class="meta-chip info">章节目录加载中...</span>' : ''}
          ${bookScoreText(detail) ? `<span class="meta-chip score-chip">${escapeHtml(bookScoreText(detail))}</span>` : ''}
          ${detail.read_count_text ? `<span class="meta-chip">${escapeHtml(detail.read_count_text)}</span>` : ''}
          ${detailTagChipsMarkup(detail)}
          <span class="meta-chip">书籍 ID ${escapeHtml(detail.book_id)}</span>
          ${readingTimeMetaMarkup(detail.book_id)}
          ${offlineSummary ? `<span class="meta-chip ${offlineSummary.complete ? 'success' : 'warning'}">${offlineSummary.complete ? '离线可读' : `离线 ${formatNumber(offlineSummary.cached_chapters || 0)}/${formatNumber(offlineSummary.total_chapters || 0)} 章`}</span>` : ''}
        </div>
        ${detailLatestChapterMarkup(detail)}
        ${titleVariantsNoteMarkup(shownDetail)}
        ${detailSynopsisMarkup(detail, localTxt)}
        <form class="detail-form" id="detailDownloadForm">
          ${localTxt ? '' : `<details class="detail-download-options"${state.detailForm.download_options_expanded ? ' open' : ''}>
            <summary class="detail-download-options-summary">
              <span class="detail-download-options-label">${escapeHtml(translateUiText('下载选项'))}</span>
              <span class="detail-download-options-meta" id="detailDownloadOptionsSummary">${escapeHtml(detailDownloadOptionsSummaryText())}</span>
            </summary>
            <div class="detail-download-options-body">
          <div class="field">
            <span class="field-label">保存目录</span>
            <div class="path-picker">
              <button class="ghost-button" type="button" data-action="pick-save-dir">选择目录</button>
              <div class="path-display" title="${escapeHtml(displaySaveDir || firstDownloadDefaultDir())}">${escapeHtml(displaySaveDir || (firstDownloadDefaultDir() ? `默认：${formatStoragePathForDisplay(firstDownloadDefaultDir())}` : '下载时选择'))}</div>
            </div>
          </div>
          <div class="field">
            <span class="field-label">导出格式</span>
            <div class="format-toggle" role="group" aria-label="导出格式">
              <button class="format-toggle-button ${state.detailForm.file_format === 'txt' ? 'active' : ''}" type="button" data-action="set-format" data-format="txt" aria-pressed="${state.detailForm.file_format === 'txt' ? 'true' : 'false'}">TXT</button>
              <button class="format-toggle-button ${state.detailForm.file_format === 'epub' ? 'active' : ''}" type="button" data-action="set-format" data-format="epub" aria-pressed="${state.detailForm.file_format === 'epub' ? 'true' : 'false'}">EPUB</button>
            </div>
          </div>
          ${detailFilenameFieldMarkup(detail)}
          ${detailCommentOptionsMarkup()}
          <div class="field">
            <span class="field-label">下载章节范围（留空=全本）</span>
            <div class="chapter-range-row">
              <input class="text-input chapter-range-input" type="number" min="1" placeholder="起始章节" id="chapterStartInput" value="${escapeHtml(state.detailForm.chapter_start)}">
              <span class="chapter-range-sep">至</span>
              <input class="text-input chapter-range-input" type="number" min="1" placeholder="结束章节" id="chapterEndInput" value="${escapeHtml(state.detailForm.chapter_end)}">
            </div>
            <div class="field-hint">章节序号从 1 开始，与目录顺序一致；填写范围时不会使用整本快速下载通道</div>
          </div>
            </div>
          </details>`}
        </form>
        <div class="detail-action-bar" role="group" aria-label="本书操作">
          <button class="accent-button detail-action-primary" type="button" id="readOnlineButton" ${chaptersPending ? 'disabled' : ''}>阅读</button>
          ${localTxt ? '' : '<button class="ghost-button detail-action-download" type="button" id="startDownloadButton">下载</button>'}
          <button class="ghost-button" type="button" id="addToBookshelfButton" title="${onBookshelf ? '移出本地书架' : '加入本地书架'}">${onBookshelf ? '移出书架' : '加入书架'}</button>
          <details class="detail-more-menu">
            <summary class="ghost-button" aria-label="更多操作">更多</summary>
            <div class="detail-more-list">
              ${onBookshelf ? `<button class="ghost-button" type="button" id="localBookshelfGroupButton" title="设置本地书架分组">${escapeHtml(localBookshelfGroupLabel(detail.book_id))}</button>` : ''}
              ${localTxt ? '' : `<button class="ghost-button" type="button" id="openBookCommentsButton">书评</button>
              <button class="ghost-button" type="button" id="cacheOfflineButton" ${chaptersPending ? 'disabled' : ''}>${escapeHtml(offlineCacheLabel(detail.book_id))}</button>
              <button class="ghost-button" type="button" id="officialBookshelfButton">${onOfficialBookshelf ? '移出官方书架' : '加入官方书架'}</button>
              <button class="ghost-button" type="button" id="downloadCoverButton" ${detail.cover_url ? '' : 'disabled'}>下载封面</button>`}
              ${localTxt ? '' : '<button class="ghost-button" type="button" id="editSynopsisButton">编辑简介</button>'}
              <button class="ghost-button" type="button" id="copyBookIdButton">复制 ID</button>
              <button class="ghost-button danger-text detail-more-danger" type="button" id="cleanupBookButton">清理本书</button>
            </div>
          </details>
        </div>
      </div>
    </div>
  `;
  setClassNameIfChanged(dom.bookDetailPanel, 'bookDetailPanelClass', 'book-detail-panel');
  setHtmlIfChanged(
    dom.bookDetailPanel,
    'bookDetailPanelHtml',
    `<div class="detail-content-shell">${detailContent}</div>`,
  );
}

function commentAvatarMarkup(user = {}) {
  const url = safeExternalUrl(user.avatar_url || '');
  const name = String(user.user_name || '匿名读者').trim() || '匿名读者';
  const fallback = `<span class="book-comment-avatar-fallback" aria-hidden="true">${escapeHtml(name.slice(0, 1).toUpperCase() || '读')}</span>`;
  if (!url) return fallback;
  return `${fallback}<img class="book-comment-avatar-image" src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
}

// Issue #394: 段评/书评可以附带图片，官方接口把它们放在
// common.content.image_data_list.image_data[]，每项自带完整的 web_url。
function commentImagesMarkup(images = []) {
  const urls = (Array.isArray(images) ? images : [])
    .map((value) => safeExternalUrl(String(value || '').trim()))
    .filter((url) => /^https?:\/\//.test(url));
  const unique = [...new Set(urls)];
  if (!unique.length) return '';
  const alt = escapeHtml(translateUiText('评论图片'));
  const zoomLabel = escapeHtml(translateUiText('查看大图'));
  // Issue #408: 缩略图可点击/回车打开共用的图片预览（支持滚轮、双击、双指缩放）。
  const body = unique
    .map((url) => `<img class="comment-image" src="${escapeHtml(url)}" alt="${alt}" title="${zoomLabel}" role="button" tabindex="0" loading="lazy" decoding="async" referrerpolicy="no-referrer">`)
    .join('');
  return `<div class="comment-images">${body}</div>`;
}

// Issue #408: 书评/段评列表里的图片复用阅读器的图片预览层（z-index 高于评论弹窗）。
function openCommentImagePreview(event) {
  if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return false;
  const image = event.target?.closest?.('.comment-image');
  const src = image?.currentSrc || image?.src;
  if (!src) return false;
  event.preventDefault();
  event.stopPropagation();
  openReaderImagePreview(src, image);
  return true;
}

// ===== 书评 / 段评 共享逻辑 =====

function commentWriteAvailable() {
  // 书评/段评在当前阅读器内仅保留读：隐藏全部写入口（发表、回复、点赞/点踩、删除）。
  // 后端评论写入与 Passport 能力保留，可通过 CLI（api-call）使用。
  return false;
}

function commentViewerUserId() {
  const user = state.account?.user || {};
  return String(user.id || user.user_id || state.passport?.user_id || '').trim();
}

function isOwnComment(kind, commentId, user) {
  const viewer = commentViewerUserId();
  if (viewer && String(user?.user_id || '').trim() === viewer) return true;
  const ownSet = commentKindState(kind).ownCommentIds;
  return ownSet?.has(String(commentId || '')) || false;
}

function commentKindState(kind) {
  return kind === 'para' ? state.paraComments : state.bookComments;
}

function commentContext(kind) {
  if (kind === 'para') {
    return {
      kind,
      state: state.paraComments,
      groupId: state.paraComments.itemId,
      groupType: 1,
      render: renderParaComments,
    };
  }
  return {
    kind,
    state: state.bookComments,
    groupId: state.bookComments.bookId,
    groupType: 2,
    render: renderBookComments,
  };
}

function commentThreadFor(kind, commentId) {
  const threads = commentKindState(kind).threads;
  const key = String(commentId || '');
  if (!threads[key]) {
    threads[key] = {
      open: false,
      items: [],
      cursor: '0',
      hasMore: false,
      total: 0,
      loading: false,
      sending: false,
      error: '',
      target: null,
      requestId: 0,
    };
  }
  return threads[key];
}

function commentItemById(kind, commentId) {
  return commentKindState(kind).items.find((item) => String(item.comment_id) === String(commentId)) || null;
}

function commentReplyItemById(kind, replyId) {
  const threads = commentKindState(kind).threads;
  for (const key of Object.keys(threads)) {
    const found = (threads[key].items || []).find((reply) => String(reply.reply_id) === String(replyId));
    if (found) return found;
  }
  return null;
}

function commentActionBarMarkup(kind, target) {
  const loggedIn = commentWriteAvailable();
  const disliked = commentKindState(kind).dislikedIds?.has(String(target.id));
  const parts = [];
  if (loggedIn) {
    parts.push(`<button class="comment-action-button${target.userDigg ? ' active' : ''}" type="button" data-caction="like" data-object-id="${escapeHtml(target.id)}" data-object-type="${target.objectType}" title="${escapeHtml(translateUiText('点赞'))}">${UI_ICON_THUMB_UP} ${formatNumber(target.diggCount || 0)}</button>`);
    parts.push(`<button class="comment-action-button${disliked ? ' active' : ''}" type="button" data-caction="dislike" data-object-id="${escapeHtml(target.id)}" data-object-type="${target.objectType}" title="${escapeHtml(translateUiText('点踩'))}" aria-label="${escapeHtml(translateUiText('点踩'))}">${UI_ICON_THUMB_DOWN}</button>`);
  }
  if (target.showReplies) {
    const thread = commentThreadFor(kind, target.id);
    const label = thread.open
      ? translateUiText('收起回复')
      : `${translateUiText('查看回复')}${target.replyCount > 0 ? ` ${formatNumber(target.replyCount)}` : ''}`;
    parts.push(`<button class="comment-action-button${thread.open ? ' active' : ''}" type="button" data-caction="toggle-thread" data-comment-id="${escapeHtml(target.id)}">${UI_ICON_CHAT} ${escapeHtml(label)}</button>`);
  }
  if (target.replyButton && loggedIn) {
    parts.push(`<button class="comment-action-button" type="button" data-caction="reply" data-comment-id="${escapeHtml(target.parentId || '')}" data-reply-id="${escapeHtml(target.replyId || '')}" data-user-id="${escapeHtml(target.userId || '')}" data-user-name="${escapeHtml(target.userName || '')}">${escapeHtml(translateUiText('回复'))}</button>`);
  }
  if (target.own && loggedIn) {
    parts.push(`<button class="comment-action-button" type="button" data-caction="delete" data-object-id="${escapeHtml(target.id)}" data-object-type="${target.deleteObjectType || 2}">${escapeHtml(translateUiText('删除'))}</button>`);
  }
  return `<div class="book-comment-actions">${parts.join('')}</div>`;
}

// #307: badges follow only the server-issued user_title_info entries
// (is_author_title / is_vip_title with zh_title text). The boolean fallbacks
// (user.is_author / user.is_vip / item flags) are heuristic aggregations over
// several synonymous upstream fields and mislabel often, so they no longer
// render badges on their own. The second parameter is kept for call compat.
// Issue #360：user_title_info 里的 is_author_title 只说明此人在平台上是“作者”，
// 并不代表他是“本书”作者，别的作者来评论也会被打上标签。作者标签现在只在
// 评论者昵称与书籍详情里的作者名一致时显示（详情页定位作者，见 issue 建议）。
function normalizeCommentAuthorName(value) {
  return String(value || '').replace(/\s+/g, '').toLowerCase();
}

function commentBookAuthorName(kind) {
  const panel = kind === 'para' ? state.paraComments : state.bookComments;
  const bookId = String(panel?.bookId || '');
  if (!bookId) return '';
  const same = (entry) => entry && String(entry.book_id || '') === bookId;
  const authorOf = (entry) => String(entry?.author || entry?.author_name || '').trim();
  const candidates = [
    same(state.currentDetail) ? authorOf(state.currentDetail) : '',
    authorOf((state.bookshelf || []).find(same)),
    authorOf((state.officialBookshelf?.items || []).find(same)),
    authorOf((state.history?.items || []).find(same)),
  ];
  return candidates.find(Boolean) || '';
}

function commentBadgeMarkup(user = {}, _legacyAuthorFlag = false, bookAuthor = '') {
  const titles = Array.isArray(user.titles) ? user.titles : [];
  const authorTitle = titles.find((entry) => entry && entry.is_author_title && String(entry.zh_title || '').trim());
  const vipTitle = titles.find((entry) => entry && entry.is_vip_title && String(entry.zh_title || '').trim());
  const authorKey = normalizeCommentAuthorName(bookAuthor);
  const isBookAuthor = Boolean(authorKey) && normalizeCommentAuthorName(user.user_name) === authorKey;
  const authorText = isBookAuthor ? (authorTitle ? String(authorTitle.zh_title).trim() : '作者') : '';
  const vipText = vipTitle ? String(vipTitle.zh_title).trim() : '';
  return `${authorText ? `<span class="book-comment-badge">${escapeHtml(authorText)}</span>` : ''}${vipText ? `<span class="book-comment-badge vip">${escapeHtml(vipText)}</span>` : ''}`;
}

function commentMatchesKeyword(item = {}, keyword = '') {
  const needle = String(keyword || '').trim().toLowerCase();
  if (!needle) return true;
  const haystacks = [
    item.user?.user_name || '',
    item.text || '',
    ...(Array.isArray(item.replies) ? item.replies.flatMap((reply) => [reply?.user?.user_name || '', reply?.text || '']) : []),
  ];
  return haystacks.some((text) => String(text).toLowerCase().includes(needle));
}

function filterCommentItems(items, keyword) {
  const needle = String(keyword || '').trim();
  if (!needle) return items || [];
  return (items || []).filter((item) => commentMatchesKeyword(item, needle));
}

function renderCommentText(text, fallback = '') {
  const raw = String(text || '').trim() ? String(text) : String(fallback || '');
  if (typeof window !== 'undefined' && window.CommentEmojis && typeof window.CommentEmojis.render === 'function') {
    return window.CommentEmojis.render(raw, escapeHtml, state.emoticons?.map);
  }
  return escapeHtml(raw);
}

async function ensureEmoticons() {
  if (state.emoticons.loaded || state.emoticons.loading) {
    try { await state.emoticons.loading; } catch (_) {}
    return state.emoticons.map;
  }
  const pending = (async () => {
    try {
      const items = await api('emoticon_list', { version: '1' });
      const map = Object.create(null);
      for (const entry of Array.isArray(items) ? items : []) {
        const name = String(entry && (entry.image_name || '')).trim();
        const url = String(entry && (entry.dynamic_url || entry.web_url || '')).trim();
        if (name && /^https?:\/\//.test(url)) map[name] = url;
      }
      state.emoticons.map = map;
      if (window.CommentEmojis && typeof window.CommentEmojis.setServerMap === 'function') {
        window.CommentEmojis.setServerMap(Array.isArray(items) ? items : []);
      }
    } catch (_) {
    } finally {
      state.emoticons.loaded = true;
      state.emoticons.loading = null;
    }
    if (state.bookComments.open) renderBookComments();
    if (state.paraComments.open) renderParaComments();
    return state.emoticons.map;
  })();
  state.emoticons.loading = pending;
  return pending;
}

function commentItemMarkup(item, kind) {
  const user = item.user || {};
  const name = String(user.user_name || '匿名读者').trim() || '匿名读者';
  const meta = [formatDate(item.created_at)];
  if (kind === 'book') {
    const score = String(item.score || '').trim();
    const scoreSuffix = String(item.score_suffix_text || '').trim();
    if (score && score !== '0') meta.push(`${score}${translateUiText('分')}`);
    if (scoreSuffix) meta.push(scoreSuffix);
  }
  const paraIndex = kind === 'para' ? commentParagraphIndex(item.para_index) : null;
  const paraEndIndex = Math.max(paraIndex ?? 0, commentParagraphIndex(item.para_end_index) ?? paraIndex ?? 0);
  if (paraIndex !== null) {
    meta.push(translateUiText(paraEndIndex > paraIndex ? `第${paraIndex + 1}–${paraEndIndex + 1}段` : `第${paraIndex + 1}段`));
  }
  const commentId = String(item.comment_id || '');
  const thread = commentThreadFor(kind, commentId);
  const emptyText = kind === 'para' ? '本条段评暂无文字内容' : '该书评暂无文字内容';
  return `
    <article class="book-comment-item" data-comment-entry="${escapeHtml(commentId)}">
      <div class="book-comment-avatar">${commentAvatarMarkup(user)}</div>
      <div class="book-comment-main">
        <div class="book-comment-head">
          <div class="book-comment-author">${escapeHtml(name)}${commentBadgeMarkup(user, item.is_author, commentBookAuthorName(kind))}</div>
          <div class="book-comment-meta">${escapeHtml(meta.filter(Boolean).join(' · '))}</div>
        </div>
        <div class="book-comment-text">${renderCommentText(item.text, translateUiText(emptyText))}</div>
        ${commentImagesMarkup(item.images)}
        ${paraIndex !== null && state.paraComments.paraIndex === null && state.paraComments.paraOptions.some((entry) => entry.index === paraIndex) ? `<button type="button" class="comment-action-button" data-caction="locate-paragraph" data-para-index="${paraIndex}" data-para-end-index="${paraEndIndex}">${escapeHtml(translateUiText('定位原文'))}</button>` : ''}
        ${commentActionBarMarkup(kind, {
          id: commentId,
          objectType: 2,
          diggCount: item.digg_count,
          userDigg: Boolean(item.user_digg),
          replyCount: Math.max(Number(item.reply_count || 0), thread.total || 0),
          showReplies: true,
          own: isOwnComment(kind, commentId, user),
        })}
        <div class="comment-thread${thread.open ? '' : ' hidden'}" data-thread="${escapeHtml(commentId)}">${thread.open ? commentThreadMarkup(kind, commentId) : ''}</div>
      </div>
    </article>`;
}

function commentReplyMarkup(kind, parentCommentId, reply) {
  const user = reply.user || {};
  const name = String(user.user_name || '匿名读者').trim() || '匿名读者';
  const replyId = String(reply.reply_id || '');
  return `
    <div class="comment-reply-item" data-reply-entry="${escapeHtml(replyId)}">
      <div class="book-comment-avatar">${commentAvatarMarkup(user)}</div>
      <div class="book-comment-main">
        <div class="book-comment-head">
          <div class="book-comment-author">${escapeHtml(name)}${commentBadgeMarkup(user, user.is_author, commentBookAuthorName(kind))}</div>
          <div class="book-comment-meta">${escapeHtml(formatDate(reply.created_at) || '')}</div>
        </div>
        <div class="comment-reply-text">${renderCommentText(reply.text, '')}</div>
        ${commentImagesMarkup(reply.images)}
        ${commentActionBarMarkup(kind, {
          id: replyId,
          objectType: 8,
          diggCount: reply.digg_count,
          userDigg: Boolean(reply.user_digg),
          replyCount: 0,
          showReplies: false,
          replyButton: true,
          parentId: parentCommentId,
          replyId,
          userId: String(user.user_id || ''),
          userName: name,
          own: isOwnComment(kind, replyId, user),
          deleteObjectType: 2,
        })}
      </div>
    </div>`;
}

function commentThreadMarkup(kind, commentId) {
  const thread = commentThreadFor(kind, commentId);
  const loggedIn = commentWriteAvailable();
  const listMarkup = thread.loading && !thread.items.length
    ? loadingStateMarkup(translateUiText('正在加载回复...'))
    : thread.items.length
      ? thread.items.map((reply) => commentReplyMarkup(kind, commentId, reply)).join('')
      : thread.error
        ? `<div class="empty-state error-text">${escapeHtml(thread.error)}</div>`
        : `<div class="empty-state">${escapeHtml(translateUiText('暂无回复'))}</div>`;
  const moreButton = thread.hasMore
    ? `<button class="comment-action-button" type="button" data-caction="thread-more" data-comment-id="${escapeHtml(commentId)}" ${thread.loading ? 'disabled' : ''}>${escapeHtml(translateUiText(thread.loading ? '正在加载...' : '加载更多回复'))}</button>`
    : '';
  const status = (thread.error && thread.items.length) || thread.sending
    ? `<div class="comment-thread-status">${escapeHtml(thread.sending ? translateUiText('正在发表...') : thread.error)}</div>`
    : '';
  const composer = loggedIn
    ? `
      <div class="comment-reply-compose">
        ${thread.target ? `<div class="comment-reply-target">${escapeHtml(`${translateUiText('回复 @')}${thread.target.name}`)}<button type="button" data-caction="clear-reply-target" data-comment-id="${escapeHtml(commentId)}" aria-label="${escapeHtml(translateUiText('取消'))}">&times;</button></div>` : ''}
        <div class="comment-reply-send-row">
          <input class="text-input" type="text" data-reply-input="${escapeHtml(commentId)}" maxlength="1000" value="${escapeHtml(thread.draft || '')}" placeholder="${escapeHtml(translateUiText('友善回复，最多 1000 字'))}">
          <button class="ghost-button" type="button" data-caction="send-reply" data-comment-id="${escapeHtml(commentId)}" ${thread.sending ? 'disabled' : ''}>${escapeHtml(translateUiText('发送'))}</button>
        </div>
      </div>`
    : '';
  return `${listMarkup}${moreButton}${status}${composer}`;
}

async function loadCommentThread(kind, commentId, { append = false } = {}) {
  const ctx = commentContext(kind);
  const thread = commentThreadFor(kind, commentId);
  if (!thread.open || thread.loading) return;
  const requestId = ++thread.requestId;
  thread.loading = true;
  thread.error = '';
  ctx.render();
  try {
    const page = await api('comment_replies', {
      comment_id: String(commentId),
      group_id: ctx.groupId,
      book_id: ctx.state.bookId || '',
      group_type: ctx.groupType,
      count: 20,
      cursor: append ? thread.cursor : '0',
    });
    if (requestId !== thread.requestId) return;
    const incoming = Array.isArray(page?.items) ? page.items : [];
    if (append) {
      const seen = new Set(thread.items.map((reply) => String(reply.reply_id || '')));
      thread.items.push(...incoming.filter((reply) => {
        const id = String(reply.reply_id || '');
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }));
    } else {
      thread.items = incoming;
    }
    thread.cursor = String(page?.cursor || '');
    thread.hasMore = Boolean(page?.has_more && thread.cursor);
    thread.total = Number(page?.total || thread.items.length || 0);
    const owner = commentItemById(kind, commentId);
    if (owner && thread.total > Number(owner.reply_count || 0)) owner.reply_count = thread.total;
  } catch (error) {
    if (requestId !== thread.requestId) return;
    thread.error = translateUiText(userErrorText(error, '回复加载失败'));
  } finally {
    if (requestId === thread.requestId) {
      thread.loading = false;
      ctx.render();
    }
  }
}

async function submitCommentReply(kind, commentId) {
  const ctx = commentContext(kind);
  const thread = commentThreadFor(kind, commentId);
  if (thread.sending) return;
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  const input = (ctx.kind === 'para' ? dom.paragraphCommentsList : dom.bookCommentsList)
    ?.querySelector(`[data-reply-input="${CSS.escape(String(commentId))}"]`);
  const text = String(input?.value || '').trim();
  if (!text) {
    input?.focus();
    return;
  }
  let replyToUserId = '';
  let replyToReplyId = '';
  if (thread.target) {
    replyToUserId = thread.target.userId;
    replyToReplyId = thread.target.replyId || '';
  } else {
    const owner = commentItemById(kind, commentId);
    replyToUserId = String(owner?.user?.user_id || '');
  }
  if (!replyToUserId) {
    showToast(translateUiText('回复目标缺失，无法发送'), 'error');
    return;
  }
  const requestId = ++thread.requestId;
  thread.sending = true;
  thread.error = '';
  thread.draft = text;
  ctx.render();
  try {
    await api('comment_reply_add', {
      group_id: ctx.groupId,
      group_type: ctx.groupType,
      comment_id: String(commentId),
      reply_to_user_id: replyToUserId,
      reply_to_reply_id: replyToReplyId,
      text,
    });
    if (requestId !== thread.requestId) return;
    thread.target = null;
    thread.draft = '';
    showToast(translateUiText('发表成功'), 'success');
    const owner = commentItemById(kind, commentId);
    if (owner) owner.reply_count = Number(owner.reply_count || 0) + 1;
    thread.loading = false;
    await loadCommentThread(kind, commentId, { append: false });
  } catch (error) {
    if (requestId !== thread.requestId) return;
    thread.error = translateUiText(userErrorText(error, '发表失败'));
    showToast(thread.error, 'error');
  } finally {
    if (requestId === thread.requestId) {
      thread.sending = false;
      ctx.render();
    }
  }
}

async function runCommentAction(kind, objectId, objectType, verb) {
  try {
    await api('comment_action', {
      object_id: String(objectId),
      object_type: objectType,
      action: verb,
    });
    return true;
  } catch (error) {
    showErrorToast(error, '操作失败');
    return false;
  }
}

async function handleCommentLike(kind, objectId, objectType) {
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  const target = Number(objectType) === 8
    ? commentReplyItemById(kind, objectId)
    : commentItemById(kind, objectId);
  if (!target) return;
  const wasDigg = Boolean(target.user_digg);
  const originalCount = Number(target.digg_count || 0);
  target.user_digg = !wasDigg;
  target.digg_count = Math.max(0, originalCount + (wasDigg ? -1 : 1));
  commentContext(kind).render();
  const ok = await runCommentAction(kind, objectId, objectType, wasDigg ? 'unlike' : 'like');
  if (!ok) {
    target.user_digg = wasDigg;
    target.digg_count = originalCount;
    commentContext(kind).render();
  }
}

async function handleCommentDislike(kind, objectId, objectType) {
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  const ctxState = commentKindState(kind);
  const key = String(objectId);
  const wasDisliked = ctxState.dislikedIds?.has(key);
  const ok = await runCommentAction(kind, objectId, objectType, wasDisliked ? 'undislike' : 'dislike');
  if (ok) {
    if (wasDisliked) ctxState.dislikedIds?.delete(key);
    else ctxState.dislikedIds?.add(key);
    commentContext(kind).render();
  }
}

async function handleCommentDelete(kind, objectId, button) {
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  if (button && button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.classList.add('danger-armed');
    button.textContent = translateUiText('确认删除？');
    window.setTimeout(() => {
      if (button.isConnected) {
        button.dataset.armed = '';
        button.classList.remove('danger-armed');
        button.textContent = translateUiText('删除');
      }
    }, 3000);
    return;
  }
  const ctx = commentContext(kind);
  const ok = await (async () => {
    try {
      await api('comment_delete', {
        comment_id: String(objectId),
        group_type: ctx.groupType,
      });
      return true;
    } catch (error) {
      showErrorToast(error, '删除失败');
      return false;
    }
  })();
  if (!ok) return;
  const list = ctx.state.items;
  const index = list.findIndex((item) => String(item.comment_id) === String(objectId));
  if (index >= 0) {
    list.splice(index, 1);
    ctx.state.total = Math.max(0, Number(ctx.state.total || 0) - 1);
    delete ctx.state.threads[String(objectId)];
  } else {
    for (const key of Object.keys(ctx.state.threads)) {
      const thread = ctx.state.threads[key];
      const replyIndex = (thread.items || []).findIndex((reply) => String(reply.reply_id) === String(objectId));
      if (replyIndex >= 0) {
        thread.items.splice(replyIndex, 1);
        thread.total = Math.max(0, Number(thread.total || 0) - 1);
        break;
      }
    }
  }
  showToast(translateUiText('已删除'), 'success');
  ctx.render();
}

async function handleCommentListClick(event, kind) {
  const button = event.target.closest?.('[data-caction]');
  if (!button) return;
  const action = button.dataset.caction;
  if (kind === 'para' && action === 'select-paragraph') {
    await selectParaComment(button.dataset.paraIndex);
    return;
  }
  if (kind === 'para' && action === 'locate-paragraph') {
    locateParagraphComment(button.dataset.paraIndex, button.dataset.paraEndIndex);
    return;
  }
  const objectId = String(button.dataset.objectId || '');
  const objectType = Number(button.dataset.objectType || 2);
  const commentId = String(button.dataset.commentId || '');
  if (action === 'toggle-thread' && commentId) {
    const thread = commentThreadFor(kind, commentId);
    thread.open = !thread.open;
    commentContext(kind).render();
    if (thread.open && !thread.items.length && !thread.loading) {
      await loadCommentThread(kind, commentId, { append: false });
    }
    return;
  }
  if (action === 'thread-more' && commentId) {
    await loadCommentThread(kind, commentId, { append: true });
    return;
  }
  if (action === 'send-reply' && commentId) {
    await submitCommentReply(kind, commentId);
    return;
  }
  if (action === 'clear-reply-target' && commentId) {
    commentThreadFor(kind, commentId).target = null;
    commentContext(kind).render();
    return;
  }
  if (action === 'reply' && commentId) {
    const thread = commentThreadFor(kind, commentId);
    thread.open = true;
    thread.target = {
      replyId: String(button.dataset.replyId || ''),
      userId: String(button.dataset.userId || ''),
      name: String(button.dataset.userName || ''),
    };
    commentContext(kind).render();
    if (!thread.items.length && !thread.loading) void loadCommentThread(kind, commentId, { append: false });
    const listEl = kind === 'para' ? dom.paragraphCommentsList : dom.bookCommentsList;
    listEl?.querySelector(`[data-reply-input="${CSS.escape(String(commentId))}"]`)?.focus();
    return;
  }
  if (action === 'like' && objectId) {
    await handleCommentLike(kind, objectId, objectType);
    return;
  }
  if (action === 'dislike' && objectId) {
    await handleCommentDislike(kind, objectId, objectType);
    return;
  }
  if (action === 'delete' && objectId) {
    await handleCommentDelete(kind, objectId, button);
  }
}

function syncCommentComposeVisibility(kind) {
  const loggedIn = commentWriteAvailable();
  if (kind === 'book') {
    dom.bookCommentsCompose?.classList.toggle('hidden', !loggedIn);
    dom.bookCommentsLoginHint?.classList.toggle('hidden', loggedIn);
    if (dom.bookCommentSubmitButton) {
      dom.bookCommentSubmitButton.disabled = state.bookComments.composeSending;
      dom.bookCommentSubmitButton.textContent = translateUiText(
        state.bookComments.composeSending ? '正在发表...' : '发表书评',
      );
    }
  } else {
    dom.paragraphCommentsCompose?.classList.toggle('hidden', !loggedIn);
    dom.paragraphCommentsLoginHint?.classList.toggle('hidden', loggedIn);
    if (dom.paragraphCommentSubmitButton) {
      dom.paragraphCommentSubmitButton.disabled = state.paraComments.sending;
      dom.paragraphCommentSubmitButton.textContent = translateUiText(
        state.paraComments.sending ? '正在发表...' : '发表段评',
      );
    }
  }
}

function ensureBookScoreOptions() {
  const select = dom.bookCommentScoreSelect;
  if (!select || select.options.length) return;
  for (let score = 10; score >= 1; score -= 1) {
    const option = document.createElement('option');
    option.value = String(score);
    const stars = score / 2;
    option.textContent = `${score} ${translateUiText('分')} · ${stars % 1 ? stars.toFixed(1) : stars} ${translateUiText('星')}`;
    select.appendChild(option);
  }
  select.value = '10';
}

async function submitBookComment() {
  const comments = state.bookComments;
  if (!comments.open || comments.composeSending) return;
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  const text = String(dom.bookCommentText?.value || '').trim();
  if (!text) {
    if (dom.bookCommentsComposeHint) dom.bookCommentsComposeHint.textContent = translateUiText('评论内容不能为空');
    dom.bookCommentText?.focus();
    return;
  }
  const score = Number(dom.bookCommentScoreSelect?.value || 10);
  comments.composeSending = true;
  if (dom.bookCommentsComposeHint) dom.bookCommentsComposeHint.textContent = '';
  syncCommentComposeVisibility('book');
  try {
    await api('comment_add_book', {
      book_id: comments.bookId,
      text,
      score: Number.isFinite(score) ? score : 10,
    });
    if (dom.bookCommentText) dom.bookCommentText.value = '';
    comments.ownCommentIds = new Set();
    showToast(translateUiText('发表成功'), 'success');
    comments.items = [];
    comments.cursor = '';
    comments.hasMore = false;
    await loadBookComments({ append: false });
  } catch (error) {
    const message = translateUiText(userErrorText(error, '发表失败'));
    if (dom.bookCommentsComposeHint) dom.bookCommentsComposeHint.textContent = message;
    showToast(message, 'error');
  } finally {
    comments.composeSending = false;
    syncCommentComposeVisibility('book');
  }
}

function renderBookComments() {
  const comments = state.bookComments;
  if (!dom.bookCommentsOverlay) return;
  if (dom.bookCommentsTitle) {
    dom.bookCommentsTitle.textContent = comments.bookName
      ? `${translateUiText('书评')} · ${comments.bookName}`
      : translateUiText('书评');
  }
  if (dom.bookCommentsScore) {
    const bookScore = String(comments.bookScore || '').trim();
    const scoreText = String(comments.scoreText || '').trim();
    const scoreCount = Number(comments.scoreCount || 0);
    const score = bookScore || scoreText;
    const scoreDetail = bookScore && scoreText && /人|点评|评价/.test(scoreText)
      ? scoreText
      : scoreCount > 0
        ? `${formatNumber(scoreCount)} ${translateUiText('人评分')}`
        : '';
    dom.bookCommentsScore.textContent = score
      ? `${translateUiText('评分')} ${score}${scoreDetail ? ` · ${scoreDetail}` : ''}`
      : translateUiText('暂无评分');
  }
  dom.bookCommentsSort?.querySelectorAll('[data-comment-sort]').forEach((button) => {
    const active = button.dataset.commentSort === comments.sort;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.disabled = comments.loading;
  });

  const visibleBookItems = filterCommentItems(comments.items, comments.filter);
  if (dom.bookCommentsFilterClear) {
    dom.bookCommentsFilterClear.classList.toggle('hidden', !String(comments.filter || '').trim());
  }
  const markup = comments.items.length && !visibleBookItems.length
    ? `<div class="empty-state">${escapeHtml(translateUiText('暂无匹配的评论'))}</div>`
    : visibleBookItems.length
      ? visibleBookItems.map((item) => commentItemMarkup(item, 'book')).join('')
      : comments.loading
        ? loadingStateMarkup('正在加载书评...')
        : comments.error
          ? `<div class="empty-state error-text">${escapeHtml(comments.error)}</div>`
          : '<div class="empty-state">暂无书评。</div>';
  setHtmlIfChanged(dom.bookCommentsList, 'bookCommentsList', markup);

  if (dom.bookCommentsStatus) {
    dom.bookCommentsStatus.textContent = comments.error && comments.items.length
      ? comments.error
      : comments.total > 0
        ? `${translateUiText('共')} ${formatNumber(comments.total)} ${translateUiText('条书评')}`
        : '';
  }
  if (dom.bookCommentsLoadMoreButton) {
    dom.bookCommentsLoadMoreButton.classList.toggle('hidden', !comments.hasMore && !comments.loading);
    dom.bookCommentsLoadMoreButton.disabled = comments.loading || !comments.hasMore;
    dom.bookCommentsLoadMoreButton.textContent = translateUiText(comments.loading ? '正在加载...' : '加载更多');
  }
  syncCommentComposeVisibility('book');
}

async function loadBookComments({ append = false } = {}) {
  const comments = state.bookComments;
  if (!comments.open || !comments.bookId || comments.loading) return;
  const requestId = ++comments.requestId;
  comments.loading = true;
  comments.error = '';
  renderBookComments();
  try {
    const page = await api('book_comments', {
      book_id: comments.bookId,
      count: 20,
      cursor: append ? comments.cursor : '',
      sort: comments.sort,
    });
    if (!comments.open || requestId !== comments.requestId) return;
    const incoming = Array.isArray(page?.items) ? page.items : [];
    if (append) {
      const seen = new Set(comments.items.map((item) => String(item.comment_id || '')));
      comments.items.push(...incoming.filter((item) => {
        const id = String(item.comment_id || '');
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }));
    } else {
      comments.items = incoming;
    }
    comments.cursor = String(page?.cursor || '');
    comments.hasMore = Boolean(page?.has_more && comments.cursor);
    comments.total = Number(page?.total || comments.items.length || 0);
    comments.bookScore = String(page?.book_score || '');
    comments.scoreText = String(page?.score_text || '');
    comments.scoreCount = Number(page?.score_count || 0);
  } catch (error) {
    if (!comments.open || requestId !== comments.requestId) return;
    comments.error = translateUiText(userErrorText(error, '书评加载失败'));
  } finally {
    if (requestId === comments.requestId) {
      comments.loading = false;
      renderBookComments();
    }
  }
}

function openBookComments(returnFocus = document.activeElement) {
  const detail = state.currentDetail;
  if (!detail?.book_id || !dom.bookCommentsOverlay) {
    showToast('请先选择一本书', 'error');
    return;
  }
  state.bookComments = {
    open: true,
    bookId: String(detail.book_id),
    bookName: String(detail.book_name || detail.title || detail.book_id),
    items: [],
    cursor: '',
    hasMore: false,
    total: 0,
    bookScore: '',
    scoreText: '',
    scoreCount: 0,
    sort: 'hot',
    loading: false,
    error: '',
    filter: '',
    requestId: state.bookComments.requestId + 1,
    returnFocus,
    threads: Object.create(null),
    ownCommentIds: new Set(),
    dislikedIds: new Set(),
    composeSending: false,
  };
  if (dom.bookCommentsComposeHint) dom.bookCommentsComposeHint.textContent = '';
  if (dom.bookCommentsFilterInput) dom.bookCommentsFilterInput.value = '';
  ensureBookScoreOptions();
  dom.bookCommentsOverlay.classList.remove('hidden');
  dom.bookCommentsOverlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();
  renderBookComments();
  window.requestAnimationFrame(() => dom.bookCommentsCloseButton?.focus({ preventScroll: true }));
  void loadBookComments();
  void ensureEmoticons();
}

function closeBookComments() {
  if (!state.bookComments.open) return;
  const returnFocus = state.bookComments.returnFocus;
  state.bookComments.open = false;
  state.bookComments.loading = false;
  state.bookComments.requestId += 1;
  state.bookComments.returnFocus = null;
  dom.bookCommentsOverlay?.classList.add('hidden');
  dom.bookCommentsOverlay?.setAttribute('aria-hidden', 'true');
  syncDialogOpenState();
  restoreDialogFocus(returnFocus);
}

async function setBookCommentSort(sort) {
  if (!['hot', 'latest'].includes(sort) || state.bookComments.sort === sort) return;
  state.bookComments.sort = sort;
  state.bookComments.items = [];
  state.bookComments.cursor = '';
  state.bookComments.hasMore = false;
  state.bookComments.error = '';
  await loadBookComments();
}

// ===== 段评（段落评论） =====

function chapterParagraphEntries(text, { plainText = false, localImages = {}, paragraphIndices = [] } = {}) {
  const entries = [];
  let lineIndex = 0;
  for (const raw of String(text || '').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const paraIndex = plainText ? null : commentParagraphIndex(paragraphIndices[lineIndex]);
    lineIndex += 1;
    const epubImage = plainText ? trimmed.match(/^\[\[EPUBIMG:([0-9a-f]{64})\]\]$/) : null;
    if (epubImage && Object.prototype.hasOwnProperty.call(localImages, epubImage[1])) {
      const url = localImages[epubImage[1]];
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(url)) {
        entries.push({ index: entries.length, paraIndex, text: '', imageUrl: url });
        continue;
      }
    }
    const imgMatch = plainText ? null : trimmed.match(/^\[\[IMG:([^\]]+)\]\]$/);
    if (imgMatch) {
      const url = resolveContentUrl(imgMatch[1], '', { allowData: true });
      // An illustration whose URL cannot be resolved must not disappear from the
      // paragraph list: dropping the entry also drops its upstream comment
      // anchor, so 段评 rows for that paragraph lose 定位原文 (Issue #338).
      if (url) entries.push({ index: entries.length, paraIndex, text: '', imageUrl: url });
      else entries.push({ index: entries.length, paraIndex, text: translateUiText('插图暂时无法显示'), imageUrl: '' });
      continue;
    }
    entries.push({ index: entries.length, paraIndex, text: trimmed, imageUrl: '' });
  }
  return entries;
}

function commentParagraphIndex(value) {
  if (!['number', 'string'].includes(typeof value) || (typeof value === 'string' && !/^\d+$/.test(value))) return null;
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index <= 0xffffffff ? index : null;
}

// #464：目录顶部的“复制本章”，把当前章节的标题和正文复制成纯文本。
// 正文和阅读器里看到的一样（套用正文替换规则），插图占位行跳过；只读本机已加载的内容，不联网。
const READER_IMAGE_LINE_PATTERN = /^\[\[(?:IMG|EPUBIMG):[^\]]+\]\]$/;

function readerChapterPlainText(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const replace = globalThis.ReaderReplace?.applyActive;
  const lines = [];
  for (const raw of String(entry.content || '').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed || READER_IMAGE_LINE_PATTERN.test(trimmed)) continue;
    lines.push(typeof replace === 'function' ? replace(trimmed) : trimmed);
  }
  if (!lines.length) return '';
  const title = String(entry.title || '').trim();
  return title ? `${title}\n\n${lines.join('\n')}` : lines.join('\n');
}

function currentReaderChapterEntry() {
  const index = state.reader.currentIndex;
  if (!Number.isInteger(index) || index < 0 || state.reader.loading) return null;
  // 滚动续章时当前章可能是接上来的下一章，内容记在 autoStreamEntries 里。
  const streamed = state.reader.autoStreamEntries?.[index];
  if (streamed) return streamed;
  if (!state.reader.contentReady) return null;
  return { title: state.reader.contentTitle, content: state.reader.content };
}

async function copyCurrentReaderChapter() {
  const text = readerChapterPlainText(currentReaderChapterEntry());
  if (!text) {
    showToast('本章还没有加载完成，请稍后再试', 'info');
    return;
  }
  let copied = false;
  try { copied = await copyTextToClipboard(text); } catch (_) { copied = false; }
  showToast(copied ? '本章内容已复制到剪贴板' : '复制失败，当前环境不支持写入剪贴板', copied ? 'success' : 'error');
}

function currentReaderChapter() {
  const chapters = state.reader.chapters || [];
  return chapters[state.reader.currentIndex] || null;
}

async function ensureParaCommentCounts(itemId, { refresh = false } = {}) {
  const key = String(itemId || '');
  if (!key || !state.reader.open || !state.reader.bookId || isLocalBook(state.reader.bookId)) return;
  //切片 harness 可能不含该函数：缺失时视为启用。
  if (!isParaCommentsEnabled()) return;
  const cached = state.paraCommentCounts[key];
  if (!refresh && cached && (!cached.failed || cached.retryAfter > Date.now())) return cached;
  if (state.paraCommentCountsPending[key]) return state.paraCommentCountsPending[key];
  const bookId = state.reader.bookId;
  const pending = Promise.resolve().then(async () => {
    try {
      const result = await api('paragraph_comment_counts', { book_id: bookId, item_id: key, item_version: '1' });
      const byPara = Object.create(null);
      for (const [rawIndex, count] of Object.entries(result?.by_para || {})) {
        const index = commentParagraphIndex(rawIndex);
        if (index !== null && Number.isSafeInteger(count) && count >= 0) byPara[index] = count;
      }
      state.paraCommentCounts[key] = {
        total: Number(result?.total || 0), byPara, itemVersion: String(result?.item_version || '1'),
      };
    } catch (error) {
      // Never turn a network/schema failure into a permanently cached zero.
      state.paraCommentCounts[key] = {
        byPara: Object.create(null), failed: true, error: String(error?.message || error), retryAfter: Date.now() + 30000,
      };
    } finally {
      delete state.paraCommentCountsPending[key];
      decorateVisibleParaBubbles();
      updateReaderParaCommentsButton();
    }
    return state.paraCommentCounts[key];
  });
  state.paraCommentCountsPending[key] = pending;
  return pending;
}

function isParaCommentsEnabled() {
  return typeof readParaCommentsEnabled !== 'function' || readParaCommentsEnabled();
}

function isParaBadgeVisible() {
  return (typeof readShowParaBadges !== 'function' || readShowParaBadges()) && isParaCommentsEnabled();
}

function paraBubbleMarkup(paraIndex, count) {
  const label = translateUiText('段评');
  if (count > 0 && isParaBadgeVisible()) {
    return `<button class="reader-para-badge" type="button" data-para-index="${paraIndex}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}${escapeHtml(formatNumber(count))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V4a1 1 0 0 1 1-1z"/></svg>${escapeHtml(formatNumber(count))}</button>`;
  }
  return '';
}

function decorateParaBubbles(section) {
  if (!section) return;
  const chapterIndex = Number(section.dataset.chapterIndex);
  const itemId = String(state.reader.chapters?.[chapterIndex]?.item_id || '');
  const counts = itemId ? state.paraCommentCounts[itemId] : null;
  section.querySelectorAll('.reader-paragraph[data-comment-para-index]').forEach((paragraph) => {
    const slot = paragraph.querySelector('[data-para-slot]');
    if (!slot) return;
    const index = commentParagraphIndex(paragraph.dataset.commentParaIndex);
    const count = counts ? Number(counts.byPara[index] || 0) : 0;
    const markup = paraBubbleMarkup(index, count);
    if (slot.dataset.markup === markup) return;
    slot.dataset.markup = markup;
    slot.innerHTML = markup;
  });
}

function decorateVisibleParaBubbles() {
  dom.readerContentInner
    ?.querySelectorAll('.reader-chapter-section')
    .forEach((section) => decorateParaBubbles(section));
  updateReaderParaCommentsButton();
}

function attachParaCommentLayer(chapterIndex) {
  if (!state.reader.open) return;
  const section = readerChapterSectionByIndex(chapterIndex);
  if (section) decorateParaBubbles(section);
  const itemId = String(state.reader.chapters?.[chapterIndex]?.item_id || '');
  if (itemId) void ensureParaCommentCounts(itemId);
  updateReaderParaCommentsButton();
}

function updateReaderParaCommentsButton() {
  if (!dom.readerParaCommentsButton) return;
  if (!isParaCommentsEnabled()) {
    dom.readerParaCommentsButton.hidden = true;
    dom.readerParaCommentsButton.hidden = true;
    dom.readerParaCommentsButton.disabled = true;
    dom.readerParaCommentsButton.textContent = translateUiText('段评');
    return;
  }
  const chapter = currentReaderChapter();
  const counts = chapter ? state.paraCommentCounts[String(chapter.item_id || '')] : null;
  const total = Number(counts?.total || 0);
  const label = translateUiText('段评');
  dom.readerParaCommentsButton.textContent = total > 0 ? `${label} ${formatNumber(total)}` : label;
  dom.readerParaCommentsButton.hidden = isLocalBook(state.reader.bookId);
  dom.readerParaCommentsButton.disabled = !state.reader.open || !chapter || state.reader.loading
    || !state.reader.contentReady || isLocalBook(state.reader.bookId);
}

function chapterParagraphEntriesFromSection(section) {
  if (!section) return null;
  const paragraphs = [...section.querySelectorAll('.reader-paragraph[data-comment-para-index]')];
  if (!paragraphs.length) return null;
  return paragraphs.map((paragraph) => ({
    index: commentParagraphIndex(paragraph.dataset.commentParaIndex),
    text: paragraph.querySelector('.reader-paragraph-text')?.textContent || '',
  })).filter((entry, index, entries) => entry.index !== null && entries.findIndex((other) => other.index === entry.index) === index);
}

function openParaComments({ paraIndex = null, paraContent = '', chapterIndex = null, returnFocus = document.activeElement } = {}) {
  if (isLocalBook(state.reader.bookId)) return;
  if (!state.reader.open || !state.reader.bookId || !dom.paragraphCommentsOverlay) {
    showToast(translateUiText('请先打开阅读章节'), 'error');
    return;
  }
  const targetIndex = Number.isInteger(Number(chapterIndex)) && chapterIndex !== null
    ? Number(chapterIndex)
    : state.reader.currentIndex;
  const chapter = state.reader.chapters?.[targetIndex] || null;
  const itemId = String(chapter?.item_id || '');
  if (!itemId) {
    showToast(translateUiText('章节尚未加载'), 'error');
    return;
  }
  const section = readerChapterSectionByIndex(targetIndex);
  pauseReaderAuto();
  const options = chapterParagraphEntriesFromSection(section)
    || (targetIndex === state.reader.currentIndex && state.reader.contentReady && !state.reader.loading
      ? chapterParagraphEntries(state.reader.content, { paragraphIndices: state.reader.paragraphIndices })
        .filter((entry) => entry.paraIndex !== null).map((entry) => ({ ...entry, index: entry.paraIndex })) : []);
  state.paraComments = {
    open: true,
    bookId: String(state.reader.bookId),
    bookName: String(state.reader.bookName || ''),
    itemId,
    chapterIndex: targetIndex,
    counts: null,
    itemVersion: '1',
    chapterTitle: String(
      chapter?.title || translateUiText(`第${targetIndex + 1}章`),
    ),
    items: [],
    cursor: '0',
    hasMore: false,
    total: 0,
    sort: 'hot',
    paraIndex: commentParagraphIndex(paraIndex),
    paraContent: String(paraContent || ''),
    keyword: '',
    paraOptions: options,
    threads: Object.create(null),
    ownCommentIds: new Set(),
    dislikedIds: new Set(),
    loading: false,
    sending: false,
    error: '',
    requestId: state.paraComments.requestId + 1,
    returnFocus,
  };
  if (dom.paragraphCommentsComposeHint) dom.paragraphCommentsComposeHint.textContent = '';
  if (dom.paragraphCommentText) dom.paragraphCommentText.value = '';
  if (dom.paragraphCommentsFilterInput) dom.paragraphCommentsFilterInput.value = '';
  dom.paragraphCommentsOverlay.classList.remove('hidden');
  dom.paragraphCommentsOverlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();
  renderParaComments();
  window.requestAnimationFrame(() => dom.paragraphCommentsCloseButton?.focus({ preventScroll: true }));
  void loadParaComments({ append: false });
  void ensureEmoticons();
}

function closeParaComments() {
  if (!state.paraComments.open) return;
  const returnFocus = state.paraComments.returnFocus;
  state.paraComments.open = false;
  state.paraComments.loading = false;
  state.paraComments.requestId += 1;
  state.paraComments.returnFocus = null;
  for (const thread of Object.values(state.paraComments.threads)) {
    thread.open = false;
    thread.requestId += 1;
  }
  dom.paragraphCommentsOverlay?.classList.add('hidden');
  dom.paragraphCommentsOverlay?.setAttribute('aria-hidden', 'true');
  syncDialogOpenState();
  restoreDialogFocus(returnFocus);
}

async function setParaCommentSort(sort) {
  if (!['hot', 'latest'].includes(sort) || state.paraComments.sort === sort) return;
  state.paraComments.sort = sort;
  state.paraComments.items = [];
  state.paraComments.cursor = '0';
  state.paraComments.hasMore = false;
  state.paraComments.error = '';
  state.paraComments.total = 0;
  state.paraComments.threads = Object.create(null);
  await loadParaComments({ append: false });
}

async function selectParaComment(index) {
  const panel = state.paraComments;
  panel.paraIndex = commentParagraphIndex(index);
  panel.paraContent = panel.paraOptions.find((entry) => entry.index === panel.paraIndex)?.text || '';
  panel.items = [];
  panel.cursor = '0';
  panel.hasMore = false;
  panel.total = 0;
  panel.threads = Object.create(null);
  await loadParaComments({ append: false });
}

function locateParagraphComment(index, endIndex = index) {
  const panel = state.paraComments;
  const paraIndex = commentParagraphIndex(index);
  if (paraIndex === null || !state.reader.open || state.reader.bookId !== panel.bookId) return;
  const section = readerChapterSectionByIndex(panel.chapterIndex);
  const paragraph = section?.querySelector(`.reader-paragraph[data-comment-para-index="${paraIndex}"]`);
  if (!paragraph) {
    showToast(translateUiText('原文段落尚未加载或无法定位'), 'error');
    return;
  }
  pauseReaderAuto();
  closeParaComments();
  paragraph.scrollIntoView({ block: 'center', behavior: 'instant' });
  paragraph.setAttribute('tabindex', '-1');
  paragraph.focus({ preventScroll: true });
  const end = Math.max(paraIndex, commentParagraphIndex(endIndex) ?? paraIndex);
  const highlighted = end > paraIndex
    ? [...section.querySelectorAll('.reader-paragraph[data-comment-para-index]')].filter((element) => {
      const anchor = commentParagraphIndex(element.dataset.commentParaIndex);
      return anchor !== null && anchor >= paraIndex && anchor <= end;
    }) : [paragraph];
  highlighted.forEach((element) => element.classList.add('reader-para-located'));
  window.setTimeout(() => highlighted.forEach((element) => element.classList.remove('reader-para-located')), 2500);
  syncReaderAutoStreamActiveChapter();
}

async function loadParaComments({ append = false } = {}) {
  const panel = state.paraComments;
  if (!panel.open || !panel.bookId || !panel.itemId || (append && panel.loading)) return;
  const requestId = ++panel.requestId;
  const paraIndex = panel.paraIndex;
  const sentCursor = append ? panel.cursor : '0';
  panel.loading = true;
  panel.error = '';
  renderParaComments();
  try {
    const counts = await ensureParaCommentCounts(panel.itemId, {
      refresh: Boolean(panel.counts?.failed || state.paraCommentCounts?.[panel.itemId]?.failed),
    });
    if (state.paraComments !== panel || !panel.open || requestId !== panel.requestId) return;
    panel.counts = counts;
    if (!counts || counts.failed) throw new Error(counts?.error || translateUiText('段评统计加载失败'));
    panel.itemVersion = counts.itemVersion;
    if (paraIndex === null) {
      // Chapter overview is a directory of exact upstream counts. Sampling the
      // old chapter-comment feed cannot represent all paragraph comments.
      panel.items = [];
      panel.total = counts.total;
      panel.hasMore = false;
      panel.cursor = '0';
      return;
    }
    const page = await api('paragraph_comments', {
      book_id: panel.bookId,
      item_id: panel.itemId,
      para_index: paraIndex,
      item_version: panel.itemVersion,
      count: 20,
      cursor: sentCursor,
      sort: panel.sort,
    });
    if (state.paraComments !== panel || !panel.open || requestId !== panel.requestId) return;
    const incoming = Array.isArray(page?.items) ? page.items : [];
    if (append) {
      const seen = new Set(panel.items.map((item) => String(item.comment_id || '')));
      panel.items.push(...incoming.filter((item) => {
        const id = String(item.comment_id || '');
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }));
    } else {
      panel.items = incoming;
    }
    panel.cursor = String(page?.cursor || '');
    panel.hasMore = Boolean(page?.has_more && panel.cursor && panel.cursor !== sentCursor);
    panel.total = Number(page?.total ?? panel.items.length);
  } catch (error) {
    if (state.paraComments !== panel || !panel.open || requestId !== panel.requestId) return;
    panel.error = translateUiText(userErrorText(error, '段评加载失败'));
  } finally {
    if (state.paraComments === panel && requestId === panel.requestId) {
      panel.loading = false;
      renderParaComments();
    }
  }
}

function syncParaComposeParaSelect() {
  const select = dom.paragraphCommentParaSelect;
  if (!select) return;
  const panel = state.paraComments;
  const signature = `${panel.itemId}:${panel.paraOptions.length}`;
  if (select.dataset.signature !== signature) {
    select.dataset.signature = signature;
    select.innerHTML = panel.paraOptions
      .map((entry) => {
        const preview = entry.text
          ? escapeHtml(entry.text.length > 24 ? `${entry.text.slice(0, 24)}…` : entry.text)
          : escapeHtml(`[${translateUiText('预览图片')}]`);
        return `<option value="${entry.index}">${escapeHtml(translateUiText(`第${entry.index + 1}段`))} · ${preview}</option>`;
      })
      .join('');
  }
  const wanted = panel.paraIndex ?? Number(select.value || 0);
  if (panel.paraOptions.some((entry) => entry.index === wanted)) {
    select.value = String(wanted);
  }
}

function renderParaComments() {
  const panel = state.paraComments;
  if (!dom.paragraphCommentsOverlay) return;
  if (dom.paragraphCommentsTitle) {
    dom.paragraphCommentsTitle.textContent = panel.chapterTitle
      ? `${translateUiText('段评')} · ${panel.chapterTitle}`
      : translateUiText('段评');
  }
  if (dom.paragraphCommentsSubtitle) {
    dom.paragraphCommentsSubtitle.textContent = panel.bookName || '';
  }
  dom.paragraphCommentsSort?.querySelectorAll('[data-para-sort]').forEach((button) => {
    const active = button.dataset.paraSort === panel.sort;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.disabled = panel.paraIndex === null;
  });
  const filtered = panel.paraIndex !== null;
  if (dom.paragraphCommentsFilterChip) {
    dom.paragraphCommentsFilterChip.classList.toggle('hidden', !filtered);
    if (dom.paragraphCommentsFilterText && filtered) {
      dom.paragraphCommentsFilterText.textContent = translateUiText(`第${panel.paraIndex + 1}段`);
    }
  }
  if (dom.paragraphCommentsQuote) {
    const quote = String(panel.paraContent || '').trim();
    dom.paragraphCommentsQuote.classList.toggle('hidden', !(filtered && quote));
    dom.paragraphCommentsQuote.textContent = filtered && quote
      ? (quote.length > 120 ? `${quote.slice(0, 120)}…` : quote)
      : '';
  }
  syncParaComposeParaSelect();
  syncCommentComposeVisibility('para');

  const visibleItems = filterCommentItems(panel.items, panel.keyword);
  const keywordActive = Boolean(String(panel.keyword || '').trim());
  const overview = !filtered && panel.counts && !panel.counts.failed
    ? Object.entries(panel.counts.byPara).filter(([, count]) => count > 0)
      .sort(([left], [right]) => Number(left) - Number(right))
      .map(([rawIndex, count]) => {
        const index = commentParagraphIndex(rawIndex);
        if (index === null) return '';
        const entry = panel.paraOptions.find((entry) => entry.index === index);
        const preview = String(entry?.text || '').slice(0, 120);
        return `<article class="para-overview-item"><button type="button" class="comment-action-button" data-caction="select-paragraph" data-para-index="${index}">${escapeHtml(translateUiText(`第${index + 1}段`))} · ${escapeHtml(formatNumber(count))} ${escapeHtml(translateUiText('条段评'))}</button><p>${escapeHtml(preview)}</p>${entry ? `<button type="button" class="comment-action-button" data-caction="locate-paragraph" data-para-index="${index}">${escapeHtml(translateUiText('定位原文'))}</button>` : ''}</article>`;
      }).join('') : '';
  const markup = filtered && visibleItems.length
    ? visibleItems.map((item) => commentItemMarkup(item, 'para')).join('')
    : filtered && panel.items.length && !visibleItems.length
      ? `<div class="empty-state">${escapeHtml(translateUiText('暂无匹配的评论'))}</div>`
      : panel.loading
      ? loadingStateMarkup('正在加载段评...')
      : panel.error
        ? `<div class="empty-state error-text">${escapeHtml(panel.error)}</div>`
        : overview || `<div class="empty-state">${escapeHtml(translateUiText('暂无段评。'))}</div>`;
  setHtmlIfChanged(dom.paragraphCommentsList, 'paragraphCommentsList', markup);

  if (dom.paragraphCommentsStatus) {
    dom.paragraphCommentsStatus.textContent = panel.error && panel.items.length
      ? panel.error
      : keywordActive
        ? `${translateUiText('当前筛选')} ${formatNumber(visibleItems.length)}/${formatNumber(panel.items.length)}`
        : panel.total > 0
          ? `${translateUiText('共')} ${formatNumber(panel.total)} ${translateUiText('条段评')}${filtered ? '' : ` · ${translateUiText('本章段评概览')}`}`
          : '';
  }
  if (dom.paragraphCommentsLoadMoreButton) {
    dom.paragraphCommentsLoadMoreButton.classList.toggle('hidden', !panel.hasMore && !panel.loading && !panel.error);
    dom.paragraphCommentsLoadMoreButton.disabled = panel.loading || (!panel.hasMore && !panel.error);
    dom.paragraphCommentsLoadMoreButton.textContent = translateUiText(panel.loading ? '正在加载...' : panel.error ? '重试' : '加载更多');
  }
}

async function submitParagraphComment() {
  const panel = state.paraComments;
  if (!panel.open || panel.sending) return;
  if (!commentWriteAvailable()) {
    showToast(translateUiText('请先登录'), 'error');
    return;
  }
  const text = String(dom.paragraphCommentText?.value || '').trim();
  if (!text) {
    if (dom.paragraphCommentsComposeHint) dom.paragraphCommentsComposeHint.textContent = translateUiText('评论内容不能为空');
    dom.paragraphCommentText?.focus();
    return;
  }
  const selectValue = Number(dom.paragraphCommentParaSelect?.value);
  const paraIndex = Number.isInteger(selectValue) && selectValue >= 0
    ? selectValue
    : (panel.paraIndex ?? -1);
  const entry = panel.paraOptions.find((option) => option.index === paraIndex);
  if (!entry) {
    const message = translateUiText('请先选择要评论的段落');
    if (dom.paragraphCommentsComposeHint) dom.paragraphCommentsComposeHint.textContent = message;
    showToast(message, 'error');
    return;
  }
  panel.sending = true;
  if (dom.paragraphCommentsComposeHint) dom.paragraphCommentsComposeHint.textContent = '';
  syncCommentComposeVisibility('para');
  try {
    await api('comment_add_paragraph', {
      book_id: panel.bookId,
      item_id: panel.itemId,
      text,
      para_index: entry.index,
      para_content: entry.text || '',
      item_version: panel.itemVersion || '1',
    });
    if (dom.paragraphCommentText) dom.paragraphCommentText.value = '';
    showToast(translateUiText('发表成功'), 'success');
    const counts = state.paraCommentCounts[panel.itemId];
    if (counts) {
      counts.byPara[entry.index] = (counts.byPara[entry.index] || 0) + 1;
      counts.total = Number(counts.total || 0) + 1;
    } else {
      state.paraCommentCounts[panel.itemId] = {
        total: 1,
        byPara: { [entry.index]: 1 },
        complete: false,
      };
    }
    decorateVisibleParaBubbles();
    panel.paraIndex = entry.index;
    panel.paraContent = entry.text || '';
    panel.items = [];
    panel.cursor = '0';
    panel.hasMore = false;
    await loadParaComments({ append: false });
  } catch (error) {
    const message = translateUiText(userErrorText(error, '发表失败'));
    if (dom.paragraphCommentsComposeHint) dom.paragraphCommentsComposeHint.textContent = message;
    showToast(message, 'error');
  } finally {
    panel.sending = false;
    syncCommentComposeVisibility('para');
    renderParaComments();
  }
}

function renderHistory() {
  // Issue #430：阅读历史分页和下载历史共用这个页面，切页、推送时一起刷新。
  syncHistoryMode();
  renderReadingHistory();
  const currentHistoryIds = new Set(
    (state.history.items || [])
      .map((item) => String(item.record_id || '').trim())
      .filter(Boolean),
  );
  for (const recordId of state.historySelection) {
    if (!currentHistoryIds.has(recordId)) state.historySelection.delete(recordId);
  }
  const filter = state.historyFilter.trim().toLowerCase();
  const allJobs = state.jobs || [];
  // Issue #366：批量下载任务（根任务）创建时不带作者信息，子任务开始下载后
  // 才由后端回填；历史页的根行从子任务继承第一个作者，避免显示「未知作者」。
  const firstChildAuthor = new Map();
  for (const job of allJobs) {
    const parentId = String(job.parent_id || '');
    const author = String(job.author || '').trim();
    if (parentId && author && !firstChildAuthor.has(parentId)) {
      firstChildAuthor.set(parentId, author);
    }
  }
  const runningItems = allJobs.map((job) => ({
    source: 'job',
    record_id: job.id,
    job_id: job.id,
    kind: job.kind || '',
    book_id: job.book_id || '',
    book_name: job.kind === 'batch' ? '批量下载任务' : (job.book_name || job.book_id || '下载任务'),
    author: job.author || firstChildAuthor.get(job.id) || '',
    file_format: job.file_format || '',
    save_path: job.output_path || job.result?.output_path || job.save_dir || '',
    folder_path: job.result?.save_dir || job.save_dir || '',
    download_time: job.updated_at || job.created_at || '',
    status: job.status || '',
    message: job.error || job.message || '',
    progress: Number(job.progress || 0),
    progress_done: Number(job.progress_done || 0),
    progress_total: Number(job.progress_total || 0),
    progress_groups: Number(job.progress_groups || 0),
    progress_groups_done: Number(job.progress_groups_done || 0),
    file_exists: Boolean(job.output_path || job.result?.output_path),
    missing_chapters: Array.isArray(job.missing_chapters) ? job.missing_chapters.length : 0,
    can_retry: isRetryableLocalJob(job),
  }));
  const historyItems = (state.history.items || []).map((item) => ({ ...item, source: 'history' }));
  const seenHistoryKeys = new Set(historyItems.map((item) => `${item.book_id || ''}:${item.file_format || ''}`));
  const mergedItems = [
    // #326 同书同格式已有历史落盘时，不再重复显示终态任务行
    // （失败/完成旧任务由后端裁剪，此处再做视觉合并兜底）。
    ...runningItems.filter((item) => !seenHistoryKeys.has(`${item.book_id || ''}:${item.file_format || ''}`) || !isTerminalLocalJobStatus(item.status)),
    ...historyItems,
  ];
  const items = mergedItems.filter((item) => {
    if (!filter) return true;
    return [item.book_name, item.author, item.book_id, item.save_path, item.message].some((value) => String(value || '').toLowerCase().includes(filter));
  });
  const selectableItems = items.filter((item) => item.source === 'history' && item.record_id);
  const updateCheck = state.history.update_check || {};
  const checkTotal = Number(updateCheck.total || 0);
  const checkChecked = Number(updateCheck.checked || 0);
  if (dom.historyCheckUpdatesButton) {
    dom.historyCheckUpdatesButton.disabled = Boolean(state.history.checking_updates);
    dom.historyCheckUpdatesButton.textContent = state.history.checking_updates && checkTotal > 0
      ? `${translateUiText('正在检查书籍更新...')}（${checkChecked}/${checkTotal}）`
      : translateUiText(state.history.checking_updates ? '正在检查书籍更新...' : '检查书籍更新');
  }
  if (dom.historyRedownloadUpdatedButton) dom.historyRedownloadUpdatedButton.disabled = !(state.history.items || []).some((item) => item.update_status === 'available');
  if (dom.historyRedownloadSelectedButton) dom.historyRedownloadSelectedButton.disabled = state.historySelection.size === 0;
  // Issue #356：表头全选框在手机布局里被隐藏，按钮区补上全选 / 反选 / 选中可更新。
  if (dom.historySelectAllButton) dom.historySelectAllButton.disabled = selectableItems.length === 0;
  if (dom.historyInvertSelectionButton) dom.historyInvertSelectionButton.disabled = selectableItems.length === 0;
  if (dom.historySelectUpdatableButton) dom.historySelectUpdatableButton.disabled = !selectableItems.some((item) => item.update_status === 'available');
  const allVisibleSelected = selectableItems.length > 0
    && selectableItems.every((item) => state.historySelection.has(String(item.record_id)));
  if (dom.historyDeleteSelectedButton) {
    const selectedCount = state.historySelection.size;
    dom.historyDeleteSelectedButton.disabled = selectedCount === 0;
    dom.historyDeleteSelectedButton.textContent = selectedCount
      ? `${translateUiText('删除选中文档')}（${selectedCount}）`
      : translateUiText('删除选中文档');
  }
  // Issue #364：批量「仅删除下载记录，不删文件」入口，与删除选中文档共用勾选状态。
  if (dom.historyRemoveSelectedButton) {
    const selectedCount = state.historySelection.size;
    dom.historyRemoveSelectedButton.disabled = selectedCount === 0;
    dom.historyRemoveSelectedButton.textContent = selectedCount
      ? `${translateUiText('删除选中记录')}（${selectedCount}）`
      : translateUiText('删除选中记录');
  }

  // Issue #348：标签写的是「当前任务」，就只能数还没结束的任务。之前这里数
  // state.jobs 全长，把最近保留的 100 条已完成/已失败任务也算进去，导致明明
  // 没有任务在跑却显示 +1，且「清空缺失记录」前后忽大忽小。
  const currentTaskCount = runningItems.filter((item) => !isTerminalLocalJobStatus(item.status)).length;

  const summaryMarkup = `
    <div class="summary-chip"><div class="summary-chip-label">历史记录</div><div class="summary-chip-value">${escapeHtml(formatNumber(state.history.summary.total || 0))}</div></div>
    <div class="summary-chip"><div class="summary-chip-label">当前任务</div><div class="summary-chip-value">${escapeHtml(formatNumber(currentTaskCount))}</div></div>
    <div class="summary-chip"><div class="summary-chip-label">文件仍存在</div><div class="summary-chip-value">${escapeHtml(formatNumber(state.history.summary.existing || 0))}</div></div>
    <div class="summary-chip"><div class="summary-chip-label">文件缺失</div><div class="summary-chip-value">${escapeHtml(formatNumber(state.history.summary.missing || 0))}</div></div>
    ${state.history.checking_updates && checkTotal > 0 ? `<div class="summary-chip"><div class="summary-chip-label">检查进度</div><div class="summary-chip-value">${escapeHtml(formatNumber(checkChecked))}/${escapeHtml(formatNumber(checkTotal))}</div></div>` : ''}
  `;
  setHtmlIfChanged(dom.historySummary, 'historySummary', summaryMarkup);
  if (state.history.checking_updates && !state.historyUpdatePollTimer) {
    state.historyUpdatePollTimer = window.setInterval(() => { void refreshHistory(); }, 2500);
  } else if (!state.history.checking_updates && state.historyUpdatePollTimer) {
    window.clearInterval(state.historyUpdatePollTimer);
    state.historyUpdatePollTimer = 0;
  }

  // Issue #393: while a book-update check is running the backend broadcasts
  // progress after every book. Rebuilding the whole history table (potentially
  // thousands of rows) on every broadcast froze/whitened the WebView, so keep
  // the already rendered table in place and only refresh the progress chrome
  // (button text + summary chip) handled above. The table is rebuilt once when
  // the check finishes (checking_updates becomes false).
  if (state.history.checking_updates && renderCache.historyTableWrap) {
    return;
  }
  // 审查：一条记录都没有时收起工具栏，给「去找书」；开了筛选才说没有符合条件的。
  const historyEmpty = !items.length && !filter && !(state.history.items || []).length && !allJobs.length;
  dom.historyTableWrap?.closest('.history-panel')?.classList.toggle('history-is-empty', historyEmpty);
  if (historyEmpty) {
    setHtmlIfChanged(dom.historyTableWrap, 'historyTableWrap', '<div class="empty-state history-empty-state"><div>还没有下载过书。搜到想看的书，在详情页点「下载」就会出现在这里。</div><div class="empty-state-actions"><button class="accent-button" type="button" data-action="history-empty-go-search">去找书</button></div></div>');
    return;
  }
  if (!items.length) {
    setHtmlIfChanged(dom.historyTableWrap, 'historyTableWrap', `<div class="empty-state">没有符合条件的记录，换个筛选词试试。</div>`);
    return;
  }

  const tableMarkup = `
    ${items.some((item) => item.source === 'job') ? `<div class="history-progress-toolbar"><span>${escapeHtml(translateUiText('进度显示'))}</span>${jobProgressModeSwitchMarkup()}</div>` : ''}
    <table class="history-table">
      <thead><tr><th><label class="history-select-all"><input type="checkbox" data-action="toggle-history-all" ${allVisibleSelected ? 'checked' : ''} ${selectableItems.length ? '' : 'disabled'} aria-label="${escapeHtml(translateUiText('全选当前文档'))}"><span>书籍</span></label></th><th>作者</th><th>格式</th><th>下载时间</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        ${items.map((item) => historyRowMarkup(item)).join('')}
      </tbody>
    </table>
  `;
  setHtmlIfChanged(dom.historyTableWrap, 'historyTableWrap', tableMarkup);
}

function historyRowMarkup(item) {
  if (item.source === 'job') {
    const status = String(item.status || '');
    const canPause = !isTerminalLocalJobStatus(status) && !isPausedLocalJobStatus(status);
    const canResume = isPausedLocalJobStatus(status);
    const canCancel = !isTerminalLocalJobStatus(status);
    const canRetry = Boolean(item.can_retry);
    const canRead = Boolean(item.book_id) && !isLocalBook(item.book_id) && isSuccessfulLocalJobStatus(status);
    const canDelete = isTerminalLocalJobStatus(status);
    // UI refresh：行内只留主操作（暂停 / 继续 / 重试 / 阅读），取消、打开目录、删除记录
    // 收进“更多”菜单；data-action 与事件处理保持不变。
    const primaryActions = [
      canPause ? `<button class="history-action" type="button" data-action="pause-job" data-job-id="${escapeHtml(item.job_id)}">暂停</button>` : '',
      canResume ? `<button class="history-action" type="button" data-action="resume-job" data-job-id="${escapeHtml(item.job_id)}">继续</button>` : '',
      canRetry ? `<button class="history-action" type="button" data-action="retry-job" data-job-id="${escapeHtml(item.job_id)}">${item.kind === 'offline' ? '继续缓存' : '重试'}${item.missing_chapters ? `（${item.missing_chapters}章）` : ''}</button>` : '',
      canRead ? `<button class="history-action" type="button" data-action="read-book" data-book-id="${escapeHtml(item.book_id)}" data-book-name="${encodeData(item.book_name || '')}">阅读</button>` : '',
    ].filter(Boolean).join('');
    const moreActions = [
      item.folder_path && !isMobileShell() ? `<button class="history-action menu-item" type="button" role="menuitem" data-action="open-folder" data-path="${encodeData(item.folder_path)}">打开目录</button>` : '',
      canCancel ? `<button class="history-action menu-item danger-button" type="button" role="menuitem" data-action="cancel-job" data-job-id="${escapeHtml(item.job_id)}">取消</button>` : '',
      // Issue #364：终态任务可单独删除记录，不必再「清空记录」。
      canDelete ? `<button class="history-action menu-item danger-button" type="button" role="menuitem" data-action="delete-job" data-job-id="${escapeHtml(item.job_id)}">删除记录</button>` : '',
    ].filter(Boolean).join('');
    const actionMarkup = primaryActions + (moreActions ? historyRowMoreMenuMarkup(moreActions) : '');
    const partialHint = isPartialLocalJobStatus(status) && item.missing_chapters
      ? `<div class="history-meta warning-text">已保存部分内容，仍有 ${item.missing_chapters} 个章节未下载成功</div>`
      : '';
    return `
      <tr>
        <td data-label="书籍"><div class="history-title">${escapeHtml(formatBookDisplayLabel(item.book_name || '', item.author || '', item.book_id || '', item.book_name || item.book_id || '下载任务'))}</div><div class="history-meta" title="${escapeHtml(formatStoragePathForDisplay(item.message || item.save_path || ''))}">${escapeHtml(formatStoragePathForDisplay(item.message || item.save_path || ''))}</div>${partialHint}</td>
        <td data-label="作者">${escapeHtml(item.author || '未知作者')}</td>
        <td data-label="格式">${escapeHtml(String(item.file_format || '').toUpperCase())}</td>
        <td data-label="下载时间">${escapeHtml(formatDate(item.download_time))}</td>
        <td data-label="状态"><span class="status-pill ${escapeHtml(statusTone(status))}">${escapeHtml(localJobLabel(status))}</span><div class="progress-track"><div class="progress-bar" style="width:${Math.max(2, item.progress || 0)}%"></div></div><div class="history-meta">${escapeHtml(translateUiText(jobProgressModeText(item)))}</div></td>
        <td data-label="操作"><div class="history-actions">${actionMarkup}</div></td>
      </tr>
    `;
  }
  const recordId = String(item.record_id || '');
  const selected = state.historySelection.has(recordId);
  return `
    <tr>
      <td data-label="书籍"><div class="history-book-heading"><label class="history-select-hit"><input class="history-select-checkbox" type="checkbox" data-action="toggle-history-selection" data-record-id="${escapeHtml(recordId)}" ${selected ? 'checked' : ''} aria-label="${escapeHtml(`选择 ${item.book_name || item.book_id || '未知书籍'}`)}"></label><div class="history-title" title="${escapeHtml(formatBookDisplayLabel(item.book_name || '', item.author || '', item.book_id || '', item.book_name || item.book_id || '未知书籍'))}">${escapeHtml(item.book_name || item.book_id || '未知书籍')}</div></div><div class="history-meta" title="${escapeHtml(formatStoragePathForDisplay(item.save_path || ''))}">${escapeHtml(formatStoragePathForDisplay(item.save_path || ''))}</div></td>
      <td data-label="作者">${escapeHtml(item.author || '未知作者')}</td>
      <td data-label="格式">${escapeHtml(String(item.file_format || '').toUpperCase())}</td>
      <td data-label="下载时间">${escapeHtml(formatDate(item.download_time))}</td>
      <td data-label="状态"><span class="status-pill ${item.file_exists ? 'success' : 'warning'}">${escapeHtml(item.file_exists ? '文件存在' : '文件缺失')}</span><div class="history-meta ${item.update_status === 'available' ? 'warning-text' : ''}" title="${escapeHtml(item.update_error || '')}">${escapeHtml(translateUiText(window.LocalBackendViewModel.downloadUpdateLabel(item)))}</div></td>
      <td data-label="操作">
        <div class="history-actions">
          <button class="history-action" type="button" data-action="open-path" data-path="${encodeData(item.save_path || '')}">${isMobileShell() ? '分享 / 打开' : '打开文件'}</button>
          ${item.book_id && !isLocalBook(item.book_id) ? `<button class="history-action" type="button" data-action="read-book" data-book-id="${escapeHtml(item.book_id)}" data-record-id="${escapeHtml(recordId)}" data-book-name="${encodeData(item.book_name || '')}">阅读</button>` : ''}
          ${historyRowMoreMenuMarkup(`
            ${isMobileShell() ? '' : `<button class="history-action menu-item" type="button" role="menuitem" data-action="open-folder" data-path="${encodeData(item.folder_path || item.save_path || '')}">打开目录</button>`}
            <button class="history-action menu-item" type="button" role="menuitem" data-action="redownload-history" data-record-id="${escapeHtml(recordId)}">重新下载</button>
            <button class="history-action menu-item danger-button" type="button" role="menuitem" data-action="delete-history" data-record-id="${escapeHtml(recordId)}">仅删除记录</button>
            ${item.file_exists && ['txt', 'epub'].includes(String(item.file_format || '').toLowerCase()) ? `<button class="history-action menu-item" type="button" role="menuitem" data-action="rename-history-document" data-record-id="${escapeHtml(recordId)}">重命名文件</button>` : ''}
            <button class="history-action menu-item danger-button" type="button" role="menuitem" data-action="delete-history-document" data-record-id="${escapeHtml(recordId)}">删除文档</button>
          `)}
        </div>
      </td>
    </tr>
  `;
}

// UI refresh：行内次要操作的“更多”菜单。沿用 toggle-row-delete-menu 钩子与
// .history-row-delete-menu 类，打开 / 关闭 / 定位逻辑无需改动。
function historyRowMoreMenuMarkup(itemsMarkup) {
  return `<div class="menu-anchor history-row-more">`
    + `<button class="history-action history-more-button" type="button" data-action="toggle-row-delete-menu" aria-haspopup="menu" aria-expanded="false" aria-label="更多操作">更多 <span class="menu-caret" aria-hidden="true">▾</span></button>`
    + `<div class="menu-popup history-row-delete-menu history-row-more-menu hidden" role="menu" aria-label="更多操作" hidden>${itemsMarkup}</div>`
    + `</div>`;
}

function jobDrawerAllowedOnView() {
  const scope = window.AppAppearance.normalizeSettings(state.settingsForm || {}).task_progress_scope;
  if (scope === 'hidden') return false;
  if (scope === 'history') return state.activeView === 'history';
  return true;
}

function renderJobDrawer() {
  const job = currentActiveJob();
  if (!job || !jobDrawerAllowedOnView()) {
    dom.jobDrawer.classList.add('hidden');
    setHtmlIfChanged(dom.jobDrawer, 'jobDrawer', '');
    positionToastStack();
    return;
  }

  const outputPath = job.output_path || job.result?.output_path || '';
  const folderPath = job.result?.save_dir || outputPath || '';
  const detailText = localJobDetailText(job);
  const terminal = isTerminalLocalJobStatus(job.status);
  const collapsed = jobDrawerEffectiveCollapsed();
  const paused = isPausedLocalJobStatus(job.status);
  const pauseMarkup = !terminal && !paused
    ? `<button class="ghost-button history-action" data-action="pause-job" data-job-id="${escapeHtml(job.id)}" type="button">暂停</button>`
    : '';
  const resumeMarkup = paused
    ? `<button class="ghost-button history-action" data-action="resume-job" data-job-id="${escapeHtml(job.id)}" type="button">继续</button>`
    : '';
  const cancelMarkup = !terminal
    ? `<button class="ghost-button history-action" data-action="cancel-job" data-job-id="${escapeHtml(job.id)}" type="button">取消任务</button>`
    : '';
  const retryMarkup = isRetryableLocalJob(job)
    ? `<button class="ghost-button history-action" data-action="retry-job" data-job-id="${escapeHtml(job.id)}" type="button">${job.kind === 'offline' ? '继续缓存' : '重试'}${Array.isArray(job.missing_chapters) && job.missing_chapters.length ? `（${job.missing_chapters.length}章）` : ''}</button>`
    : '';
  const statusClass = statusTone(job.status);
  dom.jobDrawer.classList.remove('hidden');
  dom.jobDrawer.classList.toggle('collapsed', collapsed);
  // UI refresh：所有可见内容放进 .job-drawer-surface。#jobDrawer 本身只是布局占位，
  // 手机上 surface 浮在底部导航上方，收起时只剩一条带进度的简报条。
  const markup = `
    <div class="job-drawer-surface">
    <button class="job-drawer-toggle" type="button" data-action="toggle-job-drawer" title="${collapsed ? '展开下载进度' : '收起下载进度'}" aria-label="${collapsed ? '展开下载进度' : '收起下载进度'}" aria-expanded="${collapsed ? 'false' : 'true'}" aria-controls="jobDrawerContent">${collapsed ? '▴' : '▾'}</button>
    <button class="job-mini" type="button" data-action="toggle-job-drawer" aria-controls="jobDrawerContent" aria-expanded="false" title="展开下载进度" ${collapsed ? '' : 'hidden'}>
      <span class="job-mini-title">${escapeHtml(job.kind === 'batch' ? `批量任务${terminal ? '已结束' : '进行中'}` : localJobDisplay(job))}</span>
      <span class="job-mini-meta">${escapeHtml(localJobLabel(job.status))} · ${escapeHtml(translateUiText(jobProgressModeText(job)))}</span>
      <span class="job-mini-track progress-track" aria-hidden="true"><span class="progress-bar" style="width:${isFailedLocalJobStatus(job.status) ? 100 : Math.max(2, Number(job.progress || 0))}%"></span></span>
    </button>
    <div class="job-drawer-content" id="jobDrawerContent" ${collapsed ? 'hidden' : ''}>
    <div class="job-top">
      <div>
        <div class="job-title">${escapeHtml(job.kind === 'batch' ? `批量任务${terminal ? '已结束' : '进行中'}` : localJobDisplay(job))}</div>
        <div class="job-meta">${escapeHtml(job.error || job.message || '正在同步任务状态')}</div>
        ${job.warning ? `<div class="job-meta job-warning" role="status">${escapeHtml(job.warning)}</div>` : ''}
        ${detailText ? `<div class="job-meta progress-detail-text" title="${escapeHtml(detailText)}">${escapeHtml(clipText(detailText, 56))}</div>` : ''}
      </div>
      <div class="status-pill ${escapeHtml(statusClass)}">${escapeHtml(localJobLabel(job.status))}</div>
    </div>
    <div class="progress-track"><div class="progress-bar" style="width:${isFailedLocalJobStatus(job.status) ? 100 : Math.max(2, Number(job.progress || 0))}%"></div></div>
    <div class="job-progress-detail">
      ${jobProgressModeSwitchMarkup()}
      <div class="job-meta progress-detail-text">${escapeHtml(translateUiText(jobProgressModeText(job)))}</div>
    </div>
    <div class="job-foot">
      ${localJobChipMarkup(job)}
      ${pauseMarkup}
      ${resumeMarkup}
      ${cancelMarkup}
      ${retryMarkup}
      ${isFailedLocalJobStatus(job.status) ? '<button class="ghost-button history-action" data-action="export-diagnostic-log" type="button">导出诊断日志</button>' : ''}
      ${folderPath && !isMobileShell() ? `<button class="ghost-button history-action" data-action="open-folder" data-path="${encodeData(folderPath)}" type="button">查看目录</button>` : ''}
    </div>
    </div>
    </div>
  `;
  setHtmlIfChanged(dom.jobDrawer, 'jobDrawer', markup);
  positionToastStack();
  window.requestAnimationFrame(positionToastStack);
}

// UI refresh：历史页的列表里已经有每个任务的进度和操作，所以在历史页上抽屉默认
// 只显示一条简报条；用户在历史页手动展开后，本次会话内保持展开。
function jobDrawerEffectiveCollapsed() {
  if (state.jobDrawerCollapsed) return true;
  return state.activeView === 'history' && !state.jobDrawerHistoryExpanded;
}

function toggleJobDrawerCollapsed() {
  const collapsed = jobDrawerEffectiveCollapsed();
  if (state.activeView === 'history') state.jobDrawerHistoryExpanded = collapsed;
  state.jobDrawerCollapsed = !collapsed;
  // A full or disabled storage must not stop the drawer from toggling.
  try { localStorage.setItem('jobDrawerCollapsed', state.jobDrawerCollapsed ? '1' : '0'); } catch (_) {}
  renderJobDrawer();
}

// 只存在本机的功能开关：'1' 开、'0' 关，没设置过（或存储不可用）时用 defaultOn。
// 2026-11 起默认打开的开关关掉时存 '0'，不再删键，免得“没设置过”又被当成打开。
// 以前默认关闭的开关关掉时是删键，所以改成默认打开以后，以前手动关过的人也会变成打开。
function readLocalFeatureFlag(key, defaultOn = false) {
  try {
    const value = localStorage.getItem(key);
    if (value === '1') return true;
    if (value === '0') return false;
  } catch (_) { /* 存储不可用时用默认值 */ }
  return defaultOn === true;
}

function writeLocalFeatureFlag(key, value) {
  try {
    localStorage.setItem(key, value === true ? '1' : '0');
  } catch (_) { /* 存储不可用时只在本次生效 */ }
}

// 设置 → 阅读 → 书架与发现里的“发现页与搜索增强”开关，只存在本机，默认打开。
// 显式关闭时发现页、搜索、详情页恢复原有表现。
const DISCOVER_ENHANCED_STORAGE_KEY = 'discoverEnhanced';

function discoverEnhancedEnabled() {
  return readLocalFeatureFlag(DISCOVER_ENHANCED_STORAGE_KEY, true);
}

function discoverModule() {
  return discoverEnhancedEnabled() ? (window.FanqieDiscover || null) : null;
}

function setDiscoverEnhanced(value) {
  writeLocalFeatureFlag(DISCOVER_ENHANCED_STORAGE_KEY, value === true);
  if (discoverEnhancedEnabled()) initDiscoverHome();
  const controller = window.FanqieDiscover?.controller;
  if (controller) {
    controller.resetScoreFilter();
    controller.setSearchActive(Boolean(String(dom.searchKeywordInput?.value || '').trim()), (state.searchResults || []).length);
  }
  renderSearchResults();
  renderBookDetail();
  if (dom.settingsDiscoverEnhanced) dom.settingsDiscoverEnhanced.checked = discoverEnhancedEnabled();
}

// 设置 → 阅读 → 书架与发现里的“书架增强”开关，只存在本机，默认打开（2026-11 起）。
// 打开后本地书架多出：今日已读和“检查更新”一行、封面角的新章节数、“共 N 章 · 已读完”、
// 断网空书架的离线书库入口、长按进多选、多选时点封面勾选。都只用本机数据，
// “检查更新”只在点按钮时请求。关闭时书架和原来完全一样。
const SHELF_ENHANCED_STORAGE_KEY = 'shelfEnhanced';

function shelfEnhancedEnabled() {
  return state.shelfEnhanced === true;
}

function setShelfEnhanced(value) {
  writeLocalFeatureFlag(SHELF_ENHANCED_STORAGE_KEY, value === true);
  state.shelfEnhanced = value === true;
  if (!state.shelfEnhanced) todayReadingUnsavedSeconds = 0;
  if (dom.settingsShelfEnhanced) dom.settingsShelfEnhanced.checked = shelfEnhancedEnabled();
  renderBookshelf();
}

// 设置 → 阅读 → 书架与发现里的“书架按连载状态分类”（参考 #410），只存在本机，默认打开：
// 打开后本地书架顶部常驻一排筛选：连载中、已完结、断更、已下架。断更和已下架要靠
// “检查更新”记下的最新章节时间和找不到书的结果，不点就没有；关闭时书架和原来一样。
const SHELF_STATUS_FILTER_STORAGE_KEY = 'shelfStatusFilter';
const SHELF_STALLED_DAYS_STORAGE_KEY = 'shelfStalledDays';
const SHELF_STATUS_LABELS = Object.freeze({
  '': '全部',
  serial: '连载中',
  finished: '已完结',
  stalled: '断更',
  removed: '已下架',
});

function shelfStatusFilterEnabled() {
  return state.shelfStatusFilter === true;
}

function setShelfStatusFilter(value) {
  writeLocalFeatureFlag(SHELF_STATUS_FILTER_STORAGE_KEY, value === true);
  state.shelfStatusFilter = value === true;
  state.localBookshelfStatus = '';
  state.officialBookshelfStatus = '';
  if (dom.settingsShelfStatusFilter) dom.settingsShelfStatusFilter.checked = shelfStatusFilterEnabled();
  renderBookshelf();
}

function setShelfStalledDays(value) {
  const normalize = window.LocalBackendViewModel?.normalizeShelfStalledDays;
  const days = typeof normalize === 'function' ? normalize(value) : 90;
  try {
    if (days === 90) localStorage.removeItem(SHELF_STALLED_DAYS_STORAGE_KEY);
    else localStorage.setItem(SHELF_STALLED_DAYS_STORAGE_KEY, String(days));
  } catch (_) { /* 存储不可用时只在本次生效 */ }
  state.shelfStalledDays = days;
  syncSettingsToggle(dom.settingsShelfStalledDays, String(days));
  renderBookshelf();
}

function bookshelfStatusOf(book) {
  const categorize = window.LocalBackendViewModel?.bookshelfStatusCategory;
  return typeof categorize === 'function'
    ? categorize(book, Date.now() / 1000, state.shelfStalledDays)
    : '';
}

/** 关闭时返回原列表；打开时按选中的连载状态筛选。scope 为 'official' 时用官方书架的选择（#461）。 */
function filterBookshelfByStatus(items, scope = 'local') {
  const selected = scope === 'official' ? state.officialBookshelfStatus : state.localBookshelfStatus;
  if (!shelfStatusFilterEnabled() || !selected) return items;
  return items.filter((book) => bookshelfStatusOf(book) === selected);
}

function localBookshelfStatusBarMarkup(items, scope = 'local') {
  if (!shelfStatusFilterEnabled() || !items.length) return '';
  const official = scope === 'official';
  const selected = (official ? state.officialBookshelfStatus : state.localBookshelfStatus) || '';
  const countsOf = window.LocalBackendViewModel?.bookshelfStatusCounts;
  const counts = typeof countsOf === 'function'
    ? countsOf(items, Date.now() / 1000, state.shelfStalledDays)
    : { all: items.length };
  const chips = Object.entries(SHELF_STATUS_LABELS).map(([key, label]) => {
    // 官方书架不记“找不到这本书”，已下架只在本地书架出现。
    if (official && key === 'removed') return '';
    const active = selected === key;
    const count = key ? (counts[key] || 0) : (counts.all || 0);
    return `<button class="ghost-button bookshelf-status-chip${active ? ' active' : ''}" type="button" data-action="${official ? 'official-shelf-status' : 'local-shelf-status'}" data-status="${key}" aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(translateUiText(label))} ${formatNumber(count)}</button>`;
  }).join('');
  if (official) {
    const officialHint = '断更包括番茄标了停更的书，以及连载中、超过设定天数没有新章节的书。';
    return `<div class="bookshelf-status-bar" role="group" aria-label="${escapeHtml(translateUiText('按连载状态筛选'))}">${chips}</div>
    <div class="settings-hint bookshelf-status-hint">${escapeHtml(translateUiText(officialHint))}</div>`;
  }
  const checking = state.bookshelfUpdateCheck?.active === true;
  // 书架增强打开时工具栏里已经有“检查更新”，这里不再放第二个。
  const check = shelfEnhancedEnabled() ? '' : `<button class="ghost-button" type="button" data-action="check-bookshelf-updates"${checking ? ' disabled aria-busy="true"' : ''}>${escapeHtml(translateUiText(checking ? '正在检查更新…' : '检查更新'))}</button>`;
  const hint = '断更指番茄标了停更，或连载中、超过设定天数没有新章节；已下架指检查更新时番茄找不到这本书。本地书的断更和已下架要先点“检查更新”才能判断。';
  return `<div class="bookshelf-status-bar" role="group" aria-label="${escapeHtml(translateUiText('按连载状态筛选'))}">${chips}${check}</div>
    <div class="settings-hint bookshelf-status-hint">${escapeHtml(translateUiText(hint))}</div>`;
}

// 设置 → 阅读 → 听书里的“有声书下载”（参考 #406），只存在本机，默认打开（2026-11 起）。
// 打开后听书面板里多一块“下载音频”，点了才由 listen.js 逐章存到保存目录；关闭时听书和原来一样。
// 默认值和 listen.js 的 DOWNLOAD_DEFAULT_ON 保持一致。
const AUDIO_DOWNLOAD_STORAGE_KEY = 'audioDownload';

function audioDownloadEnabled() {
  return readLocalFeatureFlag(AUDIO_DOWNLOAD_STORAGE_KEY, true);
}

function setAudioDownload(value) {
  writeLocalFeatureFlag(AUDIO_DOWNLOAD_STORAGE_KEY, value === true);
  if (dom.settingsAudioDownload) dom.settingsAudioDownload.checked = audioDownloadEnabled();
  window.FanqieListen?.refreshDownloadUi?.();
}

// 设置 → 阅读 → 听书里的“听书锁屏和后台控制”（参考 fqapp，仅 Android），只存在本机，默认打开。
// 打开后 listen.js 经 native_media 启动前台服务、显示通知栏和锁屏控制；关闭时听书和原来一样。
const LISTEN_NATIVE_MEDIA_STORAGE_KEY = 'listenNativeMedia';

// #420：Android 上默认打开。没有前台服务时，锁屏或切到后台后听完一章就停（Android 15 起
// 后台应用申请不到音频焦点，放不了下一章）。'1' 开、'0' 关，没设置过按平台默认。
function listenNativeMediaEnabled() {
  try {
    const value = localStorage.getItem(LISTEN_NATIVE_MEDIA_STORAGE_KEY);
    if (value === '1') return true;
    if (value === '0') return false;
    return isAndroidShell();
  } catch (_) { return false; }
}

function setListenNativeMedia(value) {
  try {
    localStorage.setItem(LISTEN_NATIVE_MEDIA_STORAGE_KEY, value === true ? '1' : '0');
  } catch (_) { /* 存储不可用时开关不生效 */ }
  if (dom.settingsListenNativeMedia) dom.settingsListenNativeMedia.checked = listenNativeMediaEnabled();
  window.FanqieListen?.refreshNativeMedia?.();
}

// 设置 → 阅读 → 书架与发现里的“增强 TXT 导入”，只存在本机，默认打开（2026-11 起）。
// 打开后 TXT 分块上传，由后端识别编码（含 UTF-16、GB18030、Big5）、挑选目录规则并切章，
// 支持到 256 MiB；关闭时和原来一样，前端解码、按原来的规则分章，最多 32 MiB。
const TXT_IMPORT_ENHANCED_STORAGE_KEY = 'txtImportEnhanced';

function txtImportEnhancedEnabled() {
  return readLocalFeatureFlag(TXT_IMPORT_ENHANCED_STORAGE_KEY, true);
}

function setTxtImportEnhanced(value) {
  writeLocalFeatureFlag(TXT_IMPORT_ENHANCED_STORAGE_KEY, value === true);
  if (dom.settingsTxtImportEnhanced) dom.settingsTxtImportEnhanced.checked = txtImportEnhancedEnabled();
}

// 发现页（discover.js，参考 fqapp）的接线：只在这里把 app.js 的能力交给它。
function initDiscoverHome() {
  const discover = discoverModule();
  if (!discover) return;
  if (discover.controller) {
    discover.controller.refreshContinue();
    return;
  }
  discover.init({
    isEnabled: discoverEnhancedEnabled,
    api,
    escapeHtml,
    coverMarkup,
    userErrorText,
    getBookshelf: () => state.bookshelf || [],
    getReadingProgress: () => state.readingProgress || {},
    displayBook: (book) => titleDisplayBook(book),
    openBook: (bookId) => {
      if (!bookId) return;
      state.detailSource = 'search';
      void loadBookDetail(bookId);
    },
    openReader: (bookId, title) => {
      state.detailSource = 'bookshelf';
      void openReader(bookId, title || bookId);
    },
    openShelfMedia: (kind, id) => window.openMediaFromShelf?.(kind, id),
    runSearch: (keyword) => {
      if (!dom.searchKeywordInput || !keyword) return;
      dom.searchKeywordInput.value = keyword;
      setView('discover');
      setDiscoverPane('search');
      void handleSearch(keyword);
    },
    onSearchCleared: () => {
      state.searchResults = [];
      resetSearchPaging();
      renderSearchResults();
      renderSearchMeta('输入后开始检索');
      discover.controller?.setSearchActive(false);
    },
    onScoreFilterChange: () => {
      renderSearchResults();
    },
  });
}

function discoverSearchActive(active) {
  discoverModule()?.controller?.setSearchActive(active, (state.searchResults || []).length);
}

function renderSearchMeta(text) {
  setTextIfChanged(dom.searchMeta, 'searchMeta', text);
}

async function refreshJobs(showError = false) {
  const previousActiveJobId = currentActiveJob()?.id || '';
  try {
    const payload = await api('list_jobs');
    state.jobs = payload.items || [];
    const nextActiveJobId = currentActiveJob()?.id || '';
    renderJobDrawer();
    renderSidebar();
    renderBookDetail();
  } catch (error) {
    if (showError) showErrorToast(error);
  }
}

async function refreshHistory(showError = false) {
  try {
    const payload = await api('history');
    state.history = payload;
    renderHistory();
  } catch (error) {
    if (showError) showErrorToast(error);
  }
}

async function checkDownloadedBookUpdates(force = false) {
  if (!force && !state.settingsForm.auto_check_download_updates) return;
  if (force) {
    const selectedCount = state.historySelection ? state.historySelection.size : 0;
    const ok = await showConfirm({
      title: '检查书籍更新',
      message: selectedCount > 0
        ? `${translateUiText('将检查选中的下载记录的更新')}（${selectedCount}）`
        : '将检查所有下载记录的章节更新，可能需要一些时间。',
      confirmText: '开始检查',
      cancelText: '取消',
    });
    if (!ok) return;
  }
  try {
    const selectedIds = force && state.historySelection && state.historySelection.size > 0
      ? [...state.historySelection].map(String)
      : [];
    const result = await api('check_download_updates', { force, record_ids: selectedIds });
    await refreshHistory();
    if (force) showToast(result.started || result.reason === 'checking' ? '已开始检查书籍更新，结果将在历史列表显示' : '暂无需要检查的下载记录', 'info');
  } catch (error) {
    if (force) showErrorToast(error);
  }
}

function scheduleDownloadedBookChecks() {
  if (state.downloadUpdateTimer) return;
  state.downloadUpdateTimer = window.setInterval(() => { void checkDownloadedBookUpdates(false); }, 60 * 60 * 1000);
  void checkDownloadedBookUpdates(false);
}

// 下载记录对应几本不同的书（同一本书的 TXT 和 EPUB 算一本）。
function historyRecordBookCount(recordIds) {
  const items = state.history.items || [];
  const books = new Set();
  for (const id of recordIds) {
    const item = items.find((record) => String(record.record_id) === String(id));
    books.add(String(item?.book_id || `record:${id}`));
  }
  return books.size;
}

async function redownloadHistoryRecords(recordIds = null) {
  const ids = recordIds || (state.history.items || []).filter((item) => item.update_status === 'available').map((item) => String(item.record_id));
  if (!ids.length) return;
  // 新版本只支持一本一本下载（番茄风控）：一次重下多本直接说明，不发请求。
  if (historyRecordBookCount(ids) > 1) {
    showToast(MULTI_BOOK_DOWNLOAD_DISABLED_TEXT, 'error', { duration: 10000 });
    return;
  }
  const confirmed = await showConfirm({
    title: '重新下载',
    message: '将重新获取所选书籍的正文，沿用原文件名、目录和格式。正文完整后替换原文件；正文下载失败时保留原文件。是否继续？',
    confirmText: '重新下载',
  });
  if (!confirmed) return;
  try {
    const job = await withUserAction('正在创建下载任务...', () => api('redownload_history', { record_ids: ids, confirm: true }));
    if (!job) return;
    await refreshJobs(true);
    renderHistory();
    showToast('重下任务已创建，退出后仍可继续', 'success');
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

function updatePromptVersion(update = state.updateStatus) {
  return String(update?.latest_version || update?.release_name || '').trim();
}

function wasUpdateVersionPrompted(version) {
  if (!version) return true;
  if (state.promptedUpdateVersion === version) return true;
  try {
    return localStorage.getItem(UPDATE_PROMPT_STORAGE_KEY) === version;
  } catch (_) {
    return false;
  }
}

function rememberPromptedUpdateVersion(version) {
  state.promptedUpdateVersion = version;
  try {
    localStorage.setItem(UPDATE_PROMPT_STORAGE_KEY, version);
  } catch (_) {}
}

// 更新弹窗只显示 Release 说明里给用户看的「本次修复 / 本次更新」那一节，
// 并按 Markdown 排版（release_notes.js，只拼 DOM、不写 innerHTML）。
function renderUpdateNotes(container, value) {
  const notes = window.FanqieReleaseNotes;
  if (!container || !notes?.renderInto) return false;
  return notes.renderInto(container, value);
}

function updateManualUrl(update = state.updateStatus) {
  return String(
    update?.manual_update_url
    || update?.releases_url
    || state.app?.releases_url
    || '',
  ).trim();
}

function updateSuccessMessage(update = state.updateStatus) {
  switch (String(update?.package_kind || 'manual').toLowerCase()) {
    // Android hands the verified APK to the system installer, which always
    // asks the user to confirm; the app is not restarted by us.
    case 'android-apk': return '安装包已下载并校验，请在系统弹窗中确认安装';
    case 'portable': return '便携版更新已准备，将覆盖当前程序并重启';
    default: return '更新已准备，客户端即将重启';
  }
}

function updatePackageLabel(packageKind) {
  switch (String(packageKind || 'manual').toLowerCase()) {
    case 'portable': return '便携版';
    case 'nsis': return '安装版';
    case 'deb': return 'Linux DEB';
    case 'appimage': return 'Linux AppImage';
    case 'app': return 'macOS APP';
    case 'android-apk': return 'Android APK';
    default: return '手动更新';
  }
}

function updatePackageDescription(update = state.updateStatus) {
  const kind = String(update?.package_kind || 'manual').toLowerCase();
  // GitHub Release 已有新版本，自动更新用的 latest.json 还没同步：不是形态不支持，是稍后就能更。
  if (update?.update_syncing) {
    return update.sync_note || '新版本已发布，自动更新包还在同步，请稍后再检查更新，或先手动下载';
  }
  if (!update?.can_update) {
    return '当前发行形态没有安全匹配的自动更新包，请使用手动下载。';
  }
  if (kind === 'portable') {
    return '自动更新将覆盖当前程序并重启，不会创建安装目录、快捷方式或卸载项。';
  }
  if (kind === 'nsis') {
    return '自动更新将运行安装程序并重启，现有安装目录和卸载信息会保留。';
  }
  if (kind === 'deb') return '自动更新只会使用与当前架构匹配的 Linux DEB 包。';
  if (kind === 'appimage') return '自动更新只会使用与当前架构匹配的 Linux AppImage 包。';
  if (kind === 'app') return '自动更新只会使用与当前架构匹配的 macOS APP 包。';
  if (kind === 'android-apk') {
    return '自动更新会下载与当前架构匹配的 APK 并校验哈希，最后由系统安装器弹窗确认；若提示签名不一致，请先卸载旧版本。';
  }
  return '当前发行形态无法安全自动更新，请使用手动下载。';
}

function closeUpdateChoiceDialog(choice = 'cancel') {
  if (!state.updateChoiceDialog.open) return;
  const resolver = state.updateChoiceDialog.resolve;
  const returnFocus = state.updateChoiceDialog.returnFocus;
  state.updateChoiceDialog = { open: false, resolve: null, returnFocus: null };
  dom.updateChoiceOverlay?.classList.add('hidden');
  dom.updateChoiceOverlay?.setAttribute('aria-hidden', 'true');
  syncDialogOpenState();
  restoreDialogFocus(returnFocus);
  if (typeof resolver === 'function') resolver(choice);
}

// 「自动更新」只结算用户的选择，浮层留在屏幕上显示进度；取消或失败才真正关掉。
function startUpdateFromDialog() {
  const dialog = state.updateChoiceDialog;
  if (!dialog.open || typeof dialog.resolve !== 'function') return false;
  state.updateChoiceDialog = { open: true, resolve: null, returnFocus: dialog.returnFocus };
  if (dom.updateChoiceManualButton) dom.updateChoiceManualButton.disabled = true;
  if (dom.updateChoiceAutoButton) dom.updateChoiceAutoButton.disabled = true;
  dialog.resolve('auto');
  return true;
}

function showUpdateChoiceDialog(update = state.updateStatus, returnFocus = document.activeElement) {
  if (!dom.updateChoiceOverlay) return Promise.resolve('cancel');
  if (state.updateChoiceDialog.open) closeUpdateChoiceDialog('cancel');
  const currentVersion = formatVersionLabel(update?.current_version || state.app?.version || '') || '-';
  const latestVersion = formatVersionLabel(update?.latest_version || updatePromptVersion(update)) || '-';
  const packageLabel = updatePackageLabel(update?.package_kind);
  const assetName = String(update?.asset_name || '').trim();
  const canAutoUpdate = Boolean(update?.has_update && update?.can_update);
  const manualUrl = updateManualUrl(update);

  if (dom.updateChoiceTitle) dom.updateChoiceTitle.textContent = translateUiText('更新选项');
  if (dom.updateChoiceSummary) {
    dom.updateChoiceSummary.textContent = [
      `${translateUiText('当前版本')}：${currentVersion}`,
      `${translateUiText('发现新版本')}：${latestVersion}`,
      assetName ? `${translateUiText('更新包')}：${assetName}` : '',
    ].filter(Boolean).join('\n');
  }
  if (dom.updatePackageKind) {
    dom.updatePackageKind.textContent = `${translateUiText('当前版本形态')}：${translateUiText(packageLabel)}`;
  }
  if (dom.updateChoiceDescription) {
    dom.updateChoiceDescription.textContent = translateUiText(updatePackageDescription(update));
  }
  if (dom.updateChoiceNote) {
    const hasNote = renderUpdateNotes(dom.updateChoiceNoteBody, update?.note);
    if (dom.updateChoiceNoteTitle) dom.updateChoiceNoteTitle.textContent = translateUiText('本次更新');
    dom.updateChoiceNote.classList.toggle('hidden', !hasNote);
    if (hasNote && dom.updateChoiceNoteBody) dom.updateChoiceNoteBody.scrollTop = 0;
  }
  if (dom.updateChoiceAutoButton) {
    dom.updateChoiceAutoButton.disabled = !canAutoUpdate;
    dom.updateChoiceAutoButton.title = canAutoUpdate
      ? translateUiText(update?.package_kind === 'portable' ? '覆盖当前程序并重启' : '自动更新')
      : translateUiText(update?.update_syncing ? '自动更新包同步中' : '当前没有安全匹配的自动更新包');
  }
  if (dom.updateChoiceManualButton) {
    dom.updateChoiceManualButton.disabled = !manualUrl;
  }

  state.updateChoiceDialog = { open: true, resolve: null, returnFocus };
  dom.updateChoiceOverlay.classList.remove('hidden');
  dom.updateChoiceOverlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();
  const promise = new Promise((resolve) => {
    state.updateChoiceDialog.resolve = resolve;
  });
  window.requestAnimationFrame(() => {
    const target = canAutoUpdate ? dom.updateChoiceAutoButton : dom.updateChoiceManualButton;
    try { target?.focus({ preventScroll: true }); } catch (_) {}
  });
  return promise;
}

async function presentUpdateOptions(update = state.updateStatus, returnFocus = document.activeElement) {
  const choice = await showUpdateChoiceDialog(update, returnFocus);
  if (choice === 'auto') await startOneClickUpdate();
  if (choice === 'manual') await openUpdateRelease(update);
}

async function maybePromptForUpdate(update = state.updateStatus) {
  const version = updatePromptVersion(update);
  // 自动更新包还在同步时只在顶栏提示，不弹窗：同一版本只弹一次，
  // 现在弹了，等同步好、真能一键更新时就不会再弹了。
  if (
    !update?.has_update
    || update.update_syncing
    || update.checking
    || update.updating?.in_progress
    || state.uiBusy
    || !version
    || wasUpdateVersionPrompted(version)
    || state.updatePromptInFlight
  ) return;

  if (isAnyDialogOpen()) return;

  state.updatePromptInFlight = true;
  rememberPromptedUpdateVersion(version);

  try {
    await presentUpdateOptions(update);
  } finally {
    state.updatePromptInFlight = false;
  }
}

async function refreshUpdateStatus(showError = false) {
  state.updateStatus = {
    ...(state.updateStatus || {}),
    checking: true,
    error: '',
  };
  renderTopbarUpdate();
  try {
    state.updateStatus = await api('get_update_status');
    renderTopbarUpdate();
    void maybePromptForUpdate(state.updateStatus);
  } catch (error) {
    state.updateStatus = {
      ...(state.updateStatus || {}),
      checking: false,
      checked: false,
      has_update: false,
      error: error.message,
    };
    renderTopbarUpdate();
    if (showError) showErrorToast(error);
  }
}

async function loadBootstrap() {
  const settingsRevision = state.settingsRevision;
  const payload = await api('bootstrap');
  state.app = payload.app;
  state.jobs = payload.jobs || [];
  state.history = payload.history || state.history;
  state.updateStatus = payload.update_status || state.updateStatus;
  state.bookshelf = payload.bookshelf || [];
  state.offlineBooks = payload.offline_books || {};
  state.readingTime = payload.reading_time || {};
  state.readingDaily = payload.reading_daily || {};
  state.readingProgress = payload.reading_progress || {};
  if (globalThis.FanqieDiscover && discoverEnhancedEnabled()) initDiscoverHome();
  state.readerPositions = payload.reader_positions || {};
  state.account = payload.account || state.account;
  state.passport = payload.passport || state.passport;
  state.officialProgress = payload.official_progress || {};
  state.pendingProgress = payload.pending_progress || {};
  state.pendingReadingTime = payload.pending_reading_time || {};
  if (payload.official_bookshelf) {
    const changed = payload.official_bookshelf.last_refreshed_at !== state.officialBookshelf?.last_refreshed_at;
    state.officialBookshelf = payload.official_bookshelf;
    if (changed) state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
  }
  state.providerStatus = payload.provider_status || [];
  initializeBookshelfSource();
  if (settingsRevision === state.settingsRevision) {
    applyPreferences(payload.preferences || {}, { force: !state.settingsLoaded });
  }
  restoreSettingsDraft();
  applyStartupPage();
  state.history.summary = payload.history_summary || state.history.summary;
  renderAppState();
  scheduleDownloadedBookChecks();
  void flushPendingReadingLedger();
  void syncOfficialReadingTime();
  if (isAndroidShell()) void refreshMobileSystemStatus();
  // 设置 → 系统 →「启动时自动检查新版本」关掉后，只在手动点「检查更新」时联网。
  if (isTauriRuntime() && !loadBootstrap._updateCheckStarted && readExtraPrefs().auto_check_app_update) {
    loadBootstrap._updateCheckStarted = true;
    void refreshUpdateStatus(false);
  }
  // Issue #381: show the real log directory on the settings card.
  void refreshLogDirectoryInfo();
  // 升级后第一次打开：告诉用户这个版本新加了什么、在哪里打开。
  if (!loadBootstrap._whatsNewChecked) {
    loadBootstrap._whatsNewChecked = true;
    window.setTimeout(() => void maybeShowWhatsNew(), 800);
  }
}

// 新功能提示：每份只出现一次，第一次安装不出现，“以后不再提示”关掉以后所有版本的提示。
async function maybeShowWhatsNew() {
  const whatsNew = window.FanqieWhatsNew;
  if (!whatsNew) return;
  let storage = null;
  try { storage = window.localStorage; } catch (_) { return; }
  const notes = whatsNew.pending(storage, state);
  if (!notes) return;
  // 已经有对话框开着（比如更新提示）就不叠上去，下次启动再说。
  if (dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden')) return;
  whatsNew.markSeen(storage, notes);
  const result = await showConfirm({
    title: notes.title,
    message: whatsNew.message(notes, translateUiText),
    confirmText: '知道了',
    cancelText: '关闭',
    altConfirm: { text: '以后不再提示', tone: 'accent' },
  });
  if (result === 'alt') whatsNew.markSeen(storage, notes, { disable: true });
}

async function handleSearch(keyword) {
  const text = String(keyword || '').trim();
  if (!text) {
    showToast('请输入搜索关键词', 'error');
    return;
  }
  if (dom.searchKeywordInput) dom.searchKeywordInput.value = text;
  // 审查：链接或书籍 ID 直接打开详情（原来要先搜出 1 条再点一次，或点「载入」）。
  if (window.LocalBackendViewModel?.searchInputBookTarget?.(text)) {
    state.detailSource = 'search';
    await loadBookDetail(text);
    return;
  }
  if (state.searchMode === 'author') {
    await handleAuthorSearch(text);
    return;
  }
  setDiscoverPane('search');
  state.currentDetail = null;
  state.selectedBookId = '';
  state.loadingBookId = '';
  state.searchResults = [];
  resetSearchPaging();
  const searchToken = state.searchPaging.token;
  discoverModule()?.controller?.resetScoreFilter();
  state.searchStatus = 'loading';
  state.searchError = '';
  discoverSearchActive(true);
  renderSearchResults();
  const discover = discoverModule();

  try {
    renderSearchMeta('正在搜索，请稍候...');
    const payload = await api('search', { q: text });
    if (searchToken !== state.searchPaging.token) return;
    state.searchStatus = 'idle';
    state.searchResults = payload.items || [];
    applySearchPaging(text, payload);
    discoverSearchActive(true);
    renderSearchResults();
    renderSearchMeta(searchMetaText());
    // 求书：官方搜索结果下发了“未收录”订阅卡片时显示入口（official_tail.js）。
    window.fanqieOfficialTail?.renderSearchCards?.(payload.uncover_subscribe || []);
    // AI 搜书：登录后、官方给出 AI 卡片时才显示（official_tail.js），不等它。
    void window.fanqieOfficialTail?.renderAiSearch?.(text);
  } catch (error) {
    if (searchToken !== state.searchPaging.token) return;
    state.searchResults = [];
    state.searchStatus = discover ? 'error' : 'idle';
    state.searchError = userErrorText(error, '搜索失败，请稍后重试');
    renderSearchResults();
    renderSearchMeta('搜索失败');
    if (!discover) showErrorToast(error, '搜索失败，请稍后重试');
  }
}

function detailCacheKey(bookId) {
  const text = String(bookId || '').trim();
  if (!text) return '';
  // Local hashes can contain long digit runs, but are never official book IDs.
  if (text.startsWith('local-')) return isLocalBook(text) ? text : '';
  const match = text.match(/\d{5,}/);
  return match ? match[0] : text;
}

function findSearchResult(bookId) {
  const key = detailCacheKey(bookId);
  if (!key) return null;
  return state.searchResults.find((book) => String(book.book_id || '') === key) || null;
}

function searchResultToDetail(book) {
  if (!book || typeof book !== 'object') return null;
  const bookId = detailCacheKey(book.book_id);
  if (!bookId) return null;
  return {
    book_id: bookId,
    book_name: book.book_name || book.title || bookId,
    title: book.book_name || book.title || bookId,
    author: book.author || '',
    author_id: book.author_id || '',
    cover_url: book.cover_url || '',
    description: book.description || book.abstract || '',
    abstract: book.abstract || book.description || '',
    status: book.status || '未知',
    chapter_count: book.chapter_count || 0,
    word_count: book.word_count || '',
    read_count: book.read_count || '',
    read_count_text: book.read_count_text || '',
    score: book.score || '',
    category: book.category || '',
    tags: Array.isArray(book.tags) ? book.tags.slice() : [],
    last_chapter_title: book.last_chapter_title || '',
    original_title: book.original_title || '',
    other_titles: Array.isArray(book.other_titles) ? book.other_titles.slice() : [],
    alias: Array.isArray(book.alias) ? book.alias.slice() : [],
    alt_cover_url: book.alt_cover_url || '',
    matched_title: book.matched_title || '',
    chapters: null,
    chapters_loading: true,
  };
}

function detailHasChapters(detail) {
  return Boolean(detail && Array.isArray(detail.chapters));
}

function mergeSearchResultIntoDetail(detail, searchResult) {
  if (!detail || !searchResult || typeof searchResult !== 'object') return detail;
  const pick = (field) => {
    const fromSearch = searchResult[field];
    const current = detail[field];
    if (fromSearch == null || String(fromSearch).trim() === '') return;
    if (current == null || String(current).trim() === '' || current === '未知' || current === '未知状态') {
      detail[field] = fromSearch;
    }
  };
  pick('book_name');
  pick('title');
  pick('author');
  pick('cover_url');
  pick('description');
  pick('abstract');
  pick('status');
  pick('word_count');
  pick('read_count');
  pick('read_count_text');
  pick('score');
  pick('category');
  pick('last_chapter_title');
  if ((!Array.isArray(detail.tags) || !detail.tags.length) && Array.isArray(searchResult.tags) && searchResult.tags.length) {
    detail.tags = searchResult.tags.slice();
  }
  pick('original_title');
  pick('alt_cover_url');
  pick('matched_title');
  // 搜索结果里多出来的名字（比如搜索别名）也并进详情，详情页能看到全部书名。
  ['other_titles', 'alias'].forEach((field) => {
    if (!Array.isArray(searchResult[field]) || !searchResult[field].length) return;
    const merged = Array.isArray(detail[field]) ? detail[field].slice() : [];
    searchResult[field].forEach((name) => {
      if (name && !merged.includes(name)) merged.push(name);
    });
    detail[field] = merged;
  });
  if (searchResult.chapter_count && !detail.chapter_count) {
    detail.chapter_count = searchResult.chapter_count;
  }
  if (searchResult.cover_url) {
    detail.cover_url = searchResult.cover_url;
  }
  return detail;
}

function normalizeDetail(detail, fallbackBookId = '') {
  if (!detail || typeof detail !== 'object') return null;
  const bookId = detailCacheKey(detail.book_id || fallbackBookId);
  if (!bookId) return detail;
  detail.book_id = bookId;
  mergeSearchResultIntoDetail(detail, findSearchResult(bookId));
  if (Array.isArray(detail.chapters)) {
    detail.chapters_loading = false;
  }
  if (detailHasChapters(detail)) {
    state.detailCache[bookId] = detail;
  }
  return detail;
}

function cachedDetail(bookId) {
  const key = detailCacheKey(bookId);
  if (!key) return null;
  if (state.currentDetail && !state.currentDetail.chapters_stale && String(state.currentDetail.book_id || '') === key && Array.isArray(state.currentDetail.chapters)) {
    return state.currentDetail;
  }
  const cached = state.detailCache[key];
  return cached && !cached.chapters_stale && Array.isArray(cached.chapters) ? cached : null;
}

function invalidateBookContentCache(bookId) {
  const key = detailCacheKey(bookId);
  if (!key) return;
  state.bookCacheVersions[key] = (state.bookCacheVersions[key] || 0) + 1;
  delete state.detailCache[key];
  Object.keys(state.reader.chapterCache || {}).forEach((cacheKey) => {
    if (cacheKey.startsWith(`${key}:`)) delete state.reader.chapterCache[cacheKey];
  });
  if (String(state.currentDetail?.book_id || '') === key) state.currentDetail.chapters_stale = true;
}

function clearLocalBookCache(bookId) {
  const key = detailCacheKey(bookId);
  if (!key) return;
  invalidateBookContentCache(key);
  // Detach outstanding requests so late replies cannot undo explicit cleanup.
  delete state.catalogRefreshes[key];
  delete state.catalogReads[key];
  window.clearTimeout(state.catalogSyncTimers[key]);
  delete state.catalogSyncTimers[key];
  if (state.currentDetail && String(state.currentDetail.book_id || '') === key) {
    state.currentDetail = null;
    state.selectedBookId = '';
  }
}

function bookCatalogIsVisible(bookId) {
  return String(state.currentDetail?.book_id || '') === bookId
    || (state.reader.open && String(state.reader.bookId || '') === bookId);
}

function applyOfflineBookSummaries(summaries) {
  const previous = state.offlineBooks || {};
  state.offlineBooks = summaries;
  for (const bookId of new Set([...Object.keys(previous), ...Object.keys(summaries)])) {
    if (JSON.stringify(previous[bookId]) === JSON.stringify(summaries[bookId])) continue;
    invalidateBookContentCache(bookId);
    // Removal is handled by the cleanup flow; never redownload a removed book.
    if (summaries[bookId]) scheduleBookCatalogSync(bookId);
  }
}

function scheduleBookCatalogSync(bookId) {
  if (!bookCatalogIsVisible(bookId) || state.catalogSyncTimers[bookId]) return;
  state.catalogSyncTimers[bookId] = window.setTimeout(async () => {
    delete state.catalogSyncTimers[bookId];
    if (!bookCatalogIsVisible(bookId)) return;
    try { await refreshBookCatalog(bookId); } catch (_) { /* Keep visible cached text. */ }
  }, 250);
}

function refreshBookCatalog(bookId, options = {}) {
  const key = detailCacheKey(bookId);
  if (!key || (options.online && isLocalBook(key))) return Promise.resolve(null);
  // Opening cached content must never join a slower (or failed) network check.
  const flights = options.online ? state.catalogRefreshes : state.catalogReads;
  const existing = flights[key];
  if (existing) return existing.promise;
  const sessionId = state.reader.open && state.reader.bookId === key ? state.reader.sessionId : null;
  const flight = { online: Boolean(options.online), promise: null };
  flights[key] = flight;
  flight.promise = Promise.resolve().then(async () => {
    // A refresh can itself broadcast an offline revision before its reply.
    // Re-read disk once rather than installing any pre-update response.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const version = state.bookCacheVersions[key] || 0;
      const result = await api('book_detail', {
        book_id: key, include_chapters: true,
        ...(flight.online && attempt === 0 ? { refresh: true } : {}),
      });
      if (flights[key] !== flight) return null;
      if (version !== (state.bookCacheVersions[key] || 0)) continue;
      if (!result || !Array.isArray(result.chapters) || String(result.book_id) !== key) return null;
      // Also order replies for online-only books, which have no offline-summary
      // broadcast. A concurrent older disk/memory reply must be reread.
      if (flight.online) state.bookCacheVersions[key] = version + 1;
      const detail = normalizeDetail(result, key);
      if (String(state.currentDetail?.book_id || '') === key) {
        state.currentDetail = detail;
        renderBookDetail();
      }
      if (!flight.online && sessionId !== null && isReaderSessionActive(sessionId, key)) {
        await applyReaderCatalog(detail, sessionId);
      }
      return detail;
    }
    scheduleBookCatalogSync(key);
    return null;
  }).finally(() => {
    if (flights[key] === flight) delete flights[key];
  });
  return flight.promise;
}

async function applyReaderCatalog(detail, sessionId) {
  if (!isReaderSessionActive(sessionId, detail.book_id)) return;
  if (state.reader.loading) {
    state.reader.pendingCatalog = { detail, sessionId };
    return;
  }
  const previous = state.reader.chapters;
  const chapter = previous[state.reader.currentIndex];
  const chapters = detail.chapters || [];
  const index = chapter ? chapters.findIndex((item) => String(item.item_id) === String(chapter.item_id)) : 0;
  // A removed chapter remains readable in the current session; do not silently
  // jump to a different chapter or attach its comments to the visible text.
  if (chapter && index < 0) return;
  const compatible = previous.every((item, position) => String(item.item_id) === String(chapters[position]?.item_id));
  const position = !compatible && chapter ? rememberReaderPosition(chapter) : null;
  state.reader.chapters = chapters;
  state.reader.bookLastChapterFirstPassTime = detail.last_chapter_first_pass_time || 0;
  if ((!compatible || !chapter) && chapters.length) {
    await loadReaderChapter(index, sessionId, position);
    return;
  }
  if (chapter) {
    state.reader.currentIndex = index;
    state.reader.contentTitle = String(chapters[index].title || state.reader.contentTitle);
    if (dom.readerChapterTitle) dom.readerChapterTitle.textContent = state.reader.contentTitle;
    if (dom.readerChapterPosition) dom.readerChapterPosition.textContent = `${index + 1} / ${chapters.length}`;
    renderReaderChapterTime(index);
  }
  renderReaderToc({ scrollToCurrent: false });
  updateReaderNavigationState();
  // A successful revision/check is a bounded retry opportunity for a chapter
  // which failed before reconnecting or before its offline task completed.
  state.reader.autoStreamFailedIndex = -1;
  ensureReaderAutoStreamAhead();
}

function refreshReaderCatalog(options = {}) {
  const bookId = state.reader.bookId;
  const sessionId = state.reader.sessionId;
  if (!isReaderSessionActive(sessionId, bookId) || isLocalBook(bookId)) return Promise.resolve(null);
  if (state.reader.catalogRefreshPromise) return state.reader.catalogRefreshPromise;
  if (!options.manual && (document.hidden || navigator.onLine === false
    || Date.now() - state.reader.catalogCheckedAt < 60000)) return Promise.resolve(null);
  state.reader.catalogCheckedAt = Date.now();
  const promise = refreshBookCatalog(bookId, { online: true }).then(async (detail) => {
    // A new reader session may join a check started by the previous session.
    if (detail && isReaderSessionActive(sessionId, bookId)) await applyReaderCatalog(detail, sessionId);
    if (detail && options.manual && isReaderSessionActive(sessionId, bookId)) showToast('目录已更新', 'success');
    return detail;
  }).catch((error) => {
    if (options.manual && isReaderSessionActive(sessionId, bookId)) {
      showToast(`${translateUiText('目录更新失败，已保留当前内容')}：${translateUiText(userErrorText(error, '请稍后重试'))}`, 'error');
    }
    return null;
  }).finally(() => {
    if (isReaderSessionActive(sessionId, bookId) && state.reader.catalogRefreshPromise === promise) {
      state.reader.catalogRefreshPromise = null;
      updateReaderNavigationState();
    }
  });
  state.reader.catalogRefreshPromise = promise;
  updateReaderNavigationState();
  return promise;
}

function startReaderCatalogChecks() {
  window.clearInterval(state.reader.catalogRefreshTimer);
  if (!state.reader.open || isLocalBook(state.reader.bookId)) return;
  void refreshReaderCatalog();
  state.reader.catalogRefreshTimer = window.setInterval(() => { void refreshReaderCatalog(); }, 5 * 60 * 1000);
}

async function readNextReaderChapter() {
  const bookId = state.reader.bookId;
  const sessionId = state.reader.sessionId;
  const chapterId = String(state.reader.chapters[state.reader.currentIndex]?.item_id || '');
  if (state.reader.loading || !chapterId) return;
  if (state.reader.currentIndex >= state.reader.chapters.length - 1) {
    if (!await refreshReaderCatalog({ manual: true })) return;
    if (!isReaderSessionActive(sessionId, bookId)
      || String(state.reader.chapters[state.reader.currentIndex]?.item_id || '') !== chapterId) return;
  }
  if (state.reader.currentIndex < state.reader.chapters.length - 1) {
    await loadReaderChapter(state.reader.currentIndex + 1, sessionId);
  } else {
    showToast('已读完最后一章', 'info');
  }
}

async function ensureBookDetail(bookId, fallback = {}) {
  const existing = cachedDetail(bookId);
  if (existing) return existing;
  const detail = normalizeDetail(
    await api('book_detail', { book_id: bookId, include_chapters: true }),
    bookId,
  );
  if (detail && fallback && typeof fallback === 'object') {
    mergeSearchResultIntoDetail(detail, fallback);
  }
  return detail;
}

async function loadBookDetail(bookInput) {
  const text = String(bookInput || '').trim();
  if (!text) {
    showToast('请输入有效的书籍 ID 或链接', 'error');
    return;
  }

  const bookId = detailCacheKey(text);
  setDiscoverPane('detail');
  const existing = cachedDetail(text);
  if (existing) {
    state.currentDetail = existing;
    state.selectedBookId = existing.book_id;
    state.loadingBookId = '';
    renderSearchResults();
    renderBookDetail();
    return;
  }

  const searchPreview = searchResultToDetail(findSearchResult(bookId) || findSearchResult(text));
  if (searchPreview) {
    state.currentDetail = searchPreview;
    state.selectedBookId = searchPreview.book_id;
    state.loadingBookId = searchPreview.book_id;
    setDetailLoading(true, '正在载入章节目录...');
    renderSearchResults();
    renderBookDetail();
  } else {
    state.loadingBookId = text;
    setDetailLoading(true, '正在载入书籍详情...');
  }

  try {
    if (!searchPreview) {
      const meta = normalizeDetail(
        await api('book_detail', { book_id: text, include_chapters: false }),
        text,
      );
      if (meta) {
        meta.chapters_loading = true;
        state.currentDetail = meta;
        state.selectedBookId = meta.book_id;
        state.loadingBookId = meta.book_id;
        setDetailLoading(true, '正在载入章节目录...');
        renderSearchResults();
        renderBookDetail();
      }
    }

    const detail = normalizeDetail(
      await api('book_detail', { book_id: text, include_chapters: true }),
      text,
    );
    state.currentDetail = detail;
    state.selectedBookId = detail.book_id;
    state.loadingBookId = detail.book_id;
  } catch (error) {
    if (!searchPreview) {
      state.currentDetail = null;
      state.selectedBookId = '';
    }
    showErrorToast(error, '书籍详情加载失败');
  } finally {
    state.loadingBookId = '';
    setDetailLoading(false);
    renderSearchResults();
    renderBookDetail();
  }
}

function parseChapterRangeValue(value) {
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') return 0;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return parsed;
}

function currentChapterRangeParams() {
  return {
    chapter_start: parseChapterRangeValue(state.detailForm.chapter_start),
    chapter_end: parseChapterRangeValue(state.detailForm.chapter_end),
  };
}

// ---- Issue #421：下载前给这一本书起名 ------------------------------------------
// 输入框默认填这本书上次下载用的文件名，没有就按全局“导出文件名格式”生成；
// 和模板生成的名字一样时不传 output_filename，仍由后端按模板命名。
// 这本书以前用同一格式下载过（或下载后改过名）时，默认沿用记录里的文件名。
function detailHistoryFilenameStem(detail = state.currentDetail) {
  if (!detail) return '';
  const format = state.detailForm.file_format === 'epub' ? 'epub' : 'txt';
  const record = (state.history?.items || []).find((item) => String(item.book_id) === String(detail.book_id)
    && String(item.file_format || '').toLowerCase() === format && String(item.output_filename || '').trim());
  if (!record) return '';
  const stem = String(record.output_filename).trim().replace(/\.(txt|epub)$/i, '');
  // #493：记录里的名字是按旧的“导出文件名格式”自动起的，而格式已经改了，就不再沿用，
  // 不然改成 {original_title} 之后，下载过的书还是旧名字。下载后手动改过的名字照旧沿用。
  const recordTemplate = String(record.filename_template || '').trim();
  const currentTemplate = String(state.settingsForm.filename_template || '').trim();
  if (!recordTemplate || !currentTemplate || recordTemplate === currentTemplate) return stem;
  return historyStemFromTemplate(stem, recordTemplate, detail) ? '' : stem;
}

// #493：stem 是不是用 template 按这本书的某个书名（现名、原名、又名、曾用名）自动生成的。
function historyStemFromTemplate(stem, template, detail) {
  const names = [detail.book_name, detail.title, detail.original_title]
    .concat(Array.isArray(detail.other_titles) ? detail.other_titles : [])
    .concat(Array.isArray(detail.alias) ? detail.alias : [])
    .map((name) => String(name || '').trim())
    .filter(Boolean);
  return names.some((name) => window.LocalBackendViewModel.exportFilenameStem(template, {
    ...detailFilenameTemplateMeta(detail),
    title: name,
  }) === stem);
}

function detailFilenameDefaultStem(detail = state.currentDetail) {
  return detailHistoryFilenameStem(detail) || detailFilenameTemplateStem(detail);
}

function detailFilenameTemplateMeta(detail) {
  return {
    title: detail.book_name,
    // #493：以前漏了原名，文件名格式里的 {original_title} 在详情页一律退回现名。
    original_title: detail.original_title,
    author: detail.author,
    book_id: detail.book_id,
    status: detail.creation_status_text || detail.status,
    chapter_count: detail.chapter_count,
    word_count: detail.word_count,
    last_update: detail.last_chapter_update_time,
  };
}

function detailFilenameTemplateStem(detail = state.currentDetail) {
  if (!detail) return '';
  return window.LocalBackendViewModel.exportFilenameStem(state.settingsForm.filename_template, detailFilenameTemplateMeta(detail));
}

function detailCustomFilename(detail = state.currentDetail) {
  if (!detail) return null;
  const form = state.detailForm;
  if (form.custom_filename_book_id !== detail.book_id) return null;
  return typeof form.custom_filename === 'string' ? form.custom_filename : null;
}

function detailFilenameValidation(detail = state.currentDetail) {
  const custom = detailCustomFilename(detail);
  const format = state.detailForm.file_format === 'epub' ? 'epub' : 'txt';
  // 没动过输入框时，只有沿用记录里的旧文件名才需要告诉后端；否则后端按模板命名，结果一样。
  const value = custom === null ? detailHistoryFilenameStem(detail) : custom;
  if (custom === null && !value) return { ok: true, changed: false, fileName: '', message: '' };
  const result = window.LocalBackendViewModel.validateExportFilenameStem(value, format);
  return { ...result, changed: result.value !== detailFilenameTemplateStem(detail) };
}

function detailFilenameHintText(detail = state.currentDetail) {
  const check = detailFilenameValidation(detail);
  if (!check.ok) return { text: translateUiText(check.message), error: true };
  return { text: translateUiText('默认按“导出文件名格式”生成；在这里改名只影响这一本，扩展名会自动加上。'), error: false };
}

function detailFilenameFieldMarkup(detail) {
  const defaultStem = detailFilenameDefaultStem(detail);
  const custom = detailCustomFilename(detail);
  const value = custom === null ? defaultStem : custom;
  const format = state.detailForm.file_format === 'epub' ? 'epub' : 'txt';
  const hint = detailFilenameHintText(detail);
  return `<div class="field detail-filename-field">
            <label class="field-label" for="detailFilenameInput">文件名</label>
            <div class="filename-input-row">
              <input id="detailFilenameInput" class="text-input" type="text" value="${escapeHtml(value)}" placeholder="${escapeHtml(defaultStem)}" autocomplete="off" spellcheck="false" maxlength="180">
              <span class="filename-input-ext">.${format}</span>
            </div>
            <div class="field-hint${hint.error ? ' field-hint-error' : ''}" id="detailFilenameHint">${escapeHtml(hint.text)}</div>
          </div>`;
}

// 设置就近：下载时直接给“包含段评”和“附带书评页”，和“设置 → 下载 → 段评导出”是同一个值。
function detailCommentOptionsMarkup() {
  const form = state.settingsForm || {};
  const disabled = state.settingsLoaded ? '' : ' disabled';
  const epub = state.detailForm.file_format === 'epub';
  return `<div class="field detail-comment-options">
            <label class="switch-row"><input type="checkbox" data-detail-setting="include_paragraph_comments"${form.include_paragraph_comments ? ' checked' : ''}${disabled}><span>包含段评</span></label>
            ${epub ? `<label class="switch-row"><input type="checkbox" data-detail-setting="book_reviews"${form.comment_style?.book_reviews ? ' checked' : ''}${disabled}><span>附带书评页</span></label>` : ''}
            <div class="field-hint">和“设置 → 下载 → 段评导出”同步，更多样式在那里设置。</div>
          </div>`;
}

function syncDetailCommentOptions() {
  document.querySelectorAll('[data-detail-setting]').forEach((input) => {
    if (input.dataset.detailSetting === 'book_reviews') input.checked = Boolean(state.settingsForm.comment_style?.book_reviews);
    else input.checked = Boolean(state.settingsForm[input.dataset.detailSetting]);
    input.disabled = !state.settingsLoaded;
  });
}

function updateDetailFilenameHint() {
  const hintEl = document.getElementById('detailFilenameHint');
  if (!hintEl) return;
  const hint = detailFilenameHintText();
  hintEl.textContent = hint.text;
  hintEl.classList.toggle('field-hint-error', hint.error);
}

async function createDownloadRequest(overwriteExisting = false) {
  return api('create_download', {
    book_id: state.currentDetail.book_id,
    book_name: state.currentDetail.book_name,
    // #493：后端拿到的目录里没有原名时，{original_title} 用这个。
    original_title: state.currentDetail.original_title || '',
    author: state.currentDetail.author,
    book_input: state.currentDetail.book_id,
    save_dir: state.detailForm.save_dir,
    file_format: state.detailForm.file_format,
    overwrite_existing: overwriteExisting,
    ...detailOutputFilenameParams(),
    ...currentChapterRangeParams(),
  });
}

function detailOutputFilenameParams() {
  const check = detailFilenameValidation();
  return check.ok && check.changed ? { output_filename: check.fileName } : {};
}

async function createDownloadForBook(detail, overwriteExisting = false) {
  return api('create_download', {
    book_id: detail.book_id,
    book_name: detail.book_name,
    original_title: detail.original_title || '',
    author: detail.author,
    book_input: detail.book_id,
    save_dir: state.detailForm.save_dir || state.settingsForm.save_dir || '',
    file_format: state.detailForm.file_format || state.settingsForm.file_format || 'txt',
    overwrite_existing: overwriteExisting,
    ...currentChapterRangeParams(),
  });
}


// #487：开始下载时保存目录已经不在了（被删掉、挪走或改名，后端回 code=save_dir_missing）。
// 手机存储里的目录先问要不要在原位置重新创建；建不了、或者用户想换个地方，就让他重新选目录。
// 返回 true 表示目录已经好了，调用方可以再下一次；false 表示取消了，已经提示过。
function isSaveDirMissingError(error) {
  return error?.code === 'save_dir_missing';
}

function currentDownloadSaveDir() {
  return String(state.detailForm.save_dir || state.settingsForm.save_dir || '').trim();
}

async function reselectMissingSaveDir(oldDir) {
  let result = null;
  try {
    result = await chooseDirectory(state.app?.default_download_path || '', 'settings');
  } catch (error) {
    showErrorToast(error, '选择目录失败', { keepDetail: true });
    return false;
  }
  if (!result?.selected || !result.path) {
    showToast('未选择保存目录，已取消下载', 'info');
    return false;
  }
  const chosen = result.path;
  const settingsUsedOldDir = !state.settingsForm.save_dir || state.settingsForm.save_dir === oldDir;
  if (!state.detailForm.save_dir || state.detailForm.save_dir === oldDir) state.detailForm.save_dir = chosen;
  if (settingsUsedOldDir) {
    updateSettingsPreference('save_dir', chosen);
    try {
      await saveDownloadPreferences();
    } catch (error) {
      showErrorToast(error, '设置保存失败', { keepDetail: true });
      return false;
    }
    if (state.settingsDirty) {
      showToast('设置尚未保存，请检查后重试', 'error');
      return false;
    }
  }
  if (state.currentDetail?.book_id) renderBookDetail();
  showToast('保存目录已更新', 'success');
  return true;
}

async function resolveMissingSaveDir(error) {
  const dir = currentDownloadSaveDir();
  const shown = formatStoragePathForDisplay(dir);
  const pathLine = shown ? `\n\n${shown}` : '';
  const recreatable = Boolean(error?.payload?.recreatable ?? error?.recreatable);
  if (!recreatable || !dir) {
    const pick = await showConfirm({
      title: '保存目录不存在',
      message: `${translateUiText('保存目录已经不存在了，可能被删除、移动或改名。这个位置没法自动重新创建，请重新选择保存目录。')}${pathLine}`,
      confirmText: '重新选择目录',
      cancelText: '取消',
      tone: 'warning',
    });
    if (!pick) {
      showToast('已取消下载', 'info');
      return false;
    }
    return reselectMissingSaveDir(dir);
  }
  const answer = await showConfirm({
    title: '保存目录不存在',
    message: `${translateUiText('保存目录已经不存在了，可能被删除、移动或改名。要在原来的位置重新创建这个文件夹，然后继续下载吗？')}${pathLine}`,
    confirmText: '重新创建并下载',
    altConfirm: { text: '重新选择目录', tone: 'accent' },
    cancelText: '取消',
    tone: 'warning',
  });
  if (answer === 'alt') return reselectMissingSaveDir(dir);
  if (!answer) {
    showToast('已取消下载', 'info');
    return false;
  }
  try {
    await api('recreate_save_dir', { save_dir: dir });
    showToast('保存目录已重新创建', 'success');
    return true;
  } catch (recreateError) {
    const pick = await showConfirm({
      title: '没能重新创建保存目录',
      message: `${userErrorText(recreateError, '没能重新创建保存目录，请重新选择保存目录')}${pathLine}`,
      confirmText: '重新选择目录',
      cancelText: '取消',
      tone: 'warning',
    });
    if (!pick) {
      showToast('已取消下载', 'info');
      return false;
    }
    return reselectMissingSaveDir(dir);
  }
}

async function startDownload(options = {}) {
  if (!state.currentDetail?.book_id) {
    showToast('请先选择一本书', 'error');
    return;
  }
  const filenameCheck = detailFilenameValidation();
  if (!filenameCheck.ok) {
    showToast(filenameCheck.message, 'error');
    setDetailDownloadOptionsOpen(true);
    document.getElementById('detailFilenameInput')?.focus();
    return;
  }
  if (!(await ensureSaveDirectoryChosen())) return;
  try {
    const job = await withUserAction('正在创建下载任务...', async () => createDownloadRequest(false));
    if (!job) return;
    showDownloadCreatedToast('下载任务已创建');
  } catch (error) {
    if (error?.status === 409 && error?.code === 'file_conflict' && error?.conflict) {
      const files = (error.conflict.conflicts || []).map((item) => item.path).filter(Boolean);
      const detailLines = files.length ? `\n\n${files.join('\n')}` : '';
      const overwrite = await showConfirm({
        title: '发现同名文件',
        message: `发现同名文件。\n\n点击“覆盖并继续”覆盖已有文件；点击“取消”后可以在“文件名”里换个名字再下载。${detailLines}`,
        confirmText: '覆盖并继续',
        cancelText: '取消',
        tone: 'warning',
      });
      if (!overwrite) {
        showToast('已取消下载，请先手动处理同名文件', 'info');
        return;
      }
      try {
        const overwriteJob = await withUserAction('正在覆盖已有文件并创建下载任务...', async () => createDownloadRequest(true));
        if (overwriteJob) showToast('下载任务已创建，已有文件将被覆盖', 'success');
      } catch (retryError) {
        showToast(retryError.message, 'error');
      }
      return;
    }
    if (isSaveDirMissingError(error) && !options?.saveDirRetried) {
      if (await resolveMissingSaveDir(error)) await startDownload({ saveDirRetried: true });
      return;
    }
    showErrorToast(error, '下载任务创建失败', { keepDetail: true });
  }
}

async function downloadBookCover() {
  const detail = state.currentDetail;
  if (!detail?.book_id) {
    showToast('请先选择一本书', 'error');
    return;
  }
  if (!(await ensureSaveDirectoryChosen())) return;
  const request = (overwriteExisting) => api('download_cover', {
    book_id: detail.book_id,
    book_input: detail.book_id,
    save_dir: state.detailForm.save_dir,
    overwrite_existing: overwriteExisting,
  });
  try {
    const result = await withUserAction('正在下载封面...', async () => request(false));
    if (result) showToast('封面已保存', 'success');
  } catch (error) {
    if (error?.status === 409 && error?.code === 'file_conflict') {
      const overwrite = await showConfirm({
        title: '发现同名文件',
        message: '同名封面文件已存在。点击“覆盖并继续”覆盖已有文件。',
        confirmText: '覆盖并继续',
        cancelText: '取消',
        tone: 'warning',
      });
      if (!overwrite) {
        showToast('已取消封面下载', 'info');
        return;
      }
      try {
        await withUserAction('正在覆盖已有封面...', async () => request(true));
        showToast('封面已保存，已覆盖同名文件', 'success');
      } catch (retryError) {
        showToast(retryError.message, 'error');
      }
      return;
    }
    showErrorToast(error, '封面下载失败', { keepDetail: true });
  }
}

async function cancelRunningJob(jobId) {
  try {
    await withUserAction('正在取消任务...', async () => {
      await api('cancel_job', { job_id: jobId });
    });
    showToast('已发送取消请求', 'info');
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

async function startBookshelfDownload(bookId, options = {}) {
  const entry = state.bookshelf.find((b) => String(b.book_id || '') === String(bookId || '')) || {};
  if (!(await ensureSaveDirectoryChosen())) return;
  try {
    const book = {
      book_id: bookId,
      book_name: entry.book_name || '',
      author: entry.author || '',
    };
    await withUserAction('正在创建下载任务...', async () => createDownloadForBook(book, false));
    showToast('书架下载任务已创建', 'success');
  } catch (error) {
    if (error?.status === 409 && error?.code === 'file_conflict' && error?.conflict) {
      const files = (error.conflict.conflicts || []).map((item) => item.path).filter(Boolean);
      const overwrite = await showConfirm({
        title: '发现同名文件',
        message: `发现同名文件。\n\n点击“覆盖并继续”覆盖已有文件；点击“取消”后请先手动重命名或移动现有文件。${files.length ? `\n\n${files.join('\n')}` : ''}`,
        confirmText: '覆盖并继续',
        cancelText: '取消',
        tone: 'warning',
      });
      if (!overwrite) return;
      try {
        const book = {
          book_id: bookId,
          book_name: entry.book_name || '',
          author: entry.author || '',
        };
        await withUserAction('正在覆盖已有文件并创建下载任务...', async () => createDownloadForBook(book, true));
        showToast('书架下载任务已创建，已有文件将被覆盖', 'success');
      } catch (retryError) {
        showToast(retryError.message, 'error');
      }
      return;
    }
    if (isSaveDirMissingError(error) && !options?.saveDirRetried) {
      if (await resolveMissingSaveDir(error)) await startBookshelfDownload(bookId, { saveDirRetried: true });
      return;
    }
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

async function cacheOfflineBook(bookId, options = {}) {
  const localEntry = state.bookshelf.find((book) => String(book.book_id || '') === String(bookId || ''));
  const officialEntry = (state.officialBookshelf?.items || []).find((book) => String(book.book_id || '') === String(bookId || ''));
  const detailEntry = String(state.currentDetail?.book_id || '') === String(bookId || '')
    ? state.currentDetail
    : null;
  const entry = localEntry || officialEntry || detailEntry || {};
  const shouldAddToLocalBookshelf = !localEntry;
  try {
    const job = await withUserAction(options.forceRefresh ? '正在更新离线内容...' : '正在缓存离线内容...', async () => {
      return api('offline_book_cache', {
        book_id: bookId,
        force_refresh: Boolean(options.forceRefresh),
        book_name: entry.book_name || entry.title || '',
        author: entry.author || '',
      });
    });
    if (Array.isArray(job?.bookshelf)) {
      state.bookshelf = job.bookshelf;
    } else if (shouldAddToLocalBookshelf) {
      // Compatibility fallback for an older backend. Current Rust builds add
      // every offline book to the local shelf before returning the task.
      await addToBookshelf(
        entry.book_id || bookId,
        entry.title || entry.book_name || '',
        entry.author || '',
        entry.cover_url || '',
        '',
        entry.description || '',
      );
    }
    renderBookshelf();
    renderBookDetail();
    invalidateBookContentCache(bookId);
    scheduleBookCatalogSync(bookId);
    // #304 已完整缓存时后端直接返回，不建新任务、不堆历史记录。
    if (job?.already_complete) {
      showToast(`${translateUiText('离线内容已完整')}${job.cached_chapters}/${job.total_chapters}${translateUiText('章')}${translateUiText('，无需重复缓存')}`, 'success');
    } else {
      showToast(options.forceRefresh ? '离线更新任务已创建' : '离线缓存任务已创建', 'success');
    }
  } catch (error) {
    showErrorToast(error, '离线缓存失败', { keepDetail: true });
  }
}

async function pauseRunningJob(jobId) {
  try {
    await withUserAction('正在暂停任务...', async () => {
      await api('pause_job', { job_id: jobId });
    });
    showToast('下载任务已暂停', 'info');
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

async function resumeRunningJob(jobId) {
  try {
    await withUserAction('正在继续任务...', async () => {
      await api('resume_job', { job_id: jobId });
    });
    showToast('下载任务已继续', 'success');
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

async function retryRunningJob(jobId) {
  try {
    await withUserAction('正在重试下载失败的章节...', async () => {
      await api('retry_download', { job_id: jobId });
    });
    showToast('已开始重试下载，未成功的章节将继续补全', 'success');
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

async function openPath(path, select = false) {
  try {
    await withUserAction(select ? '正在打开目录...' : '正在打开目标...', async () => {
      await api('open_path', { path, select });
    });
  } catch (error) {
    showErrorToast(error, '打开失败', { keepDetail: true });
  }
}

async function openUpdateRelease(update = state.updateStatus) {
  const releasesUrl = updateManualUrl(update);
  if (!releasesUrl) {
    showToast('未找到 GitHub 发布页地址', 'error');
    return;
  }
  await openPath(releasesUrl, false);
}

async function startOneClickUpdate() {
  const update = state.updateStatus || {};
  if (!update.has_update || !update.can_update) {
    showToast('当前没有安全匹配的自动更新包', 'error');
    return;
  }
  const version = update.latest_version || update.release_name || '新版本';
  try {
    state.updateStatus = {
      ...state.updateStatus,
      updating: {
        in_progress: true,
        phase: 'preparing',
        message: '正在准备更新',
        percent: 0,
        version,
      },
    };
    renderTopbarUpdate();
    await api('start_update', {});
    showToast(
      updateSuccessMessage(update),
      'success',
    );
  } catch (error) {
    state.updateStatus = {
      ...state.updateStatus,
      updating: {
        in_progress: false,
        phase: 'failed',
        message: '更新失败',
        error: error.message,
      },
    };
    renderTopbarUpdate();
    showErrorToast(error, '更新失败', { keepDetail: true });
    closeUpdateChoiceDialog('cancel');
  }
}

// Issue #373: fold the history header's redownload / selection / delete
// buttons into three sub-option menus so the top bar fits without scrolling.
// The buttons keep their original ids and every event binding; they are only
// moved into the popups at init time, so all the disabled / textContent
// updates in renderHistory() keep working unchanged.
const HISTORY_MENU_GROUPS = [
  {
    anchor: 'historyRedownloadMenuButton',
    popup: 'historyRedownloadMenu',
    items: ['historyRedownloadUpdatedButton', 'historyRedownloadSelectedButton'],
  },
  {
    anchor: 'historySelectionMenuButton',
    popup: 'historySelectionMenu',
    items: ['historySelectAllButton', 'historyInvertSelectionButton', 'historySelectUpdatableButton'],
  },
  {
    anchor: 'historyDeleteMenuButton',
    popup: 'historyDeleteMenu',
    items: ['historyRemoveSelectedButton', 'historyDeleteSelectedButton'],
  },
  {
    // UI refresh：次要操作（检查书籍更新、清空记录）收进“更多”。
    anchor: 'historyMoreMenuButton',
    popup: 'historyMoreMenu',
    items: ['historyCheckUpdatesButton', 'historyClearButton'],
  },
];

function openHistoryMenuPopup() {
  return HISTORY_MENU_GROUPS
    .map((group) => dom[group.popup])
    .find((popup) => popup && !popup.classList.contains('hidden'))
    || dom.historyTableWrap?.querySelector('.history-row-delete-menu:not(.hidden)');
}

function closeHistoryMenus() {
  for (const group of HISTORY_MENU_GROUPS) {
    const popup = dom[group.popup];
    if (popup) {
      popup.classList.add('hidden');
      popup.hidden = true;
    }
    const anchor = dom[group.anchor];
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
  }
  for (const popup of dom.historyTableWrap?.querySelectorAll('.history-row-delete-menu') || []) {
    popup.classList.add('hidden');
    popup.hidden = true;
    popup.closest('.menu-anchor')?.querySelector('[aria-expanded]')?.setAttribute('aria-expanded', 'false');
  }
}

function toggleHistoryMenu(anchor, popup) {
  if (!anchor || !popup) return;
  const wasOpen = !popup.classList.contains('hidden');
  closeHistoryMenus();
  if (wasOpen) return;
  const rect = anchor.getBoundingClientRect();
  const width = Math.max(rect.width, 236);
  popup.style.width = `${width}px`;
  const left = Math.min(rect.right - width, Math.max(8, (window.innerWidth || 0) - width - 8));
  popup.style.left = `${Math.max(8, left)}px`;
  popup.style.top = `${Math.round(rect.bottom + 6)}px`;
  popup.classList.remove('hidden');
  popup.hidden = false;
  // Keep the popup on screen when the header sits near the bottom edge. On a
  // landscape phone the bottom tab bar (and the system bar under it) is the
  // real edge, so open above the button when there is no room below it.
  const height = popup.offsetHeight || 160;
  let bottomLimit = window.innerHeight || 0;
  const nav = document.querySelector('.tabbar');
  if (nav) {
    const navRect = nav.getBoundingClientRect();
    if (navRect.height && navRect.top > rect.bottom && navRect.bottom >= bottomLimit - 2) {
      bottomLimit = navRect.top;
    }
  }
  if (bottomLimit && rect.bottom + 6 + height > bottomLimit - 8) {
    const above = rect.top - 6 - height;
    const top = above >= 8 ? above : bottomLimit - height - 8;
    popup.style.top = `${Math.max(8, Math.round(top))}px`;
  }
  anchor.setAttribute('aria-expanded', 'true');
}

function mountHistoryMenus() {
  for (const group of HISTORY_MENU_GROUPS) {
    const popup = dom[group.popup];
    const anchor = dom[group.anchor];
    if (!popup || popup.dataset.mounted === '1') continue;
    popup.dataset.mounted = '1';
    for (const id of group.items) {
      const button = dom[id];
      if (!button || button.isConnected === false) continue;
      button.classList.add('menu-item');
      button.classList.remove('hidden');
      button.hidden = false;
      button.setAttribute('role', 'menuitem');
      popup.appendChild(button);
    }
    anchor?.addEventListener('click', (event) => {
      event.preventDefault();
      toggleHistoryMenu(anchor, popup);
    });
    popup.addEventListener('click', () => closeHistoryMenus());
  }
  document.addEventListener('pointerdown', (event) => {
    if (!openHistoryMenuPopup()) return;
    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest('.menu-anchor')) return;
    closeHistoryMenus();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openHistoryMenuPopup()) closeHistoryMenus();
  });
  window.addEventListener('resize', closeHistoryMenus);
}

// Issue #374: a floating "back to the top" button for the non-reader pages.
// It only appears once a list has really scrolled, it animates with
// requestAnimationFrame (not scrollTo's smooth behaviour, which cannot be
// cancelled), and any wheel / touch / pointer / keyboard scrolling stops it.
const SCROLL_TOP_THRESHOLD = 320;

let scrollTopAnimation = null;

function cancelScrollToTopAnimation() {
  const animation = scrollTopAnimation;
  if (!animation) return;
  animation.cancelled = true;
  if (scrollTopAnimation === animation) scrollTopAnimation = null;
  if (typeof animation.cleanup === 'function') animation.cleanup();
}

function scrollTopScroller() {
  if (state.reader?.open) return null;
  if (dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden')) return null;
  if (dom.disguiseOverlay && !dom.disguiseOverlay.classList.contains('hidden')) return null;
  const activeView = (typeof document !== 'undefined' && document.querySelector)
    ? document.querySelector('[data-view-panel].active')
    : null;
  const scope = activeView || document.body;
  if (!scope || !scope.querySelectorAll) return null;
  const candidates = [];
  const push = (element) => {
    if (!element || candidates.includes(element)) return;
    if (element.scrollHeight <= element.clientHeight + 1) return;
    candidates.push(element);
  };
  push(scope);
  scope.querySelectorAll('.table-wrap, .settings-grid, .panel-shell, .bookshelf-panel, #bookDetailPanel')
    .forEach(push);
  // Mobile layouts grow with their contents and scroll the document itself.
  push(document.scrollingElement);
  return candidates.find((element) => element.scrollTop > SCROLL_TOP_THRESHOLD)
    || candidates.find((element) => element.scrollTop > 0)
    || null;
}

function syncScrollTopButton() {
  const button = dom.scrollTopButton;
  if (!button) return;
  const scroller = scrollTopScroller();
  const visible = Boolean(scroller && scroller.scrollTop > SCROLL_TOP_THRESHOLD);
  button.classList.toggle('hidden', !visible);
  button.hidden = !visible;
  button.setAttribute('aria-hidden', visible ? 'false' : 'true');
}

function scrollToTop(scroller) {
  const button = dom.scrollTopButton;
  const from = scroller.scrollTop;
  if (!from) return;
  cancelScrollToTopAnimation();
  const duration = Math.max(260, Math.min(760, Math.round(from * 0.6)));
  const now = () => (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const startedAt = now();
  const animation = { cancelled: false, cleanup() {} };
  scrollTopAnimation = animation;

  let selfDriven = false;
  const interrupt = (event) => {
    const target = event && event.target;
    if (button && target && typeof target.closest === 'function' && target.closest('#scrollTopButton')) return;
    cancelScrollToTopAnimation();
  };
  const onScroll = () => {
    if (!selfDriven) cancelScrollToTopAnimation();
  };
  const onKey = (event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar'].includes(event.key)) interrupt(event);
  };

  animation.cleanup = () => {
    window.removeEventListener('wheel', interrupt, true);
    window.removeEventListener('touchstart', interrupt, true);
    window.removeEventListener('touchmove', interrupt, true);
    window.removeEventListener('pointerdown', interrupt, true);
    window.removeEventListener('keydown', onKey, true);
    scroller.removeEventListener('scroll', onScroll, true);
  };
  window.addEventListener('wheel', interrupt, true);
  window.addEventListener('touchstart', interrupt, true);
  window.addEventListener('touchmove', interrupt, true);
  window.addEventListener('pointerdown', interrupt, true);
  window.addEventListener('keydown', onKey, true);
  scroller.addEventListener('scroll', onScroll, true);

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const frame = () => {
    if (animation.cancelled) return;
    const progress = Math.min(1, (now() - startedAt) / duration);
    selfDriven = true;
    scroller.scrollTop = from * (1 - easeOutCubic(progress));
    if (progress >= 1) {
      cancelScrollToTopAnimation();
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function initScrollTopButton() {
  const onScroll = () => syncScrollTopButton();
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  document.addEventListener('scroll', onScroll, { passive: true, capture: true });
  window.addEventListener('resize', syncScrollTopButton);
  dom.scrollTopButton?.addEventListener('click', () => {
    const scroller = scrollTopScroller();
    if (scroller) scrollToTop(scroller);
  });
  syncScrollTopButton();
}

// ---- Issue #430：本地阅读历史 ---------------------------------------------
// 后端在保存阅读进度（bookshelf_progress）时记一笔，不用登录，搜索打开、没下载的书
// 也会记下。这里负责“历史”页里的“阅读历史”分页：列表、接着读、删单条、清空。
const HISTORY_MODE_STORAGE_KEY = 'fanqie.history.mode';
let readingHistoryFillStarted = false;

function readingHistoryEnabled() {
  return readExtraPrefs().reading_history_enabled !== false;
}

function loadHistoryMode() {
  const normalize = window.LocalBackendViewModel?.normalizeHistoryMode;
  let value = 'downloads';
  try {
    value = localStorage.getItem(HISTORY_MODE_STORAGE_KEY) || 'downloads';
  } catch (_) {
    value = 'downloads';
  }
  return typeof normalize === 'function' ? normalize(value) : (value === 'reading' ? 'reading' : 'downloads');
}

function syncHistoryMode() {
  const mode = state.historyMode === 'reading' ? 'reading' : 'downloads';
  const panel = dom.readingHistoryPane?.closest('.history-panel');
  panel?.classList.toggle('history-mode-reading', mode === 'reading');
  for (const button of dom.historyModeSwitch?.querySelectorAll('[data-history-mode]') || []) {
    const active = button.dataset.historyMode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

function setHistoryMode(mode) {
  const next = mode === 'reading' ? 'reading' : 'downloads';
  state.historyMode = next;
  try {
    localStorage.setItem(HISTORY_MODE_STORAGE_KEY, next);
  } catch (_) {
    // 存不下就只在这次打开里记住。
  }
  closeHistoryMenus();
  renderHistory();
}

function readingHistoryItemMarkup(item) {
  const vm = window.LocalBackendViewModel;
  const progress = state.readingProgress?.[item.book_id];
  const view = vm.readingHistoryEntryView(item, progress);
  const bookId = escapeHtml(view.bookId);
  const title = escapeHtml(view.title);
  const kind = view.kind === 'drama' || view.kind === 'comic' ? view.kind : 'book';
  const kindLabel = kind === 'drama' ? '短剧' : kind === 'comic' ? '漫画' : '';
  const chapterId = escapeHtml(item?.chapter_id || '');
  // 书是「接着读」，短剧/漫画是「继续看」——两件事别用同一个词。
  const openText = kind === 'book' ? `接着读《${title}》` : `继续看《${title}》`;
  const meta = [kindLabel, view.author, view.timeText].filter(Boolean).map(escapeHtml).join(' · ');
  return `<div class="reading-history-item" role="listitem" data-book-id="${bookId}" data-kind="${kind}">
    <button class="reading-history-open" type="button" data-action="reading-history-open" data-book-id="${bookId}" data-kind="${kind}" data-chapter-id="${chapterId}" data-book-name="${view.hasTitle ? title : ''}" aria-label="${openText}">
      <span class="reading-history-cover">${coverMarkup(view.coverUrl, view.title)}</span>
      <span class="reading-history-text">
        <span class="reading-history-title">${title}</span>
        <span class="reading-history-position">${escapeHtml(view.positionText)}</span>
        ${meta ? `<span class="reading-history-meta">${meta}</span>` : ''}
      </span>
    </button>
    <button class="ghost-button reading-history-remove" type="button" data-action="reading-history-remove" data-book-id="${bookId}" data-kind="${kind}" aria-label="从历史删除《${title}》" title="删除这条记录">删除</button>
  </div>`;
}

function renderReadingHistory() {
  if (!dom.readingHistoryList) return;
  const vm = window.LocalBackendViewModel;
  if (typeof vm?.readingHistoryEntryView !== 'function') return;
  const items = Array.isArray(state.readingHistory) ? state.readingHistory : [];
  if (dom.readingHistoryClearButton) dom.readingHistoryClearButton.disabled = items.length === 0;
  if (state.historyMode !== 'reading') return;
  maybeFillReadingHistory(items);
  if (!items.length) {
    const hint = readingHistoryEnabled()
      ? '还没有记录。读过的书、看过的短剧和漫画都会记在这里，点一下从上次的位置接着看，不用登录。'
      : '还没有记录。“记录阅读历史”已在“设置 → 系统”里关闭，打开后读过的内容会出现在这里。';
    setHtmlIfChanged(dom.readingHistoryList, 'readingHistoryList', `<div class="empty-state history-empty-state"><div>${escapeHtml(hint)}</div><div class="empty-state-actions"><button class="accent-button" type="button" data-action="history-empty-go-search">去找书</button></div></div>`);
    return;
  }
  const visible = vm.filterReadingHistory(items, state.readingHistoryFilter);
  if (!visible.length) {
    setHtmlIfChanged(dom.readingHistoryList, 'readingHistoryList', '<div class="empty-state">没有符合条件的记录，换个筛选词试试。</div>');
    return;
  }
  setHtmlIfChanged(dom.readingHistoryList, 'readingHistoryList', visible.map(readingHistoryItemMarkup).join(''));
}

// 升级前读过、本地查不到书名的书：打开阅读历史时联网补一次书名、作者和封面。
function maybeFillReadingHistory(items) {
  if (readingHistoryFillStarted) return;
  if (!items.some((item) => !String(item?.book_name || '').trim())) return;
  readingHistoryFillStarted = true;
  api('reading_history_fill', {}).catch(() => {
    // 没网或取不到时保持原样，列表里先显示书籍 ID，下次启动再试。
  });
}

async function removeReadingHistoryEntry(bookId, kind = 'book') {
  if (!bookId) return;
  const wanted = kind === 'drama' || kind === 'comic' ? kind : 'book';
  const sameKind = (item) => (item?.kind === 'drama' || item?.kind === 'comic' ? item.kind : 'book') === wanted;
  const before = state.readingHistory;
  state.readingHistory = (before || []).filter((item) => !(sameKind(item) && item.book_id === bookId));
  renderReadingHistory();
  try {
    const result = await api('reading_history_remove', { book_id: bookId, kind: wanted });
    if (Array.isArray(result?.reading_history)) state.readingHistory = result.reading_history;
    renderReadingHistory();
    showToast('已从阅读历史删除，阅读进度保留', 'success');
  } catch (error) {
    state.readingHistory = before;
    renderReadingHistory();
    showErrorToast(error, '删除失败，请稍后重试');
  }
}

async function clearReadingHistory() {
  if (!(state.readingHistory || []).length) return;
  const ok = await showConfirm({
    title: '清空阅读历史',
    message: '确定清空全部阅读历史吗？只清理这个列表，书的阅读进度会保留，再打开同一本书仍然从上次的位置开始。',
    confirmText: '清空',
    cancelText: '取消',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await api('reading_history_clear', {});
    state.readingHistory = [];
    renderReadingHistory();
    showToast('阅读历史已清空', 'success');
  } catch (error) {
    showErrorToast(error, '清空失败，请稍后重试');
  }
}

function bindReadingHistory() {
  state.historyMode = loadHistoryMode();
  dom.historyModeSwitch?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-history-mode]');
    if (button) setHistoryMode(button.dataset.historyMode);
  });
  dom.readingHistoryFilterInput?.addEventListener('input', (event) => {
    state.readingHistoryFilter = event.target.value;
    renderReadingHistory();
  });
  dom.readingHistoryClearButton?.addEventListener('click', () => { void clearReadingHistory(); });
  dom.readingHistoryList?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const bookId = button.dataset.bookId || '';
    const kind = button.dataset.kind === 'drama' || button.dataset.kind === 'comic' ? button.dataset.kind : 'book';
    if (button.dataset.action === 'reading-history-open' && bookId) {
      if (kind === 'book') openReader(bookId, button.dataset.bookName || bookId);
      else void window.openMediaFromShelf?.(kind, bookId, button.dataset.chapterId || '');
    } else if (button.dataset.action === 'reading-history-remove') {
      void removeReadingHistoryEntry(bookId, kind);
    } else if (button.dataset.action === 'history-empty-go-search') {
      goFindBooks();
    }
  });
  syncHistoryMode();
}

async function clearHistory() {
  const choice = await showConfirm({
    title: '清空历史记录',
    message: '可以仅清除本地文件已缺失的记录（文件仍存在的记录会保留，并可继续检查更新），也可以清空全部历史记录（不会删除本地文件；如需同时删除文件，请先使用“删除选中文档”）。',
    confirmText: '仅清除缺失记录',
    cancelText: '取消',
    altConfirm: { text: '全部清空', tone: 'danger' },
  });
  if (choice === false) return;
  const keepExisting = choice === true;
  // Issue #377: "全部清空" wipes every record at once, so it gets its own
  // second confirmation with the red destructive tone.
  if (!keepExisting) {
    const again = await confirmDestructive({
      title: '确认清空全部记录',
      message: '您即将清除所有历史记录，此操作规模较大且不可逆；本地文件不会被删除，下载过的书仍保留在原目录。确定要继续吗？',
      confirmText: '全部清空',
    });
    if (!again) return;
  }
  try {
    await withUserAction('正在清空历史记录...', async () => {
      const payload = await api('clear_history', { keep_existing: keepExisting });
      if (payload.history) state.history = payload.history;
      state.jobs = (state.jobs || []).filter((job) => !isTerminalLocalJobStatus(job.status));
    });
    renderHistory();
    renderJobDrawer();
    showToast(keepExisting ? '已清除文件缺失的记录' : '历史记录已清空', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

async function deleteHistory(recordId) {
  if (!recordId) return;
  const ok = await showConfirm({
    title: '删除历史记录',
    message: '确定删除这条历史记录吗？该操作只删除记录，不删除本地文件。如需同时删除导出的 TXT/EPUB 文件，请在列表勾选后使用“删除选中文档”。',
    confirmText: '删除',
    cancelText: '取消',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await withUserAction('正在删除历史记录...', async () => {
      const payload = await api('remove_history', { record_id: recordId });
      if (payload.history) state.history = payload.history;
    });
    renderHistory();
    showToast('历史记录已删除', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

function setHistorySelection(recordId, selected) {
  const key = String(recordId || '').trim();
  if (!key) return;
  if (selected) state.historySelection.add(key);
  else state.historySelection.delete(key);
  renderHistory();
}

function setVisibleHistorySelection(selected) {
  const checkboxes = dom.historyTableWrap?.querySelectorAll('[data-action="toggle-history-selection"]') || [];
  for (const checkbox of checkboxes) {
    const key = String(checkbox.dataset.recordId || '').trim();
    if (!key) continue;
    if (selected) state.historySelection.add(key);
    else state.historySelection.delete(key);
  }
  renderHistory();
}

// Issue #356：按可见（已按筛选框过滤）的历史记录批量调整选择。
// mode: 'all' 全选 / 'invert' 反选 / 'updatable' 仅选中检查出有更新的记录。
function visibleHistoryRecordIds(predicate = () => true) {
  const checkboxes = dom.historyTableWrap?.querySelectorAll('[data-action="toggle-history-selection"]') || [];
  const visible = new Set([...checkboxes].map((checkbox) => String(checkbox.dataset.recordId || '').trim()).filter(Boolean));
  return (state.history.items || [])
    .filter((item) => visible.has(String(item.record_id || '').trim()) && predicate(item))
    .map((item) => String(item.record_id).trim());
}

function applyHistoryBulkSelection(mode) {
  const visibleIds = visibleHistoryRecordIds();
  if (mode === 'all') {
    for (const id of visibleIds) state.historySelection.add(id);
  } else if (mode === 'invert') {
    for (const id of visibleIds) {
      if (state.historySelection.has(id)) state.historySelection.delete(id);
      else state.historySelection.add(id);
    }
  } else if (mode === 'updatable') {
    const updatable = new Set(visibleHistoryRecordIds((item) => item.update_status === 'available'));
    for (const id of visibleIds) {
      if (updatable.has(id)) state.historySelection.add(id);
      else state.historySelection.delete(id);
    }
    if (!updatable.size) showToast('当前没有检查出更新的书籍，可先点「检查书籍更新」', 'info');
  }
  renderHistory();
}

// ---- Issue #421：下载后给文件改名 ------------------------------------------------
// 改的是磁盘上（Android 是授权目录里）的导出文件，分册 EPUB 的每一册一起改；
// 后端同时更新下载记录里的路径，重新下载、书架、WebDAV 同步都会用新名字。
function historyFileStem(item) {
  const raw = String(item?.output_filename || '').trim()
    || String(item?.save_path || '').split(/[\\/]/).pop()
    || '';
  return raw.replace(/\.(txt|epub)$/i, '');
}

async function renameHistoryDocument(recordId) {
  const id = String(recordId || '').trim();
  const item = (state.history?.items || []).find((entry) => String(entry.record_id || entry.id || '') === id);
  if (!item) {
    showToast('找不到这条下载记录，刷新后再试', 'error');
    return;
  }
  const format = String(item.file_format || 'txt').toLowerCase() === 'epub' ? 'epub' : 'txt';
  const currentStem = historyFileStem(item);
  const vm = window.LocalBackendViewModel;
  const answer = await showConfirm({
    title: '重命名文件',
    message: '新名字会同步到下载记录；分册的 EPUB 会每一册一起改名。',
    confirmText: '重命名',
    input: {
      value: currentStem,
      suffix: `.${format}`,
      label: '新文件名',
      validate: (value) => vm.validateExportFilenameStem(value, format),
    },
  });
  if (answer === false || answer === null || answer === undefined) return;
  const check = vm.validateExportFilenameStem(answer, format);
  if (!check.ok || check.value === currentStem) return;
  const rename = (overwriteExisting) => api('rename_history_document', {
    record_id: id,
    file_name: check.fileName,
    overwrite_existing: overwriteExisting,
  });
  try {
    let result;
    try {
      result = await withUserAction('正在重命名文件...', async () => rename(false));
    } catch (error) {
      if (error?.status !== 409 || error?.code !== 'file_conflict') throw error;
      // 和下载时同一个覆盖确认：列出同名文件，确认后才覆盖。
      const files = (error.conflict?.conflicts || []).map((entry) => entry.path).filter(Boolean);
      const detailLines = files.length ? `\n\n${files.join('\n')}` : '';
      const confirmed = await showConfirm({
        title: '发现同名文件',
        message: `发现同名文件。\n\n点击“覆盖并继续”覆盖已有文件；点击“取消”保留原来的名字。${detailLines}`,
        confirmText: '覆盖并继续',
        cancelText: '取消',
        tone: 'warning',
      });
      if (!confirmed) return;
      result = await withUserAction('正在重命名文件...', async () => rename(true));
    }
    if (result?.history) {
      state.history = result.history;
      renderHistory();
    }
    showToast(`已改名为 ${result?.file_name || check.fileName}`, 'success');
  } catch (error) {
    showErrorToast(error, '重命名失败', { keepDetail: true });
  }
}

async function deleteSelectedHistoryDocuments(recordIdsOverride = null) {
  // A row action must not consume the selection made elsewhere in the list.
  // Click events from the bulk button keep using the current selection.
  const recordIds = Array.isArray(recordIdsOverride) ? recordIdsOverride : [...state.historySelection];
  if (!recordIds.length) return;
  const bookIds = [...new Set((state.history?.items || [])
    .filter((item) => recordIds.includes(item?.record_id))
    .map((item) => String(item?.book_id || '').trim())
    .filter(Boolean))];
  const ok = await showConfirm({
    title: '批量删除导出文档',
    message: `确定删除选中的 ${recordIds.length} 个 TXT/EPUB 文档吗？删除成功后，对应历史记录也会移除；书架、阅读进度、离线正文和阅读时长不受影响。`,
    confirmText: '删除文档',
    cancelText: '取消',
    tone: 'danger',
  });
  if (!ok) return;
  // Issue #377: deleting several documents at once is the accidental-mouse
  // case, so a second confirmation names the scale of what is about to happen.
  if (recordIds.length > 1) {
    const again = await confirmDestructive({
      title: '确认批量删除',
      message: `您即将删除选中的 ${recordIds.length} 个本地文档及对应记录，此操作规模较大且不可逆，确定要继续吗？`,
      confirmText: '确认删除',
    });
    if (!again) return;
  }
  try {
    let result = null;
    await withUserAction('正在删除选中的导出文档...', async () => {
      result = await api('remove_history_documents', { record_ids: recordIds });
      if (result.history) state.history = result.history;
    });
    if (!result) return;
    for (const recordId of recordIds) state.historySelection.delete(recordId);
    renderHistory();
    const failedCount = Array.isArray(result?.failed) ? result.failed.length : 0;
    const removedCount = Number(result?.removed_records || 0);
    if (failedCount) {
      showToast(`已删除 ${removedCount} 个导出文档，另有 ${failedCount} 个未能删除`, 'info');
    } else {
      showToast(`已删除 ${removedCount} 个导出文档`, 'success');
    }
    // 询问失败不影响已经删掉的 TXT/EPUB。
    if (removedCount && bookIds.length) await offerDownloadedAudioRemoval(bookIds).catch(() => {});
  } catch (error) {
    showErrorToast(error, undefined, { keepDetail: true });
  }
}

// #486：删掉一本书的 TXT/EPUB 后，“下载音频”存下的 m4a 还在。这些书下载过音频时，
// 接着问一句要不要一起删；默认保留。
async function offerDownloadedAudioRemoval(bookIds) {
  const found = await countDownloadedAudio(bookIds);
  const chapters = found.reduce((sum, entry) => sum + entry.chapters, 0);
  if (!chapters) return;
  const ok = await showConfirm({
    title: '一起删除有声书音频？',
    message: found.length > 1
      ? `这 ${found.length} 本书还有 ${chapters} 章下载的有声书音频文件（m4a 等），要一起删除吗？`
      : `这本书还有 ${chapters} 章下载的有声书音频文件（m4a 等），要一起删除吗？`,
    confirmText: '删除音频',
    cancelText: '保留音频',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    const total = await withUserAction(
      '正在删除下载的有声书音频...',
      () => removeDownloadedAudio(found.map((entry) => entry.bookId)),
    );
    if (total) showToast(downloadedAudioRemovedMessage(total), total.failed ? 'info' : 'success');
  } catch (error) {
    showErrorToast(error, '删除有声书音频失败', { keepDetail: true });
  }
}

// Issue #364：批量「仅删除下载记录，不删除文件」。
// 与 deleteSelectedHistoryDocuments 的区别：不动磁盘文件，只把勾选的
// 历史记录从列表里移除，书籍文档保留在原目录。
async function deleteSelectedHistoryRecords() {
  const recordIds = [...state.historySelection];
  if (!recordIds.length) return;
  const ok = await showConfirm({
    title: '删除选中记录',
    message: `确定只删除选中的 ${recordIds.length} 条下载记录吗？对应文件会保留在原目录，不会被删除或移动。`,
    confirmText: '仅删除记录',
    cancelText: '取消',
    tone: 'default',
  });
  if (!ok) return;
  // Issue #377: batch record deletion is irreversible, confirm again when the
  // batch is bigger than a single row.
  if (recordIds.length > 1) {
    const again = await confirmDestructive({
      title: '确认批量删除记录',
      message: `您即将删除选中的 ${recordIds.length} 条下载记录，对应文件会保留在原目录；此操作不可逆，确定要继续吗？`,
      confirmText: '确认删除',
    });
    if (!again) return;
  }
  try {
    let result = null;
    await withUserAction('正在删除选中的下载记录...', async () => {
      result = await api('remove_history', { record_ids: recordIds });
      if (result.history) state.history = result.history;
    });
    state.historySelection.clear();
    renderHistory();
    showToast(`已删除 ${recordIds.length} 条下载记录，文件已保留`, 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

// Issue #364：单独删除一条已结束的下载任务记录（含批量任务的子任务），
// 不再只能「清空记录」才能清掉多个批量任务行。
async function deleteJobRecord(jobId) {
  const id = String(jobId || '').trim();
  if (!id) return;
  const ok = await showConfirm({
    title: '删除任务记录',
    message: '确定删除这条已结束的任务记录吗？已下载的文件会保留，不会被删除或移动。',
    confirmText: '删除记录',
    cancelText: '取消',
    tone: 'default',
  });
  if (!ok) return;
  try {
    await withUserAction('正在删除任务记录...', async () => {
      await api('remove_job', { job_id: id });
    });
    state.jobs = (state.jobs || []).filter((job) => String(job.id || '') !== id && String(job.parent_id || '') !== id);
    renderHistory();
    renderJobDrawer();
    renderSidebar();
    showToast('任务记录已删除', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

// ============================================================
// 书架功能
// ============================================================

async function addToBookshelf(bookId, bookName, author, coverUrl, category, description, status, wordNumber, sourceBook = null) {
  try {
    // #492：从详情页加入时带上原名、另一版封面和「番茄原创」。
    const variants = {
      original_title: sourceBook?.original_title || '',
      alt_cover_url: sourceBook?.alt_cover_url || '',
      fanqie_original: sourceBook?.fanqie_original === true,
    };
    const payload = await api('bookshelf_add', {
      book_id: bookId,
      book_name: bookName,
      author,
      cover_url: coverUrl || '',
      category: category || '',
      description: description || '',
      status: status || '',
      word_number: wordNumber || '',
      ...variants,
    });
    if (Array.isArray(payload.items)) {
      state.bookshelf = payload.items;
    } else {
      state.bookshelf = [
        {
          book_id: bookId,
          book_name: bookName,
          author,
          cover_url: coverUrl || '',
          category: category || '',
          description: description || '',
          status: status || '',
          word_number: wordNumber || '',
          ...variants,
          added_at: Date.now() / 1000,
        },
        ...state.bookshelf.filter((item) => String(item.book_id || '') !== String(bookId || '')),
      ];
    }
    renderBookshelf();
    renderBookDetail();
    showToast('已加入本地书架', 'success');
  } catch (error) {
    showErrorToast(error, '加入书架失败');
  }
}

// 书架封面加载失败（多半是旧版本存下的签名地址已过期）：当场换成首字封面，
// 再在后台静默拉一次书籍信息，把书架里的封面地址换成新的。每本书每次启动最多
// 拉一次，排队逐本进行、本与本之间隔开，不会因为整页裂图而一下子打出一串请求。
// 思路参考 fanqie.koplugin 的封面处理。
const bookshelfCoverRefresh = { attempted: new Set(), queue: [], running: false };
const BOOKSHELF_COVER_REFRESH_GAP_MS = 1500;

function bookshelfCoverFallbackTarget(img) {
  if (!img || img.tagName !== 'IMG') return null;
  const holder = img.closest('.bookshelf-card-cover');
  if (!holder) return null;
  const card = img.closest('[data-book-id]');
  if (!card) return null;
  const bookId = String(card.dataset.bookId || '');
  const refreshable = Boolean(bookId)
    && card.dataset.bookshelfKind === 'local'
    && !card.dataset.mediaKind
    && !isLocalBook(bookId);
  return { holder, bookId, title: card.dataset.bookName || '', refreshable };
}

function handleBookshelfCoverError(event) {
  const target = bookshelfCoverFallbackTarget(event?.target);
  if (!target) return;
  target.holder.innerHTML = `<div style="font-size:2rem;">${coverInitialMarkup(target.title || '未知书名')}</div>`;
  if (target.refreshable) queueBookshelfCoverRefresh(target.bookId);
}

function queueBookshelfCoverRefresh(bookId) {
  if (!bookId || bookshelfCoverRefresh.attempted.has(bookId)) return;
  bookshelfCoverRefresh.attempted.add(bookId);
  bookshelfCoverRefresh.queue.push(bookId);
  if (!bookshelfCoverRefresh.running) void drainBookshelfCoverRefresh();
}

async function drainBookshelfCoverRefresh() {
  bookshelfCoverRefresh.running = true;
  try {
    while (bookshelfCoverRefresh.queue.length) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        bookshelfCoverRefresh.queue.length = 0;
        break;
      }
      const bookId = bookshelfCoverRefresh.queue.shift();
      const before = state.bookshelf.find((item) => String(item.book_id || '') === bookId)?.cover_url || '';
      try {
        const detail = await ensureBookDetail(bookId, {});
        if (detail && detail.cover_url && detail.cover_url !== before) {
          await saveBookshelfMetaFromDetail(detail);
          renderBookshelf();
        }
      } catch (error) {
        console.warn('后台刷新书架封面失败', bookId, error);
      }
      if (bookshelfCoverRefresh.queue.length) {
        await new Promise((resolve) => setTimeout(resolve, BOOKSHELF_COVER_REFRESH_GAP_MS));
      }
    }
  } finally {
    bookshelfCoverRefresh.running = false;
  }
}

async function saveBookshelfMetaFromDetail(detail) {
  await api('bookshelf_add', {
    book_id: detail.book_id,
    book_name: detail.book_name,
    author: detail.author,
    cover_url: detail.cover_url || '',
    category: detail.category || '',
    description: detail.description || '',
    status: detail.status || '',
    word_number: detail.word_count || '',
    // #492：书架卡片按设置显示原名和原封面、标「番茄原创」用。
    original_title: detail.original_title || '',
    alt_cover_url: detail.alt_cover_url || '',
    fanqie_original: detail.fanqie_original === true,
  });
  const existing = state.bookshelf.find((item) => String(item.book_id || '') === String(detail.book_id || ''));
  if (existing) {
    existing.status = detail.status || '';
    existing.word_number = detail.word_count || '';
    existing.category = detail.category || '';
    existing.description = detail.description || '';
    if (detail.cover_url) existing.cover_url = detail.cover_url;
  }
}

async function refreshBookshelfMeta(bookId) {
  try {
    const detail = await withUserAction('正在拉取书籍信息...', async () => ensureBookDetail(bookId, {}));
    if (!detail) return;
    await saveBookshelfMetaFromDetail(detail);
    renderBookshelf();
    renderBookDetail();
    showToast('书籍信息已更新', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

function bookshelfRestorePayload(item) {
  // 撤销时带回原来的加入时间（秒，和 bookshelf_list 里的 added_at 同单位），
  // 后端只接受不晚于现在的正数；取不到就不传，按现在处理。
  const addedAt = Number(item.added_at);
  return {
    ...(Number.isFinite(addedAt) && addedAt > 0 ? { added_at: addedAt } : {}),
    book_id: item.book_id,
    book_name: item.book_name || '',
    author: item.author || '',
    cover_url: item.cover_url || '',
    category: item.category || '',
    description: item.description || '',
    status: item.status || '',
    word_number: item.word_number || '',
    kind: item.kind || '',
    // #492：原名、另一版封面和「番茄原创」一并放回。
    original_title: item.original_title || '',
    alt_cover_url: item.alt_cover_url || '',
    fanqie_original: item.fanqie_original === true,
    // 短剧/漫画的进度只记在书架条目里，放回时一并带上。
    chapter_id: item.last_read_chapter_id || '',
    chapter_title: item.last_read_chapter_title || '',
  };
}

// 撤销“移出本地书架”：重新加入并还原分组和加入时间（added_at）。
// 小说书架、短剧和漫画详情页（media.js 经 mediaBridge.restoreLocal）都走这里。
async function restoreBookshelfItems(items) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item && item.book_id);
  if (!list.length) return [];
  const restored = [];
  for (const item of list) {
    try {
      await api('bookshelf_add', bookshelfRestorePayload(item));
      restored.push(item);
    } catch (error) {
      logUiError(error, '撤销移出书架');
    }
  }
  const groups = new Map();
  for (const item of restored) {
    const group = String(item.group_name || '').trim();
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(String(item.book_id));
  }
  for (const [group, bookIds] of groups) {
    try {
      await api('bookshelf_set_group', { book_ids: bookIds, group_name: group });
    } catch (error) {
      logUiError(error, '撤销时还原分组');
    }
  }
  const restoredIds = new Set(restored.map((item) => String(item.book_id)));
  restored.forEach((item) => {
    if (item.kind === 'drama' || item.kind === 'comic') registerMediaKind(String(item.book_id), item.kind);
  });
  // 加入时间还原了，位置也跟着还原：和后端 bookshelf_list 一样按「最近阅读，否则加入时间」
  // 从新到旧排（稳定排序，其它书的相对顺序不变），不再一律顺到最前面。
  const shelfTime = (item) => {
    const lastRead = Number(item?.last_read_at) || 0;
    return lastRead > 0 ? lastRead : (Number(item?.added_at) || 0);
  };
  const nowSeconds = Date.now() / 1000;
  state.bookshelf = [
    // 没带加入时间的（详情页元信息兜底的快照）后端会记成现在，这里保持一致。
    ...restored.map((item) => ({ ...item, added_at: Number(item.added_at) > 0 ? Number(item.added_at) : nowSeconds })),
    ...state.bookshelf.filter((item) => !restoredIds.has(String(item.book_id || ''))),
  ].sort((left, right) => shelfTime(right) - shelfTime(left));
  renderBookshelf();
  renderBookDetail();
  if (restored.length === list.length) {
    showToast(restored.length > 1 ? `已撤销，${restored.length} 本书已放回书架` : '已撤销，书已放回书架', 'success');
  } else {
    showToast(`撤销未完全成功：放回 ${restored.length} 本，失败 ${list.length - restored.length} 本`, 'error');
  }
  return restored;
}

// 移出本地书架是可逆操作：不弹确认，直接执行，再给 5 秒“撤销”。
async function removeFromBookshelf(bookId) {
  const id = String(bookId || '');
  const snapshot = state.bookshelf.find((b) => String(b.book_id || '') === id);
  try {
    await api('bookshelf_remove', { book_id: bookId });
    state.bookshelf = state.bookshelf.filter((b) => String(b.book_id || '') !== id);
    renderBookshelf();
    renderBookDetail();
    const undo = snapshot ? { actionLabel: '撤销', onAction: () => restoreBookshelfItems([{ ...snapshot }]) } : {};
    showToast('已从本地书架移除', 'success', undo);
  } catch (error) {
    showErrorToast(error, '移出书架失败');
  }
}

async function beginAccountLogin() {
  try {
    await api('account_login');
    state.account = { ...(state.account || {}), status: 'logging_in', message: '等待完成网页登录' };
    renderSettings();
    renderBookshelf();
    showToast('登录页面已打开', 'info');
  } catch (error) {
    showErrorToast(error);
  }
}

async function refreshAccount() {
  try {
    const account = await withUserAction('正在刷新官方账号...', () => api('account_refresh'));
    if (account) state.account = account;
    await loadBootstrap();
    showToast('官方账号已刷新', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

async function logoutAccount() {
  const ok = await showConfirm({
    title: '退出官方账号',
    message: '退出后会删除保存在本机的登录凭据和官方书架缓存，本地书架与本机阅读进度不受影响。',
    confirmText: '退出登录',
    cancelText: '取消',
    tone: 'danger',
  });
  if (!ok) return;
  try {
    await withUserAction('正在退出官方账号...', () => api('account_logout'));
    state.account = { status: 'logged_out', user: null, message: '' };
    state.officialBookshelf = { items: [], groups: [], last_refreshed_at: '', stale: false };
    state.bookshelfSource = 'local';
    renderAppState();
    showToast('已退出官方账号', 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

async function refreshOfficialBookshelf() {
  if (state.account?.status !== 'logged_in') {
    await beginAccountLogin();
    return;
  }
  try {
    const bookshelf = await withUserAction('正在刷新官方书架...', () => api('official_bookshelf_refresh'));
    if (bookshelf) state.officialBookshelf = bookshelf;
    state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
    renderBookshelf();
    renderBookDetail();
    showToast('官方书架已刷新', 'success');
  } catch (error) {
    showErrorToast(error, '官方书架加载失败');
  }
}

async function addToOfficialBookshelf(bookId) {
  if (state.account?.status !== 'logged_in') {
    await beginAccountLogin();
    return;
  }
  try {
    const bookshelf = await api('official_bookshelf_add', { book_id: bookId });
    if (bookshelf) state.officialBookshelf = bookshelf;
    renderBookshelf();
    renderBookDetail();
    showToast('已加入官方书架', 'success');
  } catch (error) {
    showErrorToast(error, '加入官方书架失败');
  }
}

async function removeFromOfficialBookshelf(bookId) {
  const ok = await showConfirm({
    title: '移出官方书架',
    message: '确定将此书从官方书架移除吗？本地书架不会被删除。',
    confirmText: '移除', cancelText: '取消', tone: 'danger',
  });
  if (!ok) return;
  try {
    const bookshelf = await api('official_bookshelf_remove', { book_id: bookId });
    if (bookshelf) state.officialBookshelf = bookshelf;
    renderBookshelf();
    renderBookDetail();
    showToast('已从官方书架移除', 'success');
  } catch (error) {
    showErrorToast(error, '移出官方书架失败');
  }
}

function officialShelfItem(bookId) {
  return (state.officialBookshelf?.items || [])
    .find((item) => String(item.book_id || '') === String(bookId || '')) || null;
}

function officialShelfPatchPayload(item, overrides = {}) {
  const patch = {
    book_id: String(item.book_id || ''),
    book_name: String(item.title || item.book_name || ''),
    book_type: Number(item.book_type || 0),
    group_name: String(item.group_name || ''),
    modify_time: Date.now(),
    asterisked: Boolean(item.asterisked),
    is_pin: Boolean(item.is_pin),
    has_shown: item.has_shown !== false,
    poster_id: String(item.poster_id || ''),
    ...overrides,
  };
  return { book_id: patch.book_id, item: patch };
}

async function updateOfficialShelfProperties(bookId, overrides, successMessage = '官方书架属性已更新') {
  if (state.account?.status !== 'logged_in') {
    await beginAccountLogin();
    return;
  }
  const item = officialShelfItem(bookId);
  if (!item) {
    showToast('官方书架缓存中找不到这本书，请先刷新官方书架', 'error');
    return;
  }
  try {
    const bookshelf = await api('official_bookshelf_update', officialShelfPatchPayload(item, overrides));
    if (bookshelf && typeof bookshelf === 'object') state.officialBookshelf = bookshelf;
    renderBookshelf();
    renderBookDetail();
    showToast(successMessage, 'success');
  } catch (error) {
    showErrorToast(error);
  }
}

async function toggleOfficialShelfFlag(bookId, flag) {
  const item = officialShelfItem(bookId);
  if (!item || !['asterisked', 'is_pin', 'has_shown'].includes(flag)) return;
  const next = flag === 'has_shown' ? item.has_shown === false : !Boolean(item[flag]);
  const labels = {
    asterisked: next ? '已标记' : '已取消标记',
    is_pin: next ? '已置顶' : '已取消置顶',
    has_shown: next ? '已显示' : '已隐藏',
  };
  await updateOfficialShelfProperties(bookId, { [flag]: next }, labels[flag]);
}

async function editOfficialShelfMetadata(bookId) {
  const item = officialShelfItem(bookId);
  if (!item) return;
  const title = window.prompt('请输入官方书架显示书名：', String(item.title || ''));
  if (title === null) return;
  const posterId = window.prompt('请输入海报 ID（可留空）：', String(item.poster_id || ''));
  if (posterId === null) return;
  await updateOfficialShelfProperties(bookId, {
    book_name: title.trim(),
    poster_id: posterId.trim(),
  });
}

async function moveOfficialBookshelfItem(bookId) {
  const item = officialShelfItem(bookId);
  if (!item) {
    showToast('官方书架缓存中找不到这本书，请先刷新官方书架', 'error');
    return;
  }
  const groupName = window.prompt(translateUiText('请输入目标分组名称；留空表示移到未分组：'), item.group_name || '')?.trim();
  if (groupName === undefined) return;
  await updateOfficialShelfProperties(bookId, { group_name: groupName }, '官方书架分组已更新');
}

// ============================================================
// 在线阅读功能
// ============================================================

function readerChapterCacheKey(bookId, itemId) {
  const chapterId = String(itemId || '').trim();
  if (!chapterId) return '';
  return `${String(bookId || '').trim()}:${chapterId}`;
}

function readerTimingVisible() {
  return state.reader.open
    && state.reader.contentReady
    && document.visibilityState === 'visible';
}

function accrueReaderTiming(now = performance.now()) {
  const timestamp = Number.isFinite(Number(now)) ? Number(now) : performance.now();
  const last = Number(state.reader.timingLastNow || 0);
  state.reader.timingLastNow = timestamp;
  if (!state.reader.timingActive || !last || !readerTimingVisible()) return;
  const elapsed = Math.max(0, timestamp - last) / 1000;
  if (elapsed <= 0) return;
  state.reader.sessionSeconds += elapsed;
  if (state.shelfEnhanced) {
    todayReadingUnsavedSeconds += elapsed;
    if (todayReadingUnsavedSeconds >= 15) flushTodayReadingSeconds();
  }
  renderReaderReadingTime();
}

function readerTotalSeconds() {
  const summary = readingTimeSummary(state.reader.bookId);
  return Math.max(
    Number(summary.total_seconds || 0),
    Number(summary.cloud_total_seconds || 0),
  ) + Number(state.reader.sessionSeconds || 0);
}

// #490：底栏以前在“累计”后面接一个“官方进度待同步”。边读边攒的阅读进度要隔几分钟才写回
// 官方（有限流），所以读书时几乎一直挂着它；手机上放不下，只露出“官方进…”，看不出是什么。
// 这是正常的等待，不是出错，阅读器底栏不再显示；详情页和书架卡片照旧会写“官方进度待同步”。
function renderReaderReadingTime() {
  if (!dom.readerReadingTime) return;
  const parts = [
    translateUiText(`本次 ${formatReadingDuration(state.reader.sessionSeconds)}`),
    translateUiText(`累计 ${formatReadingDuration(readerTotalSeconds())}`),
  ];
  dom.readerReadingTime.textContent = parts.join(' · ');
}

// 本机日期 YYYY-MM-DD，用于阅读统计按天记录（后端读不到时用它自己的本机日期）。
function readingLocalDateKey(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 待上报台账每本书是 { 'YYYY-MM-DD': 秒数 }；旧版本留下的纯数字按空日期处理，
// 上报时不带 local_date，由后端用本机日期。
function normalizeReadingLedgerEntry(value) {
  if (typeof value === 'number' || typeof value === 'string') {
    const seconds = Math.max(0, Math.floor(Number(value) || 0));
    return seconds > 0 ? { '': seconds } : {};
  }
  const entry = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return entry;
  for (const [day, raw] of Object.entries(value)) {
    if (day !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const seconds = Math.max(0, Math.floor(Number(raw) || 0));
    if (seconds > 0) entry[day] = seconds;
  }
  return entry;
}

function flushPendingReadingSeconds() {
  flushTodayReadingSeconds();
  const key = PENDING_READING_LEDGER_KEY;
  let pending = {};
  try {
    pending = JSON.parse(localStorage.getItem(key) || '{}');
  } catch (_) {}
  if (!pending || typeof pending !== 'object' || Array.isArray(pending)) pending = {};
  const bookId = state.reader.bookId;
  const seconds = Math.floor(state.reader.sessionSeconds || 0);
  if (!bookId || seconds <= 0) return;
  const entry = normalizeReadingLedgerEntry(pending[bookId]);
  const day = readingLocalDateKey();
  entry[day] = (entry[day] || 0) + seconds;
  pending[bookId] = entry;
  try {
    localStorage.setItem(key, JSON.stringify(pending));
  } catch (_) {
    return;
  }
  state.reader.sessionSeconds = Math.max(0, state.reader.sessionSeconds - seconds);
  renderReaderReadingTime();
  void flushPendingReadingLedger();
}

async function flushPendingReadingLedger() {
  if (state.reader.timingFlushInFlight) {
    state.reader.timingFlushQueued = true;
    return;
  }
  state.reader.timingFlushInFlight = true;
  const key = PENDING_READING_LEDGER_KEY;
  const readLedger = () => {
    let ledger = {};
    try { ledger = JSON.parse(localStorage.getItem(key) || '{}'); } catch (_) { ledger = {}; }
    return ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger : {};
  };
  const pending = readLedger();
  try {
    for (const bookId of Object.keys(pending)) {
      const days = Object.entries(normalizeReadingLedgerEntry(pending[bookId]));
      if (!days.length) {
        // 损坏或为 0 的条目直接清掉，免得一直留在台账里。
        const latestLedger = readLedger();
        if (!Object.keys(normalizeReadingLedgerEntry(latestLedger[bookId])).length) {
          delete latestLedger[bookId];
          try { localStorage.setItem(key, JSON.stringify(latestLedger)); } catch (_) {}
        }
        continue;
      }
      for (const [day, daySeconds] of days) {
        let seconds = daySeconds;
        while (seconds > 0) {
          const chunk = Math.min(seconds, 3600);
          const payload = { book_id: bookId, seconds: chunk };
          if (day) payload.local_date = day;
          await api('reading_time_add', payload);
          // Re-read after the await so a chapter switch cannot be overwritten by
          // the snapshot that was taken before the request started.
          const latestLedger = readLedger();
          const entry = normalizeReadingLedgerEntry(latestLedger[bookId]);
          seconds = Math.max(0, (entry[day] || 0) - chunk);
          if (seconds > 0) entry[day] = seconds;
          else delete entry[day];
          if (Object.keys(entry).length) latestLedger[bookId] = entry;
          else delete latestLedger[bookId];
          try { localStorage.setItem(key, JSON.stringify(latestLedger)); } catch (_) {}
        }
      }
    }
  } catch (_) {
    // Keep the ledger for the next foreground connection.
  } finally {
    state.reader.timingFlushInFlight = false;
    if (state.reader.timingFlushQueued) {
      state.reader.timingFlushQueued = false;
      void flushPendingReadingLedger();
    }
  }
}

void flushPendingReadingLedger();

// Reading-time sync authenticates with the web account login (the only login
// the settings page offers; it stores the APP's sessionid cookie family). A
// Passport session captured through the API tools still works as a fallback.
function officialReadingSessionReady() {
  return state.account?.status === 'logged_in' || Boolean(state.passport?.logged_in);
}

async function syncOfficialReadingTime(bookId = '') {
  if (isLocalBook(bookId) || !officialReadingSessionReady() || officialReadingTimeSyncInFlight) return;
  officialReadingTimeSyncInFlight = true;
  try {
    const normalizedBookId = String(bookId || '').trim();
    if (normalizedBookId) {
      try {
        await api('reading_time_refresh', { book_id: normalizedBookId });
      } catch (_) {
        // A duration refresh is best effort; local time and the retry ledger
        // remain authoritative when the cloud endpoint is unavailable.
      }
    }
    try {
      await api('reading_time_sync');
    } catch (_) {
      // The Rust ledger remains pending and will be retried on the next sync.
    }
    void flushPendingReadingLedger();
  } finally {
    officialReadingTimeSyncInFlight = false;
  }
}

function startReaderTiming() {
  window.clearInterval(state.reader.timingTimer);
  state.reader.timingLastNow = performance.now();
  state.reader.timingActive = readerTimingVisible();
  if (!state.reader.timingActive) {
    state.reader.timingTimer = 0;
    return;
  }
  state.reader.timingTimer = window.setInterval(() => {
    accrueReaderTiming();
    if (readerTimingVisible() && state.reader.sessionSeconds >= 15) flushPendingReadingSeconds();
  }, 1000);
}

function pauseReaderTiming() {
  if (!state.reader.open) return;
  accrueReaderTiming();
  window.clearInterval(state.reader.timingTimer);
  state.reader.timingTimer = 0;
  state.reader.timingActive = false;
  state.reader.timingLastNow = 0;
  flushPendingReadingSeconds();
}

function stopReaderTiming() {
  window.clearInterval(state.reader.timingTimer);
  state.reader.timingTimer = 0;
  accrueReaderTiming();
  state.reader.timingActive = false;
  state.reader.timingLastNow = 0;
  flushPendingReadingSeconds();
}

function handleReaderVisibilityChange() {
  if (state.reader.open) {
    if (document.visibilityState !== 'visible') pauseReaderAuto();
    accrueReaderTiming();
    if (readerTimingVisible()) {
      startReaderTiming();
    } else {
      saveCurrentReaderProgress();
      window.clearInterval(state.reader.timingTimer);
      state.reader.timingTimer = 0;
      state.reader.timingActive = false;
      state.reader.timingLastNow = 0;
      flushPendingReadingSeconds();
    }
  }
  renderReaderReadingTime();
}

function readerAutoViewModel() {
  return window.LocalBackendViewModel || {};
}

function normalizeReaderAutoSpeedValue(value) {
  const normalize = readerAutoViewModel().normalizeReaderAutoSpeed;
  return typeof normalize === 'function'
    ? normalize(value)
    : (['slow', 'normal', 'fast'].includes(String(value || '').trim().toLowerCase())
      ? String(value).trim().toLowerCase()
      : 'normal');
}

function readReaderAutoPreferences() {
  let speed = 'normal';
  try {
    speed = localStorage.getItem(READER_AUTO_SPEED_STORAGE_KEY) || speed;
  } catch (_) {}
  state.reader.autoSpeed = normalizeReaderAutoSpeedValue(speed);
  let continuous = null;
  try {
    continuous = localStorage.getItem(READER_CONTINUOUS_SCROLL_STORAGE_KEY);
  } catch (_) {}
  state.reader.continuousScroll = continuous === null ? true : continuous === '1';
}

function saveReaderAutoPreferences() {
  try {
    localStorage.setItem(READER_AUTO_SPEED_STORAGE_KEY, state.reader.autoSpeed);
    localStorage.setItem(
      READER_CONTINUOUS_SCROLL_STORAGE_KEY,
      state.reader.continuousScroll ? '1' : '0',
    );
  } catch (_) {}
}

function readerAutoSpeedDurationMsValue(speed) {
  const duration = readerAutoViewModel().readerAutoSpeedDurationMs;
  return typeof duration === 'function' ? duration(speed) : ({ slow: 45000, normal: 30000, fast: 18000, turbo: 10000 }[normalizeReaderAutoSpeedValue(speed)] || 30000);
}

function readerAutoResumeDelayMsValue() {
  const delay = Number(readerAutoViewModel().READER_AUTO_RESUME_DELAY_MS);
  return Number.isFinite(delay) ? Math.max(0, delay) : 3000;
}

function updateReaderAutoControls() {
  const running = Boolean(state.reader.autoRunning);
  const panelOpen = Boolean(state.reader.autoPanelOpen && !running);
  if (dom.readerAutoPanel) dom.readerAutoPanel.classList.toggle('hidden', !panelOpen);
  if (dom.readerAutoButton) {
    const label = running ? '暂停自动阅读' : '自动阅读';
    dom.readerAutoButton.textContent = translateUiText(label);
    dom.readerAutoButton.setAttribute('aria-label', translateUiText(label));
    dom.readerAutoButton.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    dom.readerAutoButton.setAttribute('aria-pressed', running ? 'true' : 'false');
  }
  if (dom.readerAutoSpeed) dom.readerAutoSpeed.value = state.reader.autoSpeed;
  if (dom.readerContinuousScroll) dom.readerContinuousScroll.checked = Boolean(state.reader.continuousScroll);
  if (dom.readerAutoStartButton) {
    dom.readerAutoStartButton.textContent = translateUiText('开始');
    dom.readerAutoStartButton.setAttribute('aria-label', translateUiText('开始自动阅读'));
    dom.readerAutoStartButton.disabled = Boolean(state.reader.loading || !state.reader.contentReady);
  }
}

function clearReaderAutoSchedule() {
  if (state.reader.autoFrame) {
    window.cancelAnimationFrame(state.reader.autoFrame);
    state.reader.autoFrame = 0;
  }
}

function clearReaderAutoResumeTimer() {
  if (!state.reader.autoResumeTimer) return;
  window.clearTimeout(state.reader.autoResumeTimer);
  state.reader.autoResumeTimer = 0;
}

function resetReaderAutoStreamState() {
  state.reader.autoStreamGeneration += 1;
  state.reader.autoStreamLastIndex = -1;
  state.reader.autoStreamLoadingIndex = -1;
  state.reader.autoStreamFailedIndex = -1;
  state.reader.autoStreamEntries = Object.create(null);
  state.reader.autoScrollTarget = 0;
}

function pauseReaderAuto() {
  clearReaderAutoSchedule();
  clearReaderAutoResumeTimer();
  state.reader.autoRunning = false;
  state.reader.autoSuspended = false;
  state.reader.autoLastFrameAt = 0;
  state.reader.autoScrollTarget = Number(dom.readerContent?.scrollTop || 0);
  state.reader.autoPanelOpen = false;
  updateReaderAutoControls();
}

function suspendReaderAutoForInteraction() {
  if (!state.reader.autoRunning) return;
  clearReaderAutoSchedule();
  clearReaderAutoResumeTimer();
  state.reader.autoSuspended = true;
  state.reader.autoLastFrameAt = 0;
  state.reader.autoScrollTarget = Number(dom.readerContent?.scrollTop || 0);
  updateReaderAutoControls();
}

function scheduleReaderAutoResume() {
  if (!state.reader.autoRunning) return;
  suspendReaderAutoForInteraction();
  state.reader.autoResumeTimer = window.setTimeout(() => {
    state.reader.autoResumeTimer = 0;
    if (!state.reader.autoRunning) return;
    if (!state.reader.open || document.visibilityState !== 'visible') {
      pauseReaderAuto();
      return;
    }
    if (state.reader.loading || !state.reader.contentReady) return;
    state.reader.autoSuspended = false;
    resumeReaderAutoFrame();
  }, readerAutoResumeDelayMsValue());
  updateReaderAutoControls();
}

function readerAutoReachedEnd() {
  if (!dom.readerContent) return true;
  const reached = readerAutoViewModel().readerAutoReachedEnd;
  if (typeof reached === 'function') {
    return reached(
      dom.readerContent.scrollTop,
      dom.readerContent.scrollHeight,
      dom.readerContent.clientHeight,
    );
  }
  const maximum = Math.max(0, dom.readerContent.scrollHeight - dom.readerContent.clientHeight);
  return maximum <= 1 || dom.readerContent.scrollTop >= maximum - 1;
}

function readerAutoNeedsMoreContent() {
  if (!dom.readerContent) return false;
  const needsNextChapter = readerAutoViewModel().readerAutoNeedsNextChapter;
  return typeof needsNextChapter === 'function'
    ? needsNextChapter(
      dom.readerContent.scrollTop,
      dom.readerContent.scrollHeight,
      dom.readerContent.clientHeight,
    )
    : dom.readerContent.scrollHeight - dom.readerContent.clientHeight - dom.readerContent.scrollTop
      <= dom.readerContent.clientHeight * 1.5;
}

function ensureReaderAutoStreamAhead() {
  if (
    (!state.reader.autoRunning && !state.reader.continuousScroll)
    || !state.reader.open
    || !state.reader.contentReady
    || state.reader.autoStreamLoadingIndex >= 0
    || !readerAutoNeedsMoreContent()
  ) return;
  const nextIndex = state.reader.autoStreamLastIndex + 1;
  if (nextIndex < 0 || nextIndex >= state.reader.chapters.length) return;
  if (nextIndex === state.reader.autoStreamFailedIndex) return;
  void appendReaderAutoChapter(nextIndex, state.reader.sessionId, state.reader.autoStreamGeneration);
}

function readerAutoFrame(now) {
  state.reader.autoFrame = 0;
  if (
    !state.reader.autoRunning
    || state.reader.autoSuspended
    || !state.reader.open
    || state.reader.loading
    || !state.reader.contentReady
  ) return;
  if (document.visibilityState !== 'visible') {
    pauseReaderAuto();
    return;
  }
  if (!dom.readerContent) {
    pauseReaderAuto();
    return;
  }
  ensureReaderAutoStreamAhead();
  if (readerAutoReachedEnd()) {
    const reachedBookEnd = state.reader.autoStreamLastIndex >= state.reader.chapters.length - 1
      && state.reader.autoStreamLoadingIndex < 0;
    if (reachedBookEnd) {
      pauseReaderAuto();
      showToast(translateUiText('已读完最后一章'), 'success');
      return;
    }
    state.reader.autoFrame = window.requestAnimationFrame(readerAutoFrame);
    return;
  }
  const elapsed = Math.min(250, Math.max(0, now - state.reader.autoLastFrameAt));
  state.reader.autoLastFrameAt = now;
  const model = readerAutoViewModel();
  const delta = typeof model.readerAutoContinuousDelta === 'function'
    ? model.readerAutoContinuousDelta(elapsed, dom.readerContent.clientHeight, state.reader.autoSpeed)
    : dom.readerContent.clientHeight * 0.85 * elapsed / readerAutoSpeedDurationMsValue(state.reader.autoSpeed);
  const maximum = Math.max(0, dom.readerContent.scrollHeight - dom.readerContent.clientHeight);
  const nextScrollTarget = model.readerAutoNextScrollTarget;
  state.reader.autoScrollTarget = typeof nextScrollTarget === 'function'
    ? nextScrollTarget(
      state.reader.autoScrollTarget,
      dom.readerContent.scrollTop,
      delta,
      maximum,
    )
    : Math.min(
      maximum,
      Math.max(dom.readerContent.scrollTop, state.reader.autoScrollTarget) + Math.max(0, delta),
    );
  dom.readerContent.scrollTop = state.reader.autoScrollTarget;
  syncReaderAutoStreamActiveChapter();
  ensureReaderAutoStreamAhead();
  state.reader.autoFrame = window.requestAnimationFrame(readerAutoFrame);
}

function resumeReaderAutoFrame() {
  if (!state.reader.autoRunning || !state.reader.open || state.reader.loading || !state.reader.contentReady) return;
  clearReaderAutoResumeTimer();
  state.reader.autoSuspended = false;
  state.reader.autoLastFrameAt = performance.now();
  state.reader.autoScrollTarget = Number(dom.readerContent?.scrollTop || 0);
  clearReaderAutoSchedule();
  ensureReaderAutoStreamAhead();
  state.reader.autoFrame = window.requestAnimationFrame(readerAutoFrame);
  updateReaderAutoControls();
}

function startReaderAuto() {
  if (!state.reader.open || state.reader.loading || !state.reader.contentReady || !dom.readerContent) return;
  clearReaderAutoSchedule();
  clearReaderAutoResumeTimer();
  state.reader.autoRunning = true;
  state.reader.autoSuspended = false;
  state.reader.autoPanelOpen = false;
  state.reader.autoLastFrameAt = performance.now();
  state.reader.autoScrollTarget = Number(dom.readerContent.scrollTop || 0);
  ensureReaderAutoStreamAhead();
  state.reader.autoFrame = window.requestAnimationFrame(readerAutoFrame);
  updateReaderAutoControls();
}

function setReaderAutoPanelOpen(open) {
  state.reader.autoPanelOpen = Boolean(open && !state.reader.autoRunning);
  updateReaderAutoControls();
}

function changeReaderAutoSpeed(value) {
  state.reader.autoSpeed = normalizeReaderAutoSpeedValue(value);
  saveReaderAutoPreferences();
  updateReaderAutoControls();
}

function changeReaderContinuousScroll(enabled) {
  state.reader.continuousScroll = Boolean(enabled);
  saveReaderAutoPreferences();
  if (state.reader.continuousScroll) {
    state.reader.autoStreamFailedIndex = -1;
    ensureReaderAutoStreamAhead();
  }
  updateReaderAutoControls();
}

function readerProgressRatio() {
  if (!dom.readerContent) return 0;
  if (readerSpreadActive()) {
    const maximum = Math.max(0, dom.readerContent.scrollWidth - dom.readerContent.clientWidth);
    return maximum > 1 ? Math.min(1, Math.max(0, dom.readerContent.scrollLeft / maximum)) : 0;
  }
  const section = readerChapterSectionByIndex(state.reader.currentIndex);
  if (section) {
    const containerRect = dom.readerContent.getBoundingClientRect();
    const sectionRect = section.getBoundingClientRect();
    if (sectionRect.height <= dom.readerContent.clientHeight) {
      const markerY = containerRect.top + dom.readerContent.clientHeight * 0.28;
      return Math.min(1, Math.max(0, (markerY - sectionRect.top) / Math.max(1, sectionRect.height)));
    }
    return Math.min(
      1,
      Math.max(
        0,
        (containerRect.top - sectionRect.top)
          / Math.max(1, sectionRect.height - dom.readerContent.clientHeight),
      ),
    );
  }
  return dom.readerContent.scrollHeight > dom.readerContent.clientHeight
    ? Math.min(1, Math.max(0, dom.readerContent.scrollTop / (dom.readerContent.scrollHeight - dom.readerContent.clientHeight)))
    : 0;
}

// #497：官方进度写回失败的提示每次打开应用只弹一次。
let officialProgressWarned = false;

function applyReaderProgressLocally(bookId, chapterId, chapterTitle, result) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const viewModel = window.LocalBackendViewModel;
  const shelfEntry = state.bookshelf.find((b) => String(b.book_id || '') === bookId);
  if (shelfEntry) {
    shelfEntry.last_read_chapter_id = chapterId;
    shelfEntry.last_read_chapter_title = chapterTitle;
    // 最近看过的书放到书架最上面：后端已经记下 last_read_at，前端这里立刻重排，不等下次刷新。
    shelfEntry.last_read_at = nowSeconds;
    if (typeof viewModel?.sortLocalBookshelfByRecent === 'function') {
      state.bookshelf = viewModel.sortLocalBookshelfByRecent(state.bookshelf);
    }
  }
  const officialShelfEntry = (state.officialBookshelf?.items || []).find((b) => String(b.book_id || '') === bookId);
  if (officialShelfEntry) {
    officialShelfEntry.local_progress = { chapter_id: chapterId, chapter_title: chapterTitle, updated_at: Date.now() / 1000 };
    officialShelfEntry.last_operate_time = nowSeconds;
    if (typeof viewModel?.sortOfficialBookshelfByRecent === 'function') {
      state.officialBookshelf.items = viewModel.sortOfficialBookshelfByRecent(state.officialBookshelf.items);
    }
  }
  // #497：断网、限流、熔断时每翻一章都会写回失败，以前每次都弹提示，太频繁。
  // 本地进度一直保留、之后会自动补传，所以每次打开应用只提示一次。
  if (result?.official_sync === 'pending' && !officialProgressWarned) {
    officialProgressWarned = true;
    showToast('官方阅读进度写回失败，本地进度已保留，请稍后重试', 'warning');
  }
  renderBookshelf();
  renderBookDetail();
}

async function flushReaderProgressQueue() {
  if (state.reader.progressFlushInFlight) return;
  state.reader.progressFlushInFlight = true;
  try {
    while (state.reader.progressQueue.length) {
      const update = state.reader.progressQueue.shift();
      try {
        const result = await api('bookshelf_progress', update.payload);
        applyReaderProgressLocally(update.bookId, update.chapterId, update.chapterTitle, result);
      } catch (error) {
        showErrorToast(error, '阅读进度保存失败');
      }
    }
  } finally {
    state.reader.progressFlushInFlight = false;
    if (state.reader.progressQueue.length) void flushReaderProgressQueue();
  }
}

function queueReaderProgressUpdate(update) {
  const enqueue = window.LocalBackendViewModel?.enqueueLatestReaderProgress;
  if (typeof enqueue === 'function') {
    enqueue(state.reader.progressQueue, update);
  } else {
    const duplicateIndex = state.reader.progressQueue.findIndex((pending) => (
      pending.bookId === update.bookId && pending.chapterId === update.chapterId
    ));
    if (duplicateIndex >= 0) state.reader.progressQueue.splice(duplicateIndex, 1);
    state.reader.progressQueue.push(update);
  }
  void flushReaderProgressQueue();
}

function sendReaderOfficialProgress(chapter, force = false, snapshot = {}) {
  const bookId = String(snapshot.bookId || state.reader.bookId || '');
  if (!bookId || !chapter?.item_id) return;
  const chapterId = String(chapter.item_id || '');
  const chapterTitle = String(snapshot.chapterTitle || chapter.title || state.reader.contentTitle || '');
  const ratio = readerProgressRatio();
  const signature = `${chapter.item_id}:${ratio.toFixed(3)}`;
  const now = Date.now();
  if (!force && signature === state.reader.lastProgressSignature) return;
  const shouldSend = window.LocalBackendViewModel?.shouldSendReaderProgress;
  const intervalElapsed = typeof shouldSend === 'function'
    ? shouldSend(state.reader.lastProgressSentAt, now, force)
    : force || !state.reader.lastProgressSentAt || now - state.reader.lastProgressSentAt >= 15000;
  if (!intervalElapsed) return;
  const position = rememberReaderPosition(chapter, ratio);
  state.reader.lastProgressSignature = signature;
  state.reader.lastProgressSentAt = now;
  queueReaderProgressUpdate({
    bookId,
    chapterId,
    chapterTitle,
    payload: {
      book_id: bookId,
      chapter_id: chapterId,
      chapter_title: chapterTitle,
      chapter_index: Number.isFinite(Number(chapter.index)) ? Number(chapter.index) : undefined,
      read_progress: ratio,
      // 顺带告诉后端目录总章数：书架据此显示“共 N 章 · 已读完”，也作为“检查更新”的基准。
      chapter_total: state.reader.bookId === bookId && state.reader.chapters.length > 0
        ? state.reader.chapters.length
        : undefined,
      // Issue #430：书名给阅读历史用（作者和封面后端从目录缓存里补）；
      // 设置里关掉“记录阅读历史”时告诉后端这次不记。
      book_name: state.reader.bookId === bookId && state.reader.bookName && state.reader.bookName !== bookId
        ? state.reader.bookName
        : undefined,
      record_history: readingHistoryEnabled() ? undefined : false,
      reader_position: position ? {
        paragraph_index: position.paragraph_index,
        paragraph_fraction: position.paragraph_fraction,
      } : undefined,
    },
  });
}

function saveCurrentReaderProgress() {
  if (!state.reader.open || !state.reader.contentReady || state.reader.currentIndex < 0) return;
  const chapter = state.reader.chapters[state.reader.currentIndex];
  if (!chapter?.item_id) return;
  sendReaderOfficialProgress(chapter, true, {
    bookId: state.reader.bookId,
    chapterTitle: state.reader.contentTitle || chapter.title || '',
  });
}

function readerPositionStorageKey(bookId) {
  return `fanqie.reader.position:${state.app?.config_file || 'default'}:${bookId}`;
}

function rememberReaderPosition(chapter, ratio = readerProgressRatio()) {
  if (!chapter?.item_id || !state.reader.contentReady || state.reader.restoringPosition) return null;
  const section = readerChapterSectionByIndex(state.reader.currentIndex);
  const top = dom.readerContent?.getBoundingClientRect().top || 0;
  const paragraphs = [...(section?.querySelectorAll('.reader-paragraph') || [])];
  const spread = readerSpreadActive(), viewport = dom.readerContent?.getBoundingClientRect();
  const viewportBottom = viewport ? viewport.top + dom.readerContent.clientHeight : 0;
  const visibleSpreadRects = (element) => [...element.getClientRects()].filter((r) => (
    r.width > 0 && r.height > 0
    && r.right > (viewport?.left || 0) + 1
    && r.left < (viewport ? viewport.left + dom.readerContent.clientWidth : Infinity) - 1
    && r.bottom > (viewport?.top || 0) + 1
    && r.top < viewportBottom - 1
  ));
  const paragraph = spread
    ? paragraphs.find((el) => visibleSpreadRects(el).length > 0) || paragraphs[paragraphs.length - 1]
    : paragraphs.find((el) => el.getBoundingClientRect().bottom > top + 1) || paragraphs[paragraphs.length - 1];
  const rects = paragraph ? [...paragraph.getClientRects()] : [];
  const spreadCenter = viewport ? viewport.left + dom.readerContent.clientWidth / 2 : 0;
  const visibleRects = spread ? visibleSpreadRects(paragraph || { getClientRects: () => [] }) : [];
  const rect = spread
    ? (visibleRects.sort((a, b) => Math.abs(spreadCenter - Math.max(a.left, Math.min(spreadCenter, a.right)))
      - Math.abs(spreadCenter - Math.max(b.left, Math.min(spreadCenter, b.right))))[0] || rects[0])
    : paragraph?.getBoundingClientRect();
  const position = {
    chapter_id: String(chapter.item_id), read_progress: ratio,
    paragraph_index: Number(paragraph?.dataset.paraIndex || 0),
    paragraph_fraction: spread && rect && viewport
      ? Math.min(1, Math.max(0, (spreadCenter - rect.left) / Math.max(1, rect.width)))
      : rect ? Math.min(1, Math.max(0, (top - rect.top) / Math.max(1, rect.height))) : 0,
    updated_at: Date.now() / 1000,
  };
  const bookId = state.reader.bookId;
  state.readerPositions[bookId] = position;
  try { localStorage.setItem(readerPositionStorageKey(bookId), JSON.stringify(position)); } catch (_) {}
  return position;
}

function restoreReaderSpreadAnchor(position) {
  if (!position || !readerSpreadActive() || !dom.readerContent) return false;
  const section = readerChapterSectionByIndex(state.reader.currentIndex);
  const paragraph = position.paragraph_index == null ? null
    : section?.querySelector(`.reader-paragraph[data-para-index="${position.paragraph_index}"]`);
  if (!paragraph) return false;
  const content = dom.readerContent;
  const viewport = content.getBoundingClientRect();
  const center = viewport.left + content.clientWidth / 2;
  const fraction = Math.min(1, Math.max(0, Number(position.paragraph_fraction) || 0));
  const rects = [...paragraph.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return false;
  const anchor = rects.reduce((best, rect) => {
    const point = rect.left + fraction * rect.width;
    return !best || Math.abs(point - center) < Math.abs(best.point - center) ? { rect, point } : best;
  }, null);
  // Land on the spread that contains the anchor point instead of centring the
  // anchor at an arbitrary pixel offset (#510).
  const anchorOffset = Number(content.scrollLeft || 0) + (anchor.point - viewport.left);
  content.scrollLeft = snapReaderSpreadScrollLeft(content, anchorOffset, 'floor');
  return true;
}

function savedReaderPosition(bookId) {
  const normalize = window.LocalBackendViewModel.normalizeReaderPosition;
  let position = normalize(state.readerPositions[bookId]);
  try {
    const cached = normalize(JSON.parse(localStorage.getItem(readerPositionStorageKey(bookId)) || 'null'));
    if (cached && (!position || cached.updated_at >= position.updated_at)) position = cached;
  } catch (_) {}
  const progress = normalize(state.readingProgress[bookId]);
  if (progress && (!position || progress.updated_at > position.updated_at)) position = progress;
  return position;
}

async function restoreReaderPosition(position, sessionId, requestId) {
  if (!position || !dom.readerContent) return;
  const images = [...(dom.readerContentInner?.querySelectorAll('.reader-inline-image') || [])];
  const ready = images.map((image) => {
    image.loading = 'eager';
    if (image.complete) return Promise.resolve();
    return new Promise((resolve) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', resolve, { once: true });
    });
  });
  if (document.fonts?.ready) ready.push(document.fonts.ready);
  await Promise.race([Promise.all(ready), delay(1500)]);
  if (!isReaderSessionActive(sessionId) || state.reader.requestId !== requestId) return;
  const section = readerChapterSectionByIndex(state.reader.currentIndex);
  const paragraph = position.paragraph_index == null ? null
    : section?.querySelector(`.reader-paragraph[data-para-index="${position.paragraph_index}"]`);
  const rect = paragraph?.getBoundingClientRect();
  const content = dom.readerContent;
  if (readerSpreadActive()) {
    const maximum = Math.max(0, content.scrollWidth - content.clientWidth);
    content.scrollTop = 0;
    content.scrollLeft = 0;
    if (!restoreReaderSpreadAnchor(position)) {
      content.scrollLeft = snapReaderSpreadScrollLeft(content, Number(position.read_progress || 0) * maximum);
    }
    state.reader.autoScrollTarget = 0;
    return;
  }
  content.scrollLeft = 0;
  content.scrollTop = window.LocalBackendViewModel.readerPositionScrollTop(position, {
    maximum: content.scrollHeight - content.clientHeight,
    paragraphTop: rect ? rect.top - content.getBoundingClientRect().top + content.scrollTop : undefined,
    paragraphHeight: rect?.height,
  });
  state.reader.autoScrollTarget = content.scrollTop;
  // 恢复到的阅读位置不一定在行首：翻页模式下对齐一下，免得第一页从半行开始。
  if (state.reader.pageMode === 'paged') scheduleReaderPagedSnap();
}

function updateReaderProgressIfNeeded(chapter, snapshot = {}) {
  const chapterId = String(chapter?.item_id || '');
  const bookId = String(snapshot.bookId || state.reader.bookId || '');
  const chapterTitle = String(snapshot.chapterTitle || state.reader.contentTitle || '');
  if (!bookId || !chapterId) return;
  sendReaderOfficialProgress(chapter, true, { bookId, chapterTitle });
}

function syncReaderChrome() {
  const immersive = Boolean(state.reader.immersive);
  const chromeHidden = immersive && !state.reader.controlsVisible;
  dom.readerOverlay?.classList.toggle('immersive-mode', immersive);
  dom.readerOverlay?.classList.toggle('reader-chrome-hidden', chromeHidden);
  for (const element of [dom.readerHeader, dom.readerFooter]) {
    if (!element) continue;
    element.setAttribute('aria-hidden', chromeHidden ? 'true' : 'false');
    element.inert = chromeHidden;
  }
  updateReaderFooterMetrics();
  positionToastStack();
}

function setReaderImmersive(enabled, options = {}) {
  const immersive = Boolean(enabled);
  pauseReaderAuto();
  const currentIndex = state.reader.currentIndex;
  const chapter = state.reader.chapters?.[currentIndex];
  const spreadAnchor = readerSpreadActive() && chapter
    ? rememberReaderPosition(chapter)
    : null;
  state.reader.immersive = immersive;
  state.reader.controlsVisible = immersive ? options.hideChrome === false : true;
  if (immersive) setReaderTocOpen(false);
  syncReaderChrome();
  if (spreadAnchor) {
    requestAnimationFrame(() => {
      if (state.reader.immersive !== immersive || state.reader.currentIndex !== currentIndex) return;
      restoreReaderSpreadAnchor(spreadAnchor);
    });
  }
}

function toggleReaderImmersive() {
  if (
    !state.reader.open
    || isReaderTocOpen()
    || state.reader.imagePreview.open
  ) return;
  // 正文中央点按直接切换沉浸与常规阅读；不用再找工具栏里的模式按钮。
  setReaderImmersive(!state.reader.immersive, { hideChrome: true });
}

function beginReaderGesture(event) {
  if (
    !state.reader.open
    || isReaderTocOpen()
    || state.reader.imagePreview.open
    || state.paraComments.open
    || event.target.closest?.('.reader-image-trigger')
    || event.target.closest?.('.reader-para-badge')
  ) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  suspendReaderAutoForInteraction();
  state.reader.gesture = {
    pointerId: event.pointerId,
    pointerType: event.pointerType || 'mouse',
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  };
  try { dom.readerContent?.setPointerCapture(event.pointerId); } catch (_) {}
}

function cancelReaderGesture(event) {
  const start = state.reader.gesture;
  if (start && event?.pointerId != null && start.pointerId !== event.pointerId) return;
  state.reader.gesture = null;
  if (start?.pointerType !== 'touch') scheduleReaderAutoResume();
}

function endReaderGesture(event) {
  const start = state.reader.gesture;
  if (!start || start.pointerId !== event.pointerId) return;
  state.reader.gesture = null;
  try { dom.readerContent?.releasePointerCapture(event.pointerId); } catch (_) {}
  if (start.pointerType !== 'touch') scheduleReaderAutoResume();
  if (window.getSelection?.()?.toString().trim()) return;
  // 九宫格点击区域（参考 fqapp）：点击按格子配置的动作执行，滑动仍走下面的手势判断。
  const tapRect = dom.readerContent?.getBoundingClientRect();
  if (tapRect && globalThis.ReaderExtras?.handleTap?.(start, { x: event.clientX, y: event.clientY, time: event.timeStamp }, tapRect)) return;
  const classify = window.LocalBackendViewModel?.classifyReaderGesture;
  if (typeof classify !== 'function' || !dom.readerContent) return;
  const rect = dom.readerContent.getBoundingClientRect();
  const gesture = classify(
    { ...start, pageMode: state.reader.pageMode },
    { x: event.clientX, y: event.clientY, time: event.timeStamp },
    { left: rect.left, width: rect.width },
  );
  if (gesture === 'toggle') {
    toggleReaderImmersive();
    return;
  }
  if (state.reader.loading) return;
  // Issue #315：翻页模式下左右滑动按屏翻页（turnReaderPage 到边界才跨章），
  // 滚动模式保留原来的直接跳章行为。
  if (gesture === 'page-next') {
    turnReaderPage(1);
    return;
  }
  if (gesture === 'page-previous') {
    turnReaderPage(-1);
    return;
  }
  if (gesture === 'next') {
    noteReaderNavigation(readNextReaderChapter());
  }
  if (gesture === 'previous' && state.reader.currentIndex > 0) {
    noteReaderNavigation(loadReaderChapter(state.reader.currentIndex - 1));
  }
}

function beginReaderTouchInteraction(event) {
  if (
    !state.reader.open
    || isReaderTocOpen()
    || state.reader.imagePreview.open
    || event.target.closest?.('.reader-image-trigger')
  ) return;
  suspendReaderAutoForInteraction();
}

function endReaderTouchInteraction(event) {
  if (event.touches?.length) return;
  scheduleReaderAutoResume();
}

function renderReaderChapterTime(index = state.reader.currentIndex) {
  if (!dom.readerChapterTime) return;
  const chapter = state.reader.chapters[index] || {};
  const resolver = window.LocalBackendViewModel?.resolveReaderChapterTime;
  const resolved = typeof resolver === 'function'
    ? resolver(chapter, {
      last_chapter_first_pass_time: state.reader.bookLastChapterFirstPassTime,
    })
    : { timestamp: 0, scope: '' };
  const timestamp = Number(resolved?.timestamp || 0);
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    dom.readerChapterTime.hidden = true;
    dom.readerChapterTime.textContent = '';
    dom.readerChapterTime.removeAttribute('datetime');
    return;
  }
  const label = resolved.scope === 'chapter' ? '章节更新时间' : '书籍更新时间';
  const date = new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp);
  dom.readerChapterTime.hidden = false;
  dom.readerChapterTime.textContent = `${translateUiText(label)} ${formatDate(timestamp)}`;
  if (Number.isNaN(date.getTime())) dom.readerChapterTime.removeAttribute('datetime');
  else dom.readerChapterTime.setAttribute('datetime', date.toISOString());
}

// Issue #513：目录标题用当前书封面作视觉锚点；优先用详情缓存，书架信息作回退。
function renderReaderTocBookCover(detail = cachedDetail(state.reader.bookId)) {
  const bookId = String(state.reader.bookId || '');
  const shelfBook = (state.bookshelf || []).find((book) => String(book.book_id || '') === bookId);
  const officialBook = (state.officialBookshelf?.items || []).find((book) => String(book.book_id || '') === bookId);
  const book = detail || shelfBook || officialBook || {};
  if (dom.readerTocBookCover) {
    dom.readerTocBookCover.innerHTML = coverMarkup(book.cover_url || book.cover || '', book.book_name || book.title || state.reader.bookName);
  }
  if (dom.readerBookDetailsButton) dom.readerBookDetailsButton.hidden = !bookId || isLocalBook(bookId);
}

async function openReaderBookDetails() {
  const bookId = String(state.reader.bookId || '');
  if (!bookId || isLocalBook(bookId)) return;
  closeReader();
  state.detailSource = 'bookshelf';
  setView('discover');
  await loadBookDetail(bookId);
}

// #491：听书面板的「回到正文」传 options.chapterId，打开后先跳到正在听的那一章。
function openReader(bookId, bookName, options = {}) {
  closeReaderThemePanel({ restoreFocus: false });
  pauseReaderAuto();
  resetReaderAutoStreamState();
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const sessionId = state.reader.sessionId + 1;
  window.clearInterval(state.reader.catalogRefreshTimer);
  state.reader.catalogRefreshPromise = null;
  state.reader.catalogCheckedAt = 0;
  state.reader.pendingCatalog = null;
  state.reader.sessionId = sessionId;
  state.reader.requestId = 0;
  state.reader.returnFocus = previousFocus;
  state.reader.origin = captureReaderOrigin();
  state.reader.bookId = String(bookId || '');
  state.reader.bookName = String(bookName || '');
  renderReaderTocBookCover();
  state.reader.openChapterId = String(options?.chapterId || '');
  state.reader.bookLastChapterFirstPassTime = 0;
  state.reader.chapters = [];
  state.reader.tocExpandedNodes = new Set();
  state.reader.tocInitialized = false;
  readReaderAutoPreferences();
  readReaderFontSize();
  readReaderPageMode();
  syncReaderPageMode();
  state.reader.autoPanelOpen = false;
  state.reader.currentIndex = -1;
  state.reader.content = '';
  state.reader.paragraphIndices = [];
  state.reader.contentTitle = '';
  state.reader.source = isLocalBook(bookId) ? 'local' : 'online';
  state.reader.contentReady = false;
  state.reader.sessionSeconds = 0;
  state.reader.restoringPosition = false;
  state.reader.lastProgressSentAt = 0;
  state.reader.lastProgressSignature = '';
  state.reader.loading = true;
  state.reader.open = true;
  state.reader.gesture = null;
  applyReaderTheme();
  // Issue #369: keep the footer option size in sync even when the setting was
  // changed on another view.
  syncOptionSize();
  closeReaderImagePreview({ restoreFocus: false });
  state.reader.immersive = Boolean(state.settingsForm.reader_immersive_default);
  updateReaderAutoControls();
  state.reader.controlsVisible = !state.reader.immersive;
  setReaderTocOpen(false);
  if (dom.readerOverlay) {
    dom.readerOverlay.classList.remove('hidden');
    dom.readerOverlay.setAttribute('aria-hidden', 'false');
  }
  if (dom.readerBookTitle) dom.readerBookTitle.textContent = state.reader.bookName;
  if (dom.readerChapterTitle) dom.readerChapterTitle.textContent = '正在加载目录...';
  renderReaderChapterTime(-1);
  if (dom.readerSourceLabel) {
    // #485：整本都下载过的书，正文本来就从本机读；打开时别先写“在线”，等章节加载完再按实际来源改。
    const openingSource = isLocalBook(bookId) ? '本地文件' : offlineBookSummary(bookId)?.complete ? '离线' : '在线';
    dom.readerSourceLabel.textContent = translateUiText(openingSource);
  }
  updateReaderParaCommentsButton();
  if (dom.readerContentInner) dom.readerContentInner.innerHTML = loadingStateMarkup('正在加载章节目录...');
  syncReaderChrome();
  document.body.style.overflow = 'hidden';
  positionToastStack();
  window.requestAnimationFrame(() => {
    positionToastStack();
    const focusTarget = state.reader.immersive && !state.reader.controlsVisible
      ? dom.readerContent
      : dom.readerCloseButton;
    try { focusTarget?.focus({ preventScroll: true }); } catch (_) {}
  });
  updateReaderNavigationState();
  renderReaderReadingTime();
  startReaderTiming();
  void flushPendingReadingLedger();
  void syncOfficialReadingTime(bookId);
  void loadReaderToc(bookId, sessionId);
}

function isReaderSessionActive(sessionId, bookId = state.reader.bookId) {
  return state.reader.open
    && state.reader.sessionId === sessionId
    && String(state.reader.bookId || '') === String(bookId || '');
}

function updateReaderNavigationState() {
  const total = state.reader.chapters.length;
  const index = state.reader.currentIndex;
  const loading = Boolean(state.reader.loading);
  if (dom.readerPrevButton) {
    dom.readerPrevButton.disabled = loading || index <= 0;
    dom.readerPrevButton.setAttribute('aria-disabled', dom.readerPrevButton.disabled ? 'true' : 'false');
  }
  if (dom.readerNextButton) {
    const atEnd = index >= total - 1;
    const checkOnline = atEnd && !isLocalBook(state.reader.bookId);
    dom.readerNextButton.disabled = loading || index < 0 || (atEnd && (!checkOnline || Boolean(state.reader.catalogRefreshPromise)));
    dom.readerNextButton.textContent = translateUiText(checkOnline ? '检查新章' : '下一章');
    dom.readerNextButton.setAttribute('aria-disabled', dom.readerNextButton.disabled ? 'true' : 'false');
  }
  if (dom.readerCopyChapterButton) {
    dom.readerCopyChapterButton.disabled = loading || index < 0;
  }
  if (dom.readerCatalogRefreshButton) {
    dom.readerCatalogRefreshButton.hidden = isLocalBook(state.reader.bookId);
    dom.readerCatalogRefreshButton.disabled = loading || Boolean(state.reader.catalogRefreshPromise);
  }
}

function isReaderTocOpen() {
  return Boolean(dom.readerToc && dom.readerToc.classList.contains('open'));
}

function setReaderTocOpen(open) {
  const shouldOpen = Boolean(open);
  pauseReaderAuto();
  if (shouldOpen && state.reader.immersive) state.reader.controlsVisible = true;
  if (shouldOpen) {
    renderReaderToc();
    void refreshReaderCatalog();
  }
  dom.readerToc?.classList.toggle('open', shouldOpen);
  dom.readerTocBackdrop?.classList.toggle('hidden', !shouldOpen);
  if (dom.readerTocToggleButton) {
    dom.readerTocToggleButton.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
  }
  if (shouldOpen) window.requestAnimationFrame(scrollReaderTocToCurrentChapter);
  syncReaderChrome();
}

function findReaderReturnFocusTarget(returnFocus, bookId) {
  if (returnFocus?.isConnected) return returnFocus;
  if (!dom.bookshelfList || !bookId) return null;
  return [...dom.bookshelfList.querySelectorAll('[data-action="read-book"]')]
    .find((element) => String(element.dataset.bookId || '') === String(bookId || '')) || null;
}

function closeReader() {
  window.clearInterval(state.reader.catalogRefreshTimer);
  state.reader.catalogRefreshTimer = 0;
  state.reader.catalogRefreshPromise = null;
  state.reader.pendingCatalog = null;
  closeReaderThemePanel({ restoreFocus: false });
  const returnFocus = state.reader.returnFocus;
  const returnBookId = state.reader.bookId;
  const origin = state.reader.origin;
  state.reader.origin = null;
  closeParaComments();
  closeReaderImagePreview({ restoreFocus: false });
  pauseReaderAuto();
  saveCurrentReaderProgress();
  window.clearTimeout(state.reader.positionSaveTimer);
  stopReaderTiming();
  resetReaderAutoStreamState();
  state.reader.sessionId += 1;
  state.reader.requestId = 0;
  state.reader.loading = false;
  state.reader.open = false;
  state.reader.gesture = null;
  setReaderTocOpen(false);
  if (dom.readerOverlay) {
    dom.readerOverlay.classList.add('hidden');
    dom.readerOverlay.setAttribute('aria-hidden', 'true');
  }
  document.body.style.overflow = '';
  positionToastStack();
  state.reader.returnFocus = null;
  if (origin && readerReturnsToSearch(origin, state.activeView, usesSingleDiscoverPane())) {
    setDiscoverPane('search');
    const card = findSearchResultCard(origin.detailBookId || returnBookId);
    window.requestAnimationFrame(() => {
      if (!card?.isConnected) return;
      try { card.focus({ preventScroll: true }); } catch (_) {}
      try { card.scrollIntoView({ block: 'nearest' }); } catch (_) {}
    });
    return;
  }
  const focusTarget = findReaderReturnFocusTarget(returnFocus, returnBookId);
  if (focusTarget) {
    window.requestAnimationFrame(() => {
      try { focusTarget.focus({ preventScroll: true }); } catch (_) {}
    });
  }
}

// Where the reader was opened from. On the single-pane (phone / narrow window)
// layout the book detail covers the search results, so leaving the reader that
// was opened from a search result's detail must land on the search results —
// exactly what the two-pane desktop layout shows after closing the reader.
function captureReaderOrigin() {
  return {
    view: state.activeView,
    discoverPane: dom.discoverGrid?.classList.contains('detail-active') ? 'detail' : 'search',
    detailSource: state.detailSource,
    detailBookId: String(state.currentDetail?.book_id || ''),
  };
}

function readerReturnsToSearch(origin, activeView, singlePane) {
  return Boolean(singlePane
    && origin
    && origin.view === 'discover'
    && activeView === 'discover'
    && origin.discoverPane === 'detail'
    && origin.detailSource !== 'bookshelf');
}

function findSearchResultCard(bookId) {
  if (!dom.searchResults || !bookId) return null;
  return [...dom.searchResults.querySelectorAll('.result-card[data-book-id]')]
    .find((element) => String(element.dataset.bookId || '') === String(bookId || '')) || null;
}

function handlePlatformBackRequest(event) {
  let handled = false;
  if (state.reader.imagePreview.open) {
    closeReaderImagePreview();
    handled = true;
  } else if (state.readerThemePanel.open) {
    closeReaderThemePanel();
    handled = true;
  } else if (state.directoryPicker.open) {
    closeDirectoryPicker('');
    handled = true;
  } else if (isDialogVisible(dom.bookCleanupOverlay)) {
    closeBookCleanupDialog();
    handled = true;
  } else if (isDialogVisible(dom.bookCommentsOverlay)) {
    closeBookComments();
    handled = true;
  } else if (isDialogVisible(dom.paragraphCommentsOverlay)) {
    closeParaComments();
    handled = true;
  } else if (isDialogVisible(dom.updateChoiceOverlay)) {
    closeUpdateChoiceDialog('cancel');
    handled = true;
  } else if (dom.dialogOverlay && !dom.dialogOverlay.classList.contains('hidden')) {
    dom.dialogCancelButton?.click();
    handled = true;
  } else if (state.reader.open && isReaderTocOpen()) {
    setReaderTocOpen(false);
    handled = true;
  } else if (state.reader.open) {
    closeReader();
    handled = true;
  } else if (state.activeView === 'discover' && dom.discoverGrid?.classList.contains('detail-active')) {
    if (state.detailSource === 'bookshelf') {
      state.detailSource = 'search';
      setView('bookshelf');
      renderBookshelf();
    } else {
      setDiscoverPane('search');
    }
    handled = true;
  }
  if (handled) event.preventDefault();
}

async function loadReaderToc(bookId, sessionId = state.reader.sessionId) {
  try {
    let detail = cachedDetail(bookId);
    if (!detail) {
      detail = await refreshBookCatalog(bookId);
    }
    if (!isReaderSessionActive(sessionId, bookId)) return;
    if (!detail) throw new Error('目录正在更新，请稍后重试');
    renderReaderTocBookCover(detail);
    const chapters = detail.chapters || [];
    state.reader.bookLastChapterFirstPassTime = detail.last_chapter_first_pass_time
      ?? detail.lastChapterFirstPassTime
      ?? detail.last_chapter_update_time
      ?? detail.lastChapterUpdateTime
      ?? 0;
    state.reader.chapters = chapters;
    state.reader.tocTreeCache = null;
    state.reader.tocRendered = null;
    renderReaderToc();
    // 恢复上次阅读位置
    const bookshelfEntry = state.bookshelf.find((b) => String(b.book_id || '') === String(bookId || ''));
    const officialEntry = (state.officialBookshelf?.items || []).find((b) => String(b.book_id || '') === String(bookId || ''));
    const savedPosition = savedReaderPosition(bookId);
    // #491：从听书面板回来时跳到正在听的那一章；目录里找不到这一章就照旧回到上次读到的位置。
    const openChapterId = String(state.reader.openChapterId || '');
    state.reader.openChapterId = '';
    const openIdx = openChapterId ? chapters.findIndex((ch) => String(ch.item_id || '') === openChapterId) : -1;
    if (openIdx >= 0) {
      await loadReaderChapter(openIdx, sessionId, savedPosition?.chapter_id === openChapterId ? savedPosition : null);
      return;
    }
    const lastChapterId = savedPosition?.chapter_id || bookshelfEntry?.last_read_chapter_id
      || officialEntry?.local_progress?.chapter_id
      || officialEntry?.official_chapter_id
      || '';
    if (lastChapterId && chapters.length) {
      const idx = chapters.findIndex((ch) => String(ch.item_id || '') === String(lastChapterId || ''));
      if (idx >= 0) {
        await loadReaderChapter(idx, sessionId, savedPosition?.chapter_id === String(chapters[idx].item_id) ? savedPosition : null);
        return;
      }
    }
    if (chapters.length) {
      await loadReaderChapter(0, sessionId);
    } else if (isReaderSessionActive(sessionId, bookId)) {
      state.reader.loading = false;
      if (dom.readerChapterTitle) dom.readerChapterTitle.textContent = '暂无章节';
      renderReaderChapterTime(-1);
      if (dom.readerChapterPosition) dom.readerChapterPosition.textContent = '';
      if (dom.readerReadingTime) dom.readerReadingTime.textContent = '';
      if (dom.readerContentInner) dom.readerContentInner.innerHTML = '<div class="empty-state">暂无可读章节。</div>';
      updateReaderNavigationState();
      updateReaderAutoControls();
    }
  } catch (error) {
    if (!isReaderSessionActive(sessionId, bookId)) return;
    state.reader.loading = false;
    updateReaderNavigationState();
    updateReaderAutoControls();
    const message = userErrorText(error, '请稍后重试');
    if (dom.readerContentInner) dom.readerContentInner.innerHTML = `<div class="empty-state">${escapeHtml(translateUiText('目录加载失败'))}：${escapeHtml(translateUiText(message))}</div>`;
    showToast(`${translateUiText('目录加载失败')}：${translateUiText(message)}`, 'error');
  } finally {
    if (isReaderSessionActive(sessionId, bookId)) startReaderCatalogChecks();
  }
}

function findReaderTocNode(key) {
  if (!key || !dom.readerTocList) return null;
  return [...dom.readerTocList.querySelectorAll('[data-toc-node-key]')]
    .find((node) => node.dataset.tocNodeKey === key) || null;
}

function captureReaderTocAnchor(key) {
  if (!dom.readerToc || !key) return null;
  const node = findReaderTocNode(key);
  const row = node?.firstElementChild;
  const containerRect = dom.readerToc.getBoundingClientRect();
  const activeElement = document.activeElement;
  let focusTarget = '';
  if (node?.contains(activeElement)) {
    if (activeElement?.matches?.('.toc-disclosure')) focusTarget = 'disclosure';
    else if (activeElement?.matches?.('.toc-node-title')) focusTarget = 'title';
  }
  return {
    key,
    scrollTop: dom.readerToc.scrollTop,
    anchorTop: row ? row.getBoundingClientRect().top - containerRect.top : null,
    focusTarget,
  };
}

function restoreReaderTocAnchor(anchor) {
  if (!anchor || !dom.readerToc) return;
  const node = findReaderTocNode(anchor.key);
  const row = node?.firstElementChild;
  const containerRect = dom.readerToc.getBoundingClientRect();
  const afterAnchorTop = row ? row.getBoundingClientRect().top - containerRect.top : null;
  const maximum = Math.max(0, dom.readerToc.scrollHeight - dom.readerToc.clientHeight);
  const adjustScrollTop = window.LocalBackendViewModel?.readerTocAnchoredScrollTop;
  dom.readerToc.scrollTop = typeof adjustScrollTop === 'function'
    ? adjustScrollTop(anchor.scrollTop, anchor.anchorTop, afterAnchorTop, maximum)
    : Math.min(
      maximum,
      Math.max(
        0,
        anchor.scrollTop + (
          Number.isFinite(anchor.anchorTop) && Number.isFinite(afterAnchorTop)
            ? afterAnchorTop - anchor.anchorTop
            : 0
        ),
      ),
    );
  const focusTarget = anchor.focusTarget === 'disclosure'
    ? node?.querySelector('.toc-disclosure')
    : anchor.focusTarget === 'title'
      ? node?.querySelector('.toc-node-title')
      : null;
  try { focusTarget?.focus({ preventScroll: true }); } catch (_) {}
}

function renderReaderToc(options = {}) {
  if (!dom.readerTocList) return;
  const scrollToCurrent = options.scrollToCurrent !== false;
  const anchor = options.anchorKey ? captureReaderTocAnchor(options.anchorKey) : null;
  const chapters = state.reader.chapters;
  if (!chapters.length) {
    dom.readerTocList.innerHTML = '<div class="empty-state">暂无章节</div>';
    state.reader.tocRendered = null;
    updateReaderNavigationState();
    return;
  }
  // 同一份目录只建一次树：每次换章都会调到这里，几千章的书建树本身就要几十毫秒。
  // loadReaderToc 拿到新目录时会清掉缓存；目录刷新换的是新数组，引用不同自然重建。
  const cachedTree = state.reader.tocTreeCache;
  let tree;
  if (cachedTree && cachedTree.chapters === chapters && cachedTree.length === chapters.length) {
    tree = cachedTree.tree;
  } else {
    const buildCatalogTree = window.LocalBackendViewModel?.buildReaderCatalogTree;
    tree = typeof buildCatalogTree === 'function'
      ? buildCatalogTree(chapters)
      : chapters.map((chapter, chapterIndex) => ({
        key: `chapter-${chapterIndex}`,
        title: chapter.title || `第${chapterIndex + 1}章`,
        chapterIndex,
        children: [],
      }));
    state.reader.tocTreeCache = { chapters, length: chapters.length, tree };
  }

  const findCurrentPath = (nodes, chapterIndex, ancestors = []) => {
    for (const node of nodes) {
      if (node.chapterIndex === chapterIndex) return ancestors;
      const result = findCurrentPath(node.children || [], chapterIndex, [...ancestors, node.key]);
      if (result) return result;
    }
    return null;
  };
  const currentPath = findCurrentPath(tree, state.reader.currentIndex) || [];
  if (dom.readerTocCurrentVolume) {
    const labels = [];
    const collect = (nodes) => nodes.forEach((node) => {
      if (currentPath.includes(node.key)) labels.push(node.title);
      collect(node.children || []);
    });
    collect(tree);
    dom.readerTocCurrentVolume.textContent = labels.join(' / ');
    dom.readerTocCurrentVolume.hidden = !labels.length;
    dom.readerTocCurrentVolume.title = labels.join(' / ');
  }
  if (!state.reader.tocInitialized) {
    state.reader.tocExpandedNodes = new Set(currentPath);
    state.reader.tocInitialized = true;
  } else if (scrollToCurrent) {
    for (const key of currentPath) state.reader.tocExpandedNodes.add(key);
  }
  const containsCurrent = (node) => node.chapterIndex === state.reader.currentIndex
    || (node.children || []).some(containsCurrent);
  const renderNode = (node, depth = 0) => {
    const children = Array.isArray(node.children) ? node.children : [];
    const hasChildren = children.length > 0;
    const expanded = hasChildren && state.reader.tocExpandedNodes.has(node.key);
    const active = node.chapterIndex === state.reader.currentIndex;
    const branchActive = containsCurrent(node);
    const key = escapeHtml(node.key);
    const title = escapeHtml(node.title || translateUiText('未命名目录'));
    const disclosureLabel = translateUiText(expanded ? '收起目录' : '展开目录');
    const disclosure = hasChildren
      ? `<button class="toc-disclosure" type="button" data-toc-toggle-key="${key}" aria-label="${escapeHtml(disclosureLabel)}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? '▾' : '▸'}</button>`
      : '';
    let titleButton;
    if (node.chapterIndex === null) {
      titleButton = `<button class="toc-node-title toc-group-title${branchActive ? ' active' : ''}" type="button" data-toc-toggle-key="${key}" aria-expanded="${hasChildren ? (expanded ? 'true' : 'false') : 'true'}">${title}</button>`;
    } else {
      const chapter = state.reader.chapters[node.chapterIndex] || {};
      const ts = Number(chapter.first_pass_time);
      const timeStr = (Number.isFinite(ts) && ts > 0) ? escapeHtml(formatDate(ts)) : '';
      const count = window.LocalBackendViewModel.chapterWordCount(chapter);
      const words = count ? `<span class="toc-item-words">${escapeHtml(formatNumber(count))} ${escapeHtml(translateUiText('字'))}</span>` : '';
      const metadata = words || timeStr ? `<span class="toc-item-meta">${words}${timeStr ? `<time class="toc-item-time">${timeStr}</time>` : ''}</span>` : '';
      titleButton = `<button class="toc-item toc-node-title${active ? ' active' : ''}" type="button" data-chapter-index="${node.chapterIndex}" aria-current="${active ? 'true' : 'false'}"><span class="toc-item-title-text">${title}</span>${metadata}</button>`;
    }
    const childMarkup = hasChildren && expanded
      ? `<div class="toc-node-children" role="group">${children.map((child) => renderNode(child, depth + 1)).join('')}</div>`
      : '';
    return `<div class="toc-node${node.chapterIndex === null ? ' toc-group' : ''}${branchActive ? ' branch-active' : ''}" data-toc-node-key="${key}" style="--toc-indent:${Math.min(depth, 4) * 10}px"><div class="toc-node-row">${disclosure}${titleButton}</div>${childMarkup}</div>`;
  };
  // 换章时目录的结构没变（同一份目录、同样的展开分卷、同一种界面语言），只是“当前章”挪了位置：
  // 只改高亮，不再整块重建。3000 章的目录整块重建实测约 400ms，而一次换章会调到两三次。
  const expandedSignature = [...state.reader.tocExpandedNodes].sort().join('\u0001');
  const locale = currentUiLocale();
  const rendered = state.reader.tocRendered;
  const sameStructure = Boolean(rendered)
    && rendered.chapters === chapters
    && rendered.length === chapters.length
    && rendered.expanded === expandedSignature
    && rendered.locale === locale
    && rendered.list === dom.readerTocList
    && dom.readerTocList.childElementCount > 0;
  if (sameStructure) {
    syncReaderTocActive(dom.readerTocList, currentPath, state.reader.currentIndex);
  } else {
    dom.readerTocList.innerHTML = tree.map((node) => renderNode(node)).join('');
    state.reader.tocRendered = {
      chapters, length: chapters.length, expanded: expandedSignature, locale, list: dom.readerTocList,
    };
  }
  if (anchor) restoreReaderTocAnchor(anchor);
  else if (scrollToCurrent) scrollReaderTocToCurrentChapter();
}

// 只挪“当前章”高亮，结果和 renderReaderToc 整块重建一致：当前章按钮 active + aria-current，
// 当前章和它所在的各级分卷节点 branch-active，分卷标题 active。
function syncReaderTocActive(list, currentPath, currentIndex) {
  list.querySelectorAll('.toc-node.branch-active').forEach((element) => element.classList.remove('branch-active'));
  list.querySelectorAll('.toc-node-title.active').forEach((element) => {
    element.classList.remove('active');
    if (element.hasAttribute('aria-current')) element.setAttribute('aria-current', 'false');
  });
  const current = list.querySelector(`.toc-item[data-chapter-index="${Number(currentIndex)}"]`);
  if (current) {
    current.classList.add('active');
    current.setAttribute('aria-current', 'true');
    current.closest('.toc-node')?.classList.add('branch-active');
  }
  for (const key of currentPath) {
    const selectorKey = String(key).replace(/["\\]/g, '\\$&');
    const node = list.querySelector(`.toc-node[data-toc-node-key="${selectorKey}"]`);
    if (!node) continue;
    node.classList.add('branch-active');
    node.querySelector(':scope > .toc-node-row > .toc-group-title')?.classList.add('active');
  }
}

function scrollReaderTocToCurrentChapter() {
  if (state.reader.currentIndex < 0) return;
  followReaderTocToCurrent({ force: true });
}

// Issue #447：目录跟着正文走。只滚目录自己（不用 scrollIntoView，免得把正文或整页也带着滚），
// 当前章不在目录可见范围里（含被顶部“目录”标题挡住）时，把它挪到目录中间。
// 用户刚在目录里滚动、点按过（4 秒内）就不抢，免得正在找章节时目录被拽回去。
const READER_TOC_USER_HOLD_MS = 4000;

function noteReaderTocUserScroll() {
  state.reader.tocUserScrollAt = Date.now();
}

function followReaderTocToCurrent(options = {}) {
  const toc = dom.readerToc;
  const active = dom.readerTocList?.querySelector('.toc-item.active');
  if (!toc || !active || !toc.getClientRects().length) return false;
  if (!options.force && Date.now() - Number(state.reader.tocUserScrollAt || 0) < READER_TOC_USER_HOLD_MS) return false;
  const head = toc.querySelector(':scope > .section-head');
  const headHeight = head ? head.offsetHeight : 0;
  const tocRect = toc.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  const visibleTop = tocRect.top + headHeight;
  if (activeRect.top >= visibleTop && activeRect.bottom <= tocRect.bottom) return false;
  const room = Math.max(0, tocRect.bottom - visibleTop - activeRect.height);
  toc.scrollTop += activeRect.top - visibleTop - room / 2;
  return true;
}

// #485：同一章正在读时（比如提前读上一章还没回来，用户就点了上一章），共用这一次请求。
const readerChapterInflight = new Map();

function fetchReaderChapterResult(bookId, chapter) {
  const cacheKey = readerChapterCacheKey(bookId, chapter?.item_id);
  if (cacheKey && state.reader.chapterCache[cacheKey]) {
    return Promise.resolve(state.reader.chapterCache[cacheKey]);
  }
  if (cacheKey && readerChapterInflight.has(cacheKey)) return readerChapterInflight.get(cacheKey);
  const request = fetchReaderChapterResultUncached(bookId, chapter, cacheKey);
  if (!cacheKey) return request;
  readerChapterInflight.set(cacheKey, request);
  const clear = () => {
    if (readerChapterInflight.get(cacheKey) === request) readerChapterInflight.delete(cacheKey);
  };
  request.then(clear, clear);
  return request;
}

// #485：点“下一章”秒出，是因为连续滚动已经把下一章提前读好了；点“上一章”却要现读一次正文，
// 会先转一下。整本都在本机（本地书或整本下载过）时，这一章显示好后顺手把上一章读进缓存。
// 不在本机的书不提前读，免得为它多发联网请求。
function warmReaderPreviousChapter(sessionId, requestId) {
  const bookId = state.reader.bookId;
  const index = state.reader.currentIndex - 1;
  if (index < 0 || !(isLocalBook(bookId) || offlineBookSummary(bookId)?.complete)) return;
  const chapter = state.reader.chapters[index];
  const cacheKey = readerChapterCacheKey(bookId, chapter?.item_id);
  if (!cacheKey || state.reader.chapterCache[cacheKey] || readerChapterInflight.has(cacheKey)) return;
  window.setTimeout(() => {
    if (!isReaderSessionActive(sessionId, bookId) || state.reader.requestId !== requestId) return;
    fetchReaderChapterResult(bookId, chapter).catch(() => { /* 只是提前读，失败了点上一章时再读 */ });
  }, 300);
}

async function fetchReaderChapterResultUncached(bookId, chapter, cacheKey) {
  let result;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const version = state.bookCacheVersions[bookId] || 0;
    result = await api('chapter_content', {
      book_id: bookId,
      item_id: String(chapter?.item_id || ''),
    });
    if (version !== (state.bookCacheVersions[bookId] || 0)) continue;
    // 只有打开“交给后端处理”时后端才替换正文；这里转告本次被停用的慢规则。
    if (Array.isArray(result?.replace_paused) && result.replace_paused.length) {
      globalThis.ReaderReplace?.notePaused?.(result.replace_paused);
    }
    if (cacheKey) state.reader.chapterCache[cacheKey] = result;
    break;
  }
  return result;
}

function readerChapterEntry(index, result) {
  const chapter = state.reader.chapters[index] || {};
  if (!chapter.word_count && result?.word_count > 0) chapter.word_count = result.word_count;
  return {
    index,
    title: String(chapter.title || `第${index + 1}章`),
    content: String(result?.content || '（本章内容为空）'),
    paragraphIndices: Array.isArray(result?.paragraph_indices) ? result.paragraph_indices : [],
    localImages: isLocalBook(state.reader.bookId) ? result?.local_images || {} : {},
    source: isLocalBook(state.reader.bookId) ? 'local' : result?.source === 'offline' ? 'offline' : 'online',
  };
}

function readerChapterMarkup(index, title, text, localImages = {}, paragraphIndices = []) {
  const paragraphs = chapterParagraphEntries(text, { plainText: isLocalBook(state.reader.bookId), localImages, paragraphIndices }).map((entry) => {
    // data-para-index remains a device-local reading-position ordinal. Comment
    // anchors use the upstream index and are absent when mapping is unknown.
    const anchor = entry.paraIndex === null ? '' : ` data-comment-para-index="${entry.paraIndex}"`;
    if (entry.imageUrl) {
      const imageLabel = escapeHtml(translateUiText('预览图片'));
      return `<p class="reader-paragraph reader-image-paragraph" data-para-index="${entry.index}"${anchor}><button class="reader-image-trigger" type="button" aria-label="${imageLabel}" title="${imageLabel}"><img class="reader-inline-image" src="${escapeHtml(entry.imageUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false"/></button><span class="reader-para-slot" data-para-slot></span></p>`;
    }
    // 正文替换规则（reader_replace.js，默认关闭）只在段内替换，段落序号不变。
    // 打开“交给后端处理”时章节正文已由后端替换过，applyActive 原样返回，不重复替换。
    const text = globalThis.ReaderReplace?.applyActive ? globalThis.ReaderReplace.applyActive(entry.text) : entry.text;
    const duplicateTitle = entry.index === 0 && text.trim() === String(title || '').trim();
    return `<p class="reader-paragraph${duplicateTitle ? ' reader-dup-title' : ''}" data-para-index="${entry.index}"${anchor}><span class="reader-paragraph-text">${escapeHtml(text)}</span><span class="reader-para-slot" data-para-slot></span></p>`;
  }).join('');
  return `
    <section class="reader-chapter-section" data-chapter-index="${index}">
      <h2 class="reader-chapter-heading">${escapeHtml(title)}</h2>
      ${paragraphs || '<p class="reader-paragraph">（本章内容为空）</p>'}
    </section>
  `;
}

function bindReaderInlineImages(root) {
  root?.querySelectorAll?.('.reader-inline-image').forEach((image) => {
    image.addEventListener('load', () => {
      fitReaderInlineImage(image);
      // 插图载入后整章会往下挪，翻页模式要重新对齐到行首（Issue #397）。
      scheduleReaderPagedSnap();
    });
    fitReaderInlineImage(image);
  });
}

function applyReaderFontSize() {
  dom.readerContentInner?.style.setProperty(
    '--reader-font-size',
    `${Number(state.reader.fontSize || 16)}px`,
  );
  applyReaderLineHeight();
  applyReaderContentWidth();
}

function lineHeightTextKey(value) {
  const height = normalizeReaderLineHeight(value);
  if (height === READER_LINE_HEIGHT_STEPS[0]) return '行距：紧凑';
  if (height === READER_LINE_HEIGHT_STEPS[1]) return '行距：标准';
  if (height === READER_LINE_HEIGHT_STEPS[2]) return '行距：疏朗';
  return '';
}

function lineHeightHintKey(value) {
  const height = normalizeReaderLineHeight(value);
  if (height === READER_LINE_HEIGHT_STEPS[0]) return '切换行间距（当前紧凑）';
  if (height === READER_LINE_HEIGHT_STEPS[2]) return '切换行间距（当前疏朗）';
  return '切换行间距（当前标准）';
}

// Issue #460：行距可以在阅读设置里用滑块连续调，不在三档上时按钮直接显示数值。
function lineHeightLabel(value) {
  const key = lineHeightTextKey(value);
  if (key) return translateUiText(key);
  const label = translateUiText('行距');
  return `${label}${label === '行距' ? '：' : ': '}${normalizeReaderLineHeight(value).toFixed(2)}`;
}

function lineHeightHint(value) {
  const height = normalizeReaderLineHeight(value);
  if (READER_LINE_HEIGHT_STEPS.includes(height)) return translateUiText(lineHeightHintKey(height));
  return `${translateUiText('切换行间距')}（${height.toFixed(2)}）`;
}

const READER_WIDTH_STEPS = ['standard', 'wide', 'wider', 'full'];
const READER_WIDTH_VALUES = { standard: 'min(720px, 100%)', wide: 'min(960px, 100%)', wider: 'min(1200px, 100%)', full: '100%' };
const READER_WIDTH_LABELS = { standard: '宽度：标准', wide: '宽度：较宽', wider: '宽度：宽', full: '宽度：铺满' };

// Issue #518：双页模式下正文容器必须保持一屏宽——窄了 multicol 会把剩下的内容溢出成
// 右侧更多的列，一屏就变成三页/四页。四个宽度档因此只能靠栏间距体现：
// 栏宽 = (一屏宽 - 2×栏间距) / 2，栏间距越大页越窄。
// .reader-content 的左右留白取的是同一个变量的 1/2，两边必须同源，
// 否则翻页步长（一屏宽）和多栏平铺对不上，右边会露出第三栏。
const READER_SPREAD_GAPS = {
  standard: 'clamp(96px, 15vw, 320px)',
  wide: 'clamp(72px, 10vw, 220px)',
  wider: 'clamp(48px, 6vw, 140px)',
  full: '',
};

function normalizeReaderContentWidth(value) {
  return READER_WIDTH_STEPS.includes(value) ? value : 'standard';
}

function applyReaderContentWidth() {
  const width = normalizeReaderContentWidth(state.reader.contentWidth);
  state.reader.contentWidth = width;
  dom.readerContentInner?.style.setProperty('--reader-content-width', READER_WIDTH_VALUES[width]);
  // Issue #518：双页里的页宽由栏间距决定，'铺满' 回到 CSS 的默认间距。
  if (dom.readerContent) {
    const gap = READER_SPREAD_GAPS[width];
    if (gap) dom.readerContent.style.setProperty('--reader-spread-gap', gap);
    else dom.readerContent.style.removeProperty('--reader-spread-gap');
  }
  document.body?.classList.toggle('reader-width-full', width === 'full');
  syncReaderSpreadMode();
  if (dom.readerWidthButton) {
    const label = translateUiText(READER_WIDTH_LABELS[width]);
    const hint = translateUiText('切换正文宽度');
    dom.readerWidthButton.textContent = label;
    dom.readerWidthButton.title = `${hint}（${label}）`;
    dom.readerWidthButton.setAttribute('aria-label', hint);
  }
  scheduleReaderPagedSnap();
}

function cycleReaderContentWidth() {
  pauseReaderAuto();
  const current = normalizeReaderContentWidth(state.reader.contentWidth);
  const next = READER_WIDTH_STEPS[(READER_WIDTH_STEPS.indexOf(current) + 1) % READER_WIDTH_STEPS.length];
  state.reader.contentWidth = next;
  try { localStorage.setItem(READER_WIDTH_STORAGE_KEY, next); } catch (_) {}
  applyReaderContentWidth();
  fitAllReaderInlineImages();
  showToast(translateUiText(READER_WIDTH_LABELS[next]), 'info');
}

function readerSpreadEligible() {
  return window.innerWidth >= 720 && window.innerHeight >= 501 && window.innerWidth > window.innerHeight;
}
// Issue #510: spread turns move by exactly one clientWidth, so every resting
// scrollLeft must sit on that grid. An off-grid offset (e.g. after immersive
// mode changes clientWidth) shows half a page on the left or three columns,
// and every later turn keeps the same offset.
function snapReaderSpreadScrollLeft(content, target, mode = 'round') {
  const step = Math.max(1, Number(content?.clientWidth) || 0);
  const maximum = Math.max(0, (Number(content?.scrollWidth) || 0) - step);
  const raw = Math.max(0, Number(target) || 0);
  const index = mode === 'floor' ? Math.floor((raw + 0.5) / step) : Math.round(Math.min(maximum, raw) / step);
  return Math.min(maximum, Math.max(0, index * step));
}
function readerSpreadActive() { return Boolean(document.body?.classList.contains('reader-spread')); }
function syncReaderSpreadMode() {
  const content = dom.readerContent, body = document.body;
  if (!body) return false;
  const was = body.classList.contains('reader-spread');
  const desired = Boolean(state.reader.spreadEnabled && state.reader.pageMode === 'paged' && readerSpreadEligible());
  if (dom.readerSpreadButton) {
    dom.readerSpreadButton.textContent = translateUiText(state.reader.spreadEnabled ? '双页：开' : '双页：关');
    dom.readerSpreadButton.title = translateUiText('仅在宽屏横屏的翻页模式下生效');
    dom.readerSpreadButton.setAttribute('aria-pressed', state.reader.spreadEnabled ? 'true' : 'false');
  }
  if (was === desired) return desired;
  const ratio = readerProgressRatio();
  body.classList.toggle('reader-spread', desired);
  if (content) {
    if (desired) {
      const progress = ratio == null ? readerProgressRatio() : ratio;
      content.scrollTop = 0;
      requestAnimationFrame(() => {
        if (!readerSpreadActive()) return;
        const max = Math.max(0, content.scrollWidth - content.clientWidth);
        content.scrollLeft = snapReaderSpreadScrollLeft(content, progress * max);
      });
    } else {
      content.scrollLeft = 0;
      requestAnimationFrame(() => {
        if (readerSpreadActive()) return;
        const max = Math.max(0, content.scrollHeight - content.clientHeight);
        content.scrollTop = Math.min(max, Math.max(0, (ratio || 0) * max));
        state.reader.autoScrollTarget = content.scrollTop;
        if (state.reader.pageMode === 'paged') scheduleReaderPagedSnap();
      });
    }
  }
  scheduleReaderGuardSync();
  return desired;
}
function toggleReaderSpreadMode() {
  pauseReaderAuto();
  state.reader.spreadEnabled = !state.reader.spreadEnabled;
  // 双页是翻页布局的变体：打开时自动进入翻页，关闭时仍留在翻页模式。
  if (state.reader.pageMode !== 'paged') {
    state.reader.pageMode = 'paged';
    saveReaderPageMode();
  }
  try { localStorage.setItem(READER_SPREAD_STORAGE_KEY, String(state.reader.spreadEnabled)); } catch (_) {}
  syncReaderPageMode();
  showToast(translateUiText(state.reader.spreadEnabled ? '已开启双页并排' : '已关闭双页并排'), 'info');
}

function applyReaderLineHeight() {
  const height = normalizeReaderLineHeight(state.reader.lineHeight);
  state.reader.lineHeight = height;
  dom.readerContentInner?.style.setProperty('--reader-line-height', String(height));
  if (dom.readerLineHeightButton) {
    const hint = lineHeightHint(height);
    dom.readerLineHeightButton.textContent = lineHeightLabel(height);
    dom.readerLineHeightButton.title = hint;
    dom.readerLineHeightButton.setAttribute('aria-label', hint);
  }
  window.ReaderExtras?.renderLineHeight?.();
  // 行距一变，行盒全部错位，翻页模式要重新对齐到行首（Issue #397）。
  scheduleReaderPagedSnap();
}

// 行距/字号/窗口尺寸变化后，等浏览器排完版再对齐，避免算到旧的行盒。
let readerPagedSnapTimer = 0;
function scheduleReaderPagedSnap() {
  if (readerPagedSnapTimer) clearTimeout(readerPagedSnapTimer);
  readerPagedSnapTimer = window.setTimeout(() => {
    readerPagedSnapTimer = 0;
    snapReaderPagedScroll();
    syncReaderPagedGuard();
  }, 30);
}

function renderReaderContent(entry) {
  if (!dom.readerContentInner) return;
  applyReaderFontSize();
  dom.readerContentInner.innerHTML = readerChapterMarkup(entry.index, entry.title, entry.content, entry.localImages, entry.paragraphIndices);
  bindReaderInlineImages(dom.readerContentInner);
  if (dom.readerContent) { dom.readerContent.scrollTop = 0; dom.readerContent.scrollLeft = 0; }
  state.reader.autoScrollTarget = 0;
  attachParaCommentLayer(entry.index);
  scheduleReaderGuardSync();
}

function appendReaderChapterSection(entry) {
  if (!dom.readerContentInner) return null;
  applyReaderFontSize();
  dom.readerContentInner.insertAdjacentHTML(
    'beforeend',
    readerChapterMarkup(entry.index, entry.title, entry.content, entry.localImages, entry.paragraphIndices),
  );
  const section = dom.readerContentInner.lastElementChild;
  bindReaderInlineImages(section);
  decorateParaBubbles(section);
  const itemId = String(state.reader.chapters?.[entry.index]?.item_id || '');
  if (itemId) void ensureParaCommentCounts(itemId);
  return section;
}

function readerChapterSectionByIndex(index) {
  if (!dom.readerContentInner || !Number.isInteger(index) || index < 0) return null;
  return dom.readerContentInner.querySelector(
    `.reader-chapter-section[data-chapter-index="${index}"]`,
  );
}

function readerSectionAtReadingMarker() {
  if (!dom.readerContent || !dom.readerContentInner) return null;
  const firstSection = dom.readerContentInner.querySelector('.reader-chapter-section');
  if (!firstSection) return null;
  const containerRect = dom.readerContent.getBoundingClientRect();
  const markerY = containerRect.top + dom.readerContent.clientHeight * 0.28;
  let section = readerChapterSectionByIndex(state.reader.currentIndex) || firstSection;
  let rect = section.getBoundingClientRect();
  if (markerY < rect.top) {
    while (section.previousElementSibling?.matches?.('.reader-chapter-section')) {
      section = section.previousElementSibling;
      rect = section.getBoundingClientRect();
      if (markerY >= rect.top) break;
    }
  } else {
    while (
      markerY >= rect.bottom
      && section.nextElementSibling?.matches?.('.reader-chapter-section')
    ) {
      section = section.nextElementSibling;
      rect = section.getBoundingClientRect();
      if (markerY < rect.bottom) break;
    }
  }
  return section;
}

function syncReaderAutoStreamActiveChapter() {
  if (readerSpreadActive()) return;
  const section = readerSectionAtReadingMarker();
  const index = Number(section?.dataset.chapterIndex);
  if (!Number.isInteger(index) || index === state.reader.currentIndex) return;
  const entry = state.reader.autoStreamEntries[index];
  const chapter = state.reader.chapters[index];
  if (!entry || !chapter) return;
  saveCurrentReaderProgress();
  state.reader.currentIndex = index;
  state.reader.content = entry.content;
  state.reader.paragraphIndices = entry.paragraphIndices;
  state.reader.contentTitle = entry.title;
  state.reader.source = entry.source;
  if (dom.readerChapterTitle) dom.readerChapterTitle.textContent = entry.title;
  renderReaderChapterTime(index);
  {
    const itemId = String(state.reader.chapters?.[index]?.item_id || '');
    if (itemId) void ensureParaCommentCounts(itemId);
    updateReaderParaCommentsButton();
  }
  if (dom.readerChapterPosition) dom.readerChapterPosition.textContent = `${index + 1} / ${state.reader.chapters.length}`;
  if (dom.readerSourceLabel) {
    dom.readerSourceLabel.textContent = translateUiText(entry.source === 'local' ? '本地文件' : entry.source === 'offline' ? '离线' : '在线');
  }
  renderReaderToc({ scrollToCurrent: false });
  followReaderTocToCurrent();
  updateReaderNavigationState();
  updateReaderProgressIfNeeded(chapter, {
    bookId: state.reader.bookId,
    chapterTitle: entry.title,
  });
}

function readerAutoStreamRequestIsCurrent(sessionId, generation, bookId) {
  return isReaderSessionActive(sessionId, bookId)
    && state.reader.autoStreamGeneration === generation;
}

async function appendReaderAutoChapter(index, sessionId, generation) {
  const bookId = state.reader.bookId;
  if (
    !readerAutoStreamRequestIsCurrent(sessionId, generation, bookId)
    || index !== state.reader.autoStreamLastIndex + 1
    || index < 0
    || index >= state.reader.chapters.length
  ) return;
  state.reader.autoStreamLoadingIndex = index;
  let appended = false;
  try {
    const result = await fetchReaderChapterResult(bookId, state.reader.chapters[index]);
    if (!readerAutoStreamRequestIsCurrent(sessionId, generation, bookId)) return;
    if (index !== state.reader.autoStreamLastIndex + 1) return;
    const entry = readerChapterEntry(index, result);
    if (!appendReaderChapterSection(entry)) throw new Error('阅读正文容器不可用');
    state.reader.autoStreamEntries[index] = entry;
    state.reader.autoStreamLastIndex = index;
    appended = true;
  } catch (error) {
    if (!readerAutoStreamRequestIsCurrent(sessionId, generation, bookId)) return;
    state.reader.autoStreamFailedIndex = index;
    pauseReaderAuto();
    // #466：整句交给 i18n 翻译，英文、俄文界面不会出现中文冒号，错误详情也按规则翻译。
    showToast(`下一章加载失败：${userErrorText(error, '未知错误')}`, 'error');
  } finally {
    if (readerAutoStreamRequestIsCurrent(sessionId, generation, bookId)) {
      if (state.reader.autoStreamLoadingIndex === index) state.reader.autoStreamLoadingIndex = -1;
      if (appended) ensureReaderAutoStreamAhead();
    }
  }
}

async function loadReaderChapter(index, sessionId = state.reader.sessionId, resumePosition = null) {
  const chapters = state.reader.chapters;
  if (index < 0 || index >= chapters.length) return;
  if (!isReaderSessionActive(sessionId)) return;
  pauseReaderAuto();
  if (state.reader.currentIndex !== index) saveCurrentReaderProgress();
  resetReaderAutoStreamState();
  closeReaderImagePreview({ restoreFocus: false });
  const chapter = chapters[index];
  const requestId = state.reader.requestId + 1;
  state.reader.requestId = requestId;
  const bookId = state.reader.bookId;
  const chapterTitle = String(chapter.title || `第${index + 1}章`);
  pauseReaderTiming();
  state.reader.currentIndex = index;
  state.reader.contentTitle = chapterTitle;
  state.reader.loading = true;
  state.reader.contentReady = false;
  if (dom.readerChapterTitle) dom.readerChapterTitle.textContent = chapterTitle;
  renderReaderChapterTime(index);
  if (dom.readerChapterPosition) dom.readerChapterPosition.textContent = `${index + 1} / ${chapters.length}`;
  if (dom.readerContentInner) dom.readerContentInner.innerHTML = loadingStateMarkup(`正在加载：${chapterTitle}`);
  renderReaderToc();
  updateReaderNavigationState();

  try {
    const result = await fetchReaderChapterResult(bookId, chapter);
    if (!isReaderSessionActive(sessionId) || state.reader.requestId !== requestId) return;
    const entry = readerChapterEntry(index, result);
    state.reader.content = entry.content;
    state.reader.paragraphIndices = entry.paragraphIndices;
    state.reader.contentTitle = entry.title;
    state.reader.source = entry.source;
    state.reader.restoringPosition = true;
    state.reader.autoStreamEntries[index] = entry;
    state.reader.autoStreamLastIndex = index;
    if (dom.readerSourceLabel) {
      dom.readerSourceLabel.textContent = translateUiText(entry.source === 'local' ? '本地文件' : entry.source === 'offline' ? '离线' : '在线');
    }
    renderReaderContent(entry);
    await restoreReaderPosition(resumePosition, sessionId, requestId);
    if (!isReaderSessionActive(sessionId) || state.reader.requestId !== requestId) return;
    state.reader.restoringPosition = false;
    state.reader.contentReady = true;
    renderReaderToc({ scrollToCurrent: false });
    updateReaderProgressIfNeeded(chapter, { bookId, chapterTitle: entry.title });
    startReaderTiming();
    renderReaderReadingTime();
    warmReaderPreviousChapter(sessionId, requestId);
  } catch (error) {
    if (!isReaderSessionActive(sessionId) || state.reader.requestId !== requestId) return;
    if (dom.readerContentInner) dom.readerContentInner.innerHTML = `<div class="empty-state">${escapeHtml(translateUiText(`章节加载失败：${userErrorText(error, '请稍后重试')}`))}</div>`;
  } finally {
    if (isReaderSessionActive(sessionId) && state.reader.requestId === requestId) {
      state.reader.loading = false;
      updateReaderNavigationState();
      updateReaderAutoControls();
      const pending = state.reader.pendingCatalog;
      state.reader.pendingCatalog = null;
      if (pending) void applyReaderCatalog(pending.detail, pending.sessionId);
    }
  }
}

function fitReaderInlineImage(image) {
  if (!image?.naturalWidth || !image.naturalHeight) return;
  const trigger = image.closest('.reader-image-trigger');
  const availableWidth = Math.max(
    1,
    Math.min(trigger?.clientWidth || dom.readerContentInner?.clientWidth || 720, 640),
  );
  const availableHeight = Math.max(
    1,
    Math.min((window.innerHeight || dom.readerContent?.clientHeight || 800) * 0.78, 900),
  );
  const naturalWidth = Number(image.naturalWidth);
  const naturalHeight = Number(image.naturalHeight);
  const fitScale = Math.min(availableWidth / naturalWidth, availableHeight / naturalHeight);
  // Fit the illustration to the reading area, while capping upscaling so a
  // low-resolution source does not become unnecessarily blurry.
  const scale = Math.min(fitScale, 2.5);
  image.style.width = `${Math.max(1, Math.round(naturalWidth * scale))}px`;
  image.style.height = `${Math.max(1, Math.round(naturalHeight * scale))}px`;
}

function fitAllReaderInlineImages() {
  dom.readerContentInner?.querySelectorAll('.reader-inline-image').forEach(fitReaderInlineImage);
}

function readerImagePreviewState() {
  return state.reader.imagePreview;
}

function clampReaderImageScale(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return READER_IMAGE_MIN_SCALE;
  return Math.max(READER_IMAGE_MIN_SCALE, Math.min(READER_IMAGE_MAX_SCALE, numeric));
}

function readerImageViewportRect() {
  return dom.readerImageViewport?.getBoundingClientRect() || null;
}

function clampReaderImageOffset(scale, offsetX, offsetY) {
  const viewport = dom.readerImageViewport;
  const image = dom.readerImagePreviewImage;
  if (!viewport || !image || scale <= READER_IMAGE_MIN_SCALE) return { x: 0, y: 0 };
  const baseWidth = Math.max(0, image.offsetWidth || image.getBoundingClientRect().width / scale);
  const baseHeight = Math.max(0, image.offsetHeight || image.getBoundingClientRect().height / scale);
  const maxX = Math.max(0, (baseWidth * scale - viewport.clientWidth) / 2);
  const maxY = Math.max(0, (baseHeight * scale - viewport.clientHeight) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, Number(offsetX) || 0)),
    y: Math.max(-maxY, Math.min(maxY, Number(offsetY) || 0)),
  };
}

function renderReaderImageTransform() {
  const preview = readerImagePreviewState();
  const clamped = clampReaderImageOffset(preview.scale, preview.offsetX, preview.offsetY);
  preview.offsetX = clamped.x;
  preview.offsetY = clamped.y;
  if (dom.readerImageCanvas) {
    dom.readerImageCanvas.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0) scale(${preview.scale})`;
  }
  if (dom.readerImageScaleLabel) {
    dom.readerImageScaleLabel.textContent = `${Math.round(preview.scale * 100)}%`;
  }
  if (dom.readerImageZoomOutButton) dom.readerImageZoomOutButton.disabled = preview.scale <= READER_IMAGE_MIN_SCALE;
  if (dom.readerImageZoomInButton) dom.readerImageZoomInButton.disabled = preview.scale >= READER_IMAGE_MAX_SCALE;
  dom.readerImageViewport?.classList.toggle('is-zoomed', preview.scale > READER_IMAGE_MIN_SCALE);
}

function setReaderImageScale(nextScale, anchorX, anchorY) {
  const preview = readerImagePreviewState();
  if (!preview.open) return;
  const previousScale = preview.scale;
  const scale = clampReaderImageScale(nextScale);
  if (Math.abs(scale - previousScale) < 0.001) {
    renderReaderImageTransform();
    return;
  }
  const rect = readerImageViewportRect();
  if (rect && Number.isFinite(anchorX) && Number.isFinite(anchorY)) {
    const pointX = Number(anchorX) - rect.left - rect.width / 2;
    const pointY = Number(anchorY) - rect.top - rect.height / 2;
    const ratio = scale / previousScale;
    preview.offsetX = pointX - (pointX - preview.offsetX) * ratio;
    preview.offsetY = pointY - (pointY - preview.offsetY) * ratio;
  } else if (scale <= READER_IMAGE_MIN_SCALE) {
    preview.offsetX = 0;
    preview.offsetY = 0;
  }
  preview.scale = scale;
  renderReaderImageTransform();
}

function resetReaderImagePreview() {
  const preview = readerImagePreviewState();
  preview.scale = READER_IMAGE_MIN_SCALE;
  preview.offsetX = 0;
  preview.offsetY = 0;
  preview.drag = null;
  preview.pinch = null;
  preview.lastTap = null;
  preview.lastDoubleTapAt = 0;
  preview.gestureHadMultiplePointers = false;
  readerImagePointers.clear();
  renderReaderImageTransform();
}

function openReaderImagePreview(src, returnFocus) {
  const url = resolveContentUrl(src, '', { allowData: true });
  if (!url || !dom.readerImagePreview || !dom.readerImagePreviewImage) return;
  pauseReaderAuto();
  const preview = readerImagePreviewState();
  preview.open = true;
  preview.src = url;
  preview.returnFocus = returnFocus || document.activeElement;
  resetReaderImagePreview();
  dom.readerImagePreviewError?.classList.add('hidden');
  dom.readerImagePreviewImage.classList.remove('hidden');
  dom.readerImagePreviewImage.src = url;
  dom.readerImagePreview.classList.remove('hidden');
  dom.readerImagePreview.setAttribute('aria-hidden', 'false');
  if (dom.readerOverlay) dom.readerOverlay.inert = true;
  syncDialogOpenState();
  window.requestAnimationFrame(() => {
    renderReaderImageTransform();
    try { dom.readerImageCloseButton?.focus({ preventScroll: true }); } catch (_) {}
  });
}

function closeReaderImagePreview(options = {}) {
  const preview = readerImagePreviewState();
  const wasOpen = preview.open;
  const returnFocus = preview.returnFocus;
  preview.open = false;
  preview.src = '';
  preview.returnFocus = null;
  resetReaderImagePreview();
  dom.readerImagePreview?.classList.add('hidden');
  dom.readerImagePreview?.setAttribute('aria-hidden', 'true');
  if (dom.readerOverlay) dom.readerOverlay.inert = false;
  if (dom.readerImagePreviewImage) {
    dom.readerImagePreviewImage.removeAttribute('src');
    dom.readerImagePreviewImage.classList.remove('hidden');
  }
  dom.readerImagePreviewError?.classList.add('hidden');
  syncDialogOpenState();
  if (wasOpen && options.restoreFocus !== false) restoreDialogFocus(returnFocus);
}

function handleReaderImagePreviewKeydown(event) {
  if (event.key === 'Tab') {
    trapDialogTab(event, dom.readerImagePreview);
    return;
  }
  let handled = true;
  if (event.key === 'Escape') {
    closeReaderImagePreview();
  } else if (event.key === '+' || event.key === '=') {
    setReaderImageScale(state.reader.imagePreview.scale + READER_IMAGE_SCALE_STEP);
  } else if (event.key === '-' || event.key === '_') {
    setReaderImageScale(state.reader.imagePreview.scale - READER_IMAGE_SCALE_STEP);
  } else if (event.key === '0') {
    resetReaderImagePreview();
  } else if (event.key === 'ArrowRight') {
    moveReaderImageWithKeyboard(-48, 0);
  } else if (event.key === 'ArrowLeft') {
    moveReaderImageWithKeyboard(48, 0);
  } else if (event.key === 'ArrowDown') {
    moveReaderImageWithKeyboard(0, -48);
  } else if (event.key === 'ArrowUp') {
    moveReaderImageWithKeyboard(0, 48);
  } else {
    handled = false;
  }
  if (handled) event.preventDefault();
}

function readerImagePointerDistance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function readerImagePointerCenter(first, second) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

function beginReaderImagePointer(event) {
  if (!state.reader.imagePreview.open) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  readerImagePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  try { dom.readerImageViewport?.setPointerCapture(event.pointerId); } catch (_) {}
  const preview = readerImagePreviewState();
  const points = [...readerImagePointers.values()];
  if (points.length >= 2) {
    preview.gestureHadMultiplePointers = true;
    preview.lastTap = null;
    const first = points[0];
    const second = points[1];
    preview.drag = null;
    preview.pinch = {
      distance: Math.max(1, readerImagePointerDistance(first, second)),
      scale: preview.scale,
      center: readerImagePointerCenter(first, second),
    };
  } else {
    preview.drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offsetX: preview.offsetX,
      offsetY: preview.offsetY,
      moved: false,
    };
  }
}

function moveReaderImagePointer(event) {
  if (!state.reader.imagePreview.open || !readerImagePointers.has(event.pointerId)) return;
  event.preventDefault();
  readerImagePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const preview = readerImagePreviewState();
  const points = [...readerImagePointers.values()];
  if (points.length >= 2) {
    const first = points[0];
    const second = points[1];
    const center = readerImagePointerCenter(first, second);
    if (!preview.pinch) {
      preview.pinch = {
        distance: Math.max(1, readerImagePointerDistance(first, second)),
        scale: preview.scale,
        center,
      };
    }
    const nextScale = preview.pinch.scale
      * (readerImagePointerDistance(first, second) / preview.pinch.distance);
    const centerShiftX = center.x - preview.pinch.center.x;
    const centerShiftY = center.y - preview.pinch.center.y;
    if (centerShiftX || centerShiftY) {
      preview.offsetX += centerShiftX;
      preview.offsetY += centerShiftY;
      preview.pinch.center = center;
    }
    setReaderImageScale(nextScale, center.x, center.y);
    return;
  }
  if (!preview.drag || preview.drag.pointerId !== event.pointerId) return;
  if (Math.hypot(event.clientX - preview.drag.x, event.clientY - preview.drag.y) > 6) {
    preview.drag.moved = true;
  }
  if (preview.scale <= READER_IMAGE_MIN_SCALE) return;
  preview.offsetX = preview.drag.offsetX + event.clientX - preview.drag.x;
  preview.offsetY = preview.drag.offsetY + event.clientY - preview.drag.y;
  renderReaderImageTransform();
}

function endReaderImagePointer(event) {
  if (!readerImagePointers.has(event.pointerId)) return;
  const preview = readerImagePreviewState();
  const completedDrag = preview.drag?.pointerId === event.pointerId ? preview.drag : null;
  readerImagePointers.delete(event.pointerId);
  try { dom.readerImageViewport?.releasePointerCapture(event.pointerId); } catch (_) {}
  preview.pinch = null;
  const remaining = [...readerImagePointers.entries()];
  if (remaining.length === 1) {
    const [pointerId, point] = remaining[0];
    preview.drag = {
      pointerId,
      x: point.x,
      y: point.y,
      offsetX: preview.offsetX,
      offsetY: preview.offsetY,
      moved: false,
    };
  } else {
    preview.drag = null;
  }
  if (
    remaining.length === 0
    && event.pointerType !== 'mouse'
    && completedDrag
    && !completedDrag.moved
    && !preview.gestureHadMultiplePointers
  ) {
    const now = Number(event.timeStamp || performance.now());
    const lastTap = preview.lastTap;
    if (
      lastTap
      && now - lastTap.time <= 320
      && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 28
    ) {
      preview.lastTap = null;
      preview.lastDoubleTapAt = performance.now();
      const targetScale = preview.scale > READER_IMAGE_MIN_SCALE ? READER_IMAGE_MIN_SCALE : 2;
      setReaderImageScale(targetScale, event.clientX, event.clientY);
    } else {
      preview.lastTap = { x: event.clientX, y: event.clientY, time: now };
    }
  }
  if (remaining.length === 0) preview.gestureHadMultiplePointers = false;
}

function handleReaderImageWheel(event) {
  if (!state.reader.imagePreview.open) return;
  event.preventDefault();
  const direction = event.deltaY < 0 ? 1 : -1;
  setReaderImageScale(
    state.reader.imagePreview.scale + direction * READER_IMAGE_SCALE_STEP,
    event.clientX,
    event.clientY,
  );
}

function handleReaderImageDoubleClick(event) {
  if (!state.reader.imagePreview.open) return;
  event.preventDefault();
  if (performance.now() - Number(state.reader.imagePreview.lastDoubleTapAt || 0) < 500) {
    state.reader.imagePreview.lastDoubleTapAt = 0;
    return;
  }
  const targetScale = state.reader.imagePreview.scale > READER_IMAGE_MIN_SCALE ? READER_IMAGE_MIN_SCALE : 2;
  setReaderImageScale(targetScale, event.clientX, event.clientY);
}

function moveReaderImageWithKeyboard(deltaX, deltaY) {
  const preview = readerImagePreviewState();
  if (preview.scale <= READER_IMAGE_MIN_SCALE) return;
  preview.offsetX += deltaX;
  preview.offsetY += deltaY;
  renderReaderImageTransform();
}

function normalizeReaderFontSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size)) return 16;
  return Math.max(12, Math.round(size));
}

// Issue #315：行间距三档可调（紧凑 1.6 / 标准 1.9 / 疏朗 2.3），默认标准。
// Issue #460：阅读设置里的滑块可以在 1.2–3.0 之间按 0.05 连续调，底栏按钮仍在三档之间切换。
const READER_LINE_HEIGHT_STEPS = [1.6, 1.9, 2.3];
const READER_LINE_HEIGHT_MIN = 1.2;
const READER_LINE_HEIGHT_MAX = 3;
// Issue #368: whitelist shared with the Rust validator; empty = reader default.
const EPUB_LINE_HEIGHT_VALUES = ['', '1.3', '1.4', '1.5', '1.75', '2'];
// Issue #368 (reopened): paragraph spacing whitelist mirrored in the Rust
// validator; empty = keep the stylesheet's built-in 0.6em spacing.
const EPUB_PARAGRAPH_SPACING_VALUES = ['', '0', '0.2', '0.25', '0.3', '0.5'];
// EPUB 图片兼容模式：空（保留原图，默认）、全部转 JPEG、转 JPEG 并限制最长边 1600 像素。
const EPUB_IMAGE_MODE_VALUES = ['', 'jpeg', 'jpeg_1600'];
// EPUB 分册导出（#340）：空（不分册，默认）、每册最多 N 章、每册约 N MB。取值范围见 epub_split.rs。
const EPUB_SPLIT_VALUES = ['', 'chapters:500', 'chapters:1000', 'chapters:2000', 'size:30', 'size:50', 'size:100'];
// Issue #369: reader toolbar option sizes.
const READER_OPTION_SIZES = ['small', 'medium', 'large'];

function normalizeReaderLineHeight(value) {
  const raw = value === null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(raw)) return READER_LINE_HEIGHT_STEPS[1];
  const clamped = Math.min(READER_LINE_HEIGHT_MAX, Math.max(READER_LINE_HEIGHT_MIN, raw));
  return Math.round(clamped * 20) / 20;
}

function setReaderLineHeight(value) {
  const height = normalizeReaderLineHeight(value);
  if (height === state.reader.lineHeight) return height;
  state.reader.lineHeight = height;
  try { localStorage.setItem(READER_LINE_HEIGHT_STORAGE_KEY, String(height)); } catch (_) {}
  applyReaderLineHeight();
  fitAllReaderInlineImages();
  return height;
}

function readReaderFontSize() {
  try {
    const saved = localStorage.getItem(READER_FONT_SIZE_STORAGE_KEY);
    if (saved !== null) state.reader.fontSize = normalizeReaderFontSize(saved);
  } catch (_) {}
  try {
    const savedLineHeight = localStorage.getItem(READER_LINE_HEIGHT_STORAGE_KEY);
    if (savedLineHeight !== null) state.reader.lineHeight = normalizeReaderLineHeight(savedLineHeight);
  } catch (_) {}
  try {
    state.reader.contentWidth = normalizeReaderContentWidth(localStorage.getItem(READER_WIDTH_STORAGE_KEY));
  } catch (_) {}
}

function readReaderPageMode() {
  try {
    state.reader.pageMode = localStorage.getItem(READER_PAGE_MODE_STORAGE_KEY) === 'paged' ? 'paged' : 'scroll';
    state.reader.spreadEnabled = localStorage.getItem(READER_SPREAD_STORAGE_KEY) === 'true';
  } catch (_) {
    state.reader.pageMode = 'scroll';
    state.reader.spreadEnabled = false;
  }
}

function saveReaderPageMode() {
  try { localStorage.setItem(READER_PAGE_MODE_STORAGE_KEY, state.reader.pageMode === 'paged' ? 'paged' : 'scroll'); } catch (_) {}
}

function changeReaderFontSize(delta) {
  pauseReaderAuto();
  state.reader.fontSize = normalizeReaderFontSize(Number(state.reader.fontSize || 16) + delta);
  try { localStorage.setItem(READER_FONT_SIZE_STORAGE_KEY, String(state.reader.fontSize)); } catch (_) {}
  applyReaderFontSize();
  fitAllReaderInlineImages();
}

function cycleReaderLineHeight() {
  pauseReaderAuto();
  const current = normalizeReaderLineHeight(state.reader.lineHeight);
  // 滑块调到三档之间时，按钮切到比当前大的下一档，超过疏朗就回到紧凑。
  const next = READER_LINE_HEIGHT_STEPS.find((step) => step > current + 1e-9) ?? READER_LINE_HEIGHT_STEPS[0];
  state.reader.lineHeight = next;
  try { localStorage.setItem(READER_LINE_HEIGHT_STORAGE_KEY, String(next)); } catch (_) {}
  applyReaderLineHeight();
  fitAllReaderInlineImages();
  showToast(lineHeightLabel(next), 'info');
}

function readerPageHeight() {
  const content = dom.readerContent;
  if (!content) return 1;
  const style = getComputedStyle(content);
  const padTop = parseFloat(style.paddingTop) || 0;
  const padBottom = parseFloat(style.paddingBottom) || 0;
  return Math.max(1, Math.floor(content.clientHeight - padTop - padBottom) || 1);
}

// 【Issue #397】翻页模式改成按「整行」翻。
//
// 以前每次翻页都是 scrollTop += clientHeight：页边界正好落在一行的中间，
// 于是上一页最后一行被切掉一半，下一页开头又是上一行的尾巴——手机上看到的
// 就是「第一行被吞、最后一行只显示一半」，而且和状态栏/工具栏叠在一起。
//
// 现在的做法：先把这一章每个行盒（含图片）的位置量出来，翻页时直接跳到下一行
// 真正的起点；一屏只装能完整放下的行，底部剩下的空白当作页边距。宁可少放一行，
// 也不切字。行盒是按真实排版量出来的，所以行距、段间距、字号怎么调都不会错位。
function readerPagedPadding() {
  const content = dom.readerContent;
  if (!content) return { top: 0, bottom: 0 };
  const style = getComputedStyle(content);
  return {
    top: parseFloat(style.paddingTop) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
  };
}

// 量出这一章所有「行盒」（正文每一行、插图每一张图）的位置，单位是滚动内容坐标。
// 只在排版真的变了的时候才重新量：字号、行距、窗口尺寸、图片加载都会影响结果。
let readerLineBoxCache = { key: '', boxes: [] };

function readerLineBoxes() {
  const content = dom.readerContent;
  const host = dom.readerContentInner;
  if (!content || !host || typeof document.createTreeWalker !== 'function') return [];
  // 换算成「滚动内容坐标系」：contentY = 视口 y - 内容原点。
  const origin = content.getBoundingClientRect().top - content.scrollTop;
  const boxes = [];
  const seen = new Set();
  const push = (top, bottom) => {
    if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom - top < 1) return;
    const key = `${Math.round(top)}:${Math.round(bottom)}`;
    if (seen.has(key)) return;
    seen.add(key);
    boxes.push({ top, bottom });
  };
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.nodeValue && node.nodeValue.trim()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width >= 1) push(rect.top - origin, rect.bottom - origin);
      }
    }
    node = walker.nextNode();
  }
  for (const image of host.querySelectorAll('img')) {
    const rect = image.getBoundingClientRect();
    push(rect.top - origin, rect.bottom - origin);
  }
  boxes.sort((left, right) => left.top - right.top || left.bottom - right.bottom);
  return boxes;
}

function readerCachedLineBoxes() {
  const content = dom.readerContent;
  const host = dom.readerContentInner;
  if (!content || !host) return [];
  const key = [
    content.clientHeight,
    content.clientWidth,
    // 末页垫高（见 syncReaderPagedTail）只改变 scrollHeight，不移动任何行盒，不算进缓存键。
    content.scrollHeight - readerPagedTailHeight(),
    host.childElementCount,
    state.reader.lineHeight,
    state.reader.fontSize,
    state.reader.currentIndex,
    // 段间距、字距、边距等排版项（reader_prefs.js）改了也要重量行盒。
    globalThis.ReaderExtras?.layoutRevision || 0,
    // Issue #409：上下内边距（导航栏、信息栏留白）和字体变了，行盒也要重量。
    // 字体晚到（document.fonts 加载完）时行距不变、scrollHeight 也不变，
    // 但文字盒的上下沿会移动，旧缓存会让遮罩压到最后一行的字脚。
    readerPagedLayoutSignature(),
    readerFontRevision,
  ].join('|');
  if (readerLineBoxCache.key === key) return readerLineBoxCache.boxes;
  const boxes = readerLineBoxes();
  readerLineBoxCache = { key, boxes };
  return boxes;
}

// 从第 index 行开一页，下一页的第一行是第几行（整页只排整行，放不下的那行留到下一页）。
function readerPagedNextLineIndex(boxes, index, limit) {
  let lastFull = index - 1;
  for (let cursor = index; cursor < boxes.length; cursor += 1) {
    if (boxes[cursor].bottom <= limit + 0.5) lastFull = cursor;
    else if (boxes[cursor].top > limit) break;
  }
  return lastFull + 1;
}

// 把整章的翻页位置算成一条链：第一页从第一行开始，下一页从上一页放不下的那一行开始。
// 翻页只在这条链上走，所以前进和后退严格对称——来回翻不会漏行，也不会越翻越偏。
function readerPagedLineStarts(boxes, pageHeight) {
  const starts = [0];
  let index = 0;
  while (index < boxes.length) {
    const next = readerPagedNextLineIndex(boxes, index, boxes[index].top + pageHeight);
    if (next <= index || next >= boxes.length) break;
    starts.push(next);
    index = next;
  }
  return starts;
}

// 当前停在第几页：取最靠下、但仍在视野上沿之上的那一页。
function readerPagedPageIndex(boxes, starts, viewTop) {
  let page = 0;
  for (let cursor = 0; cursor < starts.length; cursor += 1) {
    if (boxes[starts[cursor]].top <= viewTop + 1) page = cursor;
    else break;
  }
  return page;
}

function readerPagedScrollTopForLine(boxes, lineIndex) {
  return Math.max(0, boxes[lineIndex].top - readerPagedPadding().top);
}

// 从当前位置再翻一页应该停在哪个 scrollTop；null = 这一章已经翻到头/到顶。
function readerPagedTargetScrollTop(direction) {
  const content = dom.readerContent;
  if (!content) return null;
  const boxes = readerCachedLineBoxes();
  if (!boxes.length) return null;
  const viewTop = Number(content.scrollTop || 0) + readerPagedPadding().top;
  const starts = readerPagedLineStarts(boxes, readerPageHeight());
  const page = readerPagedPageIndex(boxes, starts, viewTop);
  const target = page + (direction > 0 ? 1 : -1);
  if (target < 0 || target >= starts.length) return null;
  return readerPagedScrollTopForLine(boxes, starts[target]);
}

// 把当前滚动位置对齐到某一页的开头。换模式/换章/调字号/改窗口之后都要叫一次，
// 否则第一页可能从半行开始；对齐到整页后，翻页时被页底遮住的那半行正好是下一页的第一行。
function snapReaderPagedScroll() {
  if (state.reader.pageMode !== 'paged' || readerSpreadActive()) return;
  const content = dom.readerContent;
  if (!content) return;
  const boxes = readerCachedLineBoxes();
  if (!boxes.length) return;
  const viewTop = Number(content.scrollTop || 0) + readerPagedPadding().top;
  const starts = readerPagedLineStarts(boxes, readerPageHeight());
  syncReaderPagedTail(boxes, starts);
  const target = readerPagedScrollTopForLine(boxes, starts[readerPagedPageIndex(boxes, starts, viewTop)]);
  if (Math.abs(target - Number(content.scrollTop || 0)) > 0.5) {
    content.scrollTop = target;
    state.reader.autoScrollTarget = content.scrollTop;
  }
  syncReaderPagedGuard();
}

// 【Issue #397】页底遮罩。
//
// 纯滚动翻页没法保证每页最后一行刚好落在屏幕底边：算法只能让这一页"不切字"地
// 排到某一行为止，剩下的半行仍然会从屏幕底下冒出来。所以补一块和页面背景同色的
// 遮罩，把这一页最后一整行下面的内容挡住——视觉上就是干净的页边距，被挡掉的
// 那半行会变成下一页的第一行。遮罩高度每页现算：从"最后一整行的行底"到"正文
// 区域底边"的距离。
let readerPageGuardElement = null;
let readerPageTopGuardElement = null;
let readerPageTailElement = null;
let readerPageGuardFrame = 0;

function readerPageGuardRef() {
  const host = dom.readerContent?.parentElement;
  if (!host) return null;
  if (readerPageGuardElement && readerPageGuardElement.parentElement === host) return readerPageGuardElement;
  const guard = document.createElement('div');
  guard.className = 'reader-page-guard';
  guard.setAttribute('aria-hidden', 'true');
  host.appendChild(guard);
  readerPageGuardElement = guard;
  return guard;
}

// 【Issue #405】页顶遮罩。
//
// 翻页时把这一页第一行对齐到「上边距下沿」，可上边距这 32px（加状态栏安全区）
// 是滚动容器的 padding，只在第一页顶上才是空白；从第二页起，这一条里显示的是
// 上一页最后一两行的下半截——行距越小、段落越长（本地 TXT 尤其常见），露得越多，
// 看起来就是「页顶的字被截断」。Android 上应用内状态条还会再压住这一条的上半部分，
// 只剩一道被切开的字脚。做法和页底遮罩对称：把这一页第一行以上的内容全部盖住。
function readerPageTopGuardRef() {
  const host = dom.readerContent?.parentElement;
  if (!host) return null;
  if (readerPageTopGuardElement && readerPageTopGuardElement.parentElement === host) return readerPageTopGuardElement;
  const guard = document.createElement('div');
  guard.className = 'reader-page-guard reader-page-guard-top';
  guard.setAttribute('aria-hidden', 'true');
  host.appendChild(guard);
  readerPageTopGuardElement = guard;
  return guard;
}

// 【Issue #405】末页垫高。
//
// 一章最后一页通常排不满：要把它的第一行对齐到上边距，需要的 scrollTop 比
// 「scrollHeight - clientHeight」还大，浏览器只能停在最大值，于是末页的第一行
// 落在页面中间，上一页的最后几行（连同被切开的半行）又露在它上面。这里在正文
// 后面补一段刚好够用的空白，让末页也能像其他页一样对齐；只在翻页模式下有高度，
// 滚动模式恒为 0。垫高量精确算出：末页对齐时 scrollTop 正好等于新的最大值，
// 所以「已到本章末尾 → 下一章」的判断和阅读进度都不受影响。
function readerPageTailRef() {
  const content = dom.readerContent;
  if (!content) return null;
  if (readerPageTailElement && readerPageTailElement.parentElement === content) return readerPageTailElement;
  const tail = document.createElement('div');
  tail.className = 'reader-page-tail';
  tail.setAttribute('aria-hidden', 'true');
  content.appendChild(tail);
  readerPageTailElement = tail;
  return tail;
}

function readerPagedTailHeight() {
  const tail = readerPageTailElement;
  if (!tail || tail.parentElement !== dom.readerContent) return 0;
  return parseFloat(tail.style.height) || 0;
}

function setReaderPagedTailHeight(height) {
  const next = Math.max(0, Math.ceil(Number(height) || 0));
  if (next === Math.round(readerPagedTailHeight())) return;
  const tail = next > 0 ? readerPageTailRef() : readerPageTailElement;
  if (!tail) return;
  tail.style.height = `${next}px`;
}

function syncReaderPagedTail(boxes, starts) {
  const content = dom.readerContent;
  const paged = state.reader.pageMode === 'paged' && state.reader.open;
  // 只有一页的章节没有「末页对不齐」的问题，不垫。
  if (!content || !paged || !boxes?.length || !(starts?.length > 1)) {
    setReaderPagedTailHeight(0);
    return;
  }
  const lastPageTop = readerPagedScrollTopForLine(boxes, starts[starts.length - 1]);
  const naturalMax = Math.max(0, content.scrollHeight - readerPagedTailHeight() - content.clientHeight);
  setReaderPagedTailHeight(lastPageTop - naturalMax);
}

function hideReaderPageGuards() {
  if (readerPageGuardElement) readerPageGuardElement.style.display = 'none';
  if (readerPageTopGuardElement) readerPageTopGuardElement.style.display = 'none';
}

// 页顶遮罩的下沿：这一页第一行之上的所有行盒都要盖住。取「上一行行底」和
// 「本页第一行行顶」的中点，两边各留一点余量；两者重叠（极小行距）时让本页
// 第一行完整露出。返回内容坐标；null 表示上面没有可见的内容，不用遮。
function readerPagedTopCoverEdge(boxes, startIndex, scrollTop) {
  if (!(startIndex > 0) || startIndex >= boxes.length) return null;
  const startTop = boxes[startIndex].top;
  let prevBottom = -Infinity;
  for (let cursor = 0; cursor < startIndex; cursor += 1) {
    prevBottom = Math.max(prevBottom, boxes[cursor].bottom);
  }
  if (!(prevBottom > scrollTop)) return null;
  return prevBottom < startTop ? (prevBottom + startTop) / 2 : startTop;
}

function syncReaderPagedGuard() {
  const content = dom.readerContent;
  if (readerSpreadActive()) { setReaderPagedTailHeight(0); hideReaderPageGuards(); return; }
  const guard = readerPageGuardRef();
  if (!content || !guard) return;
  const paged = state.reader.pageMode === 'paged' && state.reader.open;
  const boxes = paged ? readerCachedLineBoxes() : [];
  if (!boxes.length) {
    setReaderPagedTailHeight(0);
    hideReaderPageGuards();
    return;
  }
  const padding = readerPagedPadding();
  const starts = readerPagedLineStarts(boxes, readerPageHeight());
  syncReaderPagedTail(boxes, starts);
  const scrollTop = Number(content.scrollTop || 0);
  const rect = content.getBoundingClientRect();
  const hostRect = content.parentElement.getBoundingClientRect();
  const background = getComputedStyle(content).backgroundColor;
  const placeGuard = (element, height) => {
    element.style.background = background;
    element.style.left = `${Math.round(rect.left - hostRect.left)}px`;
    // 用 clientWidth（不含滚动条），别把右侧滚动条一起盖住。
    element.style.width = `${Math.round(content.clientWidth)}px`;
    element.style.height = `${height}px`;
    // 背景图对齐（见 components.css 的 .reader-page-guard::before）：伪元素与正文
    // 可视区等高；页顶遮罩贴可视区顶边，页底遮罩贴底边，所以页底那块要上移
    // (可视区高 - 遮罩高)。
    const boxHeight = Math.round(Number(content.clientHeight || 0) * 100) / 100;
    const isTop = String(element.className || '').includes('reader-page-guard-top');
    element.style.setProperty?.('--reader-guard-box-h', `${boxHeight}px`);
    element.style.setProperty?.('--reader-guard-shift', `${isTop ? 0 : Math.round((height - boxHeight) * 100) / 100}px`);
    element.style.display = 'block';
  };

  const topGuard = readerPageTopGuardRef();
  if (topGuard) {
    const page = readerPagedPageIndex(boxes, starts, scrollTop + padding.top);
    const edge = readerPagedTopCoverEdge(boxes, starts[page], scrollTop);
    const topCover = edge === null ? 0 : Math.round((edge - scrollTop) * 100) / 100;
    if (topCover > 1 && topCover < content.clientHeight) {
      topGuard.style.top = `${Math.round((rect.top - hostRect.top) * 100) / 100}px`;
      placeGuard(topGuard, topCover);
    } else {
      topGuard.style.display = 'none';
    }
  }

  const readingBottom = scrollTop + content.clientHeight - padding.bottom;
  let lastFull = null;
  for (const box of boxes) {
    if (box.bottom <= readingBottom + 0.5) {
      if (box.bottom > scrollTop) lastFull = box;
    } else if (box.top > readingBottom) {
      break;
    }
  }
  if (!lastFull) {
    guard.style.display = 'none';
    return;
  }
  // 下一行：第一个完全在最后一整行下面的行盒（行盒按 top 排好序）。
  const nextBox = boxes.find((box) => box.top >= lastFull.bottom) || null;
  const coverTop = readerPagedGuardTop(lastFull, nextBox, readingBottom);
  // 用精确值（不要向上取整），见 readerPagedGuardTop。
  const cover = Math.round((content.clientHeight - (coverTop - scrollTop)) * 100) / 100;
  if (cover <= 1) {
    guard.style.display = 'none';
    return;
  }
  placeGuard(guard, cover);
}

// Issue #409：页底遮罩的顶边不能正好压在最后一整行的文字盒底上。
// 文字盒是按主字体的上下沿量的，中文字常用回退字体渲染，字脚（。，」等）
// 会比文字盒低 1～4px，压在盒底上就会把最后一行的字脚切掉（Windows 和
// Android 都能看到）。所以遮罩从这一行和下一行之间的空隙中点开始：
// 下面那行的头顶照样盖住，最后一行的字脚有半个行距的余量。
// 没有下一行（章末）时留出 0.25 个字号，但不越过可读区的底边。
function readerPagedGuardTop(lastFull, nextBox, readingBottom) {
  if (!lastFull) return readingBottom;
  if (nextBox && nextBox.top > lastFull.bottom) {
    return (lastFull.bottom + nextBox.top) / 2;
  }
  const slack = Math.max(0, Number(state.reader.fontSize) || 18) * 0.25;
  return Math.max(lastFull.bottom, Math.min(lastFull.bottom + slack, readingBottom));
}

let readerFontRevision = 0;

function readerPagedLayoutSignature() {
  const content = dom.readerContent;
  const host = dom.readerContentInner;
  if (!content || !host || typeof getComputedStyle !== 'function') return '';
  try {
    const box = getComputedStyle(content);
    const text = getComputedStyle(host);
    return [box.paddingTop, box.paddingBottom, text.fontFamily, text.letterSpacing, text.fontWeight].join(',');
  } catch (_) {
    return '';
  }
}

if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
  document.fonts.addEventListener('loadingdone', () => {
    readerFontRevision += 1;
    if (state.reader?.open && state.reader.pageMode === 'paged') scheduleReaderPagedSnap();
  });
}

function scheduleReaderGuardSync() {
  if (readerPageGuardFrame) return;
  readerPageGuardFrame = window.requestAnimationFrame(() => {
    readerPageGuardFrame = 0;
    syncReaderPagedGuard();
  });
}

// 滚动模式的键盘：方向键上下 / 空格 / PageUp / PageDown 按约一屏滚动
// （留一点重叠，免得读丢一行），已经在底/顶时再按才跨章；Home / End
// 跳到本章开头和结尾。翻页模式不走这里（#315、#382 的行为保持不变）。
const READER_SCROLL_KEY_STEP_RATIO = 0.88;

// 按键 → 动作；返回 null 表示不归滚动模式的这套逻辑管，交给原有分支。
function readerScrollKeyAction(event) {
  const key = event?.key;
  if (key === 'ArrowDown' || key === 'PageDown') return 'down';
  if (key === ' ' || key === 'Spacebar') return event.shiftKey ? 'up' : 'down';
  if (key === 'ArrowUp' || key === 'PageUp') return 'up';
  if (key === 'Home') return 'home';
  if (key === 'End') return 'end';
  return null;
}

// 纯计算：根据当前滚动位置给出滚动目标，或「去下一章 / 上一章」。
// chapterStart / chapterEnd 是本章开头、结尾对应的 scrollTop（连续滚动时
// 正文里可能接着好几章；单章时就是 0 和 maximum）。
function readerScrollKeyPlan(action, metrics = {}) {
  const maximum = Math.max(0, Number(metrics.maximum) || 0);
  const current = Math.min(maximum, Math.max(0, Number(metrics.scrollTop) || 0));
  const step = Math.max(1, Number(metrics.step) || 1);
  const clamp = (value) => Math.min(maximum, Math.max(0, Math.round(Number(value) || 0)));
  if (action === 'down') {
    if (current >= maximum - 1) return { type: 'next' };
    return { type: 'scroll', top: clamp(current + step) };
  }
  if (action === 'up') {
    if (current <= 1) return { type: 'previous' };
    return { type: 'scroll', top: clamp(current - step) };
  }
  if (action === 'home') return { type: 'scroll', top: clamp(metrics.chapterStart ?? 0) };
  if (action === 'end') return { type: 'scroll', top: clamp(metrics.chapterEnd ?? maximum) };
  return null;
}

function readerScrollKeyStep() {
  return Math.max(1, Math.round(readerPageHeight() * READER_SCROLL_KEY_STEP_RATIO));
}

// 当前章在滚动容器里的首尾位置。连续滚动时按章节 section 算，
// 第一节从 0 开始，最后一节到底（包含容器的下内边距）。
function readerScrollChapterBounds(content) {
  const maximum = Math.max(0, content.scrollHeight - content.clientHeight);
  const section = readerChapterSectionByIndex(state.reader.currentIndex);
  if (!section) return { chapterStart: 0, chapterEnd: maximum };
  const isFirst = !section.previousElementSibling?.matches?.('.reader-chapter-section');
  const isLast = !section.nextElementSibling?.matches?.('.reader-chapter-section');
  const rect = section.getBoundingClientRect();
  const offset = Number(content.scrollTop || 0) - content.getBoundingClientRect().top;
  const chapterStart = isFirst ? 0 : Math.min(maximum, Math.max(0, rect.top + offset));
  const chapterEnd = isLast
    ? maximum
    : Math.min(maximum, Math.max(chapterStart, rect.bottom + offset - content.clientHeight));
  return { chapterStart, chapterEnd };
}

// 滚动模式下「再往下」：连续滚动时下一章正在接到末尾就等它出现，
// 不重置整段正文；否则走和「下一章」按钮一样的逻辑（末章会先刷新目录）。
function enterNextReaderChapterFromScroll() {
  if (state.reader.continuousScroll && state.reader.autoStreamLastIndex >= 0) {
    if (state.reader.autoStreamLoadingIndex >= 0) return;
    const nextIndex = state.reader.autoStreamLastIndex + 1;
    if (nextIndex < state.reader.chapters.length) {
      if (nextIndex !== state.reader.autoStreamFailedIndex) {
        ensureReaderAutoStreamAhead();
        if (state.reader.autoStreamLoadingIndex >= 0) return;
      }
      noteReaderNavigation(loadReaderChapter(nextIndex));
      return;
    }
  }
  noteReaderNavigation(readNextReaderChapter());
}

// 滚动模式下「再往上」：回到正文最前面那一章的上一章，并定位到它的末尾。
function enterPreviousReaderChapterFromScroll() {
  const first = dom.readerContentInner?.querySelector?.('.reader-chapter-section');
  const firstIndex = Number(first?.dataset?.chapterIndex);
  const index = (Number.isInteger(firstIndex) ? firstIndex : state.reader.currentIndex) - 1;
  if (index < 0 || index >= state.reader.chapters.length) return;
  noteReaderNavigation(loadReaderChapter(index, state.reader.sessionId, {
    chapter_id: String(state.reader.chapters[index]?.item_id || ''),
    read_progress: 1,
    paragraph_index: null,
    paragraph_fraction: 0,
  }));
}

function scrollReaderByKey(action) {
  const content = dom.readerContent;
  if (!content) return;
  // 和按键跳章、翻页一样：自动阅读运行中按这些键就停下来。
  pauseReaderAuto();
  const plan = readerScrollKeyPlan(action, {
    scrollTop: content.scrollTop,
    maximum: content.scrollHeight - content.clientHeight,
    step: readerScrollKeyStep(),
    ...((action === 'home' || action === 'end') ? readerScrollChapterBounds(content) : {}),
  });
  if (!plan) return;
  if (plan.type === 'next') {
    enterNextReaderChapterFromScroll();
    return;
  }
  if (plan.type === 'previous') {
    enterPreviousReaderChapterFromScroll();
    return;
  }
  content.scrollTop = plan.top;
  state.reader.autoScrollTarget = Number(content.scrollTop || 0);
  noteReaderNavigation();
}

// Issue #467：用户自己翻页、换章以后告诉听书，听书开着「自动跟随翻页」时从新的一页接着读。
// 听书自己跟着朗读翻页时传 source: 'listen'，不通知，免得把自己翻的页当成用户翻的。
// 跨章要等新的一章渲染完、位置恢复好再通知，pending 就是那次加载。
function noteReaderNavigation(pending = null, options = {}) {
  if (options?.source === 'listen') return;
  const notify = () => {
    try { window.FanqieListen?.onReaderNavigated?.(); } catch (_) { /* 听书模块没加载 */ }
  };
  if (pending && typeof pending.then === 'function') pending.then(notify, () => {});
  else notify();
}

// 翻页：到底/到顶才跨章；滚动模式保持原来的按屏滚动行为。
function turnReaderPage(direction, options = {}) {
  if (!dom.readerContent) return;
  pauseReaderAuto();
  const content = dom.readerContent;
  const paged = state.reader.pageMode === 'paged';
  if (readerSpreadActive()) {
    const maximum = Math.max(0, content.scrollWidth - content.clientWidth), current = Number(content.scrollLeft || 0);
    if (direction > 0 && current >= maximum - 1) { noteReaderNavigation(readNextReaderChapter(), options); return; }
    if (direction < 0 && current <= 1) {
      const previous = state.reader.currentIndex - 1;
      if (previous >= 0) {
        const prior = state.reader.chapters[previous];
        noteReaderNavigation(loadReaderChapter(previous, state.reader.sessionId, {
          chapter_id: String(prior?.item_id || ''), read_progress: 1, paragraph_index: null, paragraph_fraction: 0,
        }), options);
      }
      return;
    }
    content.scrollLeft = snapReaderSpreadScrollLeft(content, current + (direction > 0 ? 1 : -1) * content.clientWidth);
    state.reader.autoScrollTarget = 0;
    globalThis.ReaderExtras?.animatePageTurn?.(direction);
    noteReaderNavigation(null, options);
    return;
  }
  // 先把末页垫高补上，否则最大滚动位置不够，末页对不齐（Issue #405）。
  if (paged) {
    const boxes = readerCachedLineBoxes();
    syncReaderPagedTail(boxes, boxes.length ? readerPagedLineStarts(boxes, readerPageHeight()) : []);
  }
  const max = Math.max(0, content.scrollHeight - content.clientHeight);
  const current = Number(content.scrollTop || 0);
  if (direction > 0 && current >= max - 1) {
    noteReaderNavigation(readNextReaderChapter(), options);
    return;
  }
  if (direction < 0 && current <= 1) {
    if (state.reader.currentIndex > 0) noteReaderNavigation(loadReaderChapter(state.reader.currentIndex - 1), options);
    return;
  }
  const target = paged
    ? readerPagedTargetScrollTop(direction > 0 ? 1 : -1)
    : (direction > 0 ? Math.min(max, current + readerPageHeight()) : Math.max(0, current - readerPageHeight()));
  if (target === null) {
    if (direction > 0) {
      noteReaderNavigation(readNextReaderChapter(), options);
    } else {
      content.scrollTop = 0;
      state.reader.autoScrollTarget = 0;
      noteReaderNavigation(null, options);
    }
    syncReaderPagedGuard();
    return;
  }
  content.scrollTop = Math.max(0, Math.min(max, target));
  state.reader.autoScrollTarget = content.scrollTop;
  syncReaderPagedGuard();
  if (paged) globalThis.ReaderExtras?.animatePageTurn?.(direction);
  noteReaderNavigation(null, options);
}

function syncReaderPageMode() {
  const paged = state.reader.pageMode === 'paged';
  document.body.classList.toggle('reader-paged', paged);
  syncReaderSpreadMode();
  if (dom.readerPageModeButton) {
    dom.readerPageModeButton.textContent = translateUiText(paged ? '滚动' : '翻页');
    dom.readerPageModeButton.setAttribute('aria-pressed', paged ? 'true' : 'false');
    dom.readerPageModeButton.title = translateUiText(paged ? '切换为滚动模式' : '切换为翻页模式');
  }
  // 从滚动切到翻页时，当前位置多半停在一行中间：先对齐到行首（Issue #397）。
  if (paged) scheduleReaderPagedSnap();
  scheduleReaderGuardSync();
}

function toggleReaderPageMode() {
  state.reader.pageMode = state.reader.pageMode === 'paged' ? 'scroll' : 'paged';
  saveReaderPageMode();
  syncReaderPageMode();
  showToast(translateUiText(state.reader.pageMode === 'paged' ? '已切换为翻页模式' : '已切换为滚动模式'), 'info');
}

let readerAppThemeSyncApplied = false;

function applyReaderTheme() {
  const model = window.ReaderThemes;
  const theme = model.normalizeSettings(state.settingsForm);
  state.reader.theme = theme.reader_theme;
  // Color/background changes do not replace chapter DOM, change geometry, or
  // touch paragraph anchors, scrollTop, continuous-scroll entries or font size.
  for (const overlay of [dom.readerOverlay, dom.paragraphCommentsOverlay, dom.readerThemeOverlay]) {
    model.applyTo(overlay, theme);
  }
  // 跟随阅读配色时，界面令牌同时写到 html 和 body：Windows 外壳、强调色预设在 body 上
  // 重新声明了一整套 --m3-*，只写 html 会被 body 上的值盖住，界面一半跟随一半不跟随。
  if (theme.reader_sync_app_theme) {
    model.applyUiTo(document.documentElement, theme);
    if (document.body?.style) model.applyUiTo(document.body, theme);
    readerAppThemeSyncApplied = true;
  } else if (readerAppThemeSyncApplied) {
    model.applyUiTo(document.documentElement, model.DEFAULT_SETTINGS);
    if (document.body?.style) model.applyUiTo(document.body, model.DEFAULT_SETTINGS);
    readerAppThemeSyncApplied = false;
  }
  if (dom.themeToggle) {
    const unified = theme.reader_sync_app_theme && theme.reader_theme !== 'default';
    if (unified) {
      dom.themeToggle.title = translateUiText('调整统一配色');
      dom.themeToggle.setAttribute('aria-label', dom.themeToggle.title);
    } else {
      // 内联三态提示（不引用外部函数），保持切片测试自包含；
      // mock document 无 getAttribute 时回退旧文案。
      let hint = '切换主题';
      try {
        const current = document.documentElement.getAttribute('data-theme') === 'classic'
          ? 'classic'
          : document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        hint = current === 'classic'
          ? '切换主题（当前经典，下一个：深色）'
          : current === 'light' ? '切换主题（当前浅色，下一个：经典）' : '切换主题（当前深色，下一个：浅色）';
      } catch (_) {}
      hint = translateUiText(hint);
      dom.themeToggle.title = hint;
      dom.themeToggle.setAttribute('aria-label', hint);
    }
  }
  if (typeof renderReaderSyncAppearanceHint === 'function') renderReaderSyncAppearanceHint();
  renderReaderThemePanel();
}

function cancelReaderBackgroundRead() {
  state.readerThemePanel.imageRequestId += 1;
  state.readerThemePanel.imageBusy = false;
  state.readerThemePanel.imageError = '';
  if (dom.readerBackgroundFile) dom.readerBackgroundFile.value = '';
}

let pendingReaderColorValues = null;
let readerColorUpdateTimer = 0;
function flushReaderColorInput() {
  if (readerColorUpdateTimer) window.clearTimeout(readerColorUpdateTimer);
  readerColorUpdateTimer = 0;
  const values = pendingReaderColorValues;
  pendingReaderColorValues = null;
  if (!values) return;
  updateReaderThemePreferences(values, 500);
}

function queueReaderColorInput(values) {
  pendingReaderColorValues = { ...(pendingReaderColorValues || {}), ...values };
  if (readerColorUpdateTimer) return;
  readerColorUpdateTimer = window.setTimeout(flushReaderColorInput, 40);
}

function updateReaderThemePreferences(values, delayMs = 0) {
  if (!state.settingsLoaded) return;
  cancelReaderBackgroundRead();
  if (state.reader.open) pauseReaderAuto();
  updateSettingsPreferences(window.ReaderThemes.normalizeSettings({ ...state.settingsForm, ...values }), delayMs);
  renderReaderThemePanel();
}

// 显示模式变了（OLED / 墨水屏开关），面板开着就重画，让“暂不显示”的说明跟着变。
// reader_ui.js 比 app.js 晚加载，所以第一次打开面板时才订阅。
let readerThemePanelWatchesDisplayMode = false;
function watchDisplayModeForReaderThemePanel() {
  if (readerThemePanelWatchesDisplayMode || !window.ReaderExtras?.onChange) return;
  readerThemePanelWatchesDisplayMode = true;
  window.ReaderExtras.onChange(() => {
    if (state.readerThemePanel.open) renderReaderThemePanel();
  });
}

function openReaderThemePanel() {
  if (!state.settingsLoaded || !dom.readerThemeOverlay || state.readerThemePanel.open) return;
  state.readerThemePanel.returnFocus = document.activeElement;
  state.readerThemePanel.open = true;
  watchDisplayModeForReaderThemePanel();
  cancelReaderBackgroundRead();
  if (state.reader.open) pauseReaderAuto();
  dom.readerThemeOverlay.classList.remove('hidden');
  dom.readerThemeOverlay.setAttribute('aria-hidden', 'false');
  syncDialogOpenState();
  renderReaderThemePanel();
  renderSettingsSaveStatus();
  try { dom.readerThemeCloseButton?.focus({ preventScroll: true }); } catch (_) {}
}

function closeReaderThemePanel(options = {}) {
  if (!state.readerThemePanel.open) return;
  const returnFocus = state.readerThemePanel.returnFocus;
  state.readerThemePanel.open = false;
  state.readerThemePanel.returnFocus = null;
  cancelReaderBackgroundRead();
  dom.readerThemeOverlay?.classList.add('hidden');
  dom.readerThemeOverlay?.setAttribute('aria-hidden', 'true');
  syncDialogOpenState();
  renderReaderThemePanel();
  // An input event can be queued for the next paint; closing the panel must
  // commit it before flushing the debounced settings save.
  flushReaderColorInput();
  flushSettingsAutosave();
  if (options.restoreFocus !== false) restoreDialogFocus(returnFocus);
}

function renderReaderThemePanel() {
  const model = window.ReaderThemes;
  const panel = state.readerThemePanel;
  const theme = model.normalizeSettings(state.settingsForm);
  for (const button of [dom.settingsReaderThemeButton, dom.readerThemeSettingsButton]) {
    if (!button) continue;
    button.disabled = !state.settingsLoaded;
    button.setAttribute('aria-expanded', panel.open ? 'true' : 'false');
  }
  if (!panel.open) return;
  const presetMarkupChanged = setHtmlIfChanged(dom.readerThemePresets, 'readerThemePresets', model.PRESETS.map((preset) =>
    `<button class="reader-theme-choice" type="button" data-reader-preset="${preset.id}" aria-pressed="false">${escapeHtml(translateUiText(preset.label))}</button>`).join(''));
  const presetSyncState = theme.reader_sync_app_theme ? 'sync' : 'local';
  const refreshAllPresetSwatches = presetMarkupChanged || panel.presetSyncState !== presetSyncState;
  for (const button of dom.readerThemePresets?.querySelectorAll('[data-reader-preset]') || []) {
    const id = button.dataset.readerPreset;
    // The custom swatch follows edits; fixed presets only need a costly palette repaint
    // when first rendered or when shell synchronization changes.
    if (refreshAllPresetSwatches || id === 'custom') {
      model.applyTo(button, { ...theme, reader_theme: id, reader_background_image: '' });
    }
    button.setAttribute('aria-pressed', id === theme.reader_theme ? 'true' : 'false');
    button.disabled = !state.settingsLoaded;
  }
  panel.presetSyncState = presetSyncState;
  model.applyTo(dom.readerThemePreview, theme);
  for (const [input, output, value] of [
    [dom.readerTextColor, dom.readerTextColorValue, theme.reader_text_color],
    [dom.readerBackgroundColor, dom.readerBackgroundColorValue, theme.reader_background_color],
  ]) {
    setInputValueIfChanged(input, value);
    if (input) input.disabled = !state.settingsLoaded;
    if (output) output.textContent = value;
  }
  for (const control of [dom.readerTextEyedropperButton, dom.readerBackgroundEyedropperButton]) {
    if (control) control.disabled = !state.settingsLoaded || panel.eyedropperBusy === true;
  }
  for (const control of [dom.readerBackgroundPickButton, dom.readerBackgroundFile]) {
    if (control) control.disabled = !state.settingsLoaded || panel.imageBusy;
  }
  if (dom.readerBackgroundRemoveButton) dom.readerBackgroundRemoveButton.disabled = !state.settingsLoaded || !theme.reader_background_image;
  if (dom.readerThemeResetButton) dom.readerThemeResetButton.disabled = !state.settingsLoaded;
  if (dom.readerBackgroundStatus) {
    const message = panel.imageError || (panel.imageBusy ? '正在读取本地背景...' : theme.reader_background_image
      ? '已保留本地背景（仅自定义主题使用）' : '未选择背景图片');
    dom.readerBackgroundStatus.textContent = translateUiText(message);
    dom.readerBackgroundStatus.dataset.error = panel.imageError ? 'true' : 'false';
  }
  if (dom.readerThemeFixedModeHint) {
    // OLED 纯黑 / 墨水屏下，这里选中的配色在阅读器里暂不显示：如实说明，而不是悄悄改掉任何一边。
    const hint = window.LocalBackendViewModel?.fixedPaletteHint?.(window.ReaderExtras?.prefs?.display_mode) || '';
    dom.readerThemeFixedModeHint.hidden = !hint;
    dom.readerThemeFixedModeHint.textContent = hint ? translateUiText(hint) : '';
  }
  if (dom.readerThemeContrastWarning) {
    dom.readerThemeContrastWarning.hidden = theme.reader_theme !== 'custom'
      || model.contrastRatio(theme.reader_text_color, theme.reader_background_color) >= 4.5;
  }
}

async function importReaderBackground(file) {
  if (!file || !state.settingsLoaded || !state.readerThemePanel.open) return;
  cancelReaderBackgroundRead();
  const panel = state.readerThemePanel;
  const requestId = panel.imageRequestId;
  panel.imageBusy = true;
  renderReaderThemePanel();
  try {
    const imageData = await window.ReaderThemes.readBackgroundFile(file);
    if (requestId !== panel.imageRequestId || !panel.open) return;
    // Header checks bound decoding, but a truncated/corrupt raster must also be
    // rejected by the actual platform decoder before it can replace a saved image.
    await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => window.ReaderThemes.validDimensions(image.naturalWidth, image.naturalHeight)
        ? resolve() : reject(new Error('背景图片格式无效或尺寸超过 4096 × 4096'));
      image.onerror = () => reject(new Error('无法解码背景图片，请选择有效的 PNG、JPEG 或 WebP'));
      image.src = imageData;
    });
    if (requestId !== panel.imageRequestId || !panel.open) return;
    releaseFixedPaletteForReaderTheme('custom');
    updateReaderThemePreferences({ reader_theme: 'custom', reader_background_image: imageData });
  } catch (error) {
    if (requestId === panel.imageRequestId && panel.open) panel.imageError = userErrorText(error, '背景图片读取失败', { keepDetail: true });
  } finally {
    if (requestId === panel.imageRequestId) panel.imageBusy = false;
    renderReaderThemePanel();
  }
}

function handleReaderThemeKeydown(event) {
  if (!state.readerThemePanel.open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeReaderThemePanel();
  } else {
    trapDialogTab(event, dom.readerThemeOverlay);
  }
  // Capture prevents the reader's arrow/Escape shortcuts from changing a
  // chapter or closing the reader while editing colors or using the dialog.
  event.stopImmediatePropagation();
}

async function pickReaderColor(button, input, key) {
  if (!button || !input || !state.settingsLoaded || !state.readerThemePanel.open) return;
  const EyeDropper = window.EyeDropper;
  if (typeof EyeDropper !== 'function') {
    if (dom.readerEyedropperStatus) {
      dom.readerEyedropperStatus.textContent = translateUiText('当前 WebView 不支持吸管取色，请使用颜色框选择。');
      dom.readerEyedropperStatus.dataset.error = 'true';
    }
    return;
  }
  const panel = state.readerThemePanel;
  panel.eyedropperBusy = true;
  if (dom.readerEyedropperStatus) {
    dom.readerEyedropperStatus.textContent = translateUiText('请在屏幕上点击要取的颜色，按 Esc 取消。');
    dom.readerEyedropperStatus.dataset.error = 'false';
  }
  renderReaderThemePanel();
  try {
    const result = await new EyeDropper().open();
    if (!panel.open) return;
    const color = String(result?.sRGBHex || '').toLowerCase();
    if (!window.ReaderThemes.isColor(color)) throw new Error('invalid color');
    input.value = color;
    releaseFixedPaletteForReaderTheme('custom');
    queueReaderColorInput({ reader_theme: 'custom', [key]: color });
    flushReaderColorInput();
    flushSettingsAutosave();
    renderReaderThemePanel();
    if (dom.readerEyedropperStatus) dom.readerEyedropperStatus.textContent = translateUiText('已应用吸管选取的颜色。');
  } catch (error) {
    if (!panel.open) return;
    const cancelled = error?.name === 'AbortError';
    if (dom.readerEyedropperStatus) {
      dom.readerEyedropperStatus.textContent = translateUiText(cancelled
        ? '已取消吸管取色。'
        : '吸管取色失败，请改用颜色框选择。');
      dom.readerEyedropperStatus.dataset.error = cancelled ? 'false' : 'true';
    }
  } finally {
    panel.eyedropperBusy = false;
    if (panel.open) renderReaderThemePanel();
  }
}

function attachReaderThemeEvents() {
  dom.settingsReaderThemeButton?.addEventListener('click', openReaderThemePanel);
  dom.readerThemeSettingsButton?.addEventListener('click', openReaderThemePanel);
  dom.readerThemeCloseButton?.addEventListener('click', closeReaderThemePanel);
  dom.readerThemeOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.readerThemeOverlay) closeReaderThemePanel();
  });
  dom.readerThemePresets?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-reader-preset]');
    if (button && !button.disabled) {
      releaseFixedPaletteForReaderTheme(button.dataset.readerPreset);
      updateReaderThemePreferences({ reader_theme: button.dataset.readerPreset });
    }
  });
  for (const [input, key] of [[dom.readerTextColor, 'reader_text_color'], [dom.readerBackgroundColor, 'reader_background_color']]) {
    input?.addEventListener('input', (event) => {
      if (window.ReaderThemes.isColor(event.target.value)) {
        releaseFixedPaletteForReaderTheme('custom');
        queueReaderColorInput({ reader_theme: 'custom', [key]: event.target.value });
      }
    });
    input?.addEventListener('change', () => { flushReaderColorInput(); flushSettingsAutosave(); });
    input?.addEventListener('blur', () => { flushReaderColorInput(); flushSettingsAutosave(); });
  }
  dom.readerTextEyedropperButton?.addEventListener('click', () =>
    pickReaderColor(dom.readerTextEyedropperButton, dom.readerTextColor, 'reader_text_color'));
  dom.readerBackgroundEyedropperButton?.addEventListener('click', () =>
    pickReaderColor(dom.readerBackgroundEyedropperButton, dom.readerBackgroundColor, 'reader_background_color'));
  dom.readerBackgroundPickButton?.addEventListener('click', () => dom.readerBackgroundFile?.click());
  dom.readerBackgroundFile?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void importReaderBackground(file);
  });
  dom.readerBackgroundRemoveButton?.addEventListener('click', () => updateReaderThemePreferences({ reader_background_image: '' }));
  dom.readerThemeResetButton?.addEventListener('click', () => {
    // 恢复默认就是换回“跟随应用”配色，和点预设一样先退出 OLED 纯黑 / 墨水屏。
    releaseFixedPaletteForReaderTheme(window.ReaderThemes.DEFAULT_SETTINGS.reader_theme);
    updateReaderThemePreferences(window.ReaderThemes.DEFAULT_SETTINGS);
  });
  dom.readerThemeSaveButton?.addEventListener('click', flushSettingsAutosave);
  document.addEventListener('keydown', handleReaderThemeKeydown, true);
}

function updateMaximizeButtonIcon(isMaximised) {
  const buttons = [dom.windowMaximizeButton, dom.readerWindowMaximizeButton].filter(Boolean);
  for (const button of buttons) {
    const maximizeIcon = button.querySelector('.window-control-icon-maximize');
    const restoreIcon = button.querySelector('.window-control-icon-restore');
    if (maximizeIcon) maximizeIcon.style.display = isMaximised ? 'none' : '';
    if (restoreIcon) restoreIcon.style.display = isMaximised ? '' : 'none';
    const translate = window.FanqieI18n?.t || ((s) => s);
    const label = isMaximised ? translate('还原') : translate('最大化');
    button.title = label;
    button.setAttribute('aria-label', label);
  }
}

async function refreshMaximizeButtonState() {
  try {
    const tauriWindow = currentTauriWindow();
    const isMaximised = tauriWindow
      ? await tauriWindow.isMaximized()
      : await window.runtime?.WindowIsMaximised?.();
    updateMaximizeButtonIcon(Boolean(isMaximised));
  } catch (error) {
    /* ignore */
  }
}

async function toggleWindowMaximize() {
  const tauriWindow = currentTauriWindow();
  if (tauriWindow) {
    await tauriWindow.toggleMaximize();
  } else if (window.runtime?.WindowToggleMaximise) {
    window.runtime.WindowToggleMaximise();
  } else {
    return;
  }
  window.setTimeout(refreshMaximizeButtonState, 120);
}

function attachEvents() {
  setupPlatformShell();
  // Issue #321: the stored appearance must win over the boot-time localStorage
  // theme as soon as preferences are read.
  applyAppearance();
  attachReaderThemeEvents();
  setupWindowControls();
  syncBookshelfControlsDisclosure();
  syncBookshelfCompact();
  window.addEventListener('resize', () => {
    positionToastStack();
    fitAllReaderInlineImages();
    if (state.reader.imagePreview.open) renderReaderImageTransform();
    syncBookshelfControlsDisclosure();
  });
  observeBottomSurfaces();
  window.addEventListener('online', () => {
    state.mobileStatus.online = true;
    void refreshMobileSystemStatus();
    state.reader.catalogCheckedAt = 0;
    void refreshReaderCatalog();
    if (!state.bookshelf.length) renderBookshelf();
  });
  window.addEventListener('offline', () => {
    state.mobileStatus.online = false;
    renderMobileSystemBar();
    // 书架为空时，断网要立刻换成“查看离线书库”的提示。
    if (!state.bookshelf.length) renderBookshelf();
  });
  dom.windowMiniButton?.addEventListener('click', () => { void toggleMiniWindow(); });
  dom.windowMinimizeButton?.addEventListener('click', minimizeCurrentWindow);
  dom.windowMaximizeButton?.addEventListener('click', () => {
    toggleWindowMaximize();
  });
  dom.windowCloseButton?.addEventListener('click', closeCurrentWindow);
  document.querySelector('.topbar')?.addEventListener('dblclick', (event) => {
    if (event.target.closest('.window-controls, .theme-toggle, .language-select, .update-action-button')) {
      return;
    }
    toggleWindowMaximize();
  });
  document.querySelector('.topbar')?.addEventListener('mousedown', startWindowDragging);

  bindMediaHubNavigation();
  dom.navList.addEventListener('click', (event) => {
    const button = event.target.closest('.nav-item');
    if (!button) return;
    if (button.dataset.navAction === 'media-hub') {
      if (mediaHubSuppressClick) return;
      openMediaHub();
      return;
    }
    if (button.dataset.navAction === 'resume-watch') { resumeCurrentItem('watch'); return; }
    if (button.dataset.navAction === 'resume-current') { resumeCurrentItem('read'); return; }
    const nextView = button.dataset.view;
    if (nextView === 'discover' && usesSingleDiscoverPane()) {
      const returningFromAnotherView = state.activeView !== 'discover';
      const detailIsOpen = dom.discoverGrid?.classList.contains('detail-active');
      setView(nextView);
      if (returningFromAnotherView || detailIsOpen) {
        state.detailSource = 'search';
        setDiscoverPane('search');
      }
      return;
    }
    setView(nextView);
  });
  dom.topbarUpdateCard?.addEventListener('click', async (event) => {
    if (event.target.closest('button')) return;
    if (!state.updateStatus?.has_update) return;
    await presentUpdateOptions(state.updateStatus, dom.topbarUpdateCard);
  });
  dom.updateActionButton?.addEventListener('click', async (event) => {
    event.stopPropagation();
    await presentUpdateOptions(state.updateStatus, dom.updateActionButton);
  });
  dom.topbarUpdateCard?.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!state.updateStatus?.has_update) return;
    event.preventDefault();
    await presentUpdateOptions(state.updateStatus, dom.topbarUpdateCard);
  });
  dom.searchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await handleSearch(dom.searchKeywordInput.value);
  });
  applySearchMode(state.searchMode, { persist: false });
  dom.searchModeToggle?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-search-mode]');
    if (!button || button.dataset.searchMode === state.searchMode) return;
    applySearchMode(button.dataset.searchMode);
    // 框里已经有字时，切换后马上按新的方式重搜一次。
    const keyword = String(dom.searchKeywordInput?.value || '').trim();
    if (keyword && !state.uiBusy) void handleSearch(keyword);
    else focusSearchInput();
  });
  // 默认小说页：清空搜索框就回到小说推荐（#419），和短剧、漫画一样。
  // 开了「发现页与搜索增强」时由 discover.js 的 onSearchCleared 处理。
  dom.searchKeywordInput?.addEventListener('input', () => {
    if (discoverModule()?.controller || String(dom.searchKeywordInput.value || '').trim()) return;
    if (!state.searchResults.length && !state.authorSearch.active) return;
    state.searchResults = [];
    resetSearchPaging();
    renderSearchMeta('输入后开始检索');
    renderSearchResults();
  });
  dom.backToSearchButton?.addEventListener('click', () => {
    if (state.detailSource === 'bookshelf') {
      state.detailSource = 'search';
      setView('bookshelf');
      renderBookshelf();
      return;
    }
    setDiscoverPane('search');
    focusSearchInput();
  });
  window.matchMedia?.('(max-width: 980px)').addEventListener?.('change', () => {
    setDiscoverPane(dom.discoverGrid?.classList.contains('detail-active') ? 'detail' : 'search');
  });
  dom.discoverCategoryButton?.addEventListener('click', () => {
    // 分类发现（issue #484）：打开官方小说分类面板，开不开发现页首页都一样。
    // 排行榜里的分类仍在发现页首页的排行榜区。
    void toggleDiscoverCategory();
  });
  dom.discoverCategoryPanel?.addEventListener('click', handleDiscoverCategoryClick);

  dom.searchResults.addEventListener('click', async (event) => {
    if (state.uiBusy || state.detailLoading) return;
    const pageAction = event.target.closest('[data-page-action]')?.dataset.pageAction;
    if (pageAction === 'retry-search') {
      if (state.searchPaging.category) {
        void openDiscoverCategory();
        return;
      }
      void handleSearch(state.authorSearch.active ? state.authorSearch.keyword : dom.searchKeywordInput?.value);
      return;
    }
    if (pageAction === 'author-back') {
      backToAuthorList();
      return;
    }
    if (pageAction === 'author-retry') {
      const author = state.authorSearch.author?.source;
      if (author) void openAuthorWorks(author);
      return;
    }
    const authorCard = event.target.closest('[data-author-key]');
    if (authorCard) {
      const author = findAuthorSearchItem(authorCard.dataset.authorKey);
      if (author) void openAuthorWorks(author);
      return;
    }
    if (pageAction === 'search-load-more') {
      state.searchPaging.autoPaused = false;
      void loadMoreSearchResults();
      return;
    }
    if (pageAction === 'recommend-refresh' || pageAction === 'recommend-retry') {
      void loadNovelRecommend({ refresh: pageAction === 'recommend-refresh' });
      return;
    }
    if (pageAction === 'recommend-more') {
      void loadNovelRecommend({ more: true });
      return;
    }
    if (pageAction === 'clear-score-filter') {
      discoverModule()?.controller?.resetScoreFilter();
      discoverSearchActive(true);
      renderSearchResults();
      return;
    }
    const card = event.target.closest('[data-book-id]');
    if (card) {
      state.detailSource = 'search';
      await loadBookDetail(card.dataset.bookId);
    }
  });
  dom.searchResults.addEventListener('keydown', async (event) => {
    if (state.uiBusy || state.detailLoading) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const authorCard = event.target.closest('[data-author-key]');
    if (authorCard) {
      event.preventDefault();
      const author = findAuthorSearchItem(authorCard.dataset.authorKey);
      if (author) void openAuthorWorks(author);
      return;
    }
    const card = event.target.closest('[data-book-id]');
    if (!card) return;
    event.preventDefault();
    state.detailSource = 'search';
    await loadBookDetail(card.dataset.bookId);
  });

  dom.bookDetailPanel.addEventListener('change', (event) => {
    const key = event.target.dataset?.detailSetting;
    if (!key) return;
    if (key === 'book_reviews') {
      const nextCommentStyle = { ...state.settingsForm.comment_style, book_reviews: event.target.checked };
      updateSettingsPreference('comment_style', window.CommentStyle?.normalize(nextCommentStyle) ?? nextCommentStyle);
    } else {
      setSettingsIncludeParagraphComments(event.target.checked);
    }
  });

  dom.bookDetailPanel.addEventListener('input', (event) => {
    if (event.target.id === 'chapterStartInput') {
      state.detailForm.chapter_start = event.target.value;
      updateDetailDownloadOptionsSummary();
    } else if (event.target.id === 'chapterEndInput') {
      state.detailForm.chapter_end = event.target.value;
      updateDetailDownloadOptionsSummary();
    } else if (event.target.id === 'detailFilenameInput') {
      state.detailForm.custom_filename = event.target.value;
      state.detailForm.custom_filename_book_id = state.currentDetail?.book_id || '';
      updateDetailFilenameHint();
    }
  });

  // 记录下载选项展开状态，格式切换重绘详情时不把它意外收起。
  dom.bookDetailPanel.addEventListener('toggle', (event) => {
    if (event.target?.matches?.('.detail-download-options')) {
      state.detailForm.download_options_expanded = event.target.open;
    }
  }, true);

  // 详情页「更多」菜单：点了菜单项或点到菜单外面就收起。
  document.addEventListener('click', (event) => {
    document.querySelectorAll('.detail-more-menu[open]').forEach((menu) => {
      const inside = menu.contains(event.target);
      if (!inside || event.target.closest?.('.detail-more-list button')) menu.open = false;
    });
  });
  dom.bookDetailPanel.addEventListener('click', async (event) => {
    const authorButton = event.target.closest('[data-action="open-author"]');
    if (authorButton && discoverModule()) {
      initDiscoverHome();
      void discoverModule()?.controller?.openAuthor(authorButton.dataset.authorId, authorButton.dataset.authorName);
      return;
    }
    const actionTarget = event.target.closest('[data-action]');
    if (actionTarget?.dataset.action === 'pick-save-dir') {
      await chooseDetailSaveDirectory();
      return;
    }
    if (actionTarget?.dataset.action === 'set-format') {
      setDetailFormat(actionTarget.dataset.format);
      return;
    }

    const target = event.target;
    if (target.id === 'startDownloadButton') await startDownload();
    if (target.id === 'downloadCoverButton') await downloadBookCover();
    if (target.id === 'addToBookshelfButton') {
      const d = state.currentDetail;
      if (!d?.book_id) return;
      const onShelf = state.bookshelf.some((b) => String(b.book_id || '') === String(d.book_id || ''));
      if (onShelf) {
        await removeFromBookshelf(d.book_id);
      } else {
        await addToBookshelf(d.book_id, d.book_name, d.author, d.cover_url || d.cover || '', d.category || '', d.description || '', d.status || '', d.word_count || '', d);
      }
    }
    if (target.id === 'localBookshelfGroupButton') {
      const d = state.currentDetail;
      if (d?.book_id) {
        await promptLocalBookshelfGroup([d.book_id]);
        renderBookDetail();
      }
    }
    if (target.id === 'officialBookshelfButton') {
      const d = state.currentDetail;
      if (!d?.book_id) return;
      const onOfficial = (state.officialBookshelf?.items || []).some((b) => String(b.book_id || '') === String(d.book_id || ''));
      if (onOfficial) await removeFromOfficialBookshelf(d.book_id);
      else await addToOfficialBookshelf(d.book_id);
    }
    if (target.id === 'openBookCommentsButton') {
      openBookComments(target);
    }
    if (target.id === 'removeFromBookshelfButton') {
      if (state.currentDetail?.book_id) await removeFromBookshelf(state.currentDetail.book_id);
    }
    if (target.id === 'readOnlineButton') {
      const d = state.currentDetail;
      if (d?.book_id) openReader(d.book_id, d.book_name || d.book_id);
    }
    if (target.id === 'cacheOfflineButton') {
      const d = state.currentDetail;
      if (d?.book_id) await cacheOfflineBook(d.book_id, { forceRefresh: Boolean(offlineBookSummary(d.book_id)?.complete) });
    }
    if (target.id === 'cleanupBookButton' && state.currentDetail?.book_id) {
      openBookCleanupDialog(state.currentDetail.book_id, {
        bookName: state.currentDetail.book_name,
        source: 'detail',
        returnFocus: target,
      });
    }
    if (target.id === 'editSynopsisButton' && state.currentDetail?.book_id) {
      await editBookSynopsis(state.currentDetail);
    }
    if (target.id === 'copyBookIdButton' && state.currentDetail?.book_id) {
      const bookId = state.currentDetail.book_id;
      try {
        const copied = await copyTextToClipboard(bookId);
        if (!copied) throw new Error('copy failed');
        showToast('书籍 ID 已复制到剪贴板', 'success');
      } catch (_) {
        window.prompt(translateUiText('当前环境不支持自动复制，请手动复制书籍 ID：'), bookId);
      }
    }
  });

  dom.historyRefreshButton.addEventListener('click', async () => {
    // Issue #363：刷新按钮此前只重连状态流（bootstrap），不会触发 content:// 文件
    // 状态重扫，Android 上把文件移走/移回后历史状态单向卡死。现在显式重拉历史。
    connectStateStream(true);
    await refreshHistory();
  });
  dom.historyClearButton.addEventListener('click', clearHistory);
  bindReadingHistory();
  // Issue #373 / #374: mount the history sub-option menus and the floating
  // back-to-top button once, right next to the other history bindings.
  mountHistoryMenus();
  initScrollTopButton();
  dom.historyCheckUpdatesButton?.addEventListener('click', () => { void checkDownloadedBookUpdates(true); });
  dom.historyRedownloadUpdatedButton?.addEventListener('click', () => { void redownloadHistoryRecords(); });
  dom.historyRedownloadSelectedButton?.addEventListener('click', () => { void redownloadHistoryRecords([...state.historySelection]); });
  dom.historyRemoveSelectedButton?.addEventListener('click', () => { void deleteSelectedHistoryRecords(); });
  dom.historyDeleteSelectedButton?.addEventListener('click', deleteSelectedHistoryDocuments);
  dom.historySelectAllButton?.addEventListener('click', () => applyHistoryBulkSelection('all'));
  dom.historyInvertSelectionButton?.addEventListener('click', () => applyHistoryBulkSelection('invert'));
  dom.historySelectUpdatableButton?.addEventListener('click', () => applyHistoryBulkSelection('updatable'));
  dom.historyFilterInput.addEventListener('input', (event) => {
    state.historyFilter = event.target.value;
    renderHistory();
  });
  dom.historyTableWrap.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'history-empty-go-search') {
      goFindBooks();
      return;
    }
    if (button.dataset.action === 'toggle-row-delete-menu') {
      toggleHistoryMenu(button, button.closest('.menu-anchor')?.querySelector('.history-row-delete-menu'));
      return;
    }
    if (button.closest('.history-row-delete-menu')) closeHistoryMenus();
    if (button.dataset.action === 'job-progress-mode') {
      setJobProgressMode(button.dataset.mode);
      return;
    }
    if (button.dataset.action === 'toggle-history-selection') {
      setHistorySelection(button.dataset.recordId, button.checked);
      return;
    }
    if (button.dataset.action === 'toggle-history-all') {
      setVisibleHistorySelection(button.checked);
      return;
    }
    if (button.dataset.action === 'open-path') await openPath(decodeData(button.dataset.path), false);
    if (button.dataset.action === 'open-folder') await openPath(decodeData(button.dataset.path), true);
    if (button.dataset.action === 'pause-job') await pauseRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'resume-job') await resumeRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'cancel-job') await cancelRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'retry-job') await retryRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'export-diagnostic-log') await exportDiagnosticLog();
    if (button.dataset.action === 'delete-job') await deleteJobRecord(button.dataset.jobId);
    if (button.dataset.action === 'delete-history') await deleteHistory(button.dataset.recordId);
    if (button.dataset.action === 'delete-history-document') await deleteSelectedHistoryDocuments([button.dataset.recordId]);
    if (button.dataset.action === 'rename-history-document') await renameHistoryDocument(button.dataset.recordId);
    if (button.dataset.action === 'redownload-history') await redownloadHistoryRecords([button.dataset.recordId]);
    // Issue #357：历史页「阅读」按钮此前没有被这里接管，点击毫无反应。
    if (button.dataset.action === 'read-book') {
      const bookId = button.dataset.bookId;
      if (!bookId) return;
      // Issue #365：本地文件缺失时先提示，由用户决定是否前往在线阅读，
      // 不再默默打开在线页面让人以为文件还在。
      // Issue #384: the decision must be based on a real probe, not on the
      // cached `file_exists` flag. That flag is a snapshot from the last history
      // pull, so it is wrong in both directions: it warns about files that exist
      // (false negative) and silently goes online for files that are gone after
      // being reported present (false positive). Existence is existence — probe
      // it, and only fall back to the cached flag when the probe cannot tell.
      const recordId = button.dataset.recordId;
      const record = recordId
        ? (state.history?.items || []).find((item) => String(item.record_id || '') === recordId)
        : null;
      let localMissing = record ? record.file_exists === false : null;
      if (record?.save_path && recordId) {
        try {
          const probed = await api('content_uri_exists', { uri: record.save_path });
          if (typeof probed?.exists === 'boolean') {
            localMissing = !probed.exists;
            if (probed.exists !== record.file_exists) {
              // Refresh the cached flag so the next render is honest too.
              record.file_exists = probed.exists;
              renderHistory();
            }
          }
        } catch (_) {}
      }
      if (localMissing) {
        const label = (record && record.book_name) || record?.book_id || '该书';
        const go = await showConfirm({
          title: '本地文件已缺失',
          message: `《${label}》的本地文件已不在原位置，打开后将前往在线阅读，仍要打开吗？`,
          confirmText: '继续打开',
        });
        if (!go) return;
      }
      const shelfEntry = (state.bookshelf || []).find((b) => String(b.book_id || '') === String(bookId));
      const bookName = decodeData(button.dataset.bookName || '') || shelfEntry?.book_name || bookId;
      openReader(bookId, bookName);
    }
  });

  dom.settingsSaveButton?.addEventListener('click', flushSettingsAutosave);
  dom.settingsResetDefaultsButton?.addEventListener('click', () => { void resetSettingsCategoryDefaults(); });
  dom.settingsAutoCheckAppUpdate?.addEventListener('change', (event) => {
    writeExtraPrefs({ auto_check_app_update: event.target.checked });
  });
  dom.settingsSearchHistoryEnabled?.addEventListener('change', (event) => {
    writeExtraPrefs({ search_history_enabled: event.target.checked });
  });
  // #521：拆成两个「继续」入口后立刻重排底栏。
  dom.settingsResumeSplit?.addEventListener('change', (event) => {
    writeExtraPrefs({ resume_split: event.target.checked });
    syncCurrentContinueNav();
  });
  // #522：折叠开关改完立刻重排底栏，不用等重启。
  dom.settingsNavFoldMedia?.addEventListener('change', (event) => {
    writeExtraPrefs({ nav_fold_media: event.target.checked });
    applyNavVisibility();
  });
  dom.settingsReadingHistoryEnabled?.addEventListener('change', (event) => {
    writeExtraPrefs({ reading_history_enabled: event.target.checked });
  });
  // Issue #521：短剧 / 漫画的观看记录分开开关，关掉后前端不再上报。
  dom.settingsRecordDramaHistory?.addEventListener('change', (event) => {
    writeExtraPrefs({ record_drama_history: event.target.checked });
  });
  dom.settingsRecordComicHistory?.addEventListener('change', (event) => {
    writeExtraPrefs({ record_comic_history: event.target.checked });
  });
  dom.settingsSearchHistoryLimit?.addEventListener('click', (event) => {
    const value = Number(event.target?.closest?.('[data-value]')?.dataset?.value);
    if (value) writeExtraPrefs({ search_history_limit: value });
  });
  dom.settingsComicDefaultMode?.addEventListener('click', (event) => {
    const value = event.target?.closest?.('[data-value]')?.dataset?.value;
    // paged_rtl：单页、从右往左翻（日漫）。
    if (value) writeExtraPrefs({ comic_default_paged: value !== 'scroll', comic_rtl: value === 'paged_rtl' });
  });
  dom.settingsComicDownloadFormat?.addEventListener('click', (event) => {
    const value = event.target?.closest?.('[data-value]')?.dataset?.value;
    if (value) writeExtraPrefs({ comic_download_format: ['cbz', 'pdf'].includes(value) ? value : 'images' });
  });
  dom.settingsComicAutoNext?.addEventListener('change', (event) => {
    writeExtraPrefs({ comic_auto_next: event.target.checked });
  });
  dom.settingsComicContinuousStrip?.addEventListener('change', (event) => {
    writeExtraPrefs({ comic_continuous_strip: event.target.checked });
  });
  dom.settingsNavVisibility?.addEventListener('change', () => {
    const hidden = [...dom.settingsNavVisibility.querySelectorAll('input[data-nav-view]')]
      .filter((input) => !input.checked)
      .map((input) => input.dataset.navView);
    writeExtraPrefs({ hidden_nav_views: hidden.join(',') });
  });
  for (const [control, key] of [
    [dom.settingsComicPreloadAhead, 'comic_preload_ahead'],
    [dom.settingsPlayerControlsIdle, 'player_controls_idle_seconds'],
  ]) {
    control?.addEventListener('click', (event) => {
      const value = Number(event.target?.closest?.('[data-value]')?.dataset?.value);
      if (value) writeExtraPrefs({ [key]: value });
    });
  }
  dom.settingsCategoryTabs?.addEventListener('click', (event) => {
    const tab = event.target.closest('.settings-tab');
    if (tab) applySettingsCategory(tab.dataset.category);
  });
  try {
    applySettingsCategory(window.localStorage.getItem('settings_category') || 'download', false);
  } catch (error) {
    applySettingsCategory('download', false);
  }
  dom.settingsPickDirButton?.addEventListener('click', chooseSettingsSaveDirectory);
  dom.settingsFormatTxt?.addEventListener('click', () => setSettingsFormat('txt'));
  dom.settingsFormatEpub?.addEventListener('click', () => setSettingsFormat('epub'));
  dom.settingsCheckUpdateButton?.addEventListener('click', async () => {
    try {
      await refreshUpdateStatus(true);
    } finally {
      renderSettings();
    }
  });
  dom.settingsOpenRepoButton?.addEventListener('click', openProjectRepository);
  dom.settingsOpenLogDirButton?.addEventListener('click', () => { void openLogDirectory(); });
  dom.settingsExportLogButton?.addEventListener('click', () => { void exportDiagnosticLog(); });
  dom.settingsReaderImmersiveDefault?.addEventListener('change', (event) => {
    setSettingsReaderImmersiveDefault(event.target.checked);
  });
  dom.settingsComicImmersiveDefault?.addEventListener('change', (event) => {
    setSettingsComicImmersiveDefault(event.target.checked);
  });
  dom.settingsReaderSimpleMode?.addEventListener('change', (event) => {
    setSettingsReaderSimpleMode(event.target.checked);
    if (event.target.checked) applySettingsConflictOnEnable('reader_simple_mode');
  });
  dom.settingsReaderSyncAppTheme?.addEventListener('change', (event) => {
    updateSettingsPreference('reader_sync_app_theme', event.target.checked);
  });
  // Issue #368: the EPUB line height keeps its <select> (six values would not
  // fit a segmented row).
  dom.settingsEpubLineHeight?.addEventListener('change', (event) => {
    updateSettingsPreference('epub_line_height', event.target.value);
  });
  // Issue #368 (reopened): EPUB paragraph spacing shares the <select> pattern.
  dom.settingsEpubParagraphSpacing?.addEventListener('change', (event) => {
    updateSettingsPreference('epub_paragraph_spacing', event.target.value);
  });
  dom.settingsEpubImageMode?.addEventListener('change', (event) => {
    updateSettingsPreference('epub_image_mode', event.target.value);
  });
  dom.settingsEpubSplit?.addEventListener('change', (event) => {
    updateSettingsPreference('epub_split', event.target.value);
  });
  // Issue #376 / #372: the startup page and the option size switched from
  // <select> to segmented switches, so they read data-value on click.
  for (const [control, key, after] of [
    [dom.settingsStartupPage, 'startup_page', null],
    [dom.settingsReaderOptionSize, 'reader_option_size', () => syncOptionSize()],
  ]) {
    control?.addEventListener('click', (event) => {
      const value = event.target?.dataset?.value;
      if (!value) return;
      updateSettingsPreference(key, value);
      if (after) after();
    });
  }
  // Issue #492：书名和封面显示哪一版。改完马上重画书架、搜索结果和详情。
  dom.settingsTitleDisplay?.addEventListener('click', (event) => {
    const value = event.target?.dataset?.value;
    if (!value) return;
    updateSettingsPreference('title_display', value === 'original' ? 'original' : '');
    rerenderBookTitles();
  });
  // Issue #321: appearance options. Buttons carry data-value so the handler
  // stays one small function instead of four near-identical listeners.
  for (const [control, key] of [
    [dom.settingsTaskProgressScope, 'task_progress_scope'],
    [dom.settingsAppAccent, 'app_accent'],
    [dom.settingsAppDensity, 'app_density'],
    [dom.settingsAppAppearance, 'app_appearance'],
  ]) {
    control?.addEventListener('click', (event) => {
      const value = event.target?.dataset?.value;
      if (value) setSettingsAppearance(key, value);
    });
  }
  dom.settingsImmersiveSystemBars?.addEventListener('change', (event) => {
    setSettingsAppearance('immersive_system_bars', event.target.checked);
  });
  dom.settingsImmersiveKeepNavBar?.addEventListener('change', (event) => {
    setSettingsAppearance('immersive_keep_nav_bar', event.target.checked);
  });
  dom.settingsHideStatusBar?.addEventListener('change', (event) => {
    setSettingsAppearance('hide_status_bar', event.target.checked);
  });
  dom.settingsDisguiseEnabled?.addEventListener('change', (event) => {
    const checked = event.target.checked;
    // #312: enabling without a PIN would trap the user in disguise mode with
    // no way out (the = key only unlocks when entry matches a stored PIN).
    // Refuse to enable and roll the switch back instead of entering.
    if (checked && !readDisguiseSettings().pin) {
      writeDisguiseSettings({ enabled: false });
      event.target.checked = false;
      showToast('请先设置 4-12 位数字密码，否则无法解锁', 'error');
      return;
    }
    const next = writeDisguiseSettings({ enabled: checked });
    if (next.enabled) enterDisguiseMode();
  });
  dom.settingsDisguiseTitle?.addEventListener('change', (event) => {
    writeDisguiseSettings({ title: String(event.target.value || '').trim().slice(0, 24) || '计算器' });
  });
  dom.settingsDisguisePin?.addEventListener('change', (event) => {
    const pin = String(event.target.value || '').trim();
    if (pin && !/^\d{4,12}$/.test(pin)) {
      showToast('密码必须为 4-12 位数字', 'error');
      event.target.value = readDisguiseSettings().pin;
      return;
    }
    writeDisguiseSettings({ pin });
  });
  // Issue #375: the launcher skin is picked from the skins that were compiled
  // into the APK. Everything here is opt-in, so the storage key only ever moves
  // away from "default" when the user clicks a disguise.
  dom.settingsLauncherSkin?.addEventListener('click', (event) => {
    const value = event.target?.dataset?.value;
    if (!value || !LAUNCHER_SKINS.includes(value)) return;
    const next = writeDisguiseSettings({ launcherSkin: value });
    syncDisguiseSettingsForm();
    applyDisguiseSurfaces(next);
  });
  dom.settingsTaskCardSkin?.addEventListener('change', (event) => {
    const next = writeDisguiseSettings({ taskCardSkin: event.target.checked === true });
    syncDisguiseSettingsForm();
    applyDisguiseSurfaces(next);
  });
  dom.settingsDisguisePreviewButton?.addEventListener('click', () => {
    const settings = readDisguiseSettings();
    if (!settings.pin) {
      showToast('请先设置解锁密码', 'error');
      return;
    }
    enterDisguiseMode();
  });
  dom.disguiseKeys?.addEventListener('click', (event) => {
    const key = event.target.closest('[data-key]')?.dataset.key;
    if (key) disguisePressKey(key);
  });
  dom.settingsParaCommentsEnabled?.addEventListener('change', (event) => {
    writeParaCommentsEnabled(event.target.checked);
  });
  dom.settingsShowParaBadges?.addEventListener('change', (event) => {
    writeShowParaBadges(event.target.checked);
    decorateVisibleParaBubbles();
    if (event.target.checked) applySettingsConflictOnEnable('show_para_badges');
  });
  // Issue #376: the startup page switch is bound with the other segmented
  // switches above (see the settingsToggleValue loop).
  dom.settingsFilenameTemplate?.addEventListener('input', (event) => {
    updateSettingsPreference('filename_template', event.target.value, 500);
  });
  dom.settingsFilenameTemplate?.addEventListener('compositionstart', () => {
    state.settingsFilenameComposing = true;
    window.clearTimeout(state.settingsSaveTimer);
    state.settingsSaveTimer = 0;
  });
  dom.settingsFilenameTemplate?.addEventListener('compositionend', (event) => {
    state.settingsFilenameComposing = false;
    updateSettingsPreference('filename_template', event.target.value, 500);
    if (state.settingsDirty) scheduleSettingsSave(500);
  });
  dom.settingsFilenameTokens?.addEventListener('click', (event) => {
    const token = event.target.closest('[data-filename-token]')?.dataset.filenameToken;
    const input = dom.settingsFilenameTemplate;
    if (!token || !input) return;
    const value = input.value || '';
    const start = Number.isInteger(input.selectionStart) ? input.selectionStart : value.length;
    const end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : start;
    const next = window.LocalBackendViewModel?.insertFilenameToken
      ? window.LocalBackendViewModel.insertFilenameToken(value, start, end, token)
      : { value: `${value}${token}`, caret: value.length + token.length };
    input.value = next.value;
    input.focus();
    input.setSelectionRange?.(next.caret, next.caret);
    updateSettingsPreference('filename_template', input.value, 500);
  });
  dom.settingsFilenameTemplate?.addEventListener('change', flushSettingsAutosave);
  dom.settingsFilenameTemplate?.addEventListener('blur', flushSettingsAutosave);
  dom.settingsAutoCheckDownloadUpdates?.addEventListener('change', (event) => {
    updateSettingsPreference('auto_check_download_updates', event.target.checked);
  });
  dom.settingsIncludeChapterUpdateTime?.addEventListener('change', (event) => {
    setSettingsIncludeChapterUpdateTime(event.target.checked);
  });
  dom.settingsIncludeParagraphComments?.addEventListener('change', (event) => {
    setSettingsIncludeParagraphComments(event.target.checked);
  });
  dom.settingsParagraphCommentMinLikes?.addEventListener('change', (event) => {
    const value = normalizeParagraphCommentMinLikes(event.target.value);
    event.target.value = String(value);
    setSettingsParagraphCommentMinLikes(value);
  });
  dom.settingsParagraphCommentsPerParagraph?.addEventListener('change', (event) => {
    const value = normalizeParagraphCommentsPerParagraph(event.target.value);
    event.target.value = String(value);
    setSettingsParagraphCommentsPerParagraph(value);
  });
  dom.settingsSaveCoverFile?.addEventListener('change', (event) => {
    setSettingsSaveCoverFile(event.target.checked);
  });
  window.SettingsSearch?.bind({ applyCategory: (category) => applySettingsCategory(category) });
  window.CommentStyle?.bind({
    getStyle: () => state.settingsForm.comment_style,
    save: (next) => updateSettingsPreference('comment_style', next),
    notify: (message) => showToast(message, 'error'),
  });
  dom.settingsEmbedEpubCover?.addEventListener('change', (event) => {
    setSettingsEmbedEpubCover(event.target.checked);
  });
  dom.settingsIncludeEpubVolumes?.addEventListener('change', (event) => {
    setSettingsIncludeEpubVolumes(event.target.checked);
  });
  dom.settingsIncludeEpubImages?.addEventListener('change', (event) => {
    setSettingsIncludeEpubImages(event.target.checked);
  });
  dom.settingsAutoRetryCount?.addEventListener('change', (event) => {
    const value = normalizeAutoRetryCount(event.target.value);
    event.target.value = String(value);
    updateSettingsPreference('auto_retry_count', value);
  });
  dom.settingsAutoRetryInterval?.addEventListener('change', (event) => {
    const value = normalizeAutoRetryInterval(event.target.value);
    event.target.value = String(value);
    updateSettingsPreference('auto_retry_interval_seconds', value);
  });
  dom.settingsNotifyOnDownloadFailure?.addEventListener('change', (event) => {
    updateSettingsPreference('notify_on_download_failure', event.target.checked);
  });
  dom.settingsDiscoverEnhanced?.addEventListener('change', (event) => {
    setDiscoverEnhanced(event.target.checked);
  });
  dom.settingsShelfEnhanced?.addEventListener('change', (event) => {
    setShelfEnhanced(event.target.checked);
  });
  dom.settingsMiniWindowButton?.addEventListener('change', (event) => setMiniWindowButton(event.target.checked));
  dom.settingsMiniWindowOnTop?.addEventListener('change', (event) => setMiniWindowOnTop(event.target.checked));
  dom.settingsShelfStatusFilter?.addEventListener('change', (event) => {
    setShelfStatusFilter(event.target.checked);
  });
  dom.settingsAudioDownload?.addEventListener('change', (event) => {
    setAudioDownload(event.target.checked);
  });
  dom.settingsListenNativeMedia?.addEventListener('change', (event) => {
    setListenNativeMedia(event.target.checked);
  });
  dom.settingsShelfStalledDays?.addEventListener('click', (event) => {
    const value = Number(event.target?.closest?.('[data-value]')?.dataset?.value);
    if (value) setShelfStalledDays(value);
  });
  dom.settingsTxtImportEnhanced?.addEventListener('change', (event) => {
    setTxtImportEnhanced(event.target.checked);
  });
  dom.accountSettingsContent?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-account-action]');
    const action = button?.dataset.accountAction;
    if (action === 'login') await beginAccountLogin();
    if (action === 'refresh') await refreshAccount();
    if (action === 'logout') await logoutAccount();
    if (action === 'passport-refresh') await refreshPassportSession();
    if (action === 'passport-clear') await clearPassportSession();
  });
  dom.officialBookshelfTab?.addEventListener('click', () => {
    const cachedItems = Array.isArray(state.officialBookshelf?.items)
      ? state.officialBookshelf.items
      : [];
    const canOpenOfficial = window.LocalBackendViewModel?.canOpenOfficialBookshelf?.(
      state.account?.status,
      cachedItems,
    ) ?? (state.account?.status === 'logged_in' || cachedItems.length > 0);
    if (!canOpenOfficial) {
      setView('settings');
      showToast('请先在设置中登录番茄账号，再查看官方书架', 'info');
      window.requestAnimationFrame(() => {
        document.getElementById('accountSettingsContent')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    // Issue #355：从本地切过来时保留上次打开的分组；已在官方书架时再点一次才回到分组墙。
    if (state.bookshelfSource === 'official') {
      state.officialBookshelfGroup = '';
      saveOfficialBookshelfView();
    }
    state.bookshelfSource = 'official';
    state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
    renderBookshelf();
  });
  dom.importLocalTxtButton?.addEventListener('click', () => {
    if (!state.localTxtImportBusy) dom.localTxtFileInput?.click();
  });
  dom.localTxtFileInput?.addEventListener('change', () => {
    void importLocalTxtFiles(dom.localTxtFileInput.files);
  });
  dom.localBookshelfTab?.addEventListener('click', () => {
    state.bookshelfSource = 'local';
    renderBookshelf();
  });
  dom.officialBookshelfFilters?.addEventListener('click', (event) => {
    const filter = event.target.closest('[data-official-filter]')?.dataset.officialFilter;
    if (!['all', 'novel', 'audiobook', 'comic', 'drama', 'manju', 'group', 'publish'].includes(filter)) return;
    state.officialBookshelfFilter = filter;
    state.officialBookshelfGroup = '';
    saveOfficialBookshelfView();
    state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
    renderBookshelf();
  });
  dom.localBookshelfKindFilters?.addEventListener('click', (event) => {
    const filter = event.target.closest('[data-local-kind-filter]')?.dataset.localKindFilter;
    if (!['all', 'novel', 'drama', 'comic'].includes(filter)) return;
    state.localBookshelfKindFilter = filter;
    state.localBookshelfGroup = '';
    saveLocalBookshelfView();
    renderBookshelf();
  });
  dom.localBookshelfFilters?.addEventListener('click', (event) => {
    const filter = event.target.closest('[data-local-filter]')?.dataset.localFilter;
    if (!['all', 'group'].includes(filter)) return;
    state.localBookshelfFilter = filter;
    state.localBookshelfGroup = '';
    saveLocalBookshelfView();
    renderBookshelf();
  });
  dom.officialBookshelfRefreshButton?.addEventListener('click', refreshOfficialBookshelf);
  dom.bookshelfControlsDisclosure?.addEventListener('toggle', () => {
    if (usesMobileBookshelfDisclosure()) {
      state.bookshelfControlsExpanded = dom.bookshelfControlsDisclosure.open;
    } else if (!dom.bookshelfControlsDisclosure.open) {
      dom.bookshelfControlsDisclosure.open = true;
    }
  });

  dom.cleanupTemporaryCache?.addEventListener('change', syncBookCleanupSelection);
  dom.cleanupOfflineContent?.addEventListener('change', syncBookCleanupSelection);
  dom.cleanupDownloadedAudio?.addEventListener('change', syncBookCleanupSelection);
  dom.bookCleanupCancelButton?.addEventListener('click', closeBookCleanupDialog);
  dom.bookCleanupExecuteButton?.addEventListener('click', executeBookCleanup);
  dom.bookCleanupOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.bookCleanupOverlay) closeBookCleanupDialog();
  });
  dom.updateChoiceCancelButton?.addEventListener('click', () => closeUpdateChoiceDialog('cancel'));
  dom.updateChoiceManualButton?.addEventListener('click', () => closeUpdateChoiceDialog('manual'));
  dom.updateChoiceAutoButton?.addEventListener('click', () => {
    // 自动更新期间不关弹窗：下载进度和「正在覆盖当前程序并重启」都显示在弹窗里，
    // 程序退出前用户始终看得到在哪一步。
    if (startUpdateFromDialog()) return;
    closeUpdateChoiceDialog('auto');
  });
  dom.updateChoiceOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.updateChoiceOverlay) closeUpdateChoiceDialog('cancel');
  });

  dom.directoryPickerRoots?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-directory-path]');
    if (!button) return;
    await loadDirectoryPicker(decodeData(button.dataset.directoryPath));
  });
  dom.directoryPickerList?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-directory-path]');
    if (!button) return;
    await loadDirectoryPicker(decodeData(button.dataset.directoryPath));
  });
  dom.directoryPickerParentButton?.addEventListener('click', async () => {
    if (!state.directoryPicker.parentPath || state.directoryPicker.loading) return;
    await loadDirectoryPicker(state.directoryPicker.parentPath);
  });
  dom.directoryPickerSelectButton?.addEventListener('click', () => {
    closeDirectoryPicker(state.directoryPicker.currentPath);
  });
  dom.directoryPickerCancelButton?.addEventListener('click', () => closeDirectoryPicker(''));
  dom.directoryPickerOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.directoryPickerOverlay) closeDirectoryPicker('');
  });

  dom.jobDrawer.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'toggle-job-drawer') {
      toggleJobDrawerCollapsed();
      return;
    }
    if (button.dataset.action === 'job-progress-mode') {
      setJobProgressMode(button.dataset.mode);
      return;
    }
    if (button.dataset.action === 'pause-job') await pauseRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'resume-job') await resumeRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'cancel-job') await cancelRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'retry-job') await retryRunningJob(button.dataset.jobId);
    if (button.dataset.action === 'export-diagnostic-log') await exportDiagnosticLog();
    if (button.dataset.action === 'open-folder') await openPath(decodeData(button.dataset.path), true);
  });

  dom.bookDetailPanel?.addEventListener('error', (event) => {
    const image = event.target.closest?.('.alt-cover img');
    if (image) image.closest('.alt-cover')?.remove();
  }, true);
  dom.bookCommentsList?.addEventListener('error', (event) => {
    const image = event.target.closest?.('.book-comment-avatar-image');
    if (image) image.remove();
  }, true);
  dom.paragraphCommentsList?.addEventListener('error', (event) => {
    const image = event.target.closest?.('.book-comment-avatar-image');
    if (image) image.remove();
  }, true);
  [dom.bookCommentsList, dom.paragraphCommentsList].forEach((list) => {
    list?.addEventListener('click', openCommentImagePreview);
    list?.addEventListener('keydown', openCommentImagePreview);
  });
  dom.bookCommentsCloseButton?.addEventListener('click', closeBookComments);
  dom.bookCommentsLoadMoreButton?.addEventListener('click', () => loadBookComments({ append: true }));
  dom.bookCommentSubmitButton?.addEventListener('click', submitBookComment);
  dom.bookCommentsList?.addEventListener('click', (event) => handleCommentListClick(event, 'book'));
  dom.bookCommentsSort?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-comment-sort]');
    if (button) void setBookCommentSort(button.dataset.commentSort);
  });
  dom.bookCommentsFilterInput?.addEventListener('input', (event) => {
    state.bookComments.filter = String(event.target.value || '');
    renderBookComments();
  });
  dom.bookCommentsFilterClear?.addEventListener('click', () => {
    state.bookComments.filter = '';
    if (dom.bookCommentsFilterInput) dom.bookCommentsFilterInput.value = '';
    renderBookComments();
  });
  dom.bookCommentsOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.bookCommentsOverlay) closeBookComments();
  });

  dom.paragraphCommentsCloseButton?.addEventListener('click', closeParaComments);
  dom.paragraphCommentsLoadMoreButton?.addEventListener('click', () => loadParaComments({ append: state.paraComments.hasMore }));
  dom.paragraphCommentSubmitButton?.addEventListener('click', submitParagraphComment);
  dom.paragraphCommentsList?.addEventListener('click', (event) => handleCommentListClick(event, 'para'));
  dom.paragraphCommentsSort?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-para-sort]');
    if (button) void setParaCommentSort(button.dataset.paraSort);
  });
  dom.paragraphCommentsFilterClear?.addEventListener('click', () => selectParaComment(null));
  dom.paragraphCommentsFilterInput?.addEventListener('input', (event) => {
    state.paraComments.keyword = String(event.target.value || '');
    renderParaComments();
  });
  dom.paragraphCommentParaSelect?.addEventListener('change', (event) => {
    const index = Number(event.target.value);
    if (!Number.isInteger(index) || index < 0) return;
    void selectParaComment(index);
  });
  dom.paragraphCommentsOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.paragraphCommentsOverlay) closeParaComments();
  });
  dom.readerParaCommentsButton?.addEventListener('click', (event) => {
    openParaComments({ returnFocus: event.currentTarget });
  });

  document.addEventListener('keydown', (event) => {
    // Issue #408: 评论图片预览盖在书评/段评弹窗上时，Esc/Tab/缩放键先交给预览。
    // 阅读器打开时由阅读器的 keydown 处理，这里只需别让弹窗抢走按键。
    if (state.reader.imagePreview.open) {
      if (!state.reader.open) handleReaderImagePreviewKeydown(event);
      return;
    }
    // Issue #425: 下面每个弹窗处理过的按键都做标记，阅读器的 keydown 不再重复处理
    // （否则 Esc 关掉段评的同时也会关掉阅读器）。
    if (isDialogVisible(dom.bookCleanupOverlay)) {
      markKeyHandledByDialog(event);
      if (event.key === 'Escape') closeBookCleanupDialog();
      else trapDialogTab(event, dom.bookCleanupOverlay);
      return;
    }
    if (isDialogVisible(dom.bookCommentsOverlay)) {
      markKeyHandledByDialog(event);
      if (event.key === 'Escape') closeBookComments();
      else trapDialogTab(event, dom.bookCommentsOverlay);
      return;
    }
    if (isDialogVisible(dom.paragraphCommentsOverlay)) {
      markKeyHandledByDialog(event);
      if (event.key === 'Escape') closeParaComments();
      else trapDialogTab(event, dom.paragraphCommentsOverlay);
      return;
    }
    if (isDialogVisible(dom.updateChoiceOverlay)) {
      markKeyHandledByDialog(event);
      if (event.key === 'Escape') closeUpdateChoiceDialog('cancel');
      else trapDialogTab(event, dom.updateChoiceOverlay);
      return;
    }
    if (event.key !== 'Escape') return;
    if (dom.directoryPickerOverlay && !dom.directoryPickerOverlay.classList.contains('hidden')) {
      markKeyHandledByDialog(event);
      closeDirectoryPicker('');
    }
  });

  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleTheme();
    });
  }

  // 书架事件
  dom.bookshelfBatchToggleButton?.addEventListener('click', () => {
    setBookshelfBatchActive(!state.bookshelfBatch.active);
  });
  dom.bookshelfCompactButton?.addEventListener('click', () => {
    toggleBookshelfCompact();
  });
  dom.bookshelfBatchBar?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-batch-action]');
    if (!button || button.disabled) return;
    await handleBookshelfBatchAction(button.dataset.batchAction);
  });
  // img 的 error 事件不冒泡，只能在捕获阶段统一接。
  dom.bookshelfList?.addEventListener('error', handleBookshelfCoverError, true);
  dom.bookshelfList?.addEventListener('change', (event) => {
    const sortSelect = event.target.closest('[data-action="change-official-group-sort"]');
    if (sortSelect) {
      // 切换排序字段时采用该字段的默认方向（书名 A→Z，时间类最新在前）。
      state.officialGroupSort = window.LocalBackendViewModel?.normalizeOfficialGroupSort?.({ key: sortSelect.value })
        || { key: 'app', direction: 'asc' };
      saveOfficialGroupSort();
      state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    const input = event.target.closest('[data-action="toggle-batch-select"]');
    if (!input) return;
    toggleBookshelfBatchSelection(
      input.dataset.bookId || input.closest('[data-book-id]')?.dataset.bookId || '',
      input.checked,
    );
  });
  installBookshelfLongPress(dom.bookshelfList);
  dom.bookshelfList?.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'toggle-batch-select') return;
    const bookId = btn.dataset.bookId || btn.closest('[data-book-id]')?.dataset.bookId || '';
    if (btn.dataset.action === 'check-bookshelf-updates') {
      await checkBookshelfUpdates();
      return;
    }
    if (btn.dataset.action === 'local-shelf-status') {
      state.localBookshelfStatus = Object.hasOwn(SHELF_STATUS_LABELS, btn.dataset.status || '')
        ? (btn.dataset.status || '')
        : '';
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'official-shelf-status') {
      state.officialBookshelfStatus = Object.hasOwn(SHELF_STATUS_LABELS, btn.dataset.status || '')
        ? (btn.dataset.status || '')
        : '';
      state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    if (btn.dataset.action.startsWith('shelf-empty-') || btn.dataset.action === 'read-offline-book') {
      handleShelfEmptyAction(btn.dataset.action, btn);
      return;
    }
    // 书架增强打开时，多选模式下点封面是勾选 / 取消勾选，不打开阅读器（参考 fqapp）。
    if (shelfEnhancedEnabled() && state.bookshelfBatch.active && btn.classList.contains('bookshelf-open-area') && bookId
      && btn.closest('.bookshelf-card')?.querySelector('[data-action="toggle-batch-select"]')) {
      toggleBookshelfBatchSelection(bookId, !state.bookshelfBatch.selected.has(bookId));
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'uncollect-official-media') {
      const kind = mediaKindOf(bookId);
      const ok = await showConfirm({
        title: '取消官方收藏',
        message: `确定把这部${kind === 'comic' ? '漫画' : '短剧'}从番茄账号的收藏里移除吗？`,
        confirmText: '取消收藏',
        cancelText: '保留',
        tone: 'danger',
      });
      if (!ok) return;
      try {
        state.officialBookshelf = await api('official_bookshelf_remove', { book_id: bookId });
        renderBookshelf();
        showToast('已取消官方收藏', 'success');
      } catch (error) {
        showErrorToast(error, '取消失败');
      }
      return;
    }
    if (btn.dataset.action === 'open-shelf-media-detail') {
      const mediaKind = btn.dataset.mediaKind === 'comic' ? 'comic' : 'drama';
      if (!bookId || typeof window.openMediaDetailFromShelf !== 'function') {
        showToast('短剧/漫画模块还没准备好，请稍后再试', 'error');
        return;
      }
      setView(mediaKind);
      try {
        const opened = await window.openMediaDetailFromShelf(mediaKind, bookId);
        if (!opened) showToast('没能读取详情，请稍后再试', 'error');
      } catch (error) {
        showErrorToast(error, '打开详情失败');
      }
      return;
    }
    if (btn.dataset.action === 'open-shelf-media') {
      const mediaKind = btn.dataset.mediaKind === 'drama' ? 'drama' : 'comic';
      if (!bookId || typeof window.openMediaFromShelf !== 'function') {
        showToast('短剧/漫画模块还没准备好，请稍后再试', 'error');
        return;
      }
      setView(mediaKind);
      try {
        const opened = await window.openMediaFromShelf(mediaKind, bookId, btn.dataset.mediaItemId || '');
        if (!opened) showToast('没有打开内容，请确认这一部还有可看的章节', 'error');
      } catch (error) {
        showErrorToast(error, '打开失败');
      }
      return;
    }
    if (btn.dataset.action === 'account-login') {
      await beginAccountLogin();
      return;
    }
    if (btn.dataset.action === 'load-more-official') {
      state.officialBookshelfVisibleCount += OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'open-official-group') {
      state.officialBookshelfGroup = String(btn.dataset.groupName || '').trim();
      saveOfficialBookshelfView();
      state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'change-official-group-sort') return;
    if (btn.dataset.action === 'toggle-official-group-sort-direction') {
      const current = state.officialGroupSort || { key: 'app', direction: 'asc' };
      if (current.key === 'app') return;
      state.officialGroupSort = window.LocalBackendViewModel?.normalizeOfficialGroupSort?.({
        key: current.key,
        direction: current.direction === 'asc' ? 'desc' : 'asc',
      }) || current;
      saveOfficialGroupSort();
      state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'open-local-group') {
      state.localBookshelfGroup = String(btn.dataset.groupName || '');
      saveLocalBookshelfView();
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'close-local-group') {
      state.localBookshelfGroup = '';
      saveLocalBookshelfView();
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'close-official-group') {
      state.officialBookshelfGroup = '';
      saveOfficialBookshelfView();
      state.officialBookshelfVisibleCount = OFFICIAL_BOOKSHELF_PAGE_SIZE;
      renderBookshelf();
      return;
    }
    if (btn.dataset.action === 'read-book') {
      const entry = state.bookshelf.find((b) => String(b.book_id || '') === String(bookId || ''));
      openReader(bookId, entry?.book_name || bookId);
    }
    if (btn.dataset.action === 'read-official-book') {
      const entry = (state.officialBookshelf?.items || []).find((b) => String(b.book_id || '') === String(bookId || ''));
      openReader(bookId, entry?.title || bookId);
    }
    if (btn.dataset.action === 'download-bookshelf') await startBookshelfDownload(bookId);
    if (btn.dataset.action === 'cache-offline-book') await cacheOfflineBook(bookId, { forceRefresh: Boolean(offlineBookSummary(bookId)?.complete) });
    if (btn.dataset.action === 'cleanup-book') {
      const card = btn.closest('[data-book-id]');
      const cardTitle = card?.querySelector('.bookshelf-card-title')?.textContent?.trim() || '';
      openBookCleanupDialog(bookId, {
        bookName: cardTitle,
        source: 'bookshelf',
        returnFocus: btn,
      });
    }
    if (btn.dataset.action === 'set-local-group') await promptLocalBookshelfGroup([bookId]);
    if (btn.dataset.action === 'remove-shelf' || btn.dataset.action === 'remove-bookshelf') await removeFromBookshelf(bookId);
    if (btn.dataset.action === 'add-local-bookshelf') {
      const entry = (state.officialBookshelf?.items || []).find((b) => String(b.book_id || '') === String(bookId || ''));
      if (entry) await addToBookshelf(entry.book_id, entry.title, entry.author, entry.cover_url, '', entry.description);
    }
    if (btn.dataset.action === 'remove-official-book') await removeFromOfficialBookshelf(bookId);
    if (btn.dataset.action === 'move-official-book') await moveOfficialBookshelfItem(bookId);
    if (btn.dataset.action === 'edit-official-metadata') await editOfficialShelfMetadata(bookId);
    if (btn.dataset.action === 'toggle-official-pin') await toggleOfficialShelfFlag(bookId, 'is_pin');
    if (btn.dataset.action === 'toggle-official-star') await toggleOfficialShelfFlag(bookId, 'asterisked');
    if (btn.dataset.action === 'toggle-official-hidden') await toggleOfficialShelfFlag(bookId, 'has_shown');
    if (btn.dataset.action === 'load-detail') {
      state.detailSource = 'bookshelf';
      setView('discover');
      await loadBookDetail(bookId);
    }
    if (btn.dataset.action === 'refresh-bookshelf-meta') {
      await refreshBookshelfMeta(bookId);
    }
  });

  // 阅读器事件
  dom.readerCloseButton?.addEventListener('click', closeReader);
  dom.readerWindowMiniButton?.addEventListener('click', () => { void toggleMiniWindow(); });
  dom.readerWindowMinimizeButton?.addEventListener('click', minimizeCurrentWindow);
  dom.readerWindowMaximizeButton?.addEventListener('click', toggleWindowMaximize);
  dom.readerWindowCloseButton?.addEventListener('click', closeCurrentWindow);
  dom.readerHeader?.addEventListener('dblclick', (event) => {
    if (event.target.closest('button, .reader-window-controls')) return;
    toggleWindowMaximize();
  });
  dom.readerHeader?.addEventListener('mousedown', startWindowDragging);
  dom.readerOverlay?.addEventListener('click', (event) => {
    if (event.target === dom.readerOverlay) closeReader();
  });
  dom.readerPageModeButton?.addEventListener('click', () => toggleReaderPageMode());
  // 窗口尺寸一变，一屏能放下的行数就变了：翻页模式重新对齐到行首（Issue #397）。
  window.addEventListener('resize', () => { syncReaderSpreadMode(); scheduleReaderPagedSnap(); });
  dom.readerTocToggleButton?.addEventListener('click', () => {
    setReaderTocOpen(!isReaderTocOpen());
  });
  dom.readerBookDetailsButton?.addEventListener('click', () => { void openReaderBookDetails(); });
  // Issue #513：目录栏的「全屏」复用阅读器已有的沉浸模式，先把目录收起来，
  // 免得用户点完看不到变化。
  dom.readerTocImmersiveButton?.addEventListener('click', () => {
    setReaderTocOpen(false);
    toggleReaderImmersive();
  });
  dom.readerTocCloseButton?.addEventListener('click', () => setReaderTocOpen(false));
  dom.readerCatalogRefreshButton?.addEventListener('click', () => { void refreshReaderCatalog({ manual: true }); });
  dom.readerCopyChapterButton?.addEventListener('click', () => { void copyCurrentReaderChapter(); });
  dom.readerTocBackdrop?.addEventListener('click', () => setReaderTocOpen(false));
  dom.readerPrevButton?.addEventListener('click', async () => {
    if (state.reader.currentIndex > 0) {
      const loading = loadReaderChapter(state.reader.currentIndex - 1);
      noteReaderNavigation(loading);
      await loading;
    }
  });
  dom.readerNextButton?.addEventListener('click', () => noteReaderNavigation(readNextReaderChapter()));
  // #447：用户自己在目录里滚动或点按时，暂时不让目录跟着正文走。
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    dom.readerToc?.addEventListener(type, noteReaderTocUserScroll, { passive: true });
  }
  dom.readerTocList?.addEventListener('click', async (event) => {
    const item = event.target.closest('[data-chapter-index]');
    if (item) {
      const idx = parseInt(item.dataset.chapterIndex, 10);
      if (Number.isNaN(idx)) return;
      setReaderTocOpen(false);
      const loading = loadReaderChapter(idx);
      noteReaderNavigation(loading);
      await loading;
      return;
    }
    const toggle = event.target.closest('[data-toc-toggle-key]');
    const key = toggle?.dataset.tocToggleKey;
    if (!key) return;
    pauseReaderAuto();
    if (state.reader.tocExpandedNodes.has(key)) state.reader.tocExpandedNodes.delete(key);
    else state.reader.tocExpandedNodes.add(key);
    renderReaderToc({ anchorKey: key, scrollToCurrent: false });
  });
  dom.readerFontDecButton?.addEventListener('click', () => changeReaderFontSize(-2));
  dom.readerFontIncButton?.addEventListener('click', () => changeReaderFontSize(2));
  dom.readerLineHeightButton?.addEventListener('click', () => cycleReaderLineHeight());
  dom.readerWidthButton?.addEventListener('click', () => cycleReaderContentWidth());
  dom.readerSpreadButton?.addEventListener('click', () => toggleReaderSpreadMode());
  dom.readerAutoButton?.addEventListener('click', () => {
    if (state.reader.autoRunning) pauseReaderAuto();
    else setReaderAutoPanelOpen(!state.reader.autoPanelOpen);
  });
  dom.readerAutoSpeed?.addEventListener('change', (event) => {
    changeReaderAutoSpeed(event.target.value);
  });
  dom.readerContinuousScroll?.addEventListener('change', (event) => {
    changeReaderContinuousScroll(event.target.checked);
  });
  dom.readerAutoStartButton?.addEventListener('click', () => {
    startReaderAuto();
  });
  dom.readerContent?.addEventListener('pointerdown', beginReaderGesture);
  dom.readerContent?.addEventListener('pointerup', endReaderGesture);
  dom.readerContent?.addEventListener('pointercancel', cancelReaderGesture);
  dom.readerContent?.addEventListener('touchstart', beginReaderTouchInteraction, { passive: true });
  dom.readerContent?.addEventListener('touchend', endReaderTouchInteraction, { passive: true });
  dom.readerContent?.addEventListener('touchcancel', endReaderTouchInteraction, { passive: true });
  dom.readerContent?.addEventListener('click', (event) => {
    const badge = event.target.closest?.('.reader-para-badge');
    if (badge) {
      event.preventDefault();
      event.stopPropagation();
      const paragraph = badge.closest('.reader-paragraph');
      const section = badge.closest('.reader-chapter-section');
      const text = paragraph?.querySelector('.reader-paragraph-text')?.textContent || '';
      const chapterIndex = Number(section?.dataset.chapterIndex);
      openParaComments({
        paraIndex: Number(badge.dataset.paraIndex),
        paraContent: text,
        chapterIndex: Number.isInteger(chapterIndex) ? chapterIndex : null,
        returnFocus: badge,
      });
      return;
    }
    const trigger = event.target.closest?.('.reader-image-trigger');
    if (!trigger) return;
    const image = trigger.querySelector('.reader-inline-image');
    if (!image?.src) return;
    event.preventDefault();
    event.stopPropagation();
    openReaderImagePreview(image.currentSrc || image.src, trigger);
  });
  // Issue #382: in paged mode the wheel turns pages instead of scrolling —
  // the vertical scroll the old handler allowed was exactly the "滚动/翻页
  // 设置完全混乱" complaint. Scroll mode keeps native scrolling.
  let readerWheelTurnAt = 0;
  dom.readerContent?.addEventListener('wheel', (event) => {
    setReaderAutoPanelOpen(false);
    scheduleReaderAutoResume();
    if (state.reader.pageMode !== 'paged') return;
    event.preventDefault();
    const now = event.timeStamp || Date.now();
    if (now - readerWheelTurnAt < 180) return;
    readerWheelTurnAt = now;
    turnReaderPage(event.deltaY > 0 || event.deltaX > 0 ? 1 : -1);
  }, { passive: false });
  dom.readerImageZoomOutButton?.addEventListener('click', () => {
    setReaderImageScale(state.reader.imagePreview.scale - READER_IMAGE_SCALE_STEP);
  });
  dom.readerImageResetButton?.addEventListener('click', resetReaderImagePreview);
  dom.readerImageZoomInButton?.addEventListener('click', () => {
    setReaderImageScale(state.reader.imagePreview.scale + READER_IMAGE_SCALE_STEP);
  });
  dom.readerImageCloseButton?.addEventListener('click', closeReaderImagePreview);
  dom.readerImageViewport?.addEventListener('wheel', handleReaderImageWheel, { passive: false });
  dom.readerImageViewport?.addEventListener('dblclick', handleReaderImageDoubleClick);
  dom.readerImageViewport?.addEventListener('pointerdown', beginReaderImagePointer);
  dom.readerImageViewport?.addEventListener('pointermove', moveReaderImagePointer);
  dom.readerImageViewport?.addEventListener('pointerup', endReaderImagePointer);
  dom.readerImageViewport?.addEventListener('pointercancel', endReaderImagePointer);
  dom.readerImageViewport?.addEventListener('lostpointercapture', endReaderImagePointer);
  dom.readerImagePreviewImage?.addEventListener('load', () => {
    dom.readerImagePreviewImage?.classList.remove('hidden');
    dom.readerImagePreviewError?.classList.add('hidden');
    renderReaderImageTransform();
  });
  dom.readerImagePreviewImage?.addEventListener('error', () => {
    if (!state.reader.imagePreview.open) return;
    dom.readerImagePreviewImage?.classList.add('hidden');
    dom.readerImagePreviewError?.classList.remove('hidden');
    if (dom.readerImageZoomOutButton) dom.readerImageZoomOutButton.disabled = true;
    if (dom.readerImageZoomInButton) dom.readerImageZoomInButton.disabled = true;
  });
  dom.readerContent?.addEventListener('scroll', () => {
    scheduleReaderGuardSync();
    if (!state.reader.open || state.reader.loading) return;
    syncReaderAutoStreamActiveChapter();
    ensureReaderAutoStreamAhead();
    const chapter = state.reader.chapters[state.reader.currentIndex];
    sendReaderOfficialProgress(chapter);
    window.clearTimeout(state.reader.positionSaveTimer);
    state.reader.positionSaveTimer = window.setTimeout(() => {
      if (state.reader.open && !state.reader.loading) {
        rememberReaderPosition(state.reader.chapters[state.reader.currentIndex]);
      }
    }, 500);
  }, { passive: true });
  document.addEventListener('visibilitychange', handleReaderVisibilityChange);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushSettingsAutosave();
    else void refreshReaderCatalog();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!state.reader.autoPanelOpen) return;
    if (event.target.closest?.('#readerAutoPanel, #readerAutoButton')) return;
    setReaderAutoPanelOpen(false);
  });
  window.addEventListener('pagehide', () => {
    flushSettingsAutosave();
    if (state.reader.open) {
      pauseReaderAuto();
      saveCurrentReaderProgress();
      stopReaderTiming();
    }
    void flushPendingReadingLedger();
  });
  window.addEventListener('fanqie:back-request', handlePlatformBackRequest);

  document.addEventListener('keydown', (event) => {
    if (!state.reader.open) return;
    const inAutoPanel = Boolean(event.target?.closest?.('#readerAutoPanel'));
    if (inAutoPanel) {
      if (event.key === 'Escape') {
        setReaderAutoPanelOpen(false);
        try { dom.readerAutoButton?.focus({ preventScroll: true }); } catch (_) {}
        event.preventDefault();
      }
      return;
    }
    if (state.reader.imagePreview.open) {
      handleReaderImagePreviewKeydown(event);
      return;
    }
    // Issue #425: 段评 / 书评 / 确认框盖在阅读器上时，Esc 只关弹窗，方向键也不翻页。
    if (readerKeysBlockedByDialog(event)) return;
    if (event.key === 'Escape') {
      if (isReaderTocOpen()) {
        setReaderTocOpen(false);
      } else {
        closeReader();
      }
      return;
    }
    // 翻页模式：方向键/空格按屏翻，到边界才跨章；滚动模式下上下键/空格/PageUp/PageDown
    // 按约一屏滚动，已在底/顶时再按才跨章，Home/End 到本章首尾（左右键仍直接跳章）。
    const paged = state.reader.pageMode === 'paged';
    const scrollAction = paged ? null : readerScrollKeyAction(event);
    if (scrollAction) {
      if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) return;
      event.preventDefault();
      scrollReaderByKey(scrollAction);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
      if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) return;
      event.preventDefault();
      if (paged) turnReaderPage(1);
      else if (state.reader.currentIndex < state.reader.chapters.length - 1) {
        noteReaderNavigation(loadReaderChapter(state.reader.currentIndex + 1));
      }
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
      if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) return;
      event.preventDefault();
      if (paged) turnReaderPage(-1);
      else if (state.reader.currentIndex > 0) {
        noteReaderNavigation(loadReaderChapter(state.reader.currentIndex - 1));
      }
      return;
    }
    // Issue #382: A/D turn pages in paged mode, matching the arrow keys.
    // Inputs keep their normal typing behavior.
    if (paged
      && (event.key === 'a' || event.key === 'A' || event.key === 'd' || event.key === 'D')) {
      if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) return;
      event.preventDefault();
      turnReaderPage(event.key.toLowerCase() === 'd' ? 1 : -1);
      return;
    }
  });

}

function toggleTheme() {
  if (state.settingsForm.reader_sync_app_theme && state.settingsForm.reader_theme !== 'default') {
    openReaderThemePanel();
    return;
  }
  // Issue #317/#507：深色 -> 浅色 -> 经典三态循环，并通过和外观设置相同的
  // 持久化路径保存，避免顶栏切换只在当前会话生效。
  const currentTheme = document.documentElement.getAttribute('data-theme');
  const newTheme = currentTheme === 'light' ? 'classic' : currentTheme === 'classic' ? 'dark' : 'light';
  setSettingsAppearance('app_appearance', newTheme);
  try { if (typeof syncThemeToggleHint === 'function') syncThemeToggleHint(); } catch (_) {}
  try { if (typeof syncBookshelfCompact === 'function') syncBookshelfCompact(); } catch (_) {}
  // 同步态下内联变量优先级高于 data-theme：按当前阅读主题重刷变量。
  if (state.settingsForm.reader_sync_app_theme) {
    try { applyReaderTheme(); } catch (_) {}
  }
}

function applyAppTheme(theme) {
  const normalized = ['light', 'classic'].includes(theme) ? theme : 'dark';
  if (normalized === 'dark') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', normalized);
  try { localStorage.setItem('theme', normalized); } catch (_) {}
  try { if (typeof syncThemeToggleHint === 'function') syncThemeToggleHint(); } catch (_) {}
  // Issue #317：classic 主题联动紧凑书架（用户手动选择优先）。
  try { if (typeof syncBookshelfCompact === 'function') syncBookshelfCompact(); } catch (_) {}
}

function themeToggleHint(theme) {
  if (theme === 'light') return '切换主题（当前浅色，下一个：经典）';
  if (theme === 'classic') return '切换主题（当前经典，下一个：深色）';
  return '切换主题（当前深色，下一个：浅色）';
}

function syncThemeToggleHint() {
  try {
    const toggle = typeof dom !== 'undefined' ? dom.themeToggle : null;
    if (!toggle) return;
  const current = document.documentElement.getAttribute('data-theme') === 'classic'
    ? 'classic'
    : document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const hint = translateUiText(themeToggleHint(current));
  toggle.title = hint;
  toggle.setAttribute('aria-label', hint);
  } catch (_) {}
}

function initTheme() {
  // Issue #317：首次安装默认走 classic（老番茄红），不再默认 M3 紫；
  // localStorage 里显式存过的 dark/light/classic 依然优先，不覆盖用户选择。
  try {
    // Clear the old session-only override from earlier versions. The top-bar
    // control now saves the same durable preference as the appearance settings.
    try { sessionStorage.removeItem('app_appearance_session'); } catch (_) {}
    const savedTheme = localStorage.getItem('theme');
    if (['light', 'classic'].includes(savedTheme)) {
      document.documentElement.setAttribute('data-theme', savedTheme);
    } else if (savedTheme === 'dark') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', DEFAULT_APP_THEME);
    }
  } catch (error) {
    console.warn('Theme initialization skipped:', error);
  }
  syncThemeToggleHint();
}

initTheme();
state.localSessionToken = readLocalSessionToken();
syncParaBadgeVisibility();

const DISGUISE_STORAGE_KEY = 'fanqie.disguise';
const PARA_BADGES_STORAGE_KEY = 'fanqie.reader.showParaBadges';
const PARA_ENABLED_STORAGE_KEY = 'fanqie.reader.paraCommentsEnabled';
const disguiseCalc = { entry: '0', pending: null, accumulator: null, fresh: true };

// Issue #375: the launcher entries the APK pre-declares. Android only allows an
// app to enable components it already shipped, so the picker can never offer an
// icon that was not built in; "default" restores the real MainActivity entry.
const LAUNCHER_SKINS = ['default', 'calculator', 'notes', 'weather'];

// Issue #375: how the disguise reaches the OS. Both sides are opt-in and both
// default to off, so nothing about the existing disguise changes until the user
// asks for it. Every call is fire-and-forget: a rejection (desktop, iOS, an
// unsupported OEM skin) must never break a settings save or a mode switch.
function applyDisguiseSkin(settings) {
  const skin = LAUNCHER_SKINS.includes(settings.launcherSkin) ? settings.launcherSkin : 'default';
  // api() 返回 Promise，失败是异步 reject，外层 try 抓不到，要在 Promise 上接 catch。
  const warn = (error) => console.warn('桌面图标伪装切换失败', error);
  try {
    Promise.resolve(api('set_launcher_disguise', { id: skin })).catch(warn);
  } catch (error) {
    warn(error);
  }
}

// Issue #375: the recents card shows the disguise title and the skin icon while
// the disguise is on, and the real title again once it is off. The task-card
// switch is separate because it is the only part that is instant and always
// works, and some users want the card to keep the real name.
function applyDisguiseCard(settings) {
  const warn = (error) => console.warn('最近任务卡片伪装切换失败', error);
  if (!settings.taskCardSkin) {
    try { Promise.resolve(api('clear_task_description')).catch(warn); } catch (error) { warn(error); }
    return;
  }
  const active = settings.enabled || isDisguiseActive();
  try {
    if (active) {
      Promise.resolve(api('set_task_description', {
        label: settings.title,
        icon: LAUNCHER_SKINS.includes(settings.launcherSkin) ? settings.launcherSkin : 'default',
      })).catch(warn);
    } else {
      Promise.resolve(api('clear_task_description')).catch(warn);
    }
  } catch (error) {
    warn(error);
  }
}

function applyDisguiseSurfaces(settings) {
  applyDisguiseSkin(settings);
  applyDisguiseCard(settings);
}

function readDisguiseSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISGUISE_STORAGE_KEY) || '{}');
    return {
      enabled: raw.enabled === true,
      title: String(raw.title || '计算器').slice(0, 24) || '计算器',
      pin: /^\d{4,12}$/.test(String(raw.pin || '')) ? String(raw.pin) : '',
      // Issue #375: new fields fall back to "off" on every older state file.
      launcherSkin: LAUNCHER_SKINS.includes(raw.launcherSkin) ? raw.launcherSkin : 'default',
      taskCardSkin: raw.taskCardSkin === true,
    };
  } catch (_) {
    return {
      enabled: false, title: '计算器', pin: '',
      launcherSkin: 'default', taskCardSkin: false,
    };
  }
}

function writeDisguiseSettings(patch) {
  const next = { ...readDisguiseSettings(), ...(patch || {}) };
  try { localStorage.setItem(DISGUISE_STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
  return next;
}

function applyDisguiseTitle(title) {
  const label = String(title || '计算器');
  document.title = label;
  try {
    const win = window.__TAURI__?.window?.getCurrentWindow?.();
    if (win && typeof win.setTitle === 'function') void win.setTitle(label);
  } catch (_) {}
}

function renderDisguiseDisplay() {
  if (dom.disguiseDisplay) dom.disguiseDisplay.textContent = disguiseCalc.entry;
}

function disguiseCalculate(left, op, right) {
  const a = Number(left); const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '错误';
  let result = 0;
  if (op === '+') result = a + b;
  else if (op === '-') result = a - b;
  else if (op === '*') result = a * b;
  else if (op === '/') {
    if (b === 0) return '错误';
    result = a / b;
  } else if (op === '%') {
    if (b === 0) return '错误';
    result = a % b;
  }
  const text = String(Number(result.toPrecision(12)));
  return text.length > 14 ? Number(result).toExponential(6) : text;
}

function disguisePressKey(key) {
  const settings = readDisguiseSettings();
  if (key === 'C') {
    disguiseCalc.entry = '0'; disguiseCalc.pending = null; disguiseCalc.accumulator = null; disguiseCalc.fresh = true;
  } else if (key === 'back') {
    disguiseCalc.entry = disguiseCalc.entry.length > 1 ? disguiseCalc.entry.slice(0, -1) : '0';
  } else if (key === '=') {
    // #312: no stored PIN means there is nothing to match against. A bare =
    // press must always offer a way out instead of trapping the user.
    if (!settings.pin) {
      exitDisguiseMode();
      return;
    }
    if (!disguiseCalc.pending && disguiseCalc.entry === settings.pin) {
      exitDisguiseMode();
      return;
    }
    if (disguiseCalc.pending && disguiseCalc.accumulator !== null) {
      disguiseCalc.entry = disguiseCalculate(disguiseCalc.accumulator, disguiseCalc.pending, disguiseCalc.entry);
      disguiseCalc.pending = null; disguiseCalc.accumulator = null; disguiseCalc.fresh = true;
    }
  } else if (['+', '-', '*', '/', '%'].includes(key)) {
    if (disguiseCalc.pending && disguiseCalc.accumulator !== null && !disguiseCalc.fresh) {
      disguiseCalc.entry = disguiseCalculate(disguiseCalc.accumulator, disguiseCalc.pending, disguiseCalc.entry);
    }
    disguiseCalc.accumulator = disguiseCalc.entry; disguiseCalc.pending = key; disguiseCalc.fresh = true;
  } else if (/^[0-9.]$/.test(key)) {
    if (disguiseCalc.fresh) { disguiseCalc.entry = key === '.' ? '0.' : key; disguiseCalc.fresh = false; }
    else if (key === '.' ? !disguiseCalc.entry.includes('.') : disguiseCalc.entry.replace(/[^0-9]/g, '').length < 12) {
      disguiseCalc.entry += key;
    }
  }
  renderDisguiseDisplay();
}

function enterDisguiseMode() {
  const settings = readDisguiseSettings();
  disguiseCalc.entry = '0'; disguiseCalc.pending = null; disguiseCalc.accumulator = null; disguiseCalc.fresh = true;
  renderDisguiseDisplay();
  applyDisguiseTitle(settings.title);
  dom.disguiseOverlay?.classList.remove('hidden');
  dom.disguiseOverlay?.setAttribute('aria-hidden', 'false');
  dom.disguiseOverlay?.setAttribute('aria-label', settings.title);
  // Issue #375: the recents card follows the disguise while it is on screen.
  applyDisguiseCard(settings);
}

function exitDisguiseMode() {
  document.title = '番茄小说下载器';
  try {
    const win = window.__TAURI__?.window?.getCurrentWindow?.();
    if (win && typeof win.setTitle === 'function') void win.setTitle('番茄小说下载器');
  } catch (_) {}
  dom.disguiseOverlay?.classList.add('hidden');
  dom.disguiseOverlay?.setAttribute('aria-hidden', 'true');
  // Issue #375: hand the recents card back to the real title. A launcher skin
  // still chosen in the settings survives this, which is intentional — the
  // desktop icon is not part of the disguise mode toggle.
  applyDisguiseCard(readDisguiseSettings());
}

function isDisguiseActive() {
  return Boolean(dom.disguiseOverlay && !dom.disguiseOverlay.classList.contains('hidden'));
}

function readShowParaBadges() {
  try {
    const raw = localStorage.getItem(PARA_BADGES_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch (_) {
    return true;
  }
}

function writeShowParaBadges(visible) {
  try { localStorage.setItem(PARA_BADGES_STORAGE_KEY, visible ? '1' : '0'); } catch (_) {}
  syncParaBadgeVisibility();
}

function syncReaderSimpleMode() {
  document.body.classList.toggle('reader-simple', Boolean(state.settingsForm.reader_simple_mode));
}

// Issue #369 / #372: the option size is now global — it scales the reader
// footer toolbar and every option button elsewhere in the app. "medium" is the
// untouched default, so only "small" and "large" touch the body class.
function syncOptionSize() {
  const size = READER_OPTION_SIZES.includes(state.settingsForm.reader_option_size)
    ? state.settingsForm.reader_option_size
    : 'medium';
  document.body.classList.toggle('app-option-size-small', size === 'small');
  document.body.classList.toggle('app-option-size-large', size === 'large');
  syncScrollTopButton();
}

function syncParaBadgeVisibility() {
  document.body.classList.toggle('hide-para-badges', !readShowParaBadges() || !readParaCommentsEnabled());
  if (dom.settingsShowParaBadges) {
    dom.settingsShowParaBadges.checked = readShowParaBadges();
    dom.settingsShowParaBadges.disabled = !readParaCommentsEnabled();
  }
  if (dom.settingsParaCommentsEnabled) dom.settingsParaCommentsEnabled.checked = readParaCommentsEnabled();
}

// #303 一键关闭段评：关掉后不拉计数、不渲染气泡、不显示段评按钮。
function readParaCommentsEnabled() {
  try {
    const raw = localStorage.getItem(PARA_ENABLED_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch (_) {
    return true;
  }
}

function writeParaCommentsEnabled(enabled) {
  try { localStorage.setItem(PARA_ENABLED_STORAGE_KEY, enabled ? '1' : '0'); } catch (_) {}
  syncParaBadgeVisibility();
  if (!enabled) {
    state.paraCommentCounts = Object.create(null);
    state.paraCommentCountsPending = Object.create(null);
  }
  decorateVisibleParaBubbles();
  updateReaderParaCommentsButton();
}

// 设置页里只存在本机的偏好（view_model.js 的 EXTRA_PREF_DEFAULTS）。
function readExtraPrefs() {
  try {
    return window.LocalBackendViewModel.loadExtraPrefs(window.localStorage);
  } catch (_) {
    return { ...(window.LocalBackendViewModel?.EXTRA_PREF_DEFAULTS || {}) };
  }
}

function writeExtraPrefs(patch) {
  let next = null;
  try {
    next = window.LocalBackendViewModel.saveExtraPrefs(window.localStorage, patch);
  } catch (_) {}
  window.FanqieSearchHistory?.refresh?.();
  syncExtraPrefsForm();
  return next || readExtraPrefs();
}

function syncExtraPrefsForm() {
  const prefs = readExtraPrefs();
  if (dom.settingsAutoCheckAppUpdate) dom.settingsAutoCheckAppUpdate.checked = prefs.auto_check_app_update;
  if (dom.settingsSearchHistoryEnabled) dom.settingsSearchHistoryEnabled.checked = prefs.search_history_enabled;
  if (dom.settingsReadingHistoryEnabled) dom.settingsReadingHistoryEnabled.checked = prefs.reading_history_enabled !== false;
  if (dom.settingsNavFoldMedia) dom.settingsNavFoldMedia.checked = prefs.nav_fold_media !== false;
  if (dom.settingsResumeSplit) dom.settingsResumeSplit.checked = prefs.resume_split === true;
  if (dom.settingsRecordDramaHistory) dom.settingsRecordDramaHistory.checked = prefs.record_drama_history !== false;
  if (dom.settingsRecordComicHistory) dom.settingsRecordComicHistory.checked = prefs.record_comic_history !== false;
  syncSettingsToggle(dom.settingsSearchHistoryLimit, String(prefs.search_history_limit));
  syncSettingsToggle(dom.settingsComicDefaultMode, prefs.comic_default_paged ? (prefs.comic_rtl ? 'paged_rtl' : 'paged') : 'scroll');
  syncSettingsToggle(dom.settingsComicDownloadFormat, ['cbz', 'pdf'].includes(prefs.comic_download_format) ? prefs.comic_download_format : 'images');
  if (dom.settingsComicAutoNext) {
    dom.settingsComicAutoNext.checked = prefs.comic_auto_next === true;
    // 跨话连续长条开着时「滑到底自动下一话」用不上：置灰但保留原来的选择，关掉长条后照旧生效。
    dom.settingsComicAutoNext.disabled = prefs.comic_continuous_strip === true;
  }
  if (dom.settingsComicContinuousStrip) {
    dom.settingsComicContinuousStrip.checked = prefs.comic_continuous_strip === true;
  }
  syncSettingsToggle(dom.settingsComicPreloadAhead, String(prefs.comic_preload_ahead));
  syncSettingsToggle(dom.settingsPlayerControlsIdle, String(prefs.player_controls_idle_seconds));
  const hiddenNav = new Set(String(prefs.hidden_nav_views || '').split(',').filter(Boolean));
  dom.settingsNavVisibility?.querySelectorAll?.('input[data-nav-view]').forEach((input) => {
    input.checked = !hiddenNav.has(input.dataset.navView);
  });
  applyNavVisibility(prefs);
}

// Issue #426: 隐藏用户不用的导航入口（只藏按钮，页面和数据都在），
// 剩下的按实际数量平分底栏宽度。
function applyNavVisibility(prefs = readExtraPrefs()) {
  const nav = document.getElementById('navList');
  if (!nav?.querySelectorAll) return;
  const hidden = new Set(String(prefs?.hidden_nav_views || '').split(',').filter(Boolean));
  const android = document.body?.classList?.contains('android-shell') === true;
  // #522：书城/短剧/漫画默认折成一个「内容」入口，用户可以在设置里关掉折叠。
  const fold = prefs?.nav_fold_media !== false;
  let visible = 0;
  nav.querySelectorAll('.nav-item').forEach((item) => {
    if (item.dataset.navGroup === 'media') item.hidden = !android || !fold;
    else if (item.dataset.navAction === 'resume-current') item.hidden = hidden.has('resume');
    // 「继续播放」只在设置里拆开两个入口后才存在，否则一直藏着。
    else if (item.dataset.navAction === 'resume-watch') {
      item.hidden = hidden.has('resume_watch') || prefs?.resume_split !== true;
    }
    else if (item.dataset.view) {
      item.hidden = hidden.has(item.dataset.view) || (android && fold && isMediaHubView(item.dataset.view));
    }
    // Issue #501/#519: the continue entry has no view and is hidden by its own logic.
    if (!item.hidden) visible += 1;
  });
  document.querySelectorAll('[data-media-nav-choice]').forEach((choice) => {
    choice.hidden = choice.dataset.mediaNavChoice !== 'discover' && hidden.has(choice.dataset.mediaNavChoice);
  });
  nav.style?.setProperty?.('--nav-columns', String(Math.max(visible, 1)));
  syncMediaHubLabel();
}

// 「恢复默认」只恢复当前分类；保存目录、下载渠道、账号、伪装、快捷键和托盘不动。
async function resetSettingsCategoryDefaults() {
  const category = state.settingsCategory || 'download';
  const plan = window.LocalBackendViewModel?.settingsResetPlan?.(category);
  if (!plan) return;
  const confirmed = await showConfirm({
    title: '恢复默认设置',
    message: '把当前分类的设置恢复为默认值？保存目录、账号登录、应用伪装、快捷键和托盘不会改动。',
    confirmText: '恢复默认',
  });
  if (!confirmed) return;
  if (Object.keys(plan.form).length) {
    if (!state.settingsLoaded) {
      showToast('设置还没读取完成，请稍后再试', 'error');
      return;
    }
    updateSettingsPreferences(plan.form);
    if (Object.hasOwn(plan.form, 'app_appearance') && typeof persistResolvedAppTheme === 'function') persistResolvedAppTheme();
    if (Object.hasOwn(plan.form, 'app_accent') && typeof persistResolvedAppAccent === 'function') persistResolvedAppAccent();
    if (Object.hasOwn(plan.form, 'app_density') && typeof persistResolvedAppDensity === 'function') persistResolvedAppDensity();
  }
  if (Object.keys(plan.extra).length) writeExtraPrefs(plan.extra);
  if (Object.hasOwn(plan.local, 'para_comments_enabled')) writeParaCommentsEnabled(plan.local.para_comments_enabled);
  if (Object.hasOwn(plan.local, 'show_para_badges')) {
    writeShowParaBadges(plan.local.show_para_badges);
    decorateVisibleParaBubbles();
  }
  // 原来放在“实验功能”里的本机开关，跟着各自所在的分类一起恢复。
  if (Object.hasOwn(plan.local, 'discover_enhanced')) setDiscoverEnhanced(plan.local.discover_enhanced);
  if (Object.hasOwn(plan.local, 'shelf_enhanced')) setShelfEnhanced(plan.local.shelf_enhanced);
  if (Object.hasOwn(plan.local, 'shelf_status_filter')) setShelfStatusFilter(plan.local.shelf_status_filter);
  if (Object.hasOwn(plan.local, 'shelf_stalled_days')) setShelfStalledDays(plan.local.shelf_stalled_days);
  if (Object.hasOwn(plan.local, 'txt_import_enhanced')) setTxtImportEnhanced(plan.local.txt_import_enhanced);
  if (Object.hasOwn(plan.local, 'audio_download')) setAudioDownload(plan.local.audio_download);
  if (Object.hasOwn(plan.local, 'listen_native_media')) {
    // 听书锁屏和后台控制的默认值看平台（只有 Android 默认打开），所以删掉存的值让它回到平台默认。
    try { localStorage.removeItem(LISTEN_NATIVE_MEDIA_STORAGE_KEY); } catch (_) { /* 存储不可用时不动 */ }
    if (dom.settingsListenNativeMedia) dom.settingsListenNativeMedia.checked = listenNativeMediaEnabled();
    window.FanqieListen?.refreshNativeMedia?.();
  }
  renderSettings();
  showToast('已恢复默认设置', 'success');
}

function syncDisguiseSettingsForm() {  const settings = readDisguiseSettings();
  if (dom.settingsDisguiseEnabled) dom.settingsDisguiseEnabled.checked = settings.enabled;
  if (dom.settingsDisguiseTitle) dom.settingsDisguiseTitle.value = settings.title === '计算器' ? '' : settings.title;
  if (dom.settingsDisguisePin) dom.settingsDisguisePin.value = settings.pin;
  // Issue #375: the launcher skin is an opt-in incremental switch, so the form
  // keeps showing "原样" until the user actually picks a disguise. Only the
  // Android client can swap the real launcher entry; everywhere else the switch
  // is disabled instead of silently ignoring the click.
  syncSettingsToggle(dom.settingsLauncherSkin, settings.launcherSkin);
  disableSettingsToggle(dom.settingsLauncherSkin, !isAndroidShell());
  if (dom.settingsTaskCardSkin) {
    // The recents card follows the chosen launcher skin, so without a skin
    // there is nothing to disguise.
    dom.settingsTaskCardSkin.checked = settings.taskCardSkin;
    dom.settingsTaskCardSkin.disabled = !isAndroidShell() || settings.launcherSkin === 'default';
  }
  if (dom.settingsTaskCardSkinHint) {
    dom.settingsTaskCardSkinHint.textContent = translateUiText(settings.launcherSkin === 'default'
      ? '先选择桌面图标，再决定是否同时伪装最近任务卡片。'
      : '伪装图标后，最近任务卡片仍会显示真实应用名，可在此一并改掉。');
  }
}

async function bootstrap() {
  try {
    // Issue #362: these used to run outside the try. One exception here (an
    // old WebView without String.prototype.replaceAll) left the overlay on
    // "正在建立本地连接并同步状态..." forever; now it falls through to the catch
    // below, which reveals the shell and reports the error.
    attachEvents();
    // Issue #426: hidden nav entries stay hidden from the first paint.
    applyNavVisibility();
    setDiscoverPane('search');
    // Issue #388: never paint the real shell before the startup page is known.
    // `loadBootstrap()` applies `startup_page` a moment later, and switching the
    // view afterwards is exactly the "意外的延后渲染" the user reported — the
    // search page flashed first and then got replaced. Keep the boot overlay up
    // until the startup page is applied; a longer 加载中 is the honest trade.
    setView('discover', { startup: true, deferReady: true });
    renderAppState();
    setBootMessage('正在连接实时状态...');
    // A backgrounded WebView or browser tab may not receive an animation
    // frame. The shell is already rendered at this point, so commit readiness
    // immediately instead of leaving the boot overlay visible indefinitely.
    connectStateStream();
    // #312: a stored enabled:true without a PIN is an unrecoverable trap
    // (e.g. from an older build). Never auto-enter; reset the flag instead.
    if (readDisguiseSettings().enabled) {
      if (readDisguiseSettings().pin) enterDisguiseMode();
      else writeDisguiseSettings({ enabled: false });
    }
    // Issue #375: an opt-in launcher skin survives a restart, so the desktop
    // entry it enabled stays enabled after the app is killed and relaunched.
    // Without this the re-created process would leave the real icon enabled and
    // the fake one dangling, i.e. two entries.
    applyDisguiseSkin(readDisguiseSettings());
    window.setTimeout(() => {
      if (state.app) return;
      setBootMessage('正在同步本地任务与历史记录...');
      void (async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await loadBootstrap();
            // loadBootstrap -> applyStartupPage owns the first real paint.
            return;
          } catch (error) {
            const message = String(error?.message || '');
            // api() 已把启动期错误换成人话并打上 code，这里按 code 判断。
            if (isBackendStartingError(error) && attempt < 2) {
              await sleepMs(800 * (attempt + 1));
              if (state.app) return;
              continue;
            }
            // Every retry failed: the overlay must not hang forever. Fall back
            // to the default page and reveal the shell.
            showToast(friendlyDispatchErrorMessage(message), 'error');
            applyStartupPage();
            setAppReady();
            return;
          }
        }
      })();
    }, 1500);
  } catch (error) {
    try {
      applyStartupPage();
    } finally {
      setAppReady();
      showErrorToast(error, '启动失败');
    }
  }
}

void bootstrap();

// Issue #433：墨水屏界面优化。按设备保存在本机（墨水屏是这台设备的属性，不跟备份走），默认关闭。
const EINK_UI_KEY = 'fanqie.eink_ui';

function readEinkUiPrefs() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(EINK_UI_KEY) || '{}');
    return { enabled: raw.enabled === true, bold: raw.bold === true, border: raw.border === true };
  } catch (_) {
    return { enabled: false, bold: false, border: false };
  }
}

function applyEinkUiPrefs(prefs = readEinkUiPrefs()) {
  const root = document.documentElement;
  const set = (name, on) => (on ? root.setAttribute(name, 'on') : root.removeAttribute(name));
  set('data-eink-ui', prefs.enabled);
  set('data-eink-bold', prefs.enabled && prefs.bold);
  set('data-eink-border', prefs.enabled && prefs.border);
  const enabled = document.getElementById('einkUiEnabled');
  const bold = document.getElementById('einkUiBold');
  const border = document.getElementById('einkUiBorder');
  if (enabled) enabled.checked = prefs.enabled;
  for (const [input, value] of [[bold, prefs.bold], [border, prefs.border]]) {
    if (!input) continue;
    input.checked = value;
    input.disabled = !prefs.enabled;
  }
}

function bindEinkUiSettings() {
  const ids = { enabled: 'einkUiEnabled', bold: 'einkUiBold', border: 'einkUiBorder' };
  for (const [key, id] of Object.entries(ids)) {
    document.getElementById(id)?.addEventListener('change', (event) => {
      const prefs = { ...readEinkUiPrefs(), [key]: event.target.checked };
      try { window.localStorage.setItem(EINK_UI_KEY, JSON.stringify(prefs)); } catch (_) { /* 存不了就只在这次生效 */ }
      applyEinkUiPrefs(prefs);
    });
  }
  applyEinkUiPrefs();
}

if (typeof document !== 'undefined' && document.getElementById) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEinkUiSettings, { once: true });
  else bindEinkUiSettings();
}

// Issue #472：手机上页面两边留白太宽。设置 → 外观里用滑块自己调卡片离屏幕边缘的距离（0–24px），
// 只存本机，默认 18px（和原来一样）。2026.11.15-633 的“窄边距”开关打开过的，升级后换成 6px。
const MOBILE_GUTTER_KEY = 'fanqie.mobile_gutter';
const LEGACY_NARROW_GUTTERS_KEY = 'fanqie.narrow_gutters';
const MOBILE_GUTTER_DEFAULT = 18;
const MOBILE_GUTTER_MIN = 0;
const MOBILE_GUTTER_MAX = 24;
const MOBILE_GUTTER_LEGACY_NARROW = 6;
// 和 appearance.css 里 #472 的 @media 条件保持一致：只有这时滑块才起作用。
const MOBILE_GUTTER_MEDIA = '(max-width: 720px) and (orientation: portrait)';

function clampMobileGutter(value) {
  if (value === null || value === undefined || value === '') return MOBILE_GUTTER_DEFAULT;
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return MOBILE_GUTTER_DEFAULT;
  return Math.min(MOBILE_GUTTER_MAX, Math.max(MOBILE_GUTTER_MIN, number));
}

function readMobileGutter() {
  try {
    const storage = window.localStorage;
    const saved = storage.getItem(MOBILE_GUTTER_KEY);
    if (saved !== null) return clampMobileGutter(saved);
    if (storage.getItem(LEGACY_NARROW_GUTTERS_KEY) === 'on') {
      // 老的“窄边距”开关：打开时卡片离边缘 6px，换成滑块上的 6px。
      try {
        storage.setItem(MOBILE_GUTTER_KEY, String(MOBILE_GUTTER_LEGACY_NARROW));
        storage.removeItem(LEGACY_NARROW_GUTTERS_KEY);
      } catch (_) { /* 存不了就下次再换 */ }
      return MOBILE_GUTTER_LEGACY_NARROW;
    }
  } catch (_) { /* 读不了就用默认值 */ }
  return MOBILE_GUTTER_DEFAULT;
}

function applyMobileGutter(value = readMobileGutter()) {
  const gutter = clampMobileGutter(value);
  const root = document.documentElement;
  if (gutter === MOBILE_GUTTER_DEFAULT) {
    root.removeAttribute('data-mobile-gutter');
    root.style.removeProperty('--mobile-gutter');
  } else {
    root.setAttribute('data-mobile-gutter', 'custom');
    root.style.setProperty('--mobile-gutter', `${gutter}px`);
  }
  const input = document.getElementById('mobileGutterRange');
  if (input && String(input.value) !== String(gutter)) input.value = String(gutter);
  const output = document.getElementById('mobileGutterValue');
  if (output) output.textContent = `${gutter}px`;
  return gutter;
}

function saveMobileGutter(value) {
  const gutter = clampMobileGutter(value);
  try {
    if (gutter === MOBILE_GUTTER_DEFAULT) window.localStorage.removeItem(MOBILE_GUTTER_KEY);
    else window.localStorage.setItem(MOBILE_GUTTER_KEY, String(gutter));
    window.localStorage.removeItem(LEGACY_NARROW_GUTTERS_KEY);
  } catch (_) { /* 存不了就只在这次生效 */ }
  return gutter;
}

// 平板、手机横屏时边距设置不起作用：滑块照样显示，但变灰不可拖动，下面显示“只在手机竖屏时生效”。
function mobileGutterApplies() {
  try {
    const query = window.matchMedia?.(MOBILE_GUTTER_MEDIA);
    return query ? query.matches === true : true;
  } catch (_) {
    return true;
  }
}

function syncMobileGutterAvailability(applies = mobileGutterApplies()) {
  const active = applies === true;
  const input = document.getElementById('mobileGutterRange');
  if (input) input.disabled = !active;
  const reset = document.getElementById('mobileGutterReset');
  if (reset) reset.disabled = !active;
  const hint = document.getElementById('mobileGutterInactiveHint');
  if (hint) hint.hidden = active;
  const box = document.getElementById('mobileGutterSettings');
  if (box) {
    box.classList?.toggle('is-inactive', !active);
    if (active) box.removeAttribute?.('aria-disabled');
    else box.setAttribute?.('aria-disabled', 'true');
  }
  return active;
}

function watchMobileGutterAvailability() {
  // 转屏、窗口变宽变窄时马上切换，不用重新进设置页。
  const sync = () => syncMobileGutterAvailability();
  let query = null;
  try { query = window.matchMedia?.(MOBILE_GUTTER_MEDIA) || null; } catch (_) { query = null; }
  if (query?.addEventListener) query.addEventListener('change', sync);
  else if (query?.addListener) query.addListener(sync);
  // 个别 WebView 转屏时不发 matchMedia 的 change，再补两个兜底事件。
  window.addEventListener?.('orientationchange', sync);
  window.addEventListener?.('resize', sync);
  sync();
}

function bindMobileGutterSettings() {
  const input = document.getElementById('mobileGutterRange');
  // 拖动时实时预览，松手后存下来。
  input?.addEventListener('input', (event) => applyMobileGutter(event.target.value));
  input?.addEventListener('change', (event) => applyMobileGutter(saveMobileGutter(event.target.value)));
  document.getElementById('mobileGutterReset')?.addEventListener('click', () => {
    applyMobileGutter(saveMobileGutter(MOBILE_GUTTER_DEFAULT));
  });
  applyMobileGutter();
  watchMobileGutterAvailability();
}

if (typeof document !== 'undefined' && document.getElementById) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindMobileGutterSettings, { once: true });
  else bindMobileGutterSettings();
}

// Issue #432：个别机型量不准系统栏高度，顶部被状态栏挡、底栏和导航栏重叠。手动补留白，只存本机，默认 0。
const USER_INSETS_KEY = 'fanqie.user_insets';

// Issue #517：负值表示「收窄」预留的那条带子。个别 ROM 把系统栏量多了（荣耀 500 上
// 顶部一次留了两条），光能加不能减的话用户只能靠改代码。下限 -48 是够覆盖一条状态
// 栏的量，再多就会把内容顶到状态栏/导航栏底下。
const USER_INSET_MIN = -48;
const USER_INSET_MAX = 120;

function clampUserInset(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(USER_INSET_MAX, Math.max(USER_INSET_MIN, number)) : 0;
}

function readUserInsets() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(USER_INSETS_KEY) || '{}');
    return { top: clampUserInset(raw.top), bottom: clampUserInset(raw.bottom) };
  } catch (_) {
    return { top: 0, bottom: 0 };
  }
}

function applyUserInsets(insets = readUserInsets()) {
  const root = document.documentElement;
  for (const side of ['top', 'bottom']) {
    // #517：负值也要写进去，只在恰好为 0 时清掉变量。
    if (insets[side] !== 0) root.style.setProperty(`--user-inset-${side}`, `${insets[side]}px`);
    else root.style.removeProperty(`--user-inset-${side}`);
  }
  const top = document.getElementById('settingsUserInsetTop');
  const bottom = document.getElementById('settingsUserInsetBottom');
  if (top && document.activeElement !== top) top.value = String(insets.top);
  if (bottom && document.activeElement !== bottom) bottom.value = String(insets.bottom);
}

function bindUserInsetSettings() {
  for (const [side, id] of [['top', 'settingsUserInsetTop'], ['bottom', 'settingsUserInsetBottom']]) {
    document.getElementById(id)?.addEventListener('change', (event) => {
      const insets = { ...readUserInsets(), [side]: clampUserInset(event.target.value) };
      event.target.value = String(insets[side]);
      try { window.localStorage.setItem(USER_INSETS_KEY, JSON.stringify(insets)); } catch (_) { /* 存不了就只在这次生效 */ }
      applyUserInsets(insets);
      if (typeof logLayoutDiagnostics === 'function') logLayoutDiagnostics('user-insets');
    });
  }
  applyUserInsets();
}

if (typeof document !== 'undefined' && document.getElementById) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindUserInsetSettings, { once: true });
  else bindUserInsetSettings();
}

// Issue #509：书架详情页最后几行被底部导航栏挡住。各机型的系统栏高度、是否半透明、
// 谁在滚动都不一样，与其猜一个断点，不如把详情页的底部留白交给用户自己拖。
// 默认 0 = 现有表现；只作用于详情页，不动 #432 那个全局「额外底部留白」，
// 免得为一个页面把其他页面也顶开。只存本机。
const DETAIL_BOTTOM_INSET_KEY = 'fanqie.detail_bottom_inset';
const DETAIL_BOTTOM_INSET_DEFAULT = 0;
const DETAIL_BOTTOM_INSET_MAX = 160;

function clampDetailBottomInset(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DETAIL_BOTTOM_INSET_DEFAULT;
  return Math.min(DETAIL_BOTTOM_INSET_MAX, Math.max(0, number));
}

function readDetailBottomInset() {
  try {
    const saved = window.localStorage.getItem(DETAIL_BOTTOM_INSET_KEY);
    if (saved !== null) return clampDetailBottomInset(saved);
  } catch (_) { /* 读不了就用默认值 */ }
  return DETAIL_BOTTOM_INSET_DEFAULT;
}

function applyDetailBottomInset(value = readDetailBottomInset()) {
  const inset = clampDetailBottomInset(value);
  const root = document.documentElement;
  if (inset > 0) root.style.setProperty('--detail-nav-inset-extra', `${inset}px`);
  else root.style.removeProperty('--detail-nav-inset-extra');
  const input = document.getElementById('settingsDetailBottomInset');
  if (input && document.activeElement !== input) input.value = String(inset);
  const output = document.getElementById('settingsDetailBottomInsetValue');
  if (output) output.textContent = `${inset}px`;
  return inset;
}

function saveDetailBottomInset(value) {
  const inset = clampDetailBottomInset(value);
  try {
    if (inset === DETAIL_BOTTOM_INSET_DEFAULT) window.localStorage.removeItem(DETAIL_BOTTOM_INSET_KEY);
    else window.localStorage.setItem(DETAIL_BOTTOM_INSET_KEY, String(inset));
  } catch (_) { /* 存不了就只在这次生效 */ }
  return inset;
}

function bindDetailBottomInsetSettings() {
  const input = document.getElementById('settingsDetailBottomInset');
  // 拖动时实时预览，松手后存下来。
  input?.addEventListener('input', (event) => applyDetailBottomInset(event.target.value));
  input?.addEventListener('change', (event) => applyDetailBottomInset(saveDetailBottomInset(event.target.value)));
  document.getElementById('settingsDetailBottomInsetReset')?.addEventListener('click', () => {
    applyDetailBottomInset(saveDetailBottomInset(DETAIL_BOTTOM_INSET_DEFAULT));
  });
  applyDetailBottomInset();
}

if (typeof document !== 'undefined' && document.getElementById) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindDetailBottomInsetSettings, { once: true });
  else bindDetailBottomInsetSettings();
}
