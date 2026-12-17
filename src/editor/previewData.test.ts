import { describe, expect, it } from 'vitest';
import { CONFIG } from '../config';
import { makePreviewResult, makePreviewView, PREVIEW_PLAYERS, PREVIEW_SELF_ID } from './previewData';

describe('調整頁預覽用的假資料', () => {
  it('大廳有 4 個假玩家，各自選了不同的武器，自己在其中', () => {
    expect(PREVIEW_PLAYERS).toHaveLength(4);
    expect(new Set(PREVIEW_PLAYERS.map((p) => p.weapon)).size).toBe(4);
    expect(new Set(PREVIEW_PLAYERS.map((p) => p.color)).size).toBe(4);
    expect(PREVIEW_PLAYERS.some((p) => p.id === PREVIEW_SELF_ID)).toBe(true);
  });

  it('HUD 預覽是一局進行中的畫面：有 4 位隊友、怪物、3 個存活的巢穴，而且已經淨化了一些地面', () => {
    const view = makePreviewView();

    expect(view.selfId).toBe(PREVIEW_SELF_ID);
    expect(view.players).toHaveLength(4);
    expect(view.enemies.length).toBeGreaterThanOrEqual(3);
    expect(view.nests.filter((n) => n.alive)).toHaveLength(3);
    expect(view.timeLeft).toBeLessThan(CONFIG.matchDuration);
    expect(view.ground.coverage()).toBeGreaterThan(0.01);
  });

  it('自己的狀態不是滿的，HUD 的血條、水量與大絕圈才看得出來', () => {
    const self = makePreviewView().players.find((p) => p.id === PREVIEW_SELF_ID)!;

    expect(self.hp).toBeLessThan(CONFIG.maxHp);
    expect(self.ult).toBeGreaterThan(0);
    expect(self.ult).toBeLessThan(1);
  });

  it('每次產生的預覽資料都一樣（固定亂數種子）', () => {
    const a = makePreviewView();
    const b = makePreviewView();

    expect(a.ground.coverage()).toBe(b.ground.coverage());
    expect(a.enemies.map((e) => [e.x, e.y])).toEqual(b.enemies.map((e) => [e.x, e.y]));
  });

  it('結算預覽有 4 位玩家的成績、星等與淨化率', () => {
    const r = makePreviewResult();

    expect(r.players).toHaveLength(4);
    expect(r.stars).toBe(2);
    expect(r.coverage).toBeCloseTo(0.83, 6);
    expect(r.cleared).toBe(true);
  });
});
