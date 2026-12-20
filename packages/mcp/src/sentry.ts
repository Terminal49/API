import {
  ProtocolError,
  ProtocolErrorCode,
  type McpServer,
} from '@modelcontextprotocol/server';
import * as Sentry from '@sentry/node';
import { redactSecretsDeep } from './redaction.js';

type Environment = NodeJS.ProcessEnv;

function parseBoolean(
  value: string | undefined,
  defaultValue: boolean,
): boolean {
  if (!value) {
    return defaultValue;
  }

  switch (value.trim().toLowerCase()) {
    case '1':
    case 'true':
    case 'yes':
    case 'on':
      return true;
    case '0':
    case 'false':
    case 'no':
    case 'off':
      return false;
    default:
      return defaultValue;
  }
}

function parseSampleRate(
  value: string | undefined,
  defaultValue: number,
): number {
  if (!value) {
    return defaultValue;
  }

  const sampleRate = Number(value);
  if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 1) {
    return defaultValue;
  }

  return sampleRate;
}

function optionalValue(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

// Every gateway request carries the caller's credential (a customer's
// Terminal49 API key in pass-through mode). Sentry's RequestData integration
// copies all incoming headers into `event.request.headers` regardless of
// `sendDefaultPii`, and its span-attribute deny list misses names such as
// `x-vercel-protection-bypass`, `x-vercel-proxy-signature`, and arbitrary
// cookie names. Scrub both places with one policy.
const SENSITIVE_HEADER_PATTERN =
  /auth|token|secret|cookie|session|api[-_]?key|password|signature|bypass/i;
const HEADER_ATTRIBUTE_PREFIXES = [
  'http.request.header.',
  'http.response.header.',
];

function isSensitiveHeaderAttribute(key: string): boolean {
  const prefix = HEADER_ATTRIBUTE_PREFIXES.find((candidate) =>
    key.startsWith(candidate),
  );
  return (
    prefix !== undefined &&
    SENSITIVE_HEADER_PATTERN.test(key.slice(prefix.length))
  );
}

type TraceContextData = NonNullable<
  NonNullable<Sentry.Event['contexts']>['trace']
>['data'];
type SpanJsonData = NonNullable<Sentry.Event['spans']>[number]['data'];

function scrubSpanData(data: TraceContextData | SpanJsonData): void {
  if (!data) {
    return;
  }

  for (const key of Object.keys(data)) {
    if (isSensitiveHeaderAttribute(key)) {
      delete data[key];
    }
  }
}

export function scrubSensitiveRequestData<T extends Sentry.Event>(event: T): T {
  const request = event.request;
  if (request) {
    delete request.cookies;
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers).filter(
          ([name]) => !SENSITIVE_HEADER_PATTERN.test(name),
        ),
      );
    }
  }

  scrubSpanData(event.contexts?.trace?.data);
  for (const span of event.spans ?? []) {
    scrubSpanData(span.data);
  }

  // A tool result can carry a presigned download URL or a confirmation
  // token, which Sentry's MCP integration records as span attributes when
  // outputs are recorded.
  return redactSecretsDeep(event);
}

const CLIENT_PROTOCOL_ERROR_CODES: ReadonlySet<number> = new Set([
  ProtocolErrorCode.ParseError,
  ProtocolErrorCode.InvalidRequest,
  ProtocolErrorCode.MethodNotFound,
  ProtocolErrorCode.InvalidParams,
  ProtocolErrorCode.ResourceNotFound,
]);

const REFUSED_HTTP_REQUEST =
  /^(?:Not Acceptable|Unsupported Media Type|Method not allowed)\b/;

const MCP_INTEGRATION_MECHANISM = 'auto.ai.mcp_server';

export function isClientProtocolFault(error: unknown): boolean {
  return (
    error instanceof ProtocolError &&
    CLIENT_PROTOCOL_ERROR_CODES.has(error.code)
  );
}

/**
 * Sentry's MCP integration reports every error a handler throws and every
 * error the transport observes. A request the client got wrong (an unknown
 * resource, invalid params, an Accept header the transport refuses) already
 * gets its JSON-RPC or HTTP error; it is not a fault the server can fix.
 */
function isReportedClientFault(
  event: Sentry.Event,
  hint: Sentry.EventHint,
): boolean {
  const mechanism = event.exception?.values?.find(
    (value) => value.mechanism?.type === MCP_INTEGRATION_MECHANISM,
  )?.mechanism;
  if (!mechanism) return false;

  const error = hint.originalException;
  if (isClientProtocolFault(error)) return true;
  return (
    mechanism.data?.error_type === 'transport' &&
    error instanceof Error &&
    REFUSED_HTTP_REQUEST.test(error.message)
  );
}

export function buildSentryOptions(
  dsn: string,
  env: Environment = process.env,
): Sentry.NodeOptions {
  return {
    dsn,
    environment:
      optionalValue(env.SENTRY_ENVIRONMENT) ?? optionalValue(env.NODE_ENV),
    release:
      optionalValue(env.SENTRY_RELEASE) ??
      optionalValue(env.VERCEL_GIT_COMMIT_SHA),
    sendDefaultPii: parseBoolean(env.SENTRY_SEND_DEFAULT_PII, false),
    tracesSampleRate: parseSampleRate(env.SENTRY_TRACES_SAMPLE_RATE, 1),
    beforeSend: (event, hint) =>
      isReportedClientFault(event, hint)
        ? null
        : scrubSensitiveRequestData(event),
    beforeSendTransaction: scrubSensitiveRequestData,
  };
}

export function initializeSentryFromEnv(
  env: Environment = process.env,
): boolean {
  if (Sentry.isInitialized()) {
    return true;
  }

  if (!parseBoolean(env.SENTRY_ENABLED, true)) {
    return false;
  }

  const dsn = optionalValue(env.SENTRY_DSN);
  if (!dsn) {
    return false;
  }

  Sentry.init(buildSentryOptions(dsn, env));

  return true;
}

export function instrumentMcpServer<TServer extends McpServer>(
  server: TServer,
  env: Environment = process.env,
): TServer {
  if (!Sentry.isInitialized()) {
    return server;
  }

  return Sentry.wrapMcpServerWithSentry(server, {
    recordInputs: parseBoolean(env.SENTRY_MCP_RECORD_INPUTS, false),
    recordOutputs: parseBoolean(env.SENTRY_MCP_RECORD_OUTPUTS, false),
  });
}

/** Where a reported failure happened. Every value is a fixed identifier. */
export interface McpExceptionContext {
  tool?: string;
  credentialType?: string;
}

function httpStatusOf(error: unknown): number | undefined {
  const status =
    error && typeof error === 'object'
      ? (error as { status?: unknown }).status
      : undefined;
  return typeof status === 'number' &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
    ? status
    : undefined;
}

/**
 * Reports a failure under a fixed message, so no upstream text, URL or token
 * reaches Sentry. The error class, the upstream HTTP status and the tool are
 * tags, and the class and status set the fingerprint: every report has the
 * same message and stack, so without it Sentry merges unrelated failures.
 */
export function captureMcpException(
  error: unknown,
  context: McpExceptionContext = {},
): void {
  if (Sentry.isInitialized()) {
    const safeError = new Error(
      'The Terminal49 upstream request could not be completed.',
    );
    const name = error instanceof Error ? error.name : 'Error';
    safeError.name = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(name)
      ? name
      : 'Error';
    const status = httpStatusOf(error);
    const tags: Record<string, string> = { 'error.class': safeError.name };
    if (status !== undefined) tags['upstream.status_code'] = String(status);
    if (context.tool) tags['mcp.tool'] = context.tool;
    if (context.credentialType) {
      tags['mcp.credential_type'] = context.credentialType;
    }
    Sentry.captureException(safeError, {
      tags,
      fingerprint: [
        'mcp-error',
        safeError.name,
        status === undefined ? 'no-status' : String(status),
      ],
    });
  }
}

/**
 * Reports what an HTTP request's error callbacks observed, unless the request
 * was answered with a 4xx: that status says the client sent something the
 * gateway refuses, which the client already knows from the response.
 * Returns whether anything was reported.
 */
export function captureMcpRequestErrors(
  errors: readonly unknown[],
  responseStatus: number,
): boolean {
  if (responseStatus >= 400 && responseStatus < 500) return false;
  const reported = errors.filter((error) => !isClientProtocolFault(error));
  for (const error of reported) captureMcpException(error);
  return reported.length > 0;
}

/** Records a breadcrumb that later Sentry events in this request carry. */
export function addMcpBreadcrumb(
  category: string,
  data: Record<string, string | null>,
): void {
  if (Sentry.isInitialized()) {
    Sentry.addBreadcrumb({ category, level: 'info', data });
  }
}

export async function flushMcpEvents(timeoutMs = 2000): Promise<void> {
  if (!Sentry.isInitialized()) {
    return;
  }

  await Sentry.flush(timeoutMs).catch(() => undefined);
}
