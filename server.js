import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NewsRefresher } from './lib/refresh.js';
import { NewsStore, StoreError, parseOpml } from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 4317;
const MAX_BODY_BYTES = 256 * 1024;

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "base-uri 'none'",
    "connect-src 'self'",
    "font-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: http: https:",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
  ].join('; '),
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

function sendJson(res, status, payload) {
  const body = `${JSON.stringify(payload)}\n`;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function httpError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function readJson(req) {
  const type = (req.headers['content-type'] || '').toLowerCase();
  if (type && !type.includes('application/json')) {
    throw httpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send this request as JSON.');
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw httpError(413, 'BODY_TOO_LARGE', 'That request is too large.');
    }
    chunks.push(chunk);
  }

  if (total === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch {
    throw httpError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
  }
}

function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers.host;
  const allowed = new Set([
    `http://${host}`,
    `https://${host}`,
    `http://127.0.0.1:${req.socket.localPort}`,
    `http://localhost:${req.socket.localPort}`,
  ]);
  if (!allowed.has(origin)) {
    throw httpError(403, 'CROSS_ORIGIN_REQUEST', 'Cross-origin requests are not allowed.');
  }
}

function feedWithStatus(feed, refresher) {
  return {
    ...feed,
    refreshing: refresher.busy,
  };
}

function summaryOf(refresh) {
  return {
    skipped: Boolean(refresh.skipped),
    attempted: refresh.attempted ?? 0,
    succeeded: refresh.succeeded ?? 0,
    failed: refresh.failed ?? 0,
    errors: refresh.errors ?? [],
  };
}

async function handleApi(req, res, parsed, store, refresher, onShutdown) {
  const pathname = decodeURIComponent(parsed.pathname);

  if (req.method === 'GET' && pathname === '/api/feed') {
    sendJson(res, 200, feedWithStatus(store.getFeed(), refresher));
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      uptime: Math.round(process.uptime()),
      sources: store.listSources().length,
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/sources/export') {
    const format = (parsed.searchParams.get('format') || 'opml').toLowerCase();
    if (format === 'json') {
      const body = `${JSON.stringify(store.exportJson(), null, 2)}\n`;
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="local-news-sources.json"',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
      return true;
    }

    const opml = store.exportOpml();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Cache-Control': 'no-store',
      'Content-Type': 'text/x-opml+xml; charset=utf-8',
      'Content-Disposition': 'attachment; filename="local-news-sources.opml"',
      'Content-Length': Buffer.byteLength(opml),
    });
    res.end(opml);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/sources/import') {
    assertSameOrigin(req);
    const body = await readJson(req);
    let items = [];
    if (typeof body.opml === 'string' && body.opml.trim()) {
      items = parseOpml(body.opml);
    } else if (Array.isArray(body.sources)) {
      items = body.sources;
    } else {
      throw httpError(400, 'INVALID_IMPORT', 'Provide an OPML file or a JSON sources list.');
    }

    if (items.length === 0) {
      throw httpError(400, 'EMPTY_IMPORT', 'No valid sources were found in that file.');
    }

    const imported = await store.importSources(items);
    let refresh = null;
    if (imported.added.length > 0) {
      try {
        refresh = await refresher.refreshAll({
          force: true,
          sourceIds: imported.added.map((source) => source.id),
        });
      } catch {
        refresh = null;
      }
    }

    sendJson(res, 200, {
      ...feedWithStatus(store.getFeed(), refresher),
      imported: {
        added: imported.added.length,
        skipped: imported.skipped,
      },
      refresh: refresh ? summaryOf(refresh) : null,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/sources') {
    assertSameOrigin(req);
    const body = await readJson(req);
    const source = await store.addSource(body.url, {
      name: body.name,
      category: body.category,
    });
    let refresh = null;
    let unexpectedError = '';
    try {
      refresh = await refresher.refreshAll({ force: true, sourceIds: [source.id] });
    } catch (error) {
      unexpectedError = error?.message || 'The source was saved but could not be read.';
    }
    const feed = store.getFeed();
    const sourceStatus = feed.sources.find((item) => item.id === source.id) || source;
    sendJson(res, 201, {
      ...feedWithStatus(feed, refresher),
      source: sourceStatus,
      refresh: refresh ? summaryOf(refresh) : null,
      warning: sourceStatus.lastError || unexpectedError || null,
    });
    return true;
  }

  const sourceRefreshMatch = /^\/api\/sources\/([a-f0-9]{12})\/refresh$/i.exec(pathname);
  if (sourceRefreshMatch && req.method === 'POST') {
    assertSameOrigin(req);
    await readJson(req);
    const sourceId = sourceRefreshMatch[1];
    const exists = store.listSources().some((item) => item.id === sourceId);
    if (!exists) throw new StoreError('That source no longer exists.', 'SOURCE_NOT_FOUND', 404);
    const refresh = await refresher.refreshAll({ force: true, sourceIds: [sourceId] });
    sendJson(res, 200, {
      ...feedWithStatus(refresh.feed, refresher),
      refresh: summaryOf(refresh),
    });
    return true;
  }

  const sourceMatch = /^\/api\/sources\/([a-f0-9]{12})$/i.exec(pathname);
  if (sourceMatch && req.method === 'PATCH') {
    assertSameOrigin(req);
    const body = await readJson(req);
    const updated = await store.updateSource(sourceMatch[1], {
      name: body.name,
      category: body.category,
    });
    sendJson(res, 200, {
      ...feedWithStatus(store.getFeed(), refresher),
      source: updated,
    });
    return true;
  }

  if (sourceMatch && req.method === 'DELETE') {
    assertSameOrigin(req);
    await store.removeSource(sourceMatch[1]);
    sendJson(res, 200, feedWithStatus(store.getFeed(), refresher));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/refresh') {
    assertSameOrigin(req);
    const body = await readJson(req);
    const refresh = await refresher.refreshAll({ force: Boolean(body.force) });
    sendJson(res, 200, {
      ...feedWithStatus(refresh.feed, refresher),
      refresh: summaryOf(refresh),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/articles/read-all') {
    assertSameOrigin(req);
    const body = await readJson(req);
    const sourceId = typeof body.sourceId === 'string' && body.sourceId ? body.sourceId : null;
    const result = await store.markAllRead(sourceId);
    sendJson(res, 200, {
      ...feedWithStatus(store.getFeed(), refresher),
      changed: result.changed,
    });
    return true;
  }

  const readMatch = /^\/api\/articles\/([a-f0-9]{20})\/read$/i.exec(pathname);
  if (readMatch && req.method === 'POST') {
    assertSameOrigin(req);
    await readJson(req);
    const result = await store.markRead(readMatch[1]);
    sendJson(res, 200, result);
    return true;
  }

  const saveMatch = /^\/api\/articles\/([a-f0-9]{20})\/save$/i.exec(pathname);
  if (saveMatch && req.method === 'POST') {
    assertSameOrigin(req);
    const body = await readJson(req);
    const saved = typeof body.saved === 'boolean' ? body.saved : null;
    const result = await store.toggleSaved(saveMatch[1], saved);
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/shutdown') {
    assertSameOrigin(req);
    await readJson(req);
    sendJson(res, 200, { ok: true, shuttingDown: true });
    if (typeof onShutdown === 'function') {
      setTimeout(() => onShutdown(), 120).unref();
    }
    return true;
  }

  if (pathname.startsWith('/api/')) {
    sendError(res, 404, 'API_NOT_FOUND', 'That API endpoint does not exist.');
    return true;
  }

  return false;
}

async function serveStatic(req, res, pathname, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Static files only support GET.');
    return;
  }

  if (pathname.includes('\0')) {
    sendError(res, 400, 'BAD_PATH', 'That path is not valid.');
    return;
  }

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = path.resolve(publicDir, relative);
  if (target !== publicDir && !target.startsWith(`${publicDir}${path.sep}`)) {
    sendError(res, 403, 'FORBIDDEN', 'That path is outside the app.');
    return;
  }

  let stat;
  try {
    stat = await fs.stat(target);
  } catch {
    sendError(res, 404, 'NOT_FOUND', 'That page was not found.');
    return;
  }

  if (!stat.isFile()) {
    sendError(res, 404, 'NOT_FOUND', 'That page was not found.');
    return;
  }

  const extension = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const cacheableAsset = new Set(['.png', '.ico', '.svg', '.webp', '.woff2']).has(extension);
  const headers = {
    ...SECURITY_HEADERS,
    'Cache-Control': cacheableAsset ? 'public, max-age=86400' : 'no-store, no-cache, must-revalidate',
    ...(cacheableAsset ? {} : { Pragma: 'no-cache' }),
    'Content-Type': contentType,
    'Content-Length': stat.size,
  };
  if (req.method === 'HEAD') {
    res.writeHead(200, headers);
    res.end();
    return;
  }

  const body = await fs.readFile(target);
  res.writeHead(200, headers);
  res.end(body);
}

export async function createLocalNewsApp(options = {}) {
  const dataDir = options.dataDir || process.env.LOCAL_NEWS_DATA_DIR || path.join(__dirname, 'data');
  const publicDir = path.resolve(options.publicDir || path.join(__dirname, 'public'));
  const store = new NewsStore(dataDir);
  await store.init();
  const refresher = new NewsRefresher(store);

  const server = createServer((req, res) => {
    const run = async () => {
      let parsed;
      try {
        parsed = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        sendError(res, 400, 'BAD_REQUEST', 'That request could not be understood.');
        return;
      }

      let pathname;
      try {
        pathname = decodeURIComponent(parsed.pathname);
      } catch {
        sendError(res, 400, 'BAD_PATH', 'That path is not valid.');
        return;
      }

      if (pathname.startsWith('/api/')) {
        try {
          const handled = await handleApi(req, res, parsed, store, refresher, options.onShutdown);
          if (!handled) sendError(res, 404, 'NOT_FOUND', 'That endpoint was not found.');
        } catch (error) {
          if (res.headersSent) {
            res.destroy();
            return;
          }
          if (error instanceof StoreError) {
            sendError(res, error.status, error.code, error.message);
          } else if (error.status) {
            sendError(res, error.status, error.code || 'REQUEST_ERROR', error.message);
          } else {
            console.error('[local-news] API error:', error);
            sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong while handling that request.');
          }
        }
        return;
      }

      try {
        await serveStatic(req, res, pathname, publicDir);
      } catch (error) {
        console.error('[local-news] Static file error:', error);
        if (!res.headersSent) sendError(res, 500, 'INTERNAL_ERROR', 'Could not load that file.');
        else res.destroy();
      }
    };
    run();
  });

  server.on('clientError', (error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });

  return {
    server,
    store,
    refresher,
    dataDir,
    publicDir,
    async listen(port = DEFAULT_PORT, host = '127.0.0.1') {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return server.address();
    },
    async close() {
      await new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.close(() => resolve());
        setTimeout(resolve, 1500).unref();
      });
      await store.flush();
    },
  };
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Opening a browser is a convenience; the printed URL is the fallback.
  }
}

async function main() {
  let stopping = false;
  let app;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    if (app) await app.close();
    process.exit(0);
  };

  const port = Number.parseInt(process.env.PORT || '', 10) || DEFAULT_PORT;
  const host = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  app = await createLocalNewsApp({ onShutdown: shutdown });
  try {
    await app.listen(port, host);
  } catch (error) {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Close the other copy or set PORT to a different value.`);
    } else {
      console.error('Could not start Local News:', error);
    }
    process.exitCode = 1;
    return;
  }

  const url = `http://127.0.0.1:${port}`;
  console.log('');
  console.log('  Local News is running');
  console.log(`  ${url}`);
  console.log('');
  console.log('  Press Ctrl+C to stop.');
  console.log('');

  if (process.argv.includes('--open')) openBrowser(url);

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((error) => {
    console.error('Local News could not start:', error);
    process.exitCode = 1;
  });
}