import {
  cleanText,
  escapeRegExp,
  firstNonEmpty,
  normalizeArticleUrl,
  parseAttributes,
  parseDate,
  resolveHttpUrl,
  stripHtml,
  truncate,
} from './util.js';

/**
 * A deliberately small, dependency-free RSS 2.0 / Atom / RDF reader.
 * It works on the predictable XML shapes used by news feeds rather than
 * trying to be a full XML implementation.
 */
export function looksLikeFeed(text = '', contentType = '') {
  const type = String(contentType).toLowerCase();
  if (/application\/(rss|atom)\+xml|application\/rdf\+xml/.test(type)) {
    return true;
  }
  const start = String(text)
    .replace(/^\uFEFF/, '')
    .trimStart()
    .slice(0, 1600);
  if (/^<\?xml\b/i.test(start) && /<(rss|feed|rdf:RDF)\b/i.test(start)) return true;
  return /^<(rss|feed|rdf:RDF)\b/i.test(start);
}

function tagPattern(tagName) {
  const escaped = escapeRegExp(tagName);
  return new RegExp(`<${escaped}(?=[\\s/>])([^>]*)>([\\s\\S]*?)<\\/${escaped}\\s*>`, 'i');
}

function findTag(block, tagNames) {
  for (const name of tagNames) {
    const match = tagPattern(name).exec(block);
    if (match) return { attributes: parseAttributes(match[1]), inner: match[2] };
  }
  return null;
}

function tagText(block, tagNames) {
  const tag = findTag(block, tagNames);
  return tag ? stripHtml(tag.inner) : '';
}

function allTags(block, tagName) {
  const escaped = escapeRegExp(tagName);
  const pattern = new RegExp(`<${escaped}(?=[\\s/>])([^>]*)>`, 'gi');
  return [...block.matchAll(pattern)].map((match) => ({
    attributes: parseAttributes(match[1]),
    raw: match[0],
  }));
}

function readLink(item, baseUrl = '') {
  const links = allTags(item, 'link');
  let fallback = null;

  for (const link of links) {
    const href = link.attributes.href;
    if (!href) continue;
    const rel = (link.attributes.rel || 'alternate').toLowerCase();
    const type = (link.attributes.type || '').toLowerCase();
    if (rel === 'enclosure' || type.startsWith('image/') || type.startsWith('video/')) continue;
    const url = normalizeArticleUrl(href, baseUrl || href);
    if (!url) continue;
    if (rel === 'alternate' || !link.attributes.rel) return url;
    fallback ??= url;
  }

  const textLink = /<link(?=[\s/>])[^>]*>([\s\S]*?)<\/link>/i.exec(item);
  if (textLink) {
    const text = stripHtml(textLink[1]);
    const url = normalizeArticleUrl(text, baseUrl || text);
    if (url) return url;
  }

  const guid = tagText(item, ['guid', 'id']);
  if (guid) {
    const url = normalizeArticleUrl(guid, baseUrl || guid);
    if (url) return url;
  }

  return fallback;
}

function looksLikeImage(url = '', type = '') {
  if (String(type).toLowerCase().startsWith('image/')) return true;
  return /\.(avif|bmp|gif|jpe?g|png|webp)(?:[?#].*)?$/i.test(url);
}

function fixMalformedImageUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const bareHost = host.replace(/^www\./, '');
    const lowerPath = parsed.pathname.toLowerCase();
    for (const prefix of [`/${host}/`, `/${bareHost}/`]) {
      if (lowerPath.startsWith(prefix)) {
        parsed.pathname = parsed.pathname.slice(prefix.length - 1);
        return parsed.toString();
      }
    }
    return url;
  } catch {
    return url;
  }
}

function isNonImageMediaUrl(url = '') {
  return /(?:youtube\.com\/embed\/|youtu\.be\/|vimeo\.com\/|\.(?:mp4|m4v|mov|webm|mp3|m4a|ogg|wav|pdf)(?:[?#].*)?$)/i.test(url);
}

function readImage(item, baseUrl = '') {
  const candidates = [];

  for (const tagName of ['media:content', 'media:thumbnail', 'enclosure', 'itunes:image']) {
    for (const tag of allTags(item, tagName)) {
      const url = tag.attributes.url || tag.attributes.href;
      const medium = (tag.attributes.medium || '').toLowerCase();
      const type = (tag.attributes.type || '').toLowerCase();
      if (!url) continue;
      if (isNonImageMediaUrl(url)) continue;
      if (medium && medium !== 'image') continue;
      if (tagName === 'media:content' && tag.attributes.duration && medium !== 'image' && !type.startsWith('image/')) continue;
      if (tagName === 'enclosure' && !type.startsWith('image/') && !looksLikeImage(url, type)) continue;
      if (tagName === 'media:content' && medium !== 'image' && !type.startsWith('image/') && !looksLikeImage(url, type)) {
        continue;
      }
      candidates.push(url);
    }
  }

  for (const link of allTags(item, 'link')) {
    const rel = (link.attributes.rel || '').toLowerCase();
    const type = (link.attributes.type || '').toLowerCase();
    if (rel === 'enclosure' && type.startsWith('image/') && link.attributes.href) {
      candidates.push(link.attributes.href);
    }
  }

  const html = findTag(item, ['content:encoded', 'description', 'summary', 'content'])?.inner ?? '';
  const imageMatch = /<img\b([^>]*)>/i.exec(html);
  if (imageMatch) {
    const attributes = parseAttributes(imageMatch[1]);
    const src = attributes.src || attributes['data-src'] || attributes['data-lazy-src'];
    if (src) candidates.push(src);
  }

  for (const candidate of candidates) {
    const url = resolveHttpUrl(candidate, baseUrl || candidate);
    if (url) return fixMalformedImageUrl(url);
  }
  return null;
}

function deriveTitle(item, link) {
  const title = tagText(item, ['title', 'media:title']);
  if (title) return truncate(title, 240);
  try {
    const pathname = new URL(link).pathname;
    const leaf = decodeURIComponent(pathname.split('/').filter(Boolean).at(-1) || '');
    const readable = leaf.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ').trim();
    return readable ? truncate(readable, 160) : '';
  } catch {
    return '';
  }
}

function readExcerpt(item, title) {
  const raw = firstNonEmpty(
    findTag(item, ['description', 'summary', 'content:encoded', 'content'])?.inner,
  );
  if (!raw) return '';
  let excerpt = stripHtml(raw);
  if (!excerpt) return '';
  if (excerpt.toLowerCase() === title.toLowerCase()) return '';
  excerpt = excerpt.replace(/\s*(read more|continue reading|view article)\s*[.!]?\s*$/i, '');
  return truncate(excerpt, 230);
}

function feedTitle(xml) {
  const firstItem = /<(item|entry)(?=[\s/>])/i.exec(xml);
  const prefix = firstItem ? xml.slice(0, firstItem.index) : xml;
  const title = tagText(prefix, ['title']);
  return truncate(title, 90);
}

export function parseFeed(xml = '', baseUrl = '') {
  const source = String(xml).replace(/^\uFEFF/, '');
  const title = feedTitle(source);
  const articles = [];
  const seen = new Set();
  const itemPattern = /<(item|entry)(?=[\s>])(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let match;

  while ((match = itemPattern.exec(source)) && articles.length < 80) {
    const item = match[2];
    const link = readLink(item, baseUrl);
    if (!link) continue;
    const normalizedLink = normalizeArticleUrl(link, baseUrl || link);
    if (!normalizedLink || seen.has(normalizedLink)) continue;
    const articleTitle = deriveTitle(item, normalizedLink);
    if (!articleTitle) continue;

    const date = parseDate(firstNonEmpty(
      tagText(item, ['pubDate']),
      tagText(item, ['published']),
      tagText(item, ['updated']),
      tagText(item, ['dc:date']),
      tagText(item, ['date']),
    ));

    seen.add(normalizedLink);
    articles.push({
      title: articleTitle,
      link: normalizedLink,
      excerpt: readExcerpt(item, articleTitle),
      image: readImage(item, baseUrl || normalizedLink),
      publishedAt: date,
      order: articles.length,
    });
  }

  return { title: cleanText(title), articles };
}