import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { FakeRequest, FakeRoutes } from './test/fake-api.js';
import { callTool, type ClientOptions } from './test/call-tool.js';

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
  flush: vi.fn().mockResolvedValue(true),
  isInitialized: vi.fn(() => false),
  wrapMcpServerWithSentry: vi.fn((server) => server),
}));

// Synthetic identifiers only.
const CONTAINER_ID = '11111111-1111-4111-8111-111111111111';
const SHIPMENT_ID = '22222222-2222-4222-8222-222222222222';
const CONTAINER_NUMBER = 'CAIU1234567';
const UNKNOWN_NUMBER = 'ZZZU0000000';

const PROTOCOLS: Array<{
  protocolVersion: string;
  clientOptions: ClientOptions;
}> = [
  {
    protocolVersion: '2025-11-25',
    clientOptions: { supportedProtocolVersions: ['2025-11-25'] },
  },
  {
    protocolVersion: '2026-07-28',
    clientOptions: { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  },
] as const;

function containerHit(withShipmentId: boolean) {
  return {
    type: 'search_result',
    id: CONTAINER_ID,
    attributes: {
      entity_type: 'container',
      number: CONTAINER_NUMBER,
      scac: 'MAEU',
      ...(withShipmentId ? { shipment_id: SHIPMENT_ID } : {}),
    },
  };
}

function searchRoutes(withShipmentId: boolean): FakeRoutes {
  return {
    'GET /search': (request: FakeRequest) => ({
      body: {
        data:
          request.query.get('query') === CONTAINER_NUMBER
            ? [containerHit(withShipmentId)]
            : [],
      },
    }),
    [`GET /shipments/${SHIPMENT_ID}`]: {
      body: {
        data: {
          id: SHIPMENT_ID,
          type: 'shipment',
          attributes: {
            bill_of_lading_number: 'MAEU000000001',
            shipping_line_scac: 'MAEU',
            ref_numbers: [],
            port_of_discharge_name: 'Example Port',
          },
          relationships: {
            containers: { data: [{ id: CONTAINER_ID, type: 'container' }] },
          },
        },
        included: [
          {
            id: CONTAINER_ID,
            type: 'container',
            attributes: { number: CONTAINER_NUMBER },
          },
        ],
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(PROTOCOLS)(
  'search_container over a strict $protocolVersion client',
  ({ clientOptions }) => {
    it('keeps shipment_id on a single container match', async () => {
      const result = await callTool(
        'search_container',
        { query: CONTAINER_NUMBER },
        searchRoutes(true),
        {},
        clientOptions,
      );

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        total_results: 1,
        containers: [
          {
            id: CONTAINER_ID,
            container_number: CONTAINER_NUMBER,
            shipping_line: 'MAEU',
            shipment_id: SHIPMENT_ID,
          },
        ],
      });
    });

    it('returns a single container match without shipment_id', async () => {
      const result = await callTool(
        'search_container',
        { query: CONTAINER_NUMBER },
        searchRoutes(false),
        {},
        clientOptions,
      );

      expect(result.isError).not.toBe(true);
      const containers = (
        result.structuredContent as { containers: Record<string, unknown>[] }
      ).containers;
      expect(containers).toHaveLength(1);
      expect(containers[0]).toMatchObject({ id: CONTAINER_ID });
      expect(containers[0]).not.toHaveProperty('shipment_id');
    });

    it('returns an empty result for a single query with no match', async () => {
      const result = await callTool(
        'search_container',
        { query: UNKNOWN_NUMBER },
        searchRoutes(true),
        {},
        clientOptions,
      );

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        containers: [],
        shipments: [],
        tracking_requests: [],
        total_results: 0,
      });
    });

    it('resolves a batch with a match that carries shipment_id and a miss', async () => {
      const result = await callTool(
        'search_container',
        { queries: [CONTAINER_NUMBER, UNKNOWN_NUMBER] },
        searchRoutes(true),
        {},
        clientOptions,
      );

      expect(result.isError).not.toBe(true);
      const { results } = result.structuredContent as {
        results: Array<{
          query: string;
          match: string;
          containers: Record<string, unknown>[];
          shipments: Array<{ id: string }>;
        }>;
      };
      expect(results.map((row) => [row.query, row.match])).toEqual([
        [CONTAINER_NUMBER, 'exact'],
        [UNKNOWN_NUMBER, 'not_found'],
      ]);
      expect(results[0].containers[0]).toMatchObject({
        shipment_id: SHIPMENT_ID,
      });
      expect(results[0].shipments.map((s) => s.id)).toEqual([SHIPMENT_ID]);
    });
  },
);
