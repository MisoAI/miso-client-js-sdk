/**
 * The default merge policy of updateData(): within a session, data is a
 * partial update of the current data — the value merging one level down —
 * and merges keep identities, so an update changing nothing commits nothing;
 * a response's value fields keep their identity where deep-equal.
 * Exercised on a thread item workflow: a plain base workflow with its data
 * actor off, fed through updateData().
 */
import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { createClient } from './dummy.js';

function setup() {
  const { client } = createClient();
  const workflow = client.workflows.history._getThreadWorkflow('t1');
  let commits = 0;
  workflow._hub.on('data', () => commits++);
  const update = data => workflow.updateData({ session: workflow.session, ...data });
  return { workflow, update, commits: () => commits };
}

test('a partial update merges into the current data, the value one level down', () => {
  const { workflow, update } = setup();
  update({ value: { thread_id: 't1', title: 'A' } });
  update({ value: { title: 'B' } });
  assert.equal(workflow.thread, { thread_id: 't1', title: 'B' });
});

test('a property updated as undefined is cleared', () => {
  const { workflow, update } = setup();
  update({ value: { thread_id: 't1', placeholder: true } });
  update({ value: { placeholder: undefined } });
  assert.is(workflow.thread.placeholder, undefined);
  assert.is(workflow.thread.thread_id, 't1');
});

test('an update changing nothing commits nothing', () => {
  const { workflow, update, commits } = setup();
  update({ value: { thread_id: 't1', title: 'A' } });
  const data = workflow.states.data;
  const count = commits();
  update({ value: { thread_id: 't1', title: 'A' } });
  assert.is(commits(), count);
  assert.is(workflow.states.data, data);
});

test('a complete record is committed as the very record', () => {
  const { workflow, update } = setup();
  update({ value: { thread_id: 't1', title: 'A' } });
  const record = { thread_id: 't1', title: 'B' };
  update({ value: record });
  assert.is(workflow.thread, record);
});

test('a response keeps the identity of the value fields it re-sends unchanged', () => {
  const { workflow, update } = setup();
  const action = { name: 'response' };
  update({ action, value: { thread_id: 't1', tags: ['a'], author: { name: 'X' } } });
  const { tags, author } = workflow.thread;
  // deep-equal, but new objects: as an API response re-sends them
  update({ action, value: { thread_id: 't1', tags: ['a'], author: { name: 'Y' } } });
  assert.is(workflow.thread.tags, tags);
  assert.is.not(workflow.thread.author, author);
  assert.equal(workflow.thread.author, { name: 'Y' });
});

test('a response re-sending everything unchanged commits nothing', () => {
  const { workflow, update, commits } = setup();
  const action = { name: 'response' };
  update({ action, value: { thread_id: 't1', tags: ['a'] } });
  const data = workflow.states.data;
  const count = commits();
  update({ action, value: { thread_id: 't1', tags: ['a'] } });
  assert.is(commits(), count);
  assert.is(workflow.states.data, data);
});

test('a propagated record is committed as the very record, deep-equal fields included', () => {
  const { workflow, update } = setup();
  const action = { name: 'propagate' };
  update({ action, value: { thread_id: 't1', tags: ['a'] } });
  const record = { thread_id: 't1', tags: ['a'], title: 'B' };
  update({ action, value: record });
  assert.is(workflow.thread, record);
});

test('the request is not kept in the data, but rides the data event', () => {
  const { workflow, update } = setup();
  const events = [];
  workflow.on('data', event => events.push(event));
  const request = { type: 'test' };
  update({ request, value: { thread_id: 't1' } });
  assert.is(workflow.states.data.request, undefined);
  assert.is(events[events.length - 1].request, request);
});

test.run();
