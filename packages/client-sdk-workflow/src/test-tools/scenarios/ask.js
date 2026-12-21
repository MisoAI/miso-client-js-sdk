import { pickWeighted } from '../utils.js';

// The Ask workflow, its options rolled for the run (see options()): the user
// operations of the spec (packages/client-sdk-workflow/spec.md, "Actions by
// user operation"), performed as the view events the elements would emit —
// only on what the user could see and act on at the moment.

const ROLE = {
  QUERY: 'query',
  ANSWER: 'answer',
  FEEDBACK: 'feedback',
  FOLLOW_UP_QUESTIONS: 'follow_up_questions',
  QUERY_SUGGESTIONS: 'query_suggestions',
};

// the user operations, by name
const OPERATION = {
  AUTO_QUERY: 'auto-query', // the page load, with autoQuery()
  SUBMIT: 'submit',
  FOLLOW_UP_CLICK: 'follow-up-click',
  FOLLOW_UP_QUESTION_SELECT: 'follow-up-question-select',
  QUERY_SUGGESTION_SELECT: 'query-suggestion-select',
  FEEDBACK: 'feedback',
};

const QUESTION_SOURCE = {
  ORGANIC: '_organic',
  SUGGESTED_QUESTIONS: '_suggested_questions',
  INLINE_QUESTION_LINK: '_inline_question_link',
};

// The question source each operation asks its question with (spec.md,
// "Question source", "In the request"), a function telling it off the
// options of the run. An operation not listed asks no question.
const QUESTION_SOURCE_BY_OPERATION = {
  // the URL's source, organic without one; no question without a query
  [OPERATION.AUTO_QUERY]: ({ autoQuery: { q, qs } }) => q ? qs || QUESTION_SOURCE.ORGANIC : undefined,
  [OPERATION.SUBMIT]: () => QUESTION_SOURCE.ORGANIC,
  [OPERATION.FOLLOW_UP_CLICK]: () => QUESTION_SOURCE.INLINE_QUESTION_LINK,
  [OPERATION.FOLLOW_UP_QUESTION_SELECT]: () => QUESTION_SOURCE.SUGGESTED_QUESTIONS,
  [OPERATION.QUERY_SUGGESTION_SELECT]: () => QUESTION_SOURCE.SUGGESTED_QUESTIONS,
};

// How likely the page calls autoQuery() on the root workflow, the URL
// carries a query when it does, and the query comes with a source
const AUTO_QUERY_CHANCE = 2 / 3;
const URL_QUERY_CHANCE = 2 / 3;
const URL_SOURCE_CHANCE = 1 / 2;

const PAGE_URL = 'https://example.com/answers';
const QUERY_PARAM = 'q';
const SOURCE_PARAM = 'qs';

const FEEDBACK_VALUES = ['helpful', 'unhelpful', undefined];

// While an answer is being generated, the user mostly waits, reading along:
// the weight of waiting against the operations, whose weights are scaled
// down by IMPATIENCE meanwhile
const WAIT_WEIGHT = 1;
const IMPATIENCE = 0.02;

// an inline follow-up link in the answer markdown: [text](?q=...#follow-up)
const FOLLOW_UP_LINK = /\]\((\?q=[^)\s]*#follow-up)\)/g;

export default {

  name: 'ask',

  // the ask chain, not its autocomplete subworkflows
  watch(workflow) {
    return workflow._name === 'ask';
  },

  // The options of the run:
  // - autoQuery: whether the page calls autoQuery() on the root workflow
  //   (as the ask combo does), `{ q, qs }` being the query and its source in
  //   the URL the page is loaded at: none, the query alone, or both
  options({ prng, inputs }) {
    return {
      autoQuery: prng.random() < AUTO_QUERY_CHANCE && urlQuery({ prng, inputs }),
    };
  },

  // the special configurations of the run, as the options have them
  describe({ autoQuery }) {
    if (!autoQuery) {
      return [];
    }
    const { search } = pageUrl(autoQuery);
    return [search ? `autoQuery() w/ ${search}` : 'autoQuery()'];
  },

  setup({ client, options, page }) {
    // the root workflow, created (and its construction commit made) here
    const workflow = client.workflows.ask;
    if (!options.autoQuery) {
      return undefined;
    }
    // page load: the query in the URL, if any, is asked right away
    const url = pageUrl(options.autoQuery);
    page.reset(url.href);
    workflow.autoQuery();
    return {
      name: OPERATION.AUTO_QUERY,
      label: `autoQuery() at ${url.pathname}${url.search}`,
    };
  },

  checks: [
    {
      // Every question asked carries where it comes from: the source of
      // the operation asking it (QUESTION_SOURCE_BY_OPERATION), in the
      // request payload and in the metadata of the data. Told off the
      // request's loading commit, the data event of action `request`: the
      // ask workflow requests nothing but questions. A question asked by
      // anything else (an operation asking none, a resolve, a tick) has no
      // source to go by, and fails
      name: 'question_source',
      run({ events, operation, context: { options } }) {
        const sourceOf = operation && QUESTION_SOURCE_BY_OPERATION[operation.name];
        const expected = sourceOf && sourceOf(options);
        const failures = [];
        for (const { workflow, request, metadata } of events.filter(isRequestEvent)) {
          const { payload } = request;
          const actuals = {
            'request payload': payload.metadata && payload.metadata.question_source,
            'data': metadata && metadata.question_source,
          };
          for (const [where, actual] of Object.entries(actuals)) {
            if (!expected || actual !== expected) {
              failures.push(`${workflow} request: metadata.question_source in the ${where} is ${JSON.stringify(actual)}, expected ${expected ? JSON.stringify(expected) : 'no question to be asked'}`);
            }
          }
        }
        return failures;
      },
    },
    {
      // with autoQuery(), the page URL follows the question on display in
      // the root workflow: its query, and its source unless organic
      // (spec.md, "Question source", "Across pages")
      name: 'url',
      run({ context: { client, options, page } }) {
        if (!options.autoQuery) {
          return [];
        }
        const { value, metadata } = client.workflows.ask.states.data || {};
        const question = (value && value.question) || (metadata && metadata.question);
        if (!question) {
          return []; // nothing asked yet: the URL is left as it is
        }
        const source = metadata.question_source;
        const expected = {
          [QUERY_PARAM]: question,
          [SOURCE_PARAM]: source && source !== QUESTION_SOURCE.ORGANIC ? source : null,
        };
        const { searchParams } = new URL(page.url);
        return Object.keys(expected)
          .filter(param => searchParams.get(param) !== expected[param])
          .map(param => `URL ${param}= is ${JSON.stringify(searchParams.get(param))}, expected ${JSON.stringify(expected[param])} (${page.url})`);
      },
    },
  ],

  // The user operations, one at a time: each is picked when the runner pulls
  // it, among the ones available as of then. Yields undefined when the user
  // does nothing at the moment.
  *operations(context) {
    while (true) {
      let operations = availableOperations(context);
      if (isChainPending(context.client)) {
        operations = [
          ...operations.map(operation => ({ ...operation, weight: operation.weight * IMPATIENCE })),
          { weight: WAIT_WEIGHT },
        ];
      }
      const operation = operations.length ? pickWeighted(context.prng, operations) : undefined;
      yield operation && operation.run ? operation : undefined;
    }
  },

};

function availableOperations({ client, prng, inputs, label }) {
  const asks = client.workflows.asks;
  const workflows = asks.workflows.filter(w => !w.destroyed);
  const operations = [];
  // the ask workflow holds a follow-up while any question of the chain is
  // still being answered (the UI shows the follow-up questions only once the
  // answer is done): the follow-ups are left to when nothing is pending
  const followUpWorkflows = isChainPending(client) ? [] : workflows;

  // submit a question in the search box of a section: the root's, or the
  // follow-up box of a follow-up section
  operations.push({
    weight: 1,
    name: OPERATION.SUBMIT,
    run() {
      const workflow = pick(prng, workflows);
      const value = question(inputs);
      emit(workflow, ROLE.QUERY, 'submit', { value });
      return `${label(workflow)}: submit "${value}"`;
    },
  });

  // click an inline follow-up link, shown in the answer
  const withFollowUpLinks = followUpWorkflows.filter(w => followUpLinks(w).length);
  if (withFollowUpLinks.length) {
    operations.push({
      weight: 1,
      name: OPERATION.FOLLOW_UP_CLICK,
      run() {
        const workflow = pick(prng, withFollowUpLinks);
        const q = pick(prng, followUpLinks(workflow));
        emit(workflow, ROLE.ANSWER, 'follow-up-click', { q });
        return `${label(workflow)}: click inline follow-up "${q}"`;
      },
    });
  }

  // select a suggested follow-up question, shown under the answer
  const withFollowUps = followUpWorkflows.filter(w => followUpQuestions(w).length);
  if (withFollowUps.length) {
    operations.push({
      weight: 1,
      name: OPERATION.FOLLOW_UP_QUESTION_SELECT,
      run() {
        const workflow = pick(prng, withFollowUps);
        const value = pick(prng, followUpQuestions(workflow));
        emit(workflow, ROLE.FOLLOW_UP_QUESTIONS, 'select', { value });
        return `${label(workflow)}: select follow-up question "${value}"`;
      },
    });
  }

  // a follow-up section shows the previous answer's follow-up questions as
  // query suggestions: a legacy feature, kept for backward compatibility,
  // so exercised less
  const withSuggestions = workflows.filter(w => w.previous && followUpQuestions(w.previous).length);
  if (withSuggestions.length) {
    operations.push({
      weight: 0.05,
      name: OPERATION.QUERY_SUGGESTION_SELECT,
      run() {
        const workflow = pick(prng, withSuggestions);
        const value = pick(prng, followUpQuestions(workflow.previous));
        emit(workflow, ROLE.QUERY_SUGGESTIONS, 'select', { value });
        return `${label(workflow)}: select query suggestion "${value}"`;
      },
    });
  }

  // give or take back feedback: the buttons show with the answer
  const answered = workflows.filter(w => w.status === 'ready');
  if (answered.length) {
    operations.push({
      weight: 0.5,
      name: OPERATION.FEEDBACK,
      run() {
        const workflow = pick(prng, answered);
        const value = pick(prng, FEEDBACK_VALUES);
        emit(workflow, ROLE.FEEDBACK, 'change', { value });
        return `${label(workflow)}: feedback ${value === undefined ? '(unselect)' : value}`;
      },
    });
  }

  return operations;
}

// helpers //
// a request's loading commit, among the events of a step
function isRequestEvent({ _event, action }) {
  return _event === 'data' && !!action && action.name === 'request';
}

// whether any question of the chain is still being answered (as the ask
// workflow's own follow-up hold tells it)
function isChainPending(client) {
  return client.workflows.asks.workflows.some(w => !w.destroyed && isAnswerPending(w.states.data));
}

function isAnswerPending(data) {
  if (!data) {
    return false;
  }
  const { status, ongoing, value } = data;
  return status === 'loading' || (status === 'ready' && (!!ongoing || (!!value && value.finished === false)));
}

function emit(workflow, role, name, event) {
  workflow._views._events.emit(`${role}:${name}`, event);
}

function valueOf(workflow) {
  const data = workflow.states.data;
  return (data && data.value) || {};
}

function followUpQuestions(workflow) {
  return valueOf(workflow).followup_questions || [];
}

function followUpLinks(workflow) {
  const { answer } = valueOf(workflow);
  if (typeof answer !== 'string') {
    return [];
  }
  return [...answer.matchAll(FOLLOW_UP_LINK)]
    .map(([, href]) => new URLSearchParams(href.slice(1, href.indexOf('#'))).get('q'))
    .filter(Boolean);
}

// the URL the page is loaded at, carrying the query and its source, if any
function pageUrl({ q, qs }) {
  const url = new URL(PAGE_URL);
  q && url.searchParams.set(QUERY_PARAM, q);
  qs && url.searchParams.set(SOURCE_PARAM, qs);
  return url;
}

// the query in the URL the page is loaded at, with or without its source
function urlQuery({ prng, inputs }) {
  if (prng.random() >= URL_QUERY_CHANCE) {
    return {};
  }
  const q = question(inputs);
  // the source in the URL: a mock product id, as the link of an explore
  // workflow on that product's page gives (spec.md, "Question source",
  // "Across pages")
  return prng.random() < URL_SOURCE_CHANCE ? { q, qs: prng.shortId() } : { q };
}

function question(inputs) {
  return `${inputs.fields.title()}?`;
}

function pick(prng, list) {
  return list[prng.randomInt(0, list.length - 1)];
}
