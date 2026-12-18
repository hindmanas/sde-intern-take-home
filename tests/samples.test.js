'use strict';

// Every call in data/sample_calls.json must return exactly the documented
// response (generated ids aside).

const { request, app, reset } = require('./helpers');
const samples = require('../data/sample_calls.json');

beforeEach(reset);

describe('sample_calls.json', () => {
  test.each(samples.map((s) => [s.tool, s]))('%s returns the documented response', async (_tool, sample) => {
    const res = await request(app).post(`/tools/${sample.tool}`).send(sample.request);
    const body = res.body;
    const expected = structuredClone(sample.response);

    // task_id / feedback_id "can be any unique string".
    if (expected.data.task) expected.data.task.task_id = expect.any(String);
    if (expected.data.feedback) expected.data.feedback.feedback_id = expect.any(String);

    if (sample.tool === 'search_faqs') {
      // "We check that the right entry comes first"; later entries are allowed.
      expect(body.ok).toBe(true);
      expect(body.data.results[0]).toEqual(expected.data.results[0]);
    } else {
      expect(body).toEqual(expected);
    }
  });
});
