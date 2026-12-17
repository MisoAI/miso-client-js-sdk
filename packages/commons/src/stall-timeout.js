import { DEFAULT_TIMER } from './timer.js';

export default class StallTimeoutAbortController {

  constructor(timeout, { timer = DEFAULT_TIMER } = {}) {
    this._ac = new AbortController();
    this._timeout = timeout;
    this._timer = timer;
    this.touch();
  }

  clear() {
    if (this._timeoutId !== undefined) {
      this._timer.clearTimeout(this._timeoutId);
      this._timeoutId = undefined;
    }
  }

  touch() {
    this.clear();
    this._timeoutId = this._timer.setTimeout(() => this.abort(), this._timeout);
  }

  get signal() {
    return this._ac.signal;
  }

  abort(reason) {
    this.clear();
    this._ac.abort(reason || new Error(`Stall timeout: data stay unchanged for ${this._timeout / 1000} seconds.`));
  }

}
