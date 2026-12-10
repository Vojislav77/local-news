import { fetchSource, isRootCommonFeed, isSectionUrl } from './news.js';
import { truncate } from './util.js';

const MIN_AUTOMATIC_INTERVAL_MS = 25_000;
const CONCURRENCY = 4;

export class NewsRefresher {
  constructor(store) {
    this.store = store;
    this.chain = Promise.resolve();
    this.pending = 0;
    this.lastRunAt = 0;
  }

  get busy() {
    return this.pending > 0;
  }

  refreshAll({ force = false, sourceIds = null } = {}) {
    const recent = Date.now() - this.lastRunAt < MIN_AUTOMATIC_INTERVAL_MS;
    if (!force && !this.busy && recent) {
      return Promise.resolve({
        skipped: true,
        attempted: 0,
        succeeded: 0,
        failed: 0,
        errors: [],
        feed: this.store.getFeed(),
      });
    }

    this.pending += 1;
    const task = this.chain
      .catch(() => {})
      .then(() => this.run({ sourceIds }))
      .finally(() => {
        this.pending -= 1;
      });
    this.chain = task.catch(() => {});
    return task;
  }

  async run({ sourceIds = null } = {}) {
    this.lastRunAt = Date.now();
    let sources = this.store.listSources();
    if (Array.isArray(sourceIds)) {
      const allowed = new Set(sourceIds);
      sources = sources.filter((source) => allowed.has(source.id));
    }

    if (sources.length === 0) {
      return {
        skipped: false,
        attempted: 0,
        succeeded: 0,
        failed: 0,
        errors: [],
        feed: this.store.getFeed(),
      };
    }

    const queue = [...sources];
    const errors = [];
    let succeeded = 0;

    const worker = async () => {
      while (queue.length > 0) {
        const source = queue.shift();
        if (!source) break;
        try {
          const staleRootFeed = Boolean(
            source.feedUrl && isSectionUrl(source.url) && isRootCommonFeed(source.feedUrl, source.url),
          );
          const targetUrl = staleRootFeed ? source.url : (source.feedUrl || source.url);
          const fetchOptions = {
            etag: staleRootFeed ? null : (source.etag || null),
            lastModified: staleRootFeed ? null : (source.lastModified || null),
          };
          let result;
          try {
            result = await fetchSource(targetUrl, fetchOptions);
          } catch (feedError) {
            if (source.feedUrl && source.feedUrl !== source.url) {
              result = await fetchSource(source.url);
            } else {
              throw feedError;
            }
          }

          if (result.notModified) {
            await this.store.markSourceUnchanged(source.id, result);
          } else {
            await this.store.applySourceResult(source.id, result);
          }
          succeeded += 1;
        } catch (error) {
          const message = truncate(error?.message || 'Could not read this source.', 280);
          errors.push({ sourceId: source.id, sourceName: source.name, message });
          await this.store.recordSourceError(source.id, message);
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, sources.length) }, () => worker()),
    );

    return {
      skipped: false,
      attempted: sources.length,
      succeeded,
      failed: errors.length,
      errors,
      feed: this.store.getFeed(),
    };
  }
}