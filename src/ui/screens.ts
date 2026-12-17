// DOM 介面：標題、連線中、大廳、結算。玩家名稱一律用 textContent，避免 HTML 注入。
import { PLAYER_COLORS } from '../client/art';
import { mountDemoPanel } from '../client/demoPanel';
import { ABILITIES, ABILITY_IDS, WEAPON_IDS, WEAPONS, type WeaponId } from '../config';
import type { MatchResult, PlayerSlot } from '../sim/types';
import { APP_VERSION } from '../version';
import type { LayoutScreen } from './layout';
import { createBlock, createStage, watchStage } from './stage';

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | (() => void) | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'onclick' && typeof v === 'function') el.addEventListener('click', v as () => void);
    else if (k === 'class') el.className = v as string;
    else if (v !== undefined) el.setAttribute(k, v as string);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

/** 一個放卡片底色的區塊（標題、大廳、結算的區塊都用它）。 */
function block(screen: LayoutScreen, id: string, ...children: Child[]): HTMLElement {
  const el = createBlock(screen, id, 'card');
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

const kbd = (k: string) => h('kbd', {}, k);

export function howToPlay(): HTMLElement {
  return h(
    'div',
    { class: 'howto' },
    h('b', {}, '目標：'),
    '3 分鐘內一起把枯萎的大地淨化到 70% 以上。',
    h('br'),
    kbd('W'), kbd('A'), kbd('S'), kbd('D'), ' 移動　',
    h('b', {}, '左鍵'), ' 噴灑生命水（淨化地面＋打怪）',
    h('br'),
    kbd('Shift'), ' 在草地上潛入：跑得快、怪物看不見、快速補水　',
    kbd('E'), ' 集滿後施放武器的大絕',
    h('br'),
    h('b', {}, '小心：'),
    '枯萎之巢會讓草地回長成枯土，還會生出怪物。拆掉它，那一區就安全了！',
  );
}

/** 移速倍率顯示成「+15%」「−10%」「標準」。 */
export function speedLabel(mul: number): string {
  const pct = Math.round((mul - 1) * 100);
  if (pct === 0) return '標準';
  return pct > 0 ? `+${pct}%` : `\u2212${-pct}%`;
}

/**
 * 武器資訊面板。外框與兩個示範動畫的位置只建一次，預覽換武器時只換文字部分，
 * 之後票券放進示範位置的 canvas 才不會被重建。
 *   .weapon-panel[data-weapon]   目前顯示的武器代號
 *   .weapon-demo[data-demo="fire"|"ult"]   示範位置（內部的 .weapon-demo-stage 是放 canvas 的地方）
 */
function weaponPanel(): { el: HTMLElement; show: (id: WeaponId) => void } {
  const info = h('div', { class: 'wp-info' });
  const demo = (kind: 'fire' | 'ult', title: string) =>
    h('div', { class: `weapon-demo weapon-demo-${kind}`, 'data-demo': kind }, h('div', { class: 'weapon-demo-title' }, title), h('div', { class: 'weapon-demo-stage' }));
  const el = h('aside', { class: 'weapon-panel' }, info, demo('fire', '主武器'), demo('ult', '大絕'));

  const demos = mountDemoPanel(el); // 兩段示範：面板離開畫面（換畫面、開局）後會自己停止

  const show = (id: WeaponId) => {
    const w = WEAPONS[id];
    el.dataset.weapon = id;
    demos.setWeapon(id);
    const bars = h('div', { class: 'abilities' });
    for (const a of ABILITY_IDS) {
      const cells = h('span', { class: 'cells' });
      for (let i = 1; i <= 5; i++) cells.append(h('i', { class: i <= w.ratings[a] ? 'on' : '' }));
      bars.append(
        h(
          'div',
          { class: 'ability', 'data-tip': ABILITIES[a].desc, tabindex: '0', role: 'img', 'aria-label': `${ABILITIES[a].desc}，${w.ratings[a]} 分（滿分 5）` },
          h('span', { class: 'aname' }, ABILITIES[a].name),
          cells,
        ),
      );
    }
    const stat = (label: string, value: string) => h('div', { class: 'stat' }, h('span', {}, label), h('b', {}, value));
    info.replaceChildren(
      h('div', { class: 'wp-head' }, h('span', { class: 'wp-name' }, w.name), h('span', { class: 'wp-role' }, w.role)),
      h('div', { class: 'wp-text' }, h('b', {}, '主武器'), w.fireDesc),
      h('div', { class: 'wp-text wp-ult' }, h('b', {}, `大絕・${w.ultName}`), w.ultDesc),
      bars,
      h('div', { class: 'stats-row' }, stat('集氣量', `${w.ultCells} 格`), stat('水量上限', String(w.waterMax)), stat('移速', speedLabel(w.speedMul))),
    );
  };
  return { el, show };
}

export class Screens {
  private root = document.getElementById('ui')!;
  private toastEl = document.getElementById('toast')!;
  private toastTimer = 0;

  private current: string | null = null;
  /** 大廳裡滑鼠停著的武器卡片。大廳每次重繪都重建 DOM，所以狀態放在這裡而不是 DOM 上。 */
  private hovered: WeaponId | null = null;
  /** 每次換畫面就加一，讓舊大廳留下的滑鼠校正監聽器失效。 */
  private mountGen = 0;
  /** 目前舞台的版面監聽（視窗大小、區塊高度變化時重排）；換畫面時停掉。 */
  private unwatchStage: (() => void) | null = null;

  /** 換上新畫面；同一種畫面只是更新內容時不重播進場動畫。 */
  private mount(node: HTMLElement | null, dim = false, kind: string | null = null) {
    if (node && kind && kind === this.current) node.classList.add('still');
    if (kind !== 'lobby') this.hovered = null;
    this.mountGen++;
    this.current = node ? kind : null;
    this.unwatchStage?.();
    this.unwatchStage = null;
    this.root.replaceChildren(...(node ? [node] : []));
    this.root.classList.toggle('dim', dim);
    // 標題、大廳、結算是舞台：放進文件之後才量得到區塊大小，由版面檔排好位置
    if (node?.classList.contains('stage')) this.unwatchStage = watchStage(node, node.dataset.screen as LayoutScreen);
  }

  hide() {
    this.mount(null);
  }

  toast(text: string, ms = 3500) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  title(opts: {
    name: string;
    room: string | null;
    onCreate: (name: string) => void;
    onJoin: (name: string, code: string) => void;
  }) {
    const nameInput = h('input', { type: 'text', maxlength: '12', placeholder: '你的暱稱', value: opts.name, autocomplete: 'off' });
    const codeInput = h('input', { type: 'text', class: 'code', maxlength: '40', placeholder: '輸入 6 碼房號', value: opts.room ?? '', autocomplete: 'off' });
    const nameOf = () => nameInput.value.trim();
    const needName = () => {
      if (nameOf()) return false;
      this.toast('先取個暱稱吧！');
      nameInput.focus();
      return true;
    };
    const create = h('button', { type: 'button', onclick: () => !needName() && opts.onCreate(nameOf()) }, '建立房間');
    const join = h('button', { type: 'button', class: 'pink', onclick: () => !needName() && opts.onJoin(nameOf(), codeInput.value) }, opts.room ? `加入房間 ${opts.room}` : '加入房間');
    codeInput.addEventListener('keydown', (e) => e.key === 'Enter' && join.click());
    nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && (opts.room ? join : create).click());

    const stage = createStage('title', [
      block('title', 'logo', h('div', { class: 'logo' }, h('h1', {}, '綻放'), h('div', { class: 'en' }, 'BLOOM'), h('div', { class: 'tag' }, '一起把枯萎的大地，噴成一片花海。'))),
      block(
        'title',
        'entry',
        h('label', {}, '暱稱'),
        nameInput,
        opts.room ? null : h('div', { class: 'row' }, create),
        h('div', { class: 'divider' }, opts.room ? '朋友邀請你加入' : '或是加入朋友的房間'),
        codeInput,
        h('div', { class: 'row' }, join),
        opts.room ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'secondary small', onclick: () => !needName() && opts.onCreate(nameOf()) }, '改成自己建立房間')) : null,
      ),
      block('title', 'howto', howToPlay(), h('div', { class: 'footer' }, '1–4 人線上合作・瀏覽器直接連線'), h('div', { class: 'version' }, `v${APP_VERSION}`)),
    ]);
    this.mount(stage, false, 'title');
    (opts.room && opts.name ? join : nameInput).focus();
  }

  connecting(text: string, onCancel: () => void) {
    this.mount(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'spinner' }),
        h('div', { class: 'waiting' }, text),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'secondary', onclick: onCancel }, '取消')),
      ),
    );
  }

  lobby(opts: {
    code: string;
    players: PlayerSlot[];
    selfId: string | null;
    hostId: string;
    isHost: boolean;
    onStart: () => void;
    onLeave: () => void;
    onCopyCode: () => void;
    onCopyLink: () => void;
    onPick: (w: WeaponId) => void;
  }) {
    const list = h('ul', { class: 'players' });
    for (let i = 0; i < 4; i++) {
      const p = opts.players[i];
      if (!p) {
        list.append(h('li', { class: 'empty' }, '等待園丁加入…'));
        continue;
      }
      const dot = h('span', { class: 'dot' });
      dot.style.background = PLAYER_COLORS[p.color % 4];
      list.append(
        h(
          'li',
          {},
          dot,
          h('span', { class: 'pname' }, p.name),
          p.id === opts.selfId ? h('span', { class: 'you' }, '（你）') : null,
          p.id === opts.hostId ? h('span', { class: 'badge' }, '房主') : null,
          h('span', { class: 'pick' }, WEAPONS[p.weapon].name),
        ),
      );
    }

    // 武器卡片：自己選的那張高亮，卡片上用色點標出哪些隊友選了它
    // 滑鼠移上去只預覽（面板換成那把），點擊才呼叫 onPick
    const mine = opts.players.find((p) => p.id === opts.selfId)?.weapon;
    const panel = weaponPanel();
    const preview = (id: WeaponId | null) => {
      this.hovered = id;
      panel.show(id ?? mine ?? WEAPON_IDS[0]);
    };
    const grid = h('div', { class: 'weapons' });
    const cards = new Map<WeaponId, HTMLElement>();
    for (const id of WEAPON_IDS) {
      const w = WEAPONS[id];
      const who = h('span', { class: 'who' });
      for (const p of opts.players) {
        if (p.weapon !== id) continue;
        const d = h('span', { class: 'mini-dot', title: p.name });
        d.style.background = PLAYER_COLORS[p.color % 4];
        who.append(d);
      }
      const card = h(
        'button',
        { type: 'button', class: `weapon-card${id === mine ? ' on' : ''}`, onclick: () => opts.onPick(id) },
        h('span', { class: 'head' }, h('span', { class: 'role' }, w.role), who),
        h('span', { class: 'wname' }, w.name),
        h('span', { class: 'desc' }, w.fireDesc),
        h('span', { class: 'ult' }, h('b', {}, `大絕・${w.ultName}`), w.ultDesc),
      );
      card.addEventListener('mouseenter', () => preview(id));
      card.addEventListener('mouseleave', () => this.hovered === id && preview(null));
      cards.set(id, card);
      grid.append(card);
    }
    // 重繪前滑鼠若停在某張卡片上，沿用那個預覽；重繪後滑鼠第一次移動時再校正
    // （舊 DOM 被換掉時不會收到 mouseleave；剛插入的元素也還沒有 :hover 狀態，不能立刻用它判斷）
    panel.show(this.hovered ?? mine ?? WEAPON_IDS[0]);
    const actions = opts.isHost
      ? h(
          'div',
          { class: 'row' },
          h('button', { type: 'button', class: 'secondary', onclick: opts.onLeave }, '解散房間'),
          h('button', { type: 'button', onclick: opts.onStart }, opts.players.length === 1 ? '一個人開始' : `開始（${opts.players.length} 人）`),
        )
      : h(
          'div',
          { class: 'row guest-row' },
          h('div', { class: 'waiting' }, '等待房主開始遊戲…'),
          h('button', { type: 'button', class: 'secondary', onclick: opts.onLeave }, '離開房間'),
        );
    this.mount(
      createStage('lobby', [
        block(
          'lobby',
          'room',
          h('h2', {}, '大廳'),
          h(
            'div',
            { class: 'room-code' },
            h('div', {}, h('div', { class: 'label' }, '房號（告訴朋友，或分享連結）'), h('div', { class: 'value' }, opts.code)),
            h(
              'div',
              { class: 'actions' },
              h('button', { type: 'button', class: 'secondary small', onclick: opts.onCopyCode }, '複製房號'),
              h('button', { type: 'button', class: 'small', onclick: opts.onCopyLink }, '複製邀請連結'),
            ),
          ),
        ),
        block('lobby', 'players', list),
        block('lobby', 'weapons', h('div', { class: 'section-title' }, '選擇你的武器'), grid),
        // 武器資訊面板：整個 weaponPanel() 的元素原樣放進區塊，不改它的內部結構
        block('lobby', 'panel', panel.el),
        block('lobby', 'actions', actions),
        block('lobby', 'howto', howToPlay()),
      ]),
      false,
      'lobby',
    );
    const gen = this.mountGen;
    document.addEventListener(
      'pointermove',
      (e) => {
        if (gen !== this.mountGen) return; // 這之後又重繪或換了畫面
        const el = e.target instanceof Element ? e.target.closest('.weapon-card') : null;
        const under = WEAPON_IDS.find((id) => cards.get(id) === el) ?? null;
        if (under !== this.hovered) preview(under);
      },
      { once: true },
    );
  }

  results(opts: {
    result: MatchResult;
    selfId: string | null;
    note: string | null;
    againLabel: string;
    onAgain: () => void;
    onLeave: () => void;
  }) {
    const r = opts.result;
    const stars = h('div', { class: 'stars' });
    for (let i = 0; i < 3; i++) stars.append(h('span', { class: i < r.stars ? 'on' : 'off' }, '★'));

    const best = (f: (s: MatchResult['players'][number]['stats']) => number) => {
      const max = Math.max(...r.players.map((p) => f(p.stats)));
      return max > 0 ? max : Infinity;
    };
    const topPurify = best((s) => s.purified);
    const topKills = best((s) => s.kills);
    const topNest = best((s) => s.nestDamage);
    // 「治療」只在有人治療過時才出現，數值是 0 的格子留白
    const showHeal = r.players.some((p) => (p.stats.healed ?? 0) > 0);

    const table = h(
      'table',
      { class: 'stats' },
      h(
        'tr',
        {},
        h('th', {}, '園丁'),
        h('th', {}, '武器'),
        h('th', {}, '淨化面積'),
        h('th', {}, '擊倒怪物'),
        h('th', {}, '巢穴傷害'),
        showHeal ? h('th', {}, '治療') : null,
        h('th', {}, '倒地'),
      ),
    );
    for (const p of r.players) {
      const dot = h('span', { class: 'dot' });
      dot.style.cssText = `width:16px;height:16px;border-radius:50%;display:inline-block;background:${PLAYER_COLORS[p.color % 4]}`;
      const awards: string[] = [];
      if (p.stats.purified === topPurify) awards.push('播種達人');
      if (p.stats.kills === topKills) awards.push('除蟲高手');
      if (p.stats.nestDamage === topNest) awards.push('拆巢王');
      table.append(
        h(
          'tr',
          {},
          h('td', {}, h('span', { class: 'name' }, dot, p.name, p.id === opts.selfId ? '（你）' : '', ...awards.map((a) => h('span', { class: 'award' }, a)))),
          h('td', {}, WEAPONS[p.weapon]?.name ?? ''),
          h('td', {}, `${p.stats.purified} 格`),
          h('td', {}, String(p.stats.kills)),
          h('td', {}, String(Math.round(p.stats.nestDamage))),
          showHeal ? h('td', {}, (p.stats.healed ?? 0) > 0 ? String(Math.round(p.stats.healed)) : '') : null,
          h('td', {}, String(p.stats.downs)),
        ),
      );
    }
    this.mount(
      createStage('results', [
        block(
          'results',
          'summary',
          h(
            'div',
            { class: 'result-head' },
            h('p', { class: `verdict ${r.cleared ? 'win' : 'lose'}` }, r.cleared ? '大地綻放了！' : '還差一點點…'),
            stars,
            h('div', { class: 'coverage' }, '淨化率 ', h('b', {}, `${(r.coverage * 100).toFixed(1)}%`), r.cleared ? '' : '（過關需要 70%）'),
          ),
        ),
        block('results', 'table', table),
        block(
          'results',
          'actions',
          opts.note ? h('div', { class: 'note' }, opts.note) : null,
          h(
            'div',
            { class: 'row' },
            h('button', { type: 'button', class: 'secondary', onclick: opts.onLeave }, '離開'),
            h('button', { type: 'button', onclick: opts.onAgain }, opts.againLabel),
          ),
        ),
      ]),
      true,
      'results',
    );
  }
}
