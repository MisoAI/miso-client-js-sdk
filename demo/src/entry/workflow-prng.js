// the browser-free composition: core + workflows, no UI
import MisoClient from '@miso.ai/client-sdk/detached/node.js';
import { PrngRunner, describeRequest } from '../prng/runner.js';
import ask from '../prng/ask.js';

const SCENARIOS = { ask };

const urlParams = new URLSearchParams(window.location.search);
const seedInUrl = urlParams.has('seed');
const seed = parseInt(urlParams.get('seed')) || undefined;
// the number of user operations: ?ops=30 or ?ops=10-40,
// defaulting to 5-20
const operations = parseRange(urlParams.get('ops'));

const mainElement = document.getElementById('main');
const tbodyElement = document.querySelector('#steps tbody');
const seedElement = document.getElementById('seed');
const resultElement = document.getElementById('result');
const stepCountElement = document.getElementById('step-count');
const operationCountElement = document.getElementById('operation-count');
const eventCountElement = document.getElementById('event-count');
const requestCountElement = document.getElementById('request-count');
const copySeedButton = document.getElementById('copy-seed');
const lockSeedButton = document.getElementById('lock-seed');

const scenario = SCENARIOS[mainElement.dataset.workflow];
const runner = new PrngRunner(MisoClient, scenario, { seed, operations });
window.runner = runner;

seedElement.textContent = runner.seed;
copySeedButton.addEventListener('click', () => navigator.clipboard.writeText(`${runner.seed}`));
if (seedInUrl) {
  lockSeedButton.style.display = 'none';
} else {
  lockSeedButton.addEventListener('click', () => {
    urlParams.set('seed', runner.seed);
    window.location.search = urlParams.toString();
  });
}

let operationCount = 0;
let eventCount = 0;
let errorCount = 0;

runner.on('step', step => {
  eventCount += step.events.length;
  errorCount += step.errors.length;
  step.type === 'operation' && operationCount++;
  stepCountElement.textContent = `${step.index}`;
  operationCountElement.textContent = `${operationCount} / ${runner.operationCount}`;
  eventCountElement.textContent = `${eventCount}`;
  requestCountElement.textContent = `${MisoClient.lorem.requests.length}`;
  tbodyElement.insertAdjacentHTML('beforeend', renderStep(step));
  logStep(step);
});

(async () => {
  try {
    await runner.run();
    resultElement.style.color = errorCount ? 'red' : 'green';
    resultElement.textContent = errorCount ? `Done, ${errorCount} error(s)` : 'Done';
  } catch (error) {
    console.error(error);
    resultElement.style.color = 'red';
    resultElement.textContent = `Failed: ${error.message}`;
  }
})();

// render //
function renderStep({ index, phase, type, label, events, errors, pending }) {
  return `
    <tr data-type="${type}" data-phase="${phase}">
      <td>${index}</td>
      <td>${escapeHtml(label)}</td>
      <td colspan="2">${renderEvents(events, errors)}</td>
      <td class="pending">${renderPending(pending)}</td>
    </tr>
  `;
}

// one row per event, its diff by its side: the cell spans the data events
// and diff columns
function renderEvents(events, errors) {
  if (!events.length && !errors.length) {
    return `<span class="none">(none)</span>`;
  }
  return `<div class="events">${[
    ...events.map(event => renderEvent(event) + renderDiff(event)),
    ...errors.map(({ workflow, error }) => `<div class="event error full">${escapeHtml(workflow || '')} error: ${escapeHtml(error && error.message || `${error}`)}</div>`),
  ].join('')}</div>`;
}

// the event plumbing (ts, preventDefault, ...) is left out, so that the table
// of a seed is the same on every run
function renderEvent(event) {
  return event._event === 'data' ? renderDataEvent(event) : renderLifecycleEvent(event);
}

function renderLifecycleEvent({ workflow, _event }) {
  return `
    <div class="event lifecycle" data-event="${_event}">
      <div class="head">
        <span class="workflow">${escapeHtml(workflow)}</span>
        <span class="action">${_event === 'create' ? 'created' : 'destroyed'}</span>
      </div>
    </div>
  `;
}

function renderDataEvent({ workflow, _event, _action, ts, defaultPrevented, preventDefault, action, request, diff, ...data }) {
  const { status, ongoing } = data;
  return `
    <div class="event">
      <div class="head">
        <span class="workflow">${escapeHtml(workflow)}</span>
        <span class="action">${escapeHtml(describeAction(action))}</span>
        <span class="status" data-status="${status}">${status}${ongoing ? ' · ongoing' : ''}</span>
        <span class="summary">${escapeHtml(summarize(data))}</span>
      </div>
      <details>
        <summary>data</summary>
        <pre>${escapeHtml(stringify({ action, request, ...data }))}</pre>
      </details>
    </div>
  `;
}

function renderDiff({ _event, diff }) {
  if (_event !== 'data') {
    return `<div class="diff"></div>`;
  }
  if (!diff.length) {
    return `<div class="diff"><span class="none">(no change)</span></div>`;
  }
  return `<div class="diff">${diff.map(renderDiffEntry).join('')}</div>`;
}

const DIFF_MARKS = {
  add: '+',
  remove: '−',
  change: '~',
  identity: '≡',
};

function renderDiffEntry({ type, path, before, after }) {
  const key = path[path.length - 1];
  let text;
  switch (type) {
    case 'add':
      text = ` = ${formatValue(after, key)}`;
      break;
    case 'remove':
      text = ` (was ${formatValue(before, key)})`;
      break;
    case 'change':
      text = `: ${formatValue(before, key)} → ${formatValue(after, key)}`;
      break;
    case 'identity':
      text = ` ${formatValue(after, key)} (new identity, deep-equal)`;
      break;
  }
  return `<div class="entry" data-type="${type}"><span class="mark">${DIFF_MARKS[type]}</span> <span class="path">${escapeHtml(formatPath(path))}</span>${escapeHtml(text)}</div>`;
}

function formatPath(path) {
  if (!path.length) {
    return '(root)';
  }
  return path.reduce((acc, k) => typeof k === 'number' ? `${acc}[${k}]` : acc ? `${acc}.${k}` : k, '');
}

// a short, run-independent rendition of a value
function formatValue(value, key) {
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

function renderPending(pending) {
  if (!pending.length) {
    return `<span class="none">(none)</span>`;
  }
  return pending.map(request => `<div>${escapeHtml(describeRequest(request))}</div>`).join('');
}

function describeAction(action) {
  if (!action) {
    return '(no action)';
  }
  const { name, role, value } = action;
  return name === 'write' ? `write ${role}=${value === undefined ? '(unset)' : value}` : name;
}

// the gist of the data: what tells one commit from another
function summarize({ value, error, feedback }) {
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

function stringify(data) {
  // session and request objects are verbose but stable: keep them brief
  return JSON.stringify(data, (key, value) => {
    if (key === 'session' && value) {
      return `#${value.index}`;
    }
    return value;
  }, 2);
}

function escapeHtml(value = '') {
  return `${value}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function logStep({ index, label, events, errors }) {
  console.log(`[#${index}] ${label}`, ...events, ...errors);
}

function parseRange(value) {
  if (!value) {
    return undefined;
  }
  const [min, max] = value.split('-').map(s => parseInt(s));
  return isNaN(max) ? min : [min, max];
}
