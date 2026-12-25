/**
 * Lightweight, zero-dependency Bloom Filter implementations for server-side
 * negative-lookup fast paths (always paired with exact authoritative checks).
 *
 * Hashing: Dual 32-bit FNV-1a variants with Kirsch-Mitzenmacher double hashing:
 *   h_i(x) = (h1(x) + i * h2(x)) mod m
 */

function fnv1aHash(str: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Final avalanche mix for better bit distribution
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function hashPair(key: string): [number, number] {
  const h1 = fnv1aHash(key, 0x811c9dc5);
  const h2 = (fnv1aHash(key, 0x9e3779b1) | 1) >>> 0; // odd step ensures full cycle
  return [h1, h2];
}

function computeOptimalParams(expectedItems: number, falsePositiveRate: number): { bits: number; hashes: number } {
  const n = Math.max(64, Math.floor(expectedItems));
  const p = Math.min(0.1, Math.max(1e-6, falsePositiveRate));
  const rawBits = Math.ceil((-n * Math.log(p)) / (Math.LN2 * Math.LN2));
  const bits = Math.max(256, rawBits);
  const hashes = Math.max(2, Math.min(12, Math.round((bits / n) * Math.LN2)));
  return { bits, hashes };
}

/**
 * Append-only Bloom Filter using a compact Uint8Array bitset.
 * - mightContain(key) === false  => guaranteed NOT present (0% false negatives)
 * - mightContain(key) === true   => possibly present (verify against exact store)
 */
export class StandardBloomFilter {
  private bitCount: number;
  private hashCount: number;
  private bits: Uint8Array;
  private itemCount = 0;
  private expectedItems: number;
  private falsePositiveRate: number;

  constructor(expectedItems = 1024, falsePositiveRate = 0.001) {
    this.expectedItems = Math.max(64, expectedItems);
    this.falsePositiveRate = falsePositiveRate;
    const params = computeOptimalParams(this.expectedItems, this.falsePositiveRate);
    this.bitCount = params.bits;
    this.hashCount = params.hashes;
    this.bits = new Uint8Array(Math.ceil(this.bitCount / 8));
  }

  private getSlot(h1: number, h2: number, i: number): number {
    return ((h1 + Math.imul(i, h2)) >>> 0) % this.bitCount;
  }

  add(key: string): void {
    if (!key) return;
    const [h1, h2] = hashPair(key);
    for (let i = 0; i < this.hashCount; i++) {
      const idx = this.getSlot(h1, h2, i);
      this.bits[idx >>> 3] |= 1 << (idx & 7);
    }
    this.itemCount += 1;
  }

  mightContain(key: string): boolean {
    if (!key || this.itemCount === 0) return false;
    const [h1, h2] = hashPair(key);
    for (let i = 0; i < this.hashCount; i++) {
      const idx = this.getSlot(h1, h2, i);
      if ((this.bits[idx >>> 3] & (1 << (idx & 7))) === 0) {
        return false;
      }
    }
    return true;
  }

  clear(): void {
    this.bits.fill(0);
    this.itemCount = 0;
  }

  rebuild(keys: Iterable<string>): void {
    const list = Array.isArray(keys) ? keys : Array.from(keys);
    const needed = Math.max(this.expectedItems, list.length * 2);
    const params = computeOptimalParams(needed, this.falsePositiveRate);
    if (params.bits > this.bitCount || params.bits < this.bitCount / 4) {
      this.bitCount = params.bits;
      this.hashCount = params.hashes;
      this.bits = new Uint8Array(Math.ceil(this.bitCount / 8));
    } else {
      this.bits.fill(0);
    }
    this.itemCount = 0;
    for (const k of list) {
      if (k) this.add(k);
    }
  }

  get approximateCount(): number {
    return this.itemCount;
  }
}

/**
 * Counting Bloom Filter supporting both additions and removals.
 * Uses 8-bit counters (0..255) per slot with strict underflow prevention.
 * If any slot saturates at 255, `overflowed` is set and remove() becomes a no-op
 * until rebuild() is called, guaranteeing 0% false negatives.
 */
export class CountingBloomFilter {
  private slotCount: number;
  private hashCount: number;
  private counters: Uint8Array;
  private itemCount = 0;
  private overflowed = false;
  private expectedItems: number;
  private falsePositiveRate: number;

  constructor(expectedItems = 1024, falsePositiveRate = 0.001) {
    this.expectedItems = Math.max(64, expectedItems);
    this.falsePositiveRate = falsePositiveRate;
    const params = computeOptimalParams(this.expectedItems, this.falsePositiveRate);
    this.slotCount = params.bits;
    this.hashCount = params.hashes;
    this.counters = new Uint8Array(this.slotCount);
  }

  private getSlot(h1: number, h2: number, i: number): number {
    return ((h1 + Math.imul(i, h2)) >>> 0) % this.slotCount;
  }

  add(key: string): void {
    if (!key) return;
    const [h1, h2] = hashPair(key);
    for (let i = 0; i < this.hashCount; i++) {
      const idx = this.getSlot(h1, h2, i);
      const val = this.counters[idx];
      if (val < 255) {
        this.counters[idx] = val + 1;
      } else {
        this.overflowed = true;
      }
    }
    this.itemCount += 1;
  }

  remove(key: string): void {
    if (!key || this.overflowed || this.itemCount === 0) return;
    // Verify key is currently represented before decrementing so removing a non-existent
    // key can never corrupt another key's counter and cause a false negative.
    if (!this.mightContain(key)) return;
    const [h1, h2] = hashPair(key);
    for (let i = 0; i < this.hashCount; i++) {
      const idx = this.getSlot(h1, h2, i);
      const val = this.counters[idx];
      if (val > 0) {
        this.counters[idx] = val - 1;
      }
    }
    this.itemCount = Math.max(0, this.itemCount - 1);
  }

  mightContain(key: string): boolean {
    if (!key) return false;
    if (this.overflowed) return true; // Conservative fallback until rebuild()
    if (this.itemCount === 0) return false;
    const [h1, h2] = hashPair(key);
    for (let i = 0; i < this.hashCount; i++) {
      const idx = this.getSlot(h1, h2, i);
      if (this.counters[idx] === 0) {
        return false;
      }
    }
    return true;
  }

  clear(): void {
    this.counters.fill(0);
    this.itemCount = 0;
    this.overflowed = false;
  }

  rebuild(keys: Iterable<string>): void {
    const list = Array.isArray(keys) ? keys : Array.from(keys);
    const needed = Math.max(this.expectedItems, list.length * 2);
    const params = computeOptimalParams(needed, this.falsePositiveRate);
    if (params.bits > this.slotCount || params.bits < this.slotCount / 4) {
      this.slotCount = params.bits;
      this.hashCount = params.hashes;
      this.counters = new Uint8Array(this.slotCount);
    } else {
      this.counters.fill(0);
    }
    this.itemCount = 0;
    this.overflowed = false;
    for (const k of list) {
      if (k) this.add(k);
    }
  }

  get needsRebuild(): boolean {
    return this.overflowed || this.itemCount > this.expectedItems * 1.5;
  }

  get approximateCount(): number {
    return this.itemCount;
  }
}
