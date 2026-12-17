// 儲存時數值與版面是兩個獨立的請求，結果可能一邊成功一邊失敗；狀態列要如實呈現兩邊。
export type SideResult = { ok: true; count: number } | { ok: false; error: string };

export function describeSave(values: SideResult, layout: SideResult): { text: string; kind: '' | 'error' } {
  if (values.ok && layout.ok) {
    const layoutNote = layout.count > 0 ? `、${layout.count} 個版面區塊` : '';
    return { text: `已儲存 ${values.count} 個欄位${layoutNote}；開著的遊戲分頁會自動重新載入`, kind: '' };
  }
  const parts: string[] = [];
  if (!values.ok) parts.push(`數值儲存失敗：${values.error}`);
  else if (layout.ok === false) parts.push(`數值已儲存 ${values.count} 個欄位`);
  if (!layout.ok) parts.push(`版面儲存失敗：${layout.error}`);
  else if (layout.count > 0) parts.unshift(`版面已儲存 ${layout.count} 個區塊`);
  return { text: parts.join('；'), kind: 'error' };
}
