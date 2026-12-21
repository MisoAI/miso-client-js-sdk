import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { fields } from '../src/actor/index.js';
import { createClient, tick } from './dummy.js';

/**
 * The hybrid search's answer section: a subworkflow with a hub of its own,
 * forwarding its tracker events to the hybrid search.
 */

test('hybrid search: answer section interactions carry the answer section\'s miso_id', async () => {
  const { client, interactions } = createClient();
  const hybridSearch = client.workflows.hybridSearch;
  const answer = hybridSearch._answer;
  const { session } = answer;

  // the views render off each workflow's own data: the results' view states
  // on the hybrid search's hub, the answer section's on its own
  hybridSearch._hub.update(fields.view('products'), { session: hybridSearch.session, miso_id: 'results' });
  answer._hub.update(fields.view('sources'), { session, miso_id: 'answer' });

  answer._views.trackers.sources.click([{ product_id: 'p1' }]);
  assert.is(interactions.length, 1);
  assert.is(interactions[0].miso_id, 'answer');

  hybridSearch.trackers.products.click([{ product_id: 'p2' }]);
  assert.is(interactions.length, 2);
  assert.is(interactions[1].miso_id, 'results');
});

test('hybrid search: the answer section carries the query\'s miso_id over to the polled answers', async () => {
  const { client, calls } = createClient();
  client.api.ask.search = async (payload) => {
    calls.push(`POST ask/search ${JSON.stringify(payload)}`);
    if (!payload.question_id) {
      // the query: results and a question id
      return { miso_id: 'm-query', question_id: 'q1', products: [{ product_id: 'p1' }], total: 1 };
    }
    // the answer polling, off the question id: no miso_id
    return (async function* () {
      yield { question_id: 'q1', answer_stage: 'generating', answer: 'An', finished: false };
      yield { question_id: 'q1', answer_stage: 'finished', answer: 'Answer', finished: true };
    })();
  };
  const hybridSearch = client.workflows.hybridSearch;
  const answer = hybridSearch._answer;

  hybridSearch.query({ q: 'miso' });
  await tick();

  assert.ok(calls.some(call => call.includes('"question_id":"q1"')));
  const { value } = answer.states.data;
  assert.is(value.answer, 'Answer');
  assert.is(value.miso_id, 'm-query');
  // the miso_id is the answer section's data, not part of the request payload
  assert.not.ok(calls.some(call => call.includes('m-query')));
});

test('hybrid search: the answer section takes the question id in, not the search data', async () => {
  const { client } = createClient();
  client.api.ask.search = async (payload) => {
    if (!payload.question_id) {
      return { miso_id: 'm-query', question_id: 'q1', products: [{ product_id: 'p1' }], total: 1 };
    }
    return (async function* () {
      yield { question_id: 'q1', answer_stage: 'finished', answer: 'Answer', finished: true };
    })();
  };
  const hybridSearch = client.workflows.hybridSearch;
  const answer = hybridSearch._answer;

  hybridSearch.query({ q: 'miso' });
  await tick();

  assert.is(answer.questionId, 'q1');
  const { value } = answer.states.data;
  assert.is(value.products, undefined);
  assert.is(value.total, undefined);
});

test('hybrid search: a new query dispatches its own question id to the answer section', async () => {
  const { client } = createClient();
  let count = 0;
  client.api.ask.search = async (payload) => {
    if (!payload.question_id) {
      count++;
      return { miso_id: `m${count}`, question_id: `q${count}`, products: [], total: 0 };
    }
    const { question_id } = payload;
    return (async function* () {
      yield { question_id, answer_stage: 'finished', answer: 'Answer', finished: true };
    })();
  };
  const hybridSearch = client.workflows.hybridSearch;

  hybridSearch.query({ q: 'first' });
  await tick();
  hybridSearch.query({ q: 'second' });
  await tick();

  assert.is(hybridSearch._answer.questionId, 'q2');
  // the question id is the answer section's, not kept in the search data
  assert.is(hybridSearch.states.data.value.question_id, undefined);
});

test('hybrid search: the data event carries the question id, off the data layer', async () => {
  const { client } = createClient();
  client.api.ask.search = async (payload) => {
    if (!payload.question_id) {
      return { miso_id: 'm-query', question_id: 'q1', products: [], total: 0 };
    }
    return (async function* () {
      yield { question_id: 'q1', answer_stage: 'finished', answer: 'Answer', finished: true };
    })();
  };
  const hybridSearch = client.workflows.hybridSearch;
  const events = [];
  hybridSearch.on('data', event => events.push(event));

  hybridSearch.query({ q: 'miso' });
  await tick();

  const ready = events.find(event => event.status === 'ready');
  assert.is(ready.question_id, 'q1');
  assert.is(ready.value.question_id, undefined);
  assert.is(hybridSearch.questionId, 'q1');
});

test('hybrid search: the query carries its question source, in the request and the URL', async () => {
  const { client, calls } = createClient();
  client.api.ask.search = async (payload) => {
    calls.push(`POST ask/search ${JSON.stringify(payload)}`);
    return { miso_id: 'm-query', products: [{ product_id: 'p1' }], total: 1 };
  };
  const page = {
    href: 'https://example.com/search?q=miso&qs=_suggested_questions',
    getUrl: () => page.href,
    replaceUrl: url => { page.href = url; },
  };
  client.workflows._plugin.setPage(page);
  const hybridSearch = client.workflows.hybridSearch;
  const payloadOf = call => JSON.parse(call.slice('POST ask/search '.length));

  // off the URL's source parameter
  hybridSearch.autoQuery();
  await tick();
  let payload = payloadOf(calls[calls.length - 1]);
  assert.is(payload.metadata.question_source, '_suggested_questions');
  assert.not.ok('qs' in payload);
  assert.is(hybridSearch.states.data.metadata.question_source, '_suggested_questions');
  assert.is(page.href, 'https://example.com/search?q=miso&qs=_suggested_questions');

  // a query giving no source is organic, which the URL leaves out
  hybridSearch.query({ q: 'soup' });
  await tick();
  payload = payloadOf(calls[calls.length - 1]);
  assert.is(payload.metadata.question_source, '_organic');
  assert.is(page.href, 'https://example.com/search?q=soup');
});

test.run();
