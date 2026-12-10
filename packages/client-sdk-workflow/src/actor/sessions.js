import { uuidv4 } from '@miso.ai/commons';
import * as fields from './fields.js';

// the session's mutable state, kept off the frozen session object: a session
// is minted by one workflow's SessionMaker only, so the context is per workflow
// as well, and a new session drops it
const contexts = new WeakMap();

export function getSessionContext(session) {
  let context = contexts.get(session);
  if (!context) {
    contexts.set(session, context = {});
  }
  return context;
}

export default class SessionMaker {

  constructor(hub) {
    this._hub = hub;
    this._sessionIndex = 0;
  }

  restart() {
    const session = Object.freeze({
      uuid: uuidv4(),
      index: this._sessionIndex++,
      startAt: Date.now(),
    });
    this._hub.update(fields.session(), session);
  }

}
