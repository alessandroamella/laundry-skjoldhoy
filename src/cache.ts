// Stale-while-revalidate cache with single-flight refresh.
//
// - fresh (< ttl):            return cached value, no upstream call
// - stale (< maxStale):       return cached value immediately, kick off ONE background refresh
// - too old / empty:          await the refresh (shared by all concurrent callers)
// - refresh fails, have data: keep serving the old data (and remember the error)

export interface Snapshot<T> {
  data: T;
  fetchedAt: number;
  error?: string;
}

export class SwrCache<T> {
  private snap: Snapshot<T> | null = null;
  private inFlight: Promise<Snapshot<T>> | null = null;

  constructor(
    private load: () => Promise<T>,
    private ttlMs = 60_000,
    private maxStaleMs = 10 * 60_000,
  ) {}

  private refresh(): Promise<Snapshot<T>> {
    this.inFlight ??= this.load()
      .then((data) => (this.snap = { data, fetchedAt: Date.now() }))
      .catch((e: Error) => {
        if (!this.snap) throw e;
        this.snap = { ...this.snap, error: e.message };
        return this.snap;
      })
      .finally(() => (this.inFlight = null));
    return this.inFlight;
  }

  /** strict: never answer with data older than ttl; wait for the refresh instead. */
  async get({ strict = false } = {}): Promise<Snapshot<T>> {
    const age = this.snap ? Date.now() - this.snap.fetchedAt : Infinity;
    if (this.snap && age < this.ttlMs) return this.snap;
    if (this.snap && age < this.maxStaleMs && !strict) {
      void this.refresh(); // errors are absorbed inside refresh()
      return this.snap;
    }
    return this.refresh();
  }
}
