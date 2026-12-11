import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { DEFAULT_TOOLSETS } from '../src/tools/registry.js';

const mockState = vi.hoisted(() => ({
  servers: [] as any[],
  handlers: [] as any[],
  handlerOptions: [] as any[],
  serverCreateArgs: [] as Array<{
    apiToken: string;
    apiBaseUrl: string | undefined;
    accountId: string | undefined;
    options: Record<string, unknown> | undefined;
  }>,
  handleRequestImpl: undefined as
    | ((req: unknown, res: unknown, body: unknown) => Promise<void>)
    | undefined,
}));

vi.mock('../src/server.js', () => ({
  createTerminal49McpServer: vi.fn(
    (
      apiToken: string,
      apiBaseUrl?: string,
      accountId?: string,
      options?: Record<string, unknown>,
    ) => {
      const server = {
        close: vi.fn().mockResolvedValue(undefined),
      };

      mockState.serverCreateArgs.push({
        apiToken,
        apiBaseUrl,
        accountId,
        options,
      });
      mockState.servers.push(server);
      return server;
    },
  ),
}));

vi.mock('@modelcontextprotocol/server', () => ({
  createMcpHandler: vi.fn((factory: () => unknown, options: unknown) => {
    const handler = {
      close: vi.fn().mockResolvedValue(undefined),
      factory,
    };
    mockState.handlers.push(handler);
    mockState.handlerOptions.push(options);
    return handler;
  }),
}));

vi.mock('@modelcontextprotocol/node', () => ({
  toNodeHandler: vi.fn(
    (handler: { factory: () => unknown }) =>
      async (req: unknown, res: unknown, body: unknown) => {
        handler.factory();
        if (mockState.handleRequestImpl) {
          await mockState.handleRequestImpl(req, res, body);
        }
      },
  ),
}));

class MockResponse extends EventEmitter {
  headersSent = false;
  statusCode = 200;
  payload: unknown = undefined;
  headers: Record<string, string> = {};

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(payload: unknown): void {
    this.payload = payload;
    this.headersSent = true;
    this.emit('finish');
  }

  setHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  end(): void {
    this.headersSent = true;
    this.emit('finish');
  }
}

function createRequest(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  const overrideHeaders =
    (overrides.headers as Record<string, string | string[] | undefined>) ?? {};

  return {
    method: 'POST',
    headers: {
      host: 'localhost',
      authorization: 'Bearer test-token',
      ...overrideHeaders,
    },
    body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    ...overrides,
  };
}

describe('api/mcp handler lifecycle', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    mockState.servers.length = 0;
    mockState.handlers.length = 0;
    mockState.handlerOptions.length = 0;
    mockState.serverCreateArgs.length = 0;
    mockState.handleRequestImpl = undefined;
    delete process.env.T49_API_TOKEN;
    delete process.env.T49_MCP_CLIENT_SECRET;
    delete process.env.T49_MCP_AUTHKIT_ENABLED;
    delete process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET;
    delete process.env.T49_MCP_RESOLVE_SECRET;
    delete process.env.T49_MCP_RESOURCE_URL;
    delete process.env.WORKOS_MCP_RESOURCE;
    delete process.env.WORKOS_AUTHORIZATION_SERVER_URL;
    delete process.env.WORKOS_ISSUER;
    delete process.env.T49_API_BASE_URL;
    delete process.env.T49_MCP_ALLOWED_HOSTS;
    delete process.env.T49_MCP_ALLOWED_ORIGINS;
    delete process.env.T49_MCP_TOOLSETS;
    delete process.env.T49_MCP_READ_ONLY;
    delete process.env.T49_MCP_ALLOW_SHARED_TOKEN_WRITES;
    delete process.env.T49_MCP_CONFIRMATION_SECRET;
  });

  it('serves both protocol eras and closes the handler after a request', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest();
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.servers).toHaveLength(1);
    expect(mockState.handlers).toHaveLength(1);

    expect(mockState.serverCreateArgs[0]?.apiToken).toBe('test-token');
    expect(mockState.handlerOptions[0]).toMatchObject({
      legacy: 'stateless',
      responseMode: 'json',
    });
    expect(mockState.handlers[0].close).toHaveBeenCalledTimes(1);
  });

  it('returns 500 and still closes transport and server when handler throws', async () => {
    mockState.handleRequestImpl = async () => {
      throw new Error('simulated failure');
    };

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest();
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(500);
    expect(res.payload).toMatchObject({
      error: { code: -32603, message: 'Internal server error' },
      id: null,
      jsonrpc: '2.0',
    });
    // DEV-10663: the internal error message must never leak to clients.
    expect((res.payload as any)?.error?.data).toBeUndefined();

    expect(mockState.handlers[0].close).toHaveBeenCalledTimes(1);
  });

  it('runs cleanup only once when response closes before finally executes', async () => {
    mockState.handleRequestImpl = async (_req, res) => {
      (res as EventEmitter).emit('close');
    };

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest();
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.handlers[0].close).toHaveBeenCalledTimes(1);
  });

  it('accepts Authorization header using Token scheme', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]?.apiToken).toBe('token-scheme-value');
    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      credentialType: 'api_key',
      toolsets: DEFAULT_TOOLSETS,
      readOnly: false,
    });
  });

  it('passes T49_MCP_CONFIRMATION_SECRET to the server', async () => {
    process.env.T49_MCP_CONFIRMATION_SECRET =
      'a-test-secret-that-is-long-enough-to-sign';

    const { default: handler } = await import('../../../api/mcp.ts');
    await handler(createRequest() as any, new MockResponse() as any);

    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      confirmationSecret: 'a-test-secret-that-is-long-enough-to-sign',
    });
  });

  it('passes no confirmation secret when the env sets none', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    await handler(createRequest() as any, new MockResponse() as any);

    expect(
      mockState.serverCreateArgs[0]?.options?.confirmationSecret,
    ).toBeUndefined();
  });

  it('does not forward account context from an ordinary API key', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-account-id': 'f5e2f70e-2de8-4456-8596-db40e617b808',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]).toMatchObject({
      apiToken: 'token-scheme-value',
      accountId: undefined,
    });
  });

  it('forwards a WorkOS agent credential without exposing it to OAuth resolution', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const accountId = 'f5e2f70e-2de8-4456-8596-db40e617b808';
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-account-id': accountId,
        'x-t49-credential-type': 'agent',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]).toMatchObject({
      apiToken: 'Bearer token-scheme-value',
      accountId,
      options: { credentialType: 'agent' },
    });
  });

  it('requires account context for a WorkOS agent credential', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-t49-credential-type': 'agent',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(400);
    expect(mockState.servers).toHaveLength(0);
  });

  it('rejects malformed account context before constructing a server', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-account-id': 'not-an-account-id',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(400);
    expect(mockState.servers).toHaveLength(0);
  });

  it('allows requests without Host header when allow-list is not configured', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: undefined,
        authorization: 'Bearer test-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.servers).toHaveLength(1);
    expect(res.statusCode).toBe(200);
  });

  it('returns 401 when Authorization header is absent even if T49_API_TOKEN is set', async () => {
    process.env.T49_API_TOKEN = 'env-token-value';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.payload).toMatchObject({
      error: 'Unauthorized',
    });
    expect(mockState.servers).toHaveLength(0);
    expect(mockState.handlers).toHaveLength(0);
  });

  it('uses T49_API_TOKEN as upstream credential when Authorization is present', async () => {
    process.env.T49_API_TOKEN = 'env-token-value';
    process.env.T49_MCP_CLIENT_SECRET = 'mcp-client-secret';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer mcp-client-secret',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]?.apiToken).toBe('env-token-value');
    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      credentialType: 'shared_token',
      toolsets: ['core', 'trade'],
    });
  });

  it('keeps the shared env token on core and trade even when the operator allows more', async () => {
    process.env.T49_API_TOKEN = 'env-token-value';
    process.env.T49_MCP_CLIENT_SECRET = 'mcp-client-secret';
    process.env.T49_MCP_TOOLSETS = 'core,documents,operations';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer mcp-client-secret',
        'x-t49-mcp-toolsets': 'operations',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      toolsets: [],
    });
  });

  it('narrows the operator toolsets to the requested toolsets', async () => {
    process.env.T49_MCP_TOOLSETS = 'core,documents';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-t49-mcp-toolsets': 'documents,operations',
        'x-t49-mcp-read-only': 'true',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      toolsets: ['documents'],
      readOnly: true,
    });
  });

  it('applies read-only mode from the server env', async () => {
    process.env.T49_MCP_READ_ONLY = 'true';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
        'x-t49-mcp-read-only': 'false',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(mockState.serverCreateArgs[0]?.options).toMatchObject({
      readOnly: true,
    });
  });

  it.each([
    ['x-t49-mcp-toolsets', 'core,admin'],
    ['x-t49-mcp-read-only', 'sometimes'],
  ])(
    'rejects a malformed %s header before constructing a server',
    async (header, value) => {
      const { default: handler } = await import('../../../api/mcp.ts');
      const req = createRequest({
        headers: {
          host: 'localhost',
          authorization: 'Token token-scheme-value',
          [header]: value,
        },
      });
      const res = new MockResponse();

      await handler(req as any, res as any);

      expect(res.statusCode).toBe(400);
      expect(res.payload).toMatchObject({ error: 'Bad Request' });
      expect(mockState.servers).toHaveLength(0);
    },
  );

  it('fails with a generic 500 when the server toolsets env is malformed', async () => {
    process.env.T49_MCP_TOOLSETS = 'core,admin';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Token token-scheme-value',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(500);
    expect(res.payload).toEqual({
      jsonrpc: '2.0',
      error: { code: -32603, message: 'Internal server error' },
      id: null,
    });
    expect(mockState.servers).toHaveLength(0);
  });

  it('allows browsers to send the toolset headers', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const res = new MockResponse();

    await handler(createRequest({ method: 'OPTIONS' }) as any, res as any);

    expect(res.headers['Access-Control-Allow-Headers']).toContain(
      'X-T49-MCP-Toolsets',
    );
    expect(res.headers['Access-Control-Allow-Headers']).toContain(
      'X-T49-MCP-Read-Only',
    );
  });

  it('resolves WorkOS MCP bearer tokens into Terminal49 bearer account context', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.T49_API_BASE_URL = 'https://api.test/v2';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              attributes: {
                access_token: 'terminal49-local-jwt',
                account_id: 'account-123',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer workos-mcp-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/v2/connected-clients/resolve',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'X-T49-Connected-Clients-Resolve-Secret': 'resolve-secret',
        }),
        body: JSON.stringify({ access_token: 'workos-mcp-token' }),
      }),
    );
    expect(mockState.serverCreateArgs[0]).toMatchObject({
      apiToken: 'Bearer terminal49-local-jwt',
      apiBaseUrl: 'https://api.test/v2',
      accountId: 'account-123',
      options: { credentialType: 'user' },
    });
  });

  it('skips the SQL access check when the toolsets header leaves analytics out', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.T49_API_BASE_URL = 'https://api.test/v2';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | Request) => {
        urls.push(typeof input === 'string' ? input : input.url);
        return Response.json({
          data: {
            attributes: {
              access_token: 'terminal49-local-jwt',
              account_id: 'account-123',
            },
          },
        });
      }),
    );

    const { default: handler } = await import('../../../api/mcp.ts');
    await handler(
      createRequest({
        headers: {
          host: 'localhost',
          authorization: 'Bearer workos-mcp-token',
          'x-t49-mcp-toolsets': 'core',
        },
      }) as any,
      new MockResponse() as any,
    );

    expect(urls.some((url) => url.includes('assistant_views'))).toBe(false);
    expect(mockState.serverCreateArgs[0]).toMatchObject({
      options: { toolsets: ['core'] },
    });
  });

  it.each([
    [200, { views: [] }, true],
    [403, { error: 'Assistant SQL is not enabled for this account' }, false],
  ])(
    'serves analytics to a signed-in user only when the account has SQL access (%i)',
    async (status, body, listed) => {
      process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
      process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
      process.env.T49_API_BASE_URL = 'https://api.test/v2';
      process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
      const probes: Request[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | Request, init?: RequestInit) => {
          const request =
            input instanceof Request ? input : new Request(input, init);
          if (request.url.endsWith('/assistant_views')) {
            probes.push(request);
            return Response.json(body, { status });
          }
          return Response.json({
            data: {
              attributes: {
                access_token: 'terminal49-local-jwt',
                account_id: 'account-123',
              },
            },
          });
        }),
      );

      const { default: handler } = await import('../../../api/mcp.ts');
      const req = createRequest({
        headers: {
          host: 'localhost',
          authorization: 'Bearer workos-mcp-token',
        },
      });
      await handler(req as any, new MockResponse() as any);

      expect(probes).toHaveLength(1);
      expect(probes[0]!.headers.get('authorization')).toBe(
        'Bearer terminal49-local-jwt',
      );
      expect(probes[0]!.headers.get('x-account-id')).toBe('account-123');
      const toolsets = mockState.serverCreateArgs[0]!.options!
        .toolsets as string[];
      expect(toolsets.includes('analytics')).toBe(listed);
      expect(toolsets).toEqual(expect.arrayContaining([...DEFAULT_TOOLSETS]));
    },
  );

  it('never checks SQL access for an API key', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { default: handler } = await import('../../../api/mcp.ts');
    await handler(
      createRequest({
        headers: { host: 'localhost', authorization: 'Token test-key' },
      }) as any,
      new MockResponse() as any,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockState.serverCreateArgs[0]!.options!.toolsets).toEqual(
      DEFAULT_TOOLSETS,
    );
  });

  it('returns a metadata challenge when WorkOS MCP resolve fails', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'not connected' }), {
            status: 401,
          }),
      ),
    );

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer workos-mcp-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.headers['WWW-Authenticate']).toContain('Bearer realm="mcp"');
    expect(res.headers['WWW-Authenticate']).toContain(
      'resource_metadata="https://mcp.test/.well-known/oauth-protected-resource"',
    );
    expect(mockState.servers).toHaveLength(0);
  });

  it('preserves account-level resolver denials as 403 without an OAuth challenge', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'rollout gate disabled' }), {
            status: 403,
          }),
      ),
    );

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer valid-workos-mcp-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(403);
    expect(res.payload).toEqual({
      error: 'Forbidden',
      message: 'Terminal49 access is not enabled for this account.',
    });
    expect(res.headers['WWW-Authenticate']).toBeUndefined();
    expect(mockState.servers).toHaveLength(0);
  });

  it.each([
    [
      'billing_access_restricted',
      'Terminal49 access for this account is paused because of a billing issue. An account manager can resolve it at https://app.terminal49.com/settings/billing, then retry.',
    ],
    [
      'account_onboarding_incomplete',
      'This Terminal49 account has not finished setup. Sign in at https://app.terminal49.com to complete account onboarding, then retry.',
    ],
  ])(
    'explains a %s resolver refusal without echoing upstream text',
    async (code, message) => {
      process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
      process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
      process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
      process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({ error: 'internal upstream detail', code }),
              { status: 403 },
            ),
        ),
      );

      const { default: handler } = await import('../../../api/mcp.ts');
      const req = createRequest({
        headers: {
          host: 'localhost',
          authorization: 'Bearer valid-workos-mcp-token',
        },
      });
      const res = new MockResponse();

      await handler(req as any, res as any);

      expect(res.statusCode).toBe(403);
      expect(res.payload).toEqual({ error: 'Forbidden', code, message });
      expect(res.headers['WWW-Authenticate']).toBeUndefined();
      expect(mockState.servers).toHaveLength(0);
    },
  );

  it('keeps an unknown resolver refusal code generic', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'nope', code: 'toString' }), {
            status: 403,
          }),
      ),
    );

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer valid-workos-mcp-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(403);
    expect(res.payload).toEqual({
      error: 'Forbidden',
      message: 'Terminal49 access is not enabled for this account.',
    });
  });

  it('omits resource_metadata from the 401 challenge when WorkOS is not configured', async () => {
    // Token / client-secret deployment: no WORKOS_* env. Advertising OAuth
    // discovery would send clients to a PRM endpoint that 500s.
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({ headers: { host: 'localhost' } });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.headers['WWW-Authenticate']).toContain('Bearer realm="mcp"');
    expect(res.headers['WWW-Authenticate']).not.toContain('resource_metadata');
  });

  it('includes resource_metadata when AuthKit is enabled and WorkOS is configured', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({ headers: { host: 'localhost' } });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.headers['WWW-Authenticate']).toContain(
      'resource_metadata="https://mcp.test/.well-known/oauth-protected-resource"',
    );
  });

  it('omits resource_metadata when WorkOS is configured but AuthKit is disabled', async () => {
    // WORKOS_* is set, but the Bearer resolver path is off — advertising OAuth
    // would make a client complete the flow then loop with an unresolved token.
    process.env.WORKOS_AUTHORIZATION_SERVER_URL = 'https://auth.workos.test';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({ headers: { host: 'localhost' } });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.headers['WWW-Authenticate']).not.toContain('resource_metadata');
  });

  it('returns 502 (not 401) when the WorkOS resolve endpoint is unavailable', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    process.env.T49_CONNECTED_CLIENTS_RESOLVE_SECRET = 'resolve-secret';
    process.env.WORKOS_MCP_RESOURCE = 'https://mcp.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'upstream down' }), {
            status: 503,
          }),
      ),
    );

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: { host: 'localhost', authorization: 'Bearer workos-mcp-token' },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    // A resolver outage must not be reported as an invalid token, or clients
    // discard a valid token and loop through re-auth instead of retrying.
    expect(res.statusCode).toBe(502);
    expect(res.headers['WWW-Authenticate']).toBeUndefined();
    expect(mockState.servers).toHaveLength(0);
  });

  it('returns 500 when AuthKit is enabled but the resolve secret is missing', async () => {
    process.env.T49_MCP_AUTHKIT_ENABLED = 'true';
    // No T49_CONNECTED_CLIENTS_RESOLVE_SECRET set — a server misconfiguration.
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: { host: 'localhost', authorization: 'Bearer workos-mcp-token' },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockState.servers).toHaveLength(0);
  });

  it('returns 401 when Authorization token does not match T49_MCP_CLIENT_SECRET', async () => {
    process.env.T49_API_TOKEN = 'env-token-value';
    process.env.T49_MCP_CLIENT_SECRET = 'expected-client-secret';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer wrong-client-secret',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.payload).toMatchObject({
      error: 'Unauthorized',
      message: 'Invalid client credentials.',
    });
    expect(mockState.servers).toHaveLength(0);
    expect(mockState.handlers).toHaveLength(0);
  });

  it('returns 500 when T49_API_TOKEN is set without T49_MCP_CLIENT_SECRET', async () => {
    process.env.T49_API_TOKEN = 'env-token-value';

    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
        authorization: 'Bearer any-client-token',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(500);
    expect(res.payload).toMatchObject({
      error: 'Server misconfiguration',
    });
    expect(mockState.servers).toHaveLength(0);
    expect(mockState.handlers).toHaveLength(0);
  });

  it('returns 401 when neither Authorization header nor T49_API_TOKEN is set', async () => {
    const { default: handler } = await import('../../../api/mcp.ts');
    const req = createRequest({
      headers: {
        host: 'localhost',
      },
    });
    const res = new MockResponse();

    await handler(req as any, res as any);

    expect(res.statusCode).toBe(401);
    expect(res.payload).toMatchObject({
      error: 'Unauthorized',
    });
    expect(mockState.servers).toHaveLength(0);
    expect(mockState.handlers).toHaveLength(0);
  });
});
