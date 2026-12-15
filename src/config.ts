// 《綻放 Bloom》所有可調數值。邊玩邊調，改這裡就好。
// 單位：距離 = 世界像素，時間 = 秒，速度 = 像素/秒。

export const CONFIG = {
  // ── 模擬與網路 ──
  tickRate: 30, // 房主每秒模擬次數
  snapshotRate: 20, // 房主每秒送出快照次數
  interpDelayMs: 100, // 其他角色的內插延遲
  maxPlayers: 4,
  roomPrefix: 'bloom-',

  // ── 對局 ──
  matchDuration: 180, // 3 分鐘
  clearThreshold: 0.7, // 過關門檻（淨化率）
  starThresholds: [0.7, 0.8, 0.9], // 1、2、3 星
  finalRushSeconds: 30, // 最後衝刺（配樂加速）

  // ── 地面 ──
  cellSize: 16,

  // ── 玩家 ──
  playerRadius: 14,
  maxHp: 100,
  speedNormal: 170, // 在淨化地上、未潛入
  speedWithered: 105, // 在枯土上
  speedSubmerged: 290, // 潛入草叢
  regenDelay: 3, // 多久沒受傷開始回血
  regenPerSec: 25,
  respawnTime: 4,

  // ── 生命水（主武器資源）──
  waterMax: 100,
  waterPerDroplet: 0.9,
  waterRefillIdle: 9, // 沒噴、沒潛入時每秒回復
  waterRefillSubmerged: 55, // 潛入時每秒回復

  // ── 噴壺 ──
  sprayInterval: 1 / 12, // 每秒 12 滴
  sprayRange: 210,
  dropletSpeed: 520,
  dropletSpread: 0.16, // 弧度，左右隨機散布
  dropletMinReach: 0.45, // 落點最近在射程的幾成（水滴沿著水柱分散落地）
  dropletSplatRadius: 40, // 落地淨化半徑
  dropletTrailRadius: 9, // 飛行路徑上的淨化半徑
  dropletDamage: 7,
  dropletRadius: 5,

  // ── 大絕：生命綻放 ──
  ultCellsToCharge: 900, // 淨化多少格集滿
  ultRadius: 230, // 淨化半徑
  ultDamageRadius: 170,
  ultDamage: 120,
  ultNestDamage: 180,
  ultKnockback: 260,

  // ── 枯萎之巢 ──
  nestRadius: 46,
  nestBaseHp: 1700,
  nestSpreadRadius: 330, // 巢穴影響範圍（會讓淨化地回長枯萎）
  nestSpreadPerSec: 40, // 每秒抽樣次數（乘上難度倍率）
  nestSpawnFirstDelay: 4,
  nestSpawnInterval: 7,
  nestBurstRadius: 200, // 巢穴被打掉時，周圍一次淨化的半徑
  nestSpawnPattern: ['bug', 'bug', 'spitter'] as const,

  // ── 枯萎蟲（近戰）──
  bugRadius: 13,
  bugHp: 55,
  bugSpeed: 125,
  enemySlowOnPurified: 0.6, // 怪物在淨化地上的速度倍率
  bugAggroRange: 380,
  bugDamage: 18,
  bugAttackCooldown: 0.9,
  bugTrailRadius: 12,
  bugHuntRadius: 520, // 找淨化地破壞的搜尋範圍
  bugRetargetInterval: 1.2,

  // ── 孢子噴吐者（遠程）──
  spitterRadius: 16,
  spitterHp: 80,
  spitterRange: 380,
  spitterCooldown: 2.4,
  sporeSpeed: 250,
  sporeWitherRadius: 40,
  sporeDamageRadius: 34,
  sporeDamage: 22,

  // ── 難度（索引 = 玩家人數 - 1）──
  difficulty: [
    { nestHp: 0.55, spread: 0.45, spawnCap: 1 }, // 1 人（spawnCap = 每個巢穴的怪物上限）
    { nestHp: 1.2, spread: 1.0, spawnCap: 2 }, // 2 人
    { nestHp: 1.7, spread: 1.3, spawnCap: 3 }, // 3 人
    { nestHp: 2.2, spread: 1.6, spawnCap: 4 }, // 4 人
  ],
} as const;

export type Config = typeof CONFIG;

export function difficultyFor(playerCount: number) {
  const i = Math.max(1, Math.min(CONFIG.difficulty.length, playerCount)) - 1;
  return CONFIG.difficulty[i];
}
