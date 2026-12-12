import { trimObj } from '@miso.ai/commons';

const TRACKED = Symbol.for('miso:tracked');

export function isTracked(event) {
  return !!event[TRACKED];
}

export function markAsTracked(event) {
  event[TRACKED] = true;
}

// default item identity across item types (product, question option, article, ...)
// overridable per role via tracker options: { itemKey: item => ... }
export function defaultItemKey(item) {
  return item.product_id || item.text || item.id || item;
}

const DEFAULT_TRACKER_OPTIONS = Object.freeze({
  impression: Object.freeze({
  }),
  viewable: Object.freeze({
    area: 0.5,
    duration: 1000,
  }),
  click: Object.freeze({
    lenient: false,
  }),
});

function mergeOptions(def, opt) {
  // if opt is falsy then return false, merge otherwise
  return !!opt && { ...def, ...opt };
}

// TODO: don't need this anymore
export function normalizeTrackerOptions(options) {
  // TODO: make this { active: false } to keep it an object
  if (options === false) {
    return false; // turn off all tracking
  }
  if (options === true) {
    options = {};
  }
  if (typeof options !== 'object') {
    throw new Error(`Invalid options: ${options}`);
  }
  const { impression = {}, viewable = {}, click = {}, ...rest } = options;
  return trimObj({
    ...DEFAULT_TRACKER_OPTIONS,
    ...rest,
    impression: mergeOptions(DEFAULT_TRACKER_OPTIONS.impression, impression),
    viewable: mergeOptions(DEFAULT_TRACKER_OPTIONS.viewable, viewable),
    click: mergeOptions(DEFAULT_TRACKER_OPTIONS.click, click),
  });
}
