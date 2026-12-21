// the browser-free composition: core + workflows, no UI
import MisoClient from '@miso.ai/client-sdk/detached/node.js';
import { PrngRunner, scenarios, describeRequest, describeAction, splitDataEvent, summarize, describeDiffEntry, formatPath, stringify, DIFF_MARKS } from '@miso.ai/client-sdk-workflow/test-tools';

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
const configurationsElement = document.querySelector('#configurations ul');
const copySeedButton = document.getElementById('copy-seed');
const lockSeedButton = document.getElementById('lock-seed');

const scenario = scenarios[mainElement.dataset.workflow];
const runner = new PrngRunner(MisoClient, scenario, { seed, operations });
window.runner = runner;

seedElement.textContent = runner.seed;
configurationsElement.innerHTML = renderConfigurations(runner.configurations);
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
let failureCount = 0;

runner.on('step', step => {
  eventCount += step.events.length;
  errorCount += step.errors.length;
  failureCount += step.failures.length;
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
    const problems = [
      errorCount && `${errorCount} error(s)`,
      failureCount && `${failureCount} failed check(s)`,
    ].filter(Boolean).join(', ');
    resultElement.style.color = problems ? 'red' : 'green';
    resultElement.textContent = problems ? `Done, ${problems}` : 'Done';
  } catch (error) {
    console.error(error);
    resultElement.style.color = 'red';
    resultElement.textContent = `Failed: ${error.message}`;
  }
})();

// render //
// the special configurations the run's options stand for
function renderConfigurations(configurations) {
  if (!configurations.length) {
    return `<li class="none">(default)</li>`;
  }
  return configurations.map(configuration => `<li>${escapeHtml(configuration)}</li>`).join('');
}

function renderStep({ index, phase, type, label, events, errors, pending, failures }) {
  return `
    <tr data-type="${type}" data-phase="${phase}"${failures.length ? ' data-failed' : ''}>
      <td>${index}</td>
      <td>${escapeHtml(label)}</td>
      <td colspan="2">${renderEvents(events, errors)}</td>
      <td class="pending">${renderPending(pending)}</td>
      <td class="checks">${renderFailures(failures)}</td>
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

function renderDataEvent(event) {
  const { workflow, action, request, data } = splitDataEvent(event);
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

function renderDiffEntry(entry) {
  const { type, path } = entry;
  return `<div class="entry" data-type="${type}"><span class="mark">${DIFF_MARKS[type]}</span> <span class="path">${escapeHtml(formatPath(path))}</span>${escapeHtml(describeDiffEntry(entry))}</div>`;
}

function renderPending(pending) {
  if (!pending.length) {
    return `<span class="none">(none)</span>`;
  }
  return pending.map(request => `<div>${escapeHtml(describeRequest(request))}</div>`).join('');
}

// blank when every check passed
function renderFailures(failures) {
  return failures.map(({ check, message }) => `<div class="failure"><span class="check">${escapeHtml(check)}</span> ${escapeHtml(message)}</div>`).join('');
}

function escapeHtml(value = '') {
  return `${value}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function logStep({ index, label, events, errors, failures }) {
  console.log(`[#${index}] ${label}`, ...events, ...errors);
  for (const { check, message } of failures) {
    console.error(`[#${index}] check ${check} failed: ${message}`);
  }
}

function parseRange(value) {
  if (!value) {
    return undefined;
  }
  const [min, max] = value.split('-').map(s => parseInt(s));
  return isNaN(max) ? min : [min, max];
}
