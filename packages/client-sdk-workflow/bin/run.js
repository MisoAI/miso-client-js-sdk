#!/usr/bin/env node
// Runs a workflow scenario through the PRNG runner and prints the outcome,
// step by step: the same run as the PRNG page of the demo, for a seed.
//
//   npm run workflow -- --seed 123            (from the repo root)
//   npm run workflow -- --seed 123 --ops 10-40 --data
//   npm run workflow -- --seed 123 --json > run.json
import { parseArgs } from 'node:util';
// the browser-free composition: core + workflows, no UI (as the PRNG page)
import MisoClient from '@miso.ai/client-sdk/detached/node.js';
import { PrngRunner, scenarios, formatStep, splitDataEvent } from '../src/test-tools/index.js';

const USAGE = `Usage: npm run workflow -- [options]

Options:
  --seed <n>          the seed of the run (random if omitted)
  --ops <n | min-max> the number of user operations (default: 5-20)
  --scenario <name>   the scenario to run: ${Object.keys(scenarios).join(', ')} (default: ask)
  --data              print the full data of each data event
  --summary           print the summary only, no steps
  --json              print the steps as JSON
  -h, --help          show this help`;

const { values: args } = parseArgs({
  options: {
    seed: { type: 'string' },
    ops: { type: 'string' },
    scenario: { type: 'string', default: 'ask' },
    data: { type: 'boolean', default: false },
    summary: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

const scenario = scenarios[args.scenario];
if (!scenario) {
  console.error(`Unknown scenario: ${args.scenario}\n\n${USAGE}`);
  process.exit(2);
}

const seed = args.seed !== undefined ? parseInt(args.seed) : undefined;
if (args.seed !== undefined && isNaN(seed)) {
  console.error(`Invalid seed: ${args.seed}`);
  process.exit(2);
}

const runner = new PrngRunner(MisoClient, scenario, { seed, operations: parseRange(args.ops) });
const print = args.json || args.summary ? () => {} : step => console.log(formatStep(step, { data: args.data }) + '\n');
runner.on('step', print);

let failure;
try {
  await runner.run();
} catch (error) {
  failure = error;
}

const { steps } = runner;
const errorCount = steps.reduce((sum, step) => sum + step.errors.length, 0);
const failureCount = steps.reduce((sum, step) => sum + step.failures.length, 0);
const summary = {
  seed: runner.seed,
  scenario: scenario.name,
  options: JSON.stringify(runner.options),
  configurations: runner.configurations.join('; ') || '(default)',
  operations: runner.operationCount,
  steps: steps.length,
  events: steps.reduce((sum, step) => sum + step.events.length, 0),
  requests: MisoClient.lorem.requests.length,
  errors: errorCount,
  failures: failureCount,
  result: failure ? `failed: ${failure.message}` : errorCount || failureCount ? `done, ${describeProblems(errorCount, failureCount)}` : 'done',
};

if (args.json) {
  // the request payloads carry run-specific identities (anonymous_id, the
  // context's uuid and timestamps), so the JSON of a seed differs there
  console.log(JSON.stringify({ summary, steps: steps.map(toJson) }, sessionReplacer, 2));
} else {
  console.log(Object.entries(summary).map(([key, value]) => `${key}: ${value}`).join('\n'));
  failure && console.error(failure);
}

process.exit(failure || errorCount || failureCount ? 1 : 0);

function describeProblems(errorCount, failureCount) {
  return [
    errorCount && `${errorCount} error(s)`,
    failureCount && `${failureCount} failed check(s)`,
  ].filter(Boolean).join(', ');
}

// the event plumbing left out, as on the page, so the output of a seed is
// the same on every run
function toJson({ events, errors, ...step }) {
  return {
    ...step,
    events: events.map(event => {
      if (event._event !== 'data') {
        return event;
      }
      const { workflow, action, request, diff, data } = splitDataEvent(event);
      return { workflow, _event: 'data', action, request, data, diff };
    }),
    errors: errors.map(({ workflow, error }) => ({ workflow, error: error && error.message || `${error}` })),
  };
}

function sessionReplacer(key, value) {
  return key === 'session' && value ? `#${value.index}` : value;
}

function parseRange(value) {
  if (!value) {
    return undefined;
  }
  const [min, max] = value.split('-').map(s => parseInt(s));
  return isNaN(max) ? min : [min, max];
}
