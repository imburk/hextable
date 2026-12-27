// The time and the timer functions of a test (`createTables({ now, setTimer, clearTimer })`): nothing waits, and nothing runs until the test lets time pass.
// A clock that stands still until the test lets time pass; the timers due by then run in order.
export function fakeTime() {
  let t = 1_000_000;
  const set = new Set();
  return {
    now: () => t,
    setTimer(fn, ms) { const timer = { fn, at: t + ms }; set.add(timer); return timer; },
    clearTimer: (timer) => { set.delete(timer); },
    pass(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...set].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        set.delete(next); t = next.at; next.fn();
      }
      t = end;
    },
    get timers() { return [...set].map((x) => x.at - t); },       // the time left on each timer that is set
  };
}
