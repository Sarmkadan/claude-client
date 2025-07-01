// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

const { StreamError } = require('./errors');
const { safeParseJSON } = require('./utils');

class ClaudeStream {
  constructor(response) {
    this._response = response;
    this._consumed = false;
  }

  _checkConsumed() {
    if (this._consumed) {
      throw new StreamError(
        'Stream has already been consumed. Create a new streaming request to iterate again.'
      );
    }
    this._consumed = true;
  }

  // Internal: parse raw Node.js response into SSE event objects
  async *_parseSSE() {
    let buffer = '';
    let currentEvent = null;
    let currentData = null;

    for await (const chunk of this._response) {
      buffer += chunk.toString('utf8');

      let boundary;
      while ((boundary = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, boundary).replace(/\r$/, '');
        buffer = buffer.slice(boundary + 1);

        if (line === '') {
          // Blank line = dispatch event
          if (currentEvent !== null && currentData !== null) {
            const { data, error } = safeParseJSON(currentData);
            if (!error && data) {
              yield { event: currentEvent, data };
            }
          }
          currentEvent = null;
          currentData = null;
        } else if (line.startsWith('event: ')) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith('data: ')) {
          currentData = line.slice(6);
        }
      }
    }

    // Flush any trailing buffered event
    if (currentEvent !== null && currentData !== null) {
      const { data, error } = safeParseJSON(currentData);
      if (!error && data) {
        yield { event: currentEvent, data };
      }
    }
  }

  // Yields raw { event, data } SSE pairs — consume once
  async *events() {
    this._checkConsumed();
    yield* this._parseSSE();
  }

  // Yields typed stream chunks: text, tool_input_delta, thinking, block_start/stop, etc.
  async *[Symbol.asyncIterator]() {
    this._checkConsumed();

    for await (const { event, data } of this._parseSSE()) {
      switch (event) {
        case 'message_start':
          yield { type: 'message_start', message: data.message };
          break;

        case 'content_block_start':
          yield { type: 'block_start', index: data.index, block: data.content_block };
          break;

        case 'content_block_delta': {
          const { delta, index } = data;
          if (delta?.type === 'text_delta') {
            yield { type: 'text', text: delta.text, index };
          } else if (delta?.type === 'input_json_delta') {
            yield { type: 'tool_input_delta', delta: delta.partial_json, index };
          } else if (delta?.type === 'thinking_delta') {
            yield { type: 'thinking', thinking: delta.thinking, index };
          } else if (delta?.type === 'signature_delta') {
            yield { type: 'signature', signature: delta.signature, index };
          }
          break;
        }

        case 'content_block_stop':
          yield { type: 'block_stop', index: data.index };
          break;

        case 'message_delta':
          yield { type: 'message_delta', delta: data.delta, usage: data.usage };
          break;

        case 'message_stop':
          yield { type: 'message_stop' };
          break;

        case 'error':
          throw new StreamError(data.error?.message || 'Stream error from server');
      }
    }
  }

  // Collect all text chunks into a single string
  async text() {
    let result = '';
    for await (const chunk of this) {
      if (chunk.type === 'text') result += chunk.text;
    }
    return result;
  }

  // Assemble the complete message object, as if this were a non-streaming call
  async finalMessage() {
    this._checkConsumed();

    const message = {
      id: null,
      type: 'message',
      role: 'assistant',
      content: [],
      model: null,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    };

    const blocks = new Map();

    for await (const { event, data } of this._parseSSE()) {
      switch (event) {
        case 'message_start':
          Object.assign(message, data.message);
          message.content = [];
          break;

        case 'content_block_start':
          blocks.set(data.index, { ...data.content_block });
          break;

        case 'content_block_delta': {
          const block = blocks.get(data.index);
          if (!block) break;
          const { delta } = data;
          if (delta?.type === 'text_delta') {
            block.text = (block.text || '') + delta.text;
          } else if (delta?.type === 'input_json_delta') {
            block._json = (block._json || '') + delta.partial_json;
          } else if (delta?.type === 'thinking_delta') {
            block.thinking = (block.thinking || '') + delta.thinking;
          } else if (delta?.type === 'signature_delta') {
            block.signature = (block.signature || '') + delta.signature;
          }
          break;
        }

        case 'content_block_stop': {
          const block = blocks.get(data.index);
          if (!block) break;
          if (block._json !== undefined) {
            try { block.input = JSON.parse(block._json); } catch { block.input = {}; }
            delete block._json;
          }
          message.content.push(block);
          blocks.delete(data.index);
          break;
        }

        case 'message_delta':
          if (data.delta?.stop_reason) message.stop_reason = data.delta.stop_reason;
          if (data.delta?.stop_sequence !== undefined) message.stop_sequence = data.delta.stop_sequence;
          if (data.usage) Object.assign(message.usage, data.usage);
          break;

        case 'error':
          throw new StreamError(data.error?.message || 'Stream error from server');
      }
    }

    return message;
  }

  // Pipe text output to a writable stream or callback function
  async pipe(target) {
    const write = typeof target === 'function' ? target : (s) => target.write(s);
    for await (const chunk of this) {
      if (chunk.type === 'text') write(chunk.text);
    }
  }
}

module.exports = { ClaudeStream };
