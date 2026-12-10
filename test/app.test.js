import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchSource } from '../lib/news.js';
import { createLocalNewsApp } from '../server.js';

const fixtures = path.dirname(fileURLToPath(new URL('./fixtures/feed.xml', import.meta.url)));
const projectRoot = path.dirname(path.dirname(fixtures));

async function startFixtureServer() {
  const state = {
    rss: await fs.readFile(path.join(fixtures, 'feed.xml'), 'utf8'),
    updatedRss: await fs.readFile(path.join(fixtures, 'feed-updated.xml'), 'utf8'),
    newsPage: await fs.readFile(path.join(fixtures, 'news-page.html'), 'utf8'),
    discoveryPage: await fs.readFile(path.join(fixtures, 'discovery-page.html'), 'utf8'),
  };

  const server = createServer((request, response) => {
    const pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/feed.xml') {
      response.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' });
      response.end(state.rss);
      return;
    }
    if (pathname === '/news') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(state.newsPage);
      return;
    }
    if (pathname === '/discover') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(state.discoveryPage);
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    state,
    origin: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('resolves direct feeds, plain pages, and discovered feeds over HTTP', async () => {
  const fixture = await startFixtureServer();
  try {
    const direct = await fetchSource(`${fixture.origin}/feed.xml`);
    assert.equal(direct.kind, 'feed');
    assert.equal(direct.name, 'Example Chronicle');
    assert.equal(direct.articles.length, 2);
    assert.equal(direct.articles[0].image, 'https://example.com/images/park.jpg');

    const page = await fetchSource(`${fixture.origin}/news`);
    assert.equal(page.kind, 'html');
    assert.equal(page.name, 'Daily Example');
    assert.equal(page.articles.length, 3);
    assert.equal(page.articles[0].image, `${fixture.origin}/images/harbor.jpg`);

    const discovered = await fetchSource(`${fixture.origin}/discover`);
    assert.equal(discovered.kind, 'feed');
    assert.equal(discovered.name, 'Example Chronicle');
    assert.equal(discovered.feedUrl, `${fixture.origin}/feed.xml`);
    assert.equal(discovered.articles.length, 2);
  } finally {
    await fixture.close();
  }
});

test('serves the local API, saves sources, detects new articles, and deletes sources', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'local-news-app-'));
  const fixture = await startFixtureServer();
  const app = await createLocalNewsApp({ dataDir, publicDir: path.join(projectRoot, 'public') });
  const address = await app.listen(0);

  const base = `http://127.0.0.1:${address.port}`;
  const request = (pathname, options = {}) => fetch(`${base}${pathname}`, options);
  const postJson = (pathname, body = {}) => request(pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  try {
    const health = await request('/api/health');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const addResponse = await postJson('/api/sources', { url: `${fixture.origin}/feed.xml` });
    assert.equal(addResponse.status, 201);
    const added = await addResponse.json();
    assert.equal(added.sources.length, 1);
    assert.equal(added.articles.length, 2);
    assert.equal(added.meta.newCount, 0);
    assert.equal(added.source.articleCount, 2);
    assert.equal(added.warning, null);

    const duplicate = await postJson('/api/sources', { url: `${fixture.origin}/feed.xml` });
    assert.equal(duplicate.status, 409);
    assert.equal((await duplicate.json()).error.code, 'DUPLICATE_SOURCE');

    fixture.state.rss = fixture.state.updatedRss;
    const refreshResponse = await postJson('/api/refresh', { force: true });
    assert.equal(refreshResponse.status, 200);
    const refreshed = await refreshResponse.json();
    assert.equal(refreshed.articles.length, 3);
    assert.equal(refreshed.meta.newCount, 1);
    assert.equal(refreshed.refresh.failed, 0);

    const newest = refreshed.articles.find((article) => article.title === 'Transit line opens ahead of schedule');
    assert.ok(newest);
    assert.equal(newest.isNew, true);

    const readResponse = await postJson(`/api/articles/${newest.id}/read`);
    assert.equal(readResponse.status, 200);
    assert.equal((await readResponse.json()).isNew, false);

    const feedResponse = await request('/api/feed');
    const feed = await feedResponse.json();
    assert.equal(feed.meta.newCount, 0);
    assert.equal(feed.articles.length, 3);

    const sourceId = added.source.id;
    const patchResponse = await request(`/api/sources/${sourceId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Chronicle', category: 'City' }),
    });
    assert.equal(patchResponse.status, 200);
    const patched = await patchResponse.json();
    assert.equal(patched.source.name, 'Renamed Chronicle');
    assert.equal(patched.source.category, 'City');

    const saveResponse = await postJson(`/api/articles/${newest.id}/save`, { saved: true });
    assert.equal(saveResponse.status, 200);
    assert.equal((await saveResponse.json()).isSaved, true);

    const singleRefresh = await postJson(`/api/sources/${sourceId}/refresh`, {});
    assert.equal(singleRefresh.status, 200);

    const readAllResponse = await postJson('/api/articles/read-all', {});
    assert.equal(readAllResponse.status, 200);
    assert.equal((await readAllResponse.json()).meta.newCount, 0);

    const exportOpml = await request('/api/sources/export?format=opml');
    assert.equal(exportOpml.status, 200);
    const opmlBody = await exportOpml.text();
    assert.match(opmlBody, /Renamed Chronicle/);

    const deleteResponse = await request(`/api/sources/${sourceId}`, { method: 'DELETE' });
    assert.equal(deleteResponse.status, 200);
    const afterDelete = await deleteResponse.json();
    assert.equal(afterDelete.sources.length, 0);
    assert.equal(afterDelete.articles.length, 0);

    const importResponse = await postJson('/api/sources/import', { opml: opmlBody });
    assert.equal(importResponse.status, 200);
    const imported = await importResponse.json();
    assert.equal(imported.imported.added, 1);
    assert.equal(imported.sources.length, 1);

    // Simulate a Render Free ephemeral disk reset + browser backup restore with customName flag
    const resetDelete = await request(`/api/sources/${sourceId}`, { method: 'DELETE' });
    assert.equal(resetDelete.status, 200);

    const backupRestore = await postJson('/api/sources/import', {
      sources: [
        { url: `${fixture.origin}/feed.xml`, name: 'Example Chronicle', customName: false, category: 'City' },
      ],
    });
    assert.equal(backupRestore.status, 200);
    const restored = await backupRestore.json();
    assert.equal(restored.imported.added, 1);
    assert.equal(restored.sources.length, 1);
    assert.equal(restored.sources[0].customName, false);
    assert.equal(restored.sources[0].category, 'City');
    assert.equal(restored.articles.length, 3);
  } finally {
    await app.close();
    await fixture.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('pins new stories on top, sorts newest first, clamps future dates, and orders undated items', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'local-news-sort-'));
  const app = await createLocalNewsApp({ dataDir, publicDir: path.join(projectRoot, 'public') });

  try {
    const srcA = await app.store.addSource('https://source-a.example.com/feed');
    const srcB = await app.store.addSource('https://source-b.example.com/news');

    const now = Date.now();
    const minutesAgo = (m) => new Date(now - m * 60_000).toISOString();
    const futureDate = new Date(now + 120 * 60_000).toISOString();

    // Initial baseline for both sources (none marked isNew)
    await app.store.applySourceResult(srcA.id, {
      name: 'Source A',
      kind: 'feed',
      articles: [
        { title: 'Old read story with future timezone', link: 'https://source-a.example.com/future', publishedAt: futureDate, order: 0 },
        { title: 'Read story 5m ago', link: 'https://source-a.example.com/5m', publishedAt: minutesAgo(5), order: 1 },
      ],
    });
    await app.store.applySourceResult(srcB.id, {
      name: 'Source B',
      kind: 'html',
      articles: [
        { title: 'Undated top item', link: 'https://source-b.example.com/u0', publishedAt: null, order: 0 },
        { title: 'Undated lower item', link: 'https://source-b.example.com/u1', publishedAt: null, order: 1 },
      ],
    });

    // Second refresh brings two new stories (one older pubDate, one newer pubDate)
    await app.store.applySourceResult(srcA.id, {
      name: 'Source A',
      kind: 'feed',
      articles: [
        { title: 'Fresh breaking story 2m ago', link: 'https://source-a.example.com/new-2m', publishedAt: minutesAgo(2), order: 0 },
        { title: 'Fresh delayed story 20m ago', link: 'https://source-a.example.com/new-20m', publishedAt: minutesAgo(20), order: 1 },
        { title: 'Old read story with future timezone', link: 'https://source-a.example.com/future', publishedAt: futureDate, order: 2 },
        { title: 'Read story 5m ago', link: 'https://source-a.example.com/5m', publishedAt: minutesAgo(5), order: 3 },
      ],
    });

    const feed = app.store.getFeed();
    const titles = feed.articles.map((a) => a.title);

    // 1. Both isNew stories MUST be at the very top, newest first
    assert.equal(titles[0], 'Fresh breaking story 2m ago');
    assert.equal(titles[1], 'Fresh delayed story 20m ago');
    assert.equal(feed.articles[0].isNew, true);
    assert.equal(feed.articles[1].isNew, true);

    // 2. Undated HTML articles preserve their top-to-bottom order
    assert.ok(titles.indexOf('Undated top item') < titles.indexOf('Undated lower item'));

    // 3. Future-dated read story does NOT jump above isNew stories
    assert.ok(titles.indexOf('Old read story with future timezone') >= 2);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});