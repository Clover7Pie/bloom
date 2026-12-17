// 吞吐量的分批計算：防抖、每把武器各占一個計時器（中間讓出主執行緒）、新請求取消舊計算。
// 不依賴 DOM：排程器與量測函式都由外面注入，測試用假的，調整頁用 setTimeout 與 sim/balance。
import type { WeaponId } from '../config';

/** 排程器：set 回傳一個把手，clear 用它取消。 */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface RunnerState<T extends WeaponId = WeaponId> {
  /** 正在（防抖等待或分批）計算中 */
  computing: boolean;
  /** 最近一次完整算完的格數；還沒算完過是 null（計算中仍保留上一次的，畫面可以淡化顯示） */
  counts: Record<T, number> | null;
}

export interface ThroughputRunnerOptions<T extends WeaponId = WeaponId> {
  ids: readonly T[];
  /** 量一把武器的淨化格數（同步、較耗時） */
  measure(id: T): number;
  timers: Timers;
  /** 最後一次請求之後等多久才開始算 */
  debounceMs: number;
  onChange(state: RunnerState<T>): void;
}

export interface ThroughputRunner<T extends WeaponId = WeaponId> {
  /** 要求重新計算：取消進行中的計算，防抖之後重新開始。 */
  request(): void;
  /** 放棄進行中的計算（不再回報），保留上一次的結果。 */
  cancel(): void;
  state(): RunnerState<T>;
}

export function createThroughputRunner<T extends WeaponId = WeaponId>(options: ThroughputRunnerOptions<T>): ThroughputRunner<T> {
  const { ids, measure, timers, debounceMs, onChange } = options;
  let state: RunnerState<T> = { computing: false, counts: null };
  let handle: unknown = null;
  /** 每次請求或取消加 1；舊計算的步驟發現世代不同就什麼都不做，舊結果不會蓋過新結果。 */
  let generation = 0;

  const emit = (next: RunnerState<T>) => {
    state = next;
    onChange(state);
  };

  const stop = () => {
    generation++;
    if (handle !== null) timers.clear(handle);
    handle = null;
  };

  /** 排一個 0ms 的計時器量 ids[index]，量完再排下一把；全部量完才回報。 */
  const runFrom = (gen: number, index: number, partial: Partial<Record<T, number>>) => {
    handle = timers.set(() => {
      handle = null;
      if (gen !== generation) return;
      const id = ids[index];
      let value: number;
      try {
        value = measure(id);
      } catch {
        // 數值壞到模擬跑不動：放棄這一輪，保留上一次的結果，不要永遠停在「計算中」
        emit({ computing: false, counts: state.counts });
        return;
      }
      const counts = { ...partial, [id]: value };
      if (gen !== generation) return; // 量測期間又有新請求（或被取消）：這份結果作廢
      if (index + 1 >= ids.length) emit({ computing: false, counts: counts as Record<T, number> });
      else runFrom(gen, index + 1, counts);
    }, 0);
  };

  return {
    request() {
      stop();
      const gen = generation;
      emit({ computing: true, counts: state.counts });
      handle = timers.set(() => {
        handle = null;
        if (gen === generation) runFrom(gen, 0, {});
      }, debounceMs);
    },
    cancel() {
      stop();
      if (state.computing) emit({ computing: false, counts: state.counts });
    },
    state: () => state,
  };
}
