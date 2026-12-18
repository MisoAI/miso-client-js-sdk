import { pickWeighted } from '../utils.js';

// The Ask workflow with the default configuration: the user operations of
// the spec (packages/client-sdk-workflow/spec.md, "Actions by user
// operation"), performed as the view events the elements would emit — only
// on what the user could see and act on at the moment.

const ROLE = {
  QUERY: 'query',
  ANSWER: 'answer',
  FEEDBACK: 'feedback',
  FOLLOW_UP_QUESTIONS: 'follow_up_questions',
  QUERY_SUGGESTIONS: 'query_suggestions',
};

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

  setup({ client }) {
    // the root workflow, created (and its construction commit made) here
    client.workflows.ask;
  },

  checks: [
    {
      // every question asked carries where it comes from
      name: 'question_source',
      run({ requests }) {
        return requests
          .filter(isQuestionRequest)
          .filter(({ body }) => isBlank(body && body.metadata && body.metadata.question_source))
          .map(({ key, body }) => `#${key} POST questions: blank metadata.question_source (${JSON.stringify(body && body.metadata && body.metadata.question_source)})`);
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
function isQuestionRequest({ method, url }) {
  return method === 'POST' && pathOf(url).endsWith('/ask/questions');
}

function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch (_) {
    return url.split('?')[0];
  }
}

function isBlank(value) {
  return typeof value !== 'string' || !value.trim();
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

function question(inputs) {
  return `${inputs.fields.title()}?`;
}

function pick(prng, list) {
  return list[prng.randomInt(0, list.length - 1)];
}
