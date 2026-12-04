/** @module workflow */

import Workflow from './base.js';
import { fields, FeedbackActor } from '../actor/index.js';
import { ROLE, STATUS, QUESTION_SOURCE } from '../constants.js';
import { processAffiliationData } from './affiliations.js';
import { mergeRolesOptions, autoQuery as autoQueryFn, updateQueryParametersInUrl, DEFAULT_AUTO_QUERY_PARAM } from './options/index.js';
import { mappingAnswerData, mappingReasoningData, writeStatusFromAnswerStage, writeOngoingFromFinished, writeAnswerInfoToInteraction, buildMetadataFromQuestion } from './processors.js';
import { enableUseLink } from './use-link.js';
import { isTracked, markAsTracked } from '../util/trackers.js';

const ROLES_OPTIONS = mergeRolesOptions(Workflow.ROLES_OPTIONS, {
  main: ROLE.ANSWER,
  members: [ROLE.QUERY, ROLE.QUESTION, ROLE.ANSWER, ROLE.FEEDBACK, ROLE.IMAGES, ROLE.SOURCES, ROLE.AFFILIATION],
  mappings: {
    [ROLE.ANSWER]: mappingAnswerData,
    [ROLE.REASONING]: mappingReasoningData,
    // the user's rating of the answer, root-level state beside the response
    // ('helpful', 'unhelpful', or undefined when unselected): a new session
    // starts unrated
    [ROLE.FEEDBACK]: {
      read: data => data.feedback,
      write: feedback => ({ feedback }),
    },
  },
});

/**
 * The base class of workflows that answer a question, such as {@link module:workflow~Ask Ask}.
 *
 * @extends module:workflow~Workflow
 * @mixes module:workflow~Linkable
 */
class AnswerBasedWorkflow extends Workflow {

  // constructor //
  _initProperties(args) {
    super._initProperties(args);
    this._questionId = undefined;
    this._autoQuery = false;
  }

  _initActors(args) {
    super._initActors(args);
    this._feedback = new FeedbackActor(this._hub);
  }

  _initSubscriptions(args) {
    super._initSubscriptions(args);
    this._unsubscribes = [
      ...this._unsubscribes,
      this._hub.on(fields.query(), args => this._query(args)),
      this._views.on(ROLE.QUERY, 'submit', event => this._onQuerySubmit(event)),
      this._views.on(ROLE.ANSWER, 'citation-click', event => this._onAnswerCitationClick(event)),
      this._views.on(ROLE.ANSWER, 'link-click', event => this._onAnswerLinkClick(event)),
    ];
  }

  // lifecycle //
  restart() {
    // clear question id from previous session
    this._clearQuestionId();
    // restart
    super.restart();
  }

  _shallEmitLifecycleEvent(name, event) {
    return name === 'answer-stage' || super._shallEmitLifecycleEvent(name, event);
  }

  _emitInterruptEventIfNecessary() {
    const state = this._hub.states[fields.view(this._roles.main)] || {};
    if (state.session && state.status !== STATUS.INITIAL && (state.status !== STATUS.READY || state.ongoing)) {
      // it's interrupted by a new question
      this._emitLifecycleEvent('interrupt', state);
      this._emitLifecycleEvent('finally', state);
    }
  }

  _onMainViewUpdate(state) {
    const { status, session } = state;
    const done = status === STATUS.READY && !state.ongoing;
    const erroneous = status === STATUS.ERRONEOUS;
    const eventName = done ? 'done' : erroneous ? 'error' : status;

    // answer-stage: off the main (answer) role's slice — see mappingAnswerData
    const context = this._getSessionContext(session);
    const oldAnswerStage = context.answerStage;
    const newAnswerStage = state.data && state.data.stage;
    if (newAnswerStage && newAnswerStage !== oldAnswerStage) {
      this._emitLifecycleEvent('answer-stage', Object.freeze({ ...state, answer_stage: newAnswerStage }));
      context.answerStage = newAnswerStage;
    }

    // blocked reason
    const data = this._hub.states[fields.data()] || {};
    const { value } = data;
    if (value) {
      const { blocked_reason } = value;
      if (blocked_reason) {
        this._emitLifecycleEvent('blocked', { ...state, blockedReason: blocked_reason });
      }
    }

    // ready, done, or error
    this._emitLifecycleEvent(eventName, state);
    if (done || erroneous) {
      // finally
      this._emitLifecycleEvent('finally', state);
    }
  }

  // properties //
  /**
   * The question ID of the current answer, available once the question is
   * accepted by the API.
   *
   * @type {string|undefined}
   */
  get questionId() {
    return this._questionId;
  }

  /**
   * The user's feedback on the current answer: `'helpful'`, `'unhelpful'`,
   * or undefined when none is given. A new session starts without one.
   *
   * @type {string|undefined}
   */
  get feedback() {
    const data = this._hub.states[fields.data()];
    return data && data.feedback;
  }

  // query //
  /**
   * Read the query from the page URL and, if present, run it. Once a query
   * runs, the URL is kept in sync with it.
   *
   * @param {Object} [options]
   * @param {string} [options.param='q'] - The URL parameter of the query.
   * @param {string} [options.sourceParam='qs'] - The URL parameter of the question source.
   * @param {boolean} [options.setValue=true] - Put the query into the search box.
   * @param {boolean} [options.focus=true] - Focus the search box when there is no query in the URL.
   * @param {boolean} [options.updateUrl=true] - Update the URL as new queries run.
   */
  autoQuery(options = {}) {
    autoQueryFn.call(this, options);
  }

  /**
   * Ask a question. Starts a new session, replacing the current answer.
   *
   * If a link function is set by `useLink()`, navigate to the URL it gives
   * instead.
   *
   * @param {Object} args
   * @param {string} [args.q] - The question.
   * @param {string} [args.questionId] - Show the answer of an existing question, instead of asking one.
   */
  query(args) {
    // TODO: also accept "question", "questionSource"?
    if (!args.q && !args.questionId) {
      throw new Error(`q is required in query() call`);
    }
    if (!this._linkFn) {
      // start the new session here, ahead of the query dispatch: the hub
      // queues reentrant emissions, so a restart inside _query() would land
      // its session-reset data commit after the request's loading commit
      this.restart();
    }
    this._hub.update(fields.query(), args);
  }

  _query(args = {}) {
    if (this._linkFn) {
      // TODO: shall we move this to query()?
      this._submitToPage(args);
      return;
    }
    // keep track of question source on this session, for suggested questions interactions
    this._writeQuestionSourceToSession(args);

    // build payload and trigger request
    const payload = this._buildPayload(args);
    this._request({ payload });
  }

  _writeQuestionSourceToSession(args) {
    this.session.meta.question_source = args.qs || QUESTION_SOURCE.ORGANIC; // might be null, not undefined
  }

  _buildPayload() {
    throw new Error(`Not implemented`);
  }

  _writeWikiLinkTemplateToPayload(payload) {
    if (!this._autoQuery || !this._autoQuery.param || this._autoQuery.param === DEFAULT_AUTO_QUERY_PARAM) {
      return payload;
    }
    return {
      ...payload,
      wiki_link_template: `?${this._autoQuery.param}=%s`,
    };
  }

  // data //
  _updateDataInHub(input, data) {
    // capture question ID off the committed data and register at context,
    // before the data listeners see the commit
    this._writeQuestionIdFromData(data);
    super._updateDataInHub(input, data);
  }

  _postUpdateData(input, data, oldData) {
    super._postUpdateData(input, data, oldData);
    // update URL if autoQuery.updateUrl is not false
    updateQueryParametersInUrl.call(this, data);
  }

  _defaultProcessData(data, oldData) {
    data = super._defaultProcessData(data, oldData);
    data = writeStatusFromAnswerStage(data);
    data = processAffiliationData(data);
    data = writeOngoingFromFinished(data);
    return data;
  }

  _writeQuestionIdFromData({ value }) {
    value && this._writeQuestionId(value.question_id);
  }

  _buildMetadata(data) {
    return { ...super._buildMetadata(data), ...buildMetadataFromQuestion(data) };
  }

  // interactions //
  _defaultProcessInteraction(payload, args) {
    payload = super._defaultProcessInteraction(payload, args);
    payload = writeAnswerInfoToInteraction(payload, args);
    return payload;
  }

  // handlers //
  // the search box submits as a `submit` view event on the query role,
  // routed into the query flow
  _onQuerySubmit({ value }) {
    this.query({ q: value });
  }

  _onAnswerCitationClick({ index, event }) {
    if (event.button !== 0) {
      return; // only left click
    }
    if (isTracked(event)) {
      return;
    }
    const { value } = this._hub.states[fields.data()] || {};
    const { sources } = value || {};
    // index is 1-based
    const source = sources && sources[index - 1];
    if (!source || !source.product_id) {
      return;
    }
    // TODO: should we track impression as well?
    markAsTracked(event);
    // distinguish from regular sources element click
    this._views.trackers.sources.click([source.product_id], { event_target: 'citation-link' });
  }

  _onAnswerLinkClick({ event, ...item }) {
    if (event.button !== 0) {
      return; // only left click
    }
    if (isTracked(event)) {
      return;
    }
    markAsTracked(event);
    // put everything into args and let _defaultProcessInteraction() handles it
    // for it's hard to make it a standard item
    this._views.trackers.answer.click([], { items: [item] });
  }

  // helpers //
  _writeQuestionId(questionId) {
    if (!this._questionId && questionId) {
      this._questionId = questionId;
    }
  }

  _clearQuestionId() {
    // clear question id from previous session
    this._questionId = undefined;
  }

  // destroy //
  _destroy(options) {
    this._feedback._destroy();
    // this._autocomplete._destroy();
    super._destroy(options);
  }

}

enableUseLink(AnswerBasedWorkflow.prototype);

Object.assign(AnswerBasedWorkflow, {
  ROLES_OPTIONS,
});

export default AnswerBasedWorkflow;
