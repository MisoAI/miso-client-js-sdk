import { VirtualClock } from './clock.js';

const PLUGIN_ID = 'std:testable';

/**
 * The hooks a test drives the SDK by, exposed as `MisoClient.testable`:
 *
 * - `clock`: a virtual clock the API iterables (answer streams) poll on, and
 *   their stall timeouts run on: nothing fires on wall time, only on
 *   `clock.tick()`, so a run is reproducible.
 * - `unfinishedRequests`: the number of API requests not done yet, counted
 *   by an API middleware, which wraps the whole request, from the passes to
 *   the parsed response.
 *
 * `config()` (i.e. `use(TestablePlugin, {})` again) resets them, for a new run.
 */
export default class TestablePlugin {

  static get id() {
    return PLUGIN_ID;
  }

  constructor() {
    this._reset();
  }

  config() {
    this._reset();
  }

  _reset() {
    this._clock = new VirtualClock();
    this._unfinishedRequests = 0;
  }

  install(MisoClient, { setPollingOptions, addApiMiddleware }) {
    MisoClient.testable = new Testable(this);
    // delegates to the current clock, so that a reset takes effect
    setPollingOptions({
      timer: {
        setInterval: (fn, interval) => this._clock.setInterval(fn, interval),
        clearInterval: id => this._clock.clearInterval(id),
        setTimeout: (fn, timeout) => this._clock.setTimeout(fn, timeout),
        clearTimeout: id => this._clock.clearTimeout(id),
      },
    });
    addApiMiddleware(async (request, next) => {
      this._unfinishedRequests++;
      try {
        return await next();
      } finally {
        this._unfinishedRequests--;
      }
    });
  }

}

class Testable {

  constructor(plugin) {
    this._plugin = plugin;
  }

  get clock() {
    return this._plugin._clock;
  }

  get unfinishedRequests() {
    return this._plugin._unfinishedRequests;
  }

}
