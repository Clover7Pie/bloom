// 數值欄位說明表：src/config.ts 裡每一個數值欄位的中文名稱、單位、說明與分組。
// 鍵是欄位路徑字串，例如 'CONFIG.bugSpeed'、'CONFIG.difficulty.1.nestHp'、'CONFIG.starThresholds.2'。
// 調整頁的表單由「設定檔實際內容 + 這張表」產生。新增欄位時只要在這裡補一筆；
// 漏寫的話，backend.test.ts 的「說明表完整」會失敗。
// 10 把武器的欄位（鍵像 'WEAPONS.hose.fire.range'）在 weaponFieldDocs.ts。

import type { FieldFormat } from './formats';
import { buildWeaponDocs, WEAPON_GROUPS } from './weaponFieldDocs';

/** 表單的分組，順序就是畫面上的順序：全域設定各組 → 10 把武器各一組 → 技術。 */
export const FIELD_GROUPS: readonly string[] = ['對局', '玩家', '生命水', '噴壺', '大絕：生命綻放', '巢穴', '枯萎蟲', '孢子噴吐者', '難度表', ...WEAPON_GROUPS, '技術'];
export type FieldGroup = string;

/** 武器組裡的子組，順序就是畫面上的順序。 */
export const FIELD_SUBGROUPS = ['共通', '主武器', '大絕', '能力評分'] as const;
export type FieldSubgroup = (typeof FIELD_SUBGROUPS)[number];

export interface FieldDoc {
  /** 中文名稱 */
  name: string;
  /** 單位，例如「秒」「像素/秒」「倍率」 */
  unit: string;
  /** 一句說明：改了它會發生什麼事 */
  desc: string;
  group: FieldGroup;
  /** 武器組裡的子組（共通、主武器、大絕、能力評分）；全域設定沒有 */
  subgroup?: FieldSubgroup;
  /** 顯示格式：number 一般數字、angle 角度（存弧度、顯示度）、frequency 頻率（存間隔秒數、顯示每秒次數）、ref 參照其他欄位 */
  format: FieldFormat;
  /** 數值範圍限制（例如能力評分只能是 1～5 的整數）；沒有限制時省略 */
  limits?: { min: number; max: number; integer?: boolean };
  /** 技術欄位：改動可能讓遊戲壞掉（網路、格子大小、人數上限…） */
  technical: boolean;
}

function doc(group: FieldGroup, name: string, unit: string, desc: string, options: { technical?: boolean; format?: FieldFormat } = {}): FieldDoc {
  return { group, name, unit, desc, format: options.format ?? 'number', technical: options.technical ?? false };
}

/** 難度表的一列（索引 = 玩家人數 - 1）。 */
function difficultyRow(index: number): Record<string, FieldDoc> {
  const people = `${index + 1} 人`;
  return {
    [`CONFIG.difficulty.${index}.nestHp`]: doc('難度表', `${people}：巢穴血量倍率`, '倍率', `${people}時，巢穴的血量 = 基礎巢穴血量 × 這個倍率。`),
    [`CONFIG.difficulty.${index}.spread`]: doc('難度表', `${people}：蔓延速度倍率`, '倍率', `${people}時，巢穴讓淨化地回長枯萎的速度倍率。`),
    [`CONFIG.difficulty.${index}.spawnCap`]: doc('難度表', `${people}：怪物上限`, '隻', `${people}時，每個巢穴同時最多養幾隻怪物；達到上限就暫停生怪。`),
  };
}

export const FIELD_DOCS: Readonly<Record<string, FieldDoc>> = {
  // ── 技術 ──
  'CONFIG.tickRate': doc('技術', '模擬頻率', '次/秒', '房主每秒推進幾格模擬；房主與所有玩家必須一致，時間換算與預測都依它計算。', { technical: true }),
  'CONFIG.snapshotRate': doc('技術', '快照頻率', '次/秒', '房主每秒送給其他玩家幾次遊戲畫面快照；越高越順但越吃頻寬；超過模擬頻率也不會更快。', { technical: true }),
  'CONFIG.interpDelayMs': doc('技術', '內插延遲', '毫秒', '其他角色刻意延遲多久才顯示，用來讓動作平滑；太小會抖動，太大會有明顯延遲。', { technical: true }),
  'CONFIG.maxPlayers': doc('技術', '人數上限', '人', '一個房間最多幾人；難度表只有 4 列，超過 4 會找不到對應的難度。', { technical: true }),
  'CONFIG.cellSize': doc('技術', '地面格子大小', '像素', '地面淨化／枯萎的格子邊長；它決定地面資料量與網路傳輸格式，淨化率、集氣格數也都用格子計算。', { technical: true }),

  // ── 對局 ──
  'CONFIG.matchDuration': doc('對局', '一局時間', '秒', '一局的長度，時間到就結算。'),
  'CONFIG.clearThreshold': doc('對局', '過關門檻', '淨化率（0～1）', '時間到時淨化率達到這個比例才算過關。'),
  'CONFIG.starThresholds.0': doc('對局', '1 星門檻', '淨化率（0～1）', '淨化率達到這個比例拿 1 星。'),
  'CONFIG.starThresholds.1': doc('對局', '2 星門檻', '淨化率（0～1）', '淨化率達到這個比例拿 2 星。'),
  'CONFIG.starThresholds.2': doc('對局', '3 星門檻', '淨化率（0～1）', '淨化率達到這個比例拿 3 星。'),
  'CONFIG.finalRushSeconds': doc('對局', '最後衝刺時間', '秒', '剩餘時間低於這個值時進入「最後衝刺」：配樂加速並出現提示。'),
  'CONFIG.throughputTolerance': doc('對局', '吞吐量允許範圍', '比例（0～1）', '平衡關卡：每把武器的淨化吞吐量必須落在噴壺的 ±這個比例內，超出就測試失敗、不能部署。'),

  // ── 玩家 ──
  'CONFIG.playerRadius': doc('玩家', '玩家碰撞半徑', '像素', '玩家的身體大小，影響卡牆、被攻擊命中的範圍。'),
  'CONFIG.maxHp': doc('玩家', '最大血量', 'HP', '玩家的血量上限；歸零就倒地。'),
  'CONFIG.speedNormal': doc('玩家', '一般移速', '像素/秒', '站在淨化地上、未潛入時的移動速度（再乘上武器的移速倍率）。'),
  'CONFIG.speedWithered': doc('玩家', '枯土移速', '像素/秒', '站在枯土上的移動速度（再乘上武器的移速倍率），比一般移速慢。'),
  'CONFIG.speedSubmerged': doc('玩家', '潛入移速', '像素/秒', '潛入草叢時的移動速度，不受武器移速倍率影響。'),
  'CONFIG.regenDelay': doc('玩家', '回血等待時間', '秒', '受傷後要隔多久沒再受傷，才開始自動回血。'),
  'CONFIG.regenPerSec': doc('玩家', '回血速度', 'HP/秒', '開始自動回血之後，每秒回復多少血量。'),
  'CONFIG.respawnTime': doc('玩家', '復活時間', '秒', '玩家倒地後，等多久會在出生點復活。'),

  // ── 生命水 ──
  'CONFIG.waterMax': doc('生命水', '噴壺水量上限', '水量', '噴壺的生命水容量；其他武器的水量上限在武器表裡各自設定。'),
  'CONFIG.waterPerDroplet': doc('生命水', '每滴耗水', '水量/滴', '噴壺每噴出一滴水消耗的生命水；水不夠一滴就噴不出來。'),
  'CONFIG.waterRefillIdle': doc('生命水', '站著回水速度', '水量/秒', '沒有噴水、也沒有潛入時，每秒自動回復的生命水。'),
  'CONFIG.waterRefillSubmerged': doc('生命水', '潛入回水速度', '水量/秒', '潛入草叢時每秒回復的生命水，比站著快很多。'),

  // ── 噴壺 ──
  'CONFIG.sprayInterval': doc('噴壺', '噴水速度', '滴/秒', '噴壺每秒噴出幾滴水；越高越快、也越耗水。', { format: 'frequency' }),
  'CONFIG.sprayRange': doc('噴壺', '射程', '像素', '水滴最遠能飛多遠。'),
  'CONFIG.dropletSpeed': doc('噴壺', '水滴飛行速度', '像素/秒', '水滴離開噴口後的飛行速度。'),
  'CONFIG.dropletSpread': doc('噴壺', '散布角度', '弧度', '瞄準方向左右各隨機偏移的最大角度；越大水柱越寬。'),
  'CONFIG.dropletMinReach': doc('噴壺', '最近落點比例', '比例（0～1）', '水滴落點最近在射程的幾成；數字越小水柱越往近處分散。'),
  'CONFIG.dropletSplatRadius': doc('噴壺', '落地淨化半徑', '像素', '水滴落地時，淨化周圍多大範圍的枯土。'),
  'CONFIG.dropletTrailRadius': doc('噴壺', '飛行路徑淨化半徑', '像素', '水滴飛行途中經過的路徑上，淨化的半徑。'),
  'CONFIG.dropletDamage': doc('噴壺', '水滴傷害', 'HP', '一滴水打中怪物或巢穴的傷害。'),
  'CONFIG.dropletRadius': doc('噴壺', '水滴碰撞半徑', '像素', '水滴的大小，影響它能不能打中怪物與巢穴。'),

  // ── 大絕：生命綻放 ──
  'CONFIG.ultCellsToCharge': doc('大絕：生命綻放', '集氣量', '格', '噴壺要淨化多少格地面才能集滿大絕。'),
  'CONFIG.ultRadius': doc('大絕：生命綻放', '淨化半徑', '像素', '以自己為中心，一次淨化多大範圍；也是打得到巢穴的範圍。'),
  'CONFIG.ultDamageRadius': doc('大絕：生命綻放', '傷害與擊退半徑', '像素', '這個範圍內的怪物會受傷並被震退。'),
  'CONFIG.ultDamage': doc('大絕：生命綻放', '對怪物傷害', 'HP', '大絕對範圍內每隻怪物造成的傷害。'),
  'CONFIG.ultNestDamage': doc('大絕：生命綻放', '對巢穴傷害', 'HP', '大絕對範圍內每個巢穴造成的傷害。'),
  'CONFIG.ultKnockback': doc('大絕：生命綻放', '擊退力道', '像素/秒', '怪物被震退的速度；數字越大推得越遠。'),

  // ── 巢穴 ──
  'CONFIG.nestRadius': doc('巢穴', '巢穴半徑', '像素', '巢穴本體的大小，也是水滴、武器打到它的判定範圍。'),
  'CONFIG.nestBaseHp': doc('巢穴', '巢穴基礎血量', 'HP', '巢穴的基礎血量；實際血量要再乘上難度表的巢穴血量倍率。'),
  'CONFIG.nestSpreadRadius': doc('巢穴', '蔓延範圍', '像素', '巢穴影響多遠的地面：這個範圍內的淨化地會慢慢回長成枯土。'),
  'CONFIG.nestSpreadPerSec': doc('巢穴', '蔓延速度', '次/秒', '每個巢穴每秒在範圍內抽樣幾次來枯萎地面（再乘上難度表的蔓延倍率）。'),
  'CONFIG.nestSpawnFirstDelay': doc('巢穴', '首次生怪延遲', '秒', '開局後多久巢穴才生出第一隻怪物。'),
  'CONFIG.nestSpawnInterval': doc('巢穴', '生怪間隔', '秒', '巢穴每隔多久生一隻怪物（沒達到怪物上限時）。'),
  'CONFIG.nestBurstRadius': doc('巢穴', '拆巢爆發半徑', '像素', '巢穴被打掉時，周圍一次淨化多大範圍。'),

  // ── 枯萎蟲 ──
  'CONFIG.bugRadius': doc('枯萎蟲', '身體半徑', '像素', '枯萎蟲的大小，影響被打中的判定範圍。'),
  'CONFIG.bugHp': doc('枯萎蟲', '血量', 'HP', '枯萎蟲的血量。'),
  'CONFIG.bugSpeed': doc('枯萎蟲', '移動速度', '像素/秒', '枯萎蟲在枯土上的移動速度。'),
  'CONFIG.enemySlowOnPurified': doc('枯萎蟲', '淨化地減速倍率', '倍率', '枯萎蟲走在淨化地上時，速度乘上這個倍率（越小越慢）。'),
  'CONFIG.bugAggroRange': doc('枯萎蟲', '追擊範圍', '像素', '玩家進入這個距離內，枯萎蟲就會追上去咬。'),
  'CONFIG.bugDamage': doc('枯萎蟲', '攻擊傷害', 'HP', '枯萎蟲每次咬到玩家或召喚物的傷害。'),
  'CONFIG.bugAttackCooldown': doc('枯萎蟲', '攻擊間隔', '秒', '枯萎蟲兩次攻擊之間要隔多久。'),
  'CONFIG.bugTrailRadius': doc('枯萎蟲', '足跡枯萎半徑', '像素', '枯萎蟲走過的地方會變回枯土，這是它每一步枯萎的半徑。'),
  'CONFIG.bugHuntRadius': doc('枯萎蟲', '找淨化地範圍', '像素', '附近沒有玩家時，枯萎蟲在這個範圍內找淨化地去破壞。'),
  'CONFIG.bugRetargetInterval': doc('枯萎蟲', '重新找目標間隔', '秒', '枯萎蟲每隔多久重新挑一塊淨化地當目標。'),

  // ── 孢子噴吐者 ──
  'CONFIG.spitterRadius': doc('孢子噴吐者', '身體半徑', '像素', '孢子噴吐者的大小，影響被打中的判定範圍。'),
  'CONFIG.spitterHp': doc('孢子噴吐者', '血量', 'HP', '孢子噴吐者的血量。'),
  'CONFIG.spitterRange': doc('孢子噴吐者', '攻擊距離', '像素', '它站著不動，目標進入這個距離內就吐孢子；沒有玩家時會朝這範圍內的淨化地吐。'),
  'CONFIG.spitterCooldown': doc('孢子噴吐者', '吐孢子間隔', '秒', '兩次吐孢子之間要隔多久。'),
  'CONFIG.sporeSpeed': doc('孢子噴吐者', '孢子飛行速度', '像素/秒', '孢子飛向目標的速度；越慢越容易閃，也越容易被吹散。'),
  'CONFIG.sporeWitherRadius': doc('孢子噴吐者', '孢子枯萎半徑', '像素', '孢子落地時，把周圍多大範圍的淨化地變回枯土。'),
  'CONFIG.sporeDamageRadius': doc('孢子噴吐者', '孢子傷害半徑', '像素', '孢子落地時，這個範圍內的玩家與召喚物會受傷。'),
  'CONFIG.sporeDamage': doc('孢子噴吐者', '孢子傷害', 'HP', '孢子落地時對範圍內玩家與召喚物的傷害。'),

  // ── 難度表（索引 = 玩家人數 - 1）──
  ...difficultyRow(0),
  ...difficultyRow(1),
  ...difficultyRow(2),
  ...difficultyRow(3),

  // ── 10 把武器 ──
  ...buildWeaponDocs(),
};
