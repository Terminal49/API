import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { vi } from 'vite-plus/test';
import {
  createTerminal49McpServer,
  type Terminal49McpServerOptions,
} from '../server.js';
import { fakeApiFetch, type FakeRoutes } from './fake-api.js';

export type ClientOptions = ConstructorParameters<typeof Client>[1];

/**
 * Calls one tool through the MCP client and the HTTP handler. The server's
 * SDK client sends its API requests to `routes`. `clientOptions` picks the
 * protocol generation the client negotiates.
 *
 * The client lists tools first, as Claude and other hosts do, so it validates
 * structured content against the advertised output schema. Without that, the
 * client has no schema to check and accepts any structured content.
 */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
  routes: FakeRoutes,
  options: Terminal49McpServerOptions = {},
  clientOptions?: ClientOptions,
) {
  vi.stubGlobal('fetch', fakeApiFetch(routes).fetch);
  const handler = createMcpHandler(
    () =>
      createTerminal49McpServer(
        'fixture-token',
        'https://api.test',
        undefined,
        options,
      ),
    { legacy: 'stateless', responseMode: 'json' },
  );
  const client = new Client(
    { name: 'transport-test', version: '1.0.0' },
    clientOptions,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  try {
    await client.listTools();
    const result = await client.callTool({ name, arguments: args });
    const text = result.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    return { ...result, text };
  } finally {
    await client.close();
    await handler.close();
  }
}
