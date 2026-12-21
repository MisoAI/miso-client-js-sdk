import { EventEmitter } from '@miso.ai/commons';
import { lorem } from '@miso.ai/lorem';
import { LoremPlugin } from '@miso.ai/client-sdk-dev-tool';
import TestablePlugin from './testable.js';
import { pickWeighted } from './utils.js';
import { diff } from './diff.js';
import { describeRequest } from './format.js';

const DEFAULT_OPERATIONS = [5, 20];

// the mock API: the answers generate 3 times as fast, i.e. in a third of
// the polls
const SPEED_RATE = 3;

// a safety net for the drain phase, in case a stream never settles
const MAX_DRAIN_STEPS = 1000;

// a safety net for settling a step, in case zero-delay timeouts keep
// rescheduling one another
const MAX_SETTLE_ROUNDS = 100;

// how likely the runner picks each kind of step
const WEIGHT = {
  operation: 2,
  resolve: 3,
  tick: 2,
};

// Most poll requests come back before the next tick: each pending poll
// request scales the tick weight down by this factor
const TICK_DECAY_PER_PENDING_POLL = 0.3;

/**
 * Runs a workflow through a pseudo-random procedure, reproducible by its
 * seed. Each step either:
 *
 * - performs the next user operation of the scenario,
 * - resolves a pending API request (held by the lorem plugin in deferred
 *   mode), or
 * - ticks the virtual clock, firing the polls of the answer streams.
 *
 * Between steps, the runner lets the SDK settle, and records the data events
 * the step produced.
 *
 * The run is limited by the number of user operations, rolled up front
 * (resolves and ticks don't count). Once they are all done, the run drains:
 * it resolves and ticks until no request is pending and no poll is left.
 *
 * A scenario is `{ name, watch(workflow), options(context), describe(options), setup(context), operations(context), checks }`:
 * - `watch()` tells the workflows whose data events to record (all of them
 *   if absent). The runner subscribes to every workflow as it is created —
 *   before its construction commit — and asks at each data event, by which
 *   time the workflow is fully constructed;
 * - `options()` rolls the options of the run, e.g. how the workflows are
 *   configured, off a pseudo-random stream of its own (`{ prng, inputs }`):
 *   a plain object, kept as `context.options` (and `runner.options`) for
 *   the setup, the operations and the checks to go by;
 * - `describe()` tells the special configurations the options stand for,
 *   one line each (e.g. `autoQuery()`), none for the default configuration:
 *   `runner.configurations`, for the page and the CLI to list;
 * - `setup()` creates the initial workflows, configured by the options. It
 *   may return what the page load does, `{ name, label }`, like a user
 *   operation (e.g. a query off the URL): the label shows in the setup
 *   step, and the checks of the step get it as their `operation`;
 * - `operations()` returns an iterable of user operations, `{ name, run() }`,
 *   `name` telling which operation it is (for the checks to go by), run()
 *   performing it and returning a label of what it did. The runner
 *   pulls the next one only when it is time for an operation, so the
 *   scenario decides on it against the state as of then (a generator suits
 *   it well). An operation of undefined means nothing can be done at the
 *   moment: the runner does something else instead.
 * - `checks` are the assertions run at the end of every step, `{ name,
 *   run({ events, operation, context }) }`, `events` being the events of
 *   the step (see below: a data event carries its `action` and `request`,
 *   so a request is told off its loading commit), and
 *   `operation` the user operation the step performed (what setup()
 *   returned for the setup step, undefined for a resolve or a tick); run() returns the messages of what failed (none if
 *   all is well).
 *
 * The step's `events` are the data events of the watched workflows (`_event:
 * 'data'`, with `diff`: the changes from the workflow's previous data, by
 * identity — see diff.js), with the creation and destruction of every workflow in between
 * (`_event: 'create'` / `'destroy'`), in the order they occurred.
 *
 * Events: `step` ({ index, phase, type, label, events, pending, timers, errors, failures }),
 * `failures` being the failed checks of the step (`{ check, message }`),
 * `phase` being `setup`, `run` or `drain`.
 */
export class PrngRunner {

  constructor(MisoClient, scenario, { seed, operations = DEFAULT_OPERATIONS } = {}) {
    this._MisoClient = MisoClient;
    this._scenario = scenario;
    this._lorem = lorem({ seed });
    this._prng = this._lorem.prng;
    // independent streams: the step picks, the API content, the user inputs
    this._apiSeed = this._prng.seed();
    this._inputs = lorem({ seed: this._prng.seed() });
    this._operationCount = Array.isArray(operations) ? this._prng.randomInt(...operations) : operations;
    // the options of the run, rolled off a stream of their own as well, so a
    // scenario rolling more of them leaves the steps of a seed as they are
    const optionsPrng = lorem({ seed: this._prng.seed() }).prng;
    this._options = Object.freeze((scenario.options && scenario.options({ prng: optionsPrng, inputs: this._inputs })) || {});
    this._pollKeys = new Set(); // keys of the requests fired by ticks
    this._lastData = new WeakMap(); // workflow -> the data it last committed
    this._labels = new Map(); // workflow -> label
    this._steps = [];
    this._events = new EventEmitter({ target: this });
  }

  get seed() {
    return this._lorem.seed;
  }

  // the number of user operations the run performs
  get operationCount() {
    return this._operationCount;
  }

  // the options the scenario rolled for the run
  get options() {
    return this._options;
  }

  // the special configurations the options stand for, one line each (none
  // for the default configuration)
  get configurations() {
    const { describe } = this._scenario;
    return (describe && describe.call(this._scenario, this._options)) || [];
  }

  get steps() {
    return this._steps;
  }

  get client() {
    return this._client;
  }

  get _clock() {
    return this._MisoClient.testable.clock;
  }

  async run() {
    this._init();
    // step 0: the setup, e.g. the construction commits
    this._begin();
    const pageLoad = this._scenario.setup(this._context) || undefined;
    await this._settle();
    const label = `setup (${this._scenario.name})${pageLoad && pageLoad.label ? `: ${pageLoad.label}` : ''}`;
    this._end({ phase: 'setup', type: 'setup', label, operation: pageLoad });

    // run: user operations, interleaved with resolves and ticks
    const operations = this._scenario.operations(this._context)[Symbol.iterator]();
    for (let count = 0; count < this._operationCount;) {
      const type = await this._step('run', operations);
      if (!type) {
        throw new Error(`Stuck after ${count} operation(s): no operation available, nothing pending`);
      }
      if (type === 'operation') {
        count++;
      }
    }

    // drain: resolves and ticks only, until nothing is left
    for (let i = 0; i < MAX_DRAIN_STEPS; i++) {
      if (!await this._step('drain')) {
        return;
      }
    }
    throw new Error(`Not drained after ${MAX_DRAIN_STEPS} steps`);
  }

  // Picks a kind of step and performs it, returning its type, or undefined
  // if there was nothing to do. A user operation is pulled off the iterator
  // only once picked; if the scenario has none at the moment, the pick falls
  // back to the other kinds.
  async _step(phase, operations) {
    let kinds = this._systemSteps();
    if (operations) {
      kinds = [{ type: 'operation', weight: WEIGHT.operation }, ...kinds];
    }
    while (kinds.length) {
      const kind = pickWeighted(this._prng, kinds);
      let run = kind.run;
      let operation;
      if (kind.type === 'operation') {
        const next = operations.next();
        operation = next.value;
        if (next.done || !operation) {
          kinds = kinds.filter(k => k !== kind);
          continue;
        }
        run = () => operation.run();
      }
      const requestCount = this._MisoClient.lorem.requests.length;
      this._begin();
      const label = run();
      await this._settle();
      if (kind.type === 'tick') {
        // the requests a tick sets off are polls
        for (const { key } of this._MisoClient.lorem.requests.slice(requestCount)) {
          this._pollKeys.add(key);
        }
      }
      this._end({ phase, type: kind.type, label, operation });
      return kind.type;
    }
    return undefined;
  }

  // setup //
  _init() {
    const MisoClient = this._MisoClient;
    MisoClient.plugins.use(LoremPlugin, { deferred: true, seed: this._apiSeed, speedRate: SPEED_RATE });
    MisoClient.plugins.use(TestablePlugin, {});
    const client = this._client = new MisoClient('...');
    client.workflows.on && client.workflows.on('error', event => this._onError(event));
    // the lifecycle of every workflow, subworkflows included, and the data
    // events of the watched ones: the `workflow` event fires before the
    // construction commit (the session reset), so it is captured too
    const watch = this._scenario.watch || (() => true);
    client.on('workflow', workflow => {
      this._onLifecycle(workflow, 'create');
      workflow.on('data', event => watch(workflow) && this._onData({ workflow, ...event }));
      workflow.on('destroy', () => this._onLifecycle(workflow, 'destroy'));
    });

    const runner = this;
    this._context = {
      client,
      MisoClient,
      prng: this._prng,
      inputs: this._inputs,
      options: this._options,
      page: MisoClient.testable.page,
      label(workflow) {
        return runner._label(workflow);
      },
    };
  }

  // A workflow is labeled once its construction is done, as of the end of the
  // step: the `workflow` event fires before it knows its superworkflow or its
  // place in a chain. A subworkflow is labeled by its superworkflow
  // (ask[0].autocomplete), a workflow of a chain by its index in the chain
  // (ask[2]), any other by its creation order.
  _label(workflow) {
    if (!this._labels.has(workflow)) {
      this._labels.set(workflow, this._newLabel(workflow));
    }
    return this._labels.get(workflow);
  }

  _newLabel(workflow) {
    const name = workflow._name || 'workflow';
    if (workflow._superworkflow) {
      return `${this._label(workflow._superworkflow)}.${name}`;
    }
    if ('previous' in workflow) {
      return `${name}[${chainIndex(workflow)}]`;
    }
    const count = [...this._labels.keys()].filter(w => (w._name || 'workflow') === name).length;
    return `${name}[${count}]`;
  }

  // steps //
  // resolve and tick, when there is something to resolve or tick
  _systemSteps() {
    const lorem = this._MisoClient.lorem;
    const candidates = [];
    const pending = lorem.pendingRequests;
    if (pending.length) {
      candidates.push({
        type: 'resolve',
        weight: WEIGHT.resolve,
        run: () => {
          const key = lorem.resolveAny();
          const request = pending.find(r => r.key === key);
          return `resolve ${describeRequest(request)}`;
        },
      });
    }
    if (this._clock.size) {
      const pendingPolls = pending.filter(({ key }) => this._pollKeys.has(key)).length;
      candidates.push({
        type: 'tick',
        weight: WEIGHT.tick * TICK_DECAY_PER_PENDING_POLL ** pendingPolls,
        run: () => {
          const fired = this._clock.tick();
          return `tick → ${this._clock.time}ms (${fired} poll${fired === 1 ? '' : 's'})`;
        },
      });
    }
    return candidates;
  }

  _begin() {
    this._current = { events: [], errors: [] };
  }

  // Lets the SDK settle after a step: the microtasks it set off, and the
  // tasks they may wait on — zero-delay timeouts, and in a browser the
  // reading of a response body. Each round yields one macrotask, running
  // every microtask queued so far and every timeout scheduled before it; the
  // rounds go on until one changes nothing the runner observes, with every
  // unfinished API request held by the mock API (a delivered response is
  // still on its way into the data until its request finishes).
  // A timeout chain whose intermediate hops change nothing observable would
  // end the settling early; its later effects then land in the next step.
  async _settle() {
    let fingerprint = this._fingerprint();
    for (let i = 0; i < MAX_SETTLE_ROUNDS; i++) {
      await new Promise(resolve => setTimeout(resolve));
      const previous = fingerprint;
      fingerprint = this._fingerprint();
      if (fingerprint === previous && this._MisoClient.testable.unfinishedRequests === this._MisoClient.lorem.pendingRequests.length) {
        return;
      }
    }
    throw new Error(`Not settled after ${MAX_SETTLE_ROUNDS} rounds`);
  }

  // what the runner observes of the SDK: the step's events and errors, the
  // requests, and the virtual timers
  _fingerprint() {
    const { events, errors } = this._current;
    const lorem = this._MisoClient.lorem;
    return [events.length, errors.length, lorem.requests.length, lorem.pendingRequests.length, this._clock.size].join();
  }

  _end({ phase, type, label, operation }) {
    let { events, errors } = this._current;
    this._current = undefined;
    events = events.map(event => ({ ...event, workflow: this._label(event.workflow) }));
    errors = errors.map(error => ({ ...error, workflow: error.workflow && this._label(error.workflow) }));
    const step = Object.freeze({
      index: this._steps.length,
      phase,
      type,
      label,
      events,
      errors,
      pending: this._MisoClient.lorem.pendingRequests,
      timers: this._clock.size,
      failures: this._check(events, operation),
    });
    this._steps.push(step);
    this._events.emit('step', step);
  }

  // runs the scenario's checks on what the step did: its events, by the
  // user operation it performed (if any)
  _check(events, operation) {
    const failures = [];
    for (const check of this._scenario.checks || []) {
      for (const message of check.run({ events, operation, context: this._context }) || []) {
        failures.push({ check: check.name, message });
      }
    }
    return failures;
  }

  _onData({ workflow, ...event }) {
    // the committed data object itself (the event spreads it), diffed
    // against the previous commit by identity
    const data = workflow.states.data;
    const changes = diff(this._lastData.get(workflow) || {}, data, { atomic: ['session'] });
    this._lastData.set(workflow, data);
    // events out of a step (none expected) are put into the next one
    const current = this._current || (this._current = { events: [], errors: [] });
    current.events.push({ workflow, ...event, diff: changes });
  }

  // recorded among the data events, as `{ workflow, _event: 'create' | 'destroy' }`
  _onLifecycle(workflow, name) {
    const current = this._current || (this._current = { events: [], errors: [] });
    current.events.push({ workflow, _event: name });
  }

  _onError({ workflow, error }) {
    const current = this._current || (this._current = { events: [], errors: [] });
    current.errors.push({ workflow, error });
  }

}

// the index of a workflow in its chain, the first one being 0
function chainIndex(workflow) {
  let index = 0;
  for (let w = workflow.previous; w; w = w.previous) {
    index++;
  }
  return index;
}
