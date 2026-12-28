/** @module workflow */

import { asArray, trimObj, mergeShallow, mergeInteractions } from '@miso.ai/commons';
import Workflow from './base.js';
import { fields } from '../actor/index.js';
import { STATUS, ROLE, ACTION, WORKFLOW_CONFIGURABLE, REQUEST_TYPE, VIEW_EVENT } from '../constants.js';
import { mappingFacetsData, writeFacetsData, mappingSortData, writeSortData, getSortOption, replaceFilters, retainFilters, writeKeywordsToData, writeHasMoreToValue, writePagingToData, writePagingFailedToData, writeMisoIdAsRootMisoId, concatItemsFromMoreResponse } from './processors.js';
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
    // the user's filters are root-level state beside the response
    // (data.filters: { facets, sort }), an edit of which refines the results
    [ROLE.FACETS]: {
      read: mappingFacetsData,
      write: writeFacetsData,
    },
    [ROLE.SORT]: {
      read: mappingSortData,
      write: writeSortData,
    },
    // the paging state lives at the data's root, outside the value
    [ROLE.MORE]: data => data.paging,
  },
});

const FILTER_ROLES = Object.freeze([ROLE.FACETS, ROLE.SORT]);

const NO_FILTERS = Object.freeze({});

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
      this._hub.on(fields.more(), () => this._more()),
      this._views.on(ROLE.QUERY, VIEW_EVENT.SUBMIT, event => this._onQuerySubmit(event)),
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

  /**
   * The filters on the current results: `facets`, the selected values by
   * facet field, and `sort`, the sort option picked. Each is absent when there
   * is none, so the object is empty without any filter; the default sort
   * option is left out. A new query starts without filters.
   *
   * It is read-only: call `refine()` to change the filters.
   *
   * @type {Object}
   */
  get filters() {
    const data = this._hub.states[fields.data()];
    return (data && data.filters) || NO_FILTERS;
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

  /**
   * Load the results of the current query again with the given filters.
   * Whichever of `facets` and `sort` is given replaces the current one as a
   * whole, and the other is kept. If this changes nothing, the results are not
   * loaded again.
   *
   * @param {Object} filters - The filters to change.
   * @param {Object} [filters.facets] - The values to select by facet field,
   *   replacing those of all the fields. `undefined` clears them.
   * @param {Object} [filters.sort] - The sort option. `undefined` goes back to
   *   the default option.
   * @throws {Error} If `filters` is missing, there is no query yet, or the
   *   query is still loading.
   * @example
   * // change the sort option, and keep the facets
   * workflow.refine({ sort: { field: 'published_at' } });
   * // change one facet field, and keep the others
   * workflow.refine({ facets: { ...workflow.filters.facets, brand: ['Miso'] } });
   * // clear all the filters
   * workflow.refine({ facets: undefined, sort: undefined });
   */
  refine(filters) {
    if (!filters) {
      throw new Error(`filters is required in refine() call.`);
    }
    if (!this._getQuery()) {
      throw new Error(`Can not call refine() before a query is made.`);
    }
    if (this._isQueryPending()) {
      throw new Error(`Can not call refine() while the query is loading.`);
    }
    // the results are queried again once the filters are committed (see
    // _refineIfFiltersEdited)
    const action = { name: ACTION.REFINE, value: filters };
    const { filters: oldFilters, session } = this;
    filters = replaceFilters(oldFilters, { ...oldFilters, ...filters });
    this.updateData({ filters, session, action });
  }

  // A refine starts a new session, dropping the response of a query still
  // loading, which is not made up for: a refine asks for no answer, so the
  // hybrid search would never get one. Refining a refine is fine
  _isQueryPending() {
    return this._isPending(request => request.type === REQUEST_TYPE.QUERY);
  }

  // query again with the filters just edited (see _postUpdateData)
  _refine() {
    const type = REQUEST_TYPE.REFINE;

    // start a new session, which takes the filters over (see _mergeData)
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
    const { facets, sort } = this._getEffectiveFilters();
    return trimObj({
      ...payload,
      facet_filters: this._buildFacetFilters(facets),
      order_by: this._buildOrderBy(sort),
    });
  }

  // the filters with the default sort option, if none is picked
  _getEffectiveFilters() {
    const { filters } = this;
    const { facets } = filters;
    return { facets, sort: getSortOption(filters, this._options.resolved.filters) };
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
    data = writeHasMoreToValue(data, { role: this._roles.main });
    return data;
  }

  _postUpdateData(input, data, oldData) {
    super._postUpdateData(input, data, oldData);
    // update URL if autoQuery.updateUrl is not false
    updateQueryParametersInUrl.call(this, data);
    this._refineIfFiltersEdited(input);
  }

  // the user can not refine when the integrator can not (see refine()): the
  // layouts are to disable themselves, and an edit coming in nonetheless is
  // ignored
  _writeRoleData(role, event) {
    if (FILTER_ROLES.includes(role) && (!this._getQuery() || this._isQueryPending())) {
      return;
    }
    super._writeRoleData(role, event);
  }

  // An edit of the filters, once committed, refines the results. Data stating
  // the filters otherwise (e.g. carried over into a new session) is not an
  // edit, and an edit changing nothing is not committed in the first place.
  _refineIfFiltersEdited({ action }) {
    const { name, role } = action || {};
    const edited = name === ACTION.REFINE || (name === ACTION.WRITE && FILTER_ROLES.includes(role));
    if (!edited) {
      return;
    }
    const { facets, sort } = this._getEffectiveFilters();
    this._refine();
    // the workflow's filters event, in its legacy shape, for backward
    // compatibility: past the refine, so a listener may start a new query
    this._hub.trigger(fields.filters(), trimObj({ facets: trimObj({ ...facets }), sort }));
  }

  _mergeData(input, data, oldData) {
    data = super._mergeData(input, data, oldData);
    data = this._retainFiltersOnRefine(input, data, oldData);
    data = this._mergeResponseData(input, data, oldData);
    data = writePagingToData(data, { capped: this._isPageLimitReached(data) });
    return data;
  }

  // the filters leave the default merge in one case: the new session of a
  // refine takes them over
  _retainFiltersOnRefine({ action }, data, oldData) {
    const { name, type } = action || {};
    if (name !== ACTION.RESET || type !== REQUEST_TYPE.REFINE) {
      return data;
    }
    return retainFilters(data, oldData);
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
