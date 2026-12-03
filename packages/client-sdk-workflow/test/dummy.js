import { EventEmitter, polling } from '@miso.ai/commons';
import { WorkflowPlugin, Workflows } from '../src/index.js';

/**
 * Test harness for history/thread workflow tests: a dummy client with a
 * scriptable user-history + answers API, recording all API calls.
 */

export const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

export const DEFAULT_THREADS = [
  { thread_id: 't1', title: 'First thread', subscribed: true, has_new: false, favorite: false },
  { thread_id: 't2', title: 'Second thread', subscribed: true, has_new: true, favorite: true },
];

export const defaultThreadDetail = id => ({
  ...DEFAULT_THREADS.find(thread => thread.thread_id === id),
  questions_ids: ['q1', 'q2'],
});

export const answersOf = question_ids => question_ids.map(question_id => ({
  question_id,
  question: `Question of ${question_id}`,
  answer: `Answer of ${question_id}`,
  answer_stage: 'answer',
}));

export function createClient({
  threads = DEFAULT_THREADS,
  threadDetail = defaultThreadDetail,
  threadDetailError, // when set, thread detail requests fail with it
  answers = question_ids => answersOf(question_ids), // the response is a bare array
  pollingInterval: defaultPollingInterval = 1000, // the answers endpoint's own default poll pace, shortened by polling tests
} = {}) {
  threads = threads.map(thread => ({ ...thread })); // a mutable local copy
  const createdThreads = new Map(); // thread_id -> detail, for threads created by questions
  const calls = [];
  const interactions = []; // interaction payloads uploaded by the workflows
  // thread operations to fail, by api method name -> the error to reject
  // with (e.g. failures.updateThread = new Error()); mutable between calls
  const failures = {};
  const failIfScripted = (method) => {
    if (failures[method]) {
      throw failures[method];
    }
  };

  const userHistory = {
    // pages like the real list API: start/rows in, has_more out
    async getThreads(payload) {
      const paged = payload && Object.keys(payload).length > 0;
      calls.push(paged ? `GET threads ${JSON.stringify(payload)}` : 'GET threads');
      const { start = 0, favorite } = payload || {};
      // the favorite filter: true lists the starred threads, false the rest
      const all = threads
        .filter(thread => favorite === undefined || (thread.favorite === true) === favorite)
        .map(thread => ({ ...thread }));
      const { rows = all.length } = payload || {};
      const page = all.slice(start, start + rows);
      return { threads: page, has_more: start + page.length < all.length };
    },
    // pages like the real thread detail API: order/after/rows in (order
    // applied first, then the after cursor, then the rows cut), has_more out
    async getThread(threadId, payload) {
      const paged = payload && Object.keys(payload).length > 0;
      calls.push(paged ? `GET threads/${threadId} ${JSON.stringify(payload)}` : `GET threads/${threadId}`);
      if (threadDetailError) {
        throw threadDetailError;
      }
      const detail = createdThreads.get(threadId) || threadDetail(threadId);
      if (!paged) {
        return detail;
      }
      const { order, after, rows = 30 } = payload;
      let questions_ids = [...(detail.questions_ids || [])];
      if (order === 'desc') {
        questions_ids.reverse();
      }
      if (after !== undefined) {
        const index = questions_ids.indexOf(after);
        if (index > -1) {
          questions_ids = questions_ids.slice(index + 1);
        }
      }
      return { ...detail, questions_ids: questions_ids.slice(0, rows), has_more: questions_ids.length > rows };
    },
    async updateThread(threadId, payload) {
      calls.push(`PUT threads/${threadId} ${JSON.stringify(payload)}`);
      failIfScripted('updateThread');
    },
    async deleteThreads(payload) {
      calls.push(`POST threads/_delete ${JSON.stringify(payload)}`);
      failIfScripted('deleteThreads');
    },
    async deleteAllThreads() {
      calls.push(`POST threads/_delete_all`);
      failIfScripted('deleteAllThreads');
    },
    async markThreadAsRead(threadId) {
      calls.push(`POST threads/${threadId}/read`);
      failIfScripted('markThreadAsRead');
    },
    async favoriteThread(threadId, payload) {
      calls.push(`POST threads/${threadId}/favorite ${JSON.stringify(payload)}`);
      failIfScripted('favoriteThread');
    },
    async subscribeThread(threadId) {
      calls.push(`POST threads/${threadId}/subscribe`);
      failIfScripted('subscribeThread');
    },
    async unsubscribeThread(threadId) {
      calls.push(`POST threads/${threadId}/unsubscribe`);
      failIfScripted('unsubscribeThread');
    },
  };

  let questionSeq = 0;
  const client = {
    meta: { parent: { _hubUpdateCallbacks: [], _hubEmitCallbacks: [] } },
    _events: new EventEmitter(),
    api: {
      ask: {
        userHistory,
        async questions(payload) {
          calls.push(`POST questions ${JSON.stringify(payload)}`);
          const question_id = `q-new-${++questionSeq}`;
          if (!payload.parent_question_id) {
            // a root question creates a new thread server-side, whose id is
            // the id of that first question
            const record = {
              thread_id: question_id,
              title: payload.question,
              time: `2026-07-28T00:00:${String(questionSeq).padStart(2, '0')}`,
              has_new: false,
            };
            threads.push(record);
            createdThreads.set(record.thread_id, { ...record, questions_ids: [question_id] });
          }
          return {
            question_id,
            question: payload.question,
            answer: `Answer of ${payload.question}`,
            answer_stage: 'answer',
            finished: true,
            sources: [],
          };
        },
        // the answers endpoint: a polling iterable like the real api's —
        // the id set is mutable between polls: question_ids may be a
        // function resolved per poll, and a fixed array settles out record
        // by record
        async answers(payload, options = {}) {
          const { pollingInterval = defaultPollingInterval, signal } = options;
          const pending = typeof payload.question_ids === 'function' ? undefined : new Set(payload.question_ids || []);
          let index = 0;
          return polling(async () => {
            const i = ++index;
            const question_ids = pending ? [...pending] : payload.question_ids();
            if (!question_ids.length) {
              return [undefined, true, i];
            }
            calls.push(`POST ask/answers ${JSON.stringify({ ...payload, question_ids })}`);
            const response = await answers(question_ids);
            if (pending) {
              for (const record of response) {
                if (record.answer !== undefined && record.finished !== false) {
                  pending.delete(record.question_id);
                }
              }
            }
            return [response, false, i];
          }, { interval: pollingInterval, immediate: true, signal });
        },
        // custom endpoint overrides via the generic source path
        async _run(name, payload) {
          calls.push(`POST ask/${name} ${JSON.stringify(payload)}`);
          return answers(payload.question_ids);
        },
      },
      interactions: {
        upload(payloads) {
          interactions.push(...payloads);
        },
      },
    },
  };
  client.workflows = new Workflows(new WorkflowPlugin(), client);

  return { client, calls, interactions, failures };
}
