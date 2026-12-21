import WorkflowPlugin from '../plugin.js';
import { VirtualClock } from './clock.js';
import { VirtualPage } from './page.js';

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
 * - `page`: a virtual browser page, provided to the workflow plugin in place
 *   of the UI plugin's: the URL autoQuery() reads and keeps in sync, and the
 *   navigations of useLink().
 *
 * `config()` (i.e. `use(TestablePlugin, {})` again) resets them, for a new run.
 */
export default class TestablePlugin {

  static get id() {
    return PLUGIN_ID;
  }

  constructor() {
    this._clock = new VirtualClock();
    this._page = new VirtualPage();
    this._unfinishedRequests = 0;
  }

  config() {
    this._clock.reset();
    this._page.reset();
    this._unfinishedRequests = 0;
  }

  install(MisoClient, context) {
    const { setPollingOptions, addApiMiddleware } = context;
    MisoClient.testable = new Testable(this);
    setPollingOptions({ timer: this._clock });
    // make sure the workflow plugin is installed, then provide the page
    MisoClient.plugins.use(WorkflowPlugin);
    context.workflows.plugin.setPage(this._page);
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

  get page() {
    return this._plugin._page;
  }

  get unfinishedRequests() {
    return this._plugin._unfinishedRequests;
  }

}
