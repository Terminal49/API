import { describe, expect, it } from 'vite-plus/test';
import { Terminal49Client } from './client.js';
import { createMockFetch, jsonResponse } from './test/mock-fetch.js';

describe('terminalSchedules', () => {
  const id = '5f0c2e1a-8b7d-4c3e-9a1f-2d3c4b5a6e7f';
  it('omits an absent port and URL-encodes literal vessel filters', async () => {
    const terminal = {
      id,
      type: 'terminal',
      attributes: {
        name: 'East Wharf',
        port_name: 'New York',
        port_code: 'USNYC',
        facility_code: 'ABCD',
        time_zone: 'America/New_York',
        observed_at: '2026-12-05T17:04:00Z',
      },
    };
    const visits = { data: [], meta: { next_page: null } };
    const { calls, fetchImpl } = createMockFetch({
      '/terminal_schedules/terminals': () => jsonResponse({ data: [terminal] }),
      '/terminal_schedules/terminals?port=USNYC': () =>
        jsonResponse({ data: [terminal] }),
      [`/terminal_schedules?terminal_id=${id}&vessel=A & B&page=2`]: () =>
        jsonResponse(visits),
    });
    const client = new Terminal49Client({
      apiToken: 'TEST_KEY',
      apiBaseUrl: 'https://api.test/v2',
      fetchImpl,
      maxRetries: 0,
    });
    const schedules = client.terminalSchedules;
    expect(await schedules.terminals()).toEqual({ data: [terminal] });
    const { data } = await schedules.terminals('USNYC');
    expect(
      await schedules.list({
        terminal_id: data[0].id,
        vessel: 'A & B',
        page: 2,
      }),
    ).toEqual(visits);
    expect(calls.map((c) => [c.init?.method, c.url.pathname])).toEqual([
      ['GET', '/v2/terminal_schedules/terminals'],
      ['GET', '/v2/terminal_schedules/terminals'],
      ['GET', '/v2/terminal_schedules'],
    ]);
    expect(calls[2].url.searchParams.get('vessel')).toBe('A & B');
  });
});
