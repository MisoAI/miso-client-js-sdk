import AnswerBasedWorkflow from './answer-based.js';
import { fields } from '../actor/index.js';
import { writeKeywordsToData, writeUnanswerableToData, writeMisoIdFromRequest } from './processors.js';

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

  _doLoading(input, data) {
    const { session } = this;
    this.updateData({ ...data, ...input, session });
  }

  // Start polling the answer of the question the search response names: the
  // request (input) is the search query's, carrying the search response's
  // miso_id, with which the answer section reports — the polled answers
  // carry none (writeMisoIdFromRequest). The search data itself is not the
  // answer section's: only the question id is taken in.
  _queryWithQuestionId(input, questionId) {
    if (!questionId) {
      return;
    }
    const { session } = this;
    const { request } = input;
    this._writeQuestionId(questionId);
    // forge the request
    const payload = {
      ...request.payload,
      question_id: questionId,
    };
    if (payload.metadata.page !== undefined) {
      delete payload.metadata.page;
    }
    this._hub.update(fields.request(), { ...request, payload, session });
  }

  // data //
  _defaultProcessData(data, oldData) {
    data = super._defaultProcessData(data, oldData);
    data = writeKeywordsToData(data);
    data = writeMisoIdFromRequest(data);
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
