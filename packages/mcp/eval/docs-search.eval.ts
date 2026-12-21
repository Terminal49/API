import { describe, expect, it } from 'vite-plus/test';
import { executeSearchDocs } from '../src/tools/search-docs.js';

// Public retrieval only: no customer data, credentials, model calls, or writes.
// Run explicitly: DOCS_SEARCH_LIVE=1 npm run eval --workspace @terminal49/mcp -- eval/docs-search.eval.ts
const cases = [
  { query: 'routing API', expected: /\/in-depth-guides\/routing(?:#|$)/ },
  {
    query:
      'where in our documentation can I share instructions for requesting the routing API for specific containers',
    expected: /\/in-depth-guides\/routing(?:#|$)/,
  },
  { query: 'webhooks', expected: /webhook/i },
  { query: 'API key', expected: /api.key|authentication/i },
];

describe.runIf(process.env.DOCS_SEARCH_LIVE === '1')(
  'live public docs retrieval',
  () => {
    it.each(cases)(
      'finds documentation for $query',
      async ({ query, expected }) => {
        const result = await executeSearchDocs(
          { query, limit: 10 },
          {
            me: async () => {
              throw new Error(
                'Public documentation search must not require an identity',
              );
            },
          },
        );
        expect(
          result.results.some(
            (item) => expected.test(item.url) || expected.test(item.title),
          ),
        ).toBe(true);
        if (query.includes('specific containers')) {
          const guide = result.results.find((item) =>
            item.url.includes('/in-depth-guides/routing'),
          );
          expect(guide?.content).toContain('/v2/containers/{id}/map_geojson');
        }
      },
    );
  },
);
