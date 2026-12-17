/**
 * Convert value to string, except for undefined and null.
 */
export function asString(value) {
  return value !== undefined && value !== null ? `${value}` : value;
}

/**
 * Remove object properties with undefined values and return the object itself.
 */
export function trimObj(obj) {
  if (typeof obj !== 'object') {
    return obj;
  }
  const trimmed = {};
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined) {
      trimmed[k] = obj[k];
    }
  }
  return trimmed;
}

/**
 * Return true if value is a plain object: an object that is not an array.
 */
export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Return true if the two arrays have the same items, or the two objects the
 * same properties, compared by identity. An absent property equals one with
 * an undefined value.
 */
export function shallowEquals(a, b) {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => item === b[i]);
  }
  if (!isPlainObject(a) || !isPlainObject(b)) {
    return false;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] !== b[k]) {
      return false;
    }
  }
  return true;
}

/**
 * Return the old array or object itself if the next one is shallowly equal
 * to it, the next one otherwise: a derived array or object keeps its
 * identity when nothing in it changes.
 */
export function keepIdentity(old, next) {
  return shallowEquals(old, next) ? old : next;
}

/**
 * The deep counterpart of keepIdentity(), for values that come in afresh
 * (e.g. re-sent by every poll): return the old value itself if the next one
 * is deeply equal to it; otherwise the next one, with its parts deeply equal
 * to the old one's — plain objects by key, arrays by index — replaced by
 * them, so that only what changed has a new identity. An absent property
 * equals one with an undefined value.
 */
export function keepDeepIdentity(old, next) {
  if (old === next) {
    return old;
  }
  const arrays = Array.isArray(old) && Array.isArray(next);
  if (!arrays && !(isStrictlyPlainObject(old) && isStrictlyPlainObject(next))) {
    return next;
  }
  let result = next;
  for (const k of arrays ? next.keys() : Object.keys(next)) {
    const value = keepDeepIdentity(old[k], next[k]);
    if (value !== next[k]) {
      if (result === next) {
        result = arrays ? [...next] : { ...next };
      }
      result[k] = value;
    }
  }
  return shallowEquals(old, result) ? old : result;
}

// not an array, nor an instance of a class (Date, Map, ...), of any realm
function isStrictlyPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

/**
 * Shallow-merge the patch over the base, keeping identities for a
 * reactive-friendly outcome: return the base itself if the merge changes
 * nothing, the patch itself if the merge equals it, and a new object only
 * otherwise. A property patched as undefined is cleared. An undefined base
 * or patch leaves the other as is.
 */
export function mergeShallow(base, patch) {
  if (patch === undefined || patch === base) {
    return base;
  }
  if (base === undefined) {
    return patch;
  }
  const merged = { ...base, ...patch };
  if (shallowEquals(merged, base)) {
    return base;
  }
  if (shallowEquals(merged, patch)) {
    return patch;
  }
  return merged;
}

/**
 * Return true if value is undefined or null.
 */
export function isNullLike(value) {
  return value === undefined || value === null;
}

/**
 * Return a new object which has the same set of properties of the given object and their values mapped by the given function.
 */
export function mapValues(obj, fn) {
  const result = {};
  for (const k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      result[k] = fn(obj[k], k);
    }
  }
  return result;
}

/**
 * Get value from a Map if available, compute and set it otherwise.
 */
 export function computeIfAbsent(map, key, fn) {
  if (map.has(key)) {
    return map.get(key);
  }
  const value = fn(key);
  map.set(key, value);
  return value;
}

/**
 * Delegate getters and methods from source object to target object.
 */
export function delegateGetters(target, source, propNames) {
  propNames = typeof propNames === 'string' ? [propNames] : propNames;
  Object.defineProperties(target, propNames.reduce((acc, propName) => {
    acc[propName] = {
      get: () => {
        const value = source[propName];
        return typeof value === 'function' ? value.bind(source) : value;
      },
    };
    return acc;
  }, {}));
}

/**
 * Delegate setters from source object to target object.
 */
export function delegateSetters(target, source, propNames) {
  propNames = typeof propNames === 'string' ? [propNames] : propNames;
  Object.defineProperties(target, propNames.reduce((acc, propName) => {
    acc[propName] = { set: (value) => { source[propName] = value; } };
    return acc;
  }, {}));
}

/**
 * Delegate setters from source object to target object.
 */
export function delegateProperties(target, source, propNames) {
  propNames = typeof propNames === 'string' ? [propNames] : propNames;
  Object.defineProperties(target, propNames.reduce((acc, propName) => {
    acc[propName] = {
      get: () => source[propName],
      set: (value) => { source[propName] = value; },
    };
    return acc;
  }, {}));
}

/**
 * Assign values on target object with Object.defineProperties() from source object.
 */
export function defineValues(target, source) {
  for (const name in source) {
    if (source.hasOwnProperty(name)) {
      Object.defineProperty(target, name, { value: source[name] });
    }
  }
}

/**
 * Offer the constructor a isTypeOf() static method to determine whether an object is a instance of the type that works *across* different script sources.
 */
export function defineTypeByKey(constructor, key) {
  const sym = Symbol.for(key);
  Object.defineProperty(constructor, sym, { value: true });
  Object.defineProperty(constructor, 'isTypeOf', {
    value: (obj) => obj && (obj instanceof constructor) || (typeof obj.constructor === 'function' && obj.constructor[sym] === true)
  });
}
