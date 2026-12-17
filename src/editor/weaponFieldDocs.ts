// 武器欄位的說明表：src/config.ts 的 WEAPONS 裡每一把武器的每一個數值欄位。
// 鍵是欄位路徑，例如 'WEAPONS.hose.fire.range'、'WEAPONS.mister.fire.halfAngle'、'WEAPONS.can.ratings.siege'。
// 名稱、單位、說明依 src/sim/weapons.ts 的實際用法寫；format 必須和原始碼裡的寫法一致
// （角度寫成 (度數 * Math.PI) / 180、頻率寫成 1 / 次數、參照寫成 CONFIG.xxx、其餘是一般數字），
// backend.test.ts 會逐欄位檢查，改了原始碼卻沒改這裡會失敗。
// 文字欄位（名稱、定位、說明）不在表單裡，所以不需要說明。

import type { FieldDoc, FieldSubgroup } from './fieldDocs';
import type { FieldFormat } from './formats';

/** 武器代號與名稱（表單分組用；順序就是畫面上的順序，與 WEAPON_IDS 一致）。 */
export const WEAPON_NAMES = [
  ['can', '噴壺'],
  ['hose', '澆花水管'],
  ['seeder', '播種推車'],
  ['mister', '霧化噴頭'],
  ['jet', '高壓水槍'],
  ['spritzer', '連發噴瓶'],
  ['balloon', '水球投擲器'],
  ['drill', '鑽根機'],
  ['dew', '露珠瓶'],
  ['blower', '吹葉機'],
] as const;

type WeaponKey = (typeof WEAPON_NAMES)[number][0];

export const WEAPON_GROUPS: readonly string[] = WEAPON_NAMES.map(([, name]) => groupName(name));

function groupName(weaponName: string): string {
  return `武器：${weaponName}`;
}

/** 某些武器組底下，說明某個子組的欄位放在別處。 */
export const WEAPON_GROUP_NOTES: Readonly<Record<string, string>> = {
  [groupName('噴壺')]: '噴壺的主武器參數在「噴壺」那一組，大絕參數在「大絕：生命綻放」那一組；這裡只有共通欄位與能力評分。集氣量、水量上限是「同全域設定」，改它就是改全域那個欄位。',
};

interface Entry {
  /** 欄位在這一把武器底下的相對路徑，例如 'fire.range' */
  key: string;
  name: string;
  unit: string;
  desc: string;
  format?: FieldFormat;
}

/** 把 [鍵, 名稱, 單位, 說明, 格式?] 的簡寫變成 Entry。 */
function e(key: string, name: string, unit: string, desc: string, format?: FieldFormat): Entry {
  return { key, name, unit, desc, format };
}

const ABILITY_NAMES: readonly (readonly [string, string])[] = [
  ['purify', '淨化'],
  ['damage', '傷害'],
  ['range', '射程'],
  ['siege', '攻城'],
  ['mobility', '機動'],
  ['support', '輔助'],
];

/** 共通欄位：每把武器都有。 */
function commonEntries(id: WeaponKey): Entry[] {
  const isCan = id === 'can';
  return [
    e('ultCells', '集氣量', '格', isCan ? '淨化多少格地面才能集滿大絕；噴壺同全域的「大絕集氣量」，改它就是改全域那個欄位。' : '淨化多少格地面才能集滿大絕；越大越久才能放一次。', isCan ? 'ref' : 'number'),
    e('waterMax', '水量上限', '水量', isCan ? '生命水的容量；噴壺同全域的「噴壺水量上限」，改它就是改全域那個欄位。' : '生命水的容量；越大能連續噴越久。', isCan ? 'ref' : 'number'),
    e('speedMul', '移速倍率', '倍率', '未潛入時的移動速度倍率，乘在一般移速與枯土移速上；潛入時不受影響。'),
    e('castRange', '施放距離', '像素', '指向型大絕最遠能放到離自己多遠的地方，超過就放在最遠處；0 = 這把武器的大絕不是指向型。'),
    e('ultArea', '大絕預覽半徑', '像素', '指向型大絕瞄準時，畫在地上的範圍預覽圓半徑，只影響畫面提示、不影響實際效果；0 = 不是指向型。'),
  ];
}

function ratingEntries(): Entry[] {
  return ABILITY_NAMES.map(([id, name]) => e(`ratings.${id}`, `${name}評分`, '格（1～5）', `大廳武器面板上「${name}」能力條的格數；由設計者手動設定，不會依數值自動換算。`));
}

const FIRE_DOCS: Record<WeaponKey, Entry[]> = {
  can: [],
  hose: [
    e('range', '射程', '像素', '水柱最遠打多遠；碰到石牆或巢穴會被擋住。'),
    e('turnRate', '轉向速度', '弧度/秒', '水柱追向瞄準方向的最大轉速；越小轉向越慢半拍。'),
    e('width', '水柱半徑', '像素', '水柱沿線的淨化與命中半徑，越大水柱越粗。'),
    e('tipRadius', '末端淨化半徑', '像素', '水柱末端額外淨化的圓半徑。'),
    e('dps', '每秒傷害', 'HP/秒', '水柱掃過的每隻怪物每秒受到的傷害。'),
    e('nestMul', '巢穴傷害倍率', '倍率', '水柱打到巢穴時，每秒傷害乘上這個倍率。'),
    e('waterPerSec', '耗水速度', '水量/秒', '持續噴射時每秒消耗的生命水；水不夠就噴不出來。'),
  ],
  seeder: [
    e('radius', '淨化與傷害半徑', '像素', '腳邊撒種的淨化圈與傷害圈半徑；圈內的怪物受到持續傷害。'),
    e('dps', '每秒傷害', 'HP/秒', '腳邊圈內每隻怪物每秒受到的傷害（很微弱）。'),
    e('waterPerSec', '耗水速度', '水量/秒', '持續撒種時每秒消耗的生命水。'),
  ],
  mister: [
    e('range', '射程', '像素', '水霧扇形的半徑，也是最遠能打到的距離。'),
    e('halfAngle', '扇形半角', '度', '水霧扇形的左右各幾度，總寬度是它的兩倍；越大越寬。', 'angle'),
    e('dps', '每秒傷害', 'HP/秒', '扇形內每隻怪物、巢穴每秒受到的傷害（很低）。'),
    e('waterPerSec', '耗水速度', '水量/秒', '持續噴霧時每秒消耗的生命水。'),
  ],
  jet: [
    e('interval', '發射間隔', '秒/發', '兩發水彈之間的間隔；越小射速越快（激流穿透期間再除以射速倍率）。'),
    e('range', '射程', '像素', '水彈最遠飛多遠，飛到盡頭會落地爆開。'),
    e('speed', '彈速', '像素/秒', '水彈的飛行速度。'),
    e('damage', '傷害', 'HP', '一發水彈打中怪物或巢穴的傷害。'),
    e('pierce', '穿透數', '隻', '水彈可以穿透幾隻怪物，打中第「穿透數 + 1」隻後消失；激流穿透期間不限。'),
    e('water', '每發耗水', '水量/發', '每射一發消耗的生命水；水不夠一發就射不出來。'),
    e('trailRadius', '飛行路徑淨化半徑', '像素', '水彈飛行途中沿線淨化的半徑（細線）。'),
    e('splashRadius', '落地淨化半徑', '像素', '水彈飛到射程盡頭落地時淨化的半徑；撞牆時用它的 60%。'),
  ],
  spritzer: [
    e('interval', '射速', '發/秒', '每秒連射幾發；越高越快、也越耗水。', 'frequency'),
    e('range', '射程', '像素', '水滴最遠能飛多遠（從玩家中心算起）。'),
    e('spread', '散布角度', '弧度', '瞄準方向左右各隨機偏移的最大角度；越大散得越開。'),
    e('minReach', '最近落點比例', '比例（0～1）', '水滴落點最近在射程的幾成；越小越往近處分散。'),
    e('speed', '彈速', '像素/秒', '水滴的飛行速度；向日葵哨兵的水滴也用這個速度。'),
    e('damage', '傷害', 'HP', '一滴水打中怪物或巢穴的傷害。'),
    e('water', '每發耗水', '水量/發', '每射一滴消耗的生命水。'),
    e('radius', '命中半徑', '像素', '水滴的大小，影響它能不能打中怪物與巢穴。'),
    e('splatRadius', '落地淨化半徑', '像素', '水滴落地時淨化的半徑。'),
    e('trailRadius', '飛行路徑淨化半徑', '像素', '水滴飛行途中沿線淨化的半徑。'),
  ],
  balloon: [
    e('interval', '投擲速度', '發/秒', '每秒丟幾顆水球；越高越快、也越耗水。', 'frequency'),
    e('range', '最遠落點', '像素', '水球最遠能丟到離自己多遠的地方；瞄得更遠也只會落在這裡。'),
    e('minRange', '最近落點', '像素', '水球最近落在離自己多遠的地方；瞄得更近也會落在這裡。'),
    e('speed', '飛行速度', '像素/秒', '水球在地面上的移動速度；距離 ÷ 速度 = 飛行時間。'),
    e('splashRadius', '落地淨化與傷害半徑', '像素', '水球落地時，淨化並傷害這個範圍內的怪物與巢穴。'),
    e('damage', '傷害', 'HP', '水球落地時對範圍內每隻怪物的傷害；豪雨轟炸的水球也用這個值。'),
    e('nestMul', '巢穴傷害倍率', '倍率', '水球打巢穴時，傷害乘上這個倍率。'),
    e('water', '每發耗水', '水量/發', '每丟一顆消耗的生命水。'),
  ],
  drill: [
    e('range', '射程', '像素', '水柱最遠打多遠（很短）；碰到石牆或巢穴會被擋住。'),
    e('width', '水柱半徑', '像素', '水柱沿線的淨化與命中半徑，越大水柱越粗。'),
    e('tipRadius', '末端淨化半徑', '像素', '水柱末端額外淨化的圓半徑。'),
    e('dps', '每秒傷害', 'HP/秒', '水柱掃過的每隻怪物每秒受到的傷害。'),
    e('nestMul', '巢穴傷害倍率', '倍率', '水柱打到巢穴時，每秒傷害乘上這個倍率；鑽根機專攻巢穴。'),
    e('waterPerSec', '耗水速度', '水量/秒', '持續噴射時每秒消耗的生命水。'),
  ],
  dew: [
    e('interval', '發射速度', '發/秒', '每秒吹出幾個水泡；越高越快、也越耗水。', 'frequency'),
    e('speed', '水泡速度', '像素/秒', '水泡的飛行速度（很慢）。'),
    e('range', '射程', '像素', '水泡最遠飄多遠，飄到盡頭就破掉。'),
    e('radius', '命中半徑', '像素', '水泡的大小，影響它能不能碰到隊友、怪物與巢穴。'),
    e('heal', '回血量', 'HP', '水泡碰到隊友時，替他回復的血量。'),
    e('refill', '補水量', '水量', '水泡碰到隊友時，替他補充的生命水。'),
    e('damage', '對怪物傷害', 'HP', '水泡碰到怪物或巢穴的傷害（主要用途是減速）。'),
    e('slow', '減速幅度', '比例（0～1）', '水泡碰到怪物時讓牠減速的幅度，0.35 = 移速減少 35%。'),
    e('slowTime', '減速時間', '秒', '怪物被水泡減速後持續多久。'),
    e('splashRadius', '破掉淨化半徑', '像素', '水泡破掉時淨化的半徑。'),
    e('water', '每發耗水', '水量/發', '每吹一個水泡消耗的生命水。'),
  ],
  blower: [
    e('range', '射程', '像素', '錐形強風的長度。'),
    e('halfAngle', '錐形半角', '度', '錐形強風的左右各幾度，總寬度是它的兩倍；越大越寬。', 'angle'),
    e('dps', '每秒傷害', 'HP/秒', '錐形內每隻怪物、巢穴每秒受到的傷害（很低）。'),
    e('push', '推力', '像素/秒²', '把錐形裡的怪物往外推的加速度；擊退會逐漸衰減，穩定時大約推到「推力 ÷ 6」的速度。對巢穴沒有推力。'),
    e('waterPerSec', '耗水速度', '水量/秒', '持續吹風時每秒消耗的生命水。'),
  ],
};

const ULT_DOCS: Record<WeaponKey, Entry[]> = {
  can: [],
  hose: [
    e('length', '洪流長度', '像素', '大地脈流朝瞄準方向衝出的長度。'),
    e('width', '洪流寬度', '像素', '洪流的總寬度（兩側各一半）；範圍內整條淨化。'),
    e('damage', '傷害', 'HP', '洪流掃到的每隻怪物受到一次的傷害。'),
    e('push', '推開速度', '像素/秒', '把洪流裡的怪物往兩側推開的速度。'),
  ],
  seeder: [
    e('duration', '疾走時間', '秒', '花海疾走持續多久。'),
    e('speedMul', '疾走移速倍率', '倍率', '疾走期間的移速倍率，再乘上武器的移速倍率。'),
    e('radius', '淨化半徑', '像素', '疾走時腳下一直淨化的圓半徑（路徑寬度）。'),
    e('ramDamage', '撞擊傷害', 'HP', '疾走時撞到怪物的傷害。'),
    e('ramPush', '撞飛速度', '像素/秒', '把被撞到的怪物撞飛的速度。'),
    e('ramCooldown', '同一隻再被撞的間隔', '秒', '同一隻怪物被撞之後，要隔多久才會再被撞到。'),
  ],
  mister: [
    e('radius', '霧半徑', '像素', '晨霧的範圍；霧裡的怪物減速、地面慢慢淨化。'),
    e('duration', '持續時間', '秒', '晨霧停留多久。'),
    e('slow', '減速幅度', '比例（0～1）', '霧裡的怪物移速減少的比例，0.5 = 慢 50%。'),
    e('slowLinger', '減速殘留時間', '秒', '怪物離開霧之後，減速還會持續多久。'),
    e('dropsPerSec', '淨化頻率', '處/秒', '霧裡每秒有幾處地面被淨化。'),
    e('dropRadius', '每處淨化半徑', '像素', '霧裡每一處淨化的半徑。'),
  ],
  jet: [
    e('duration', '持續時間', '秒', '激流穿透持續多久。'),
    e('rateMul', '射速倍率', '倍率', '激流穿透期間射速變成幾倍，且每發穿透所有怪物。'),
    e('burstRadius', '命中爆點淨化半徑', '像素', '激流穿透期間，水彈命中處爆出的淨化圈半徑。'),
  ],
  spritzer: [
    e('duration', '持續時間', '秒', '向日葵哨兵存在多久，時間到就消失。'),
    e('hp', '血量', 'HP', '向日葵的血量；被怪物咬或被孢子打到會減少，歸零就消失。'),
    e('radius', '身體半徑', '像素', '向日葵的大小，決定被咬、被孢子打到的判定範圍。'),
    e('range', '攻擊範圍', '像素', '向日葵自動攻擊怪物的最遠距離。'),
    e('interval', '射速', '發/秒', '向日葵每秒噴出幾發水滴。', 'frequency'),
    e('spread', '散布角度', '弧度', '向日葵噴水時左右各隨機偏移的最大角度。'),
    e('auraRadius', '周圍淨化半徑', '像素', '向日葵定期淨化周圍的圓半徑。'),
    e('auraInterval', '周圍淨化間隔', '秒', '向日葵每隔多久淨化一次周圍。'),
  ],
  balloon: [
    e('radius', '轟炸範圍', '像素', '豪雨轟炸的水球隨機落在這個圓形範圍內。'),
    e('duration', '持續時間', '秒', '水球雨持續多久。'),
    e('count', '水球數量', '顆', '整段持續時間內總共落下幾顆水球，平均分配在時間上。'),
    e('fallTime', '落下時間', '秒', '每顆水球從空中落到地面要多久。'),
    e('splashRadius', '落地半徑', '像素', '水球雨裡每顆水球落地的淨化與傷害半徑（傷害用主武器的傷害值）。'),
  ],
  drill: [
    e('distance', '最遠衝刺距離', '像素', '深根穿刺最遠衝多遠；撞到石牆或巢穴會提早停下。'),
    e('speed', '衝刺速度', '像素/秒', '衝刺的速度；衝刺途中無敵。'),
    e('pathRadius', '路徑淨化半徑', '像素', '衝刺沿路淨化的半徑。'),
    e('damage', '路徑傷害', 'HP', '衝刺路徑上每隻怪物受到的傷害（一次衝刺每隻只打一次）。'),
    e('hitRadius', '路徑判定加寬', '像素', '路徑傷害判定在玩家身體外再多算幾像素。'),
    e('nestDamage', '對巢穴傷害', 'HP', '衝刺撞到巢穴時對它造成的傷害。'),
    e('stall', '巢穴停擺時間', '秒', '被撞到的巢穴停止蔓延、停止生怪的時間。'),
  ],
  dew: [e('reviveInvuln', '復活後無敵時間', '秒', '被甘霖復活的隊友有幾秒無敵。')],
  blower: [
    e('radius', '牢籠範圍', '像素', '藤蔓牢籠的範圍；範圍內的怪物被定身、巢穴不生怪。'),
    e('duration', '持續時間', '秒', '定身、易傷、禁止生怪都持續這麼久。'),
    e('vulnMul', '易傷倍率', '倍率', '易傷期間怪物受到的傷害倍率。'),
  ],
};

function build(group: string, subgroup: FieldSubgroup, path: string, entry: Entry, limits?: FieldDoc['limits']): [string, FieldDoc] {
  const doc: FieldDoc = { group, subgroup, name: entry.name, unit: entry.unit, desc: entry.desc, format: entry.format ?? 'number', technical: false };
  if (limits) doc.limits = limits;
  return [path, doc];
}

/** 10 把武器所有數值欄位的說明。 */
export function buildWeaponDocs(): Record<string, FieldDoc> {
  const out: Record<string, FieldDoc> = {};
  for (const [id, weaponName] of WEAPON_NAMES) {
    const group = groupName(weaponName);
    const add = (subgroup: FieldSubgroup, entries: Entry[], limits?: FieldDoc['limits']) => {
      for (const entry of entries) {
        const [path, doc] = build(group, subgroup, `WEAPONS.${id}.${entry.key}`, entry, limits);
        out[path] = doc;
      }
    };
    add('共通', commonEntries(id));
    add('主武器', FIRE_DOCS[id].map((x) => ({ ...x, key: `fire.${x.key}` })));
    add('大絕', ULT_DOCS[id].map((x) => ({ ...x, key: `ult.${x.key}` })));
    add('能力評分', ratingEntries(), { min: 1, max: 5, integer: true });
  }
  return out;
}
