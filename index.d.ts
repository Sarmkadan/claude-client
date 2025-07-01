// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

import { IncomingMessage } from 'http';

// ---------------------------------------------------------------------------
// Shared content types
// ---------------------------------------------------------------------------

export type Role = 'user' | 'assistant';

export type MediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export interface CacheControl {
  type: 'ephemeral';
}

export interface TextBlock {
  type: 'text';
  text: string;
  cache_control?: CacheControl;
}

export interface ThinkingBlock {
  type: 'thinking';
  thinking: string;
  signature?: string;
}

export interface Base64ImageSource {
  type: 'base64';
  media_type: MediaType;
  data: string;
}

export interface URLImageSource {
  type: 'url';
  url: string;
}

export type ImageSource = Base64ImageSource | URLImageSource;

export interface ImageBlock {
  type: 'image';
  source: ImageSource;
  cache_control?: CacheControl;
}

export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

export interface DocumentSource {
  type: 'text' | 'base64';
  media_type: string;
  data: string;
}

export interface DocumentBlock {
  type: 'document';
  source: DocumentSource;
  title?: string;
  context?: string;
  cache_control?: CacheControl;
}

export type ContentBlock =
  | TextBlock
  | ImageBlock
  | ToolUseBlock
  | ToolResultBlock
  | ThinkingBlock
  | DocumentBlock;

export type MessageContent = string | ContentBlock[];

export interface Message {
  role: Role;
  content: MessageContent;
}

// ---------------------------------------------------------------------------
// Tool types
// ---------------------------------------------------------------------------

export interface JSONSchema {
  type?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  enum?: unknown[];
  description?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  [key: string]: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: JSONSchema;
}

export type ToolChoice =
  | { type: 'auto' }
  | { type: 'any' }
  | { type: 'tool'; name: string };

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

export interface ThinkingConfig {
  type: 'enabled';
  budget_tokens: number;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export interface MessageParams {
  messages: (Message | string)[];
  model?: string;
  max_tokens?: number;
  maxTokens?: number;
  system?: string | TextBlock[];
  systemOptions?: { cacheControl?: CacheControl };
  tools?: (Tool | ToolDefinition)[];
  tool_choice?: ToolChoice;
  toolChoice?: ToolChoice;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[];
  metadata?: Record<string, unknown>;
  thinking?: ThinkingConfig;
  betas?: string[];
}

export interface CountTokensParams {
  messages: (Message | string)[];
  model?: string;
  system?: string;
  tools?: (Tool | ToolDefinition)[];
}

export interface TokenCountResponse {
  input_tokens: number;
}

// ---------------------------------------------------------------------------
// Stream event types
// ---------------------------------------------------------------------------

export type StreamChunk =
  | { type: 'message_start'; message: Record<string, unknown> }
  | { type: 'block_start'; index: number; block: ContentBlock }
  | { type: 'text'; text: string; index: number }
  | { type: 'tool_input_delta'; delta: string; index: number }
  | { type: 'thinking'; thinking: string; index: number }
  | { type: 'signature'; signature: string; index: number }
  | { type: 'block_stop'; index: number }
  | { type: 'message_delta'; delta: Record<string, unknown>; usage?: Usage }
  | { type: 'message_stop' };

export interface RawSSEEvent {
  event: string;
  data: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// ClaudeStream
// ---------------------------------------------------------------------------

export declare class ClaudeStream {
  constructor(response: IncomingMessage);

  /** Iterate typed stream chunks */
  [Symbol.asyncIterator](): AsyncGenerator<StreamChunk>;

  /** Iterate raw SSE events */
  events(): AsyncGenerator<RawSSEEvent>;

  /** Collect all text chunks into a single string */
  text(): Promise<string>;

  /** Assemble the complete message as a plain object */
  finalMessage(): Promise<{
    id: string | null;
    type: 'message';
    role: 'assistant';
    content: ContentBlock[];
    model: string | null;
    stop_reason: string | null;
    stop_sequence: string | null;
    usage: Usage;
  }>;

  /** Pipe text output to a writable stream or callback */
  pipe(target: NodeJS.WritableStream | ((text: string) => void)): Promise<void>;
}

// ---------------------------------------------------------------------------
// ClaudeMessage
// ---------------------------------------------------------------------------

export declare class ClaudeMessage {
  id: string;
  type: 'message';
  role: 'assistant';
  content: ContentBlock[];
  model: string;
  stop_reason: string | null;
  stop_sequence: string | null;
  usage: Usage;

  /** Text from the first text block, or '' */
  readonly text: string;
  /** All tool_use blocks */
  readonly toolCalls: ToolUseBlock[];
  /** True when any tool_use blocks are present */
  readonly hasToolCalls: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly firstBlock: ContentBlock | null;

  getBlock(type: string, index?: number): ContentBlock | null;
  toConversationMessage(): Message;
  toString(): string;
  toJSON(): Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export interface ConversationOptions {
  messages?: Message[];
  system?: string;
  model?: string;
  maxTokens?: number;
  tools?: (Tool | ToolDefinition)[];
}

export declare class Conversation {
  messages: Message[];
  system: string | null;
  model: string | null;
  maxTokens: number | null;
  tools: (Tool | ToolDefinition)[] | null;

  constructor(client: ClaudeClient, options?: ConversationOptions);

  say(content: MessageContent, options?: Partial<MessageParams>): Promise<ClaudeMessage>;
  stream(content: MessageContent, options?: Partial<MessageParams>): Promise<ReturnType<ClaudeStream['finalMessage']>>;
  addToolResults(results: ToolResult[]): this;
  undo(): this;
  fork(options?: Partial<ConversationOptions>): Conversation;
  reset(): this;
  readonly length: number;
  toJSON(): { system: string | null; messages: Message[] };
}

// ---------------------------------------------------------------------------
// ClaudeClient
// ---------------------------------------------------------------------------

export interface ClientOptions {
  apiKey?: string;
  baseURL?: string;
  apiVersion?: string;
  maxRetries?: number;
  timeout?: number;
  model?: string;
  maxTokens?: number;
}

export declare class ClaudeClient {
  apiKey: string;
  baseURL: string;
  apiVersion: string;
  maxRetries: number;
  timeout: number;
  defaultModel: string;
  defaultMaxTokens: number;

  constructor(options?: ClientOptions | string);

  messages: {
    create(params: MessageParams): Promise<ClaudeMessage>;
    stream(params: MessageParams): Promise<ClaudeStream>;
  };

  countTokens(params: CountTokensParams): Promise<TokenCountResponse>;
  conversation(options?: ConversationOptions): Conversation;
}

// ---------------------------------------------------------------------------
// Tool classes
// ---------------------------------------------------------------------------

export declare class Tool {
  name: string;
  description: string;
  input_schema: JSONSchema;

  constructor(name: string, description: string, inputSchema?: JSONSchema);
  toJSON(): ToolDefinition;
  static from(definition: ToolDefinition | Tool): Tool;
}

export declare class ToolBuilder {
  static define(name: string): ToolBuilder;

  describe(description: string): this;
  string(name: string, description: string, options?: Partial<JSONSchema>): this;
  number(name: string, description: string, options?: Partial<JSONSchema>): this;
  integer(name: string, description: string, options?: Partial<JSONSchema>): this;
  boolean(name: string, description: string, options?: Partial<JSONSchema>): this;
  array(name: string, description: string, itemSchema: JSONSchema, options?: Partial<JSONSchema>): this;
  object(name: string, description: string, properties: Record<string, JSONSchema>, required?: string[], options?: Partial<JSONSchema>): this;
  enum(name: string, description: string, values: string[], options?: Partial<JSONSchema>): this;
  required(...names: string[]): this;
  build(): Tool;
}

export declare class ToolResult {
  tool_use_id: string;
  content: string;
  is_error: boolean;

  constructor(toolUseId: string, content: unknown, isError?: boolean);
  toBlock(): ToolResultBlock;
  toMessage(): Message;
  static success(toolUseId: string, content: unknown): ToolResult;
  static error(toolUseId: string, errOrMessage: Error | string): ToolResult;
}

// ---------------------------------------------------------------------------
// Message builders
// ---------------------------------------------------------------------------

export declare function buildUserMessage(content: MessageContent): Message;
export declare function buildAssistantMessage(content: MessageContent): Message;
export declare function buildSystemPrompt(text: string, options?: { cacheControl?: CacheControl }): string | TextBlock[];
export declare function buildTextContent(text: string, cacheControl?: CacheControl | null): TextBlock;
export declare function buildToolResultBlock(toolUseId: string, content: unknown, isError?: boolean): ToolResultBlock;
export declare function buildTextDocument(text: string, title?: string, context?: string): DocumentBlock;
export declare function normalizeMessages(messages: (Message | string)[]): Message[];
export declare function validateMessageOrder(messages: Message[]): void;

// ---------------------------------------------------------------------------
// Vision utilities
// ---------------------------------------------------------------------------

export declare function imageFromBase64(data: string, mediaType?: MediaType): ImageBlock;
export declare function imageFromFile(filePath: string): ImageBlock;
export declare function imageFromBuffer(buffer: Buffer | Uint8Array, mediaType?: MediaType): ImageBlock;
export declare function imageFromUrl(url: string): ImageBlock;
export declare function fetchAndEncodeImage(url: string): Promise<ImageBlock>;
export declare function buildImageContent(image: string | ImageBlock, text?: string): ContentBlock[];

// ---------------------------------------------------------------------------
// Tool helpers
// ---------------------------------------------------------------------------

export declare function processToolCalls(
  toolCalls: ToolUseBlock[],
  handlers: Record<string, (input: Record<string, unknown>, call?: ToolUseBlock) => unknown>
): Promise<ToolResult[]>;

export declare function buildToolResultMessage(results: (ToolResult | ToolResultBlock)[]): Message;

// ---------------------------------------------------------------------------
// Convenience
// ---------------------------------------------------------------------------

export declare function createClient(apiKeyOrOptions: string | ClientOptions): ClaudeClient;
export declare function ask(prompt: string, options?: ClientOptions & Partial<MessageParams>): Promise<string>;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export declare class ClaudeError extends Error { }
export declare class APIError extends ClaudeError {
  status: number;
  type: string;
  constructor(status: number, message: string, type?: string);
  static fromResponse(status: number, body: Record<string, unknown>): APIError;
}
export declare class AuthenticationError     extends APIError { }
export declare class PermissionDeniedError   extends APIError { }
export declare class NotFoundError           extends APIError { }
export declare class UnprocessableEntityError extends APIError { }
export declare class InvalidRequestError     extends APIError { }
export declare class RateLimitError          extends APIError { }
export declare class InternalServerError     extends APIError { }
export declare class OverloadedError         extends APIError { }
export declare class APITimeoutError         extends ClaudeError { }
export declare class APIConnectionError      extends ClaudeError { }
export declare class StreamError             extends ClaudeError { }

export default ClaudeClient;
