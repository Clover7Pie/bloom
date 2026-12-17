import { describe, expect, it } from 'vitest';
import { createThroughputRunner, type Timers, type RunnerState, type ThroughputRunner } from './throughputRunner';

const IDS = ['can', 'hose', 'jet'] as const;
type TestId = (typeof IDS)[number];

/** 假的排程器：不真的等，由測試手動一個一個執行。 */
function fakeTimers() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const timers: Timers = {
    set(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, ms });
      return id;
    },
    clear(handle) {
      pending.delete(handle as number);
    },
  };
  return {
    timers,
    /** 目前排著的計時器數量 */
    count: () => pending.size,
    /** 目前排著的計時器的等待毫秒數 */
    delays: () => [...pending.values()].map((t) => t.ms),
    /** 執行最早排進去的那一個；沒有就回傳 false */
    runNext() {
      const first = pending.entries().next();
      if (first.done) return false;
      pending.delete(first.value[0]);
      first.value[1].fn();
      return true;
    },
    runAll() {
      let guard = 0;
      while (this.runNext()) if (++guard > 1000) throw new Error('計時器停不下來');
    },
  };
}

describe('createThroughputRunner：分批、可取消的吞吐量計算', () => {
  it('請求之後先防抖，時間到才開始，每把武器各自在一個計時器裡量測，最後一次回報全部格數', () => {
    const clock = fakeTimers();
    const measured: TestId[] = [];
    const states: RunnerState<TestId>[] = [];
    const runner = createThroughputRunner({
      ids: IDS,
      measure: (id) => {
        measured.push(id);
        return { can: 400, hose: 440, jet: 300 }[id];
      },
      timers: clock.timers,
      debounceMs: 150,
      onChange: (s) => states.push(s),
    });

    runner.request();
    expect(measured).toEqual([]); // 防抖中，還沒開始量
    expect(clock.delays()).toEqual([150]);

    clock.runNext(); // 防抖時間到：只是排下一步，還沒量
    expect(measured).toEqual([]);
    clock.runNext();
    expect(measured).toEqual(['can']); // 一個計時器只量一把
    clock.runNext();
    expect(measured).toEqual(['can', 'hose']);
    expect(states.at(-1)?.computing).toBe(true); // 還沒全部完成
    clock.runNext();
    expect(measured).toEqual(['can', 'hose', 'jet']);
    expect(states.at(-1)).toEqual({ computing: false, counts: { can: 400, hose: 440, jet: 300 } });
    expect(clock.count()).toBe(0);
  });

  /** 建一個每次量到的值由 values 決定的 runner；回傳量測紀錄與狀態紀錄。 */
  function setup(values: () => Record<TestId, number>) {
    const clock = fakeTimers();
    const measured: TestId[] = [];
    const states: RunnerState<TestId>[] = [];
    const runner = createThroughputRunner({
      ids: IDS,
      measure: (id) => {
        measured.push(id);
        return values()[id];
      },
      timers: clock.timers,
      debounceMs: 150,
      onChange: (s) => states.push(s),
    });
    return { clock, measured, states, runner };
  }

  it('輸入期間連續請求只會留下一個等待中的計時器，只算一輪', () => {
    const { clock, measured, runner } = setup(() => ({ can: 1, hose: 2, jet: 3 }));
    runner.request();
    runner.request();
    runner.request();
    expect(clock.count()).toBe(1);
    clock.runAll();
    expect(measured).toEqual(['can', 'hose', 'jet']);
  });

  it('計算到一半又有新請求：舊計算中止，防抖之後從頭重新量', () => {
    const { clock, measured, states, runner } = setup(() => ({ can: 1, hose: 2, jet: 3 }));
    runner.request();
    clock.runNext(); // 防抖結束
    clock.runNext(); // 量 can
    expect(measured).toEqual(['can']);

    runner.request(); // 中途又修改了數值
    expect(clock.count()).toBe(1);
    expect(clock.delays()).toEqual([150]);
    clock.runAll();
    expect(measured).toEqual(['can', 'can', 'hose', 'jet']); // 舊的那輪沒有繼續量 hose
    expect(states.filter((s) => !s.computing)).toHaveLength(1); // 只有新的那輪回報完成
  });

  it('量測的當下又有新請求：舊的結果不會被當成完成回報，新的結果才算數', () => {
    let value = 10;
    let runnerRef: ThroughputRunner<TestId> | null = null;
    let reenter = true;
    const { clock, states, runner } = setup(() => {
      if (reenter && value === 10) {
        reenter = false;
        value = 20;
        runnerRef?.request(); // 量到一半，使用者改了數值
      }
      return { can: value, hose: value, jet: value };
    });
    runnerRef = runner;
    runner.request();
    clock.runAll();
    const done = states.filter((s) => !s.computing);
    expect(done).toHaveLength(1);
    expect(done[0].counts).toEqual({ can: 20, hose: 20, jet: 20 });
  });

  it('計算中仍保留上一次的結果，新的完成後才換掉', () => {
    let value = 100;
    const { clock, states, runner } = setup(() => ({ can: value, hose: value, jet: value }));
    runner.request();
    clock.runAll();
    expect(runner.state()).toEqual({ computing: false, counts: { can: 100, hose: 100, jet: 100 } });

    value = 200;
    runner.request();
    expect(states.at(-1)).toEqual({ computing: true, counts: { can: 100, hose: 100, jet: 100 } });
    clock.runAll();
    expect(runner.state()).toEqual({ computing: false, counts: { can: 200, hose: 200, jet: 200 } });
  });

  it('第一次請求時還沒有結果，計算中的狀態 counts 是 null', () => {
    const { states, runner } = setup(() => ({ can: 1, hose: 2, jet: 3 }));
    runner.request();
    expect(states).toEqual([{ computing: true, counts: null }]);
  });

  it('cancel 之後不再量測也不再回報', () => {
    const { clock, measured, states, runner } = setup(() => ({ can: 1, hose: 2, jet: 3 }));
    runner.request();
    clock.runNext();
    clock.runNext(); // 量了 can
    runner.cancel();
    expect(clock.count()).toBe(0);
    clock.runAll();
    expect(measured).toEqual(['can']);
    expect(states.at(-1)).toEqual({ computing: false, counts: null });
  });
  it('量測丟出例外時：停止計算、保留上一次的結果，不會永遠停在「計算中」', () => {
    const clock = fakeTimers();
    const states: RunnerState<TestId>[] = [];
    let broken = false;
    const runner = createThroughputRunner({
      ids: IDS,
      measure: (id) => {
        if (broken && id === 'hose') throw new Error('壞掉的數值');
        return 100;
      },
      timers: clock.timers,
      debounceMs: 150,
      onChange: (s) => states.push(s),
    });
    runner.request();
    clock.runAll();
    const good = runner.state().counts;
    expect(good).not.toBeNull();

    broken = true;
    runner.request();
    expect(() => clock.runAll()).not.toThrow();
    expect(runner.state().computing).toBe(false);
    expect(runner.state().counts).toEqual(good);
    expect(clock.count()).toBe(0);
  });
});
