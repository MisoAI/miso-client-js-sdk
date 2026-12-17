import { test } from 'uvu';
import * as assert from 'uvu/assert';

import StallTimeoutAbortController from '../src/stall-timeout.js';

// a manual timer: timeouts fire only on fire()
function manualTimer() {
  const timeouts = new Map();
  let nextId = 1;
  return {
    timeouts,
    setTimeout: (fn, timeout) => (timeouts.set(nextId, { fn, timeout }), nextId++),
    clearTimeout: id => timeouts.delete(id),
    fire: () => [...timeouts.values()].forEach(({ fn }) => fn()),
  };
}

test('stall timeout: runs on the given timer', () => {
  const timer = manualTimer();
  const stac = new StallTimeoutAbortController(5000, { timer });
  assert.equal([...timer.timeouts.values()].map(t => t.timeout), [5000]);
  assert.not.ok(stac.signal.aborted);
  timer.fire();
  assert.ok(stac.signal.aborted);
  assert.equal(timer.timeouts.size, 0);
});

test('stall timeout: touch and clear rearm and disarm on the given timer', () => {
  const timer = manualTimer();
  const stac = new StallTimeoutAbortController(5000, { timer });
  stac.touch();
  assert.equal(timer.timeouts.size, 1);
  stac.clear();
  assert.equal(timer.timeouts.size, 0);
  assert.not.ok(stac.signal.aborted);
});

test.run();
