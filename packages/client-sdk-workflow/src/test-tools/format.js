// Run-independent renditions of what a PrngRunner records: the event plumbing
// (ts, preventDefault, ...) is left out and the sessions are cut short, so
// the output of a seed is the same on every run.

export function describeRequest(request) {
  if (!request) {
    return '(unknown request)';
  }
  const { key, method, url } = request;
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch (_) {}
  return `#${key} ${method} ${path}`;
}

export function describeAction(action) {
  if (!action) {
    return '(no action)';
  }
  const { name, role, value } = action;
  return name === 'write' ? `write ${role}=${value === undefined ? '(unset)' : value}` : name;
}

// Splits a data event into its plumbing and its data
export function splitDataEvent({ workflow, _event, _action, ts, defaultPrevented, preventDefault, action, request, diff, ...data }) {
  return { workflow, action, request, diff, data };
}

// the gist of the data: what tells one commit from another
export function summarize({ value, error, feedback }) {
  const parts = [];
  if (value) {
    const { question_id, answer_stage, answer, finished, revision, sources, followup_questions } = value;
    question_id && parts.push(`qid=${question_id.slice(0, 8)}`);
    answer_stage && parts.push(`stage=${answer_stage}`);
    answer !== undefined && parts.push(`answer=${answer.length}ch`);
    finished !== undefined && parts.push(`finished=${finished}`);
    revision !== undefined && parts.push(`rev=${revision}`);
    sources && parts.push(`sources=${sources.length}`);
    followup_questions && parts.push(`follow-ups=${followup_questions.length}`);
  }
  feedback !== undefined && parts.push(`feedback=${feedback}`);
  error && parts.push(`error=${error.message || error}`);
  return parts.join(' ');
}

export const DIFF_MARKS = Object.freeze({
  add: '+',
  remove: '−',
  change: '~',
  identity: '≡',
});

// the text of a diff entry after its mark and path
export function describeDiffEntry({ type, path, before, after }) {
  const key = path[path.length - 1];
  switch (type) {
    case 'add':
      return ` = ${formatValue(after, key)}`;
    case 'remove':
      return ` (was ${formatValue(before, key)})`;
    case 'change':
      return `: ${formatValue(before, key)} → ${formatValue(after, key)}`;
    case 'identity':
      return ` ${formatValue(after, key)} (new identity, deep-equal)`;
  }
  return '';
}

export function formatPath(path) {
  if (!path.length) {
    return '(root)';
  }
  return path.reduce((acc, k) => typeof k === 'number' ? `${acc}[${k}]` : acc ? `${acc}.${k}` : k, '');
}

// a short, run-independent rendition of a value
export function formatValue(value, key) {
  if (key === 'session' && value) {
    return `#${value.index}`;
  }
  if (typeof value === 'string') {
    return value.length > 40 ? `${JSON.stringify(value.slice(0, 40))}… (${value.length}ch)` : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.length}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    return `{${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ', …' : ''}}`;
  }
  return `${value}`;
}

// session objects are verbose but stable: keep them brief
export function stringify(data, space = 2) {
  return JSON.stringify(data, (key, value) => {
    if (key === 'session' && value) {
      return `#${value.index}`;
    }
    return value;
  }, space);
}

// A step as plain text: the step line, then its events (each with its diff),
// errors, and pending requests, indented
export function formatStep({ index, phase, type, label, events, errors, pending, failures = [] }, { data = false } = {}) {
  const lines = [`[#${index}] ${phase} · ${type} · ${label}`];
  for (const event of events) {
    if (event._event !== 'data') {
      lines.push(`  ${event.workflow} ${event._event === 'create' ? 'created' : 'destroyed'}`);
      continue;
    }
    const { workflow, action, request, diff, data: eventData } = splitDataEvent(event);
    const { status, ongoing } = eventData;
    const summary = summarize(eventData);
    lines.push(`  ${workflow} ${describeAction(action)} [${status}${ongoing ? ' · ongoing' : ''}]${summary ? ` ${summary}` : ''}`);
    if (!diff.length) {
      lines.push(`    (no change)`);
    }
    for (const entry of diff) {
      lines.push(`    ${DIFF_MARKS[entry.type]} ${formatPath(entry.path)}${describeDiffEntry(entry)}`);
    }
    if (data) {
      lines.push(...stringify({ action, request, ...eventData }).split('\n').map(line => `    | ${line}`));
    }
  }
  for (const { workflow, error } of errors) {
    lines.push(`  ! ${workflow || ''} error: ${error && error.message || `${error}`}`);
  }
  for (const { check, message } of failures) {
    lines.push(`  ✗ check ${check}: ${message}`);
  }
  if (pending.length) {
    lines.push(`  pending: ${pending.map(describeRequest).join(', ')}`);
  }
  return lines.join('\n');
}
