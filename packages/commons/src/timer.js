// The real timer. Polling and the stall timeout take a `timer` option of the
// same shape ({ setInterval, clearInterval, setTimeout, clearTimeout }) to
// run on another clock, e.g. a virtual one driven by a test.
export const DEFAULT_TIMER = Object.freeze({
  setInterval: (fn, interval) => setInterval(fn, interval),
  clearInterval: id => clearInterval(id),
  setTimeout: (fn, timeout) => setTimeout(fn, timeout),
  clearTimeout: id => clearTimeout(id),
});
