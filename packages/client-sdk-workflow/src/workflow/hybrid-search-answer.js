import AnswerBasedWorkflow from './answer-based.js';
import { fields } from '../actor/index.js';
import { ACTION } from '../constants.js';
import { writeKeywordsToData, writeUnanswerableToData } from './processors.js';

const ROLES_OPTIONS = AnswerBasedWorkflow.ROLES_OPTIONS;

export default class HybridSearchAnswer extends AnswerBasedWorkflow {

  constructor(superworkflow) {
    super({
      name: 'hybrid-search/answer',
      plugin: superworkflow._plugin,
      client: superworkflow._client,
      options: superworkflow._options,
      defaults: superworkflow._defaults,
      roles: ROLES_OPTIONS,
      superworkflow,
    });
  }

  _initSession() {} // no reset here, will manually reset later

  // share the search's loading status: the search data, dispatched by the
  // search (a propagation, not a request — the search's request is not the
  // answer section's to track)
  _doLoading(input, data) {
    const { session } = this;
    this.updateData({ ...data, ...input, session, action: { name: ACTION.PROPAGATE } });
  }

  // Start polling the answer of the question the search response names: the
  // request is forged off the search query's (input). The answer section
  // reports with the search response's miso_id — the polled answers carry
  // none — written into its data ahead of the polling, carried over by the
  // merge. The search data itself is not the answer section's: only the
  // question id and miso_id are taken in.
  _queryWithQuestionId(input, questionId, miso_id) {
    if (!questionId) {
      return;
    }
    const { session } = this;
    const { request } = input;
    this._writeQuestionId(questionId);
    this.updateData({ value: { miso_id }, session, action: { name: ACTION.PROPAGATE } });
    // forge the request
    const { page, ...metadata } = request.payload.metadata || {};
    const payload = {
      ...request.payload,
      metadata,
      question_id: questionId,
    };
    this._hub.update(fields.request(), { session, request: Object.freeze({ ...request, payload }) });
  }

  // data //
  _defaultProcessData(data, oldData) {
    data = super._defaultProcessData(data, oldData);
    data = writeKeywordsToData(data);
    data = writeUnanswerableToData(data);
    return data;
  }

  // interactions //
  // forwarded raw, without stamping this workflow into the args (unlike the
  // message/thread item forwards): the parent stamps its own data and runs
  // its own default passes, so the answer section's events present entirely
  // as the hybrid search's — its data, session, and search-based
  // interaction info
  _onTracker(args) {
    this._superworkflow._onTracker(args);
  }

}
