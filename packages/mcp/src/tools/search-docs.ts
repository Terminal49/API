/**
 * search_docs tool
 * Searches the public Terminal49 documentation (terminal49.com/docs), so
 * results always match what is live. With a Mintlify assistant API key it uses the documented
 * REST search API; without one it uses the public site’s Markdown search endpoint.
 * It also searches the Help Center (help.terminal49.com), which covers dashboard how-tos the
 * docs don't, and interleaves the two. Either source may fail without failing the search.
 */

import { z } from 'zod';
import type { ToolContext } from './context.js';
import { searchHelpCenter } from './help-center.js';

export const PUBLIC_DOCS_SEARCH_URL =
  'https://terminal49.com/docs/.well-known/search';
// `terminal49` is the domain identifier from terminal49.mintlify.app.
export const MINTLIFY_SEARCH_API_URL =
  'https://api.mintlify.com/discovery/v1/search/terminal49';
const DOCS_ORIGIN = 'https://terminal49.com/docs';
const TIMEOUT_MS = 10_000;
const MAX_CONTENT_CHARS = 1_200;

export interface DocsResult {
  title: string;
  url: string;
  page: string;
  content: string;
}

export interface SearchDocsResponse {
  query: string;
  total_results: number;
  results: DocsResult[];
  warnings?: string[];
}

export interface SearchDocsOptions {
  /** Mintlify assistant API key (`mint_dsc_…`). Selects the REST search API when set. */
  assistantApiKey?: string;
  fetchImpl?: typeof fetch;
}

export async function executeSearchDocs(
  args: { query: string; limit?: number },
  context: Pick<ToolContext, 'me'>,
  { assistantApiKey, fetchImpl = fetch }: SearchDocsOptions = {},
): Promise<SearchDocsResponse> {
  const limit = args.limit ?? 5;
  const apiKey = assistantApiKey?.trim();
  if (apiKey) await context.me();
  const [docs, help] = await Promise.allSettled([
    apiKey
      ? searchViaRest(args.query, limit, apiKey, fetchImpl)
      : searchViaPublic(args.query, limit, fetchImpl),
    searchHelp(args.query, limit, fetchImpl),
  ]);
  // Fail when neither source can answer; disclose degraded developer coverage otherwise.
  if (
    docs.status === 'rejected' &&
    (help.status === 'rejected' || help.value.length === 0)
  ) {
    throw docs.reason;
  }
  const results = interleave(
    docs.status === 'fulfilled' ? docs.value : [],
    help.status === 'fulfilled' ? help.value : [],
  ).slice(0, limit);
  return {
    query: args.query,
    total_results: results.length,
    results,
    ...(docs.status === 'rejected'
      ? {
          warnings: [
            'Developer documentation search is unavailable. These results cover only the Help Center, not the developer documentation.',
          ],
        }
      : {}),
  };
}

async function searchHelp(
  query: string,
  limit: number,
  fetchImpl: typeof fetch,
): Promise<DocsResult[]> {
  const articles = await searchHelpCenter(query, limit, fetchImpl);
  return articles.map((article) => ({
    title: article.title,
    url: article.url,
    page: article.url.slice(article.url.indexOf('/articles/') + 1),
    content: truncate(article.text),
  }));
}

// Alternate the sources so the best match from each lands in the first results.
function interleave(docs: DocsResult[], help: DocsResult[]): DocsResult[] {
  const merged: DocsResult[] = [];
  for (let i = 0; i < Math.max(docs.length, help.length); i += 1) {
    if (docs[i]) merged.push(docs[i]!);
    if (help[i]) merged.push(help[i]!);
  }
  return merged;
}

async function searchViaRest(
  query: string,
  limit: number,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<DocsResult[]> {
  const response = await fetchImpl(MINTLIFY_SEARCH_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ query, pageSize: limit }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Documentation search failed (HTTP ${response.status}).`);
  }
  return restResultsSchema
    .parse(await response.json())
    .map(restResult)
    .filter((result): result is DocsResult => result !== null)
    .slice(0, limit);
}

const restResultsSchema = z.array(
  z.object({
    content: z.string(),
    path: z.string(),
    metadata: z.object({ title: z.string().optional() }).optional(),
  }),
);

// REST results carry a page path and the matching content; the title comes from
// metadata when present, else the section's first heading, else the path.
function restResult({
  content,
  path,
  metadata,
}: z.infer<typeof restResultsSchema>[number]): DocsResult | null {
  const candidate = path.startsWith('https://')
    ? path
    : `${DOCS_ORIGIN}/${path.replace(/^\/+/, '')}`;
  const url = docsUrl(candidate);
  if (!url) return null;
  const heading = content.match(/^#+ (.+)$/m)?.[1]?.trim();
  return {
    title: metadata?.title || heading || path,
    url,
    page: url.slice(DOCS_ORIGIN.length + 1),
    content: truncate(content.trim()),
  };
}

function docsUrl(candidate: string): string | null {
  try {
    const url = new URL(candidate);
    if (
      url.origin !== 'https://terminal49.com' ||
      url.username ||
      url.password ||
      (url.pathname !== '/docs' && !url.pathname.startsWith('/docs/'))
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

function truncate(content: string): string {
  return content.length > MAX_CONTENT_CHARS
    ? `${content.slice(0, MAX_CONTENT_CHARS)}…`
    : content;
}

// The current public site exposes Markdown search results without a Mintlify key.
async function searchViaPublic(
  query: string,
  limit: number,
  fetchImpl: typeof fetch,
): Promise<DocsResult[]> {
  const response = await fetchImpl(
    `${PUBLIC_DOCS_SEARCH_URL}?${new URLSearchParams({ q: query })}`,
    {
      // The search endpoint already returns Markdown. Requesting text/markdown
      // triggers the site's page-conversion middleware and flattens its sections.
      headers: { Accept: '*/*' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok)
    throw new Error(
      `Public documentation search failed (HTTP ${response.status}).`,
    );
  const body = (await response.text()).replace(/\r\n/g, '\n').trim();
  if (!body.startsWith('# Search results for '))
    throw new Error('Invalid public documentation search response.');
  return [
    ...body.matchAll(
      /^## ([^\n]+)\n\nSource: ([^\n]+)\nPath: ([^\n]+)\nScore: [^\n]+\n\n([\s\S]*?)(?=\n## [^\n]+\n\nSource:|(?![\s\S]))/gm,
    ),
  ]
    .flatMap((match) => {
      const url = docsUrl(match[2]!);
      return url
        ? [
            {
              title: match[1]!,
              url,
              page: url.slice(DOCS_ORIGIN.length + 1).split('#')[0]!,
              content: truncate(match[4]!.trim()),
            },
          ]
        : [];
    })
    .slice(0, limit);
}
