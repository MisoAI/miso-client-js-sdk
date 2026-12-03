import { trimObj, isPlainObject, mergeShallow, mergeApiPayloads, mergeInteractions } from '@miso.ai/commons';
import { STATUS, ROLE, EVENT_TYPE, REQUEST_TYPE, QUESTION_SOURCE, isPerformanceEventType, isProductRole } from '../constants.js';
import { fields } from '../actor/index.js';

// role mappings //
export function mappingSortData(_, { hub, workflowOptions = {} } = {}) {
  const { sort: { options = [] } = {} } = workflowOptions.filters || {};
  if (!options.length) {
    return [];
  }
  const { sort } = hub.states[fields.filters()] || {};
  const selectedField = (sort && sort.field) || findDefaultSortOption(options).field;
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

// Fill in the miso_id from the request, for a response without one: a
// request forged off an earlier response carries that response's miso_id
// (e.g. the hybrid search answer section's polling, off the query's search
// response — the polled answers carry none)
export function writeMisoIdFromRequest(data) {
  const { request, value } = data;
  const miso_id = request && request.miso_id;
  if (!miso_id || !value || value.miso_id) {
    return data;
  }
  return {
    ...data,
    value: {
      ...value,
      miso_id,
    },
  };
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

export function retainFacetCountsInData(data, currentFacetCounts) {
  if (!currentFacetCounts) {
    return data;
  }
  const { status, value } = data;
  switch (status) {
    case STATUS.INITIAL:
    case STATUS.LOADING:
      break;
    default:
      return data;
  }
  if (value && value.facet_counts) {
    return data;
  }
  return {
    ...data,
    value: {
      ...value,
      facet_counts: currentFacetCounts,
    },
  };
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

export function concatItemsFromMoreResponse(newData, oldData, { role = ROLE.PRODUCTS } = {}) {
  if (newData.status === STATUS.LOADING) {
    return oldData;
  }
  const { [role]: oldProducts = [], facet_counts, total, root_miso_id } = oldData.value;
  const { [role]: newProducts = [] } = newData.value;
  // keep old exhaustion flag, just in case
  // TODO

  // use old values of facet_counts and total, for they are affected by product_id exclusion
  return {
    ...newData,
    value: {
      ...newData.value,
      facet_counts,
      total,
      root_miso_id,
      [role]: [...oldProducts, ...newProducts],
    },
  }
}

export function writeExhaustionToData(data, { role = ROLE.PRODUCTS } = {}) {
  const { status, request, value } = data;
  // keep track of the exhaustion state
  if (status !== STATUS.READY || !request || !value) {
    return data;
  }
  const { [role]: items } = value;
  if (!items) {
    return data;
  }
  const { rows } = request.payload;
  const { length } = items;
  const exhausted = length < rows;
  if (!exhausted) {
    return data;
  }
  return {
    ...data,
    exhausted: true,
  };
}

// Track the exhaustion state off the response's own word: a paged response
// that carries `has_more` states its exhaustion as a fact, unlike the
// items-fewer-than-rows inference of writeExhaustionToData.
export function writeHasMoreExhaustionToData(data) {
  const { status, value } = data;
  if (status !== STATUS.READY || !value || value.has_more !== false) {
    return data;
  }
  return {
    ...data,
    exhausted: true,
  };
}

export function carryOverQuestionIdToData(data, oldData) {
  const { question_id } = (oldData && oldData.value) || {};
  if (!question_id) {
    return data;
  }
  return {
    ...data,
    value: {
      ...data.value,
      question_id,
    },
  };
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
// plain objects: an array or a primitive value replaces the old one as is
export function mergeValue(data, oldData) {
  const oldValue = oldData && oldData.value;
  if (!isPlainObject(data.value) || !isPlainObject(oldValue)) {
    return data;
  }
  const value = mergeShallow(oldValue, data.value);
  if (value === data.value) {
    return data;
  }
  return { ...data, value };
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
  return mergeInteractions(payload, {
    context: {
      custom_context: {
        session_id: session.uuid,
        session_elapsed: now - session.startAt,
        session_request_elapsed: session.meta.requestAt ? now - session.meta.requestAt : undefined,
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
