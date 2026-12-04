import * as fields from './fields.js';
import { ROLE, ACTION, EVENT_TYPE } from '../constants.js';

// Tracks the user's feedback on the answer: the feedback lives in the data
// layer (the feedback role's root-level `feedback`), so an edit is a role
// write committed to the data field, and the tracking event goes out off
// that commit, along with the workflow's feedback event — data stated
// otherwise (a response, a new session's reset)
// is not the user's doing, and is not tracked.
export default class FeedbackActor {

  constructor(hub) {
    this._hub = hub;
    this._unsubscribes = [
      hub.on(fields.data(), (data, { action } = {}) => this._onData(data, action)),
    ];
  }

  _onData(data, action) {
    if (!action || action.name !== ACTION.WRITE || action.role !== ROLE.FEEDBACK) {
      return;
    }
    const { feedback } = data;
    // the workflow's feedback event, in its legacy shape, for backward
    // compatibility
    this._hub.trigger(fields.feedback(), feedback ? { value: feedback } : { unselected: true });
    this._hub.trigger(fields.tracker(), {
      type: EVENT_TYPE.FEEDBACK,
      result_type: 'answer',
      value: feedback || 'unselected',
    });
  }

  _destroy() {
    for (const unsubscribe of this._unsubscribes) {
      unsubscribe();
    }
    this._unsubscribes = [];
  }

}
