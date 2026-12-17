import { describe, expect, it } from 'vitest';
import { describeSave } from './saveStatus';

describe('儲存結果的狀態訊息', () => {
  it('數值與版面都成功：列出兩邊的數量', () => {
    expect(describeSave({ ok: true, count: 3 }, { ok: true, count: 2 })).toEqual({
      text: '已儲存 3 個欄位、2 個版面區塊；開著的遊戲分頁會自動重新載入',
      kind: '',
    });
  });

  it('版面沒有修改時不提版面', () => {
    expect(describeSave({ ok: true, count: 1 }, { ok: true, count: 0 })).toEqual({
      text: '已儲存 1 個欄位；開著的遊戲分頁會自動重新載入',
      kind: '',
    });
  });

  it('版面成功、數值失敗：兩邊的結果都要顯示', () => {
    expect(describeSave({ ok: false, error: '設定檔裡沒有這個欄位' }, { ok: true, count: 2 })).toEqual({
      text: '版面已儲存 2 個區塊；數值儲存失敗：設定檔裡沒有這個欄位',
      kind: 'error',
    });
  });

  it('數值成功、版面失敗', () => {
    expect(describeSave({ ok: true, count: 3 }, { ok: false, error: '縮放倍率不合法' })).toEqual({
      text: '數值已儲存 3 個欄位；版面儲存失敗：縮放倍率不合法',
      kind: 'error',
    });
  });

  it('兩邊都失敗：兩個錯誤都顯示', () => {
    expect(describeSave({ ok: false, error: 'A' }, { ok: false, error: 'B' })).toEqual({
      text: '數值儲存失敗：A；版面儲存失敗：B',
      kind: 'error',
    });
  });

  it('版面沒有修改、數值失敗：只顯示數值的錯誤', () => {
    expect(describeSave({ ok: false, error: 'A' }, { ok: true, count: 0 })).toEqual({ text: '數值儲存失敗：A', kind: 'error' });
  });
});
