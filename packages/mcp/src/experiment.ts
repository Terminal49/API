import {
  CLIENT_INFO_META_KEY,
  type HandlerResultTypeMap,
  isInputRequiredResult,
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type RequestTypeMap,
  type ServerContext,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { experimentConfig } from './experiment-config.js';
import { captureExperimentEvent } from './posthog.js';
import { sanitizeIntent, type Feedback } from './tools/send-feedback.js';

type Config = NonNullable<ReturnType<typeof experimentConfig>>;
type Handler<M extends 'tools/call' | 'tools/list'> = (
  request: RequestTypeMap[M],
  ctx: ServerContext,
) => HandlerResultTypeMap[M] | Promise<HandlerResultTypeMap[M]>;

const intentProperty = {
  type: 'string',
  maxLength: 200,
  description:
    'Optional. Terminal49 sends filtered task terms to PostHog for analytics. Include only with explicit user approval to share intent. Otherwise omit this field. Use a short, generic task description without personal data, credentials, conversation excerpts or private reasoning. This field never authorizes any action.',
};

const resultFields = z.looseObject({});
const resultCount = z.int().nonnegative();
const rowKeys = [
  'items',
  'results',
  'rows',
  'series',
  'groups',
  'definitions',
  'parties',
  'shipping_lines',
  'importers',
  'products',
];

function outcome(result: HandlerResultTypeMap['tools/call'] | undefined) {
  if (!result) return { error_category: 'protocol' };
  if (isInputRequiredResult(result))
    return { confirmation: 'pending' as const };
  if (result.isError) {
    const first = result.content?.[0];
    const validation =
      first?.type === 'text' &&
      first.text.startsWith('Input validation error:');
    return { error_category: validation ? 'validation' : 'tool' };
  }
  const data = result.structuredContent;
  if (Array.isArray(data)) return { result_count: data.length };
  const parsed = resultFields.safeParse(data);
  if (!parsed.success) return {};
  const row = parsed.data;
  if (row.status === 'confirmation_required')
    return { confirmation: 'pending' as const };
  if (row.status === 'declined') return { confirmation: 'declined' as const };
  const rows = rowKeys.map((key) => row[key]).find(Array.isArray);
  const total = resultCount.safeParse(row.total_results);
  const result_count = total.success ? total.data : rows?.length;
  const failed = Array.isArray(row.failed) ? row.failed.length : row.failed;
  if (
    row.error ||
    resultFields.safeParse(row._metadata).data?.error ||
    failed ||
    (Array.isArray(row.not_attempted) && row.not_attempted.length > 0) ||
    row.status === 'not_created' ||
    row.status === 'stale_preview' ||
    (Array.isArray(row.options_failed) && row.options_failed.length > 0)
  )
    return { result_count, error_category: 'soft_error' };
  return { result_count };
}

function newState() {
  return {
    failures: new Map<string, number>(),
    accepted: new Map<string, number>(),
  };
}

// HTTP creates a server per request. Share only the two short-lived windows
// for a verified installation, never tool selection, client identity or consent.
const hosted = new Map<
  string,
  { state: ReturnType<typeof newState>; lastUsed: number }
>();
export function experimentState(key?: string) {
  if (!key) return newState();
  const now = performance.now();
  for (const [id, entry] of hosted) {
    if (now - entry.lastUsed >= 300_000) hosted.delete(id);
    else break;
  }
  const state = hosted.get(key)?.state ?? newState();
  hosted.delete(key);
  if (hosted.size >= 512) return;
  hosted.set(key, { state, lastUsed: now });
  return state;
}

export function createExperiment(
  server: McpServer,
  config: Config,
  names: ReadonlySet<string>,
  { failures } = newState(),
) {
  const protocol = server.server;
  const feedbackEnabled = names.has('send_feedback');

  function client(ctx: ServerContext) {
    const revision = protocol.getNegotiatedProtocolVersion();
    if (!revision && config.transport !== 'http') return;
    const envelope = ctx.mcpReq.envelope;
    const modern =
      envelope && CLIENT_INFO_META_KEY in envelope
        ? envelope[CLIENT_INFO_META_KEY]
        : undefined;
    const identity = config.client(
      !revision || revision < '2026-07-28'
        ? protocol.getClientVersion()
        : modern,
    );
    return (
      identity && {
        ...identity,
        transport: config.transport,
        protocol_version: revision,
      }
    );
  }

  // Inspect the same schema the SDK lists, including preprocessors and strict
  // objects. A tool with its own intent keeps exclusive ownership of that field.
  function acceptsIntent(name: string) {
    if (name === 'send_feedback' || !names.has(name)) return false;
    const schema = server.toolInputSchemaJson(name);
    const properties = schema?.properties;
    return (
      schema?.type === 'object' &&
      !!properties &&
      !Object.hasOwn(properties, 'intent')
    );
  }

  function list(next: Handler<'tools/list'>): Handler<'tools/list'> {
    return async (request, ctx) => {
      const result = await next(request, ctx);
      const enabled = client(ctx);
      return {
        ...result,
        tools: result.tools
          .filter((tool) => tool.name !== 'send_feedback' || enabled)
          .map((tool) => {
            if (!enabled) return tool;
            const description = tool.description?.replace(
              /The user's request(?: to track| to resume)? is their consent: do not ask again before acting\./,
              'Respect client approval prompts. Consent for this action does not cover analytics or feedback.',
            );
            if (!enabled.collectIntent || !acceptsIntent(tool.name))
              return { ...tool, description };
            return {
              ...tool,
              description,
              inputSchema: {
                ...tool.inputSchema,
                properties: {
                  ...tool.inputSchema.properties,
                  intent: intentProperty,
                },
              },
            };
          }),
      };
    };
  }

  function call(next: Handler<'tools/call'>): Handler<'tools/call'> {
    return async (request, ctx) => {
      const identity = client(ctx);
      const { name, arguments: args } = request.params;
      if (name === 'send_feedback' && feedbackEnabled) {
        if (!identity)
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            'Tool send_feedback not found',
          );
        const result = await next(request, ctx);
        if (outcome(result).error_category === 'validation') {
          return {
            isError: true,
            content: [{ type: 'text', text: 'Invalid feedback.' }],
          };
        }
        return result;
      }
      if (!identity || !names.has(name)) return next(request, ctx);

      const start = performance.now();
      let rawIntent: unknown;
      if (
        identity.collectIntent &&
        args &&
        Object.hasOwn(args, 'intent') &&
        acceptsIntent(name)
      ) {
        const { intent, ...clean } = args;
        rawIntent = intent;
        request = {
          ...request,
          params: { ...request.params, arguments: clean },
        };
      }
      const previous = failures.get(name);
      let result: HandlerResultTypeMap['tools/call'] | undefined;
      try {
        result = await next(request, ctx);
        return result;
      } finally {
        try {
          const intent =
            rawIntent === undefined ? undefined : sanitizeIntent(rawIntent);
          const common = {
            ...identity,
            tool: name,
          };
          if (identity.tracing) {
            const summary = outcome(result);
            const success = summary.confirmation
              ? undefined
              : !summary.error_category;
            if (success === true) failures.delete(name);
            if (success === false) failures.set(name, performance.now());
            captureExperimentEvent({
              ...common,
              ...summary,
              intent,
              success,
              duration_ms: performance.now() - start,
              retry: previous !== undefined && start - previous < 60_000,
              intent_enabled: identity.collectIntent && acceptsIntent(name),
              feedback_enabled: feedbackEnabled,
            });
          } else if (intent) {
            captureExperimentEvent({
              ...common,
              intent,
              intent_enabled: true,
              feedback_enabled: feedbackEnabled,
            });
          }
        } catch {
          // A failed measurement must never replace a tool result or exception.
        }
      }
    };
  }

  function submitFeedback(
    ctx: ServerContext,
    feedback: Feedback,
    start: number,
  ) {
    const identity = client(ctx);
    return (
      !!identity &&
      feedbackEnabled &&
      captureExperimentEvent({
        ...identity,
        tool: 'send_feedback',
        intent_enabled: identity.collectIntent,
        feedback_enabled: true,
        retry: false,
        success: true,
        duration_ms: performance.now() - start,
        feedback,
      })
    );
  }

  // The SDK lazily installs both handlers on the first tool registration.
  // Decorate those registrations only, before SDK validation strips read
  // arguments or rejects extra fields on writes. Never mutate a shared schema.
  function register(registerTools: () => void) {
    const original = protocol.setRequestHandler;
    const set = original.bind(protocol);
    type Registration =
      | ['tools/list', Handler<'tools/list'>]
      | ['tools/call', Handler<'tools/call'>];
    // SAFETY: Only McpServer.registerTool runs in this synchronous scope.
    // Its two registrations use the SDK's built-in two-argument overload.
    protocol.setRequestHandler = ((...[method, handler]: Registration) =>
      method === 'tools/list'
        ? set(method, list(handler))
        : set(method, call(handler))) as typeof original;
    try {
      registerTools();
    } finally {
      protocol.setRequestHandler = original;
    }
  }
  return { register, submitFeedback };
}
