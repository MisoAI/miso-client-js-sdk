import { kebabToSnake } from '@miso.ai/commons';

export const DEFAULT_UNIT_ID = 'default';

export const ROLE = Object.freeze({
  CONTAINER: 'container',
  BANNER: 'banner',
  QUERY: 'query',
  FEEDBACK: 'feedback',
  PRODUCTS: 'products',
  CATEGORIES: 'categories',
  ATTRIBUTES: 'attributes',
  RESULTS: 'results',
  ITEMS: 'items',
  QUESTION: 'question',
  ANSWER: 'answer',
  REASONING: 'reasoning',
  REASONING_BOX: 'reasoning_box',
  IMAGES: 'images',
  SOURCES: 'sources',
  RELATED_RESOURCES: 'related_resources',
  FOLLOW_UP_QUESTIONS: 'follow_up_questions',
  QUERY_SUGGESTIONS: 'query_suggestions',
  RELATED_QUESTIONS: 'related_questions',
  AFFILIATION: 'affiliation',
  KEYWORDS: 'keywords',
  FACETS: 'facets',
  TOTAL: 'total',
  MORE: 'more',
  SORT: 'sort',
  ERROR: 'error',
  THREADS: 'threads',
  NEW_THREAD: 'new_thread',
  MESSAGES: 'messages',
  TITLE: 'title',
  RENAME: 'rename',
  DELETE: 'delete',
  SUBSCRIPTION: 'subscription',
  FAVORITE: 'favorite',
});

const DATA_ROLE_SET = new Set([
  ROLE.PRODUCTS,
  ROLE.CATEGORIES,
  ROLE.ATTRIBUTES,
  ROLE.RESULTS,
  ROLE.ITEMS,
  ROLE.QUESTION,
  ROLE.ANSWER,
  ROLE.REASONING,
  ROLE.IMAGES,
  ROLE.SOURCES,
  ROLE.RELATED_RESOURCES,
  ROLE.FOLLOW_UP_QUESTIONS,
  ROLE.QUERY_SUGGESTIONS,
  ROLE.RELATED_QUESTIONS,
  ROLE.AFFILIATION,
  ROLE.FACETS,
  ROLE.TOTAL,
  ROLE.THREADS,
  ROLE.MESSAGES,
]);

export function isDataRole(role) {
  return DATA_ROLE_SET.has(role);
}

const PRODUCT_ROLE_SET = new Set([
  ROLE.PRODUCTS,
  ROLE.IMAGES,
  ROLE.SOURCES,
  ROLE.RELATED_RESOURCES,
]);

export function isProductRole(role) {
  return PRODUCT_ROLE_SET.has(role);
}

// the names of the data update actions the workflows make themselves (the
// local patches name themselves at their call sites). Every updateData() call
// carries an action; one called without (custom data from the integrator) is
// given a request or response action (see Workflow#updateData)
export const ACTION = Object.freeze({
  // a new session's first commit, wiping the data (see Workflow#restart)
  RESET: 'reset',
  // a request's loading commit (see Workflow#_request)
  REQUEST: 'request',
  // a response to a request, or data standing in for one
  RESPONSE: 'response',
  // an edit of a writable role (see Workflow#_writeRoleData)
  WRITE: 'write',
  // the filters given by the integrator (see SearchBasedWorkflow#refine)
  REFINE: 'refine',
  // state dispatched into a subworkflow by its superworkflow: a record into
  // an item subworkflow, the search's into the hybrid search answer section
  PROPAGATE: 'propagate',
  // a new session's placeholder thread commit, the conversation's
  // new-thread mode (see Conversation#_loadPlaceholder)
  LOAD_PLACEHOLDER: 'load-placeholder',
  // local patches of the chat-history workflows' data (Conversation, History)
  SEND: 'send',
  PATCH_LIVE_MESSAGE: 'patch-live-message',
  RESOLVE_LIVE_MESSAGE: 'resolve-live-message',
  PATCH_THREAD: 'patch-thread',
  SELECT: 'select',
  DESELECT: 'deselect',
  DELETE_THREADS: 'delete-threads',
  DELETE_ALL_THREADS: 'delete-all-threads',
  NEW_THREAD: 'new-thread',
  RESOLVE_THREAD: 'resolve-thread',
  TOUCH_THREAD: 'touch-thread',
});

// the names of the view events: what goes on in a view, mostly emitted by its
// layout for the workflow to act on, as opposed to the tracking events
// (EVENT_TYPE)
export const VIEW_EVENT = Object.freeze({
  // an edit of the role's value, carrying the requested one (see
  // Workflow#_writeRoleData)
  CHANGE: 'change',
  // a search box or a button submitted
  SUBMIT: 'submit',
  // an item of a list picked
  SELECT: 'select',
  CLICK: 'click',
  // clicks in the answer content
  CITATION_CLICK: 'citation-click',
  LINK_CLICK: 'link-click',
  FOLLOW_UP_CLICK: 'follow-up-click',
  // the item on display changed, in a carousel-like layout
  DISPLAY: 'display',
  // the element of the view changed, emitted by the view itself
  ELEMENT: 'element',
});

export const EVENT_TYPE = Object.freeze({
  IMPRESSION: 'impression',
  VIEWABLE: 'viewable',
  CLICK: 'click',
  SUBMIT: 'submit',
  FEEDBACK: 'feedback',
  HEARTBEAT: 'heartbeat',
  GENERIC_CLICK: 'generic_click',
});

export const TRACKING_EVENT_TYPES = [
  EVENT_TYPE.IMPRESSION,
  EVENT_TYPE.VIEWABLE,
  EVENT_TYPE.CLICK,
  EVENT_TYPE.SUBMIT,
  EVENT_TYPE.FEEDBACK,
  EVENT_TYPE.HEARTBEAT,
];

export const PERFORMANCE_EVENT_TYPES = [
  EVENT_TYPE.IMPRESSION,
  EVENT_TYPE.VIEWABLE,
  EVENT_TYPE.CLICK,
];

export const DIRECT_TRACKING_EVENT_TYPES = [
  EVENT_TYPE.SUBMIT,
  EVENT_TYPE.HEARTBEAT,
  EVENT_TYPE.GENERIC_CLICK,
];

const PERFORMANCE_EVENT_TYPE_SET = new Set(PERFORMANCE_EVENT_TYPES);

export function isPerformanceEventType(type) {
  return PERFORMANCE_EVENT_TYPE_SET.has(type);
}

export const TRACKING_STATUS = Object.freeze({
  UNTRACKED: 'untracked',
  TRACKING: 'tracking',
  TRIGGERED: 'triggered',
});

export const STATUS = Object.freeze({
  INITIAL: 'initial',
  LOADING: 'loading',
  ERRONEOUS: 'erroneous',
  READY: 'ready',
  ONGOING: 'ongoing',
  DONE: 'done',
  EMPTY: 'empty',
  NONEMPTY: 'nonempty',
  UNANSWERABLE: 'unanswerable',
});

export const QUESTION_SOURCE = Object.freeze({
  ORGANIC: '_organic',
  SUGGESTED_QUESTIONS: '_suggested_questions',
  INLINE_QUESTION_LINK: '_inline_question_link',
  UPDATE: '_update', // generated by the answer-updates monitor
});

export function validateEventType(value) {
  if (TRACKING_EVENT_TYPES.indexOf(value) < 0) {
    throw new Error(`Unrecognized event type: ${value}`);
  }
}

export function validateTrackingStatus(value) {
  if (value !== TRACKING_STATUS.UNTRACKED && value !== TRACKING_STATUS.TRACKING && value !== TRACKING_STATUS.TRIGGERED) {
    throw new Error(`Unrecognized tracking status: ${value}`);
  }
}

export const WORKFLOW_CONFIGURABLE = Object.freeze({
  API: 'api',
  LAYOUTS: 'layouts',
  DATA_PROCESSOR: 'dataProcessor',
  TRACKERS: 'trackers',
  INTERACTIONS: 'interactions',
  FILTERS: 'filters',
  PAGINATION: 'pagination',
  TEMPLATES: 'templates',
});

/**
 * The groups of the history thread list, each listed and paged on its own:
 * every thread, the favorited (starred) threads, and the rest. A threads
 * element picks the group it presents by its `group` attribute.
 *
 * @since 1.14.2
 */
export const THREAD_GROUP = Object.freeze({
  ALL: 'all',
  FAVORITE: 'favorite',
  UNFAVORITE: 'unfavorite',
});

/**
 * The thread operations of the chat-history workflows (the `type` of an
 * operation, as the `thread` events carry it). Each is issued as the request
 * of the snake case of its type on the `threads` API group (THREADS_API_NAME).
 */
export const THREAD_OPERATION = Object.freeze({
  RENAME: 'rename',
  FAVORITE: 'favorite',
  MARK_AS_READ: 'mark-as-read',
  SUBSCRIBE: 'subscribe',
  UNSUBSCRIBE: 'unsubscribe',
  DELETE: 'delete',
  DELETE_ALL: 'delete-all',
});

/**
 * The request names on the `threads` API group (`API.GROUP.THREADS`): the
 * thread list and detail reads, and the thread operations (the snake case of
 * their types, as _applyThreadOperation names their requests) — simple
 * names, interpreted by the data source (source.js) onto the user history
 * API.
 */
export const THREADS_API_NAME = Object.freeze({
  LIST: 'list',
  GET: 'get',
  ...Object.fromEntries(Object.entries(THREAD_OPERATION).map(([key, type]) => [key, kebabToSnake(type)])),
});

export const REQUEST_TYPE = Object.freeze({
  QUERY: 'query',
  REFINE: 'refine',
  MORE: 'more',
  THREAD: 'thread',
  ANSWERS: 'answers',
  THREADS: 'threads',
});
