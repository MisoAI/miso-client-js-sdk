/** @module workflow */

import Workflow from './base.js';
import { fields } from '../actor/index.js';
import { ROLE, VIEW_EVENT } from '../constants.js';
import { mergeRolesOptions } from './options/index.js';

const ROLES_OPTIONS = mergeRolesOptions(Workflow.ROLES_OPTIONS, {
  members: [ROLE.TITLE, ROLE.RENAME, ROLE.DELETE, ROLE.SUBSCRIPTION, ROLE.FAVORITE],
  mappings: {
    // the roles map into the thread record: the title text and the
    // subscription checkbox's checked state. Rename, delete and favorite
    // take the whole record: their layouts derive the dialog text from its
    // title (the star its checked state from its favorite flag) and the
    // disabled state from its thread id's absence (a thread being created
    // is not addressable until resolved)
    [ROLE.TITLE]: 'title',
    [ROLE.RENAME]: data => data.value,
    [ROLE.DELETE]: data => data.value,
    [ROLE.SUBSCRIPTION]: 'subscribed',
    [ROLE.FAVORITE]: data => data.value,
  },
});

// One thread item of the thread list: the item subworkflow behind a
// <miso-thread-item> element, keyed by its thread id and managed by the ThreadItems
// context (client.workflows.threadItems).
//
// A thread item never delivers data of its own: its data actor is off (the
// construction-time active flag) and the
// history workflow propagates its record in through updateData() on every
// data commit — only when the record actually changed, so an update to one
// thread re-renders that item's roles alone. Being a workflow of its own
// gives each item its roles and layouts (title, rename, delete,
// subscription — the generic text/button/checkbox layouts), so the item
// presentation decomposes into role elements like the conversation panel's.
//
// The item is presentation only: its view events delegate to the
// superworkflow's id-based operations (history.rename/delete/subscribe),
// whose requests fire on the history workflow's hub — the events go out as
// `thread` hub events on both panels' hubs and come back here down the
// propagation path.

/**
 * The workflow of one thread in the thread list, behind a
 * `<miso-thread-item>` element. Get one from
 * `client.workflows.threadItems`.
 *
 * It shares the options of the history workflow, so configure
 * `client.workflows.history` to customize thread items. Its data comes from
 * the history workflow, and operations on it (rename, delete, ...) go
 * through the history workflow as well.
 *
 * @extends module:workflow~Workflow
 */
class ThreadItem extends Workflow {

  constructor(context, { threadId, placeholderId, superworkflow } = {}) {
    super({
      name: 'thread-item',
      context,
      // the item shares the history workflow's options and defaults, like
      // the hybrid search's answer section: the thread item roles are
      // seeded under 'history', and configuring the history workflow
      // covers its items
      options: superworkflow._options,
      defaults: superworkflow._defaults,
      roles: ROLES_OPTIONS,
      // a thread item never delivers data of its own: the history workflow
      // propagates its record in, so the data actor has nothing to do
      extraOptions: { api: { active: false } },
      threadId,
      placeholderId,
      superworkflow,
    });
  }

  _initProperties(args) {
    super._initProperties(args);
    this._threadId = args.threadId;
    this._placeholderId = args.placeholderId;
  }

  _initSubscriptions(args) {
    super._initSubscriptions(args);
    this._unsubscribes = [
      ...this._unsubscribes,
      this._views.on(ROLE.RENAME, VIEW_EVENT.SUBMIT, event => this._onViewRenameSubmit(event)),
      this._views.on(ROLE.DELETE, VIEW_EVENT.SUBMIT, () => this._onViewDeleteSubmit()),
      this._views.on(ROLE.SUBSCRIPTION, VIEW_EVENT.CHANGE, event => this._onViewSubscriptionChange(event)),
      this._views.on(ROLE.FAVORITE, VIEW_EVENT.CHANGE, event => this._onViewFavoriteChange(event)),
    ];
  }

  // properties //
  /**
   * The thread ID. Absent for a thread still being created.
   *
   * @type {string|undefined}
   */
  get threadId() {
    return this._threadId;
  }

  /**
   * The thread record.
   *
   * @type {Object|undefined}
   */
  get thread() {
    const data = this._hub.states[fields.data()];
    return data && data.value;
  }

  // a workflow created for a thread being created has no thread id yet: it
  // adopts the id when the placeholder settles, registering at the context so
  // lookups by thread id find it from then on
  _writeThreadId(threadId) {
    if (this._threadId || !threadId) {
      return;
    }
    this._threadId = threadId;
    this._context._byTid.set(threadId, this);
  }

  // interactions //
  // tracker events forward to the superworkflow, stamped with this
  // workflow's data: the history workflow translates them into
  // interactions, its processors working off the item's record
  _onTracker(args) {
    const workflow = this;
    const data = this._hub.states[fields.data()];
    this._superworkflow._onTracker({ ...args, data, workflow });
  }

  // view actions //
  // delegated to the superworkflow's id-based operations; a thread being
  // created has no server identity to operate on — the thread id guards
  // (re-guarded there) keep its placeholder from ever addressing the API
  _onViewRenameSubmit({ value }) {
    const { threadId, _superworkflow: history } = this;
    threadId && value && history && history.rename(threadId, value);
  }

  _onViewDeleteSubmit() {
    const { threadId, _superworkflow: history } = this;
    threadId && history && history.delete(threadId);
  }

  _onViewSubscriptionChange({ checked }) {
    const { threadId, _superworkflow: history } = this;
    if (!threadId || !history) {
      return;
    }
    checked ? history.subscribe(threadId) : history.unsubscribe(threadId);
  }

  _onViewFavoriteChange({ checked }) {
    const { threadId, _superworkflow: history } = this;
    threadId && history && history.favorite(threadId, checked);
  }

  // destroy //
  _destroy(options) {
    const { _threadId: threadId, _placeholderId: placeholderId } = this;
    threadId && this._context._byTid.delete(threadId);
    placeholderId && this._context._byPlaceholderId.delete(placeholderId);
    super._destroy(options);
  }

}

export default ThreadItem;
