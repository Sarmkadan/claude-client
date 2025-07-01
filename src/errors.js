// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

class ClaudeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ClaudeError';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

class APIError extends ClaudeError {
  constructor(status, message, type) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.type = type || 'api_error';
  }

  static fromResponse(status, body) {
    const message = body?.error?.message || body?.message || `HTTP ${status}`;
    const type = body?.error?.type;
    switch (status) {
      case 401: return new AuthenticationError(message);
      case 403: return new PermissionDeniedError(message);
      case 404: return new NotFoundError(message);
      case 422: return new UnprocessableEntityError(message);
      case 429: return new RateLimitError(message);
      case 500: return new InternalServerError(message);
      case 529: return new OverloadedError(message);
      default:  return new APIError(status, message, type);
    }
  }
}

class AuthenticationError extends APIError {
  constructor(message = 'Invalid or missing API key') {
    super(401, message, 'authentication_error');
    this.name = 'AuthenticationError';
  }
}

class PermissionDeniedError extends APIError {
  constructor(message = 'Permission denied') {
    super(403, message, 'permission_error');
    this.name = 'PermissionDeniedError';
  }
}

class NotFoundError extends APIError {
  constructor(message = 'Resource not found') {
    super(404, message, 'not_found_error');
    this.name = 'NotFoundError';
  }
}

class UnprocessableEntityError extends APIError {
  constructor(message = 'Unprocessable entity') {
    super(422, message, 'unprocessable_entity');
    this.name = 'UnprocessableEntityError';
  }
}

class InvalidRequestError extends APIError {
  constructor(message, type = 'invalid_request_error') {
    super(400, message, type);
    this.name = 'InvalidRequestError';
  }
}

class RateLimitError extends APIError {
  constructor(message = 'Rate limit exceeded — please back off and retry') {
    super(429, message, 'rate_limit_error');
    this.name = 'RateLimitError';
  }
}

class InternalServerError extends APIError {
  constructor(message = 'Internal server error') {
    super(500, message, 'api_error');
    this.name = 'InternalServerError';
  }
}

class OverloadedError extends APIError {
  constructor(message = 'Service temporarily overloaded') {
    super(529, message, 'overloaded_error');
    this.name = 'OverloadedError';
  }
}

class APITimeoutError extends ClaudeError {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'APITimeoutError';
  }
}

class APIConnectionError extends ClaudeError {
  constructor(message = 'Connection failed') {
    super(message);
    this.name = 'APIConnectionError';
  }
}

class StreamError extends ClaudeError {
  constructor(message) {
    super(message);
    this.name = 'StreamError';
  }
}

module.exports = {
  ClaudeError,
  APIError,
  AuthenticationError,
  PermissionDeniedError,
  NotFoundError,
  UnprocessableEntityError,
  InvalidRequestError,
  RateLimitError,
  InternalServerError,
  OverloadedError,
  APITimeoutError,
  APIConnectionError,
  StreamError,
};
