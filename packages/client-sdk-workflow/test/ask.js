import { test } from 'uvu';
import * as assert from 'uvu/assert';

import { STATUS } from '../src/index.js';
import { createClient, tick } from './dummy.js';

/**
 * The ask workflow's data flow: the status of answer data derives from the
 * answer stage, so the head response — the question id and the like, no
 * answer content — commits as a loading update.
 */

test('ask: the head response commits as loading; the answer content as ready', async () => {
  const { client } = createClient();
  client.api.ask.questions = async () => ({
    _response: { question_id: 'q1' },
    async *[Symbol.asyncIterator]() {
      await tick();
      yield { question_id: 'q1', answer_stage: 'answer', answer: 'A bowl', finished: false };
      yield { question_id: 'q1', answer_stage: 'answer', answer: 'A bowl of ramen.', finished: true };
    },
  });
  const ask = client.workflows.ask;
  const commits = [];
  ask._hub.on('data', data => commits.push(data));

  ask.query({ q: 'What is miso?' });
  await tick(20);

  const head = commits.find(data => data.value && data.value.question_id && !data.value.answer_stage);
  assert.ok(head);
  assert.is(head.status, STATUS.LOADING);
  assert.is(ask.questionId, 'q1');

  const last = commits[commits.length - 1];
  assert.is(last.status, STATUS.READY);
  assert.is(last.ongoing, undefined);
  assert.is(last.value.answer, 'A bowl of ramen.');
});

test.run();
