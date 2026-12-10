import crypto from 'node:crypto';

const NAMED_ENTITIES = {
  amp: '&',
  apos: "'",
  bull: '\u2022',
  copy: '\u00a9',
  euro: '\u20ac',
  gt: '>',
  hellip: '\u2026',
  laquo: '\u00ab',
  ldquo: '\u201c',
  lsquo: '\u2018',
  lt: '<',
  mdash: '\u2014',
  middot: '\u00b7',
  nbsp: ' ',
  ndash: '\u2013',
  pound: '\u00a3',
  quot: '"',
  raquo: '\u00bb',
  rdquo: '\u201d',
  reg: '\u00ae',
  rsquo: '\u2019',
  trade: '\u2122',
};

/**
 * Decode the XML/HTML entities that are common in RSS and news markup.
 * Unknown named entities are left intact rather than silently discarded.
 */
export function decodeEntities(value = '') {
  return String(value).replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1]?.toLowerCase() === 'x';
      const codePoint = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function cleanText(value = '') {
  return decodeEntities(String(value))
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Turn snippets of feed HTML into readable plain text. Some feeds encode
 * their HTML twice, so the decode/strip cycle runs twice.
 */
export function stripHtml(value = '') {
  let text = String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, ' ');

  text = decodeEntities(text);
  text = text.replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text);
  return cleanText(text);
}

export function truncate(value = '', max = 220) {
  const text = cleanText(value);
  if (text.length <= max) return text;
  const slice = text.slice(0, Math.max(0, max - 1));
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}\u2026`;
}

export function parseAttributes(source = '') {
  const attributes = {};
  const pattern = /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = pattern.exec(source))) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

export function resolveHttpUrl(href, baseUrl) {
  if (!href || typeof href !== 'string') return null;
  const candidate = decodeEntities(href).trim();
  if (!candidate || candidate.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(candidate)) {
    return null;
  }
  try {
    const url = new URL(candidate, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

const TRACKING_PARAMETERS = new Set([
  'at_campaign',
  'at_custom',
  'at_custom2',
  'at_custom3',
  'at_custom4',
  'at_medium',
  'campaign',
  'cmpid',
  'dclid',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  'ns_campaign',
  'ns_mchannel',
  'ns_source',
  'ocid',
  'oly_anon_id',
  'oly_enc_id',
  'smid',
  'vero_conv',
  'vero_id',
  'yclid',
]);

export function normalizeArticleUrl(href, baseUrl = href) {
  const resolved = resolveHttpUrl(href, baseUrl);
  if (!resolved) return null;
  try {
    const url = new URL(resolved);
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMETERS.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeSourceUrl(input) {
  let value = String(input ?? '').trim();
  if (!value) return null;
  if (value.startsWith('//')) value = `https:${value}`;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) return null;
    value = `https://${value}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (!url.hostname || (!url.hostname.includes('.') && url.hostname !== 'localhost')) return null;
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  if (url.pathname === '/') url.pathname = '';
  return url.toString();
}

export function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function isSameSite(candidateUrl, baseUrl) {
  try {
    const candidate = new URL(candidateUrl);
    const base = new URL(baseUrl);
    const candidateHost = candidate.hostname.replace(/^www\./i, '').toLowerCase();
    const baseHost = base.hostname.replace(/^www\./i, '').toLowerCase();
    return candidateHost === baseHost
      || candidateHost.endsWith(`.${baseHost}`)
      || baseHost.endsWith(`.${candidateHost}`);
  } catch {
    return false;
  }
}

export function stableId(value, length = 20) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, length);
}

export function parseDate(value) {
  if (!value) return null;
  const text = cleanText(value);
  if (!text) return null;
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  // Reject absurd dates that appear in malformed feeds.
  if (date.getUTCFullYear() < 1990 || date.getUTCFullYear() > 2100) return null;
  return date.toISOString();
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function firstNonEmpty(...values) {
  for (const value of values) {
    const text = cleanText(value ?? '');
    if (text) return text;
  }
  return '';
}