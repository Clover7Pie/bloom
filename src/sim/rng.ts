/** mulberry32：狀態放在 GameState 裡，方便序列化與重現。 */
export function nextRandom(holder: { rng: number }): number {
  let t = (holder.rng = (holder.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randRange(holder: { rng: number }, min: number, max: number): number {
  return min + nextRandom(holder) * (max - min);
}
