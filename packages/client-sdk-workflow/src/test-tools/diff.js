// Diffs two data states by identity: values are equal iff `===`. Where two
// objects (or arrays) differ in identity, the diff goes into them, so a path
// tells where a new value came in; an object of a new identity, deep-equal
// to the old one, is reported as such (`identity`), once at its top — the
// merges are to keep equal objects identical, so that is worth seeing.
//
// Returns a list of `{ type, path, before, after }`, type being one of
// `add`, `remove`, `change`, `identity`, path an array of keys.
//
// `atomic` names the keys whose values are compared without going into them
// (e.g. the session), at any depth.
export function diff(before, after, { atomic = [] } = {}) {
  const entries = [];
  _diff(before, after, [], new Set(atomic), entries);
  return entries;
}

function _diff(before, after, path, atomic, entries) {
  if (before === after) {
    return;
  }
  const key = path[path.length - 1];
  if (atomic.has(key) || !isContainer(before) || !isContainer(after) || Array.isArray(before) !== Array.isArray(after)) {
    entries.push({ type: 'change', path, before, after });
    return;
  }
  const count = entries.length;
  const keys = Array.isArray(after) ?
    range(Math.max(before.length, after.length)) :
    union(Object.keys(before), Object.keys(after));
  for (const k of keys) {
    const inBefore = hasKey(before, k);
    const inAfter = hasKey(after, k);
    if (inBefore && !inAfter) {
      entries.push({ type: 'remove', path: [...path, k], before: before[k] });
    } else if (!inBefore && inAfter) {
      entries.push({ type: 'add', path: [...path, k], after: after[k] });
    } else {
      _diff(before[k], after[k], [...path, k], atomic, entries);
    }
  }
  // nothing but identity changes underneath: deep-equal, reported once here
  if (entries.slice(count).every(({ type }) => type === 'identity')) {
    entries.splice(count, entries.length - count, { type: 'identity', path, before, after });
  }
}

// a property set to undefined counts as absent, as in the merge policy
function hasKey(object, key) {
  return Array.isArray(object) ? key < object.length : object[key] !== undefined;
}

function isContainer(value) {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return true;
  }
  // a plain object, of any realm (e.g. parsed by a Response of another one)
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function union(a, b) {
  return [...new Set([...a, ...b])];
}

function range(n) {
  return [...Array(n).keys()];
}
