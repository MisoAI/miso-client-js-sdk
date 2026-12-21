import { trimObj } from '@miso.ai/commons';
import { ROLE, QUESTION_SOURCE } from '../../constants.js';
import { getPage } from '../page.js';

export const DEFAULT_AUTO_QUERY_PARAM = 'q';
export const DEFAULT_AUTO_QUERY_SOURCE_PARAM = 'qs';

export function normalizeAutoQueryOptions({
  setValue = true,
  focus = true,
  updateUrl = true,
  param = DEFAULT_AUTO_QUERY_PARAM,
  sourceParam = DEFAULT_AUTO_QUERY_SOURCE_PARAM,
  ...options
} = {}) {
  return { setValue, focus, updateUrl, param, sourceParam, ...options };
}

export function autoQuery(options = {}) {
  // TODO: support getting value from URL path
  const { setValue, focus, param, sourceParam } = this._autoQuery = normalizeAutoQueryOptions(options);
  const { searchParams } = new URL(getPage(this, 'autoQuery()').getUrl());
  const q = searchParams.get(param);
  const qs = searchParams.get(sourceParam) || undefined;

  // because it's probably not there yet, but this is an ad-hoc solution
  setTimeout(() => {
    for (const view of this._views.getAll(ROLE.QUERY)) {
      const { layout } = view;
      if (q && setValue) {
        layout.value = q;
      }
      if (!q && focus) {
        layout.focus();
      }
    }
  });

  if (q) {
    this.query(trimObj({ q, qs }));
  }
}

export function updateQueryParametersInUrl({ value, metadata }) {
  if (!this._autoQuery || !this._autoQuery.updateUrl) {
    return;
  }
  const { param, sourceParam } = this._autoQuery;
  const query = (value && (value.question || value.keyword)) || (metadata && (metadata.question || metadata.q));
  // the source shows in the URL only when there is one to tell: none for
  // an organic question, nor for a workflow asking no question (Search)
  const questionSource = metadata && metadata.question_source;
  const querySource = questionSource && questionSource !== QUESTION_SOURCE.ORGANIC ? questionSource : undefined;

  if (!query) {
    return; // at initial phase
  }

  const page = getPage(this, 'autoQuery()');
  const url = new URL(page.getUrl());
  const currentQuery = url.searchParams.get(param);
  const currentQuerySource = url.searchParams.get(sourceParam) || undefined;
  if (query === currentQuery && querySource === currentQuerySource) {
    return;
  }
  url.searchParams.set(param, query);
  if (querySource) {
    url.searchParams.set(sourceParam, querySource);
  } else {
    url.searchParams.delete(sourceParam);
  }
  page.replaceUrl(url.href);
}
