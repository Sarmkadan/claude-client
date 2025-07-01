# @sarmkadan/claude-client

Lightweight Claude API client for Node.js. Streaming, tool use, vision, multi-turn conversations — zero dependencies.

[![npm version](https://img.shields.io/npm/v/@sarmkadan/claude-client.svg)](https://www.npmjs.com/package/@sarmkadan/claude-client)
[![license](https://img.shields.io/npm/l/@sarmkadan/claude-client.svg)](./LICENSE)
[![node](https://img.shields.io/node/v/@sarmkadan/claude-client.svg)](https://nodejs.org)

## Installation

```bash
npm install @sarmkadan/claude-client
```

Requires Node.js 14+. No external dependencies — uses the built-in `https` module.

## Quick start

```javascript
const { ClaudeClient } = require('@sarmkadan/claude-client');

const client = new ClaudeClient({ apiKey: process.env.ANTHROPIC_API_KEY });

const response = await client.messages.create({
  model: 'claude-opus-4-5',
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'What is the capital of France?' }],
});

console.log(response.text); // "The capital of France is Paris."
```

Or use the one-liner helper that reads `ANTHROPIC_API_KEY` from the environment:

```javascript
const { ask } = require('@sarmkadan/claude-client');

const answer = await ask('Explain quantum entanglement in one sentence.');
console.log(answer);
```

---

## Features

- **Zero dependencies** — only Node.js built-in modules
- **Streaming** via async generators with typed chunk events
- **Tool use** (function calling) with a fluent builder API
- **Vision** — load images from disk, buffer, URL, or base64
- **Multi-turn conversations** with forking and undo
- **Automatic retries** with exponential backoff and jitter
- **Full TypeScript types** bundled (`index.d.ts`)
- **Prompt caching** support via `cache_control` fields

---

## API reference

### `new ClaudeClient(options)`

| Option | Type | Default | Description |
|---|---|---|---|
| `apiKey` | `string` | `ANTHROPIC_API_KEY` env | Your API key |
| `model` | `string` | `claude-opus-4-5` | Default model for every request |
| `maxTokens` | `number` | `1024` | Default `max_tokens` |
| `maxRetries` | `number` | `2` | Retry attempts on 5xx / timeout |
| `timeout` | `number` | `600000` | Per-request timeout in ms |
| `baseURL` | `string` | `https://api.anthropic.com` | Override the API endpoint |
| `apiVersion` | `string` | `2023-06-01` | `anthropic-version` header |

You can also pass a plain API key string:

```javascript
const client = new ClaudeClient('sk-ant-...');
```

---

### `client.messages.create(params)` → `Promise<ClaudeMessage>`

Send a message and receive the full response.

```javascript
const msg = await client.messages.create({
  model: 'claude-opus-4-5',
  max_tokens: 2048,
  system: 'You are a concise technical writer.',
  messages: [{ role: 'user', content: 'Explain async/await in JavaScript.' }],
});

console.log(msg.text);          // full response text
console.log(msg.inputTokens);   // prompt token count
console.log(msg.outputTokens);  // completion token count
console.log(msg.totalTokens);   // sum
```

**`ClaudeMessage` properties**

| Property | Type | Description |
|---|---|---|
| `text` | `string` | Text of the first text block |
| `toolCalls` | `ToolUseBlock[]` | All `tool_use` content blocks |
| `hasToolCalls` | `boolean` | True when tool calls are present |
| `inputTokens` | `number` | Tokens in the prompt |
| `outputTokens` | `number` | Tokens in the response |
| `totalTokens` | `number` | `inputTokens + outputTokens` |
| `content` | `ContentBlock[]` | Raw content array |
| `stop_reason` | `string` | Why the model stopped |

---

### `client.messages.stream(params)` → `Promise<ClaudeStream>`

Stream the response. The returned `ClaudeStream` is an async iterable.

```javascript
const stream = await client.messages.stream({
  model: 'claude-opus-4-5',
  max_tokens: 4096,
  messages: [{ role: 'user', content: 'Write a haiku about distributed systems.' }],
});

// Iterate typed chunks
for await (const chunk of stream) {
  if (chunk.type === 'text') process.stdout.write(chunk.text);
}
```

**Collect to string:**

```javascript
const stream = await client.messages.stream({ ... });
const text = await stream.text();
```

**Assemble a full message object:**

```javascript
const stream = await client.messages.stream({ ... });
const message = await stream.finalMessage(); // same shape as messages.create response
```

**Pipe to stdout or a writable:**

```javascript
const stream = await client.messages.stream({ ... });
await stream.pipe(process.stdout);
```

---

### Tool use

```javascript
const { Tool, ToolBuilder, processToolCalls } = require('@sarmkadan/claude-client');

// Fluent builder
const weatherTool = ToolBuilder.define('get_weather')
  .describe('Get current weather for a city')
  .string('location', 'City name, e.g. "Kyiv"')
  .enum('unit', 'Temperature unit', ['celsius', 'fahrenheit'])
  .required('location')
  .build();

// Or construct directly
const calcTool = new Tool('calculate', 'Evaluate a math expression', {
  type: 'object',
  properties: {
    expression: { type: 'string', description: 'e.g. "12 * (3 + 4)"' },
  },
  required: ['expression'],
});

const response = await client.messages.create({
  model: 'claude-opus-4-5',
  max_tokens: 1024,
  tools: [weatherTool, calcTool],
  messages: [{ role: 'user', content: 'What is the weather in Kyiv?' }],
});

if (response.hasToolCalls) {
  // Execute tools and collect results
  const results = await processToolCalls(response.toolCalls, {
    get_weather: async ({ location, unit }) => {
      // call your weather API here
      return `18°C, partly cloudy in ${location}`;
    },
    calculate: ({ expression }) => {
      return String(Function(`"use strict"; return (${expression})`)());
    },
  });

  // Continue the conversation with the tool results
  const final = await client.messages.create({
    model: 'claude-opus-4-5',
    max_tokens: 1024,
    tools: [weatherTool, calcTool],
    messages: [
      { role: 'user', content: 'What is the weather in Kyiv?' },
      response.toConversationMessage(),
      ...results.map(r => r.toMessage()),
    ],
  });

  console.log(final.text);
}
```

---

### Vision

```javascript
const {
  imageFromFile,
  imageFromUrl,
  imageFromBuffer,
  imageFromBase64,
  buildImageContent,
} = require('@sarmkadan/claude-client');

// From a local file (JPEG, PNG, GIF, WebP — max 5 MB)
const image = imageFromFile('./screenshot.png');

const response = await client.messages.create({
  model: 'claude-opus-4-5',
  max_tokens: 1024,
  messages: [{
    role: 'user',
    content: [image, { type: 'text', text: 'What is in this image?' }],
  }],
});

// buildImageContent is a shortcut for the same thing
const parts = buildImageContent('./photo.jpg', 'Describe the scene.');

// From a public URL (no download — sends the URL directly)
const urlImage = imageFromUrl('https://example.com/diagram.png');

// From a Node.js Buffer
const buf = require('fs').readFileSync('./chart.png');
const bufImage = imageFromBuffer(buf, 'image/png');

// From a base64 string
const b64Image = imageFromBase64(myBase64String, 'image/jpeg');
```

---

### Multi-turn conversations

`client.conversation()` returns a `Conversation` instance that tracks the message history automatically.

```javascript
const conv = client.conversation({
  system: 'You are a helpful assistant with expertise in Node.js.',
  model: 'claude-opus-4-5',
  maxTokens: 2048,
});

const r1 = await conv.say('My app crashes with ECONNRESET.');
console.log(r1.text);

const r2 = await conv.say('Can you show me a retry wrapper for that?');
console.log(r2.text); // Has context from the previous turn

// Fork to explore a different direction without affecting the original
const fork = conv.fork();
await fork.say('Now use TypeScript instead.');

// Undo the last exchange
conv.undo();

// Reset entirely
conv.reset();
```

**Streaming in a conversation:**

```javascript
const text = await conv.stream('Explain event loop phases in detail.');
```

---

### Token counting

```javascript
const { input_tokens } = await client.countTokens({
  model: 'claude-opus-4-5',
  messages: [{ role: 'user', content: 'Hello!' }],
});
console.log(`This prompt uses ${input_tokens} tokens`);
```

---

### Error handling

```javascript
const {
  AuthenticationError,
  RateLimitError,
  APITimeoutError,
  APIConnectionError,
  OverloadedError,
  APIError,
} = require('@sarmkadan/claude-client');

try {
  const response = await client.messages.create({ ... });
} catch (err) {
  if (err instanceof AuthenticationError) {
    console.error('Check your API key');
  } else if (err instanceof RateLimitError) {
    console.error('Rate limited — back off and retry');
  } else if (err instanceof APITimeoutError) {
    console.error('Request timed out');
  } else if (err instanceof OverloadedError) {
    console.error('Service overloaded — try again shortly');
  } else if (err instanceof APIError) {
    console.error(`API error ${err.status}: ${err.message}`);
  } else {
    throw err;
  }
}
```

The client retries `408`, `429`, `500`, `502`, `503`, `504`, and `529` automatically up to `maxRetries` times with exponential backoff and jitter. Pass `maxRetries: 0` to disable.

---

### Prompt caching

```javascript
const { buildSystemPrompt, buildTextContent } = require('@sarmkadan/claude-client');

const response = await client.messages.create({
  model: 'claude-opus-4-5',
  max_tokens: 1024,
  // Cache a large system prompt
  system: buildSystemPrompt(largeSystemText, { cacheControl: { type: 'ephemeral' } }),
  messages: [{
    role: 'user',
    content: [
      buildTextContent(longDocumentText, { type: 'ephemeral' }),
      { type: 'text', text: 'Summarise the document above.' },
    ],
  }],
});
```

---

## Environment variables

| Variable | Description |
|---|---|
| `ANTHROPIC_API_KEY` | API key used when `apiKey` is not passed in options |

---

## License

MIT © [Vladyslav Zaiets](https://sarmkadan.com)
