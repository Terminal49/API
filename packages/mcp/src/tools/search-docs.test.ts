import type { ToolContext } from './context.js';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  executeSearchDocs,
  PUBLIC_DOCS_SEARCH_URL,
  MINTLIFY_SEARCH_API_URL,
} from './search-docs.js';
import { searchHelpCenter } from './help-center.js';

vi.mock('./help-center.js', () => ({
  searchHelpCenter: vi.fn(async () => []),
}));
const context: Pick<ToolContext, 'me'> = {
  me: async () => {
    throw new Error('Public search must not need identity');
  },
};
const help = {
  title: 'Get an API key',
  url: 'https://help.terminal49.com/articles/1-api-key',
  text: 'Set up access.',
};
const route = 'https://terminal49.com/docs/api-docs/in-depth-guides/routing';
function searchResult(
  url = route,
  content = 'GET /v2/containers/{id}/map_geojson returns a GeoJSON FeatureCollection.',
) {
  return `# Search results for "routing"\n\n## Routing guide\n\nSource: ${url}\nPath: /api-docs/in-depth-guides/routing\nScore: 0.9\n\n${content}\n`;
}

describe('public developer documentation search', () => {
  it.each([
    'routing API',
    'where in our documentation can I share instructions for requesting the routing API for specific containers',
    'request routing API data for specific containers',
    'routing data API get container route endpoint',
    'API reference container route routing data endpoint',
    'routing guide request route data for container POST routing endpoint',
  ])(
    'returns routing instructions for %s without contacting Mintlify',
    async (query) => {
      vi.mocked(searchHelpCenter).mockResolvedValueOnce([help]);
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        expect(`${url.origin}${url.pathname}`).toBe(PUBLIC_DOCS_SEARCH_URL);
        expect(url.searchParams.get('q')).toBe(query);
        return new Response(searchResult());
      });
      const result = await executeSearchDocs({ query }, context, { fetchImpl });
      expect(result.results[0]?.url).toBe(route);
      expect(result.results[0]?.content).toContain(
        'GET /v2/containers/{id}/map_geojson',
      );
      expect(result.results[1]?.url).toBe(help.url);
      expect(fetchImpl).toHaveBeenCalledOnce();
      const init = fetchImpl.mock.calls[0]![1]!;
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('Accept')).toBe('*/*');
      expect(new Headers(init.headers).has('Authorization')).toBe(false);
    },
  );

  it('keeps multiline section contents and anchors across multiple results', async () => {
    const body =
      searchResult(
        `${route}#getting-started`,
        'First paragraph.\n\n#### Example\n\nGET /v2/containers/{id}/map_geojson',
      ) +
      '\n## Webhooks\n\nSource: https://terminal49.com/docs/webhooks\nPath: /webhooks\nScore: 0.8\n\nWebhook instructions.';
    const result = await executeSearchDocs({ query: 'routing' }, context, {
      fetchImpl: async () => new Response(body),
    });
    expect(result.results).toHaveLength(2);
    expect(result.results[0]?.url).toBe(`${route}#getting-started`);
    expect(result.results[0]?.page).toBe('api-docs/in-depth-guides/routing');
    expect(result.results[0]?.content).toContain('#### Example\n\nGET');
    expect(result.results[1]?.content).toBe('Webhook instructions.');
  });

  it.each([
    'https://example.com/docs/guide',
    'https://terminal49.com/docs-other',
    'https://terminal49.com/docs/../account',
    'https://user:pass@terminal49.com/docs/guide',
  ])('rejects unsafe result URL %s', async (url) => {
    const result = await executeSearchDocs({ query: 'q' }, context, {
      fetchImpl: async () => new Response(searchResult(url)),
    });
    expect(result.results).toEqual([]);
  });

  it('enforces the combined limit and excerpt bound', async () => {
    vi.mocked(searchHelpCenter).mockResolvedValueOnce([help]);
    const result = await executeSearchDocs({ query: 'q', limit: 1 }, context, {
      fetchImpl: async () =>
        new Response(searchResult(route, 'x'.repeat(2000))),
    });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.content.length).toBe(1201);
  });

  it('reports missing developer coverage even when Help Center results succeed', async () => {
    vi.mocked(searchHelpCenter).mockResolvedValueOnce([help]);
    const result = await executeSearchDocs({ query: 'q' }, context, {
      fetchImpl: async () => new Response('not found', { status: 404 }),
    });
    expect(result.results[0]?.url).toBe(help.url);
    expect(result.warnings?.[0]).toContain('only the Help Center');
  });

  it('returns docs when Help Center fails', async () => {
    vi.mocked(searchHelpCenter).mockRejectedValueOnce(new Error('unavailable'));
    const result = await executeSearchDocs({ query: 'q' }, context, {
      fetchImpl: async () => new Response(searchResult()),
    });
    expect(result.results[0]?.url).toBe(route);
  });

  it('distinguishes empty searches from invalid responses and unavailable sources', async () => {
    expect(
      (
        await executeSearchDocs({ query: 'q' }, context, {
          fetchImpl: async () =>
            new Response('# Search results for "q"\n\nNo results found.'),
        })
      ).results,
    ).toEqual([]);
    await expect(
      executeSearchDocs({ query: 'q' }, context, {
        fetchImpl: async () => new Response('<html>Unavailable</html>'),
      }),
    ).rejects.toThrow('Invalid public documentation');
    await expect(
      executeSearchDocs({ query: 'q' }, context, {
        fetchImpl: async () =>
          new Response('private upstream detail', { status: 503 }),
      }),
    ).rejects.toThrow('HTTP 503');
  });
});

describe('configured Mintlify REST compatibility', () => {
  it('validates identity before using the operator key', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      executeSearchDocs({ query: 'q' }, context, {
        assistantApiKey: 'mint_dsc_dummy',
        fetchImpl,
      }),
    ).rejects.toThrow('identity');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('preserves REST results and never sends the key to the public site', async () => {
    const me = vi.fn<ToolContext['me']>().mockResolvedValue({
      id: 'dummy',
      kind: 'api_key',
      channel: 'api',
      features: {},
      account: { id: 'dummy', companyName: 'Example' },
      user: null,
    });
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json([{ path: 'guide', content: '## Guide\n\nInstructions.' }]),
    );
    const result = await executeSearchDocs(
      { query: 'q' },
      { me },
      { assistantApiKey: 'mint_dsc_dummy', fetchImpl },
    );
    expect(result.results[0]?.url).toBe('https://terminal49.com/docs/guide');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(MINTLIFY_SEARCH_API_URL);
    expect(
      new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('Authorization'),
    ).toBe('Bearer mint_dsc_dummy');
    expect(me).toHaveBeenCalledOnce();
  });
});
