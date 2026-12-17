// 調整頁預覽用的假資料：大廳的 4 位玩家、一局進行中的畫面（給 HUD）、結算成績。
// 全部用真正的模擬產生（固定亂數種子，每次都一樣），預覽畫的是遊戲真正的畫面程式。
import { CONFIG } from '../config';
import { buildView, type View } from '../net/view';
import { addEnemy, createGame, step } from '../sim/sim';
import { MAIN_MAP } from '../sim/map';
import type { MatchResult, PlayerInput, PlayerSlot } from '../sim/types';

export const PREVIEW_SELF_ID = 'p1';

export const PREVIEW_PLAYERS: PlayerSlot[] = [
  { id: PREVIEW_SELF_ID, name: '小春', color: 0, weapon: 'can' },
  { id: 'p2', name: '阿葵', color: 1, weapon: 'hose' },
  { id: 'p3', name: '小雨', color: 2, weapon: 'seeder' },
  { id: 'p4', name: '夏夏', color: 3, weapon: 'drill' },
];

/** 預覽的一局先跑這麼多秒，讓地面淨化出一片、玩家散開。 */
const WARM_UP_SECONDS = 5;

/** 一局進行中的畫面：4 位玩家散開噴灑過一陣子、場上有幾隻怪物、自己的血量與大絕只有一部分。 */
export function makePreviewView(): View {
  const game = createGame({ players: PREVIEW_PLAYERS, seed: 20260101, map: MAIN_MAP });
  const dt = 1 / CONFIG.tickRate;
  // 四位玩家往不同方向邊走邊噴
  const heading = [-Math.PI / 2, -Math.PI / 2 - 0.9, -Math.PI / 2 + 0.9, -Math.PI / 2 + 0.3];
  for (let t = 0, seq = 1; t < WARM_UP_SECONDS; t += dt, seq++) {
    const inputs: Record<string, PlayerInput> = {};
    PREVIEW_PLAYERS.forEach((p, i) => {
      inputs[p.id] = { seq, mx: Math.cos(heading[i]), my: Math.sin(heading[i]), aim: heading[i], aimDist: 200, fire: true, sub: false, ult: false };
    });
    step(game, inputs);
  }
  const self = game.players[0];
  for (const p of game.players) {
    p.submerged = false;
    p.spraying = false;
  }
  self.hp = CONFIG.maxHp * 0.72;
  self.water = self.water * 0.6;
  self.ult = 0.65;
  game.players[1].hp = CONFIG.maxHp * 0.45;
  game.players[2].submerged = true;
  game.players[3].downed = true;
  game.players[3].respawnTimer = 6;
  // 怪物：幾隻枯萎蟲圍在玩家附近，加上遠一點的吐孢子怪
  addEnemy(game, 'bug', self.x - 140, self.y - 150);
  addEnemy(game, 'bug', self.x + 120, self.y - 210);
  addEnemy(game, 'bug', game.players[1].x + 90, game.players[1].y - 120);
  addEnemy(game, 'spitter', 760, 520);
  addEnemy(game, 'spitter', 1330, 480);
  return buildView(game, PREVIEW_SELF_ID);
}

/** 結算畫面的成績：過關、2 星、4 位玩家各有不同的成績。 */
export function makePreviewResult(): MatchResult {
  const stats = [
    { purified: 1840, kills: 12, nestDamage: 3200, downs: 0, healed: 0 },
    { purified: 1320, kills: 19, nestDamage: 980, downs: 1, healed: 0 },
    { purified: 760, kills: 7, nestDamage: 450, downs: 0, healed: 310 },
    { purified: 640, kills: 4, nestDamage: 4100, downs: 2, healed: 0 },
  ];
  return {
    coverage: 0.83,
    stars: 2,
    cleared: true,
    players: PREVIEW_PLAYERS.map((p, i) => ({ ...p, stats: stats[i] })),
  };
}
