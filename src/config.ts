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
  throughputTolerance: 0.25, // 平衡關卡：每把武器的淨化吞吐量必須在噴壺的 ±這個比例內，超出就測試失敗、不能部署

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

// ── 武器 ──
// 每把武器的共通欄位 + 主武器（fire）與大絕（ult）各自的參數。數值都是起始值，試玩後在這裡調。

export const WEAPON_IDS = ['can', 'hose', 'seeder', 'mister', 'jet', 'spritzer', 'balloon', 'drill', 'dew', 'blower'] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];
export type WeaponRole = '全能' | '淨化' | '戰鬥' | '攻城' | '輔助';

// ── 能力評分（大廳武器資訊面板的 6 條能力條）──
// 由設計者手動設定，不由數值自動換算。每項 1～5 格。

export const ABILITY_IDS = ['purify', 'damage', 'range', 'siege', 'mobility', 'support'] as const;
export type AbilityId = (typeof ABILITY_IDS)[number];
export type Rating = 1 | 2 | 3 | 4 | 5;
export type AbilityRatings = Record<AbilityId, Rating>; // 6 項都要填

/** 6 項能力的玩家向說明：能力條的名稱與滑鼠提示文字都從這裡來。 */
export const ABILITIES: Readonly<Record<AbilityId, { name: string; desc: string }>> = {
  purify: { name: '淨化', desc: '淨化：把枯土噴回草地的速度' },
  damage: { name: '傷害', desc: '傷害：消滅枯萎蟲與孢子噴吐者的火力' },
  range: { name: '射程', desc: '射程：能從多遠的地方攻擊' },
  siege: { name: '攻城', desc: '攻城：拆掉枯萎之巢的效率' },
  mobility: { name: '機動', desc: '機動：跑得多快、多靈活' },
  support: { name: '輔助', desc: '輔助：幫隊友回血、補水、控制怪物的能力' },
};

export interface WeaponInfo {
  name: string;
  role: WeaponRole;
  fireDesc: string;
  ultName: string;
  ultDesc: string;
  ultCells: number; // 淨化多少格集滿大絕
  waterMax: number;
  speedMul: number; // 未潛入時的移速倍率
  castRange: number; // 指向型大絕的最遠施放距離；0 = 不是指向型
  ultArea: number; // 指向型大絕的作用半徑（畫範圍預覽用）；0 = 不是指向型
  ratings: AbilityRatings; // 能力評分，6 項各 1～5
  fire?: Readonly<Record<string, number>>; // 主武器參數
  ult?: Readonly<Record<string, number>>; // 大絕參數
}

export const DEFAULT_WEAPON: WeaponId = 'can';

export const WEAPONS = {
  can: {
    name: '噴壺',
    role: '全能',
    fireDesc: '扇形噴灑生命水，什麼都會一點。',
    ultName: '生命綻放',
    ultDesc: '以自己為中心大範圍淨化，震退並打傷怪物，也傷到巢穴。',
    ultCells: CONFIG.ultCellsToCharge,
    waterMax: CONFIG.waterMax,
    speedMul: 1,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 3, damage: 3, range: 3, siege: 3, mobility: 3, support: 2 },
  },
  hose: {
    name: '澆花水管',
    role: '淨化',
    fireDesc: '連續水柱沿直線淨化，轉向時會慢半拍。',
    ultName: '大地脈流',
    ultDesc: '朝瞄準方向衝出一道長長的洪流，淨化整條路並推開怪物。',
    ultCells: 1000,
    waterMax: 100,
    speedMul: 1,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 5, damage: 3, range: 4, siege: 2, mobility: 2, support: 1 },
    fire: {
      range: 220, // 起始 260，依吞吐量測試調短
      turnRate: 4, // 水柱追向瞄準的最大轉速（弧度/秒）
      width: 10, // 水柱沿線的淨化與命中半徑
      tipRadius: 18, // 水柱末端的淨化半徑
      dps: 32, // 每秒傷害
      nestMul: 1,
      waterPerSec: 16, // 起始 13，依吞吐量測試調高
    },
    ult: {
      length: 700,
      width: 90,
      damage: 90,
      push: 340, // 往兩側推開的速度
    },
  },
  seeder: {
    name: '播種推車',
    role: '淨化',
    fireDesc: '在腳邊撒種，走到哪淨化到哪；跑得比較快。',
    ultName: '花海疾走',
    ultDesc: '8 秒內飛快奔跑，留下一條寬闊的花海，撞飛擋路的怪物。',
    ultCells: 1100,
    waterMax: 100,
    speedMul: 1.15,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 4, damage: 2, range: 1, siege: 1, mobility: 5, support: 2 },
    fire: {
      radius: 75, // 腳邊撒種的淨化與傷害半徑（起始 55，依吞吐量測試調大）
      dps: 14, // 腳邊的持續傷害（微弱）
      waterPerSec: 10,
    },
    ult: {
      duration: 8,
      speedMul: 1.6, // 疾走期間的移速倍率（乘在武器倍率上）
      radius: 110, // 疾走路徑的淨化半徑
      ramDamage: 35, // 撞到怪物的傷害
      ramPush: 420, // 撞飛的速度
      ramCooldown: 0.6, // 同一隻怪物多久之後才會再被撞到
    },
  },
  mister: {
    name: '霧化噴頭',
    role: '淨化',
    fireDesc: '短距離、寬角度的水霧，快速淨化身邊一大片。',
    ultName: '晨霧',
    ultDesc: '在指定位置放下一片霧：地面慢慢淨化、怪物減速，霧裡的隊友不會被看見。',
    ultCells: 1000,
    waterMax: 100,
    speedMul: 1,
    castRange: 420,
    ultArea: 200,
    ratings: { purify: 4, damage: 1, range: 2, siege: 1, mobility: 3, support: 3 },
    fire: {
      range: 130,
      halfAngle: (35 * Math.PI) / 180, // 約 70° 的寬扇形
      dps: 10, // 扇形內每隻怪物每秒受到的傷害（很低）
      waterPerSec: 12,
    },
    ult: {
      radius: 200,
      duration: 10,
      slow: 0.5, // 霧裡的怪物減速 50%
      slowLinger: 0.25, // 離開霧之後減速還會持續多久
      dropsPerSec: 14, // 霧裡每秒有幾處地面被淨化
      dropRadius: 28, // 每處淨化的半徑
    },
  },
  jet: {
    name: '高壓水槍',
    role: '戰鬥',
    fireDesc: '遠距離高傷害的單發水彈，可以穿透一隻怪。',
    ultName: '激流穿透',
    ultDesc: '6 秒內射速加倍，每發穿透所有怪物，命中處爆出一圈淨化。',
    ultCells: 800,
    waterMax: 100,
    speedMul: 1,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 2, damage: 5, range: 5, siege: 2, mobility: 3, support: 1 },
    fire: {
      interval: 0.25, // 每秒 4 發
      range: 320,
      speed: 950,
      damage: 22,
      pierce: 1, // 可以穿透幾隻怪（打中第 pierce + 1 隻後消失）
      water: 3.2, // 每發耗水
      trailRadius: 12, // 飛行路徑的淨化半徑（細線；起始 9，依吞吐量測試調大）
      splashRadius: 44, // 落地的淨化半徑（起始 24，依吞吐量測試調大）
    },
    ult: {
      duration: 6,
      rateMul: 2, // 射速倍率
      burstRadius: 60, // 命中處爆出的淨化半徑
    },
  },
  spritzer: {
    name: '連發噴瓶',
    role: '戰鬥',
    fireDesc: '高射速連射、散布大；跑得比較快。',
    ultName: '向日葵哨兵',
    ultDesc: '種下一株向日葵炮塔，自動攻擊怪物、淨化周圍，還會吸引怪物。',
    ultCells: 900,
    waterMax: 100,
    speedMul: 1.1,
    castRange: 380,
    ultArea: 80, // 向日葵淨化周圍的半徑
    ratings: { purify: 3, damage: 4, range: 2, siege: 2, mobility: 4, support: 2 },
    fire: {
      interval: 1 / 20, // 每秒 20 發
      range: 170,
      spread: 0.35, // 弧度，左右隨機散布（噴壺是 0.16）
      minReach: 0.5, // 落點最近在射程的幾成
      speed: 560,
      damage: 5,
      water: 0.55, // 每發耗水
      radius: 4, // 水滴的命中半徑
      splatRadius: 30, // 落地淨化半徑
      trailRadius: 7, // 飛行路徑上的淨化半徑
    },
    ult: {
      duration: 15,
      hp: 150,
      radius: 18, // 向日葵的身體半徑（被咬、被孢子打到的判定）
      range: 200, // 自動攻擊的範圍
      interval: 1 / 6, // 每秒噴 6 發
      spread: 0.08,
      auraRadius: 80, // 淨化周圍的半徑
      auraInterval: 0.5, // 每隔多久淨化一次周圍
    },
  },
  balloon: {
    name: '水球投擲器',
    role: '攻城',
    fireDesc: '把水球丟到滑鼠位置，落地範圍傷害；打巢穴特別痛。',
    ultName: '豪雨轟炸',
    ultDesc: '在指定位置降下一陣水球雨，大範圍轟炸 3 秒。',
    ultCells: 1100,
    waterMax: 100,
    speedMul: 1,
    castRange: 450,
    ultArea: 180,
    ratings: { purify: 3, damage: 4, range: 4, siege: 4, mobility: 3, support: 1 },
    fire: {
      interval: 1 / 1.5, // 每秒 1.5 發（起始 1.2，依吞吐量測試調高）
      range: 300, // 最遠落點
      minRange: 60, // 最近落點
      speed: 520, // 飛行時地面上的移動速度
      splashRadius: 95, // 落地淨化與傷害半徑（起始 70，依吞吐量測試調大）
      damage: 30,
      nestMul: 1.5, // 打巢穴的傷害倍率
      water: 8, // 每發耗水
    },
    ult: {
      radius: 180, // 水球雨範圍
      duration: 3,
      count: 18,
      fallTime: 0.45, // 每顆從空中落下的時間
      splashRadius: 75,
    },
  },
  drill: {
    name: '鑽根機',
    role: '攻城',
    fireDesc: '很短的水柱，貼著巢穴猛鑽；水多但走得慢。',
    ultName: '深根穿刺',
    ultDesc: '衝刺出去，途中無敵；撞到巢穴造成重創並讓它停擺 8 秒。',
    ultCells: 1000,
    waterMax: 130,
    speedMul: 0.9,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 3, damage: 3, range: 1, siege: 5, mobility: 2, support: 1 },
    fire: {
      range: 90,
      width: 30, // 水柱沿線的淨化與命中半徑（起始 14，依吞吐量測試調大）
      tipRadius: 60, // 水柱末端的淨化半徑（起始 30，依吞吐量測試調大）
      dps: 30, // 打怪物的每秒傷害
      nestMul: 2.5, // 打巢穴的傷害倍率
      waterPerSec: 14,
    },
    ult: {
      distance: 320, // 最遠衝刺距離
      speed: 1070, // 衝刺速度：約 0.3 秒衝完
      pathRadius: 45, // 路徑的淨化半徑
      damage: 60, // 路徑上每隻怪物受到的傷害（一次衝刺只打一次）
      hitRadius: 10, // 路徑傷害判定：玩家身體外再多算幾像素
      nestDamage: 400,
      stall: 8, // 撞到的巢穴停擺幾秒（停止蔓延、停止生怪）
    },
  },
  dew: {
    name: '露珠瓶',
    role: '輔助',
    fireDesc: '慢速大水泡：打到隊友回血補水，打到怪物讓牠減速。',
    ultName: '甘霖',
    ultDesc: '不分距離，全隊回滿血和水，倒地的隊友立刻原地復活。',
    ultCells: 1200,
    waterMax: 100,
    speedMul: 1,
    castRange: 0,
    ultArea: 0,
    ratings: { purify: 2, damage: 1, range: 3, siege: 1, mobility: 3, support: 5 },
    fire: {
      interval: 1 / 3, // 每秒 3 發
      speed: 260, // 慢速
      range: 300,
      radius: 12, // 水泡的命中半徑（大水泡）
      heal: 15, // 打到隊友回多少血
      refill: 20, // 打到隊友補多少水
      damage: 10, // 打到怪物的傷害（主要用途是減速）
      slow: 0.35, // 打到怪物的減速幅度
      slowTime: 1.5,
      splashRadius: 70, // 破掉時的淨化半徑（起始 50，依吞吐量測試調大）
      water: 6, // 每發耗水
    },
    ult: {
      reviveInvuln: 1.5, // 被甘霖復活的人有幾秒無敵
    },
  },
  blower: {
    name: '吹葉機',
    role: '輔助',
    fireDesc: '錐形強風把怪物推開，還能吹散空中的孢子。',
    ultName: '藤蔓牢籠',
    ultDesc: '在指定位置用藤蔓定身所有怪物 5 秒，牠們受到的傷害增加，巢穴也不生怪。',
    ultCells: 900,
    waterMax: 100,
    speedMul: 1,
    castRange: 420,
    ultArea: 220,
    ratings: { purify: 1, damage: 1, range: 2, siege: 1, mobility: 3, support: 4 },
    fire: {
      range: 150,
      halfAngle: (28 * Math.PI) / 180, // 錐形左右各約 28°
      dps: 8, // 錐形內每隻怪物、巢穴每秒受到的傷害（很低）
      push: 1300, // 把怪物往外推的加速度（像素/秒²）；擊退每秒衰減，穩定時約推到 push / 6 的速度
      waterPerSec: 12,
    },
    ult: {
      radius: 220,
      duration: 5, // 定身、易傷、禁止生怪都是 5 秒
      vulnMul: 1.5, // 易傷期間受到的傷害倍率
    },
  },
} as const satisfies Record<WeaponId, WeaponInfo>;

export function isWeaponId(v: unknown): v is WeaponId {
  return typeof v === 'string' && (WEAPON_IDS as readonly string[]).includes(v);
}

export function weaponInfo(id: WeaponId): WeaponInfo {
  return WEAPONS[id];
}

export function difficultyFor(playerCount: number) {
  const i = Math.max(1, Math.min(CONFIG.difficulty.length, playerCount)) - 1;
  return CONFIG.difficulty[i];
}
