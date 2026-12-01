import AnswerBasedWorkflow from './answer-based.js';
import { fields } from '../actor/index.js';
import { writeKeywordsToData, writeUnanswerableToMeta, writeMisoIdFromRequest } from './processors.js';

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

  _doLoading(data) {
    const { session } = this;
    this.updateData({ ...data, session });
  }

  _queryWithQuestionId(data) {
    const { session } = this;
    const { request, value } = data;
    this.updateData({ ...data, session });
    // start query with question_id
    const { question_id } = value;
    if (!question_id) {
      return;
    }
    // forge the request
    const payload = {
      ...request.payload,
      question_id,
    };
    if (payload.metadata.page !== undefined) {
      delete payload.metadata.page;
    }
    // the answer section reports with the query's miso_id: carried by the
    // request, as the polled answers carry none (writeMisoIdFromRequest)
    const { miso_id } = value;
    this._hub.update(fields.request(), { ...request, payload, miso_id, session });
  }

  // data //
  _defaultProcessData(data, oldData) {
    data = super._defaultProcessData(data, oldData);
    data = writeKeywordsToData(data);
    data = writeMisoIdFromRequest(data);
    data = writeUnanswerableToMeta(data);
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
