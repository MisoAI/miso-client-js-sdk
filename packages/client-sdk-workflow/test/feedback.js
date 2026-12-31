import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { STATUS, ROLE, ACTION, VIEW_EVENT } from '../src/index.js';
import { createClient, tick } from './dummy.js';

/**
 * The answer feedback lives in the data layer: the feedback role's mapping
 * reads the root-level `feedback` and writes an edit back into it, so the
 * feedback layout's change view event goes down the data path as a role
 * write, and the tracking goes out off that commit.
 */

function mockAnswer(client, chunks) {
  client.api.ask.questions = async () => ({
    _response: { question_id: 'q1' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        await tick();
        yield chunk;
      }
    },
  });
}

const FINISHED = { question_id: 'q1', answer_stage: 'answer', answer: 'A bowl of ramen.', finished: true };

function feedback(workflow, value) {
  workflow._views._events.emit(`${ROLE.FEEDBACK}:${VIEW_EVENT.CHANGE}`, { value });
}

test('feedback: an edit writes the root-level feedback, keeping the status', async () => {
  const { client, interactions } = createClient();
  mockAnswer(client, [FINISHED]);
  const ask = client.workflows.ask;
  const commits = [];
  ask._hub.on('data', (data, meta) => commits.push([data, meta]));

  ask.query({ q: 'What is miso?' });
  await tick(20);
  const before = ask.states.data;
  assert.is(before.status, STATUS.READY);
  assert.is(before.feedback, undefined);

  feedback(ask, 'helpful');
  const [data, { action }] = commits[commits.length - 1];
  assert.equal(action, { name: ACTION.WRITE, role: ROLE.FEEDBACK, value: 'helpful' });
  assert.equal(data.feedback, { value: 'helpful' });
  assert.is(data.status, STATUS.READY);
  assert.is(data.value, before.value);

  const tracked = interactions.filter(interaction => interaction.type === 'feedback');
  assert.is(tracked.length, 1);
  assert.is(tracked[0].value, 'helpful');
  assert.is(tracked[0].result_type, 'answer');
});

test('feedback: unselecting clears it, tracked as unselected', async () => {
  const { client, interactions } = createClient();
  mockAnswer(client, [FINISHED]);
  const ask = client.workflows.ask;

  const events = [];
  ask.on('feedback', event => events.push(event));

  ask.query({ q: 'What is miso?' });
  await tick(20);
  feedback(ask, 'unhelpful');
  assert.equal(ask.feedback, { value: 'unhelpful' });
  feedback(ask, undefined);

  assert.is(ask.feedback, undefined);
  assert.is(ask.states.data.feedback, undefined);
  // the workflow's feedback event, in its legacy shape
  assert.equal(events.map(({ value, unselected }) => ({ value, unselected })), [
    { value: 'unhelpful', unselected: undefined },
    { value: undefined, unselected: true },
  ]);
  assert.ok('feedback' in ask.states.data); // stated as undefined: cleared
  const values = interactions.filter(interaction => interaction.type === 'feedback').map(interaction => interaction.value);
  assert.equal(values, ['unhelpful', 'unselected']);
});

test('feedback: a write mid-stream keeps the data ongoing, and the stream keeps the feedback', async () => {
  const { client } = createClient();
  let release;
  const gate = new Promise(resolve => release = resolve);
  client.api.ask.questions = async () => ({
    _response: { question_id: 'q1' },
    async *[Symbol.asyncIterator]() {
      await tick();
      yield { question_id: 'q1', answer_stage: 'answer', answer: 'A bowl', finished: false };
      await gate;
      yield FINISHED;
    },
  });
  const ask = client.workflows.ask;

  ask.query({ q: 'What is miso?' });
  await tick(20);
  assert.is(ask.states.data.ongoing, true);

  feedback(ask, 'helpful');
  assert.is(ask.states.data.status, STATUS.READY);
  assert.is(ask.states.data.ongoing, true);

  release();
  await tick(20);
  assert.is(ask.states.data.value.answer, 'A bowl of ramen.');
  assert.is(ask.states.data.ongoing, undefined);
  assert.equal(ask.states.data.feedback, { value: 'helpful' });
});

test('feedback: a new session starts unrated, untracked', async () => {
  const { client, interactions } = createClient();
  mockAnswer(client, [FINISHED]);
  const ask = client.workflows.ask;

  ask.query({ q: 'What is miso?' });
  await tick(20);
  feedback(ask, 'helpful');

  const events = [];
  ask.on('feedback', event => events.push(event));
  ask.query({ q: 'What is natto?' });
  await tick(20);
  assert.is(ask.feedback, undefined);
  assert.is(events.length, 0);
  assert.is(interactions.filter(interaction => interaction.type === 'feedback').length, 1);
});

test('feedback: an edit of a stale session is dropped', async () => {
  const { client, interactions } = createClient();
  mockAnswer(client, [FINISHED]);
  const ask = client.workflows.ask;

  ask.query({ q: 'What is miso?' });
  await tick(20);
  const stale = ask.session;
  ask.query({ q: 'What is natto?' });
  await tick(20);

  ask._views._events.emit(`${ROLE.FEEDBACK}:${VIEW_EVENT.CHANGE}`, { session: stale, value: 'helpful' });
  assert.is(ask.states.data.feedback, undefined);
  assert.is(interactions.filter(interaction => interaction.type === 'feedback').length, 0);
});

test.run();
