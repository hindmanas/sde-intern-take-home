'use strict';

const express = require('express');
const { ToolError, HTTP_STATUS } = require('./errors');
const { callTool, describeTools } = require('./tools');
const store = require('./store');

const ok = (res, data) => res.status(200).json({ ok: true, data });
const fail = (res, code, message, status = HTTP_STATUS[code]) =>
  res.status(status).json({ ok: false, error: { code, message } });

function createApp() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.get('/', (req, res) =>
    ok(res, {
      service: 'Alcovia AI tool service',
      endpoints: {
        'GET /tools': 'List the tools with descriptions and JSON schemas for their arguments.',
        'POST /tools/<tool_name>': 'Call a tool. Body: { "caller_id": "P001", "role": "parent", "args": { ... } }',
        'POST /reset': 'Restore the original dataset and clear the action log.',
      },
    }),
  );

  app.get('/tools', (req, res) => ok(res, { tools: describeTools() }));

  app.post('/tools/:name', (req, res) => ok(res, callTool(req.params.name, req.body)));

  app.post('/reset', (req, res) => {
    store.reset();
    ok(res, { reset: true });
  });

  app.use((req, res) => fail(res, 'not_found', `No route ${req.method} ${req.path}. Use GET /tools, POST /tools/<name> or POST /reset.`));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ToolError) return fail(res, err.code, err.message);
    if (err.type === 'entity.parse.failed') return fail(res, 'invalid_request', 'Request body is not valid JSON.');
    if (err.type === 'entity.too.large') return fail(res, 'invalid_request', 'Request body is too large.');
    console.error(err);
    // Only four codes are allowed; nothing was changed, so say so plainly.
    return fail(res, 'invalid_request', 'Internal error: the request could not be completed and nothing was changed.', 500);
  });

  return app;
}

module.exports = { createApp };
