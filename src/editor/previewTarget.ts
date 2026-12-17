// 調整頁編輯時要預覽哪把武器：純函式，不碰 DOM。
import { WEAPON_IDS, type WeaponId } from '../config';
import { WEAPON_NAMES } from './weaponFieldDocs';

/** 噴壺的主武器與大絕參數放在全域設定的這兩組，不在「武器：噴壺」那組。 */
const CAN_GROUPS: readonly string[] = ['噴壺', '大絕：生命綻放'];

/**
 * 目前的分頁名稱與表單裡有焦點的欄位路徑（沒有焦點時 null）→ 要預覽的武器。
 * 武器分頁與噴壺相關分頁優先；其他分頁看焦點欄位是否屬於某把武器（鍵像 'WEAPONS.hose.fire.range'）。
 */
export function previewWeaponFor(tab: string, focusPath: string | null): WeaponId | null {
  const fromTab = WEAPON_NAMES.find(([, name]) => tab === `武器：${name}`);
  if (fromTab) return fromTab[0];
  if (CAN_GROUPS.includes(tab)) return 'can';
  const match = focusPath?.match(/^WEAPONS\.([^.]+)\./);
  const id = match?.[1];
  return id && (WEAPON_IDS as readonly string[]).includes(id) ? (id as WeaponId) : null;
}
