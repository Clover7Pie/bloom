// 調整頁右側的固定面板：上面是淨化吞吐量表格，下面是示範預覽。
// main.ts 只需要在分頁、焦點、數值改變時通知它。
import { createBalancePanel } from './balancePanel';
import { createDemoPreview } from './demoPreview';
import { previewWeaponFor } from './previewTarget';
import './livePreview.css';

export interface LiveAside {
  el: HTMLElement;
  /** 切換分頁（焦點欄位重置）；顯示面板與否、要預覽哪把武器都由這裡決定。 */
  setTab(tab: string, isLayoutTab: boolean): void;
  /** 表單裡有焦點的欄位路徑改了。 */
  setFocus(path: string | null): void;
  /** 數值改了（含放棄修改）：重新計算吞吐量、重新開始示範。 */
  valuesChanged(): void;
}

export function createLiveAside(): LiveAside {
  const root = document.createElement('aside');
  root.className = 'ed-aside';
  const balance = createBalancePanel();
  const demo = createDemoPreview();
  root.append(balance.el, demo.el);

  let tab = '';
  let focus: string | null = null;
  const update = () => demo.setWeapon(previewWeaponFor(tab, focus));

  return {
    el: root,
    setTab(next, isLayoutTab) {
      if (next !== tab) focus = null; // 同一個分頁重畫（儲存、放棄修改）不重設焦點
      tab = next;
      root.hidden = isLayoutTab; // UI 版面分頁用不到數值面板，把整個版面讓給它
      update();
    },
    setFocus(path) {
      focus = path;
      update();
    },
    valuesChanged() {
      balance.request();
      demo.restart();
    },
  };
}
