import { isInBrowser } from '@miso.ai/commons';
import { lorem } from '@miso.ai/lorem';
import buildApi from '@miso.ai/doggoganger/src/api.js';
import fetch from '@miso.ai/doggoganger/src/fetch.js';
import { delay, rollLatency } from '@miso.ai/doggoganger/src/utils.js';

const PLUGIN_ID = 'std:lorem';

export default class LoremPlugin {

  static get id() {
    return PLUGIN_ID;
  }

  constructor() {
    this._lorem = lorem();
    this._api = buildApi();
    this._requests = [];
  }

  /**
   * `latency` adds a mock request latency to every api call, in the manner
   * of the doggoganger server's latency middleware: a number of milliseconds
   * (e.g. 500), or `{ min, max }` for a randomized roll.
   *
   * `deferred: true` holds every response until it is resolved through
   * `MisoClient.lorem` (`resolve(key)`, `resolveAny()`), each request keyed
   * by its own issue order, so a test fully controls the order responses
   * arrive in. `seed` also seeds the pick of `resolveAny()`.
   */
  config({ seed, latency, ...options } = {}) {
    this._lorem = lorem({ seed });
    this._latency = latency;
    this._api = buildApi({ seed, ...options });
    this._requests = [];
  }

  get api() {
    return this._api;
  }

  install(MisoClient, { setCustomFetch, setCustomSendBeacon }) {
    this._bypassApiKeyCheck(MisoClient);
    MisoClient.lorem = new Lorem(this);
    setCustomFetch(this._fetch.bind(this));
    setCustomSendBeacon(this._sendBeacon.bind(this));
    if (isInBrowser) {
      interceptDummyLinkClick();
    }
  }

  _bypassApiKeyCheck(MisoClient) {
    const _normalizeOptions = MisoClient.prototype._normalizeOptions;
    MisoClient.prototype._normalizeOptions = function(options) {
      if (typeof options === 'string') {
        options = {};
      }
      return _normalizeOptions.call(this, { ...options, apiKey: 'lorem' });
    };
  }

  async _fetch(url, options) {
    // the seed is captured before the delay, so the generated content stays
    // tied to the request order, not the completion order
    const seed = this._lorem.prng.seed();
    const latency = this._latency;
    if (latency) {
      await delay(typeof latency === 'number' ? latency : rollLatency(latency.min || 0, latency.max || 0));
    }
    // deferred: the response is held under a key of its own, the request
    // listed for the holder to resolve
    const key = this._api.deferred ? this._holdRequest(url, options) : undefined;
    return fetch(this._api, url, { seed, key, ...options });
  }

  _holdRequest(url, { method = 'GET', body } = {}) {
    const key = `${this._requests.length + 1}`;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (_) {}
    }
    this._requests.push(Object.freeze({ key, method: method.toUpperCase(), url, body }));
    return key;
  }

  get _pendingRequests() {
    return this._requests.filter(({ key }) => !this._api.exhausted(key));
  }

  _sendBeacon(/*url, data*/) {
    return true;
  }

}

class Lorem {

  constructor(plugin) {
    this._plugin = plugin;
  }

  get api() {
    return this._plugin.api;
  }

  // deferred mode //
  /**
   * Every request made so far, in issue order: `{ key, method, url, body }`.
   */
  get requests() {
    return [...this._plugin._requests];
  }

  /**
   * The requests whose responses are still held.
   */
  get pendingRequests() {
    return this._plugin._pendingRequests;
  }

  /**
   * Deliver the held response of the request by its key. Returns false if
   * there was nothing left to deliver.
   */
  resolve(key) {
    return this.api.advance(key);
  }

  /**
   * Deliver one of the held responses, picked the way a real server would
   * answer: mostly in request order, with an occasional slow one. Returns
   * the key of the delivered response, or undefined if nothing was held.
   */
  resolveAny() {
    return this.api.advanceAny();
  }

}

/**
 * [browser only]
 */
function interceptDummyLinkClick() {
  document.addEventListener('click', (e) => {
    if (e.isDefaultPrevented) {
      return;
    }
    const a = e.target.closest('a');
    if (!a) {
      return;
    }
    try {
      const url = new URL(a.href);
      if (url.host !== 'dummy.miso.ai') {
        return;
      }
    } catch (err) {
      return;
    }
    e.preventDefault();
    window.alert(`[Click] ${a.href}`);
  });
}
