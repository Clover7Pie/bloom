// 調整頁的示範預覽：編輯某把武器時，上下兩格播放它的主武器與大絕示範，使用工作中的數值。
// 沿用大廳武器面板的 mountDemoPanel（同一套模擬與繪圖器）；數值一改就 restart()，示範會用新值重建場景。
import type { WeaponId } from '../config';
import { mountDemoPanel, type DemoPanel } from '../client/demoPanel';
import { WEAPON_NAMES } from './weaponFieldDocs';

const NAMES: Readonly<Record<string, string>> = Object.fromEntries(WEAPON_NAMES);
/** 最後一次修改之後等多久才重新開始示範（避免輸入一個數字就重建很多次）。 */
const RESTART_DEBOUNCE_MS = 120;
const HINT = '切到某把武器的分頁（或點一下它的欄位），這裡會播放它的主武器與大絕示範。';

export interface DemoPreview {
  el: HTMLElement;
  /** 要預覽哪把武器；null 表示沒有（顯示提示文字）。同一把不會重來。 */
  setWeapon(weapon: WeaponId | null): void;
  /** 數值改了（含放棄修改）：稍後用新值重新開始示範。 */
  restart(): void;
}

export function createDemoPreview(): DemoPreview {
  const root = document.createElement('section');
  root.className = 'dp';
  const title = document.createElement('h2');
  title.className = 'dp-title';
  title.textContent = '示範預覽';
  const hint = document.createElement('div');
  hint.className = 'dp-hint';
  hint.textContent = HINT;

  // 面板結構與大廳的 weaponPanel() 相同：.weapon-demo[data-demo] 裡有 .weapon-demo-stage，mountDemoPanel 在裡面放 canvas
  const panel = document.createElement('div');
  panel.className = 'dp-panel';
  for (const [kind, label] of [['fire', '主武器'], ['ult', '大絕']] as const) {
    const lane = document.createElement('div');
    lane.className = `weapon-demo weapon-demo-${kind}`;
    lane.dataset.demo = kind;
    const laneTitle = document.createElement('div');
    laneTitle.className = 'weapon-demo-title';
    laneTitle.textContent = label;
    const stage = document.createElement('div');
    stage.className = 'weapon-demo-stage';
    lane.append(laneTitle, stage);
    panel.append(lane);
  }
  panel.hidden = true; // 沒有武器時不顯示、也不推進（demoPanel 看到畫面上沒有版面就不跑）
  root.append(title, hint, panel);

  const demos: DemoPanel = mountDemoPanel(panel);
  let current: WeaponId | null = null;
  let timer = 0;
  /** 沒有在預覽時數值改了：下次預覽（就算是同一把）要重建示範，不然會播舊數值建出來的場景。 */
  let stale = false;
  /** 重啟的計時器還在等（被切換武器清掉時要記成 stale，不能就這樣丟掉）。 */
  let pending = false;

  return {
    el: root,
    setWeapon(weapon) {
      if (weapon === current) return;
      current = weapon;
      window.clearTimeout(timer);
      if (pending) stale = true;
      pending = false;
      panel.hidden = weapon === null;
      hint.textContent = weapon === null ? HINT : `正在預覽：${NAMES[weapon] ?? weapon}（用工作中的數值，改了會重新開始）`;
      if (weapon) {
        demos.setWeapon(weapon);
        if (stale) demos.restart();
        stale = false;
      }
    },
    restart() {
      if (!current) {
        stale = true;
        return;
      }
      window.clearTimeout(timer);
      pending = true;
      timer = window.setTimeout(() => {
        pending = false;
        demos.restart();
      }, RESTART_DEBOUNCE_MS);
    },
  };
}
