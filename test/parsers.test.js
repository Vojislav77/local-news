import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseFeed, looksLikeFeed } from '../lib/feed-parser.js';
import { discoverFeeds, extractSiteName, parseHtmlArticles } from '../lib/html-parser.js';
import { NewsStore, parseOpml } from '../lib/store.js';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const readFixture = (name) => fs.readFile(fixture(name), 'utf8');

test('parses an RSS 2.0 feed with media, dates, and tracking parameters', async () => {
  const xml = await readFixture('feed.xml');
  assert.equal(looksLikeFeed(xml, 'application/rss+xml'), true);

  const feed = parseFeed(xml, 'https://example.com/feed.xml');
  assert.equal(feed.title, 'Example Chronicle');
  assert.equal(feed.articles.length, 2);

  const [first, second] = feed.articles;
  assert.equal(first.title, 'City council approves new riverside park');
  assert.equal(first.link, 'https://example.com/news/riverside-park');
  assert.equal(first.image, 'https://example.com/images/park.jpg');
  assert.match(first.excerpt, /council voted 7–2/);
  assert.equal(first.publishedAt, '2026-11-05T09:30:00.000Z');
  assert.equal(second.publishedAt, '2026-11-04T15:00:00.000Z');
});

test('parses an Atom feed including alternate links and enclosure images', async () => {
  const xml = await readFixture('atom.xml');
  assert.equal(looksLikeFeed(xml, 'application/atom+xml'), true);

  const feed = parseFeed(xml, 'https://atom.example/feed.xml');
  assert.equal(feed.title, 'Atom Daily');
  assert.equal(feed.articles.length, 2);
  assert.equal(feed.articles[0].link, 'https://atom.example/story-one');
  assert.equal(feed.articles[0].image, 'https://atom.example/images/one.jpg');
  assert.equal(feed.articles[1].publishedAt, '2026-11-05T08:15:00.000Z');
  assert.match(feed.articles[1].excerpt, /second story has a longer body/);
});

test('does not mistake an HTML news page for a feed', async () => {
  const html = await readFixture('news-page.html');
  assert.equal(looksLikeFeed(html, 'text/html'), false);
});

test('discovers alternate feed links in HTML', async () => {
  const html = await readFixture('discovery-page.html');
  const feeds = discoverFeeds(html, 'https://example.com/');
  assert.deepEqual(feeds, ['https://example.com/feed.xml']);
});

test('extracts article cards from a plain HTML news page', async () => {
  const html = await readFixture('news-page.html');
  assert.equal(extractSiteName(html, 'https://daily.example/'), 'Daily Example');

  const page = parseHtmlArticles(html, 'https://daily.example/');
  assert.equal(page.title, 'Daily Example');
  assert.equal(page.articles.length, 3);

  const [first, second, third] = page.articles;
  assert.equal(first.title, 'Volunteers begin harbor cleanup');
  assert.equal(first.link, 'https://daily.example/news/harbor-cleanup');
  assert.equal(first.image, 'https://daily.example/images/harbor.jpg');
  assert.match(first.excerpt, /Dozens of residents/);
  assert.equal(first.publishedAt, '2026-11-05T08:00:00.000Z');
  assert.equal(second.title, 'City reveals tram expansion plan');
  assert.equal(third.title, 'Weekend market adds evening hours');
});

test('tracks first-seen articles, new articles, reads, and persistence', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'local-news-store-'));
  try {
    const store = new NewsStore(dataDir);
    await store.init();

    const source = await store.addSource('https://example.com/feed.xml');
    await assert.rejects(
      () => store.addSource('https://example.com/feed.xml'),
      (error) => error.code === 'DUPLICATE_SOURCE',
    );

    const baseline = await store.applySourceResult(source.id, {
      name: 'Example Chronicle',
      kind: 'feed',
      feedUrl: 'https://example.com/feed.xml',
      articles: [
        { title: 'First story', link: 'https://example.com/news/first', excerpt: 'One', image: null, publishedAt: null, order: 0 },
        { title: 'Second story', link: 'https://example.com/news/second', excerpt: 'Two', image: null, publishedAt: null, order: 1 },
      ],
    });
    assert.deepEqual(baseline, { added: 2, markedNew: 0 });

    let feed = store.getFeed();
    assert.equal(feed.sources.length, 1);
    assert.equal(feed.articles.length, 2);
    assert.equal(feed.meta.newCount, 0);
    assert.equal(feed.sources[0].articleCount, 2);

    const updated = await store.applySourceResult(source.id, {
      name: 'Example Chronicle',
      kind: 'feed',
      feedUrl: 'https://example.com/feed.xml',
      articles: [
        { title: 'Newest story', link: 'https://example.com/news/newest', excerpt: 'Three', image: null, publishedAt: null, order: 0 },
        { title: 'First story', link: 'https://example.com/news/first', excerpt: 'One updated', image: null, publishedAt: null, order: 1 },
        { title: 'Second story', link: 'https://example.com/news/second', excerpt: 'Two', image: null, publishedAt: null, order: 2 },
      ],
    });
    assert.deepEqual(updated, { added: 1, markedNew: 1 });

    feed = store.getFeed();
    assert.equal(feed.articles.length, 3);
    assert.equal(feed.meta.newCount, 1);
    const newest = feed.articles.find((article) => article.title === 'Newest story');
    assert.equal(newest.isNew, true);

    await store.markRead(newest.id);
    assert.equal(store.getFeed().meta.newCount, 0);

    const reloaded = new NewsStore(dataDir);
    await reloaded.init();
    const persisted = reloaded.getFeed();
    assert.equal(persisted.sources.length, 1);
    assert.equal(persisted.articles.length, 3);
    assert.equal(persisted.meta.newCount, 0);
    assert.equal(persisted.sources[0].articleCount, 3);

    await reloaded.removeSource(source.id);
    const empty = reloaded.getFeed();
    assert.equal(empty.sources.length, 0);
    assert.equal(empty.articles.length, 0);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('resolves relative links and images in feeds against baseUrl', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <title>Relative Feed</title>
      <entry>
        <title>Local story</title>
        <link rel="alternate" href="/articles/local-story"/>
        <link rel="enclosure" type="image/jpeg" href="/images/thumb.jpg"/>
        <updated>2026-11-05T10:00:00Z</updated>
      </entry>
    </feed>`;

  const feed = parseFeed(xml, 'https://rel.example/feeds/atom.xml');
  assert.equal(feed.articles.length, 1);
  assert.equal(feed.articles[0].link, 'https://rel.example/articles/local-story');
  assert.equal(feed.articles[0].image, 'https://rel.example/images/thumb.jpg');
});

test('repairs duplicated-host image URLs from misconfigured WordPress feeds', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
      <channel>
        <title>Broken Media Feed</title>
        <item>
          <title>Story with duplicated host image</title>
          <link>https://izlaz.com/story-one/</link>
          <media:thumbnail url="https://izlaz.com/izlaz.com/wp-content/uploads/2026/12/photo.jpg" />
        </item>
      </channel>
    </rss>`;

  const feed = parseFeed(xml, 'https://izlaz.com/feed/');
  assert.equal(feed.articles[0].image, 'https://izlaz.com/wp-content/uploads/2026/12/photo.jpg');
});

test('enriches HTML articles with JSON-LD publication dates and excerpts', () => {
  const html = `<!doctype html>
    <html>
      <head>
        <title>Portal Example</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "ItemList",
            "itemListElement": [
              {
                "@type": "NewsArticle",
                "headline": "City bridge reopens after renovation",
                "url": "/news/bridge-reopens",
                "description": "The main river bridge opened to morning commuters today.",
                "datePublished": "2026-11-06T07:30:00Z",
                "image": "/img/bridge.jpg"
              }
            ]
          }
        </script>
      </head>
      <body>
        <article>
          <h2><a href="/news/bridge-reopens">City bridge reopens after renovation</a></h2>
        </article>
      </body>
    </html>`;

  const parsed = parseHtmlArticles(html, 'https://portal.example/');
  assert.equal(parsed.articles.length, 1);
  assert.equal(parsed.articles[0].publishedAt, '2026-11-06T07:30:00.000Z');
  assert.equal(parsed.articles[0].image, 'https://portal.example/img/bridge.jpg');
  assert.match(parsed.articles[0].excerpt, /main river bridge/);
});

test('supports markAllRead, bookmarks, source editing, and OPML export/import', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'local-news-v2-'));
  try {
    const store = new NewsStore(dataDir);
    await store.init();

    const source = await store.addSource('https://example.com/feed.xml');
    await store.updateSource(source.id, { name: 'My Custom Name', category: 'Local' });

    await store.applySourceResult(source.id, {
      name: 'Original Feed Title',
      kind: 'feed',
      feedUrl: 'https://example.com/feed.xml',
      articles: [
        { title: 'Story A', link: 'https://example.com/a', excerpt: '', image: null, publishedAt: null, order: 0 },
      ],
    });
    // Custom name should be preserved even after refresh
    assert.equal(store.listSources()[0].name, 'My Custom Name');
    assert.equal(store.listSources()[0].category, 'Local');

    await store.applySourceResult(source.id, {
      name: 'Original Feed Title',
      kind: 'feed',
      feedUrl: 'https://example.com/feed.xml',
      articles: [
        { title: 'Story B', link: 'https://example.com/b', excerpt: '', image: null, publishedAt: null, order: 0 },
        { title: 'Story C', link: 'https://example.com/c', excerpt: '', image: null, publishedAt: null, order: 1 },
      ],
    });
    assert.equal(store.getFeed().meta.newCount, 2);

    const storyB = store.getFeed().articles.find((a) => a.title === 'Story B');
    const saved = await store.toggleSaved(storyB.id, true);
    assert.equal(saved.isSaved, true);
    assert.equal(store.getFeed().meta.savedCount, 1);

    const marked = await store.markAllRead();
    assert.equal(marked.changed, 2);
    assert.equal(store.getFeed().meta.newCount, 0);

    const opml = store.exportOpml();
    const parsedOpml = parseOpml(opml);
    assert.equal(parsedOpml.length, 1);
    assert.equal(parsedOpml[0].name, 'My Custom Name');
    assert.equal(parsedOpml[0].category, 'Local');
    assert.equal(parsedOpml[0].url, 'https://example.com/feed.xml');
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test('skips video embed URLs in media:content and falls back to media:thumbnail', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
      <channel>
        <title>Video News</title>
        <item>
          <title>Interview with video embed</title>
          <link>https://video.example/interview</link>
          <media:content url="https://www.youtube.com/embed/abc123XYZ" duration="914" />
          <media:thumbnail url="https://video.example/thumbs/interview.jpg" />
        </item>
      </channel>
    </rss>`;

  const feed = parseFeed(xml, 'https://video.example/feed/');
  assert.equal(feed.articles[0].image, 'https://video.example/thumbs/interview.jpg');
});

test('pairs sibling image anchors with title anchors and ignores svg icons in HTML pages', () => {
  const html = `<!doctype html>
    <html>
      <head><title>Najnovije - Portal</title></head>
      <body>
        <main>
          <div class="card">
            <a href="/story-one/">
              <img src="/uploads/photo-one.webp" width="300" height="169" alt="Photo one" />
            </a>
            <div>
              <a href="/story-one/">
                <h2>Major policy debate opens in parliament today</h2>
                <p>Lawmakers met for a four-hour session to review the new regional infrastructure proposal and budget timeline.</p>
              </a>
              <img src="/theme/images/emdash.svg" alt="icon" />
            </div>
          </div>
        </main>
      </body>
    </html>`;

  const parsed = parseHtmlArticles(html, 'https://portal.example/najnovije/');
  assert.equal(parsed.articles.length, 1);
  assert.equal(parsed.articles[0].title, 'Major policy debate opens in parliament today');
  assert.equal(parsed.articles[0].image, 'https://portal.example/uploads/photo-one.webp');
  assert.match(parsed.articles[0].excerpt, /Lawmakers met/);
});
