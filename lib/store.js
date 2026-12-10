import fs from 'node:fs/promises';
import path from 'node:path';
import {
  cleanText,
  hostnameOf,
  normalizeSourceUrl,
  parseAttributes,
  stableId,
  truncate,
} from './util.js';

const STORE_VERSION = 1;
const MAX_ARTICLES_PER_SOURCE = 120;
const MAX_SEEN_IDS = 3000;
const MAX_SOURCE_NAME = 90;
const MAX_CATEGORY_NAME = 40;

export class StoreError extends Error {
  constructor(message, code = 'STORE_ERROR', status = 400) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function escapeXml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function defaultState() {
  return {
    version: STORE_VERSION,
    createdAt: nowIso(),
    meta: {
      lastRefreshAt: null,
      lastAttemptAt: null,
    },
    sources: [],
    sourceState: {},
    articles: [],
  };
}

function safeDate(value) {
  const timestamp = Date.parse(value ?? '');
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function articleSortTime(article, now = Date.now()) {
  const published = safeDate(article.publishedAt);
  if (published > 0) {
    return Math.min(published, now);
  }
  const seen = safeDate(article.firstSeenAt);
  const order = Number.isFinite(article.order) ? Math.max(0, article.order) : 0;
  return Math.max(0, seen - order * 60_000);
}

function compareArticles(a, b, now = Date.now()) {
  if (Boolean(a.isNew) !== Boolean(b.isNew)) {
    return a.isNew ? -1 : 1;
  }
  const aTime = articleSortTime(a, now);
  const bTime = articleSortTime(b, now);
  if (bTime !== aTime) return bTime - aTime;
  const aSeen = safeDate(a.firstSeenAt);
  const bSeen = safeDate(b.firstSeenAt);
  if (bSeen !== aSeen) return bSeen - aSeen;
  return (a.order || 0) - (b.order || 0);
}

function normalizeState(raw) {
  const state = {
    ...defaultState(),
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  state.meta = { ...defaultState().meta, ...(state.meta || {}) };
  state.sources = Array.isArray(state.sources)
    ? state.sources.filter((source) => source && source.id && source.url).map((source) => ({
      id: String(source.id),
      url: String(source.url),
      name: cleanText(source.name || hostnameOf(source.url) || 'News source').slice(0, MAX_SOURCE_NAME),
      customName: Boolean(source.customName),
      category: cleanText(source.category || '').slice(0, MAX_CATEGORY_NAME),
      addedAt: source.addedAt || nowIso(),
    }))
    : [];
  state.sourceState = state.sourceState && typeof state.sourceState === 'object' ? state.sourceState : {};

  const sourceIds = new Set(state.sources.map((source) => source.id));
  state.articles = Array.isArray(state.articles)
    ? state.articles
      .filter((article) => article
        && article.id
        && article.link
        && article.title
        && sourceIds.has(article.sourceId))
      .map((article) => ({
        id: String(article.id),
        sourceId: String(article.sourceId),
        title: cleanText(article.title).slice(0, 240),
        link: String(article.link),
        excerpt: cleanText(article.excerpt || '').slice(0, 320),
        image: article.image || null,
        publishedAt: article.publishedAt || null,
        firstSeenAt: article.firstSeenAt || nowIso(),
        lastSeenAt: article.lastSeenAt || article.firstSeenAt || nowIso(),
        isNew: Boolean(article.isNew),
        isSaved: Boolean(article.isSaved),
        order: Number.isFinite(article.order) ? article.order : 0,
      }))
    : [];

  for (const source of state.sources) {
    const meta = state.sourceState[source.id] || {};
    state.sourceState[source.id] = {
      hasBaseline: Boolean(meta.hasBaseline),
      seen: Array.isArray(meta.seen) ? meta.seen.map(String).slice(-MAX_SEEN_IDS) : [],
      lastFetchedAt: meta.lastFetchedAt || null,
      lastAttemptAt: meta.lastAttemptAt || null,
      lastError: meta.lastError || null,
      lastErrorAt: meta.lastErrorAt || null,
      kind: meta.kind || null,
      feedUrl: meta.feedUrl || null,
      etag: meta.etag || null,
      lastModified: meta.lastModified || null,
    };
  }

  return state;
}

export function parseOpml(xml = '') {
  const results = [];
  const tokenPattern = /<(\/?)outline\b([^>]*)(\/?)>/gi;
  const categoryStack = [];
  let match;

  while ((match = tokenPattern.exec(String(xml)))) {
    const isClosing = match[1] === '/';
    const selfClosing = match[3] === '/';
    if (isClosing) {
      categoryStack.pop();
      continue;
    }

    const attrs = parseAttributes(match[2]);
    const url = attrs.xmlurl || attrs.htmlurl || attrs.url || '';
    const title = cleanText(attrs.title || attrs.text || '');

    if (url) {
      results.push({
        url,
        name: title,
        category: categoryStack[categoryStack.length - 1] || '',
      });
      if (!selfClosing) {
        categoryStack.push(categoryStack[categoryStack.length - 1] || '');
      }
    } else if (!selfClosing) {
      categoryStack.push(title);
    }
  }

  return results;
}

export class NewsStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'store.json');
    this.state = null;
    this.saveChain = Promise.resolve();
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return this;
    await fs.mkdir(this.dataDir, { recursive: true });

    try {
      const text = await fs.readFile(this.file, 'utf8');
      this.state = normalizeState(JSON.parse(text));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const backup = `${this.file}.corrupt-${Date.now()}`;
        await fs.rename(this.file, backup).catch(() => {});
        console.warn(`[local-news] store.json could not be read; moved it to ${backup}`);
      }
      this.state = defaultState();
    }

    this.initialized = true;
    if (this.state.sources.length === 0 && this.state.articles.length === 0) {
      await this.persist();
    }
    return this;
  }

  async persist() {
    if (!this.initialized) throw new Error('Store has not been initialized.');
    const snapshot = `${JSON.stringify(this.state, null, 2)}\n`;
    const task = this.saveChain.catch(() => {}).then(async () => {
      const temporary = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temporary, snapshot, 'utf8');
      await fs.rename(temporary, this.file);
    });
    this.saveChain = task.catch((error) => {
      console.error('[local-news] Failed to save store:', error);
    });
    return task;
  }

  async flush() {
    await this.saveChain.catch(() => {});
  }

  listSources() {
    const counts = new Map();
    const unreadCounts = new Map();
    for (const article of this.state.articles) {
      counts.set(article.sourceId, (counts.get(article.sourceId) || 0) + 1);
      if (article.isNew) {
        unreadCounts.set(article.sourceId, (unreadCounts.get(article.sourceId) || 0) + 1);
      }
    }
    return this.state.sources.map((source) => {
      const meta = this.state.sourceState[source.id] || {};
      return {
        ...source,
        articleCount: counts.get(source.id) || 0,
        newCount: unreadCounts.get(source.id) || 0,
        lastFetchedAt: meta.lastFetchedAt || null,
        lastAttemptAt: meta.lastAttemptAt || null,
        lastError: meta.lastError || null,
        lastErrorAt: meta.lastErrorAt || null,
        kind: meta.kind || null,
        feedUrl: meta.feedUrl || null,
        etag: meta.etag || null,
        lastModified: meta.lastModified || null,
      };
    });
  }

  getFeed() {
    const now = Date.now();
    const sources = this.listSources();
    const sourceMap = new Map(sources.map((source) => [source.id, source]));
    const articles = this.state.articles
      .map((article) => {
        const source = sourceMap.get(article.sourceId);
        return {
          ...article,
          sourceName: source?.name || 'News source',
          sourceUrl: source?.url || '',
          sourceCategory: source?.category || '',
        };
      })
      .sort((a, b) => compareArticles(a, b, now));

    return {
      articles,
      sources,
      meta: {
        lastRefreshAt: this.state.meta.lastRefreshAt || null,
        lastAttemptAt: this.state.meta.lastAttemptAt || null,
        newCount: articles.filter((article) => article.isNew).length,
        savedCount: articles.filter((article) => article.isSaved).length,
      },
    };
  }

  async addSource(rawUrl, options = {}) {
    const url = normalizeSourceUrl(rawUrl);
    if (!url) {
      throw new StoreError(
        'Enter a full website address, such as https://www.example.com or https://example.com/feed.',
        'INVALID_URL',
      );
    }

    const duplicate = this.state.sources.find((source) => source.url === url);
    if (duplicate) {
      throw new StoreError('That website is already in your sources.', 'DUPLICATE_SOURCE', 409);
    }

    const customName = cleanText(options.name || '').slice(0, MAX_SOURCE_NAME);
    const category = cleanText(options.category || '').slice(0, MAX_CATEGORY_NAME);
    const source = {
      id: stableId(url, 12),
      url,
      name: customName || hostnameOf(url) || 'News source',
      customName: Boolean(customName),
      category,
      addedAt: nowIso(),
    };
    this.state.sources.push(source);
    this.state.sourceState[source.id] = {
      hasBaseline: false,
      seen: [],
      lastFetchedAt: null,
      lastAttemptAt: null,
      lastError: null,
      lastErrorAt: null,
      kind: null,
      feedUrl: null,
      etag: null,
      lastModified: null,
    };
    await this.persist();
    return { ...source };
  }

  async updateSource(sourceId, updates = {}) {
    const source = this.state.sources.find((item) => item.id === sourceId);
    if (!source) throw new StoreError('That source no longer exists.', 'SOURCE_NOT_FOUND', 404);

    if (typeof updates.name === 'string') {
      const cleaned = cleanText(updates.name).slice(0, MAX_SOURCE_NAME);
      if (cleaned) {
        source.name = cleaned;
        source.customName = true;
      } else {
        source.name = hostnameOf(source.url) || 'News source';
        source.customName = false;
      }
    }

    if (typeof updates.category === 'string') {
      source.category = cleanText(updates.category).slice(0, MAX_CATEGORY_NAME);
    }

    await this.persist();
    return { ...source };
  }

  async removeSource(sourceId) {
    const source = this.state.sources.find((item) => item.id === sourceId);
    if (!source) throw new StoreError('That source no longer exists.', 'SOURCE_NOT_FOUND', 404);

    this.state.sources = this.state.sources.filter((item) => item.id !== sourceId);
    delete this.state.sourceState[sourceId];
    this.state.articles = this.state.articles.filter((article) => article.sourceId !== sourceId);
    await this.persist();
    return { ...source };
  }

  async applySourceResult(sourceId, result) {
    const source = this.state.sources.find((item) => item.id === sourceId);
    if (!source) return null;

    const meta = this.state.sourceState[sourceId] || {};
    const seen = new Set(meta.seen || []);
    const baseline = Boolean(meta.hasBaseline);
    const timestamp = nowIso();
    const existingById = new Map(this.state.articles.map((article) => [article.id, article]));
    let added = 0;
    let markedNew = 0;

    for (const item of result.articles || []) {
      if (!item?.link || !item?.title) continue;
      const id = stableId(item.link, 20);
      const existing = existingById.get(id);
      const seenBefore = seen.has(id);

      if (existing) {
        existing.title = cleanText(item.title).slice(0, 240);
        if (item.excerpt) existing.excerpt = cleanText(item.excerpt).slice(0, 320);
        if (item.image) existing.image = item.image;
        if (item.publishedAt) existing.publishedAt = item.publishedAt;
        existing.lastSeenAt = timestamp;
        existing.order = Number.isFinite(item.order) ? item.order : existing.order;
      } else {
        const isNew = baseline && !seenBefore;
        const article = {
          id,
          sourceId,
          title: cleanText(item.title).slice(0, 240),
          link: item.link,
          excerpt: cleanText(item.excerpt || '').slice(0, 320),
          image: item.image || null,
          publishedAt: item.publishedAt || null,
          firstSeenAt: timestamp,
          lastSeenAt: timestamp,
          isNew,
          isSaved: false,
          order: Number.isFinite(item.order) ? item.order : 0,
        };
        this.state.articles.push(article);
        existingById.set(id, article);
        added += 1;
        if (isNew) markedNew += 1;
      }
      seen.add(id);
    }

    const displayName = cleanText(result.name || '').slice(0, MAX_SOURCE_NAME);
    if (displayName && !source.customName) source.name = displayName;

    this.state.sourceState[sourceId] = {
      hasBaseline: true,
      seen: [...seen].slice(-MAX_SEEN_IDS),
      lastFetchedAt: timestamp,
      lastAttemptAt: timestamp,
      lastError: null,
      lastErrorAt: null,
      kind: result.kind || 'feed',
      feedUrl: result.feedUrl || null,
      etag: result.etag ?? null,
      lastModified: result.lastModified ?? null,
    };
    this.state.meta.lastRefreshAt = timestamp;
    this.state.meta.lastAttemptAt = timestamp;

    this.pruneArticles();
    await this.persist();
    return { added, markedNew };
  }

  async markSourceUnchanged(sourceId, cache = {}) {
    const source = this.state.sources.find((item) => item.id === sourceId);
    if (!source) return;

    const timestamp = nowIso();
    const meta = this.state.sourceState[sourceId] || {};
    this.state.sourceState[sourceId] = {
      ...meta,
      hasBaseline: Boolean(meta.hasBaseline),
      seen: Array.isArray(meta.seen) ? meta.seen : [],
      lastFetchedAt: timestamp,
      lastAttemptAt: timestamp,
      lastError: null,
      lastErrorAt: null,
      etag: cache.etag || meta.etag || null,
      lastModified: cache.lastModified || meta.lastModified || null,
    };
    this.state.meta.lastRefreshAt = timestamp;
    this.state.meta.lastAttemptAt = timestamp;
    await this.persist();
  }

  async recordSourceError(sourceId, message) {
    const source = this.state.sources.find((item) => item.id === sourceId);
    if (!source) return;

    const timestamp = nowIso();
    const meta = this.state.sourceState[sourceId] || {};
    this.state.sourceState[sourceId] = {
      hasBaseline: Boolean(meta.hasBaseline),
      seen: Array.isArray(meta.seen) ? meta.seen : [],
      lastFetchedAt: meta.lastFetchedAt || null,
      lastAttemptAt: timestamp,
      lastError: truncate(message || 'Could not read this source.', 280),
      lastErrorAt: timestamp,
      kind: meta.kind || null,
      feedUrl: meta.feedUrl || null,
      etag: meta.etag || null,
      lastModified: meta.lastModified || null,
    };
    this.state.meta.lastAttemptAt = timestamp;
    await this.persist();
  }

  async markRead(articleId) {
    const article = this.state.articles.find((item) => item.id === articleId);
    if (!article) throw new StoreError('That article no longer exists.', 'ARTICLE_NOT_FOUND', 404);
    if (article.isNew) {
      article.isNew = false;
      await this.persist();
    }
    return { id: article.id, isNew: article.isNew };
  }

  async markAllRead(sourceId = null) {
    let changed = 0;
    for (const article of this.state.articles) {
      if (sourceId && article.sourceId !== sourceId) continue;
      if (article.isNew) {
        article.isNew = false;
        changed += 1;
      }
    }
    if (changed > 0) await this.persist();
    return { changed };
  }

  async toggleSaved(articleId, saved = null) {
    const article = this.state.articles.find((item) => item.id === articleId);
    if (!article) throw new StoreError('That article no longer exists.', 'ARTICLE_NOT_FOUND', 404);
    const next = typeof saved === 'boolean' ? saved : !article.isSaved;
    if (article.isSaved !== next) {
      article.isSaved = next;
      await this.persist();
    }
    return { id: article.id, isSaved: article.isSaved };
  }

  exportJson() {
    return {
      version: STORE_VERSION,
      exportedAt: nowIso(),
      sources: this.listSources().map((source) => ({
        name: source.name,
        url: source.url,
        feedUrl: source.feedUrl || null,
        category: source.category || '',
      })),
    };
  }

  exportOpml() {
    const sources = this.listSources();
    const uncategorized = sources.filter((source) => !source.category);
    const groups = new Map();
    for (const source of sources) {
      if (!source.category) continue;
      if (!groups.has(source.category)) groups.set(source.category, []);
      groups.get(source.category).push(source);
    }

    const outlineOf = (source, indent = '    ') => {
      const title = escapeXml(source.name);
      const xmlUrl = escapeXml(source.feedUrl || source.url);
      const htmlUrl = escapeXml(source.url);
      return `${indent}<outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlUrl}" htmlUrl="${htmlUrl}" />`;
    };

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<opml version="2.0">',
      '  <head>',
      '    <title>Local News Sources</title>',
      `    <dateCreated>${new Date().toUTCString()}</dateCreated>`,
      '  </head>',
      '  <body>',
    ];

    for (const source of uncategorized) {
      lines.push(outlineOf(source, '    '));
    }
    for (const [category, items] of groups.entries()) {
      const cat = escapeXml(category);
      lines.push(`    <outline text="${cat}" title="${cat}">`);
      for (const source of items) {
        lines.push(outlineOf(source, '      '));
      }
      lines.push('    </outline>');
    }

    lines.push('  </body>', '</opml>', '');
    return lines.join('\n');
  }

  async importSources(items = []) {
    const added = [];
    let skipped = 0;
    const existingUrls = new Set(this.state.sources.map((source) => source.url));

    for (const entry of items) {
      const url = normalizeSourceUrl(entry?.url || entry?.feedUrl || '');
      if (!url || existingUrls.has(url)) {
        skipped += 1;
        continue;
      }

      const customName = cleanText(entry?.name || '').slice(0, MAX_SOURCE_NAME);
      const hasCustomName = typeof entry?.customName === 'boolean'
        ? entry.customName && Boolean(customName)
        : Boolean(customName);
      const category = cleanText(entry?.category || '').slice(0, MAX_CATEGORY_NAME);
      const source = {
        id: stableId(url, 12),
        url,
        name: customName || hostnameOf(url) || 'News source',
        customName: hasCustomName,
        category,
        addedAt: nowIso(),
      };
      this.state.sources.push(source);
      this.state.sourceState[source.id] = {
        hasBaseline: false,
        seen: [],
        lastFetchedAt: null,
        lastAttemptAt: null,
        lastError: null,
        lastErrorAt: null,
        kind: null,
        feedUrl: null,
        etag: null,
        lastModified: null,
      };
      existingUrls.add(url);
      added.push({ ...source });
    }

    if (added.length > 0) await this.persist();
    return { added, skipped };
  }

  pruneArticles() {
    const bySource = new Map();
    for (const article of this.state.articles) {
      if (!bySource.has(article.sourceId)) bySource.set(article.sourceId, []);
      bySource.get(article.sourceId).push(article);
    }

    const kept = [];
    for (const list of bySource.values()) {
      if (list.length <= MAX_ARTICLES_PER_SOURCE) {
        kept.push(...list);
        continue;
      }
      const saved = list.filter((article) => article.isSaved);
      const now = Date.now();
      const unsaved = list
        .filter((article) => !article.isSaved)
        .sort((a, b) => compareArticles(a, b, now));
      const limit = Math.max(0, MAX_ARTICLES_PER_SOURCE - saved.length);
      kept.push(...saved, ...unsaved.slice(0, limit));
    }

    this.state.articles = kept;
  }
}
