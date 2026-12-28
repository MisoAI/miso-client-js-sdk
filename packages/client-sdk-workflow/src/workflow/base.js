/** @module workflow */

import { Component, isNullLike, trimObj, mergeShallow, mergeInteractions } from '@miso.ai/commons';
import { Hub, SessionMaker, DataActor, ViewsActor, InteractionsActor, TrackersActor, proxyTrackers, fields } from '../actor/index.js';
import { getSessionContext } from '../actor/sessions.js';
import * as sources from '../source.js';
import { STATUS, ROLE, ACTION, VIEW_EVENT } from '../constants.js';
import { WorkflowOptions, mergeApiOptions, makeConfigurable, getRoleMapping } from './options/index.js';
import {
  getRevision,
  writeDataStatus,
  buildBaseInteraction,
  writeSessionInfoToInteraction,
  writeMetadataToInteraction,
  buildMetadataFromRequest,
  writeMetadataToData,
  mergeValue,
  mergeMetadata,
  writeAffiliationInfoToInteraction,
} from './processors.js';

const ROLES_OPTIONS = Object.freeze({
  members: [ROLE.CONTAINER, ROLE.ERROR],
  mappings: {
    [ROLE.ERROR]: data => data.error,
  },
});

/**
 * The base class of all workflows. A workflow runs a feature, such as Ask or
 * Search: it calls the Miso API, renders the data to the elements bound to
 * it, and tracks the interactions on them. Get workflows from
 * `client.workflows`.
 *
 * Each query or load starts a new session, which replaces the data of the
 * previous one.
 *
 * Lifecycle events are emitted at most once per session: `loading`,
 * `ready`, `done`, `error`, `finally` (after `done` or `error`), and
 * `interrupt` (when a new session starts before the current one is done).
 *
 * @extends Component
 * @mixes module:workflow~Configurable
 * @example
 * const workflow = client.workflows.ask;
 * workflow.on('done', () => console.log('answered'));
 */
class Workflow extends Component {

  constructor(args) {
    super(args.name || 'workflow', args.plugin);

    let { context, plugin, client, defaults, options, extraOptions } = args;
    this._context = context;
    this._plugin = plugin = plugin || context._plugin;
    this._client = client = client || context._client;
    args = Object.freeze({ ...args, plugin, client });

    this._name = args.name;
    this._roles = args.roles;

    // read defaults from the workflow plugin, unless given explicitly (autocomplete, hybrid-search/answer)
    this._defaults = defaults = defaults !== undefined ? defaults : getDefaultsFromPlugin(plugin, this._name);
    this._options = options || new WorkflowOptions(context && context._options, defaults);
    this._extraOptions = extraOptions || {};
    this._hub = new Hub({
      onUpdate: event => this._onHubUpdate(event),
      onEmit: event => this._onHubEmit(event),
    });
    this._pluginContext = {
      processInteractionPasses: [],
    };

    client.workflows && client.workflows._addWorkflow(this);
    client._events.emit('workflow', this);

    this._initProperties(args);
    this._initActors(args);
    this._initSubscriptions(args);
    this._initSession(args);
  }

  _initProperties({ superworkflow }) {
    // the workflow this one is a part of (hybrid search's answer section,
    // the conversation panel's messages), when it acts as a subworkflow
    this._superworkflow = superworkflow;
  }

  _initActors({ roles }) {
    const hub = this._hub;
    const client = this._client;
    const options = this._options;
    const layouts = this._plugin.layouts;

    this._sessions = new SessionMaker(hub);
    this._trackers = new TrackersActor(hub, { roles, options });
    this._proxyTrackers = proxyTrackers(this._trackers);
    this._data = new DataActor(hub, { source: sources.api(client), options, workflow: this, ...this._extraOptions.api });
    this._views = new ViewsActor(hub, { layouts, roles, options, workflow: this });
    this._interactions = new InteractionsActor(hub, { client, options });
  }

  _initSubscriptions({ roles }) {
    this._unsubscribes = [
      this._hub.on(fields.response(), response => this._onResponse(response)),
      this._hub.on(fields.tracker(), args => this._onTracker(args)),
      this._hub.on('*', (state, meta) => this._emitAsWorkflowEvent(state, meta)),
    ];
    if (roles.main) {
      this._unsubscribes.push(this._hub.on(fields.view(roles.main), state => this._onMainViewUpdate(state)));
    }
    // a writable role's edits (its mapping's write): the layout emits the
    // requested value as a change view event, and it goes down the data path
    for (const role of roles.members || []) {
      if (getRoleMapping(roles, role).write) {
        this._unsubscribes.push(this._views.on(role, VIEW_EVENT.CHANGE, event => this._writeRoleData(role, event)));
      }
    }
  }

  _initSession() {
    this.restart();
  }

  // hub //
  _onHubUpdate(event) {
    this._runCallbacks(this._client.meta.parent._hubUpdateCallbacks, event);
  }

  _onHubEmit(event) {
    this._runCallbacks(this._client.meta.parent._hubEmitCallbacks, event);
  }

  // the input of a data update (its action and request) is not kept in the
  // data layer, but rides the data event, as the hub update's options
  _emitAsWorkflowEvent(state, { type: _action, name, silent, ...input }) {
    if (!silent) {
      this._emit(name, { _action, ...input, ...state }); // TODO: move _action into meta
    }
  }

  // properties //
  /**
   * The UUID of the current session.
   *
   * @type {string|undefined}
   * @private
   */
  get uuid() {
    // TODO: review this
    return this.session && this.session.uuid;
  }

  /**
   * The current session.
   *
   * @type {Object}
   * @private
   */
  get session() {
    return this._hub.states[fields.session()];
  }

  /**
   * The current states of the workflow, by field name, such as `data`. For
   * debugging.
   *
   * @type {Object}
   */
  get states() {
    return this._hub.states;
  }

  /**
   * The status of the data: `initial`, `loading`, `ready`, or `erroneous`.
   *
   * @type {string|undefined}
   */
  get status() {
    const data = this._hub.states[fields.data()];
    return data && data.status;
  }

  /**
   * The views of the workflow: the elements bound to it, by role.
   *
   * @type {Object}
   */
  get views() {
    return this._views.interface;
  }

  // lifecycle //
  /**
   * Start a new session, discarding the data of the current one, along with
   * any API call in progress.
   *
   * @returns {this}
   */
  restart({ type } = {}) {
    // type: the type of the request the session starts for, if known (see
    // SearchBasedWorkflow), told by the reset action
    this._emitInterruptEventIfNecessary();
    this._sessions.restart();
    // the session-reset commit clears the previous session's data, ordered
    // by the call stack — it always lands before anything the caller
    // commits for the new session, even when the restart happens inside a
    // hub dispatch (e.g. a thread-deleted event resetting the panel), where
    // a subscription to the session field would have its dispatch queued
    // past those commits
    this.updateData({ session: this.session, action: trimObj({ name: ACTION.RESET, type }) });
    return this;
  }

  // restart, unless the current session is still untouched (status initial:
  // nothing requested nor committed in it yet), so a fresh workflow's first
  // query reuses the session created at construction instead of resetting
  // twice
  _restartIfNecessary(...args) {
    if (this.status !== STATUS.INITIAL) {
      this.restart(...args);
    }
    return this;
  }

  _emitInterruptEventIfNecessary() {
    const { main } = this._roles;
    if (!main) {
      return;
    }
    const state = this._hub.states[fields.view(main)] || {};
    if (state.session && state.status === STATUS.LOADING) {
      // it's interrupted by a new question
      this._emitLifecycleEvent('interrupt', state);
      this._emitLifecycleEvent('finally', state);
    }
  }

  _onMainViewUpdate(state) {
    const { status } = state;
    const done = status === STATUS.READY;
    const erroneous = status === STATUS.ERRONEOUS;
    const eventName = erroneous ? 'error' : status;
    this._emitLifecycleEvent(eventName, state);
    if (done) {
      this._emitLifecycleEvent('done', state);
    }
    if (done || erroneous) {
      this._emitLifecycleEvent('finally', state);
    }
  }

  _shallEmitLifecycleEvent(name, { session }) {
    const context = getSessionContext(session);
    const events = context.lifecycleEvents || (context.lifecycleEvents = new Set());
    const emitted = events.has(name);
    events.add(name);
    return !emitted;
  }

  _emitLifecycleEvent(name, event) {
    if (!this._shallEmitLifecycleEvent(name, event)) {
      return;
    }
    this._emit(name, event);
  }

  // request //
  _request(options = {}) {
    this._writeRequestTimeToSession(Date.now(), options);
    const { session } = this;
    // the request object stays as is from here to its responses: frozen,
    // and carried alongside the session — { session, request }, the shape
    // updateData() takes — rather than merged with it
    const request = Object.freeze(mergeApiOptions(this._options.resolved.api, options));
    this.updateData({ session, request, action: { name: ACTION.REQUEST } });
    this._hub.update(fields.request(), { session, request });
  }

  _writeRequestTimeToSession(timestamp, options) {
    getSessionContext(this.session).requestAt = timestamp;
  }

  // data //
  // the response subscription hook: a workflow whose requests include
  // non-data ones (e.g. the chat-history thread operations) overrides this
  // to know when not to call updateData()
  _onResponse(response) {
    this.updateData({ ...response, action: { name: ACTION.RESPONSE } });
  }

  /**
   * Update the workflow with data from your own source, instead of calling
   * the API. The data must carry the current session, or it is ignored.
   *
   * @param {Object} data
   * @param {Object} data.session - The current session, `workflow.session`.
   * @param {*} [data.value] - The data value, in the shape of the API response.
   * @param {Object} [data.error] - The error, if the data failed to load.
   * @param {Object} [data.request] - The request the data responds to, if
   *   any: the very `request` object of the `request` event. Like the action, it is meaningful to this update only: it is not
   *   kept in the committed data, but carried by the data event.
   * @param {Object} [data.action] - What produced the update, named by
   *   `action.name`: `request` for a request's loading commit, `response` for
   *   a response, or a local patch of the current data naming itself (e.g.
   *   `{ name: 'patch-thread', threadId }`). When absent, as with custom data,
   *   it is forged off the data: `request` for a request alone (no value and
   *   no error), `response` otherwise.
   * @returns {this}
   * @throws {Error} If `data` or its session is missing.
   * @example
   * workflow.updateData({ session: workflow.session, value: response });
   */
  updateData(data) {
    if (!data) {
      throw new Error(`Data is required.`);
    }
    const { session } = data;
    if (!session) {
      throw new Error(`Session is required to update data.`);
    }
    if (!this.session) {
      throw new Error(`No session is created yet. Call workflow.restart() to start a new session.`);
    }
    if (session.uuid !== this.session.uuid) {
      return; // ignore data for old session or inactive session
    }
    // custom data comes without an action: forged off the data as is
    if (!data.action) {
      data = { ...data, action: forgeAction(data) };
    }

    // compare revision to omit outdated data, if any
    const revision = getRevision(data);
    if (!isNullLike(revision)) {
      const currentRevision = getRevision(this._hub.states[fields.data()]);
      if (!isNullLike(currentRevision) && revision <= currentRevision) {
        return;
      }
    }

    this._updateData(data);

    return this;
  }

  _updateData(data) {
    const oldData = this._hub.states[fields.data()];
    // a request's loading commit is told by its action
    const loadingCommit = data.action.name === ACTION.REQUEST;
    // derivation: everything derived off the incoming data itself
    data = this._defaultProcessData(data, oldData);
    for (const process of this._options.resolved.dataProcessor) {
      data = process(data, oldData);
    }

    // the input: meaningful to this run only, so it is taken off the data
    // and not kept in the data layer (it rides the data event instead, as
    // the hub update's options)
    let input;
    [input, data] = this._extractInput(data);

    // merging into the current data
    const merged = this._mergeData(input, data, oldData);

    // bookkeeping of the pending requests, off the incoming data — whether
    // or not the merge commits anything
    this._trackPendingRequest(input, data, merged, { loadingCommit });

    if (merged === oldData) {
      return; // the merge kept the current data as is: nothing to commit
    }
    data = merged;
    this._updateDataInHub(input, data);
    this._postUpdateData(input, data, oldData);
  }

  // Write an edit of a writable role into the data layer: the role
  // mapping's write turns the value, given the current data, into a partial
  // data update, its properties stated as a whole, which goes
  // through updateData() as a write action ({ name: 'write', role, value }),
  // so it rides the data event like any other data — a role write states no
  // status, leaving it as it is (writeDataStatus). An edit in a stale
  // session is dropped by the session guard.
  _writeRoleData(role, { session = this.session, value } = {}) {
    const { write } = getRoleMapping(this._roles, role);
    const data = this._hub.states[fields.data()];
    const action = { name: ACTION.WRITE, role, value };
    this.updateData({ ...write(value, data), session, action });
  }

  // Take the input off the processed data: what the data comes in for —
  // the action or request behind it. Subclasses take more off it, for what
  // the run hands over but the data layer does not keep. Returns
  // [input, data].
  _extractInput(data) {
    const { action, request, ...rest } = data;
    return [trimObj({ action, request }), rest];
  }

  // pending requests //
  // The workflow keeps track of its pending requests itself, off the data
  // pipeline, rather than asking the data actor: with custom data (the
  // actor turned off, the integrator serving the requests through
  // updateData()), the actor knows nothing of them. A request is pending
  // from its loading commit (see _request) until a response to it settles
  // (see _isRequestSettled); the tracking is per session, so a new session
  // drops it all.

  /**
   * Whether a request of the current session matching the predicate is
   * pending: requested, and not settled by its response yet.
   *
   * @param {Function} predicate - Receives the request.
   * @returns {boolean}
   * @private
   */
  _isPending(predicate) {
    for (const request of this._getPendingRequests(this.session)) {
      if (predicate(request)) {
        return true;
      }
    }
    return false;
  }

  _getPendingRequests(session) {
    const context = getSessionContext(session);
    return context.pendingRequests || (context.pendingRequests = new Set());
  }

  _trackPendingRequest(input, data, merged, { loadingCommit = false } = {}) {
    const { request } = input;
    if (!request) {
      return;
    }
    const pendingRequests = this._getPendingRequests(data.session);
    // the loading commit of a request: no value, no error yet
    if (loadingCommit) {
      pendingRequests.add(request);
      return;
    }
    // a response carries the very request object: the data actor hands it
    // back as is, and so does a custom data source, off the request event
    if (this._isRequestSettled(input, data, merged)) {
      pendingRequests.delete(request);
    }
  }

  // Whether the incoming data, a response to input.request, settles the
  // request: by default, a response that is neither loading (e.g. an ask
  // head response) nor ongoing (a streamed answer still generating).
  // Subclasses whose responses stream otherwise (e.g. the conversation's
  // answers polling) tell by the merged data.
  _isRequestSettled(input, data, merged) {
    return data.status !== STATUS.LOADING && !data.ongoing;
  }

  _defaultProcessData(data, oldData) {
    data = writeDataStatus(data);
    data = writeMetadataToData(data, this._buildMetadata(data));
    return data;
  }

  // Merge the processed data into the current data, past the data
  // processors, so each piece of data runs through them exactly once, alone.
  // The input is the { action, request } the data comes in for. Returns the
  // data to commit; returning the current data (oldData) itself commits
  // nothing.
  //
  // The default policy: within a session, the data is an update of the
  // current data — what it carries overrides, what it leaves out carries
  // over, and a property passed as undefined is cleared; the value merges
  // likewise, one level down. Subclasses handle the exceptions for specific
  // actions and requests (patches, pages), telling the incoming data by its
  // own derived status, as the merged data carries the current value and
  // error over.
  //
  // Merges keep identities (mergeShallow, keepIdentity), so the outcome is
  // reactive-friendly: an unchanged object stays the very same one, and a
  // merge changing nothing returns the current data, committing nothing.
  _mergeData(input, data, oldData) {
    // a new session starts afresh: nothing of the old data carries over
    if (!oldData || !oldData.session || oldData.session.uuid !== data.session.uuid) {
      return data;
    }
    // a response re-sends what has not changed (e.g. every answer poll the
    // sources): its value fields keep their identity where deep-equal
    data = mergeValue(data, oldData, { keepIdentities: isResponse(input) });
    data = mergeMetadata(data, oldData);
    data = mergeShallow(oldData, data);
    return data;
  }

  // the interaction context of the data: see buildMetadataFromRequest
  _buildMetadata(data) {
    return buildMetadataFromRequest(data);
  }

  _updateDataInHub(input, data) {
    this._hub.update(fields.data(), data, input);
  }

  // Called after the data is committed to the hub, with the { action,
  // request } the data comes in for, the committed (merged) data, and the
  // data before the update.
  _postUpdateData(input, data, oldData) {}

  // TODO: notifyViewUpdateAll()

  /**
   * Tell the workflow that a view of a role is rendered, when the view is
   * rendered by your own code. Lifecycle events are emitted off the view of
   * the main role.
   *
   * @param {string} role - The role.
   * @param {Object} [state] - The view state. Status defaults to `ready`.
   * @returns {this}
   */
  notifyViewUpdate(role, state) {
    state = {
      status: STATUS.READY,
      session: this.session,
      ...state,
    };
    this._hub.update(fields.view(role), state);
    return this;
  }

  // trackers //
  /**
   * The trackers of the workflow, which track impressions, viewables, and
   * clicks of the rendered items.
   *
   * @type {Object}
   */
  get trackers() {
    return this._proxyTrackers;
  }

  _onTracker(args) {
    // the originating workflow and its data may already ride in the args: a
    // subworkflow forwarding its tracker events here stamps its own in, so
    // the interaction processors work off the data the event happened on
    args = { data: this._hub.states[fields.data()], workflow: this, ...args };
    const payload = this._buildInteraction(args);
    this._sendInteraction(payload);
  }

  _buildInteraction(args) {
    let payload = buildBaseInteraction(args);
    payload = this._defaultProcessInteraction(payload, args);
    for (const p of this._pluginContext.processInteractionPasses) {
      payload = p(payload, args);
    }
    const { preprocess = [] } = this._options.resolved.interactions;
    for (const p of preprocess) {
      payload = p(payload, args);
    }
    return payload;
  }

  _defaultProcessInteraction(payload, args) {
    payload = this._writeWorkflowInfoToInteraction(payload, args);
    payload = this._writeApiInfoToInteraction(payload, args);
    payload = this._writeMisoIdToInteraction(payload, args);
    payload = writeSessionInfoToInteraction(payload, args);
    payload = writeMetadataToInteraction(payload, args);
    payload = writeAffiliationInfoToInteraction(payload, args);
    return payload;
  }

  // the handling workflow names the interaction: a subworkflow's tracker
  // events propagate here, so they present as this workflow's
  _writeWorkflowInfoToInteraction(payload) {
    const { _name: workflow } = this;
    return mergeInteractions(payload, {
      context: {
        custom_context: {
          workflow,
        },
      },
    });
  }

  // an item subworkflow's forwarded events resolve the same api identity:
  // the item shares this workflow's options
  _writeApiInfoToInteraction(payload) {
    const { group, name } = this._options.resolved.api;
    return mergeInteractions(payload, {
      context: {
        custom_context: {
          api_group: group,
          api_name: name,
        },
      },
    });
  }

  // the miso_id of the view the event happened on, stamped by its tracker
  _writeMisoIdToInteraction(payload, { miso_id }) {
    return miso_id ? mergeInteractions(payload, { miso_id }) : payload;
  }

  _sendInteraction(payload) {
    const { handle } = this._options.resolved.interactions;
    if (typeof handle === 'function') {
      handle(payload);
    } else {
      this._hub.trigger(fields.interaction(), payload);
    }
  }

  // destroy //
  /**
   * Destroy the workflow, stopping any API call in progress, and emit a
   * `destroy` event.
   *
   * @private
   */
  destroy(options) {
    this._emit('destroy');
    this._destroy(options);
  }

  /**
   * Whether the workflow is destroyed.
   *
   * @type {boolean}
   */
  get destroyed() {
    return !!this._destroyed;
  }

  _destroy({ dom } = {}) {
    for (const unsubscribe of this._unsubscribes || []) {
      unsubscribe();
    }
    this._unsubscribes = [];

    this._views._destroy({ dom });
    this._data._destroy();
    this._destroyed = true;
    this._client.workflows && this._client.workflows._removeWorkflow(this);
  }

  // helper //
  _runCallbacks(callbacks, event) {
    for (const callback of callbacks) {
      try {
        callback({ workflow: this, ...event });
      } catch (e) {
        this._error(e);
      }
    }
  }

  _emit(name, data) {
    this._events.emit(name, { _event: name, ...data });
    if (this._context) {
      this._context._events.emit(name, { workflow: this, _event: name, ...data });
    }
    // errors are forwarded to the client's workflows interface as well
    const workflows = this._client.workflows;
    if (name === 'error' && workflows && workflows._events) {
      workflows._events.emit(name, { workflow: this, _event: name, ...data });
    }
  }

}

function getDefaultsFromPlugin(plugin, name) {
  if (!plugin || !plugin.defaults) {
    console.warn(`The plugin offers no workflow defaults. Workflow "${name}" gets no default options.`);
    return {};
  }
  return plugin.defaults.get(name) || {};
}

makeConfigurable(Workflow.prototype);

Object.assign(Workflow, {
  ROLES_OPTIONS,
});

export default Workflow;

// the action of data coming without one (custom data), told by the data as
// is: a request's loading commit is the request alone, with no value and no
// error yet; anything else is taken as a response
function forgeAction({ request, value, error }) {
  const loading = !!request && value === undefined && error === undefined;
  return { name: loading ? ACTION.REQUEST : ACTION.RESPONSE };
}

function isResponse(input) {
  return !!input.action && input.action.name === ACTION.RESPONSE;
}
