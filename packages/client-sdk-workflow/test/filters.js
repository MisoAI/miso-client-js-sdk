import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { STATUS, ROLE, ACTION, VIEW_EVENT } from '../src/index.js';
import { createClient, tick } from './dummy.js';

/**
 * The filters live in the data layer: the facets and sort roles' mappings
 * read the root-level `filters` and write an edit back into it, so the
 * layouts' change view events go down the data path as role writes, and a
 * committed edit refines the results in a new session, which takes the
 * filters over.
 */

const FACET_COUNTS = { facet_fields: { brand: [['a', 3], ['b', 2]], color: [['red', 1]] } };
const DATE = { field: 'published_at', text: 'Date' };
const RELEVANCE = { field: 'relevance', text: 'Relevance', default: true };

function withApi(client, payloads, state = {}) {
  let seq = 0;
  const respond = async payload => {
    payloads.push(payload);
    if (state.gate) {
      await state.gate;
    }
    const i = ++seq;
    return {
      question_id: payload.answer === false ? undefined : `q${i}`,
      products: [{ product_id: `p${i}` }],
      total: 10,
      facet_counts: FACET_COUNTS,
    };
  };
  client.api.search = { _run: (_, payload) => respond(payload) };
  client.api.ask.search = async payload => payload.question_id ? (async function* () {
    yield { question_id: payload.question_id, answer_stage: 'answer', answer: 'Miso.', finished: true };
  })() : respond(payload);
  return state;
}

function setup(name = 'search', options) {
  const { client } = createClient();
  const payloads = [];
  const state = withApi(client, payloads, options);
  const workflow = client.workflows[name];
  workflow.useApi({ rows: 1 });
  const commits = [];
  workflow._hub.on('data', (data, { action }) => commits.push({ action, data }));
  const last = () => payloads[payloads.length - 1];
  return { client, workflow, payloads, commits, last, state };
}

// the views actor of the results: the hybrid search routes roles by subviews
function change(workflow, role, value, session) {
  const views = workflow._views._subviews ? workflow._views._subviews.results : workflow._views;
  views._events.emit(`${role}:${VIEW_EVENT.CHANGE}`, { value, session });
}

const terms = values => ({ terms: values });

test('filters: an edit commits as a role write, then refines in a new session', async () => {
  const { workflow, payloads, commits, last } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  const { session, value } = workflow.states.data;
  assert.equal(workflow.filters, {});

  commits.length = 0;
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();

  assert.equal(commits.map(({ action }) => action), [
    { name: ACTION.WRITE, role: ROLE.FACETS, value: { brand: ['a'] } },
    { name: ACTION.RESET, type: 'refine' },
    { name: ACTION.REQUEST },
    { name: ACTION.RESPONSE },
  ]);
  const [write, reset, request, response] = commits.map(({ data }) => data);
  // the write leaves the results as they are
  assert.is(write.session, session);
  assert.is(write.status, STATUS.READY);
  assert.is(write.value, value);
  // the new session takes over the filters and the facet counts, only
  assert.is.not(reset.session, session);
  assert.is(reset.status, STATUS.INITIAL);
  assert.equal(reset.value, { facet_counts: FACET_COUNTS });
  assert.is(request.status, STATUS.LOADING);
  assert.is(request.value.facet_counts, value.facet_counts);
  assert.is(response.status, STATUS.READY);
  for (const { filters } of [write, reset, request, response]) {
    assert.is(filters, write.filters);
  }
  assert.equal(workflow.filters, { facets: { brand: ['a'] } });
  assert.is(payloads.length, 2);
  assert.is(last().q, 'miso');
  assert.equal(last().facet_filters, { brand: terms(['a']) });
});

test('filters: edits merge, facets by field, the sort option as a whole', async () => {
  const { workflow, last } = setup();
  const byPrice = { field: 'price', text: 'Price', order: 'asc' };
  workflow.useFilters({ sort: { options: [RELEVANCE, DATE, byPrice] } });
  workflow.query({ q: 'miso' });
  await tick();

  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  change(workflow, ROLE.SORT, { ...byPrice, selected: false });
  await tick();
  change(workflow, ROLE.FACETS, { color: ['red'] });
  await tick();
  assert.equal(workflow.filters, { facets: { brand: ['a'], color: ['red'] }, sort: byPrice });
  assert.equal(last().facet_filters, { brand: terms(['a']), color: terms(['red']) });
  assert.equal(last().order_by, [byPrice]);

  // nothing of the old option (its order) is left in the new one
  change(workflow, ROLE.SORT, { ...DATE, selected: false });
  await tick();
  assert.equal(workflow.filters.sort, DATE);

  // a field's values are replaced as a whole, or cleared
  change(workflow, ROLE.FACETS, { brand: ['b'] });
  await tick();
  assert.equal(last().facet_filters, { brand: terms(['b']), color: terms(['red']) });
  const { color } = workflow.filters.facets;
  change(workflow, ROLE.FACETS, { brand: undefined });
  await tick();
  assert.equal(last().facet_filters, { color: terms(['red']) });
  assert.is(workflow.filters.facets.color, color); // identity kept
  assert.equal(workflow.filters.sort, DATE);

  // all the facets at once, then the sort: back to the default
  change(workflow, ROLE.FACETS, undefined);
  await tick();
  assert.is(last().facet_filters, undefined);
  assert.equal(last().order_by, [DATE]);
  change(workflow, ROLE.SORT, undefined);
  await tick();
  assert.equal(last().order_by, [RELEVANCE]);
});

test('filters: an edit changing nothing commits nothing, and does not refine', async () => {
  const { workflow, payloads, commits } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.SORT, DATE);
  await tick();
  const { data } = workflow.states;

  payloads.length = commits.length = 0;
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.SORT, { ...DATE, selected: true });
  await tick();
  assert.is(workflow.states.data, data);
  assert.is(commits.length, 0);
  assert.is(payloads.length, 0);
});

test('filters: edits while the refined results load add up, the last request winning', async () => {
  const { workflow, payloads, last, state } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  const { facet_counts } = workflow.states.data.value;

  let release;
  state.gate = new Promise(resolve => release = resolve);
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  assert.is(workflow.status, STATUS.LOADING);
  change(workflow, ROLE.FACETS, { color: ['red'] });
  assert.is(workflow.states.data.value.facet_counts, facet_counts);
  release();
  await tick();
  assert.is(workflow.status, STATUS.READY);
  assert.is(payloads.length, 3);
  assert.equal(last().facet_filters, { brand: terms(['a']), color: terms(['red']) });
  assert.equal(workflow.filters, { facets: { brand: ['a'], color: ['red'] } });
});

test('filters: a more page goes out with the filters, and keeps them', async () => {
  const { workflow, last } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  const { filters } = workflow;

  workflow._more();
  await tick();
  assert.is(workflow.page, 1);
  assert.is(workflow.states.data.value.products.length, 2);
  assert.equal(last().facet_filters, { brand: terms(['a']) });
  assert.is(workflow.filters, filters);
});

test('filters: a failed refine keeps the filters', async () => {
  const { client, workflow } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  client.api.search._run = async () => { throw new Error('boom'); };
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  assert.is(workflow.status, STATUS.ERRONEOUS);
  assert.equal(workflow.filters, { facets: { brand: ['a'] } });
  assert.equal(workflow.states.data.value.facet_counts, FACET_COUNTS);
});

test('filters: a new query, or a plain restart, starts without filters nor facet counts', async () => {
  const { workflow, commits, last } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.SORT, DATE);
  await tick();

  commits.length = 0;
  workflow.query({ q: 'soup' });
  const [reset, request] = commits.map(({ data }) => data);
  assert.is(reset.filters, undefined);
  assert.is(reset.value, undefined);
  assert.is(request.value.facet_counts, undefined);
  await tick();
  assert.equal(workflow.filters, {});
  assert.is(last().q, 'soup');
  assert.is(last().facet_filters, undefined);
  assert.is(last().order_by, undefined);

  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  workflow.restart();
  assert.equal(workflow.filters, {});
  assert.is(workflow.states.data.value, undefined);
});

test('filters: an edit of a stale session is dropped', async () => {
  const { workflow, payloads } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  const stale = workflow.session;
  workflow.query({ q: 'soup' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] }, stale);
  await tick();
  assert.equal(workflow.filters, {});
  assert.is(payloads.length, 2);
});

test('filters: the workflow\'s filters event goes out per edit, in its legacy shape', async () => {
  const { workflow, payloads, last } = setup();
  workflow.useFilters({ sort: { options: [RELEVANCE, DATE] } });
  const events = [];
  workflow.on('filters', ({ facets, sort }) => events.push({ facets, sort }));
  workflow.query({ q: 'miso' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick();
  change(workflow, ROLE.FACETS, { brand: undefined });
  await tick();
  assert.equal(events, [
    { facets: { brand: ['a'] }, sort: RELEVANCE },
    { facets: {}, sort: RELEVANCE },
  ]);

  // a listener starting a new query has the last word
  const off = workflow.on('filters', () => workflow.query({ q: 'soup' }));
  change(workflow, ROLE.FACETS, { brand: ['b'] });
  await tick();
  off();
  assert.is(last().q, 'soup');
  assert.is(last().facet_filters, undefined);
  assert.equal(workflow.filters, {});
  assert.is(payloads.length, 5);
});

test('filters: the roles read the filters along with the response and the options', async () => {
  const { workflow } = setup();
  workflow.useFilters({ sort: { options: [RELEVANCE, DATE] } });
  const read = role => workflow._roles.mappings[role].read(workflow.states.data, { workflowOptions: workflow._options.resolved });
  const selected = () => read(ROLE.SORT).filter(option => option.selected).map(option => option.field);

  assert.is(read(ROLE.FACETS), undefined); // so the container stays empty
  assert.equal(selected(), ['relevance']);
  workflow.query({ q: 'miso' });
  await tick();
  assert.is(read(ROLE.FACETS), workflow.states.data.value.facet_counts);

  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.SORT, DATE);
  assert.equal(read(ROLE.FACETS), { ...FACET_COUNTS, selected: { brand: ['a'] } });
  assert.equal(selected(), ['published_at']);

  // the default is a matter of the options, not kept in the data
  workflow.restart();
  workflow.useFilters({ sort: { options: [{ ...RELEVANCE, default: false }, { ...DATE, default: true }] } });
  assert.equal(selected(), ['published_at']);
  assert.equal(workflow.filters, {});
});

test('filters: hybrid search refines without touching the answer section', async () => {
  const { workflow, last } = setup('hybridSearch');
  workflow.query({ q: 'miso' });
  await tick(20);
  assert.is(last().order_by, 'relevance');
  const { data } = workflow.answer.states;
  assert.is(data.value.answer, 'Miso.');

  change(workflow, ROLE.FACETS, { brand: ['a'] });
  await tick(20);
  change(workflow, ROLE.SORT, { ...DATE, selected: false });
  await tick(20);
  assert.is(last().answer, false);
  assert.is(last().order_by, 'published_at');
  assert.equal(last().facet_filters, { brand: terms(['a']) });
  assert.is(workflow.answer.states.data, data);

  workflow.query({ q: 'soup' });
  assert.equal(workflow.filters, {});
  assert.is(last().order_by, 'relevance');
  assert.is(last().facet_filters, undefined);
});

test('refine(): states the filters in one update, then refines in a new session', async () => {
  const { workflow, payloads, commits, last } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  const { session, value } = workflow.states.data;

  payloads.length = commits.length = 0;
  const filters = { facets: { brand: ['a'], color: ['red'] }, sort: DATE };
  workflow.refine(filters);
  await tick();
  assert.equal(commits.map(({ action }) => action), [
    { name: ACTION.REFINE, value: filters },
    { name: ACTION.RESET, type: 'refine' },
    { name: ACTION.REQUEST },
    { name: ACTION.RESPONSE },
  ]);
  const [edit] = commits.map(({ data }) => data);
  assert.is(edit.session, session);
  assert.is(edit.status, STATUS.READY);
  assert.is(edit.value, value);
  assert.is(payloads.length, 1);
  assert.is(last().q, 'miso');
  assert.equal(last().facet_filters, { brand: terms(['a']), color: terms(['red']) });
  assert.equal(last().order_by, [DATE]);
  assert.equal(workflow.filters, filters);
});

test('filters: replaced as a whole by the data layer, the edits resolved ahead', async () => {
  const { workflow, payloads } = setup();
  const incoming = [];
  workflow.useDataProcessor(data => {
    data.action.name === ACTION.WRITE && incoming.push(data.filters);
    return data;
  });
  workflow.query({ q: 'miso' });
  await tick();
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.FACETS, { color: ['red'] });
  change(workflow, ROLE.SORT, DATE);
  await tick();
  assert.equal(incoming, [
    { facets: { brand: ['a'] } },
    { facets: { brand: ['a'], color: ['red'] } },
    { facets: { brand: ['a'], color: ['red'] }, sort: DATE },
  ]);

  // data stating the filters is not an edit: it replaces them, without a refine
  payloads.length = 0;
  workflow.updateData({ session: workflow.session, value: workflow.states.data.value, filters: { facets: { color: ['blue'] } } });
  await tick();
  assert.equal(workflow.filters, { facets: { color: ['blue'] } });
  assert.is(payloads.length, 0);
});

test('refine(): replaces the facets or the sort as a whole, keeping the one not given', async () => {
  const { workflow, last } = setup();
  workflow.useFilters({ sort: { options: [RELEVANCE, DATE] } });
  workflow.query({ q: 'miso' });
  await tick();
  const refine = async filters => {
    workflow.refine(filters);
    await tick();
  };

  await refine({ facets: { brand: ['a'], color: 'red' } });
  await refine({ sort: { ...DATE, selected: false } });
  assert.equal(workflow.filters, { facets: { brand: ['a'], color: ['red'] }, sort: DATE });
  assert.equal(last().facet_filters, { brand: terms(['a']), color: terms(['red']) });
  assert.equal(last().order_by, [DATE]);

  // the facets do not merge by field, unless the caller does so
  await refine({ facets: { brand: ['b'] } });
  assert.equal(workflow.filters, { facets: { brand: ['b'] }, sort: DATE });
  await refine({ facets: { ...workflow.filters.facets, color: ['red'] } });
  assert.equal(workflow.filters, { facets: { brand: ['b'], color: ['red'] }, sort: DATE });

  // undefined clears, as opposed to not given
  await refine({ sort: undefined });
  assert.equal(workflow.filters, { facets: { brand: ['b'], color: ['red'] } });
  assert.equal(last().order_by, [RELEVANCE]);
  await refine({ facets: undefined, sort: DATE });
  assert.equal(workflow.filters, { sort: DATE });
  assert.is(last().facet_filters, undefined);
  await refine({ facets: undefined, sort: undefined });
  assert.equal(workflow.filters, {});

  // starting from none
  await refine({ facets: { ...workflow.filters.facets, brand: ['a'] } });
  assert.equal(workflow.filters, { facets: { brand: ['a'] } });
});

test('refine(): requires the filters', async () => {
  const { workflow, payloads } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  payloads.length = 0;
  assert.throws(() => workflow.refine(), /filters is required/);
  assert.throws(() => workflow.refine(null), /filters is required/);
  await tick();
  assert.is(payloads.length, 0);
});

test('refine(): goes along with the edits in the layouts, also while refined results load', async () => {
  const { workflow, last } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  workflow.refine({ facets: { brand: ['a'] } });
  assert.is(workflow.status, STATUS.LOADING);
  change(workflow, ROLE.FACETS, { color: ['red'] }); // merges by field
  workflow.refine({ sort: DATE });
  await tick();
  assert.is(workflow.status, STATUS.READY);
  assert.equal(workflow.filters, { facets: { brand: ['a'], color: ['red'] }, sort: DATE });
  assert.equal(last().facet_filters, { brand: terms(['a']), color: terms(['red']) });
});

test('refine(): changing nothing commits nothing, and does not refine', async () => {
  const { workflow, payloads, commits } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  const same = async (...list) => {
    const { data } = workflow.states;
    payloads.length = commits.length = 0;
    for (const filters of list) {
      workflow.refine(filters);
    }
    await tick();
    assert.is(workflow.states.data, data);
    assert.is(commits.length, 0);
    assert.is(payloads.length, 0);
  };
  await same({}, workflow.filters, { facets: undefined, sort: undefined }, { facets: { brand: [] } });

  // a facet picked and taken back in the layout leaves no filters
  change(workflow, ROLE.FACETS, { brand: ['a'] });
  change(workflow, ROLE.FACETS, { brand: undefined });
  await tick();
  assert.equal(workflow.filters, {});
  await same({});

  workflow.refine({ facets: { brand: ['a'] }, sort: DATE });
  await tick();
  await same(
    {},
    workflow.filters,
    { facets: { brand: ['a'] } },
    { sort: DATE },
    { facets: { brand: ['a'], color: undefined }, sort: { ...DATE, selected: true } },
  );
});

test('filters: what is handed out is read-only, and apart from what was handed in', async () => {
  const { workflow } = setup();
  workflow.query({ q: 'miso' });
  await tick();
  assert.throws(() => workflow.filters.sort = DATE, TypeError); // none yet
  const facets = { brand: ['a'] };
  const sort = { ...DATE };
  workflow.refine({ facets, sort });
  facets.brand.push('b'); // still the caller's
  sort.field = 'price';
  assert.equal(workflow.filters, { facets: { brand: ['a'] }, sort: DATE });

  change(workflow, ROLE.FACETS, { color: ['red'] });
  const { filters } = workflow;
  assert.throws(() => workflow.filters = {}, TypeError);
  assert.throws(() => filters.sort = undefined, TypeError);
  assert.throws(() => filters.facets.size = ['s'], TypeError);
  assert.throws(() => filters.facets.brand.push('b'), TypeError);
  assert.throws(() => filters.facets.color.push('b'), TypeError);
  assert.throws(() => filters.sort.field = 'price', TypeError);
});

for (const name of ['search', 'hybridSearch']) {
  test(`${name}: no refining before a query, nor while it is loading`, async () => {
    const { workflow, payloads, last, state } = setup(name);
    const filters = { facets: { brand: ['a'] } };
    assert.throws(() => workflow.refine(filters), /before a query/);
    change(workflow, ROLE.SORT, DATE);
    assert.is(payloads.length, 0);
    assert.equal(workflow.filters, {});

    for (const q of ['miso', 'soup']) {
      let release;
      state.gate = new Promise(resolve => release = resolve);
      workflow.query({ q });
      await tick();
      payloads.length = 0;
      const { data } = workflow.states;
      assert.throws(() => workflow.refine(filters), /while the query is loading/);
      change(workflow, ROLE.SORT, DATE); // ignored
      assert.is(workflow.states.data, data);
      assert.is(payloads.length, 0);

      release();
      await tick(20);
      assert.is(workflow.status, STATUS.READY);
      workflow.answer && assert.is(workflow.answer.states.data.value.answer, 'Miso.');
      workflow.refine(filters);
      await tick(20);
      assert.is(last().q, q);
      assert.equal(last().facet_filters, { brand: terms(['a']) });
    }
  });
}

test('refine(): leaves the answer section of the hybrid search alone', async () => {
  const { workflow, payloads, last } = setup('hybridSearch');
  workflow.query({ q: 'miso' });
  await tick(20);
  const { data } = workflow.answer.states;
  payloads.length = 0;
  workflow.refine({ facets: { brand: ['a'] }, sort: DATE });
  await tick(20);
  assert.is(payloads.length, 1);
  assert.is(last().answer, false);
  assert.is(last().order_by, 'published_at');
  assert.is(workflow.answer.states.data, data);
});

test.run();
