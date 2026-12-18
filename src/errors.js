'use strict';

// The only four error codes a tool may return (see ASSIGNMENT.md section 3).
const HTTP_STATUS = {
  invalid_request: 400,
  forbidden: 403,
  not_found: 404,
  needs_clarification: 422,
};

class ToolError extends Error {
  constructor(code, message) {
    super(message);
    if (!HTTP_STATUS[code]) throw new Error(`Unknown error code: ${code}`);
    this.code = code;
  }
}

const forbidden = (msg) => new ToolError('forbidden', msg);
const notFound = (msg) => new ToolError('not_found', msg);
const invalid = (msg) => new ToolError('invalid_request', msg);
const clarify = (msg) => new ToolError('needs_clarification', msg);

module.exports = { ToolError, HTTP_STATUS, forbidden, notFound, invalid, clarify };
