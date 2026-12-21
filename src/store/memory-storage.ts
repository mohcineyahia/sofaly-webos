import type { StorageLike } from "./account";

/**
 * In-memory storage: the fallback when the device refuses local storage, and the test double
 * that survives a simulated relaunch and can refuse writes.
 */
export class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failWrites = false;
  /** When set, a write that would exceed this many UTF-16 code units fails like a full quota. */
  quota = Infinity;

  get length() {
    return this.data.size;
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    let used = key.length + value.length;
    for (const [k, v] of this.data) if (k !== key) used += k.length + v.length;
    if (this.failWrites || used > this.quota) {
      throw new DOMException("full", "QuotaExceededError");
    }
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}
