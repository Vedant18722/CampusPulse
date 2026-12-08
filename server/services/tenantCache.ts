/**
 * Bounded, strictly tenant-scoped (collegeId) in-memory TTL cache for read-heavy
 * college metadata and aggregated analytics.
 *
 * Security invariants:
 * - Every key is namespaced by `collegeId` so tenants can never read another tenant's entry.
 * - Mutations immediately invoke `invalidateCollege(collegeId)` to preserve consistency.
 * - Never stores per-user secrets, session tokens, or private user-scoped issue lists.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TenantCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(options?: { maxEntries?: number; defaultTtlMs?: number }) {
    this.maxEntries = options?.maxEntries ?? 250;
    this.defaultTtlMs = options?.defaultTtlMs ?? 60_000;
  }

  private buildKey(collegeId: string, namespace: string): string {
    return `${collegeId}::${namespace}`;
  }

  get<T>(collegeId: string, namespace: string): T | undefined {
    const key = this.buildKey(collegeId, namespace);
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  set<T>(collegeId: string, namespace: string, value: T, ttlMs?: number): void {
    const key = this.buildKey(collegeId, namespace);
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + (ttlMs ?? this.defaultTtlMs),
    });
  }

  invalidateCollege(collegeId: string): void {
    const prefix = `${collegeId}::`;
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  invalidateKey(collegeId: string, namespace: string): void {
    this.store.delete(this.buildKey(collegeId, namespace));
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
