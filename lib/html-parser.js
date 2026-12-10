import {
  cleanText,
  hostnameOf,
  isSameSite,
  normalizeArticleUrl,
  parseAttributes,
  parseDate,
  resolveHttpUrl,
  stripHtml,
  truncate,
} from './util.js';

const SOCIAL_HOSTS = new Set([
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'pinterest.com',
  'reddit.com',
  'tiktok.com',
  'twitter.com',
  'whatsapp.com',
  'x.com',
  'youtube.com',
]);

const BAD_PATH = /(?:^|\/)(about|account|advertise|advertising|archive|author|authors|careers|category|categories|contact|cookies|corrections|events|faq|feed|help|jobs|login|logout|newsletter|privacy|register|search|shop|sign-?in|sign-?up|sitemap|subscribe|tag|tags|terms|topics)(?:\/|$)/i;
const BAD_EXTENSION = /\.(avif|bmp|css|gif|ico|jpe?g|js|json|mp3|mp4|pdf|png|rss|svg|webp|xml|zip)$/i;
const GENERIC_LINK = /^(advertisement|all news|back|click here|continue reading|home|learn more|log in|login|menu|more|more news|next|previous|read more|register|search|see all|see more|sign in|sign up|subscribe|view all|view more)$/i;
const GENERIC_SITE_NAMES = new Set(['home', 'latest', 'latest news', 'news', 'start', 'welcome']);
const BAD_EXCERPT = /^(advertisement|by |sign up|subscribe|share this|listen to|watch:)/i;

function extractMeta(html, names) {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const attributes = parseAttributes(tag.slice(5, -1));
    const key = (attributes.property || attributes.name || attributes.itemprop || '').toLowerCase();
    if (wanted.has(key) && attributes.content) return cleanText(attributes.content);
  }
  return '';
}

function pageBaseUrl(html, fallback) {
  const base = /<base\b([^>]*)>/i.exec(html);
  if (!base) return fallback;
  const attributes = parseAttributes(base[1]);
  return resolveHttpUrl(attributes.href, fallback) || fallback;
}

export function discoverFeeds(html, pageUrl) {
  const base = pageBaseUrl(html, pageUrl);
  const feeds = [];
  const seen = new Set();
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];

  for (const tag of linkTags) {
    const attributes = parseAttributes(tag.slice(5, -1));
    const rels = (attributes.rel || '').toLowerCase().split(/\s+/);
    if (!rels.includes('alternate')) continue;
    const type = (attributes.type || '').toLowerCase();
    const title = (attributes.title || '').toLowerCase();
    const isFeed = /(rss|atom|rdf)\+xml/.test(type)
      || type === 'application/rss+xml'
      || type === 'application/atom+xml'
      || (type.includes('xml') && /(rss|atom|feed)/.test(title));
    if (!isFeed || !attributes.href) continue;
    const url = resolveHttpUrl(attributes.href, base);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    feeds.push({ url, type });
  }

  feeds.sort((a, b) => {
    const rank = (feed) => (/(rss|atom|rdf)\+xml/.test(feed.type) ? 0 : 1);
    return rank(a) - rank(b);
  });
  return feeds.slice(0, 4).map((feed) => feed.url);
}

export function extractSiteName(html, pageUrl) {
  const explicit = extractMeta(html, [
    'og:site_name',
    'application-name',
    'twitter:site',
  ]);
  if (explicit) return truncate(explicit.replace(/^@/, ''), 60);

  const title = stripHtml(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  if (title) {
    const parts = title.split(/\s+(?:\||-|–|—|·|•|::)\s+/).filter(Boolean);
    let candidate = parts[0] || title;
    if (GENERIC_SITE_NAMES.has(candidate.toLowerCase()) && parts.length > 1) {
      candidate = parts.at(-1);
    }
    if (candidate.length >= 2 && candidate.length <= 60) return candidate;
    return truncate(title, 60);
  }

  return hostnameOf(pageUrl) || 'News source';
}

function removeElements(html, tagNames) {
  let result = html;
  for (const tagName of tagNames) {
    const pattern = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}\\s*>`, 'gi');
    result = result.replace(pattern, ' ');
  }
  return result;
}

function stripDocumentNoise(html) {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|canvas|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

function isBadArticleUrl(url, pageUrl) {
  let parsed;
  let page;
  try {
    parsed = new URL(url);
    page = new URL(pageUrl);
  } catch {
    return true;
  }

  const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  if (SOCIAL_HOSTS.has(host)) return true;
  if (BAD_EXTENSION.test(parsed.pathname)) return true;
  if (BAD_PATH.test(parsed.pathname)) return true;
  if (parsed.pathname === '/' || parsed.pathname === '/index.html') return true;
  if (!isSameSite(url, pageUrl)) return true;
  if (parsed.href === page.origin || parsed.href === page.href) return true;
  return false;
}

function isUsableTitle(title) {
  const text = cleanText(title);
  if (text.length < 12 || text.length > 240) return false;
  if (GENERIC_LINK.test(text)) return false;
  if (/^[\d\s.,:;!?%°+-]+$/.test(text)) return false;
  return true;
}

function headingInside(html) {
  const heading = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(html);
  return heading ? stripHtml(heading[1]) : '';
}

function isLikelyIconImage(url = '') {
  return /\.svg(?:[?#].*)?$/i.test(url);
}

function findImage(html, baseUrl) {
  const imageTags = html.match(/<img\b[^>]*>/gi) ?? [];
  for (const tag of imageTags) {
    const attributes = parseAttributes(tag.slice(4, -1));
    const width = Number.parseInt(attributes.width, 10);
    const height = Number.parseInt(attributes.height, 10);
    if ((Number.isFinite(width) && width <= 2) || (Number.isFinite(height) && height <= 2)) continue;

    let candidate = attributes['data-src']
      || attributes['data-lazy-src']
      || attributes['data-original']
      || attributes.src
      || '';

    if (!candidate && attributes.srcset) {
      candidate = attributes.srcset.split(',')[0]?.trim().split(/\s+/)[0] ?? '';
    }
    if (!candidate && attributes['data-srcset']) {
      candidate = attributes['data-srcset'].split(',')[0]?.trim().split(/\s+/)[0] ?? '';
    }
    if (!candidate) continue;

    const url = resolveHttpUrl(candidate, baseUrl);
    if (url && !isLikelyIconImage(url)) return url;
  }

  const source = /<source\b([^>]*)>/i.exec(html);
  if (source) {
    const attributes = parseAttributes(source[1]);
    const candidate = attributes.srcset?.split(',')[0]?.trim().split(/\s+/)[0];
    if (candidate) {
      const url = resolveHttpUrl(candidate, baseUrl);
      if (url && !isLikelyIconImage(url)) return url;
    }
  }

  return null;
}

function collectAnchorImages(html, pageUrl) {
  const base = pageBaseUrl(html, pageUrl);
  const imagesByLink = new Map();
  const anchors = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  for (const anchor of anchors) {
    const attributes = parseAttributes(anchor[1]);
    if (!attributes.href) continue;
    const link = normalizeArticleUrl(attributes.href, base);
    if (!link || imagesByLink.has(link) || isBadArticleUrl(link, pageUrl)) continue;
    const image = findImage(anchor[2], base);
    if (image) imagesByLink.set(link, image);
  }
  return imagesByLink;
}

function findExcerpt(html, title) {
  const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  for (const paragraph of paragraphs) {
    const text = stripHtml(paragraph[1]);
    if (text.length < 45 || text.length > 600) continue;
    if (BAD_EXCERPT.test(text)) continue;
    if (text.toLowerCase() === cleanText(title).toLowerCase()) continue;
    return truncate(text, 230);
  }
  return '';
}

function findDate(html) {
  const timeTags = [...html.matchAll(/<time\b([^>]*)>([\s\S]*?)<\/time>/gi)];
  for (const time of timeTags) {
    const attributes = parseAttributes(time[1]);
    const date = parseDate(attributes.datetime) || parseDate(stripHtml(time[2]));
    if (date) return date;
  }
  return null;
}

function bestAnchor(html, baseUrl) {
  const anchors = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  let best = null;

  for (const anchor of anchors) {
    const attributes = parseAttributes(anchor[1]);
    const href = attributes.href;
    if (!href) continue;
    const link = normalizeArticleUrl(href, baseUrl);
    if (!link || isBadArticleUrl(link, baseUrl)) continue;

    const text = stripHtml(anchor[2]);
    const title = isUsableTitle(text)
      ? text
      : (isUsableTitle(attributes['aria-label']) ? attributes['aria-label'] : headingInside(anchor[2]));
    if (!isUsableTitle(title)) continue;

    let score = Math.min(cleanText(title).length, 120);
    if (/<h[1-4]\b/i.test(anchor[2])) score += 35;
    if (attributes.title) score += 4;
    if (score > (best?.score ?? 0)) best = { href: link, title: cleanText(title), score };
  }

  return best;
}

function articleFromBlock(block, pageUrl) {
  const base = pageBaseUrl(block, pageUrl);
  const anchor = bestAnchor(block, base);
  if (!anchor) return null;
  return {
    title: truncate(anchor.title, 240),
    link: anchor.href,
    excerpt: findExcerpt(block, anchor.title),
    image: findImage(block, base),
    publishedAt: findDate(block),
  };
}

function fallbackAnchors(html, pageUrl, anchorImages = null) {
  const base = pageBaseUrl(html, pageUrl);
  const imageMap = anchorImages || collectAnchorImages(html, pageUrl);
  const anchors = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
  const results = [];
  for (const anchor of anchors) {
    const attributes = parseAttributes(anchor[1]);
    if (!attributes.href) continue;
    const link = normalizeArticleUrl(attributes.href, base);
    if (!link || isBadArticleUrl(link, pageUrl)) continue;
    const heading = headingInside(anchor[2]);
    const text = stripHtml(anchor[2]);
    const title = isUsableTitle(heading) ? heading : (isUsableTitle(text) ? text : '');
    if (!isUsableTitle(title)) continue;
    if (!heading && text.length > 0 && text.length < 24) continue;
    results.push({
      title: truncate(cleanText(title), 240),
      link,
      excerpt: findExcerpt(anchor[2], title),
      image: findImage(anchor[2], base) || imageMap.get(link) || null,
      publishedAt: findDate(anchor[2]),
    });
  }
  return results;
}

function extractJsonLdImage(image, baseUrl) {
  if (!image) return null;
  if (typeof image === 'string') return resolveHttpUrl(image, baseUrl);
  if (Array.isArray(image)) {
    for (const item of image) {
      const resolved = extractJsonLdImage(item, baseUrl);
      if (resolved) return resolved;
    }
    return null;
  }
  if (typeof image === 'object') {
    return resolveHttpUrl(image.url || image.contentUrl || '', baseUrl);
  }
  return null;
}

function collectJsonLdNodes(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdNodes(item, out);
    return;
  }
  out.push(node);
  if (Array.isArray(node['@graph'])) collectJsonLdNodes(node['@graph'], out);
  if (Array.isArray(node.itemListElement)) collectJsonLdNodes(node.itemListElement, out);
  if (node.mainEntity && typeof node.mainEntity === 'object') collectJsonLdNodes(node.mainEntity, out);
  if (node.item && typeof node.item === 'object') collectJsonLdNodes(node.item, out);
}

function extractJsonLdArticles(html, pageUrl) {
  const base = pageBaseUrl(html, pageUrl);
  const byLink = new Map();
  const list = [];
  const scripts = [...String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];

  for (const script of scripts) {
    const attrs = parseAttributes(script[1]);
    if (!String(attrs.type || '').toLowerCase().includes('ld+json')) continue;
    let data;
    try {
      data = JSON.parse(script[2].trim());
    } catch {
      continue;
    }

    const nodes = [];
    collectJsonLdNodes(data, nodes);
    for (const node of nodes) {
      const rawTypes = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      const types = rawTypes.map((t) => String(t || '').toLowerCase());
      const isArticle = types.some((t) => t.includes('article') || t === 'reportage' || t === 'blogposting' || t === 'listitem');
      if (!isArticle) continue;

      const rawUrl = typeof node.url === 'string'
        ? node.url
        : (typeof node.mainEntityOfPage === 'string' ? node.mainEntityOfPage : node.mainEntityOfPage?.['@id']);
      if (!rawUrl) continue;

      const link = normalizeArticleUrl(rawUrl, base);
      if (!link || isBadArticleUrl(link, pageUrl)) continue;

      const title = cleanText(node.headline || node.name || '');
      const excerpt = cleanText(node.description || '');
      const image = extractJsonLdImage(node.image || node.thumbnailUrl, base);
      const publishedAt = parseDate(node.datePublished || node.dateCreated || node.dateModified);

      const entry = {
        title: isUsableTitle(title) ? truncate(title, 240) : '',
        link,
        excerpt: excerpt && excerpt.toLowerCase() !== title.toLowerCase() ? truncate(excerpt, 230) : '',
        image,
        publishedAt,
      };
      if (!byLink.has(link)) {
        byLink.set(link, entry);
        if (entry.title) list.push(entry);
      } else {
        const prev = byLink.get(link);
        if (!prev.publishedAt && entry.publishedAt) prev.publishedAt = entry.publishedAt;
        if (!prev.image && entry.image) prev.image = entry.image;
        if (!prev.excerpt && entry.excerpt) prev.excerpt = entry.excerpt;
        if (!prev.title && entry.title) prev.title = entry.title;
      }
    }
  }

  return { byLink, list };
}

export function parseHtmlArticles(html, pageUrl) {
  const jsonLd = extractJsonLdArticles(html, pageUrl);
  const clean = stripDocumentNoise(html);
  const anchorImages = collectAnchorImages(clean, pageUrl);
  const title = extractSiteName(html, pageUrl);
  const articles = [];
  const seenLinks = new Set();

  const add = (article) => {
    if (!article || !article.link) return;
    if (seenLinks.has(article.link)) return;
    seenLinks.add(article.link);
    const meta = jsonLd.byLink.get(article.link);
    articles.push({
      ...article,
      excerpt: article.excerpt || meta?.excerpt || '',
      image: article.image || anchorImages.get(article.link) || meta?.image || null,
      publishedAt: article.publishedAt || meta?.publishedAt || null,
      order: articles.length,
    });
  };

  const articleBlocks = [...clean.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)];
  for (const block of articleBlocks) {
    add(articleFromBlock(block[1], pageUrl));
    if (articles.length >= 50) break;
  }

  if (articles.length < 8) {
    for (const item of jsonLd.list) {
      add(item);
      if (articles.length >= 50) break;
    }
  }

  if (articles.length < 8) {
    let main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(clean)?.[1] ?? '';
    if (!main) {
      main = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(clean)?.[1] ?? clean;
    }
    main = removeElements(main, ['nav', 'header', 'footer', 'aside', 'form', 'dialog']);
    for (const article of fallbackAnchors(main, pageUrl, anchorImages)) {
      add(article);
      if (articles.length >= 50) break;
    }
  }

  return { title, articles };
}