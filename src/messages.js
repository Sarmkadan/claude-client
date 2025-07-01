// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

function buildUserMessage(content) {
  if (typeof content === 'string' || Array.isArray(content)) {
    return { role: 'user', content };
  }
  return { role: 'user', content: [content] };
}

function buildAssistantMessage(content) {
  if (typeof content === 'string' || Array.isArray(content)) {
    return { role: 'assistant', content };
  }
  return { role: 'assistant', content: [content] };
}

// Build a system prompt, optionally attaching prompt-caching control
function buildSystemPrompt(text, options = {}) {
  if (!options.cacheControl) return text;
  return [{ type: 'text', text, cache_control: options.cacheControl }];
}

// Construct a text block, optionally with cache_control
function buildTextContent(text, cacheControl = null) {
  const block = { type: 'text', text };
  if (cacheControl) block.cache_control = cacheControl;
  return block;
}

// Build a single tool_result content block (does NOT wrap in a message)
function buildToolResultBlock(toolUseId, content, isError = false) {
  const block = {
    type: 'tool_result',
    tool_use_id: toolUseId,
    content: typeof content === 'string' ? content : JSON.stringify(content),
  };
  if (isError) block.is_error = true;
  return block;
}

// Embed a plain-text document for citation / context
function buildTextDocument(text, title, context) {
  const doc = {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: text },
  };
  if (title) doc.title = title;
  if (context) doc.context = context;
  return doc;
}

// Accept bare strings and promote them to well-formed message objects
function normalizeMessages(messages) {
  return messages.map((msg, i) => {
    if (typeof msg === 'string') return buildUserMessage(msg);

    if (msg && typeof msg === 'object' && msg.role) return msg;

    throw new TypeError(
      `messages[${i}] is not a valid message object. Expected { role, content } or a string.`
    );
  });
}

// Validate that a messages array follows the alternating user/assistant pattern
function validateMessageOrder(messages) {
  if (!messages.length) return;
  if (messages[0].role !== 'user') {
    throw new Error('First message must have role "user"');
  }
  for (let i = 1; i < messages.length; i++) {
    const prev = messages[i - 1].role;
    const curr = messages[i].role;
    if (curr !== (prev === 'user' ? 'assistant' : 'user')) {
      throw new Error(
        `Messages must alternate between "user" and "assistant". ` +
        `Got "${curr}" after "${prev}" at index ${i}`
      );
    }
  }
}

module.exports = {
  buildUserMessage,
  buildAssistantMessage,
  buildSystemPrompt,
  buildTextContent,
  buildToolResultBlock,
  buildTextDocument,
  normalizeMessages,
  validateMessageOrder,
};
