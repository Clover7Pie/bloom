// 平衡量測：測試和調整頁共用，只依賴模擬，可在瀏覽器或 Node 中執行。
import { CONFIG, type WeaponId } from '../config';
import { makeMap } from './map';
import { createGame, step } from './sim';
import { IDLE_INPUT } from './types';

/** 淨化吞吐量量測的秒數。 */
export const THROUGHPUT_SECONDS = 6;

/**
 * 淨化吞吐量：從滿水量開始，在空曠枯土上邊往右走、邊左右掃動瞄準、邊持續攻擊 6 秒，
 * 回傳淨化的格數。所有武器用同一套動作量測，才能互相比較。
 */
export function throughput(weapon: WeaponId): number {
  const map = makeMap({ width: 3200, height: 1200, spawn: { x: 200, y: 600, radius: 0 } });
  const s = createGame({ players: [{ id: 'a', name: '阿花', color: 0, weapon }], seed: 3, map });
  const ticks = Math.round(THROUGHPUT_SECONDS * CONFIG.tickRate);
  for (let i = 0; i < ticks; i++) {
    const t = i / CONFIG.tickRate;
    const aim = Math.sin((t * Math.PI * 2) / 1.5) * 0.9;
    step(s, { a: { ...IDLE_INPUT, mx: 1, aim, aimDist: 220, fire: true } });
  }
  return s.ground.purifiedCount;
}
