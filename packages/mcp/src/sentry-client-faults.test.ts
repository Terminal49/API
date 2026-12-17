import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import {
  createMcpHandler,
  ResourceNotFoundError,
} from '@modelcontextprotocol/server';
import * as Sentry from '@sentry/node';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';
import { buildSentryOptions, captureMcpRequestErrors } from './sentry.js';
import { createTerminal49McpServer } from './server.js';
import type { McpCredentialType } from './tools/context.js';

const CONTAINER_URI =
  'terminal49://container/123e4567-e89b-12d3-a456-426614174000';

interface SentException {
  type: string;
  value: string;
}

describe('requests the caller got wrong stay out of Sentry', () => {
  const sentEnvelopes: string[] = [];

  beforeAll(() => {
    Sentry.init({
      ...buildSentryOptions('https://public@o0.ingest.sentry.io/0', {}),
      tracesSampleRate: 0,
      transport: () => ({
        send: async (envelope) => {
          sentEnvelopes.push(JSON.stringify(envelope));
          return {};
        },
        flush: async () => true,
      }),
    });
  });

  afterAll(async () => {
    await Sentry.close(2000);
  });

  beforeEach(() => {
    sentEnvelopes.length = 0;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await Sentry.flush(2000);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubContainerStatus(status: number, detail: string): void {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ errors: [{ detail }] }), {
          status,
          headers: { 'content-type': 'application/vnd.api+json' },
        }),
    );
  }

  function gateway(credentialType: McpCredentialType = 'api_key') {
    return createMcpHandler(
      () =>
        createTerminal49McpServer(
          'TEST_KEY',
          'https://api.test/v2',
          undefined,
          {
            credentialType,
          },
        ),
      { legacy: 'stateless', responseMode: 'json' },
    );
  }

  async function readResource(
    uri: string,
    credentialType: McpCredentialType = 'api_key',
  ): Promise<{ code?: number; message: string }> {
    const handler = gateway(credentialType);
    const client = new Client(
      { name: 'sentry-client-faults-test', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init)),
      }),
    );
    try {
      await client.readResource({ uri });
      throw new Error(`Reading ${uri} did not fail`);
    } catch (error) {
      const failure = error as { code?: number; message: string };
      return { code: failure.code, message: failure.message };
    } finally {
      await client.close();
      await handler.close();
    }
  }

  async function sentExceptions(): Promise<SentException[]> {
    await Sentry.flush(2000);
    return sentEnvelopes
      .map((envelope) => JSON.parse(envelope)[1][0][1])
      .flatMap((item) => item.exception?.values ?? [])
      .map(({ type, value }) => ({ type, value }));
  }

  it('answers a malformed container URI as invalid params', async () => {
    const failure = await readResource('terminal49://container/not-a-uuid');

    expect(failure.code).toBe(-32602);
    expect(failure.message).toContain('Invalid container URI format');
    expect(await sentExceptions()).toEqual([]);
  });

  it.each([
    'skill://terminal49/etc/passwd',
    'skill://terminal49/..%2f..%2f..%2fetc%2fpasswd',
  ])('does not report a read of the unknown resource %s', async (uri) => {
    const failure = await readResource(uri);

    expect(failure.message).toContain('Resource not found');
    expect(await sentExceptions()).toEqual([]);
  });

  it.each([
    { status: 401, detail: 'invalid API token', code: -32600 },
    { status: 403, detail: 'UPSTREAM_INTERNAL_DIAGNOSTIC', code: -32600 },
    { status: 404, detail: 'UPSTREAM_INTERNAL_DIAGNOSTIC', code: -32602 },
  ])(
    'answers a container read Terminal49 refuses with $status without its text',
    async ({ status, detail, code }) => {
      stubContainerStatus(status, detail);
      const failure = await readResource(CONTAINER_URI);

      expect(failure.code).toBe(code);
      expect(failure.message).not.toContain(detail);
      expect(await sentExceptions()).toEqual([]);
    },
  );

  it('still reports a container read that fails upstream', async () => {
    stubContainerStatus(500, 'UPSTREAM_INTERNAL_DIAGNOSTIC');
    await readResource(CONTAINER_URI);

    expect((await sentExceptions()).map(({ type }) => type)).toContain(
      'UpstreamError',
    );
  }, 20_000);

  it('still reports a credential the gateway resolved and Terminal49 rejects', async () => {
    stubContainerStatus(401, 'invalid API token');
    await readResource(CONTAINER_URI, 'user');

    expect((await sentExceptions()).map(({ type }) => type)).toContain(
      'AuthenticationError',
    );
  });

  it('does not report a request with an Accept header the transport refuses', async () => {
    const handler = gateway();
    try {
      const response = await handler.fetch(
        new Request('https://mcp.test/mcp', {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo: { name: 'curl', version: '8.5.0' },
            },
          }),
        }),
      );

      expect(response.status).toBe(406);
      expect(await sentExceptions()).toEqual([]);
    } finally {
      await handler.close();
    }
  });

  it('does not report what a request answered with a 4xx observed', async () => {
    const rejected = new Error('Rejected inbound request (cell): bad header');

    expect(captureMcpRequestErrors([rejected], 400)).toBe(false);
    expect(await sentExceptions()).toEqual([]);
  });

  it('reports what a request answered with a 5xx observed, except client protocol faults', async () => {
    const crash = new Error('handler crashed at https://internal.example');
    const unknownResource = new ResourceNotFoundError('skill://terminal49/x');

    expect(captureMcpRequestErrors([unknownResource, crash], 500)).toBe(true);
    expect(await sentExceptions()).toEqual([
      {
        type: 'Error',
        value: 'The Terminal49 upstream request could not be completed.',
      },
    ]);
  });
});
