// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

class Tool {
  constructor(name, description, inputSchema) {
    if (!name) throw new TypeError('Tool name is required');
    if (!description) throw new TypeError('Tool description is required');

    this.name = name;
    this.description = description;
    this.input_schema = inputSchema || { type: 'object', properties: {} };
  }

  toJSON() {
    return {
      name: this.name,
      description: this.description,
      input_schema: this.input_schema,
    };
  }

  static from(definition) {
    if (definition instanceof Tool) return definition;
    return new Tool(definition.name, definition.description, definition.input_schema);
  }
}

class ToolBuilder {
  constructor(name) {
    this._name = name;
    this._description = '';
    this._properties = {};
    this._required = [];
  }

  static define(name) {
    return new ToolBuilder(name);
  }

  describe(description) {
    this._description = description;
    return this;
  }

  string(name, description, options = {}) {
    this._properties[name] = { type: 'string', description, ...options };
    return this;
  }

  number(name, description, options = {}) {
    this._properties[name] = { type: 'number', description, ...options };
    return this;
  }

  integer(name, description, options = {}) {
    this._properties[name] = { type: 'integer', description, ...options };
    return this;
  }

  boolean(name, description, options = {}) {
    this._properties[name] = { type: 'boolean', description, ...options };
    return this;
  }

  array(name, description, itemSchema, options = {}) {
    this._properties[name] = { type: 'array', description, items: itemSchema, ...options };
    return this;
  }

  object(name, description, properties, required = [], options = {}) {
    this._properties[name] = {
      type: 'object', description, properties,
      ...(required.length ? { required } : {}),
      ...options,
    };
    return this;
  }

  enum(name, description, values, options = {}) {
    this._properties[name] = { type: 'string', description, enum: values, ...options };
    return this;
  }

  required(...names) {
    this._required.push(...names.flat());
    return this;
  }

  build() {
    const schema = {
      type: 'object',
      properties: this._properties,
    };
    if (this._required.length) schema.required = this._required;
    return new Tool(this._name, this._description, schema);
  }
}

class ToolResult {
  constructor(toolUseId, content, isError = false) {
    this.tool_use_id = toolUseId;
    this.content = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
    this.is_error = isError;
  }

  toBlock() {
    const block = {
      type: 'tool_result',
      tool_use_id: this.tool_use_id,
      content: this.content,
    };
    if (this.is_error) block.is_error = true;
    return block;
  }

  // Wrap in a user-role message suitable for continuing the conversation
  toMessage() {
    return { role: 'user', content: [this.toBlock()] };
  }

  static success(toolUseId, content) {
    return new ToolResult(toolUseId, content, false);
  }

  static error(toolUseId, errOrMessage) {
    const msg = errOrMessage instanceof Error ? errOrMessage.message : String(errOrMessage);
    return new ToolResult(toolUseId, msg, true);
  }
}

// Run tool handlers for every tool_use block and collect ToolResult instances
async function processToolCalls(toolCalls, handlers) {
  const results = [];
  for (const call of toolCalls) {
    const handler = handlers[call.name];
    if (!handler) {
      results.push(ToolResult.error(call.id, `No handler registered for tool: ${call.name}`));
      continue;
    }
    try {
      const output = await handler(call.input, call);
      results.push(ToolResult.success(call.id, output));
    } catch (err) {
      results.push(ToolResult.error(call.id, err));
    }
  }
  return results;
}

// Build a single user message that contains all tool results
function buildToolResultMessage(results) {
  const arr = Array.isArray(results) ? results : [results];
  return {
    role: 'user',
    content: arr.map(r => {
      if (r instanceof ToolResult) return r.toBlock();
      // Accept plain objects matching the block shape
      const block = {
        type: 'tool_result',
        tool_use_id: r.tool_use_id || r.id,
        content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content),
      };
      if (r.is_error) block.is_error = true;
      return block;
    }),
  };
}

module.exports = {
  Tool,
  ToolBuilder,
  ToolResult,
  processToolCalls,
  buildToolResultMessage,
};
