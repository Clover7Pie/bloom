/** 調整頁後端 API 的網址前綴。瀏覽器端與開發伺服器端共用，所以獨立成一個沒有其他依賴的小檔。 */
export const API_BASE = '/__editor/api';

/** 'CONFIG.difficulty.1.nestHp' → ['CONFIG', 'difficulty', 1, 'nestHp']：純數字的段落是陣列索引。 */
export function parseFieldPath(path: string): (string | number)[] {
  return path.split('.').map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg));
}
