import { isNullLike } from './objects.js';
import ValueBuffer from './value-buffer.js';

// `timer` swaps the interval timer ({ setInterval, clearInterval }), e.g. for a
// virtual clock driven by a test, so the polls fire on its ticks instead
export function polling(fetch, { interval = 1000, errorLimit = 10, immediate = false, onError, onResponse, signal, timer = DEFAULT_TIMER } = {}) {
  const buffer = new ValueBuffer();
  if (signal && signal.aborted) {
    // already aborted -> an ended, empty stream. (Not a bare array, which is
    // not async-iterable.)
    buffer.abort(signal.reason);
    return buffer;
  }
  let consecutiveErrorCount = 0, intervalId, done = false, currResRevision;
  function clear() {
    intervalId && timer.clearInterval(intervalId);
    done = true;
  }
  async function tick() {
    let response, finished, revision;
    try {
      [response, finished, revision] = await fetch(signal ? { signal } : {});
      if (done || (!isNullLike(currResRevision) && revision <= currResRevision)) {
        return; // discard outdated response
      }
      if (!isNullLike(revision)) {
        currResRevision = revision;
      }
      onResponse && onResponse(response, finished, revision);
      consecutiveErrorCount = 0;
    } catch(error) {
      onError && onError(error);
      consecutiveErrorCount++;
      if (consecutiveErrorCount > errorLimit) {
        clear();
        buffer.error(error);
      }
      return;
    }
    buffer.update(response, finished);
    if (finished) {
      clear();
    }
  }
  intervalId = timer.setInterval(tick, interval);
  if (immediate) {
    // fire the first fetch right away, not one interval in
    tick();
  }

  if (signal && signal.addEventListener) {
    signal.addEventListener('abort', () => {
      clear();
      buffer.abort(signal.reason);
    });
  }

  return buffer;
}

const DEFAULT_TIMER = {
  setInterval: (fn, interval) => setInterval(fn, interval),
  clearInterval: id => clearInterval(id),
};
