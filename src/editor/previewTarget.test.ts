import { describe, expect, it } from 'vitest';
import { previewWeaponFor } from './previewTarget';

describe('previewWeaponFor：編輯時要預覽哪把武器', () => {
  it('選取「武器：某某」分頁時，預覽那把武器', () => {
    expect(previewWeaponFor('武器：澆花水管', null)).toBe('hose');
    expect(previewWeaponFor('武器：吹葉機', null)).toBe('blower');
  });

  it('噴壺的主武器與大絕參數在全域的「噴壺」「大絕：生命綻放」兩組，編輯它們時預覽噴壺', () => {
    expect(previewWeaponFor('噴壺', null)).toBe('can');
    expect(previewWeaponFor('大絕：生命綻放', null)).toBe('can');
  });

  it('其他分頁沒有武器；但焦點在某把武器的欄位時，預覽那把武器', () => {
    expect(previewWeaponFor('對局', null)).toBeNull();
    expect(previewWeaponFor('UI 版面', null)).toBeNull();
    expect(previewWeaponFor('對局', 'CONFIG.tickRate')).toBeNull();
    expect(previewWeaponFor('對局', 'WEAPONS.jet.fire.range')).toBe('jet');
  });

  it('武器分頁優先於焦點欄位', () => {
    expect(previewWeaponFor('武器：露珠瓶', 'WEAPONS.can.fire.range')).toBe('dew');
  });

  it('不認得的武器代號不預覽', () => {
    expect(previewWeaponFor('對局', 'WEAPONS.nope.fire.range')).toBeNull();
  });
});
