import { TRANSLATIONS } from './i18n.js';

const API_TIMEOUT_MS = 150_000;
const AUTO_REFRESH_MS = 10 * 60 * 1000;
const STORIES_PAGE_SIZE = 15;
const MIX_PER_SOURCE = 3;

const STORAGE_KEYS = {
  theme: 'local-news-theme',
  density: 'local-news-density',
  sortMode: 'local-news-sort-mode-v2',
  lang: 'local-news-lang',
  sourcesBackup: 'local-news-sources-backup',
  savedBackup: 'local-news-saved-backup',
};
const MAX_SAVED_BACKUP_IDS = 500;

const darkMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

function initialTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme);
  if (saved === 'light' || saved === 'dark') return saved;
  return 'light';
}

function initialLang() {
  const saved = localStorage.getItem(STORAGE_KEYS.lang);
  if (saved === 'sr' || saved === 'en') return saved;
  return 'en';
}

const state = {
  articles: [],
  sources: [],
  meta: { lastRefreshAt: null, lastAttemptAt: null, newCount: 0, savedCount: 0 },
  loading: true,
  initializing: false,
  restoring: false,
  refreshing: false,
  refreshingSourceIds: new Set(),
  adding: false,
  loadError: false,
  removeTarget: null,
  editTarget: null,
  selectedSourceId: null,
  selectedCategory: '',
  filterMode: 'all', // 'all' | 'unread' | 'saved'
  searchQuery: '',
  sortMode: localStorage.getItem(STORAGE_KEYS.sortMode) === 'mixed' ? 'mixed' : 'latest',
  density: localStorage.getItem(STORAGE_KEYS.density) === 'compact' ? 'compact' : 'cards',
  theme: initialTheme(),
  lang: initialLang(),
  visibleCount: STORIES_PAGE_SIZE,
};

function t(key, ...args) {
  const dict = TRANSLATIONS[state.lang] || TRANSLATIONS.en;
  const val = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  return typeof val === 'function' ? val(...args) : val;
}

const elements = {
  themeColorMeta: document.querySelector('#themeColorMeta'),
  dynamicFavicon: document.querySelector('#dynamicFavicon'),
  langToggleButton: document.querySelector('#langToggleButton'),
  langToggleLabel: document.querySelector('#langToggleLabel'),
  themeToggleButton: document.querySelector('#themeToggleButton'),
  themeIcon: document.querySelector('#themeIcon use'),
  themeToggleLabel: document.querySelector('#themeToggleLabel'),
  quitServerButton: document.querySelector('#quitServerButton'),
  brandTagline: document.querySelector('#brandTagline'),
  heroEyebrow: document.querySelector('#heroEyebrow'),
  heroTitleLine1: document.querySelector('#heroTitleLine1'),
  heroTitleLine2: document.querySelector('#heroTitleLine2'),
  heroText: document.querySelector('#heroText'),
  sourceUrlLabel: document.querySelector('#sourceUrlLabel'),
  sourceHint: document.querySelector('#sourceHint'),
  privacyStrong: document.querySelector('#privacyStrong'),
  privacyBody: document.querySelector('#privacyBody'),
  sourcesTitle: document.querySelector('#sourcesTitle'),
  importSourcesLabel: document.querySelector('#importSourcesLabel'),
  storiesTitle: document.querySelector('#storiesTitle'),
  allSourcesLabel: document.querySelector('#allSourcesLabel'),
  autoRefreshNote: document.querySelector('#autoRefreshNote'),
  filterAllButton: document.querySelector('#filterAllButton'),
  filterUnreadButton: document.querySelector('#filterUnreadButton'),
  filterSavedButton: document.querySelector('#filterSavedButton'),
  footerLeft: document.querySelector('#footerLeft'),
  removeDialogTitle: document.querySelector('#removeDialogTitle'),
  removeDialogBody: document.querySelector('#removeDialogBody'),
  removeCancelButton: document.querySelector('#removeCancelButton'),
  editSourceDialogTitle: document.querySelector('#editSourceDialogTitle'),
  editNameLabel: document.querySelector('#editNameLabel'),
  editCategoryLabel: document.querySelector('#editCategoryLabel'),
  editCancelButton: document.querySelector('#editCancelButton'),
  editSaveButton: document.querySelector('#editSaveButton'),
  quitDialogTitle: document.querySelector('#quitDialogTitle'),
  quitDialogBody: document.querySelector('#quitDialogBody'),
  quitCancelButton: document.querySelector('#quitCancelButton'),
  quitConfirmButton: document.querySelector('#quitConfirmButton'),
  addSourceForm: document.querySelector('#addSourceForm'),
  sourceUrl: document.querySelector('#sourceUrl'),
  sourceFormMessage: document.querySelector('#sourceFormMessage'),
  addSourceButton: document.querySelector('#addSourceButton'),
  addSourceLabel: document.querySelector('#addSourceButton .button-label'),
  refreshButton: document.querySelector('#refreshButton'),
  refreshButtonLabel: document.querySelector('#refreshButton span:last-child'),
  refreshStatus: document.querySelector('#refreshStatus'),
  statusText: document.querySelector('#statusText'),
  sourceCount: document.querySelector('#sourceCount'),
  sourcesHint: document.querySelector('#sourcesHint'),
  categoryBar: document.querySelector('#categoryBar'),
  sourceList: document.querySelector('#sourceList'),
  importFileInput: document.querySelector('#importFileInput'),
  importSourcesButton: document.querySelector('#importSourcesButton'),
  exportOpmlButton: document.querySelector('#exportOpmlButton'),
  exportJsonButton: document.querySelector('#exportJsonButton'),
  storyGrid: document.querySelector('#storyGrid'),
  feedSummary: document.querySelector('#feedSummary'),
  newCount: document.querySelector('#newCount'),
  markAllReadButton: document.querySelector('#markAllReadButton'),
  markAllReadLabel: document.querySelector('#markAllReadLabel'),
  clearSourceFilter: document.querySelector('#clearSourceFilter'),
  searchInput: document.querySelector('#searchInput'),
  clearSearchButton: document.querySelector('#clearSearchButton'),
  filterButtons: [...document.querySelectorAll('.segment-button[data-filter]')],
  savedCountBadge: document.querySelector('#savedCountBadge'),
  sortModeButton: document.querySelector('#sortModeButton'),
  sortModeLabel: document.querySelector('#sortModeLabel'),
  densityButton: document.querySelector('#densityButton'),
  densityIcon: document.querySelector('#densityIcon use'),
  densityLabel: document.querySelector('#densityLabel'),
  listMore: document.querySelector('#listMore'),
  showMoreButton: document.querySelector('#showMoreButton'),
  showMoreLabel: document.querySelector('#showMoreLabel'),
  showLessButton: document.querySelector('#showLessButton'),
  emptyState: document.querySelector('#emptyState'),
  emptyTitle: document.querySelector('#emptyTitle'),
  emptyText: document.querySelector('#emptyText'),
  emptyAction: document.querySelector('#emptyAction'),
  footerNote: document.querySelector('#footerNote'),
  toastStack: document.querySelector('#toastStack'),
  removeDialog: document.querySelector('#removeDialog'),
  removeSourceName: document.querySelector('#removeSourceName'),
  confirmRemoveButton: document.querySelector('#confirmRemoveButton'),
  editSourceDialog: document.querySelector('#editSourceDialog'),
  editSourceUrl: document.querySelector('#editSourceUrl'),
  editSourceNameInput: document.querySelector('#editSourceNameInput'),
  editSourceCategoryInput: document.querySelector('#editSourceCategoryInput'),
  quitDialog: document.querySelector('#quitDialog'),
  sourceChipTemplate: document.querySelector('#sourceChipTemplate'),
  storyCardTemplate: document.querySelector('#storyCardTemplate'),
  skeletonTemplate: document.querySelector('#skeletonTemplate'),
};

class ApiError extends Error {
  constructor(message, code = 'API_ERROR', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

/* ==========================================================================
   Theme, Language, Density, PWA Service Worker & Unread App Badging
   ========================================================================== */

function applyTheme() {
  const isDark = state.theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  if (elements.themeColorMeta) {
    elements.themeColorMeta.content = isDark ? '#11161d' : '#eef4fa';
  }
  // Show the opposite mode on the button so clicking it is immediately obvious.
  elements.themeIcon?.setAttribute('href', isDark ? '#i-sun' : '#i-moon');
  if (elements.themeToggleLabel) {
    elements.themeToggleLabel.textContent = isDark ? t('lightThemeLabel') : t('darkThemeLabel');
  }
  elements.themeToggleButton?.setAttribute(
    'title',
    isDark ? t('switchToLightTitle') : t('switchToDarkTitle'),
  );
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(STORAGE_KEYS.theme, state.theme);
  applyTheme();
}

function applyLanguage() {
  document.documentElement.lang = state.lang;
  if (elements.langToggleLabel) {
    elements.langToggleLabel.textContent = state.lang === 'en' ? 'SR' : 'EN';
  }
  elements.langToggleButton?.setAttribute('title', t('langSwitchTitle'));
  elements.quitServerButton?.setAttribute('title', t('quitServerTitle'));
  elements.quitServerButton?.setAttribute('aria-label', t('quitServerTitle'));

  if (elements.brandTagline) elements.brandTagline.textContent = t('brandTagline');
  if (elements.heroEyebrow) elements.heroEyebrow.textContent = t('eyebrow');
  if (elements.heroTitleLine1) elements.heroTitleLine1.textContent = t('heroTitleLine1');
  if (elements.heroTitleLine2) elements.heroTitleLine2.textContent = t('heroTitleLine2');
  if (elements.heroText) elements.heroText.textContent = t('heroText');
  if (elements.sourceUrlLabel) elements.sourceUrlLabel.textContent = t('addWebsiteLabel');
  if (elements.sourceUrl) elements.sourceUrl.placeholder = t('addWebsitePlaceholder');
  if (elements.sourceHint) elements.sourceHint.textContent = t('sourceHint');
  if (elements.privacyStrong) elements.privacyStrong.textContent = t('privacyStrong');
  if (elements.privacyBody) elements.privacyBody.textContent = t('privacyBody');
  if (elements.sourcesTitle) elements.sourcesTitle.textContent = t('sourcesTitle');
  if (elements.importSourcesLabel) elements.importSourcesLabel.textContent = t('importBtn');
  elements.importSourcesButton?.setAttribute('title', t('importTitle'));
  elements.exportOpmlButton?.setAttribute('title', t('exportOpmlTitle'));
  elements.exportJsonButton?.setAttribute('title', t('exportJsonTitle'));
  if (elements.storiesTitle) elements.storiesTitle.textContent = t('latestStoriesTitle');
  if (elements.allSourcesLabel) elements.allSourcesLabel.textContent = t('allSourcesBtn');
  if (elements.autoRefreshNote) elements.autoRefreshNote.textContent = t('autoRefreshNote');
  if (elements.searchInput) elements.searchInput.placeholder = t('searchPlaceholder');
  if (elements.filterAllButton) elements.filterAllButton.textContent = t('filterAll');
  if (elements.filterUnreadButton) elements.filterUnreadButton.textContent = t('filterUnread');
  const savedLabelSpan = elements.filterSavedButton?.querySelector('span:first-child');
  if (savedLabelSpan) savedLabelSpan.textContent = t('filterSaved');
  if (elements.showLessButton) elements.showLessButton.textContent = t('showLessBtn', STORIES_PAGE_SIZE);
  if (elements.footerLeft) elements.footerLeft.textContent = t('footerLeft');
  if (elements.footerNote) elements.footerNote.textContent = t('footerNote');

  if (elements.removeDialogTitle) elements.removeDialogTitle.textContent = t('removeDialogTitle');
  if (elements.removeDialogBody) elements.removeDialogBody.textContent = t('removeDialogBody');
  if (elements.removeCancelButton) elements.removeCancelButton.textContent = t('cancelBtn');
  if (elements.confirmRemoveButton) elements.confirmRemoveButton.textContent = t('removeDialogConfirm');

  if (elements.editSourceDialogTitle) elements.editSourceDialogTitle.textContent = t('editDialogTitle');
  if (elements.editNameLabel) elements.editNameLabel.textContent = t('editNameLabel');
  if (elements.editSourceNameInput) elements.editSourceNameInput.placeholder = t('editNamePlaceholder');
  if (elements.editCategoryLabel) elements.editCategoryLabel.textContent = t('editCategoryLabel');
  if (elements.editSourceCategoryInput) elements.editSourceCategoryInput.placeholder = t('editCategoryPlaceholder');
  if (elements.editCancelButton) elements.editCancelButton.textContent = t('cancelBtn');
  if (elements.editSaveButton) elements.editSaveButton.textContent = t('editDialogSave');

  if (elements.quitDialogTitle) elements.quitDialogTitle.textContent = t('quitDialogTitle');
  if (elements.quitDialogBody) elements.quitDialogBody.textContent = t('quitDialogBody');
  if (elements.quitCancelButton) elements.quitCancelButton.textContent = t('cancelBtn');
  if (elements.quitConfirmButton) elements.quitConfirmButton.textContent = t('quitDialogConfirm');

  applyTheme();
  applyDensity();
  applySortModeUI();
  render();
}

function toggleLanguage() {
  state.lang = state.lang === 'en' ? 'sr' : 'en';
  localStorage.setItem(STORAGE_KEYS.lang, state.lang);
  applyLanguage();
}

function applyDensity() {
  const compact = state.density === 'compact';
  elements.storyGrid.classList.toggle('is-compact', compact);
  elements.densityButton.classList.toggle('is-active', compact);
  elements.densityIcon?.setAttribute('href', compact ? '#i-grid' : '#i-list');
  elements.densityLabel.textContent = compact ? t('cardsLabel') : t('compactLabel');
}

function toggleDensity() {
  state.density = state.density === 'compact' ? 'cards' : 'compact';
  localStorage.setItem(STORAGE_KEYS.density, state.density);
  applyDensity();
}

function applySortModeUI() {
  const mixed = state.sortMode === 'mixed';
  elements.sortModeButton.hidden = Boolean(state.selectedSourceId);
  elements.sortModeButton.classList.toggle('is-active', mixed);
  elements.sortModeLabel.textContent = mixed ? t('mixLabel', MIX_PER_SOURCE) : t('newestFirstLabel');
}

function toggleSortMode() {
  state.sortMode = state.sortMode === 'mixed' ? 'latest' : 'mixed';
  localStorage.setItem(STORAGE_KEYS.sortMode, state.sortMode);
  applySortModeUI();
  renderArticles();
  updateCounters();
}

// Dynamic favicon + Navigator App Badging API (Windows pinned PWA taskbar icon)
let baseFaviconImage = null;
let lastBadgedCount = -1;

function loadBaseFavicon() {
  if (baseFaviconImage) return Promise.resolve(baseFaviconImage);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      baseFaviconImage = img;
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = '/assets/icon-128.png';
  });
}

async function updateFaviconBadge(count) {
  if (!elements.dynamicFavicon) return;
  if (count <= 0) {
    elements.dynamicFavicon.type = 'image/svg+xml';
    elements.dynamicFavicon.href = '/favicon.svg';
    return;
  }

  const base = await loadBaseFavicon();
  if (!base) return;

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(base, 0, 0, size, size);

  const label = count > 99 ? '99+' : String(count);
  const fontSize = label.length >= 3 ? 21 : label.length === 2 ? 25 : 28;
  ctx.font = `700 ${fontSize}px "Segoe UI", Arial, sans-serif`;
  const textWidth = ctx.measureText(label).width;
  const pillHeight = 32;
  const pillWidth = Math.max(32, Math.ceil(textWidth + 14));
  const x = size - pillWidth;
  const y = size - pillHeight;
  const radius = pillHeight / 2;

  ctx.beginPath();
  ctx.roundRect(x, y, pillWidth, pillHeight, radius);
  ctx.fillStyle = '#d13438';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + pillWidth / 2, y + pillHeight / 2 + 1);

  elements.dynamicFavicon.type = 'image/png';
  elements.dynamicFavicon.href = canvas.toDataURL('image/png');
}

function updateAppBadge(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === lastBadgedCount) return;
  lastBadgedCount = safeCount;

  // 1. Native PWA App Badging API (shows unread count on pinned Windows taskbar icon)
  if ('setAppBadge' in navigator) {
    if (safeCount > 0) {
      navigator.setAppBadge(safeCount).catch(() => {});
    } else if ('clearAppBadge' in navigator) {
      navigator.clearAppBadge().catch(() => {});
    }
  }
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'SET_BADGE', count: safeCount });
  }

  // 2. Dynamic browser tab favicon badge
  updateFaviconBadge(safeCount);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => registration.update().catch(() => {}))
    .catch(() => {});
}

/* ==========================================================================
   Helpers & Mixing Logic
   ========================================================================== */

function createIcon(symbolId, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.append(use);
  return svg;
}

async function api(path, { method = 'GET', body = undefined } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method,
      signal: controller.signal,
      headers: body === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw new ApiError(
        payload?.error?.message || `Request failed (HTTP ${response.status}).`,
        payload?.error?.code || 'HTTP_ERROR',
        response.status,
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === 'AbortError') {
      throw new ApiError('The local app took too long to respond. Try again.', 'TIMEOUT');
    }
    throw new ApiError('Could not reach the local app server. Is Local News still running?', 'OFFLINE');
  } finally {
    clearTimeout(timer);
  }
}

function toneFor(value) {
  let hash = 0;
  for (const character of String(value)) {
    hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  }
  return hash % 6;
}

function monogram(name) {
  const text = String(name || '?').trim().replace(/^the\s+/i, '');
  return Array.from(text)[0]?.toUpperCase() || '?';
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function formatRelative(value) {
  const timestamp = Date.parse(value ?? '');
  if (!Number.isFinite(timestamp)) return t('recently');
  const difference = Math.max(0, Date.now() - timestamp);

  if (difference < 45_000) return t('justNow');
  if (difference < 3_600_000) {
    const minutes = Math.max(1, Math.floor(difference / 60_000));
    return t('minAgo', minutes);
  }
  if (difference < 86_400_000) {
    const hours = Math.max(1, Math.floor(difference / 3_600_000));
    return t('hrAgo', hours);
  }
  if (difference < 7 * 86_400_000) {
    const days = Math.max(1, Math.floor(difference / 86_400_000));
    return t('dayAgo', days);
  }

  const date = new Date(timestamp);
  const now = new Date();
  return date.toLocaleDateString(state.lang === 'sr' ? 'sr-Latn-RS' : undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function fullDate(value) {
  const timestamp = Date.parse(value ?? '');
  if (!Number.isFinite(timestamp)) return '';
  return new Date(timestamp).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function newArticleCount(articles = state.articles) {
  return articles.filter((article) => article.isNew).length;
}

function savedArticleCount(articles = state.articles) {
  return articles.filter((article) => article.isSaved).length;
}

function selectedSource() {
  return state.sources.find((source) => source.id === state.selectedSourceId) || null;
}

function allCategories() {
  const set = new Set();
  for (const source of state.sources) {
    if (source.category) set.add(source.category);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function visibleSources() {
  if (!state.selectedCategory) return state.sources;
  return state.sources.filter((source) => source.category === state.selectedCategory);
}

/**
 * Interleave stories across different providers in balanced chunks (default 3 each),
 * starting with whichever provider has the freshest story.
 */
function mixArticlesBySource(articles, perSource = MIX_PER_SOURCE) {
  const buckets = new Map();
  for (const article of articles) {
    if (!buckets.has(article.sourceId)) buckets.set(article.sourceId, []);
    buckets.get(article.sourceId).push(article);
  }

  const queues = [...buckets.values()];
  if (queues.length <= 1) return articles;

  const mixed = [];
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const queue of queues) {
      for (let i = 0; i < perSource && queue.length > 0; i += 1) {
        mixed.push(queue.shift());
      }
      if (queue.length > 0) remaining = true;
    }
  }
  return mixed;
}

function safeTimestamp(value) {
  const timestamp = Date.parse(value ?? '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function articleSortTime(article, now = Date.now()) {
  const published = safeTimestamp(article.publishedAt);
  if (published > 0) {
    return Math.min(published, now);
  }
  const seen = safeTimestamp(article.firstSeenAt);
  const order = Number.isFinite(article.order) ? Math.max(0, article.order) : 0;
  return Math.max(0, seen - order * 60_000);
}

function compareByNewest(a, b, now = Date.now()) {
  const aTime = articleSortTime(a, now);
  const bTime = articleSortTime(b, now);
  if (bTime !== aTime) return bTime - aTime;
  const aSeen = safeTimestamp(a.firstSeenAt);
  const bSeen = safeTimestamp(b.firstSeenAt);
  if (bSeen !== aSeen) return bSeen - aSeen;
  return (a.order || 0) - (b.order || 0);
}

function filteredArticles() {
  const now = Date.now();
  let list = state.articles;

  if (state.selectedSourceId) {
    list = list.filter((article) => article.sourceId === state.selectedSourceId);
  } else if (state.selectedCategory) {
    const allowedIds = new Set(visibleSources().map((source) => source.id));
    list = list.filter((article) => allowedIds.has(article.sourceId));
  }

  if (state.filterMode === 'unread') {
    list = list.filter((article) => article.isNew);
  } else if (state.filterMode === 'saved') {
    list = list.filter((article) => article.isSaved);
  }

  const query = state.searchQuery.trim().toLowerCase();
  if (query) {
    list = list.filter((article) => (
      article.title.toLowerCase().includes(query)
      || (article.excerpt && article.excerpt.toLowerCase().includes(query))
      || (article.sourceName && article.sourceName.toLowerCase().includes(query))
    ));
  }

  // Always surface newly arrived (unread) stories at the very top, newest first,
  // and keep the rest ordered newest first (unless the user explicitly opts into Mix).
  if (state.filterMode !== 'saved') {
    const fresh = [];
    const rest = [];
    for (const article of list) {
      if (article.isNew) fresh.push(article);
      else rest.push(article);
    }
    fresh.sort((a, b) => compareByNewest(a, b, now));
    rest.sort((a, b) => compareByNewest(a, b, now));
    const orderedRest = !state.selectedSourceId && state.sortMode === 'mixed'
      ? mixArticlesBySource(rest, MIX_PER_SOURCE)
      : rest;
    return [...fresh, ...orderedRest];
  }

  const orderedSaved = [...list].sort((a, b) => compareByNewest(a, b, now));
  if (!state.selectedSourceId && state.sortMode === 'mixed') {
    return mixArticlesBySource(orderedSaved, MIX_PER_SOURCE);
  }

  return orderedSaved;
}

function errorSourceCount() {
  return state.sources.filter((source) => source.lastError).length;
}

/* ==========================================================================
   UI Rendering
   ========================================================================== */

function updateStatus() {
  const errors = errorSourceCount();
  elements.refreshStatus.classList.remove('is-refreshing', 'is-error', 'is-ok');

  if (state.loadError) {
    elements.refreshStatus.classList.add('is-error');
    elements.statusText.textContent = t('statusOffline');
    elements.refreshStatus.title = t('emptyOfflineText');
    return;
  }

  if (state.restoring) {
    elements.refreshStatus.classList.add('is-refreshing');
    elements.statusText.textContent = t('statusRestoring');
    elements.refreshStatus.title = t('statusRestoring');
    return;
  }

  if (state.refreshing || state.refreshingSourceIds.size > 0) {
    elements.refreshStatus.classList.add('is-refreshing');
    elements.statusText.textContent = t('statusChecking');
    elements.refreshStatus.title = t('statusChecking');
    return;
  }

  if (state.loading) {
    elements.statusText.textContent = t('statusLoading');
    elements.refreshStatus.title = '';
    return;
  }

  if (errors > 0) {
    elements.refreshStatus.classList.add('is-error');
    elements.statusText.textContent = t('statusAttention', errors);
    elements.refreshStatus.title = state.sources
      .filter((source) => source.lastError)
      .map((source) => `${source.name}: ${source.lastError}`)
      .join('\n');
    return;
  }

  if (state.meta.lastRefreshAt) {
    elements.refreshStatus.classList.add('is-ok');
    elements.statusText.textContent = t('statusUpdated', formatRelative(state.meta.lastRefreshAt).toLowerCase());
    elements.refreshStatus.title = fullDate(state.meta.lastRefreshAt);
    return;
  }

  elements.statusText.textContent = state.sources.length ? t('statusReady') : t('statusNotRefreshed');
  elements.refreshStatus.title = '';
}

function updateControls() {
  const loadingLabel = state.adding ? t('scanningBtn') : t('addSourceBtn');
  elements.addSourceLabel.textContent = loadingLabel;
  elements.addSourceButton.disabled = state.adding || state.refreshing;
  elements.addSourceButton.classList.toggle('is-loading', state.adding);
  elements.sourceUrl.disabled = state.adding;

  elements.refreshButton.disabled = state.refreshing || state.sources.length === 0 || state.adding;
  elements.refreshButton.classList.toggle('is-loading', state.refreshing);
  elements.refreshButtonLabel.textContent = state.refreshing ? t('refreshingBtn') : t('refreshBtn');

  const hasSources = state.sources.length > 0;
  elements.exportOpmlButton.disabled = !hasSources;
  elements.exportJsonButton.disabled = !hasSources;
}

function updateBusy() {
  const busy = state.loading || (state.refreshing && state.articles.length === 0);
  elements.storyGrid.setAttribute('aria-busy', busy ? 'true' : 'false');
}

function updateCounters() {
  const filtered = filteredArticles();
  const source = selectedSource();
  const visible = Math.min(state.visibleCount, filtered.length);
  const scopeArticles = source
    ? state.articles.filter((article) => article.sourceId === source.id)
    : state.articles;
  const scopeNewCount = newArticleCount(scopeArticles);
  const totalNewCount = newArticleCount();
  const totalSavedCount = savedArticleCount();

  elements.sourceCount.textContent = String(state.sources.length);
  elements.newCount.hidden = scopeNewCount === 0;
  elements.newCount.textContent = t('newCountLabel', scopeNewCount);

  elements.markAllReadButton.hidden = scopeNewCount === 0;
  elements.markAllReadLabel.textContent = source ? t('markSourceRead', source.name) : t('markAllRead');

  elements.savedCountBadge.hidden = totalSavedCount === 0;
  elements.savedCountBadge.textContent = String(totalSavedCount);

  elements.clearSourceFilter.hidden = !source && !state.selectedCategory;
  elements.sourcesHint.textContent = source
    ? t('sourcesFilteredHint', source.name)
    : state.sources.length
      ? t('sourcesSavedHint', state.sources.length)
      : t('sourcesEmptyHint');

  const activeFilters = [];
  if (state.filterMode === 'unread') activeFilters.push(t('filterNoteUnread'));
  if (state.filterMode === 'saved') activeFilters.push(t('filterNoteSaved'));
  if (state.searchQuery.trim()) activeFilters.push(t('filterNoteSearch', state.searchQuery.trim()));
  const filterNote = activeFilters.length ? ` (${activeFilters.join(', ')})` : '';

  if (state.loadError) {
    elements.feedSummary.textContent = t('summaryOffline');
  } else if (source) {
    if (filtered.length === 0) {
      elements.feedSummary.textContent = t('summaryNoStoriesFrom', source.name, filterNote);
    } else if (filtered.length > visible) {
      elements.feedSummary.textContent = t('summaryShowingFrom', visible, t('storyWord', filtered.length), source.name, filterNote);
    } else {
      elements.feedSummary.textContent = t('summaryAllFrom', t('storyWord', filtered.length), source.name, filterNote);
    }
  } else if (filtered.length === 0) {
    elements.feedSummary.textContent = state.sources.length ? t('summaryNoStoriesYet', filterNote) : t('summaryNothing');
  } else {
    const errors = errorSourceCount();
    const mixNote = state.sortMode === 'mixed' && state.sources.length > 1 ? t('mixSuffix', MIX_PER_SOURCE) : '';
    const errNote = errors ? t('errSuffix', errors) : '';
    elements.feedSummary.textContent = filtered.length > visible
      ? t('summaryShowingAll', visible, t('storyWord', filtered.length), t('sourceWord', state.sources.length), filterNote, mixNote, errNote)
      : t('summaryAll', t('storyWord', filtered.length), t('sourceWord', state.sources.length), filterNote, mixNote, errNote);
  }

  document.title = totalNewCount > 0
    ? `(${totalNewCount}) ${t('appTitle')}`
    : t('appTitle');

  updateAppBadge(totalNewCount);
  applySortModeUI();
}

function renderSkeletons(count = 6) {
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < count; index += 1) {
    fragment.append(elements.skeletonTemplate.content.cloneNode(true));
  }
  elements.storyGrid.replaceChildren(fragment);
}

function renderCategories() {
  const categories = allCategories();
  if (categories.length === 0) {
    elements.categoryBar.hidden = true;
    elements.categoryBar.replaceChildren();
    return;
  }

  elements.categoryBar.hidden = false;
  const fragment = document.createDocumentFragment();

  const allPill = document.createElement('button');
  allPill.type = 'button';
  allPill.className = `category-pill${state.selectedCategory === '' ? ' is-active' : ''}`;
  allPill.dataset.category = '';
  allPill.textContent = t('allCategories');
  fragment.append(allPill);

  for (const cat of categories) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `category-pill${state.selectedCategory === cat ? ' is-active' : ''}`;
    pill.dataset.category = cat;
    pill.textContent = cat;
    fragment.append(pill);
  }

  elements.categoryBar.replaceChildren(fragment);
}

function sourceMetaText(source) {
  if (source.lastError) return t('sourceErrorMeta');
  if (!source.lastFetchedAt) return t('sourceWaitingMeta');
  const count = t('storyWord', source.articleCount || 0);
  const unread = source.newCount > 0 ? ` · ${t('newCountLabel', source.newCount)}` : '';
  if (source.kind === 'feed') return `${count}${unread} · RSS`;
  if (source.kind === 'html') return `${count}${unread} · Web`;
  return `${count}${unread}`;
}

function renderSources() {
  renderCategories();
  elements.sourceList.replaceChildren();
  const list = visibleSources();
  elements.sourceList.classList.toggle('is-empty', list.length === 0);

  if (state.sources.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'source-empty';
    empty.append(createIcon('i-plus'));
    const text = document.createElement('span');
    text.textContent = t('sourcesEmptyList');
    empty.append(text);
    elements.sourceList.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const source of list) {
    const chip = elements.sourceChipTemplate.content.firstElementChild.cloneNode(true);
    chip.dataset.sourceId = source.id;
    chip.dataset.tone = String(toneFor(source.id || source.name));

    const avatar = chip.querySelector('.source-avatar');
    avatar.textContent = monogram(source.name);
    chip.querySelector('.source-name').textContent = source.name;
    chip.querySelector('.source-name').title = source.name;

    const categoryTag = chip.querySelector('.source-category-tag');
    if (source.category) {
      categoryTag.textContent = source.category;
      categoryTag.hidden = false;
    }

    const meta = chip.querySelector('.source-meta');
    meta.textContent = sourceMetaText(source);

    const filterButton = chip.querySelector('.source-filter');
    filterButton.setAttribute('aria-pressed', 'false');
    filterButton.title = `Show only stories from ${source.name}`;

    const warning = chip.querySelector('.source-warning');
    const refreshBtn = chip.querySelector('.source-refresh');
    const editBtn = chip.querySelector('.source-edit');
    const removeBtn = chip.querySelector('.source-remove');

    refreshBtn.setAttribute('aria-label', `Refresh ${source.name}`);
    editBtn.setAttribute('aria-label', `Edit ${source.name}`);
    removeBtn.setAttribute('aria-label', `Remove ${source.name}`);

    if (state.refreshingSourceIds.has(source.id)) {
      refreshBtn.classList.add('is-spinning');
      refreshBtn.disabled = true;
    }

    if (source.lastError) {
      chip.classList.add('has-error');
      chip.title = `${source.name}: ${source.lastError}`;
      warning.title = source.lastError;
    } else {
      chip.title = source.feedUrl || source.url;
    }

    fragment.append(chip);
  }
  elements.sourceList.append(fragment);
  updateSourceSelectionUI();
}

function updateSourceSelectionUI() {
  for (const chip of elements.sourceList.querySelectorAll('.source-chip')) {
    const selected = Boolean(state.selectedSourceId) && chip.dataset.sourceId === state.selectedSourceId;
    const filterButton = chip.querySelector('.source-filter');
    const sourceName = chip.querySelector('.source-name')?.textContent || 'this source';
    chip.classList.toggle('is-selected', selected);
    if (filterButton) {
      filterButton.setAttribute('aria-pressed', selected ? 'true' : 'false');
      filterButton.setAttribute(
        'aria-label',
        selected ? `Show all sources instead of ${sourceName}` : `Show only stories from ${sourceName}`,
      );
      filterButton.title = selected
        ? 'Showing only this source. Click to show all sources.'
        : `Show only stories from ${sourceName}`;
    }
  }
}

function safeHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function renderArticles() {
  const filtered = filteredArticles();
  const visibleArticles = filtered.slice(0, state.visibleCount);

  if (state.articles.length === 0 && (state.loading || state.refreshing) && !state.loadError) {
    renderSkeletons(6);
    elements.storyGrid.hidden = false;
    elements.emptyState.hidden = true;
    updateListControls(filtered);
    return;
  }

  if (filtered.length === 0) {
    elements.storyGrid.replaceChildren();
    elements.storyGrid.hidden = true;
    renderEmptyState();
    updateListControls(filtered);
    return;
  }

  elements.storyGrid.hidden = false;
  elements.emptyState.hidden = true;

  const fragment = document.createDocumentFragment();
  for (const article of visibleArticles) {
    const href = safeHttpUrl(article.link);
    if (!href) continue;

    const card = elements.storyCardTemplate.content.firstElementChild.cloneNode(true);
    card.dataset.articleId = article.id;
    card.dataset.tone = String(toneFor(article.sourceId || article.sourceName));
    card.classList.toggle('is-new', Boolean(article.isNew));
    card.classList.toggle('is-saved', Boolean(article.isSaved));

    const link = card.querySelector('.story-link');
    link.href = href;
    link.setAttribute('aria-label', `${article.title} — ${article.sourceName}`);

    const saveBtn = card.querySelector('.story-save-button');
    saveBtn.setAttribute('aria-pressed', article.isSaved ? 'true' : 'false');
    saveBtn.title = article.isSaved ? t('removeFromSaved') : t('saveForLater');
    const newBadge = card.querySelector('.new-badge');
    if (newBadge) newBadge.textContent = t('newBadge');

    card.querySelector('.fallback-letter').textContent = monogram(article.sourceName);
    card.querySelector('.story-source-name').textContent = article.sourceName;
    card.querySelector('.story-title').textContent = article.title;
    const excerpt = card.querySelector('.story-excerpt');
    excerpt.textContent = article.excerpt || '';
    if (!article.excerpt) excerpt.hidden = true;

    const image = card.querySelector('.story-image');
    const imageUrl = article.image ? safeHttpUrl(article.image) : null;
    if (imageUrl) {
      image.alt = '';
      image.addEventListener('load', () => {
        card.classList.add('image-loaded', 'has-image');
      }, { once: true });
      image.addEventListener('error', () => {
        card.classList.remove('image-loaded', 'has-image');
        image.removeAttribute('src');
      }, { once: true });
      image.src = imageUrl;
      if (image.complete && image.naturalWidth > 0) {
        card.classList.add('image-loaded', 'has-image');
      }
    } else {
      image.remove();
    }

    const time = card.querySelector('.story-time');
    const timeValue = article.publishedAt || (article.isNew ? article.firstSeenAt : '');
    time.dataset.time = timeValue || '';
    time.textContent = timeValue ? formatRelative(timeValue) : t('recently');
    time.title = timeValue ? fullDate(timeValue) : '';

    fragment.append(card);
  }

  elements.storyGrid.replaceChildren(fragment);
  if (!elements.storyGrid.childElementCount) {
    elements.storyGrid.hidden = true;
    renderEmptyState();
    updateListControls(filtered);
    return;
  }
  updateListControls(filtered);
}

function updateListControls(filtered = filteredArticles()) {
  const total = filtered.length;
  const hasMore = total > state.visibleCount;
  const expanded = state.visibleCount > STORIES_PAGE_SIZE;
  elements.listMore.hidden = !hasMore && !expanded;
  elements.showMoreButton.hidden = !hasMore;
  elements.showLessButton.hidden = !expanded;

  if (hasMore) {
    const remaining = Math.min(STORIES_PAGE_SIZE, total - state.visibleCount);
    elements.showMoreLabel.textContent = t('showMoreBtn', remaining);
  }
}

function renderEmptyState() {
  elements.emptyState.hidden = false;
  elements.emptyAction.hidden = false;

  if (state.loadError) {
    elements.emptyTitle.textContent = t('emptyOfflineTitle');
    elements.emptyText.textContent = t('emptyOfflineText');
    elements.emptyAction.textContent = t('emptyTryAgain');
    return;
  }

  if (state.searchQuery.trim()) {
    elements.emptyTitle.textContent = t('emptySearchTitle');
    elements.emptyText.textContent = t('emptySearchText', state.searchQuery.trim());
    elements.emptyAction.textContent = t('emptyClearSearch');
    return;
  }

  if (state.filterMode === 'unread') {
    elements.emptyTitle.textContent = t('emptyUnreadTitle');
    elements.emptyText.textContent = t('emptyUnreadText');
    elements.emptyAction.textContent = t('emptyShowAll');
    return;
  }

  if (state.filterMode === 'saved') {
    elements.emptyTitle.textContent = t('emptySavedTitle');
    elements.emptyText.textContent = t('emptySavedText');
    elements.emptyAction.textContent = t('emptyShowAll');
    return;
  }

  const source = selectedSource();
  if (source) {
    elements.emptyTitle.textContent = t('emptySourceTitle');
    elements.emptyText.textContent = source.lastError
      ? t('emptySourceErrText', source.name)
      : t('emptySourceWaitText', source.name);
    elements.emptyAction.textContent = t('emptyShowAllSources');
    return;
  }

  if (state.sources.length === 0) {
    elements.emptyTitle.textContent = t('emptyFreshTitle');
    elements.emptyText.textContent = t('emptyFreshText');
    elements.emptyAction.hidden = true;
    return;
  }

  if (errorSourceCount() === state.sources.length) {
    elements.emptyTitle.textContent = t('emptyAllFailedTitle');
    elements.emptyText.textContent = t('emptyAllFailedText');
    elements.emptyAction.textContent = t('emptyTryAgain');
    return;
  }

  elements.emptyTitle.textContent = t('emptyNoStoriesTitle');
  elements.emptyText.textContent = t('emptyNoStoriesText');
  elements.emptyAction.textContent = t('emptyRefreshFeed');
}

function render() {
  renderSources();
  updateCounters();
  renderArticles();
  updateStatus();
  updateControls();
  updateBusy();
}

/* ==========================================================================
   User Actions & API Interactions
   ========================================================================== */

function selectSource(sourceId) {
  state.selectedSourceId = state.selectedSourceId === sourceId ? null : sourceId;
  state.visibleCount = STORIES_PAGE_SIZE;
  updateSourceSelectionUI();
  renderArticles();
  updateCounters();
}

function selectCategory(category) {
  state.selectedCategory = state.selectedCategory === category ? '' : category;
  state.selectedSourceId = null;
  state.visibleCount = STORIES_PAGE_SIZE;
  renderSources();
  renderArticles();
  updateCounters();
}

function clearSourceFilter() {
  if (!state.selectedSourceId && !state.selectedCategory) return;
  state.selectedSourceId = null;
  state.selectedCategory = '';
  state.visibleCount = STORIES_PAGE_SIZE;
  renderSources();
  renderArticles();
  updateCounters();
}

function setFilterMode(mode) {
  state.filterMode = mode;
  state.visibleCount = STORIES_PAGE_SIZE;
  for (const btn of elements.filterButtons) {
    btn.classList.toggle('is-active', btn.dataset.filter === mode);
  }
  renderArticles();
  updateCounters();
}

function showMoreStories() {
  const filtered = filteredArticles();
  if (state.visibleCount >= filtered.length) return;
  state.visibleCount += STORIES_PAGE_SIZE;
  renderArticles();
  updateCounters();
}

function showLessStories() {
  state.visibleCount = STORIES_PAGE_SIZE;
  renderArticles();
  updateCounters();
}

function loadSourcesBackup() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.sourcesBackup);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.url === 'string' && item.url.trim())
      .map((item) => ({
        url: item.url.trim(),
        name: typeof item.name === 'string' ? item.name : '',
        customName: Boolean(item.customName),
        category: typeof item.category === 'string' ? item.category : '',
      }));
  } catch {
    return [];
  }
}

function saveSourcesBackup(sources) {
  try {
    const snapshot = (Array.isArray(sources) ? sources : [])
      .filter((source) => source && typeof source.url === 'string' && source.url.trim())
      .map((source) => ({
        url: source.url,
        name: source.name || '',
        customName: Boolean(source.customName),
        category: source.category || '',
      }));
    localStorage.setItem(STORAGE_KEYS.sourcesBackup, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function loadSavedBackup() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.savedBackup);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string' && id) : [];
  } catch {
    return [];
  }
}

function saveSavedBackup(ids) {
  try {
    const unique = [...new Set(ids)].slice(-MAX_SAVED_BACKUP_IDS);
    localStorage.setItem(STORAGE_KEYS.savedBackup, JSON.stringify(unique));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function syncSavedBackupFromArticles(articles) {
  const savedOnServer = (Array.isArray(articles) ? articles : [])
    .filter((article) => article?.isSaved && article.id)
    .map((article) => article.id);
  if (savedOnServer.length === 0) return;
  saveSavedBackup([...loadSavedBackup(), ...savedOnServer]);
}

function updateSavedBackupId(articleId, isSaved) {
  const current = loadSavedBackup().filter((id) => id !== articleId);
  if (isSaved) current.push(articleId);
  saveSavedBackup(current);
}

async function restoreSavedBookmarks() {
  const savedIds = new Set(loadSavedBackup());
  if (savedIds.size === 0) return;
  const toRestore = state.articles.filter((article) => savedIds.has(article.id) && !article.isSaved);
  if (toRestore.length === 0) return;

  for (const article of toRestore) article.isSaved = true;
  renderArticles();
  updateCounters();

  await Promise.allSettled(
    toRestore.map((article) => api(`/api/articles/${encodeURIComponent(article.id)}/save`, {
      method: 'POST',
      body: { saved: true },
    })),
  );
}

async function restoreSourcesFromBackup() {
  if (state.restoring) return false;
  const backup = loadSourcesBackup();
  if (backup.length === 0) return false;

  state.restoring = true;
  state.refreshing = true;
  updateStatus();
  updateControls();
  updateBusy();
  if (state.articles.length === 0) renderSkeletons(6);

  try {
    const payload = await api('/api/sources/import', {
      method: 'POST',
      body: { sources: backup },
    });
    applyFeed(payload);
    await restoreSavedBookmarks();
    if (state.sources.length > 0) {
      toast('info', t('toastRestoredTitle'), t('toastRestoredBody', state.sources.length));
    }
    return true;
  } catch (error) {
    toast('error', t('toastRestoreFailedTitle'), error.message);
    return false;
  } finally {
    state.restoring = false;
    state.refreshing = false;
    updateStatus();
    updateControls();
    updateBusy();
  }
}

function applyFeed(payload) {
  state.articles = Array.isArray(payload?.articles) ? payload.articles : [];
  state.sources = Array.isArray(payload?.sources) ? payload.sources : [];
  state.meta = payload?.meta || state.meta;
  if (state.sources.length > 0) {
    saveSourcesBackup(state.sources);
    syncSavedBackupFromArticles(state.articles);
  }
  if (state.selectedSourceId && !state.sources.some((source) => source.id === state.selectedSourceId)) {
    state.selectedSourceId = null;
    state.visibleCount = STORIES_PAGE_SIZE;
  }
  if (state.selectedCategory && !allCategories().includes(state.selectedCategory)) {
    state.selectedCategory = '';
  }
  state.loading = false;
  state.loadError = false;
  render();
}

function setFormMessage(message = '') {
  elements.sourceFormMessage.textContent = message;
  elements.sourceUrl.setAttribute('aria-invalid', message ? 'true' : 'false');
}

function normalizeInput(raw) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('Enter a website address first.');
  if (value.startsWith('//')) value = `https:${value}`;
  if (!/^https?:\/\//i.test(value)) {
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
      throw new Error('Use a normal http:// or https:// website address.');
    }
    value = `https://${value}`;
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('That doesn’t look like a valid website address.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// addresses can be added.');
  }
  if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
    throw new Error('Use a full site address, such as example.com.');
  }
  return parsed.toString();
}

async function addSource(event) {
  event.preventDefault();
  if (state.adding) return;
  setFormMessage('');

  let url;
  try {
    url = normalizeInput(elements.sourceUrl.value);
  } catch (error) {
    setFormMessage(error.message);
    elements.sourceUrl.focus();
    return;
  }

  state.adding = true;
  let shouldFocus = false;
  updateControls();
  elements.sourceUrl.setAttribute('aria-busy', 'true');

  try {
    const payload = await api('/api/sources', { method: 'POST', body: { url } });
    const source = payload.source;
    applyFeed(payload);
    elements.sourceUrl.value = '';
    shouldFocus = true;

    if (payload.warning) {
      toast('error', 'Source saved, but not read yet', payload.warning);
    } else if (source) {
      const count = source.articleCount || 0;
      toast(
        'success',
        'Source added',
        count > 0
          ? `${source.name} is in your feed with ${plural(count, 'story', 'stories')}.`
          : `${source.name} is saved. Stories will appear after the next scan.`,
      );
    }
  } catch (error) {
    setFormMessage(error.message);
    shouldFocus = true;
    if (error.code === 'DUPLICATE_SOURCE') {
      elements.sourceUrl.select();
    }
  } finally {
    state.adding = false;
    elements.sourceUrl.removeAttribute('aria-busy');
    updateControls();
    if (shouldFocus) elements.sourceUrl.focus();
  }
}

async function refreshSingleSource(source) {
  if (state.refreshingSourceIds.has(source.id) || state.refreshing) return;
  state.refreshingSourceIds.add(source.id);
  renderSources();
  updateStatus();

  try {
    const payload = await api(`/api/sources/${encodeURIComponent(source.id)}/refresh`, {
      method: 'POST',
      body: {},
    });
    applyFeed(payload);
    const failed = Number(payload.refresh?.failed) || 0;
    if (failed > 0) {
      toast('error', `Couldn’t refresh ${source.name}`, payload.refresh?.errors?.[0]?.message || 'Could not read this source.');
    } else {
      toast('success', `${source.name} refreshed`, 'Checked for new stories.');
    }
  } catch (error) {
    if (error.code === 'SOURCE_NOT_FOUND' && loadSourcesBackup().length > 0) {
      state.refreshingSourceIds.delete(source.id);
      await restoreSourcesFromBackup();
      return;
    }
    toast('error', `Couldn’t refresh ${source.name}`, error.message);
  } finally {
    state.refreshingSourceIds.delete(source.id);
    renderSources();
    updateStatus();
  }
}

async function refreshFeed({ force = false, auto = false } = {}) {
  if (state.refreshing || state.adding || state.sources.length === 0) return;

  const previousNewCount = newArticleCount();
  state.refreshing = true;
  updateStatus();
  updateControls();
  updateBusy();
  if (state.articles.length === 0) renderArticles();

  try {
    const payload = await api('/api/refresh', { method: 'POST', body: { force } });
    if ((payload.sources?.length || 0) === 0 && loadSourcesBackup().length > 0) {
      state.refreshing = false;
      await restoreSourcesFromBackup();
      return;
    }
    applyFeed(payload);

    const summary = payload.refresh || {};
    const addedCount = Math.max(0, newArticleCount() - previousNewCount);
    const shouldTellAboutNew = addedCount > 0;
    const failed = Number(summary.failed) || 0;
    const succeeded = Number(summary.succeeded) || 0;

    if (failed > 0) {
      const firstError = summary.errors?.[0]?.message;
      const message = failed === 1
        ? firstError || 'One source could not be read.'
        : `${plural(failed, 'source')} could not be read. ${firstError || ''}`.trim();
      toast('error', failed === summary.attempted ? 'Couldn’t refresh your sources' : 'Some sources need attention', message);
    } else if (!auto && !summary.skipped && succeeded > 0) {
      toast(
        'success',
        shouldTellAboutNew ? 'Fresh stories are in' : 'You’re all caught up',
        shouldTellAboutNew
          ? `${plural(addedCount, 'new story', 'new stories')} joined your feed.`
          : 'Local News checked every source and found no new stories.',
      );
    } else if (shouldTellAboutNew && auto) {
      toast(
        'success',
        'Fresh stories are in',
        `${plural(addedCount, 'new story', 'new stories')} joined your feed.`,
      );
    }
  } catch (error) {
    toast('error', 'Couldn’t refresh', error.message);
    updateStatus();
  } finally {
    state.refreshing = false;
    updateStatus();
    updateControls();
    updateBusy();
    if (state.articles.length === 0) renderArticles();
  }
}

async function markAllRead() {
  const source = selectedSource();
  try {
    const payload = await api('/api/articles/read-all', {
      method: 'POST',
      body: source ? { sourceId: source.id } : {},
    });
    applyFeed(payload);
    toast(
      'success',
      'Marked as read',
      source ? `All stories from ${source.name} are now marked read.` : 'All stories are now marked read.',
    );
  } catch (error) {
    toast('error', 'Couldn’t mark stories read', error.message);
  }
}

async function toggleArticleSaved(card) {
  const articleId = card.dataset.articleId;
  const article = state.articles.find((item) => item.id === articleId);
  if (!article) return;

  const nextSaved = !article.isSaved;
  article.isSaved = nextSaved;
  card.classList.toggle('is-saved', nextSaved);
  const btn = card.querySelector('.story-save-button');
  if (btn) {
    btn.setAttribute('aria-pressed', nextSaved ? 'true' : 'false');
    btn.title = nextSaved ? 'Remove from Saved' : 'Save for later';
  }
  updateCounters();
  if (state.filterMode === 'saved' && !nextSaved) renderArticles();

  try {
    await api(`/api/articles/${encodeURIComponent(articleId)}/save`, {
      method: 'POST',
      body: { saved: nextSaved },
    });
    updateSavedBackupId(articleId, nextSaved);
  } catch (error) {
    article.isSaved = !nextSaved;
    renderArticles();
    updateCounters();
    toast('error', 'Couldn’t update bookmark', error.message);
  }
}

async function importSourcesFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let body;
    if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
      const parsed = JSON.parse(text);
      const sources = Array.isArray(parsed) ? parsed : parsed.sources;
      body = { sources };
    } else {
      body = { opml: text };
    }

    toast('info', 'Importing sources…', 'Scanning newly imported feeds.');
    const payload = await api('/api/sources/import', { method: 'POST', body });
    applyFeed(payload);
    const added = payload.imported?.added || 0;
    const skipped = payload.imported?.skipped || 0;
    toast(
      'success',
      'Import complete',
      added > 0
        ? `Added ${plural(added, 'source')}${skipped ? ` (${skipped} already existed)` : ''}.`
        : 'All sources in that file were already in your list.',
    );
  } catch (error) {
    toast('error', 'Couldn’t import file', error.message);
  } finally {
    elements.importFileInput.value = '';
  }
}

function exportSources(format) {
  window.location.href = `/api/sources/export?format=${encodeURIComponent(format)}`;
}

async function initialize() {
  if (state.initializing) return;
  state.initializing = true;
  state.loading = true;
  state.loadError = false;
  elements.storyGrid.hidden = false;
  elements.emptyState.hidden = true;
  updateStatus();
  updateControls();
  updateBusy();
  renderSkeletons(6);

  try {
    const payload = await api('/api/feed');
    if ((payload.sources?.length || 0) === 0 && loadSourcesBackup().length > 0) {
      const restored = await restoreSourcesFromBackup();
      if (!restored) applyFeed(payload);
    } else {
      applyFeed(payload);
      if (state.sources.length > 0) {
        await refreshFeed({ auto: true, force: false });
      }
    }
  } catch (error) {
    state.loading = false;
    state.loadError = true;
    render();
    toast('error', 'Couldn’t load Local News', error.message);
  } finally {
    state.initializing = false;
  }
}

function toast(type, title, message) {
  const existing = [...elements.toastStack.querySelectorAll('.toast')];
  if (existing.length >= 3) existing[0].remove();

  const toastElement = document.createElement('div');
  toastElement.className = `toast toast--${type}`;
  toastElement.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.append(createIcon(type === 'success' ? 'i-check' : type === 'error' ? 'i-alert' : 'i-info'));

  const copy = document.createElement('div');
  copy.className = 'toast-copy';
  const titleElement = document.createElement('div');
  titleElement.className = 'toast-title';
  titleElement.textContent = title;
  const messageElement = document.createElement('div');
  messageElement.className = 'toast-message';
  messageElement.textContent = message;
  copy.append(titleElement, messageElement);

  const close = document.createElement('button');
  close.className = 'icon-button toast-close';
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.append(createIcon('i-x'));

  toastElement.append(icon, copy, close);
  elements.toastStack.append(toastElement);

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    clearTimeout(timer);
    toastElement.classList.add('is-leaving');
    setTimeout(() => toastElement.remove(), 230);
  };
  const timer = setTimeout(remove, type === 'error' ? 8000 : 5200);
  close.addEventListener('click', remove);
}

function openRemoveDialog(source) {
  state.removeTarget = source;
  elements.removeSourceName.textContent = source.name;
  elements.removeDialog.returnValue = '';
  if (!elements.removeDialog.open) elements.removeDialog.showModal();
}

function openEditDialog(source) {
  state.editTarget = source;
  elements.editSourceUrl.textContent = source.feedUrl || source.url;
  elements.editSourceNameInput.value = source.name || '';
  elements.editSourceCategoryInput.value = source.category || '';
  elements.editSourceDialog.returnValue = '';
  if (!elements.editSourceDialog.open) elements.editSourceDialog.showModal();
  elements.editSourceNameInput.focus();
}

async function saveSourceEdits(source, name, category) {
  try {
    const payload = await api(`/api/sources/${encodeURIComponent(source.id)}`, {
      method: 'PATCH',
      body: { name, category },
    });
    applyFeed(payload);
    toast('success', 'Source updated', `${payload.source?.name || source.name} was updated.`);
  } catch (error) {
    if (error.code === 'SOURCE_NOT_FOUND' && loadSourcesBackup().length > 0) {
      await restoreSourcesFromBackup();
      return;
    }
    toast('error', 'Couldn’t update source', error.message);
  }
}

async function removeSource(source) {
  try {
    const payload = await api(`/api/sources/${encodeURIComponent(source.id)}`, { method: 'DELETE' });
    applyFeed(payload);
    // Explicitly persist even an empty list when the user intentionally deletes their last source.
    saveSourcesBackup(state.sources);
    toast('success', 'Source removed', `${source.name} was removed from your feed.`);
  } catch (error) {
    toast('error', 'Couldn’t remove source', error.message);
  }
}

async function shutdownServer() {
  try {
    await api('/api/shutdown', { method: 'POST', body: {} });
    state.loadError = true;
    updateStatus();
    toast('info', 'Local News stopped', 'The background server has shut down cleanly. You can close this tab.');
  } catch (error) {
    toast('error', 'Couldn’t stop server', error.message);
  }
}

function handleEmptyAction() {
  if (state.searchQuery.trim()) {
    state.searchQuery = '';
    elements.searchInput.value = '';
    elements.clearSearchButton.hidden = true;
    renderArticles();
    updateCounters();
    return;
  }
  if (state.filterMode !== 'all') {
    setFilterMode('all');
    return;
  }
  if (state.selectedSourceId || state.selectedCategory) {
    clearSourceFilter();
    return;
  }
  if (state.loadError) {
    initialize();
  } else {
    refreshFeed({ force: true });
  }
}

function markArticleRead(card) {
  const articleId = card.dataset.articleId;
  const article = state.articles.find((item) => item.id === articleId);
  if (!article?.isNew) return;

  article.isNew = false;
  card.classList.remove('is-new');
  const source = state.sources.find((s) => s.id === article.sourceId);
  if (source && source.newCount > 0) source.newCount -= 1;
  renderSources();
  updateCounters();
  if (state.filterMode === 'unread') renderArticles();

  fetch(`/api/articles/${encodeURIComponent(articleId)}/read`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    keepalive: true,
  }).catch(() => {});
}

function updateRelativeTimes() {
  for (const element of document.querySelectorAll('[data-time]')) {
    const value = element.dataset.time;
    if (value) {
      element.textContent = formatRelative(value);
      element.title = fullDate(value);
    }
  }
  updateStatus();
}

function bindEvents() {
  elements.langToggleButton?.addEventListener('click', toggleLanguage);
  elements.themeToggleButton.addEventListener('click', toggleTheme);

  elements.quitServerButton.addEventListener('click', () => {
    elements.quitDialog.returnValue = '';
    if (!elements.quitDialog.open) elements.quitDialog.showModal();
  });

  elements.quitDialog.addEventListener('close', () => {
    if (elements.quitDialog.returnValue === 'confirm') {
      shutdownServer();
    }
  });

  elements.addSourceForm.addEventListener('submit', addSource);
  elements.sourceUrl.addEventListener('input', () => {
    if (elements.sourceFormMessage.textContent) setFormMessage('');
  });

  elements.refreshButton.addEventListener('click', () => refreshFeed({ force: true }));
  elements.markAllReadButton.addEventListener('click', markAllRead);
  elements.emptyAction.addEventListener('click', handleEmptyAction);
  elements.clearSourceFilter.addEventListener('click', clearSourceFilter);
  elements.showMoreButton.addEventListener('click', showMoreStories);
  elements.showLessButton.addEventListener('click', showLessStories);
  elements.sortModeButton.addEventListener('click', toggleSortMode);
  elements.densityButton.addEventListener('click', toggleDensity);

  elements.importSourcesButton.addEventListener('click', () => elements.importFileInput.click());
  elements.importFileInput.addEventListener('change', (event) => {
    importSourcesFile(event.target.files?.[0]);
  });
  elements.exportOpmlButton.addEventListener('click', () => exportSources('opml'));
  elements.exportJsonButton.addEventListener('click', () => exportSources('json'));

  elements.searchInput.addEventListener('input', () => {
    state.searchQuery = elements.searchInput.value;
    state.visibleCount = STORIES_PAGE_SIZE;
    elements.clearSearchButton.hidden = !state.searchQuery;
    renderArticles();
    updateCounters();
  });

  elements.clearSearchButton.addEventListener('click', () => {
    state.searchQuery = '';
    elements.searchInput.value = '';
    elements.clearSearchButton.hidden = true;
    state.visibleCount = STORIES_PAGE_SIZE;
    renderArticles();
    updateCounters();
    elements.searchInput.focus();
  });

  for (const btn of elements.filterButtons) {
    btn.addEventListener('click', () => setFilterMode(btn.dataset.filter));
  }

  elements.categoryBar.addEventListener('click', (event) => {
    const pill = event.target.closest('.category-pill');
    if (!pill) return;
    selectCategory(pill.dataset.category || '');
  });

  elements.sourceList.addEventListener('click', (event) => {
    const chip = event.target.closest('.source-chip');
    if (!chip) return;
    const source = state.sources.find((item) => item.id === chip.dataset.sourceId);
    if (!source) return;

    if (event.target.closest('.source-refresh')) {
      refreshSingleSource(source);
      return;
    }
    if (event.target.closest('.source-edit')) {
      openEditDialog(source);
      return;
    }
    if (event.target.closest('.source-remove')) {
      openRemoveDialog(source);
      return;
    }

    selectSource(source.id);
  });

  elements.removeDialog.addEventListener('close', () => {
    const source = state.removeTarget;
    state.removeTarget = null;
    if (source && elements.removeDialog.returnValue === 'confirm') {
      removeSource(source);
    }
  });

  elements.editSourceDialog.addEventListener('close', () => {
    const source = state.editTarget;
    state.editTarget = null;
    if (source && elements.editSourceDialog.returnValue === 'confirm') {
      saveSourceEdits(
        source,
        elements.editSourceNameInput.value,
        elements.editSourceCategoryInput.value,
      );
    }
  });

  const handleStoryInteraction = (event) => {
    if (event.type === 'auxclick' && event.button !== 1) return;
    if (event.target.closest('.story-save-button')) return;
    const link = event.target.closest('.story-link');
    if (!link) return;
    const card = link.closest('.story-card');
    if (card) markArticleRead(card);
  };

  elements.storyGrid.addEventListener('click', (event) => {
    const saveBtn = event.target.closest('.story-save-button');
    if (saveBtn) {
      event.preventDefault();
      event.stopPropagation();
      const card = saveBtn.closest('.story-card');
      if (card) toggleArticleSaved(card);
      return;
    }
    handleStoryInteraction(event);
  });

  elements.storyGrid.addEventListener('auxclick', handleStoryInteraction);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || state.sources.length === 0 || state.refreshing) return;
    const last = Date.parse(state.meta.lastRefreshAt ?? '');
    if (!Number.isFinite(last) || Date.now() - last > 120_000) {
      refreshFeed({ auto: true, force: false });
    }
  });

  setInterval(() => {
    if (document.hidden || state.sources.length === 0 || state.refreshing) return;
    refreshFeed({ auto: true, force: false });
  }, AUTO_REFRESH_MS);

  setInterval(updateRelativeTimes, 60_000);
}

applyLanguage();
registerServiceWorker();
bindEvents();
initialize();
