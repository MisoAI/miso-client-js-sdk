import { asArray, trimObj, snakeToLowerCamel } from '@miso.ai/commons';
import { PERFORMANCE_EVENT_TYPES, DIRECT_TRACKING_EVENT_TYPES, TRACKING_STATUS, validateEventType } from '../constants.js';
import { defaultItemKey } from '../util/trackers.js';
import * as fields from './fields.js';
import States from './tracker-states.js';

// a dummy item array for manipulating deduplication
const ITEMLESS_DUMMY_ITEMS = [Symbol('itemless')];

export default class Tracker {

  constructor({ hub, role, options }) {
    this._hub = hub;
    this._role = role;
    this._options = options;

    this._states = new States(this._getSessionId(), item => this.getItemKey(item));
  }

  get options() {
    return typeof this._options === 'function' ? this._options() : this._options;
  }

  getItemKey(item) {
    const { itemKey } = this.options || {};
    return (typeof itemKey === 'function' ? itemKey : defaultItemKey)(item);
  }

  getState(item) {
    return this._states.getFullState(item);
  }

  _trigger(type, items, meta) {
    validateEventType(type);

    const { options } = this;
    if (!options || options.active === false) {
      return;
    }

    this._syncSession();

    const { deduplicated = true, itemless = false } = options;

    if (deduplicated) {
      if (itemless) {
        items = ITEMLESS_DUMMY_ITEMS;
      }
      items = this._states.untriggered(asArray(items), type);
      if (items.length === 0) {
        return;
      }
      this._states.set(items, type, TRACKING_STATUS.TRIGGERED);
    }

    this._sendToHub({
      type,
      items: itemless ? undefined : items,
      ...meta,
    });
  }

  // the event carries the miso_id of the view it happened on: the workflow
  // handling it may not own the view (a subworkflow forwards its tracker
  // events to its superworkflow)
  _sendToHub(args) {
    this._hub.trigger(fields.tracker(), Object.freeze(trimObj({ role: this._role, miso_id: this._getMisoId(), ...args })));
  }

  _syncSession() {
    const sessionId = this._getSessionId();
    if (!sessionId) {
      return;
    }
    if (!this._states || sessionId !== this._states.sessionId) {
      this._states = new States(sessionId, item => this.getItemKey(item));
    }
  }

  _getSessionId() {
    const { session } = this._getViewState() || {};
    return session && session.uuid;
  }

  _getMisoId() {
    const state = this._getViewState();
    return (state && state.data && state.data.miso_id) || undefined;
  }

  _getViewState() {
    return this._hub.states[fields.view(this._role)];
  }

}

for (const type of PERFORMANCE_EVENT_TYPES) {
  Tracker.prototype[snakeToLowerCamel(type)] = function(items, meta) {
    this._trigger(type, items, meta);
  };
}

for (const type of DIRECT_TRACKING_EVENT_TYPES) {
  Tracker.prototype[snakeToLowerCamel(type)] = function(args) {
    this._syncSession();
    this._sendToHub({ ...args, type });
  };
}
