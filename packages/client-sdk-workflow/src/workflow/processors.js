import { asArray, trimObj, isNullLike, isPlainObject, mergeShallow, keepDeepIdentity, mergeApiPayloads, mergeInteractions } from '@miso.ai/commons';
import { STATUS, ROLE, ACTION, EVENT_TYPE, REQUEST_TYPE, QUESTION_SOURCE, isPerformanceEventType, isProductRole } from '../constants.js';
import { fields } from '../actor/index.js';
import { getSessionContext } from '../actor/sessions.js';

// role mappings //
// the facet counts of the response, along with the user's selections
// (`selected`: the selected values by field)
export function mappingFacetsData({ value, filters }) {
  const { facet_counts } = value || {};
  if (!facet_counts) {
    return undefined;
  }
  return mergeShallow(facet_counts, { selected: filters && filters.facets });
}

// an edit of the facets: the selected values of the fields it changes,
// undefined for a field with none left
export function writeFacetsData(facets, { filters }) {
  return { filters: editFilters(filters, { facets }) };
}

export function mappingSortData({ filters }, { workflowOptions = {} } = {}) {
  const { sort: { options = [] } = {} } = workflowOptions.filters || {};
  if (!options.length) {
    return [];
  }
  const { field: selectedField } = getSortOption(filters, workflowOptions.filters);
  if (!selectedField) {
    return options;
  }
  // mark selected
  return options.map(option => {
    return {
      ...option,
      selected: option.field === selectedField,
    };
  });
}

// an edit of the sort: the option picked, or undefined to go back to the
// default
export function writeSortData(sort, { filters }) {
  return { filters: editFilters(filters, { sort }) };
}

// The sort option in effect: the user's pick, kept in the data's filters, or
// the default one, which is a matter of the workflow options and never
// written into the data.
export function getSortOption({ sort } = {}, filtersOptions) {
  const { sort: { options = [] } = {} } = filtersOptions || {};
  return sort || findDefaultSortOption(options);
}

function findDefaultSortOption(options) {
  for (const option of options) {
    if (option.default) {
      return option;
    }
  }
  return options[0];
}

export function mappingAnswerData(data) {
  if (!data || !data.value) {
    return undefined;
  }
  const { answer = '', answer_stage, finished } = data.value;
  return Object.freeze({ value: answer, stage: answer_stage, finished: !!finished });
}

export function mappingReasoningData(data) {
  if (!data || !data.value) {
    return undefined;
  }
  const { reasoning = '', reasoning_finished } = data.value;
  return Object.freeze({ value: reasoning, stage: 'reasoning', finished: !!reasoning_finished });
}

export function mappingSuggestionsData(_, { workflow } = {}) {
  const previous = workflow.previous;
  const values = previous && previous.states[fields.data()].value;
  const value = values && (values.suggested_followup_questions || values.followup_questions || []);
  return value && value.map(text => ({ text }));
}

export function mappingFollowUpQuestionsData(data) {
  if (!data || !data.value) {
    return undefined;
  }
  return (data.value.followup_questions || []).map(text => ({ text }));
}

// payload //
export function writeQuestionSourceToPayload({ qs, ...payload } = {}) {
  return mergeApiPayloads(payload, {
    metadata: {
      question_source: qs || QUESTION_SOURCE.ORGANIC, // might be null, not undefined
    },
  });
}

export function disableAnswerForNonQueryRequest(payload, type) {
  if (type === REQUEST_TYPE.QUERY) {
    return payload;
  }
  return { ...payload, answer: false };
}

// data //
export function getRevision(data) {
  return data && data.value && data.value.revision;
}

// whether the data shows an answer still on its way: requested but not
// arrived yet, or arrived but still being generated
export function isAnswerPending(data) {
  if (!data) {
    return false;
  }
  const { status, ongoing, value } = data;
  return status === STATUS.LOADING ||
    (status === STATUS.READY && (!!ongoing || (!!value && value.finished === false)));
}

// the status and ongoing flag of the incoming data, stated even when
// undefined, so the merge never carries them over from the current data;
// the original data may override the status
export function writeDataStatus(data) {
  // a role write (e.g. the feedback), or a refine, edits state beside the
  // response, so it states no status — nor ongoing: both carry over through
  // the merge
  const { name } = (data && data.action) || {};
  if (name === ACTION.WRITE || name === ACTION.REFINE) {
    return data;
  }
  const status = getStatus(data);
  const ongoing = status === STATUS.READY ? data.ongoing : undefined;
  return { status, ...data, ongoing };
}

function getStatus(data) {
  if (!data) {
    return STATUS.INITIAL;
  }
  const { request, error, value } = data;
  return error ? STATUS.ERRONEOUS : value ? STATUS.READY : request ? STATUS.LOADING : STATUS.INITIAL;
}

export function writeKeywordsToData(data) {
  const { request, value } = data;
  // we still want the value in loading status
  if (!request) {
    return data;
  }
  const { payload } = request || {};
  const { q: keywords } = payload || {};
  if (!keywords) {
    return data;
  }
  return {
    ...data,
    value: {
      ...value,
      keywords,
    },
  };
}

// an unfinished answer keeps the ongoing flag on, so views (e.g. a
// typewriter) treat the content as still streaming. Only a ready answer
// streams: an erroneous one has stopped for good
// An answer is ready once its content arrives, told by the answer stage: a
// value without one — the head response, carrying the question id (and the
// like) only — is still loading. Callers of updateData() with answer data
// are expected to pass the answer stage along with the answer.
export function writeStatusFromAnswerStage(data) {
  const { status, value } = data;
  if (status !== STATUS.READY || value.answer_stage) {
    return data;
  }
  return { ...data, status: STATUS.LOADING, ongoing: undefined };
}

export function writeOngoingFromFinished(data) {
  const { value, status } = data;
  if (!value || value.finished !== false || status !== STATUS.READY) {
    return data;
  }
  return { ...data, ongoing: true };
}

// The filters an edit in a layout results in, stated as a whole: to the data
// layer they are one value, replaced by the default merge. The edit carries
// what it changes only, as a layout knows the filters as of its latest render
// only, so the facets merge field by field, a field stated as undefined
// cleared, while the sort option is replaced as a whole.
export function editFilters(oldFilters, edit) {
  const filters = { ...oldFilters, ...edit };
  if (edit.facets) {
    filters.facets = { ...(oldFilters && oldFilters.facets), ...edit.facets };
  }
  return replaceFilters(oldFilters, filters);
}

// The new filters in the normal form, or the current ones themselves if equal,
// so there is nothing to commit.
export function replaceFilters(oldFilters, filters) {
  filters = normalizeFilters(filters);
  filters = keepDeepIdentity(oldFilters, filters);
  filters = freezeFilters(filters);
  return filters;
}

// The normal form leaves out what filters nothing — a field without values,
// facets without fields — down to undefined for no filters at all, so equal
// filters compare equal. It is a copy: the caller's objects are not kept.
function normalizeFilters({ facets, sort }) {
  facets = normalizeFacets(facets);
  sort = normalizeSort(sort);
  return facets || sort ? trimObj({ facets, sort }) : undefined;
}

function normalizeFacets(facets) {
  const normalized = {};
  for (const field in facets) {
    const values = asArray(facets[field]).filter(value => !isNullLike(value));
    if (values.length) {
      normalized[field] = values;
    }
  }
  return Object.keys(normalized).length ? normalized : undefined;
}

// without the `selected` flag the option is presented with (mappingSortData)
function normalizeSort(option) {
  if (!option) {
    return undefined;
  }
  const { selected, ...sort } = option;
  return sort;
}

// the filters are handed out by the workflow's getter: a change made in place
// would bypass the data layer
function freezeFilters(filters) {
  if (!filters) {
    return undefined;
  }
  const { facets, sort } = filters;
  for (const field in facets) {
    Object.freeze(facets[field]);
  }
  Object.freeze(facets);
  Object.freeze(sort);
  return Object.freeze(filters);
}

// Carry the filters over into the new session of a refine, along with the
// facet counts, so the facets stay on display while the refined results load.
export function retainFilters(data, oldData) {
  const { filters, value } = oldData;
  const { facet_counts } = value || {};
  return { ...data, ...trimObj({ filters, value: facet_counts && { facet_counts } }) };
}

export function writeMisoIdAsRootMisoId(data) {
  const { value } = data;
  if (!value) {
    return data;
  }
  const { miso_id } = value;
  if (!miso_id) {
    return data;
  }
  return {
    ...data,
    value: {
      ...value,
      root_miso_id: miso_id,
    },
  };
}

// Append a more page's items (a ready response of a more request, past the
// default merge) to the current items. The page's facet_counts, total and
// root_miso_id are dropped for the current ones: they are affected by the
// product_id exclusion. The page's own has_more stays, being the latest word.
export function concatItemsFromMoreResponse(data, oldData, { role = ROLE.PRODUCTS } = {}) {
  const { [role]: oldItems = [], facet_counts, total, root_miso_id } = oldData.value;
  const { [role]: newItems = [] } = data.value;
  const value = mergeShallow(data.value, { [role]: [...oldItems, ...newItems], facet_counts, total, root_miso_id });
  return mergeShallow(data, { value });
}

// Write the paging word of a search-based response onto its value, as the
// paged chat-history responses carry their own `has_more`: a response that
// states it is left alone (e.g. custom data); otherwise, there are more
// unless the page comes back short of its rows, or as long as the total.
export function writeHasMoreToValue(data, { role = ROLE.PRODUCTS } = {}) {
  const { status, request, value } = data;
  if (status !== STATUS.READY || !request || !value || value.has_more !== undefined) {
    return data;
  }
  const { [role]: items } = value;
  if (!items) {
    return data;
  }
  const { rows } = request.payload || {};
  const { total } = value;
  const { length } = items;
  const has_more = (rows === undefined || length >= rows) && (total === undefined || length < total);
  return { ...data, value: { ...value, has_more } };
}

// Stamp the paging state of a paged list at the data's root, off the merged
// value's `has_more` (the latest page's word) and the paging state carried
// over: `failed` is sticky within the session (a page failed for good —
// parked by the merge exceptions), and `capped` comes from the workflow
// (e.g. the search-based page limit). `exhausted` is what the more flow
// and the presentation read.
export function writePagingToData(data, { capped = false } = {}) {
  const { value, paging } = data;
  const failed = !!(paging && paging.failed);
  const exhausted = failed || capped || !!(value && value.has_more === false);
  return mergeShallow(data, { paging: mergeShallow(paging, { exhausted, failed }) });
}

// Park the paging of a list on a page failed for good (retries spent): the
// current data stays on display, and its paging is marked failed — so
// exhausted — breaking the loop of a trigger re-arming into the same
// failure. A new session clears it.
export function writePagingFailedToData(data) {
  return mergeShallow(data, { paging: mergeShallow(data.paging, { failed: true }) });
}

// Stamp the thread record of a conversation value as read: the head response
// carries the full thread record (the same properties as the thread list
// API) — except that the thread on display carries no unread flag whatever
// the response says: load() marks it as read, so an open thread is read by
// definition.
export function writeThreadAsRead(value) {
  if (!value || !value.thread) {
    return value;
  }
  return { ...value, thread: { ...value.thread, has_new: false } };
}

export function writeUnanswerableToData(data) {
  const { value } = data;
  if (!value) {
    return data;
  }
  if (!value.finished || value.finish_reason !== 'success' || (value.sources && value.sources.length > 0)) {
    return data;
  }
  return {
    ...data,
    unanswerable: true,
  };
}

// metadata //
// The data's metadata: the context every interaction on the data carries in
// its custom context (writeMetadataToInteraction). Derived off the incoming
// data, before the merge, like the other derived fields; the base merge
// accumulates it within a session, and a new session starts it afresh.

// off the request payload: the query, filters, and question, with the
// request metadata (e.g. question_source) taking precedence
export function buildMetadataFromRequest(data) {
  const { q, fq, question, metadata } = (data && data.request && data.request.payload) || {};
  return trimObj({ question, q, fq, ...metadata });
}

// off the answer in the value: the response may update the question, taking
// precedence over the one in request payload
export function buildMetadataFromQuestion(data) {
  const { question_id, question } = (data && data.value) || {};
  return trimObj({ question_id, question });
}

export function writeMetadataToData(data, metadata) {
  if (!data) {
    return data;
  }
  if (!Object.keys(metadata).length) {
    const { metadata: _, ...rest } = data;
    return rest;
  }
  return { ...data, metadata };
}

// merge the new data's value over the old one's, shallowly — when both are
// plain objects: an array or a primitive value replaces the old one as is.
// With keepIdentities, an incoming field deeply equal to the old one keeps
// the old one's identity, and a changed one the identities of its unchanged
// parts (keepDeepIdentity)
export function mergeValue(data, oldData, { keepIdentities = false } = {}) {
  const oldValue = oldData && oldData.value;
  if (!isPlainObject(data.value) || !isPlainObject(oldValue)) {
    return data;
  }
  const incoming = keepIdentities ? keepFieldIdentities(oldValue, data.value) : data.value;
  const value = mergeShallow(oldValue, incoming);
  if (value === data.value) {
    return data;
  }
  return { ...data, value };
}

// the value with each field deeply equal to the old one's replaced by it
// (and a changed one sharing its unchanged parts): the value itself if
// nothing is replaced
function keepFieldIdentities(oldValue, value) {
  let result = value;
  for (const [key, field] of Object.entries(value)) {
    const kept = keepDeepIdentity(oldValue[key], field);
    if (kept !== field) {
      if (result === value) {
        result = { ...value };
      }
      result[key] = kept;
    }
  }
  return result;
}

// merge the new data's metadata over the old one's: the metadata accumulates
// within a session (the caller sees to the session)
export function mergeMetadata(data, oldData) {
  const metadata = mergeShallow(oldData && oldData.metadata, data.metadata);
  if (metadata === data.metadata) {
    return data;
  }
  return { ...data, metadata };
}

// interactions //
export function buildBaseInteraction(args) {
  const { role, type, items, ...rest } = args;
  const payload = {
    type: type === 'viewable' ? 'viewable_impression' : type,
    context: {
      custom_context: trimObj({
        property: role,
      }),
    },
  };

  if (isPerformanceEventType(type)) {
    if (areProducts(role, items)) {
      payload.product_ids = (items || []).map(v => typeof v === 'string' ? v : v.product_id).filter(v => v);
    } else {
      payload.product_ids = [];
      payload.context.custom_context.items = (items || []).map(v => v.text || v.id || v);
    }
  }

  switch (type) {
    case EVENT_TYPE.SUBMIT:
      payload.context.custom_context.value = args.value;
      break;
    case EVENT_TYPE.FEEDBACK:
      payload.context.custom_context.value = payload.value = args.value;
      payload.context.custom_context.result_type = payload.result_type = args.result_type;
      break;
    case EVENT_TYPE.HEARTBEAT:
      payload.type = 'custom';
      payload.custom_action_name = 'heartbeat';
      break;
    case EVENT_TYPE.GENERIC_CLICK:
      payload.type = 'custom';
      payload.custom_action_name = 'generic_click';
      payload.context.custom_context.href = args.href;
      break;
  }

  return trimObj(payload);
}

function areProducts(role, items = []) {
  return isProductRole(role) || (items.length > 0 && typeof items[0] === 'object' && items[0].product_id);
}

export function writeSessionInfoToInteraction(payload, args) {
  const { session } = args && args.data || {};
  if (!session) {
    return payload;
  }
  const now = args.now || Date.now();
  const { requestAt } = getSessionContext(session);
  return mergeInteractions(payload, {
    context: {
      custom_context: {
        session_id: session.uuid,
        session_elapsed: now - session.startAt,
        session_request_elapsed: requestAt ? now - requestAt : undefined,
      },
    },
  });
}

export function writeMetadataToInteraction(payload, { data } = {}) {
  const metadata = data && data.metadata;
  if (!metadata) {
    return payload;
  }
  return mergeInteractions(payload, {
    context: {
      custom_context: metadata,
    },
  });
}

export function writeAffiliationInfoToInteraction(payload, args) {
  if (args.role !== ROLE.AFFILIATION) {
    return payload;
  }
  const { items } = args;
  const channel = (items[0] && items[0].channel) || undefined;
  const positions = items.map(v => v.position);
  return mergeInteractions(payload, {
    context: {
      custom_context: {
        channel,
        positions,
      },
    },
  });
}

export function writeAnswerInfoToInteraction(payload, args) {
  payload = writeAnswerClickInfoToInteraction(payload, args);
  payload = writeEventTargetToInteraction(payload, args);
  return payload;
}

export function writeAnswerClickInfoToInteraction(payload, args) {
  if (args.role !== ROLE.ANSWER) {
    return payload;
  }
  const { items = [] } = args;
  return mergeInteractions(payload, {
    context: {
      custom_context: {
        urls: items.map(item => item.url),
        texts: items.map(item => item.text),
        class_names: items.map(item => item.className),
        attributes: items.map(item => item.attributes),
      },
    },
  });
}

export function writeEventTargetToInteraction(payload, { event_target } = {}) {
  if (!event_target) {
    return payload;
  }
  return mergeInteractions(payload, {
    context: {
      custom_context: {
        event_target,
      },
    },
  });
}
