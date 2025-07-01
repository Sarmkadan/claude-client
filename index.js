// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

const https = require('https');
const http  = require('http');
const { URL } = require('url');

const { ClaudeStream } = require('./src/stream');
const {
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
} = require('./src/errors');
const {
  Tool,
  ToolBuilder,
  ToolResult,
  processToolCalls,
  buildToolResultMessage,
} = require('./src/tools');
const {
  imageFromFile,
  imageFromBase64,
  imageFromBuffer,
  imageFromUrl,
  fetchAndEncodeImage,
  buildImageContent,
} = require('./src/vision');
const {
  buildUserMessage,
  buildAssistantMessage,
  buildSystemPrompt,
  buildTextContent,
  buildToolResultBlock,
  buildTextDocument,
  normalizeMessages,
  validateMessageOrder,
} = require('./src/messages');
const { calculateBackoff, isRetryableStatus } = require('./src/utils');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PACKAGE_VERSION  = '1.0.0';
const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const DEFAULT_VERSION  = '2023-06-01';
const DEFAULT_MODEL    = 'claude-opus-4-5';
const DEFAULT_TOKENS   = 1024;
const DEFAULT_TIMEOUT  = 600_000; // 10 min — long enough for extended thinking
const DEFAULT_RETRIES  = 2;

// ---------------------------------------------------------------------------
// ClaudeMessage — wraps a raw API response with ergonomic accessors
// ---------------------------------------------------------------------------

class ClaudeMessage {
  constructor(data) {
    Object.assign(this, data);
  }

  /** The first text block's content, or empty string */
  get text() {
    const block = (this.content || []).find(b => b.type === 'text');
    return block?.text ?? '';
  }

  /** All tool_use blocks in the response */
  get toolCalls() {
    return (this.content || []).filter(b => b.type === 'tool_use');
  }

  /** True when the model wants to call at least one tool */
  get hasToolCalls() {
    return this.toolCalls.length > 0;
  }

  get inputTokens()  { return this.usage?.input_tokens  ?? 0; }
  get outputTokens() { return this.usage?.output_tokens ?? 0; }
  get totalTokens()  { return this.inputTokens + this.outputTokens; }

  /** First content block regardless of type */
  get firstBlock() { return (this.content || [])[0] ?? null; }

  /** Retrieve the nth block of a given type */
  getBlock(type, index = 0) {
    return (this.content || []).filter(b => b.type === type)[index] ?? null;
  }

  /** Shape the response for appending to a messages array */
  toConversationMessage() {
    return { role: 'assistant', content: this.content };
  }

  toString() { return this.text; }

  toJSON() {
    const out = {};
    for (const [k, v] of Object.entries(this)) out[k] = v;
    return out;
  }
}

// ---------------------------------------------------------------------------
// Conversation — stateful multi-turn helper
// ---------------------------------------------------------------------------

class Conversation {
  constructor(client, options = {}) {
    this._client   = client;
    this.messages  = Array.isArray(options.messages) ? [...options.messages] : [];
    this.system    = options.system    ?? null;
    this.model     = options.model     ?? null;
    this.maxTokens = options.maxTokens ?? null;
    this.tools     = options.tools     ?? null;
  }

  _baseParams(extra = {}) {
    return {
      ...(this.model     ? { model: this.model }         : {}),
      ...(this.maxTokens ? { max_tokens: this.maxTokens } : {}),
      ...(this.system    ? { system: this.system }       : {}),
      ...(this.tools     ? { tools: this.tools }         : {}),
      messages: this.messages,
      ...extra,
    };
  }

  /** Send a user turn and get back a ClaudeMessage */
  async say(content, options = {}) {
    this.messages.push(buildUserMessage(content));
    const response = await this._client.messages.create(this._baseParams(options));
    this.messages.push(response.toConversationMessage());
    return response;
  }

  /** Stream a user turn, append the final message, and return it */
  async stream(content, options = {}) {
    this.messages.push(buildUserMessage(content));
    const stream = await this._client.messages.stream(this._baseParams(options));
    const final = await stream.finalMessage();
    this.messages.push({ role: 'assistant', content: final.content });
    return final;
  }

  /** Append tool results so the conversation can continue */
  addToolResults(results) {
    this.messages.push(buildToolResultMessage(results));
    return this;
  }

  /** Undo the last exchange (user + assistant turn) */
  undo() {
    while (this.messages.length && this.messages[this.messages.length - 1].role === 'assistant') {
      this.messages.pop();
    }
    if (this.messages.length && this.messages[this.messages.length - 1].role === 'user') {
      this.messages.pop();
    }
    return this;
  }

  /** Create a copy of this conversation, preserving history */
  fork(options = {}) {
    return new Conversation(this._client, {
      system:    this.system,
      model:     this.model,
      maxTokens: this.maxTokens,
      tools:     this.tools,
      messages:  [...this.messages],
      ...options,
    });
  }

  reset() { this.messages = []; return this; }

  get length() { return this.messages.length; }

  toJSON() {
    return { system: this.system, messages: this.messages };
  }
}

// ---------------------------------------------------------------------------
// ClaudeClient — core HTTP client
// ---------------------------------------------------------------------------

class ClaudeClient {
  constructor(options = {}) {
    if (typeof options === 'string') options = { apiKey: options };

    this.apiKey   = options.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!this.apiKey) {
      throw new ClaudeError(
        'No API key provided. Pass `apiKey` in options or set the ANTHROPIC_API_KEY environment variable.'
      );
    }

    this.baseURL         = (options.baseURL || DEFAULT_BASE_URL).replace(/\/$/, '');
    this.apiVersion      = options.apiVersion  || DEFAULT_VERSION;
    this.maxRetries      = options.maxRetries  ?? DEFAULT_RETRIES;
    this.timeout         = options.timeout     ?? DEFAULT_TIMEOUT;
    this.defaultModel    = options.model       || DEFAULT_MODEL;
    this.defaultMaxTokens = options.maxTokens  || DEFAULT_TOKENS;

    // Attach the messages namespace
    this.messages = {
      create: (params) => this._createMessage(params),
      stream: (params) => this._streamMessage(params),
    };
  }

  // ----- Request building -----

  _headers(extra = {}) {
    return {
      'x-api-key':          this.apiKey,
      'anthropic-version':  this.apiVersion,
      'content-type':       'application/json',
      'user-agent':         `@sarmkadan/claude-client/${PACKAGE_VERSION} node/${process.version}`,
      ...extra,
    };
  }

  _buildBody(params) {
    const body = {
      model:      params.model      || this.defaultModel,
      max_tokens: params.max_tokens ?? params.maxTokens ?? this.defaultMaxTokens,
      messages:   normalizeMessages(params.messages),
    };

    if (params.system !== undefined) {
      body.system = typeof params.system === 'string'
        ? buildSystemPrompt(params.system, params.systemOptions)
        : params.system;
    }

    if (params.tools?.length) {
      body.tools = params.tools.map(t => t instanceof Tool ? t.toJSON() : t);
    }

    const choiceKey = params.tool_choice || params.toolChoice;
    if (choiceKey) body.tool_choice = choiceKey;

    for (const k of ['temperature', 'top_p', 'top_k', 'stop_sequences', 'metadata', 'thinking']) {
      if (params[k] !== undefined) body[k] = params[k];
    }

    // Forward anthropic-beta header fields via a top-level betas array
    if (params.betas) body.betas = params.betas;

    return body;
  }

  // ----- Low-level HTTP -----

  _makeRequest(path, body, streaming) {
    const target = new URL(this.baseURL + path);
    const isHTTPS = target.protocol === 'https:';
    const port = target.port ? parseInt(target.port, 10) : (isHTTPS ? 443 : 80);

    const acceptHeader = streaming ? 'text/event-stream' : 'application/json';
    const headers = this._headers({ accept: acceptHeader });

    const options = {
      hostname: target.hostname,
      port,
      path:   target.pathname + target.search,
      method: 'POST',
      headers,
    };

    return new Promise((resolve, reject) => {
      const transport = isHTTPS ? https : http;

      const req = transport.request(options, (res) => {
        if (streaming) {
          if (res.statusCode >= 400) {
            let buf = '';
            res.on('data', (c) => { buf += c.toString(); });
            res.on('end', () => {
              const { data } = require('./src/utils').safeParseJSON(buf);
              reject(APIError.fromResponse(res.statusCode, data || {}));
            });
          } else {
            resolve(res);
          }
        } else {
          let buf = '';
          res.on('data', (c) => { buf += c.toString(); });
          res.on('end', () => {
            const { data, error } = require('./src/utils').safeParseJSON(buf);
            if (error) {
              return reject(new APIError(res.statusCode, `Unparseable response: ${buf.slice(0, 200)}`));
            }
            if (res.statusCode >= 400) {
              return reject(APIError.fromResponse(res.statusCode, data));
            }
            resolve(data);
          });
          res.on('error', (e) => reject(new APIConnectionError(e.message)));
        }
      });

      req.setTimeout(this.timeout, () => {
        req.destroy();
        reject(new APITimeoutError(`Request timed out after ${this.timeout}ms`));
      });

      req.on('error', (e) => reject(new APIConnectionError(e.message)));

      req.write(JSON.stringify(body));
      req.end();
    });
  }

  async _withRetry(path, body, streaming) {
    let lastErr;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        if (attempt > 0) {
          await new Promise(r => setTimeout(r, calculateBackoff(attempt - 1)));
        }
        return await this._makeRequest(path, body, streaming);
      } catch (err) {
        lastErr = err;
        const retryable =
          (err instanceof APIError && isRetryableStatus(err.status)) ||
          err instanceof APITimeoutError ||
          err instanceof APIConnectionError;
        if (!retryable || attempt >= this.maxRetries) break;
      }
    }
    throw lastErr;
  }

  // ----- Public API -----

  async _createMessage(params) {
    const body = this._buildBody(params);
    const data = await this._withRetry('/v1/messages', body, false);
    return new ClaudeMessage(data);
  }

  async _streamMessage(params) {
    const body = { ...this._buildBody(params), stream: true };
    const res  = await this._withRetry('/v1/messages', body, true);
    return new ClaudeStream(res);
  }

  /** Count tokens without sending a message */
  async countTokens(params) {
    const body = {
      model:    params.model || this.defaultModel,
      messages: normalizeMessages(params.messages),
    };
    if (params.system) body.system = params.system;
    if (params.tools?.length) body.tools = params.tools.map(t => t instanceof Tool ? t.toJSON() : t);
    return this._withRetry('/v1/messages/count_tokens', body, false);
  }

  /** Create a stateful Conversation helper bound to this client */
  conversation(options = {}) {
    return new Conversation(this, options);
  }
}

// ---------------------------------------------------------------------------
// Module-level convenience helpers
// ---------------------------------------------------------------------------

/** Instantiate a ClaudeClient — accepts an API key string or options object */
function createClient(apiKeyOrOptions) {
  return new ClaudeClient(apiKeyOrOptions);
}

/**
 * One-shot question — creates a throw-away client, sends one message, returns text.
 * Reads ANTHROPIC_API_KEY from the environment when `options.apiKey` is omitted.
 */
async function ask(prompt, options = {}) {
  const { apiKey, model, maxTokens, system, ...rest } = options;
  const client = new ClaudeClient({ apiKey, model, maxTokens });
  const response = await client.messages.create({
    messages: [{ role: 'user', content: prompt }],
    ...(system ? { system } : {}),
    ...rest,
  });
  return response.text;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  // Core classes
  ClaudeClient,
  ClaudeMessage,
  Conversation,
  ClaudeStream,

  // Tool utilities
  Tool,
  ToolBuilder,
  ToolResult,
  processToolCalls,
  buildToolResultMessage,

  // Vision utilities
  imageFromFile,
  imageFromBase64,
  imageFromBuffer,
  imageFromUrl,
  fetchAndEncodeImage,
  buildImageContent,

  // Message builder utilities
  buildUserMessage,
  buildAssistantMessage,
  buildSystemPrompt,
  buildTextContent,
  buildToolResultBlock,
  buildTextDocument,
  normalizeMessages,
  validateMessageOrder,

  // Convenience
  createClient,
  ask,

  // Errors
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

  // ESM interop
  default: ClaudeClient,
};
