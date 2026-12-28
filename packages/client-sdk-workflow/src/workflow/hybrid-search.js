/** @module workflow */

import SearchBasedWorkflow from './search-based.js';
import AnswerBasedWorkflow from './answer-based.js';
import { ROLE, WORKFLOW_CONFIGURABLE } from '../constants.js';
import HybridSearchAnswer from './hybrid-search-answer.js';
import HybridSearchViewsActor from './hybrid-search-views.js';
import { mergeRolesOptions, makeConfigurable } from './options/index.js';

import { mergeApiPayloads } from '@miso.ai/commons';
import { STATUS, REQUEST_TYPE } from '../constants.js';
import { writeQuestionSourceToPayload, disableAnswerForNonQueryRequest, writeAnswerInfoToInteraction, buildMetadataFromQuestion } from './processors.js';
import { makeAutocompletable } from './autocompletable.js';

const ROLES_OPTIONS = mergeRolesOptions(AnswerBasedWorkflow.ROLES_OPTIONS, SearchBasedWorkflow.ROLES_OPTIONS, {
  main: ROLE.PRODUCTS,
});

const EXTRA_OPTIONS = Object.freeze({
  api: Object.freeze({
    polling: false,
  }),
});

/**
 * The workflow of hybrid search, available as
 * `client.workflows.hybridSearch`: search results, along with an answer
 * generated for the query.
 *
 * @extends module:workflow~SearchBasedWorkflow
 * @mixes module:workflow~PaginationConfigurable
 * @mixes module:workflow~FiltersConfigurable
 */
class HybridSearch extends SearchBasedWorkflow {

  constructor(plugin, client) {
    super({
      name: 'hybrid-search',
      plugin,
      client,
      roles: ROLES_OPTIONS,
      extraOptions: EXTRA_OPTIONS,
    });
  }

  _initProperties(args) {
    super._initProperties(args);
    this._initAutocomplete(args);
    this._answer = new HybridSearchAnswer(this);
  }

  _initActors(args) {
    super._initActors(args);
    this._views = new HybridSearchViewsActor({
      results: this._views,
      answer: this._answer._views,
    });
  }

  restart({ type } = {}) {
    super.restart({ type });
    if (!type || type === REQUEST_TYPE.QUERY) {
      this._answer.restart();
    }
  }

  // properties //
  /**
   * The workflow of the answer section.
   *
   * @type {AnswerBasedWorkflow}
   */
  get answer() {
    return this._answer;
  }

  /**
   * The question ID of the current answer.
   *
   * @type {string|undefined}
   */
  get questionId() {
    return this._answer.questionId;
  }

  // query //
  _buildPayload({ qs, ...payload } = {}, type, options) {
    payload = super._buildPayload(payload, type, options);
    // borrow the work from the sibling
    payload = disableAnswerForNonQueryRequest(payload, type);
    payload = writeQuestionSourceToPayload({ ...payload, qs });
    payload = this._writeQuestionIdToPayload(payload, type);
    if (payload.answer !== false) {
      // uses autoQuery params, so we want to apply to this workflow
      payload = AnswerBasedWorkflow.prototype._writeWikiLinkTemplateToPayload.call(this, payload);
    }
    return payload;
  }

  _buildOrderBy(sort) {
    if (!sort) {
      return undefined;
    }
    // works differently than search
    return sort.field;
  }

  _writeQuestionIdToPayload(payload, type) {
    if (type === REQUEST_TYPE.QUERY) {
      return payload;
    }
    const question_id = this._answer.questionId;
    if (!question_id) {
      return payload;
    }
    return mergeApiPayloads(payload, {
      metadata: {
        question_id,
      },
    });
  }

  // data //
  // the question id is the answer section's: the hybrid search's data layer
  // does not keep it, it only hands it over to the answer section (see
  // _dispatchDataToAnswerWorkflow)
  _extractInput(data) {
    let input;
    [input, data] = super._extractInput(data);
    const { question_id, ...value } = data.value || {};
    if (question_id === undefined) {
      return [input, data];
    }
    input = { ...input, question_id };
    data = { ...data, value };
    return [input, data];
  }

  _postUpdateData(input, data, oldData) {
    super._postUpdateData(input, data, oldData);
    this._dispatchDataToAnswerWorkflow(input, data);
  }

  _dispatchDataToAnswerWorkflow(input, data) {
    const { request } = input;
    if (!request) {
      return;
    }
    const { type, payload } = request;
    if (type !== REQUEST_TYPE.QUERY || !payload || payload.answer === false) {
      return;
    }
    switch (data.status) {
      case STATUS.LOADING:
        // share the loading status with its sibling
        this._answer._doLoading(input, data);
        break;
      case STATUS.READY: {
        // start a query with retrieved question ID, if any: the answer
        // section's request is forged off the search query's, and it reports
        // with the search response's miso_id
        const { question_id } = input;
        const { miso_id } = data.value;
        this._answer._queryWithQuestionId(input, question_id, miso_id);
        break;
      }
    }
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

  // destroy //
  _destroy() {
    this._answer.destroy();
    super._destroy();
  }

}

makeConfigurable(HybridSearch.prototype, [WORKFLOW_CONFIGURABLE.PAGINATION, WORKFLOW_CONFIGURABLE.FILTERS]);
makeAutocompletable(HybridSearch.prototype);

export default HybridSearch;
