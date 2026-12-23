import { describe, expect, it } from 'vite-plus/test';
import { Terminal49Client } from './client.js';
import { AuthenticationError } from './client/errors.js';
import { createMockFetch, jsonResponse } from './test/mock-fetch.js';

const baseUrl = 'https://api.test/v2';
const usersDoc = {
  data: [
    {
      id: '5f0c2e1a-8b7d-4c3e-9a1f-2d3c4b5a6e7f',
      type: 'user',
      attributes: {
        email: 'jordan@example.com',
        name: 'Jordan Lee',
        role: 'account_manager',
        disabled: false,
        developer: false,
        job_title: 'Logistics Manager',
        created_at: '2025-03-04T17:22:10Z',
      },
    },
    {
      id: '8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      type: 'user',
      attributes: {
        email: 'sam@example.com',
        name: 'Sam Ortiz',
        role: 'member',
        disabled: true,
        developer: null,
        job_title: null,
        created_at: '2024-11-20T09:05:00Z',
      },
    },
  ],
};

function clientFor(response: () => Response) {
  const { fetchImpl, calls } = createMockFetch({ '/users': response });
  // SAFETY: `fetchImpl` is a test-only constructor option, as in client.test.ts.
  const client = new Terminal49Client({
    apiToken: 'Bearer user-token',
    apiBaseUrl: baseUrl,
    fetchImpl,
  } as any);
  return { client, calls };
}

describe('Terminal49Client.listUsers', () => {
  it('calls GET /users and returns the JSON:API document', async () => {
    const { client, calls } = clientFor(() => jsonResponse(usersDoc));

    const result: any = await client.listUsers();

    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/v2/users');
    expect(calls[0].init?.method ?? 'GET').toBe('GET');
    expect(result.data.map((user: any) => user.attributes.email)).toEqual([
      'jordan@example.com',
      'sam@example.com',
    ]);
  });

  it('raises AuthenticationError when the credential is an API key', async () => {
    const { client } = clientFor(() =>
      jsonResponse({ errors: [{ status: '401', title: 'Unauthorized' }] }, 401),
    );

    await expect(client.listUsers()).rejects.toBeInstanceOf(
      AuthenticationError,
    );
  });
});
