/**
 * A virtual clock for the polling of the API iterables (answer streams) and
 * their stall timeouts: nothing fires on wall time, only on tick(), so a run
 * is reproducible.
 */
export class VirtualClock {

  constructor() {
    this._timers = new Map(); // id -> { fn, interval, due }; no interval for a timeout
    this._nextId = 1;
    this._time = 0;
  }

  get time() {
    return this._time;
  }

  // the number of active timers (intervals and timeouts)
  get size() {
    return this._timers.size;
  }

  setInterval(fn, interval = 1000) {
    const id = this._nextId++;
    this._timers.set(id, { fn, interval, due: this._time + interval });
    return id;
  }

  clearInterval(id) {
    this._timers.delete(id);
  }

  setTimeout(fn, timeout = 0) {
    const id = this._nextId++;
    this._timers.set(id, { fn, due: this._time + timeout });
    return id;
  }

  clearTimeout(id) {
    this._timers.delete(id);
  }

  // Advances the time to the next due timer(s) and fires them, in the order
  // they were set. Returns the number of timers fired.
  tick() {
    if (!this._timers.size) {
      return 0;
    }
    const due = Math.min(...[...this._timers.values()].map(timer => timer.due));
    this._time = due;
    let fired = 0;
    for (const [id, timer] of [...this._timers]) {
      if (timer.due !== due || !this._timers.has(id)) {
        continue;
      }
      if (timer.interval === undefined) {
        this._timers.delete(id);
      } else {
        timer.due += timer.interval;
      }
      fired++;
      timer.fn();
    }
    return fired;
  }

}

/**
 * A plugin making the API iterables poll on the virtual clock.
 */
export function virtualClockPlugin(clock) {
  return class VirtualClockPlugin {

    static get id() {
      return 'demo:virtual-clock';
    }

    install(MisoClient, { setPollingOptions }) {
      setPollingOptions({ timer: clock });
    }

  };
}
