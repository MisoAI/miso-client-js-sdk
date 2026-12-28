export function mergeRolesOptions(...optionsList) {
  return optionsList.reduce(_mergeRolesOptions);
}

function _mergeRolesOptions(base, overrides) {
  return Object.freeze({
    ...base,
    ...overrides,
    members: mergeRolesMembers(base.members, overrides.members),
    mappings: Object.freeze({ ...base.mappings, ...overrides.mappings }),
  });
}

function mergeRolesMembers(base = [], overrides = []) {
  return [...new Set([...base, ...overrides])];
}

/**
 * The data mapping of a role: how its views read the data — and, for a role
 * the user edits (e.g. the feedback buttons, the facets), how an edit writes back into
 * it. A mapping is declared in the roles options as one of:
 *
 * - a string: a (dot-separated) path into the data value, e.g. 'thread.title'
 * - a function `(data, view) => slice`
 * - an object `{ read, write }`: `read` either of the above (the role name
 *   when absent), `write` a function `(value, data) => update`, the partial
 *   data update an edit to `value` makes of the current data (see
 *   Workflow#_writeRoleData). A property of the update replaces the current
 *   one as a whole: an edit of a part of it is merged here
 *
 * A role without a mapping reads the value's property of its name.
 *
 * @returns {{ read: Function, write?: Function }}
 */
export function getRoleMapping(roles, role) {
  const mapping = ((roles && roles.mappings) || {})[role] || role;
  if (typeof mapping === 'object') {
    const { read = role, write } = mapping;
    return { read: asReadFunction(read), write };
  }
  return { read: asReadFunction(mapping) };
}

function asReadFunction(fn) {
  switch (typeof fn) {
    case 'function':
      return fn;
    case 'string': {
      const path = fn.split('.');
      return data => path.reduce((value, key) => value === undefined || value === null ? undefined : value[key], data.value);
    }
    default:
      throw new Error(`Invalid mapping function: ${fn}`);
  }
}
