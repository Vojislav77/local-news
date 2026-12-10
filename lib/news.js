import { discoverFeeds, extractSiteName, parseHtmlArticles } from './html-parser.js';
import { looksLikeFeed, parseFeed } from './feed-parser.js';
import { hostnameOf } from './util.js';

const MAX_BYTES = 6 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const PROBE_TIMEOUT_MS = 3_500;
const COMMON_FEED_PATHS = ['/feed', '/rss', '/rss.xml', '/atom.xml'];
const COMMON_FEED_SET = new Set(COMMON_FEED_PATHS);

export function isSectionUrl(url) {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, '').toLowerCase();
    return Boolean(pathname) && pathname !== '/index.html' && pathname !== '/index.php';
  } catch {
    return false;
  }
}

export function isRootCommonFeed(feedUrl, pageUrl) {
  try {
    const feed = new URL(feedUrl);
    const page = new URL(pageUrl);
    if (feed.origin !== page.origin) return false;
    const pathname = feed.pathname.replace(/\/+$/, '').toLowerCase();
    return COMMON_FEED_SET.has(pathname);
  } catch {
    return false;
  }
}

function enrichArticlesFromHtml(articles, htmlArticles) {
  if (!Array.isArray(articles) || !Array.isArray(htmlArticles) || htmlArticles.length === 0) {
    return articles;
  }
  const byLink = new Map();
  for (const item of htmlArticles) {
    if (item?.link && item.image && !byLink.has(item.link)) {
      byLink.set(item.link, item);
    }
  }
  if (byLink.size === 0) return articles;
  return articles.map((article) => {
    if (article.image) return article;
    const match = byLink.get(article.link);
    return match?.image ? { ...article, image: match.image } : article;
  });
}
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 LocalNews/1.0';

export class SourceError extends Error {
  constructor(message, code = 'SOURCE_ERROR') {
    super(message);
    this.name = 'SourceError';
    this.code = code;
  }
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'the site';
  }
}

function friendlyFetchFailure(error, url) {
  if (error instanceof SourceError) return error;
  const code = error?.cause?.code || error?.code || '';
  const host = hostLabel(url);
  const messages = {
    CERT_HAS_EXPIRED: `${host} has an expired security certificate.`,
    DEPTH_ZERO_SELF_SIGNED_CERT: `${host} has an invalid security certificate.`,
    EAI_AGAIN: `Could not look up ${host}. Check your internet connection.`,
    ECONNREFUSED: `${host} refused the connection.`,
    ENOTFOUND: `Could not find ${host}. Check the address.`,
    ERR_TLS_CERT_ALTNAME_INVALID: `${host} has an invalid security certificate.`,
    ETIMEDOUT: `${host} took too long to respond.`,
    UND_ERR_CONNECT_TIMEOUT: `${host} took too long to respond.`,
  };
  return new SourceError(messages[code] || `Could not reach ${host}.`, 'FETCH_FAILED');
}

function detectCharset(buffer, contentType) {
  const header = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || '')?.[1];
  let charset = header;
  if (!charset) {
    const head = new TextDecoder('utf-8', { fatal: false }).decode(buffer.subarray(0, 2048));
    charset = /<meta\b[^>]*charset\s*=\s*["']?([^"'\s/>]+)/i.exec(head)?.[1]
      || /<meta\b[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([^"'\s;]+)/i.exec(head)?.[1];
  }
  return charset || 'utf-8';
}

async function fetchDocument(url, { timeoutMs = DEFAULT_TIMEOUT_MS, etag = null, lastModified = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);

  try {
    const headers = {
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, '
        + 'text/html;q=0.95, application/xhtml+xml;q=0.9, */*;q=0.7',
      'accept-language': 'en-US,en;q=0.9',
      'cache-control': 'no-cache',
      pragma: 'no-cache',
      'user-agent': USER_AGENT,
    };
    if (etag) headers['if-none-match'] = etag;
    if (lastModified) headers['if-modified-since'] = lastModified;

    let response;
    try {
      response = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        cache: 'no-store',
        headers,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new SourceError(`${hostLabel(url)} took too long to respond.`, 'TIMEOUT');
      }
      throw friendlyFetchFailure(error, url);
    }

    if (response.status === 304) {
      await response.body?.cancel().catch(() => {});
      return {
        url: response.url || url,
        notModified: true,
        etag: response.headers.get('etag') || etag,
        lastModified: response.headers.get('last-modified') || lastModified,
      };
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) {
        throw new SourceError(`${hostLabel(url)} blocked the request (HTTP ${response.status}).`, 'HTTP_BLOCKED');
      }
      if (response.status === 404) {
        throw new SourceError('That page or feed was not found (HTTP 404).', 'HTTP_NOT_FOUND');
      }
      if (response.status === 429) {
        throw new SourceError(`${hostLabel(url)} is rate-limiting requests. Try again later.`, 'HTTP_RATE_LIMIT');
      }
      throw new SourceError(`${hostLabel(url)} returned HTTP ${response.status}.`, 'HTTP_ERROR');
    }

    const declaredLength = Number.parseInt(response.headers.get('content-length') || '', 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new SourceError('That page is too large to read.', 'TOO_LARGE');
    }

    const chunks = [];
    let total = 0;
    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => {});
            throw new SourceError('That page is too large to read.', 'TOO_LARGE');
          }
          chunks.push(Buffer.from(value));
        }
      } catch (error) {
        if (error instanceof SourceError) throw error;
        if (controller.signal.aborted) {
          throw new SourceError(`${hostLabel(url)} took too long to respond.`, 'TIMEOUT');
        }
        throw new SourceError(`The connection to ${hostLabel(url)} was interrupted.`, 'READ_FAILED');
      } finally {
        reader.releaseLock();
      }
    }

    const buffer = Buffer.concat(chunks);
    const contentType = response.headers.get('content-type') || '';
    let text;
    try {
      text = new TextDecoder(detectCharset(buffer, contentType), { fatal: false }).decode(buffer);
    } catch {
      text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    }

    return {
      url: response.url || url,
      contentType,
      text,
      notModified: false,
      etag: response.headers.get('etag') || null,
      lastModified: response.headers.get('last-modified') || null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeParsedFeed(feed, pageUrl, cache = {}) {
  return {
    name: feed.title || hostnameOf(pageUrl) || 'News source',
    kind: 'feed',
    feedUrl: pageUrl,
    articles: feed.articles,
    etag: cache.etag || null,
    lastModified: cache.lastModified || null,
  };
}

async function probeCommonFeeds(pageUrl, options = {}) {
  let origin;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return null;
  }
  const candidates = COMMON_FEED_PATHS
    .map((pathname) => `${origin}${pathname}`)
    .filter((candidate) => candidate !== pageUrl);

  const results = await Promise.allSettled(
    candidates.map(async (feedUrl) => {
      const doc = await fetchDocument(feedUrl, { ...options, timeoutMs: PROBE_TIMEOUT_MS, etag: null, lastModified: null });
      if (doc.notModified || !looksLikeFeed(doc.text, doc.contentType)) return null;
      const parsed = parseFeed(doc.text, doc.url);
      if (parsed.articles.length === 0) return null;
      return normalizeParsedFeed(parsed, doc.url, doc);
    }),
  );

  for (const outcome of results) {
    if (outcome.status === 'fulfilled' && outcome.value) {
      return outcome.value;
    }
  }
  return null;
}

/**
 * Resolve a user-supplied website into articles:
 * direct feed -> discovered feed -> common feed probe -> HTML article extraction.
 */
export async function fetchSource(sourceUrl, options = {}) {
  const page = await fetchDocument(sourceUrl, options);

  if (page.notModified) {
    return {
      notModified: true,
      etag: page.etag,
      lastModified: page.lastModified,
    };
  }

  if (looksLikeFeed(page.text, page.contentType)) {
    const parsed = parseFeed(page.text, page.url);
    return normalizeParsedFeed(parsed, page.url, page);
  }

  const contentType = page.contentType.toLowerCase();
  const looksLikeHtml = !contentType
    || contentType.includes('html')
    || contentType.includes('text/plain')
    || /<html\b|<body\b/i.test(page.text.slice(0, 4000));

  if (!looksLikeHtml) {
    throw new SourceError('That address did not return a web page or news feed.', 'UNSUPPORTED_CONTENT');
  }

  const siteName = extractSiteName(page.text, page.url);
  const feeds = discoverFeeds(page.text, page.url).filter((feed) => feed !== page.url);
  let parsedHtmlCache = null;
  const getParsedHtml = () => {
    if (!parsedHtmlCache) parsedHtmlCache = parseHtmlArticles(page.text, page.url);
    return parsedHtmlCache;
  };
  let feedWarning = '';
  let emptyFeed = null;

  for (const feedUrl of feeds.slice(0, 2)) {
    try {
      const feedDocument = await fetchDocument(feedUrl, { ...options, etag: null, lastModified: null });
      if (feedDocument.notModified) continue;
      const parsed = parseFeed(feedDocument.text, feedDocument.url);
      if (parsed.articles.length > 0) {
        const normalized = normalizeParsedFeed(parsed, feedDocument.url, feedDocument);
        if (normalized.articles.some((article) => !article.image)) {
          normalized.articles = enrichArticlesFromHtml(normalized.articles, getParsedHtml().articles);
        }
        return normalized;
      }
      emptyFeed ??= parsed;
    } catch (error) {
      feedWarning = error.message;
    }
  }

  // If the user explicitly added a section/tag/category page (e.g. /tag/srbija/ or /najnovije/)
  // and the page does not advertise its own feed, keep the page's own HTML articles instead of
  // replacing them with the site's root /rss.xml or /feed.
  if (feeds.length === 0 && isSectionUrl(page.url)) {
    const parsedHtml = getParsedHtml();
    if (parsedHtml.articles.length > 0) {
      return {
        name: parsedHtml.title || siteName || hostnameOf(page.url),
        kind: 'html',
        feedUrl: null,
        articles: parsedHtml.articles,
        etag: page.etag,
        lastModified: page.lastModified,
      };
    }
  }

  if (feeds.length === 0 && options.probeCommonFeeds !== false) {
    const probed = await probeCommonFeeds(page.url, options);
    if (probed) {
      if (probed.articles.some((article) => !article.image)) {
        probed.articles = enrichArticlesFromHtml(probed.articles, getParsedHtml().articles);
      }
      return probed;
    }
  }

  const parsedHtml = getParsedHtml();
  if (parsedHtml.articles.length > 0) {
    return {
      name: parsedHtml.title || siteName || hostnameOf(page.url),
      kind: 'html',
      feedUrl: null,
      articles: parsedHtml.articles,
      etag: page.etag,
      lastModified: page.lastModified,
    };
  }

  if (emptyFeed) {
    return {
      name: emptyFeed.title || siteName || hostnameOf(page.url),
      kind: 'feed',
      feedUrl: feeds[0] || page.url,
      articles: [],
      etag: page.etag,
      lastModified: page.lastModified,
    };
  }

  const suffix = feedWarning ? ` (${feedWarning})` : '';
  throw new SourceError(
    `No article links were found on this page. Try the site's RSS or Atom feed URL instead.${suffix}`,
    'NO_ARTICLES',
  );
}

export { fetchDocument };