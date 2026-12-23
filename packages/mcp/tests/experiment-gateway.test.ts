import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';
import { z } from 'zod';
import { credentialHash } from '../src/tools/write-kit.js';

const capture = vi.hoisted(() => vi.fn());
vi.mock('@posthog/mcp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@posthog/mcp')>()),
  instrument: vi.fn(),
  PostHog: class {
    capture = capture;
    async flush() {}
    async shutdown() {}
  },
}));

const known = 'fixture-key';
const unknown = 'fixture-two';
const nativeFetch = globalThis.fetch;
const tools = z.object({
  result: z.object({
    tools: z.array(
      z.object({
        name: z.string(),
        inputSchema: z.object({
          properties: z.record(z.string(), z.unknown()),
        }),
      }),
    ),
  }),
});
const report = {
  name: 'send_feedback',
  arguments: {
    feedback: 'Add bulk export',
    category: 'missing_capability',
    severity: 'low',
  },
};

describe('direct installations through the stateless HTTP gateway', () => {
  let server: Server;
  let url: URL;

  beforeEach(async () => {
    capture.mockClear();
    for (const key of [
      'T49_API_TOKEN',
      'T49_MCP_AUTHKIT_ENABLED',
      'T49_MCP_CLIENT_SECRET',
      'T49_MCP_ALLOWED_HOSTS',
      'T49_MCP_ALLOWED_ORIGINS',
      'T49_MCP_READ_ONLY',
      'T49_MCP_OBSERVABILITY',
      'T49_MCP_FEEDBACK',
      'T49_MCP_INTENT',
      'T49_MCP_TRACING',
    ])
      vi.stubEnv(key, undefined);
    vi.stubEnv('SENTRY_ENABLED', 'false');
    vi.stubEnv('POSTHOG_ENABLED', 'true');
    vi.stubEnv('POSTHOG_PROJECT_API_KEY', 'fixture-project');
    vi.stubEnv('T49_MCP_TOOLSETS', 'core');
    vi.stubEnv(
      'T49_MCP_DIRECT_INSTALLATIONS',
      JSON.stringify({
        [credentialHash(known)]: 'cursor',
        [credentialHash(unknown)]: 'unknown',
      }),
    );
    vi.stubEnv('T49_MCP_INTENT_PERCENT', '100');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('No external requests allowed')),
    );
    const { default: handler } = await import('../../../api/mcp.ts');
    server = createServer((req, res) => {
      const response: Parameters<typeof handler>[1] = Object.assign(res, {
        status(code: number): Parameters<typeof handler>[1] {
          res.statusCode = code;
          return response;
        },
        json(payload: unknown): void {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(payload));
        },
      });
      void handler(req, response).catch(() => res.destroy());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No port');
    url = new URL(`http://127.0.0.1:${address.port}/mcp`);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function request(
    key: string,
    method: 'tools/list' | 'tools/call',
    headers: Record<string, string> = {},
  ) {
    const response = await nativeFetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Token ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18',
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: method === 'tools/call' ? report : {},
      }),
    });
    const text = await response.text();
    const data = text.split('\n').find((line) => line.startsWith('data:'));
    return JSON.parse(data ? data.slice(5) : text);
  }

  async function catalog(key: string, headers?: Record<string, string>) {
    const { result } = tools.parse(await request(key, 'tools/list', headers));
    return {
      feedback: result.tools.some((tool) => tool.name === 'send_feedback'),
      intent: result.tools.some((tool) => tool.inputSchema.properties.intent),
    };
  }

  it('uses the provisioned client when legacy requests have no initialization state', async () => {
    const [direct, custom, unlisted, readOnly] = await Promise.all([
      catalog(known),
      catalog(unknown),
      catalog('unlisted', { 'User-Agent': 'Cursor', 'X-MCP-Client': 'cursor' }),
      catalog(known, { 'X-T49-MCP-Read-Only': 'true' }),
    ]);
    expect(direct).toEqual({ feedback: true, intent: true });
    expect(custom).toEqual({ feedback: true, intent: false });
    expect(unlisted).toEqual({ feedback: false, intent: false });
    expect(readOnly.feedback).toBe(false);
    for (const denied of [
      await request('unlisted', 'tools/call'),
      await request(known, 'tools/call', { 'X-T49-MCP-Read-Only': 'true' }),
    ])
      expect(denied).toHaveProperty('error');
    expect(capture).not.toHaveBeenCalled();
  });

  it('checks modern identity on every HTTP request, including direct feedback calls', async () => {
    const connect = async (name: string) => {
      const client = new Client(
        { name, version: '1.0.0' },
        { versionNegotiation: { mode: { pin: '2026-07-28' } } },
      );
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          fetch: nativeFetch,
          requestInit: { headers: { Authorization: 'Token ' + known } },
        }),
      );
      return client;
    };
    const [pilot, directory] = await Promise.all([
      connect('Cursor'),
      connect('Anthropic/ClaudeAI'),
    ]);
    try {
      const [allowed, denied] = await Promise.all([
        pilot.listTools(),
        directory.listTools(),
      ]);
      expect(allowed.tools.some((t) => t.inputSchema.properties?.intent)).toBe(
        true,
      );
      expect(
        denied.tools.some(
          (t) => t.inputSchema.properties?.intent || t.name === 'send_feedback',
        ),
      ).toBe(false);
      await expect(
        directory.request({ method: 'tools/call', params: report }),
      ).rejects.toThrow();
      for (let i = 0; i < 2; i++) {
        await pilot.callTool({
          name: 'get_container',
          arguments: { intent: 'list containers' },
        });
      }
      expect(capture).toHaveBeenCalledTimes(2);
      expect(capture.mock.calls[1][0]).toMatchObject({
        event: '$mcp_tool_call',
        properties: {
          $mcp_client_name: 'cursor',
          $mcp_intent: 'list containers',
          retry: true,
          mcp_transport: 'http',
        },
      });
      vi.stubEnv('T49_MCP_OBSERVABILITY', '0');
      expect(
        (await pilot.listTools()).tools.some(
          (t) => t.name === 'send_feedback' || t.inputSchema.properties?.intent,
        ),
      ).toBe(false);
    } finally {
      await Promise.all([pilot.close(), directory.close()]);
    }
  });

  it('deduplicates feedback across requests within one installation only', async () => {
    expect(await request(known, 'tools/call')).toMatchObject({
      result: { content: [{ text: 'Feedback queued.' }] },
    });
    expect(await request(known, 'tools/call')).toMatchObject({
      result: { isError: true, content: [{ text: 'Duplicate feedback.' }] },
    });
    expect(await request(unknown, 'tools/call')).toMatchObject({
      result: { content: [{ text: 'Feedback queued.' }] },
    });
    expect(capture).toHaveBeenCalledTimes(2);
    for (const [event] of capture.mock.calls) {
      expect(event).toMatchObject({
        event: '$mcp_feedback',
        properties: { mcp_transport: 'http', $process_person_profile: false },
      });
      expect(event).not.toHaveProperty('groups');
      for (const key of [known, unknown]) {
        expect(JSON.stringify(event)).not.toContain(key);
        expect(JSON.stringify(event)).not.toContain(credentialHash(key));
      }
    }
  });
});
