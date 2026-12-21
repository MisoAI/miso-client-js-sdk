/** @module workflow */

import { asArray, trimObj, mergeShallow, mergeInteractions } from '@miso.ai/commons';
import Workflow from './base.js';
import { fields } from '../actor/index.js';
import { STATUS, ROLE, WORKFLOW_CONFIGURABLE, REQUEST_TYPE } from '../constants.js';
import { mappingSortData, writeKeywordsToData, retainFacetCountsInData, writeHasMoreToValue, writePagingToData, writePagingFailedToData, writeMisoIdAsRootMisoId, concatItemsFromMoreResponse } from './processors.js';
import { mergeRolesOptions, autoQuery as autoQueryFn, updateQueryParametersInUrl, makeConfigurable } from './options/index.js';
import { enableUseLink } from './use-link.js';

// the more request is an idempotent read, so transient failures (network,
// timeout, 5xx) are retried at the fetch layer; the initial query is not —
// it fails fast into the error state, with the user's own retry at hand
const MORE_REQUEST_OPTIONS = Object.freeze({ retry: 2 });

const ROLES_OPTIONS = mergeRolesOptions(Workflow.ROLES_OPTIONS, {
  main: ROLE.PRODUCTS,
  members: [ROLE.QUERY, ROLE.PRODUCTS, ROLE.KEYWORDS, ROLE.TOTAL, ROLE.FACETS, ROLE.SORT, ROLE.MORE],
  mappings: {
    [ROLE.FACETS]: 'facet_counts',
    [ROLE.SORT]: mappingSortData,
    // the paging state lives at the data's root, outside the value
    [ROLE.MORE]: data => data.paging,
  },
});

/**
 * The base class of workflows that search for products or results, such as
 * {@link module:workflow~HybridSearch HybridSearch}.
 *
 * @extends module:workflow~Workflow
 * @mixes module:workflow~PaginationConfigurable
 * @mixes module:workflow~FiltersConfigurable
 * @mixes module:workflow~Linkable
 */
class SearchBasedWorkflow extends Workflow {

  _initSubscriptions(args) {
    super._initSubscriptions(args);
    this._unsubscribes = [
      ...this._unsubscribes,
      this._hub.on(fields.query(), args => this._query(args)),
      this._hub.on(fields.filters(), () => this._refine()),
      this._hub.on(fields.more(), () => this._more()),
      this._views.on(ROLE.QUERY, 'submit', event => this._onQuerySubmit(event)),
      this._views.on(ROLE.SORT, 'select', event => this._handleSortSelect(event)),
    ];
  }

  // the search box submits as a `submit` view event on the query role,
  // routed into the query flow
  _onQuerySubmit({ value }) {
    this.query({ q: value });
  }

  // properties //
  /**
   * Whether no more results will be loaded, as all are loaded, or a page
   * failed to load.
   *
   * @type {boolean}
   */
  get exhausted() {
    const data = this._hub.states[fields.data()];
    return !!(data && data.paging && data.paging.exhausted);
  }

  /**
   * The index of the last loaded page of results, starting from 0.
   *
   * @type {number}
   */
  get page() {
    const data = this._hub.states[fields.data()];
    return (data && data.paging && data.paging.page) || 0;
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
   * Search with a query. Starts a new session, replacing the current results
   * and clearing the filters.
   *
   * If a link function is set by `useLink()`, navigate to the URL it gives
   * instead.
   *
   * @param {Object} args
   * @param {string} args.q - The query.
   */
  query(args) {
    if (!args.q) {
      throw new Error(`q is required in query() call`);
    }
    if (!this._linkFn) {
      // reset filters view
      this._views.filters.reset({ silent: true });
      // start the new session here, ahead of the query dispatch: the hub
      // queues reentrant emissions, so a restart inside _query() would land
      // its session-reset data commit after the request's loading commit
      this._restartIfNecessary({ type: REQUEST_TYPE.QUERY });
    }
    this._hub.update(fields.query(), args);
  }

  _query(args) {
    if (this._linkFn) {
      // TODO: shall we move this to query()?
      this._submitToPage(args);
      return;
    }
    const type = REQUEST_TYPE.QUERY;

    // payload
    const payload = this._buildPayload(args, type);

    this._request({ payload, type });
  }

  _refine() {
    const type = REQUEST_TYPE.REFINE;

    // remember current facet_counts
    const { facet_counts } = this._hub.states[fields.data()].value || {};
    this._currentFacetCounts = facet_counts;

    // TODO: wrong event order
    // start a new session
    this.restart({ type });

    // payload
    const query = this._getQuery();
    const payload = this._buildPayload(query, type);

    this._request({ payload, type });
  }

  // TODO: expose API
  _more() {
    // if still loading, complain
    if (this.status !== STATUS.READY) {
      throw new Error(`Can not call more() while loading.`);
    }
    // no more pages (the last page loaded, the page limit reached, or a
    // page failed for good), ignore
    if (this.exhausted) {
      return;
    }
    // one page at a time: the more request keeps the current results — and
    // their ready status — on display while being served
    if (this._isPending(request => request.type === REQUEST_TYPE.MORE)) {
      return;
    }
    // don't create a new session! The page index rides the request, and
    // lands in the data's paging state with the page itself
    const type = REQUEST_TYPE.MORE;
    const page = this.page + 1;
    const query = this._getQuery();
    const payload = this._buildPayload(query, type, { page });

    this._request({ payload, type, page, options: MORE_REQUEST_OPTIONS });
  }

  _getQuery() {
    return this._hub.states[fields.query()];
  }

  _getPageSize() {
    return this._options.resolved.api.payload.rows;
  }

  // a search asks no question: the question source (`qs`, e.g. read off the
  // URL by autoQuery()) is left out of the request, and so of the data.
  // HybridSearch, which asks one, writes it itself
  _buildPayload({ qs, ...payload } = {}, type, { page = 0 } = {}) {
    payload = this._writeFiltersToPayload(payload);
    payload = this._writePageInfoToPayload(payload, page);
    if (type === REQUEST_TYPE.MORE) {
      payload = this._processPayloadForMoreRequest(payload);
    }
    return payload;
  }

  _writeFiltersToPayload(payload) {
    const filters = this._hub.states[fields.filters()];
    const { facets, sort } = filters || {};
    return trimObj({
      ...payload,
      facet_filters: this._buildFacetFilters(facets),
      order_by: this._buildOrderBy(sort),
    });
  }

  _buildFacetFilters(facets) {
    if (!facets) {
      return undefined;
    }
    const filters = {};
    for (const field in facets) {
      const values = facets[field];
      if (!values || !values.length) {
        continue; // just in case
      }
      filters[field] = {
        terms: values,
      };
    }
    return Object.keys(filters).length ? filters : undefined;
  }

  _buildOrderBy(sort) {
    if (!sort) {
      return undefined;
    }
    return asArray(sort);
  }

  _writePageInfoToPayload(payload, page) {
    return {
      ...payload,
      metadata: {
        ...payload.metadata,
        page,
      },
    };
  }

  _processPayloadForMoreRequest(payload = {}) {
    const data = this._hub.states[fields.data()];
    const { [this._roles.main]: items = [] } = (data && data.value) || {};
    const productIds = items.map(item => item.product_id).filter(v => v);
    const exclude = [...(payload.exclude || []), ...productIds];
    if (exclude.length === 0) {
      return payload;
    }
    return {
      ...payload,
      exclude,
    };
  }

  _writeRequestTimeToSession(timestamp, options = {}) {
    if (options.type !== REQUEST_TYPE.QUERY) {
      return;
    }
    super._writeRequestTimeToSession(timestamp, options);
  }

  // data //
  _defaultProcessData(data, oldData) {
    data = super._defaultProcessData(data, oldData);
    data = writeKeywordsToData(data);
    data = retainFacetCountsInData(data, this._currentFacetCounts);
    data = writeHasMoreToValue(data, { role: this._roles.main });
    return data;
  }

  _postUpdateData(input, data, oldData) {
    super._postUpdateData(input, data, oldData);
    // update URL if autoQuery.updateUrl is not false
    updateQueryParametersInUrl.call(this, data);
  }

  _mergeData(input, data, oldData) {
    data = super._mergeData(input, data, oldData);
    data = this._mergeResponseData(input, data, oldData);
    data = writePagingToData(data, { capped: this._isPageLimitReached(data) });
    return data;
  }

  _mergeResponseData({ request }, data, oldData) {
    if (!request) {
      return data; // the initial state, or custom data
    }
    if (request.type === REQUEST_TYPE.MORE) {
      return this._appendResultsFromMoreResponse(request, data, oldData);
    }
    return writeMisoIdAsRootMisoId(data);
  }

  // A more page merges into the current results: its loading commit keeps
  // them on display (at ready status), and a ready page is appended, its
  // page index landing in the paging state. A failed page (retries spent —
  // see MORE_REQUEST_OPTIONS) keeps the current results on display at ready
  // status, the paging parked as failed — so exhausted. Left alone, the
  // erroneous status would stick for the rest of the session: the container
  // flipped into its error state and the infinite scroll disarmed, with the
  // results only accidentally still in the DOM. The next query or refine
  // starts a fresh session anyway
  _appendResultsFromMoreResponse(request, data, oldData) {
    if (!oldData || !oldData.value) {
      return oldData || data; // nothing to merge into (not expected: a more needs results)
    }
    switch (data.status) {
      case STATUS.LOADING:
        return oldData;
      case STATUS.ERRONEOUS:
        data = mergeShallow(oldData, { status: STATUS.READY });
        data = writePagingFailedToData(data);
        return data;
    }
    data = concatItemsFromMoreResponse(data, oldData, { role: this._roles.main });
    data = mergeShallow(data, { paging: mergeShallow(data.paging, { page: request.page }) });
    return data;
  }

  // the page limit (the pagination options' pageLimit) caps the paging
  _isPageLimitReached(data) {
    const { pageLimit } = this._options.resolved.pagination || {};
    const page = (data.paging && data.paging.page) || 0;
    return pageLimit !== undefined && page >= pageLimit - 1;
  }

  // view actions //
  _handleSortSelect({ value } = {}) {
    if (!value) {
      return;
    }
    this._views.filters.update({ sort: value });
    this._views.filters.apply();
  }

  // interactions //
  _defaultProcessInteraction(payload, args) {
    payload = super._defaultProcessInteraction(payload, args);
    payload = this._writeRootMisoIdToInteraction(payload);
    return payload;
  }

  _writeRootMisoIdToInteraction(payload) {
    const data = this._hub.states[fields.data()];
    const { root_miso_id } = (data && data.value) || {};
    if (!root_miso_id) {
      return payload;
    }
    return mergeInteractions(payload, {
      context: {
        custom_context: {
          root_miso_id,
        }
      }
    });
  }

}

makeConfigurable(SearchBasedWorkflow.prototype, [WORKFLOW_CONFIGURABLE.PAGINATION, WORKFLOW_CONFIGURABLE.FILTERS]);

enableUseLink(SearchBasedWorkflow.prototype);

Object.assign(SearchBasedWorkflow, {
  ROLES_OPTIONS,
});

export default SearchBasedWorkflow;
