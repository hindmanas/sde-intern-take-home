'use strict';

// The HTTP contract: envelope shape, routing and GET /tools.

const { request, app, reset } = require('./helpers');

beforeEach(reset);

describe('GET /tools', () => {
  test('lists the eight tools with a description and a strict JSON schema', async () => {
    const res = await request(app).get('/tools').expect(200);
    const tools = res.body.data.tools;
    expect(tools.map((t) => t.name)).toEqual([
      'list_students', 'get_roadmap', 'list_sessions', 'get_progress',
      'search_faqs', 'reschedule_session', 'escalate_to_coach', 'log_feedback',
    ]);
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(100);
      expect(t.description).not.toMatch(/\{\{/); // placeholders filled in
      expect(t.input_schema).toMatchObject({ type: 'object', additionalProperties: false });
    }
  });

  test('the schemas mark the required arguments', async () => {
    const tools = (await request(app).get('/tools')).body.data.tools;
    const required = Object.fromEntries(tools.map((t) => [t.name, t.input_schema.required || []]));
    expect(required.reschedule_session.sort()).toEqual(['new_datetime', 'session_id']);
    expect(required.escalate_to_coach.sort()).toEqual(['reason', 'summary']);
    expect(required.search_faqs).toEqual(['query']);
  });

  test('descriptions tell the model the current time', async () => {
    const tools = (await request(app).get('/tools')).body.data.tools;
    expect(tools.find((t) => t.name === 'list_sessions').description).toContain('2026-12-21T10:00:00+05:30');
  });
});

describe('envelope and routing', () => {
  test('errors use the documented shape and HTTP status', async () => {
    const res = await request(app).post('/tools/get_roadmap').send({ caller_id: 'P001', role: 'parent', args: { student_id: 'ST002' } });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ ok: false, error: { code: 'forbidden', message: expect.any(String) } });
  });

  test('an unknown tool is not_found', async () => {
    const res = await request(app).post('/tools/delete_student').send({ caller_id: 'C01', role: 'coach', args: {} });
    expect(res.body.error.code).toBe('not_found');
  });

  test('malformed JSON is an invalid request', async () => {
    const res = await request(app).post('/tools/list_students').set('Content-Type', 'application/json').send('{"caller_id": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });

  test('args that are not an object are an invalid request', async () => {
    const res = await request(app).post('/tools/list_students').send({ caller_id: 'ST001', role: 'teen', args: ['ST002'] });
    expect(res.body.error.code).toBe('invalid_request');
  });

  test('omitted args behave like an empty object', async () => {
    const res = await request(app).post('/tools/list_students').send({ caller_id: 'ST001', role: 'teen' });
    expect(res.body.ok).toBe(true);
  });

  test('GET / describes the service instead of erroring', async () => {
    const res = await request(app).get('/').expect(200);
    expect(res.body.ok).toBe(true);
    expect(Object.keys(res.body.data.endpoints)).toContain('GET /tools');
  });

  test('POST /reset answers ok', async () => {
    const res = await request(app).post('/reset').expect(200);
    expect(res.body).toEqual({ ok: true, data: { reset: true } });
  });
});
