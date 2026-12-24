/**
 * Least-recently-used cache. Entries for which `isPinned` holds survive eviction, so the capacity
 * can be exceeded for as long as that many are pinned.
 */
export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();
  private readonly capacity: number;
  private readonly onEvict: (value: V, key: K) => void;
  private readonly isPinned: (key: K) => boolean;

  constructor(
    capacity: number,
    onEvict: (value: V, key: K) => void = () => {},
    isPinned: (key: K) => boolean = () => false,
  ) {
    this.capacity = capacity;
    this.onEvict = onEvict;
    this.isPinned = isPinned;
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: K, value: V): void {
    const old = this.entries.get(key);
    this.entries.delete(key);
    if (old !== undefined && old !== value) this.onEvict(old, key);
    this.entries.set(key, value);
    if (this.entries.size > this.capacity) this.evict(key);
  }

  clear(): void {
    for (const [key, value] of this.entries) this.onEvict(value, key);
    this.entries.clear();
  }

  private evict(newest: K): void {
    for (const [key, value] of this.entries) {
      if (this.entries.size <= this.capacity) return;
      if (key === newest || this.isPinned(key)) continue;
      this.entries.delete(key);
      this.onEvict(value, key);
    }
  }
}
