import { readContainerResource } from '../resources/container.js';
import {
  FeatureNotEnabledError,
  mapContainerRoute,
  NotFoundError,
  type Terminal49Client,
} from '@terminal49/sdk';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { executeCancelTrackingRequest } from './cancel-tracking-request.js';
import { auditEvents, tokenOf, writeContext } from '../test/write-context.js';
import { containerStatusSchema, executeGetContainer } from './get-container.js';
import { executeGetContainerRoute } from './get-container-route.js';
import {
  executeGetShipmentDetails,
  shipmentDetailsSchema,
} from './get-shipment-details.js';
import {
  executeListAccountUsers,
  MAX_USERS,
  USERS_AUTH_NOTE,
} from './list-account-users.js';
import { executeListContainers } from './list-containers.js';
import { executeListShipments } from './list-shipments.js';
import { executeListTrackingRequests } from './list-tracking-requests.js';
import { executeResumeShipmentTracking } from './resume-shipment-tracking.js';
import { createFeedbackHandler, executeSendFeedback } from './send-feedback.js';
import { executeSearchContainer } from './search-container.js';
import { executeStopShipmentTracking } from './stop-shipment-tracking.js';
import { executeTrackContainer } from './track-container.js';
import { buildListContract } from '../server.js';
import { bothFormats } from '../test/both-formats.js';
import { EXPECTED_ROUTE_SUMMARY, routeFixture } from '../test/route-fixture.js';

function asClient(client: unknown): Terminal49Client {
  return client as Terminal49Client;
}

function buildContainerRaw(containerId = 'container-1') {
  return {
    data: {
      id: containerId,
      type: 'container',
      attributes: {
        number: 'CAIU1234567',
        equipment_type: 'dry',
        equipment_length: 40,
        equipment_height: 'high_cube',
        weight_in_lbs: 12000,
        location_at_pod_terminal: 'APM',
        available_for_pickup: true,
        current_status: 'available',
        pod_arrived_at: '2025-01-01T00:00:00Z',
        pod_discharged_at: '2025-01-02T00:00:00Z',
        pickup_lfd: '2099-01-10',
        pod_timezone: 'America/Los_Angeles',
        terminal_checked_at: '2099-01-05T00:00:00Z',
        import_deadlines: {
          pickup_lfd_terminal: '2099-01-10T00:00:00Z',
          pickup_lfd_rail: null,
          pickup_lfd_line: '2099-01-12T00:00:00Z',
        },
        fees_at_pod_terminal: [],
        holds_at_pod_terminal: [],
        created_at: '2025-01-01T00:00:00Z',
      },
      relationships: {
        shipment: { data: { id: 'shipment-1', type: 'shipment' } },
        pod_terminal: { data: { id: 'terminal-1', type: 'terminal' } },
      },
    },
    included: [
      {
        id: 'shipment-1',
        type: 'shipment',
        attributes: {
          ref_numbers: ['PO-1'],
          shipping_line_scac: 'MAEU',
          shipping_line_name: 'Maersk',
        },
      },
      {
        id: 'terminal-1',
        type: 'terminal',
        attributes: {
          name: 'APM Los Angeles',
          firms_code: 'Y123',
        },
      },
      {
        id: 'evt-1',
        type: 'transport_event',
        attributes: {
          event: 'container.transport.rail_departed',
          timestamp: '2025-01-03T00:00:00Z',
          location_name: 'Los Angeles',
        },
      },
    ],
  };
}

function buildShipmentRaw() {
  return {
    data: {
      id: 'shipment-1',
      type: 'shipment',
      attributes: {
        bill_of_lading_number: 'MAEU123',
        shipping_line_scac: 'MAEU',
        shipping_line_name: 'Maersk',
        ref_numbers: ['PO-1'],
        tags: ['priority'],
        updated_at: '2025-01-05T00:00:00Z',
        created_at: '2025-01-01T00:00:00Z',
      },
      relationships: {
        containers: { data: [{ id: 'container-1', type: 'container' }] },
      },
    },
    included: [
      {
        id: 'container-1',
        type: 'container',
        attributes: {
          number: 'CAIU1234567',
          equipment_type: '40HC',
          equipment_length: 40,
          available_for_pickup: true,
        },
      },
    ],
  };
}

async function executeSupportedShippingLines(
  args: { search?: string },
  client: Terminal49Client,
) {
  vi.resetModules();
  const { executeGetSupportedShippingLines } =
    await import('./get-supported-shipping-lines.js');

  return executeGetSupportedShippingLines(args, client);
}

describe('MCP tool contracts', () => {
  it('search_container returns normalized containers and shipments', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'sr-1',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: 'CAIU1234567',
              status: 'in_transit',
              scac: 'MAEU',
            },
          },
          {
            id: 'sr-2',
            type: 'search_result',
            attributes: {
              entity_type: 'shipment',
              ref_numbers: ['PO-1'],
              scac: 'MSCU',
            },
          },
        ],
      }),
    });

    const result = await executeSearchContainer(
      { query: 'CAIU1234567' },
      client,
    );

    expect(result.total_results).toBe(2);
    expect(result.containers[0]).toMatchObject({
      id: 'sr-1',
      container_number: 'CAIU1234567',
      shipping_line: 'MAEU',
    });
    expect(result.shipments[0]).toMatchObject({
      id: 'sr-2',
      shipping_line: 'MSCU',
    });
  });

  it('search_container shows the dashboard label of a container current_status', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'container-legacy-1',
            type: 'container',
            attributes: {
              number: 'TIIU1234567',
              shipping_line_name: 'MSCU',
              current_status: 'grounded',
              pod_full_out_at: '2026-02-17T01:00:00Z',
              pod_discharged_at: '2026-02-16T01:00:00Z',
              pod_arrived_at: '2026-02-15T01:00:00Z',
            },
          },
        ],
      }),
    });

    const result = await executeSearchContainer(
      { query: 'TIIU1234567' },
      client,
    );

    expect(result.containers[0]).toMatchObject({
      id: 'container-legacy-1',
      status: 'At Terminal',
    });
  });

  it('track_container creates tracking request and returns enriched container summary', async () => {
    const createFromInfer = vi.fn().mockResolvedValue({
      infer: { inferred_type: 'container' },
      trackingRequest: {
        included: [{ id: 'container-1', type: 'container' }],
      },
    });

    const getContainer = vi.fn().mockResolvedValue({
      raw: buildContainerRaw('container-1'),
      mapped: { id: 'container-1' },
    });

    const client = asClient({
      createTrackingRequestFromInfer: createFromInfer,
      containers: { get: getContainer },
    });

    const result = await executeTrackContainer(
      { number: 'CAIU2885402', scac: 'MAEU' },
      client,
      writeContext(client),
    );

    expect(createFromInfer).toHaveBeenCalledWith('CAIU2885402', {
      scac: 'MAEU',
      numberType: undefined,
      refNumbers: undefined,
    });
    // get_container now augments the default includes and returns the curated
    // (raw-sourced) summary only — no _mapped bloat.
    expect(getContainer).toHaveBeenCalledWith(
      'container-1',
      ['shipment', 'pod_terminal', 'transport_events'],
      { format: 'raw', includeHolds: true },
    );
    expect(result.tracking_request_created).toBe(true);
    expect(result.infer_result).toEqual({ inferred_type: 'container' });
    expect(result.container_number).toBe('CAIU1234567');
  });

  it('track_container bypasses infer when container is already tracked via search', async () => {
    const createFromInfer = vi.fn();
    const getContainer = vi.fn().mockResolvedValue({
      raw: buildContainerRaw('container-42'),
      mapped: { id: 'container-42' },
    });

    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'container-42',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: 'SELU4039824',
              scac: 'CMDU',
            },
          },
        ],
      }),
      createTrackingRequestFromInfer: createFromInfer,
      containers: { get: getContainer },
    });

    const result = await executeTrackContainer(
      { number: 'SELU4039824' },
      client,
      writeContext(client),
    );

    expect(createFromInfer).not.toHaveBeenCalled();
    expect(getContainer).toHaveBeenCalledWith(
      'container-42',
      ['shipment', 'pod_terminal', 'transport_events'],
      { format: 'raw', includeHolds: true },
    );
    expect(result.tracking_request_created).toBe(false);
    expect(result.container_number).toBe('CAIU1234567');
    expect(result.infer_result).toMatchObject({
      source: 'search_match',
      selected_scac: 'CMDU',
    });
  });

  it('track_container falls back to direct create when infer endpoint validation fails', async () => {
    const createFromInfer = vi
      .fn()
      .mockRejectedValue(
        new Error('Unprocessable Entity (/data/attributes/number)'),
      );
    const createTrackingRequest = vi.fn().mockResolvedValue({
      included: [{ id: 'container-77', type: 'container' }],
    });
    const getContainer = vi.fn().mockResolvedValue({
      raw: buildContainerRaw('container-77'),
      mapped: { id: 'container-77' },
    });

    const client = asClient({
      createTrackingRequestFromInfer: createFromInfer,
      createTrackingRequest,
      containers: { get: getContainer },
    });

    const result = await executeTrackContainer(
      { number: 'MSCU1234566', numberType: 'container', scac: 'MSCU' },
      client,
      writeContext(client),
    );

    expect(createFromInfer).toHaveBeenCalledTimes(1);
    expect(createTrackingRequest).toHaveBeenCalledWith({
      requestType: 'container',
      requestNumber: 'MSCU1234566',
      scac: 'MSCU',
      refNumbers: undefined,
    });
    expect(result.tracking_request_created).toBe(true);
    expect(result.id).toBe('container-77');
  });

  it('returns pre-arrival freight reports per bill in both lookups without changing active holds', async () => {
    const raw = buildContainerRaw('container-1');
    const active = [
      { name: 'ctf', status: 'hold', description: 'Clean Truck Fee' },
    ];
    const carrier = {
      source: 'shipping_line',
      state: 'cleared',
      recorded_at: '2025-01-02T08:00:00Z',
    };
    const freight = {
      id: 'freight-1',
      type: 'bill_of_lading_hold',
      attributes: {
        hold_type: 'freight',
        state: 'cleared',
        sources: [{ ...carrier, observed_at: '2025-01-02T03:00:00Z' }],
      },
      relationships: {
        bill_of_lading: { data: { type: 'bill_of_lading', id: 'bill-1' } },
      },
    };
    const pending = {
      ...freight,
      id: 'freight-2',
      attributes: {
        hold_type: 'freight',
        state: 'pending',
        sources: [{ ...carrier, state: 'pending' }],
      },
      relationships: {
        bill_of_lading: { data: { type: 'bill_of_lading', id: 'bill-2' } },
      },
    };
    const container = {
      ...raw.data,
      attributes: {
        ...raw.data.attributes,
        pod_arrived_at: null,
        pod_discharged_at: null,
        available_for_pickup: false,
        current_status: 'on_ship',
        holds_at_pod_terminal: active,
      },
      relationships: {
        ...raw.data.relationships,
        general_holds: {
          data: [freight, pending].map(({ type, id }) => ({ type, id })),
        },
      },
    };
    const shipment = buildShipmentRaw();
    const second = { id: 'container-2', type: 'container' };
    shipment.data.relationships.containers.data.push(second);
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          data: container,
          included: [...raw.included, freight, pending],
        }),
      },
      shipments: {
        get: vi.fn().mockResolvedValue({
          data: shipment.data,
          included: [container, second, pending, freight],
        }),
      },
    });

    const result = await executeGetContainer({ id: container.id }, client);
    containerStatusSchema.parse(result);
    expect(result.carrier_freight_releases).toEqual([
      { ...carrier, bill_of_lading_id: 'bill-1' },
      { ...carrier, bill_of_lading_id: 'bill-2', state: 'pending' },
    ]);
    expect(result.demurrage.holds_at_pod_terminal).toEqual(active);
    expect(result.location.available_for_pickup).toBe(false);
    const details = await executeGetShipmentDetails(
      { id: shipment.data.id },
      client,
    );
    shipmentDetailsSchema.parse(details);
    expect(details.containers?.containers[0].carrier_freight_releases).toEqual(
      result.carrier_freight_releases,
    );
    expect(details.containers?.containers[1].carrier_freight_releases).toEqual(
      [],
    );
  });

  it.each([null, '2025-01-03T07:00:00Z'])(
    'keeps facility observed_at (%s) separate from unconfirmed freight',
    async (observedAt) => {
      const raw = buildContainerRaw();
      const terminal = {
        source: 'terminal',
        state: 'cleared',
        observed_at: observedAt,
        recorded_at: '2025-01-03T08:00:00Z',
        detail: 'Facility check complete',
        reported_names: ['facility check'],
      };
      const facility = {
        type: 'container_hold',
        id: 'hold-1',
        attributes: {
          hold_type: 'other',
          state: 'cleared',
          sources: [{ ...terminal, raw_holds: ['unlisted'] }],
        },
        relationships: {
          terminal: { data: { type: 'terminal', id: 'terminal-1' } },
        },
      };
      const freight = {
        type: 'bill_of_lading_hold',
        id: 'hold-1',
        attributes: {
          hold_type: 'freight',
          state: 'cleared',
          sources: [terminal],
        },
        relationships: {
          bill_of_lading: { data: { type: 'bill_of_lading', id: 'bill-1' } },
        },
      };
      const line = {
        ...freight,
        id: 'hold-2',
        attributes: {
          hold_type: 'line',
          state: 'cleared',
          sources: [{ ...terminal, source: 'shipping_line' }],
        },
      };
      const data = {
        ...raw.data,
        relationships: {
          ...raw.data.relationships,
          general_holds: {
            data: [freight, line].map(({ type, id }) => ({ type, id })),
          },
          container_holds: { data: [{ type: facility.type, id: facility.id }] },
        },
      };
      const client = asClient({
        containers: {
          get: vi
            .fn()
            .mockResolvedValue({ data, included: [facility, line, freight] }),
        },
      });
      const result = await executeGetContainer({ id: data.id }, client);
      expect(result.carrier_freight_releases).toEqual([
        {
          bill_of_lading_id: 'bill-1',
          state: 'unknown',
          source: null,
          recorded_at: null,
        },
      ]);
      expect(result.facility_holds).toEqual([
        {
          terminal_id: 'terminal-1',
          hold_type: 'other',
          state: 'cleared',
          disposition: null,
          sources: [terminal],
        },
      ]);
      expect(result.demurrage.holds_at_pod_terminal).toEqual([]);
    },
  );

  it('omits shipment hold data when containers are disabled', async () => {
    const get = vi.fn().mockResolvedValue(buildShipmentRaw());
    const result = await executeGetShipmentDetails(
      { id: 'shipment-1', include_containers: false },
      asClient({ shipments: { get } }),
    );
    expect(get).toHaveBeenCalledWith('shipment-1', false, {
      format: 'raw',
      includeHolds: false,
    });
    expect(result.containers).toBeUndefined();
  });

  it('get_container returns stable shape with metadata and events summary', async () => {
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: buildContainerRaw('container-1'),
          mapped: { id: 'container-1' },
        }),
      },
    });

    const result = await executeGetContainer(
      {
        id: 'container-1',
        include: ['shipment', 'pod_terminal', 'transport_events'],
      },
      client,
    );

    expect(result).toMatchObject({
      id: 'container-1',
      container_number: 'CAIU1234567',
      shipment: { id: 'shipment-1', line: 'MAEU' },
      pod_terminal: { id: 'terminal-1' },
      carrier_freight_releases: [],
      facility_holds: [],
    });
    expect(result.events).toMatchObject({ count: 1, rail_events_count: 1 });
    expect(result._metadata.includes_loaded).toEqual([
      'shipment',
      'pod_terminal',
      'transport_events',
    ]);
  });

  it('get_container surfaces the API current_status as the authoritative headline', async () => {
    const rawContainer = buildContainerRaw('container-status');
    rawContainer.data.attributes.current_status = 'grounded';
    rawContainer.data.attributes.available_for_pickup = false;

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-status' },
        }),
      },
    });

    const result = await executeGetContainer(
      { id: 'container-status' },
      client,
    );

    // The dashboard label of the API status, never the code.
    expect(result.status).toBe('At Terminal');
    expect(result.status_source).toBe('current_status');
    expect(result._metadata.status_is_authoritative).toBe(true);
  });

  it('get_container derives a dashboard label when the API status is absent', async () => {
    const rawContainer = buildContainerRaw('container-discharged');
    delete (rawContainer.data.attributes as any).current_status;
    rawContainer.data.attributes.available_for_pickup = false;
    rawContainer.data.attributes.pod_arrived_at = '2026-02-10T00:00:00Z';
    rawContainer.data.attributes.pod_discharged_at = '2026-02-11T00:00:00Z';
    (rawContainer.data.attributes as any).pod_full_out_at = null;
    (rawContainer.data.attributes as any).delivered_at = null;
    (rawContainer.data.attributes as any).final_destination_full_out_at = null;
    (rawContainer.data.attributes as any).pod_rail_loaded_at = null;

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-discharged' },
        }),
      },
    });

    const result = await executeGetContainer(
      { id: 'container-discharged' },
      client,
    );

    expect(result.status).toBe('Not available');
    expect(result.status_source).toBe('derived');
    expect(result._metadata.status_is_authoritative).toBe(false);
    expect(result._metadata).not.toHaveProperty('derived_lifecycle');
  });

  it('get_container augments the default includes instead of replacing them', async () => {
    const get = vi.fn().mockResolvedValue({
      raw: buildContainerRaw('container-augment'),
      mapped: { id: 'container-augment' },
    });
    const client = asClient({ containers: { get } });

    const result = await executeGetContainer(
      { id: 'container-augment', include: ['transport_events'] },
      client,
    );

    // shipment + pod_terminal must survive even when only transport_events is requested.
    expect(get).toHaveBeenCalledWith(
      'container-augment',
      ['shipment', 'pod_terminal', 'transport_events'],
      { format: 'raw', includeHolds: true },
    );
    expect(result._metadata.includes_loaded).toEqual([
      'shipment',
      'pod_terminal',
      'transport_events',
    ]);
  });

  it('get_container preserves fee rows without adding the total twice', async () => {
    const rawContainer = buildContainerRaw('container-fees');
    (rawContainer.data.attributes as any).fees_at_pod_terminal = [
      { type: 'demurrage', amount: 200, currency_code: 'USD' },
      { type: 'exam', amount: 40, currency_code: 'USD' },
      { type: 'total', amount: 240, currency_code: 'USD' },
    ];

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-fees' },
        }),
      },
    });

    const result = await executeGetContainer({ id: 'container-fees' }, client);

    expect(result.demurrage.fees_at_pod_terminal).toEqual([
      { type: 'demurrage', amount: 200, currency_code: 'USD' },
      { type: 'exam', amount: 40, currency_code: 'USD' },
      { type: 'total', amount: 240, currency_code: 'USD' },
    ]);
    expect(result.demurrage.fees_total_amount).toBe(240);
    expect(result.demurrage.fees_currency_code).toBe('USD');
    expect(JSON.stringify(result.demurrage)).not.toMatch(/\/day/);
    expect(JSON.stringify(result)).not.toMatch(/75-150/);
  });

  it('get_container keeps the historical deadline after pickup', async () => {
    const raw = buildContainerRaw('picked-up');
    raw.data.attributes.current_status = 'picked_up';
    raw.data.attributes.pickup_lfd = '2020-01-01';
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({ raw, mapped: { id: 'picked-up' } }),
      },
    });

    const result = await executeGetContainer({ id: 'picked-up' }, client);

    expect(result.demurrage.pickup_lfd).toBe('2020-01-01');
    expect(result.demurrage.urgency).toBe('unknown');
    expect(result.demurrage.urgency_reason).toContain('pickup');
  });

  it('get_container recognizes matching local port dates after rail departure', async () => {
    const raw = buildContainerRaw('on-rail');
    Object.assign(raw.data.attributes, {
      current_status: 'on_rail',
      available_for_pickup: false,
      pod_rail_departed_at: '2025-01-04T12:00:00Z',
      pickup_lfd: '2025-01-05T08:00:00Z',
      import_deadlines: {
        pickup_lfd_terminal: '2025-01-06T07:59:59Z',
        pickup_lfd_line: '2025-01-05T08:00:00Z',
        pickup_lfd_rail: null,
      },
    });
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({ raw, mapped: { id: 'on-rail' } }),
      },
    });

    const result = await executeGetContainer({ id: 'on-rail' }, client);

    expect(result.demurrage.pickup_lfd).toBe('2025-01-05T08:00:00Z');
    expect(result.demurrage.urgency).toBe('unknown');
    expect(result.demurrage.urgency_reason).toContain('port leg');
  });

  it('get_container suppresses demurrage urgency when terminal data is stale', async () => {
    const rawContainer = buildContainerRaw('container-stale');
    (rawContainer.data.attributes as any).pickup_lfd = '2020-01-01';
    (rawContainer.data.attributes as any).terminal_checked_at =
      '2019-01-01T00:00:00Z';

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-stale' },
        }),
      },
    });

    const result = await executeGetContainer({ id: 'container-stale' }, client);

    expect(result.demurrage.urgency).toBe('unknown');
    expect(result.demurrage.urgency_suppressed).toBe(true);
  });

  it('get_container suppresses demurrage urgency when the sideloaded shipment has tracking stopped', async () => {
    const rawContainer = buildContainerRaw('container-tracking-stopped');
    // Fresh terminal data + a near-future LFD would normally yield an active
    // urgency; only the shipment-level tracking-stopped flag should suppress it.
    (rawContainer.data.attributes as any).terminal_checked_at =
      new Date().toISOString();
    (rawContainer.data.attributes as any).pickup_lfd = new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const shipmentInclude = rawContainer.included.find(
      (item: any) => item.type === 'shipment',
    ) as any;
    shipmentInclude.attributes.line_tracking_stopped_at =
      '2026-01-01T00:00:00Z';
    shipmentInclude.attributes.line_tracking_stopped_reason =
      'all_containers_terminated';

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-tracking-stopped' },
        }),
      },
    });

    const result = await executeGetContainer(
      { id: 'container-tracking-stopped' },
      client,
    );

    expect(result.demurrage.urgency).toBe('unknown');
    expect(result.demurrage.urgency_suppressed).toBe(true);
    expect(result.demurrage.urgency_reason).toContain('tracking is stopped');
  });

  it('get_container does NOT suppress urgency when the shipment has no tracking-stopped flag', async () => {
    const rawContainer = buildContainerRaw('container-tracking-active');
    // Same fresh-data + near-future-LFD setup, but the shipment carries no
    // line_tracking_stopped_* — urgency must remain active (not suppressed).
    (rawContainer.data.attributes as any).terminal_checked_at =
      new Date().toISOString();
    (rawContainer.data.attributes as any).pickup_lfd = new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-tracking-active' },
        }),
      },
    });

    const result = await executeGetContainer(
      { id: 'container-tracking-active' },
      client,
    );

    expect(result.demurrage.urgency_suppressed).toBe(false);
    expect(result.demurrage.urgency).toBe('imminent');
  });

  it('get_container does not crash when the shipment is not sideloaded (tracking treated as active)', async () => {
    const rawContainer = buildContainerRaw('container-no-shipment');
    (rawContainer.data.attributes as any).terminal_checked_at =
      new Date().toISOString();
    (rawContainer.data.attributes as any).pickup_lfd = new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000,
    ).toISOString();
    // Drop the sideloaded shipment entirely.
    rawContainer.included = rawContainer.included.filter(
      (item: any) => item.type !== 'shipment',
    );

    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: rawContainer,
          mapped: { id: 'container-no-shipment' },
        }),
      },
    });

    const result = await executeGetContainer(
      { id: 'container-no-shipment' },
      client,
    );

    expect(result.shipment).toBeNull();
    expect(result.demurrage.urgency_suppressed).toBe(false);
    expect(result.demurrage.urgency).toBe('imminent');
  });

  it('get_container surfaces pod_timezone and per-channel LFDs and drops phantom updated_at', async () => {
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({
          raw: buildContainerRaw('container-tz'),
          mapped: { id: 'container-tz' },
        }),
      },
    });

    const result = await executeGetContainer({ id: 'container-tz' }, client);

    expect(result.location.pod_timezone).toBe('America/Los_Angeles');
    expect(result.demurrage.last_free_days).toEqual({
      terminal: '2099-01-10T00:00:00Z',
      rail: null,
      line: '2099-01-12T00:00:00Z',
    });
    expect(result.equipment.length).toBe(40);
    expect((result as any).updated_at).toBeUndefined();
    expect((result as any)._mapped).toBeUndefined();
  });

  it('get_shipment_details returns shipment summary and container list', async () => {
    const shipmentsGet = vi.fn().mockResolvedValue({
      raw: buildShipmentRaw(),
      mapped: { id: 'shipment-1' },
    });
    const client = asClient({ shipments: { get: shipmentsGet } });

    const result = await executeGetShipmentDetails(
      { id: 'shipment-1', include_containers: true },
      client,
    );

    // Curated summary only: no _mapped bloat, so we request raw (not both).
    expect(shipmentsGet).toHaveBeenCalledWith('shipment-1', true, {
      format: 'raw',
      includeHolds: true,
    });
    expect(result).toMatchObject({
      id: 'shipment-1',
      bill_of_lading: 'MAEU123',
      shipping_line: { scac: 'MAEU', name: 'Maersk' },
      containers: { count: 1 },
    });
    expect(result).not.toHaveProperty('_mapped');
  });

  it('keeps reported deadline values in the container timeline without replacing pickup LFD', async () => {
    const raw = buildContainerRaw();
    const event = {
      id: 'deadline',
      type: 'transport_event',
      attributes: {
        event: 'container.detention_lfd_line.changed',
        timestamp: '2099-01-02T00:00:00Z',
        value: '2099-01-20T04:00:00Z',
        data_source: 'shipping_line',
        invalidated_at: null,
      },
    };
    const get = vi
      .fn()
      .mockResolvedValue({ ...raw, included: [...raw.included, event] });
    const result = await executeGetContainer(
      { id: 'container-1', include: ['transport_events'] },
      asClient({ containers: { get } }),
    );
    const deadline = result.events?.timeline?.find(
      (item) => item.event === event.attributes.event,
    );
    expect(deadline).toMatchObject({
      value: event.attributes.value,
      data_source: 'shipping_line',
      invalidated_at: null,
    });
    expect(result.demurrage.pickup_lfd).toBe('2099-01-10');
  });

  it('returns every arrival estimate so a later estimate on another voyage cannot hide the current one', async () => {
    const raw = buildContainerRaw();
    const estimate = (
      id: string,
      timestamp: string,
      voyage: string,
      created_at: string,
    ) => ({
      id,
      type: 'transport_event',
      attributes: {
        event: 'container.transport.estimated.vessel_arrived',
        timestamp,
        voyage_number: voyage,
        created_at,
        data_source: 'shipping_line',
        invalidated_at: null,
      },
    });
    const get = vi.fn().mockResolvedValue({
      ...raw,
      included: [
        ...raw.included,
        estimate(
          'next-voyage',
          '2099-12-06T16:00:00Z',
          'NEXT02N',
          '2099-09-25T00:00:00Z',
        ),
        estimate(
          'current-voyage',
          '2099-11-24T19:00:00Z',
          'CURRENT01W',
          '2099-10-30T00:00:00Z',
        ),
      ],
    });

    const result = await executeGetContainer(
      { id: 'container-1' },
      asClient({ containers: { get } }),
    );

    expect(
      result.events?.timeline
        ?.filter((item) => item.event?.includes('estimated.vessel_arrived'))
        .map((item) => [item.timestamp, item.voyage_number, item.reported_at]),
    ).toEqual([
      ['2099-11-24T19:00:00.000Z', 'CURRENT01W', '2099-10-30T00:00:00.000Z'],
      ['2099-12-06T16:00:00.000Z', 'NEXT02N', '2099-09-25T00:00:00.000Z'],
    ]);
  });

  it('search_container handles partially missing fields safely', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'sr-3',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: null,
              shipping_line: null,
            },
          },
          {
            id: 'sr-4',
            type: 'search_result',
            attributes: {
              entity_type: 'shipment',
              ref_numbers: null,
              shipping_line: null,
              containers_count: null,
            },
          },
        ],
      }),
    });

    const result = await executeSearchContainer({ query: 'XX' }, client);

    expect(result.total_results).toBe(2);
    expect(result.containers[0]).toMatchObject({
      id: 'sr-3',
      container_number: 'Unknown',
      shipping_line: 'Unknown',
    });
    expect(result.containers[0].status).toBeUndefined();
    expect(result.shipments[0]).toMatchObject({
      id: 'sr-4',
      ref_numbers: [],
      container_count: 0,
      shipping_line: 'Unknown',
    });
  });

  it('track_container returns pending guidance when container is not yet linked', async () => {
    const createFromInfer = vi.fn().mockResolvedValue({
      infer: { inferred_type: 'container' },
      trackingRequest: {
        data: { type: 'tracking_request', id: 'tr-1' },
      },
    });

    const getContainer = vi.fn();
    const client = asClient({
      createTrackingRequestFromInfer: createFromInfer,
      containers: { get: getContainer },
    });

    const result = await executeTrackContainer(
      { number: 'TEMU8347291', scac: 'TEMU' },
      client,
      writeContext(client),
    );

    expect(createFromInfer).toHaveBeenCalledWith('TEMU8347291', {
      scac: 'TEMU',
      numberType: undefined,
      refNumbers: undefined,
    });
    expect(getContainer).not.toHaveBeenCalled();
    expect(result.tracking_request_created).toBe(true);
    expect(result.tracking_request).toMatchObject({
      request_number: 'TEMU8347291',
      number_type: 'container',
      scac: 'TEMU',
    });
    expect(result._metadata).toBeUndefined();
  });

  it('track_container audits the tracking request it creates', async () => {
    const REQUEST_ID = '3d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a';
    const lines: string[] = [];
    const spy = vi
      .spyOn(console, 'error')
      .mockImplementation((line: string) => {
        lines.push(line);
      });
    const client = asClient({
      createTrackingRequestFromInfer: vi.fn().mockResolvedValue({
        infer: { inferred_type: 'container' },
        trackingRequest: { data: { type: 'tracking_request', id: REQUEST_ID } },
      }),
      containers: { get: vi.fn() },
    });

    try {
      await executeTrackContainer(
        { number: 'TEMU8347291', scac: 'TEMU' },
        client,
        writeContext(client),
      );
    } finally {
      spy.mockRestore();
    }

    expect(auditEvents(lines)).toEqual([
      expect.objectContaining({
        tool: 'track_container',
        tier: 'A',
        phase: 'execute',
        outcome: 'created',
        entity_type: 'tracking_request',
        entity_id: REQUEST_ID,
      }),
    ]);
  });

  it('track_container distinguishes an uncreated request from a hard upstream failure', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({ data: [] }),
      createTrackingRequestFromInfer: vi
        .fn()
        .mockRejectedValue(new NotFoundError('internal route not found')),
    });

    const result = await executeTrackContainer(
      { number: 'CAIU2885402', scac: 'MAEU' },
      client,
      writeContext(client),
    );

    expect(result).toMatchObject({
      error: 'NotFound',
      tracking_request_created: false,
      message: expect.stringContaining('No container found'),
    });
    expect(JSON.stringify(result)).not.toContain('internal route');
  });

  it('track_container rejects an invalid ISO 6346 check digit before calling the API', async () => {
    const createFromInfer = vi.fn();
    const client = asClient({
      createTrackingRequestFromInfer: createFromInfer,
    });

    await expect(
      executeTrackContainer(
        { number: 'CAIU1234567', scac: 'MAEU' },
        client,
        writeContext(client),
      ),
    ).rejects.toThrow('fails the ISO 6346 check digit');
    expect(createFromInfer).not.toHaveBeenCalled();
  });

  it('get_supported_shipping_lines filters response by search term', async () => {
    const shippingList = vi.fn().mockResolvedValue([
      { scac: 'MSCU', name: 'MSC', shortName: 'MSC' },
      { scac: 'MAEU', name: 'Maersk', shortName: 'Maersk' },
    ]);

    const client = asClient({
      shippingLines: { list: shippingList },
    });

    const result = await executeSupportedShippingLines(
      { search: 'mae' },
      client,
    );

    expect(shippingList).toHaveBeenCalledWith(undefined, { format: 'mapped' });
    expect(result.total_lines).toBe(1);
    expect(result.shipping_lines[0]).toMatchObject({
      scac: 'MAEU',
      name: 'Maersk',
    });
  });

  it('get_supported_shipping_lines fails when shipping_lines API call fails', async () => {
    const shippingList = vi
      .fn()
      .mockRejectedValue(new Error('downstream failure'));

    const client = asClient({
      shippingLines: { list: shippingList },
    });

    await expect(
      executeSupportedShippingLines({ search: 'mae' }, client),
    ).rejects.toThrow('downstream failure');
  });

  it('get_supported_shipping_lines does not reuse module cache across different clients', async () => {
    vi.resetModules();
    const { executeGetSupportedShippingLines } =
      await import('./get-supported-shipping-lines.js');

    const listForClientA = vi
      .fn()
      .mockResolvedValue([{ scac: 'MSCU', name: 'MSC', shortName: 'MSC' }]);
    const listForClientB = vi
      .fn()
      .mockResolvedValue([
        { scac: 'MAEU', name: 'Maersk', shortName: 'Maersk' },
      ]);

    const clientA = asClient({ shippingLines: { list: listForClientA } });
    const clientB = asClient({ shippingLines: { list: listForClientB } });

    const resultA = await executeGetSupportedShippingLines({}, clientA);
    const resultB = await executeGetSupportedShippingLines({}, clientB);

    expect(listForClientA).toHaveBeenCalledTimes(1);
    expect(listForClientB).toHaveBeenCalledTimes(1);
    expect(resultA.shipping_lines[0]?.scac).toBe('MSCU');
    expect(resultB.shipping_lines[0]?.scac).toBe('MAEU');
  });

  it('get_container_route summarizes ports, ETAs, and the current vessel', async () => {
    const route = vi.fn().mockResolvedValue(mapContainerRoute(routeFixture));
    const client = asClient({ containers: { route } });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(route).toHaveBeenCalledWith('container-1', { format: 'mapped' });
    expect(result).toEqual(EXPECTED_ROUTE_SUMMARY);
  });

  it('get_container_route returns a NoRouteData soft result for an empty route', async () => {
    const client = asClient({
      containers: {
        route: vi
          .fn()
          .mockResolvedValue(
            mapContainerRoute({ type: 'FeatureCollection', features: [] }),
          ),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toMatchObject({
      error: 'NoRouteData',
      alternative: expect.stringContaining('events.timeline'),
    });
  });

  it('get_container_route returns the ports when no vessel position is known', async () => {
    const withoutVessel = {
      ...routeFixture,
      features: routeFixture.features.filter(
        (feature: { properties: { feature_type: string } }) =>
          feature.properties.feature_type !== 'current_vessel',
      ),
    };
    const client = asClient({
      containers: {
        route: vi.fn().mockResolvedValue(mapContainerRoute(withoutVessel)),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toEqual({
      ...EXPECTED_ROUTE_SUMMARY,
      current_vessel: null,
    });
  });

  it('get_container_route returns the vessel when the route has no ports', async () => {
    const vesselOnly = {
      ...routeFixture,
      features: routeFixture.features.filter(
        (feature: { properties: { feature_type: string } }) =>
          feature.properties.feature_type === 'current_vessel',
      ),
    };
    const client = asClient({
      containers: {
        route: vi.fn().mockResolvedValue(mapContainerRoute(vesselOnly)),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toEqual({
      total_ports: 0,
      ports: [],
      current_vessel: EXPECTED_ROUTE_SUMMARY.current_vessel,
    });
  });

  it('get_container_route names vessel ports from the port features when the vessel omits them', async () => {
    const unnamedVesselPorts = {
      ...routeFixture,
      features: routeFixture.features.map(
        (feature: { properties: Record<string, unknown> }) => {
          if (feature.properties.feature_type !== 'current_vessel') {
            return feature;
          }
          const {
            departure_port_name: _departureName,
            departure_port_label: _departureLabel,
            arrival_port_name: _arrivalName,
            arrival_port_label: _arrivalLabel,
            ...properties
          } = feature.properties;
          return { ...feature, properties };
        },
      ),
    };
    const client = asClient({
      containers: {
        route: vi.fn().mockResolvedValue(mapContainerRoute(unnamedVesselPorts)),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toEqual(EXPECTED_ROUTE_SUMMARY);
  });

  it('get_container_route returns null vessel ports when no port feature matches', async () => {
    const unresolvableVesselPorts = {
      ...routeFixture,
      features: routeFixture.features.map(
        (feature: { properties: Record<string, unknown> }) => {
          if (feature.properties.feature_type !== 'current_vessel') {
            return feature;
          }
          const {
            departure_port_name: _departureName,
            departure_port_label: _departureLabel,
            arrival_port_name: _arrivalName,
            arrival_port_label: _arrivalLabel,
            ...properties
          } = feature.properties;
          return {
            ...feature,
            properties: {
              ...properties,
              departure_port_id: 'unknown-departure',
              arrival_port_id: null,
            },
          };
        },
      ),
    };
    const client = asClient({
      containers: {
        route: vi
          .fn()
          .mockResolvedValue(mapContainerRoute(unresolvableVesselPorts)),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toEqual({
      ...EXPECTED_ROUTE_SUMMARY,
      current_vessel: {
        ...EXPECTED_ROUTE_SUMMARY.current_vessel,
        departure_port: null,
        arrival_port: null,
      },
    });
  });

  it('get_container_route returns a NotFound soft result for an unknown container', async () => {
    const client = asClient({
      containers: {
        route: vi.fn().mockRejectedValue(new NotFoundError('not found')),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toMatchObject({
      error: 'NotFound',
      alternative: expect.stringContaining('search_container'),
    });
  });

  it('get_container_route returns feature-not-enabled contract instead of throwing', async () => {
    const client = asClient({
      containers: {
        route: vi
          .fn()
          .mockRejectedValue(new FeatureNotEnabledError('feature not enabled')),
      },
    });

    const result = await executeGetContainerRoute(
      { id: 'container-1' },
      client,
    );

    expect(result).toMatchObject({
      error: 'FeatureNotEnabled',
      message: expect.stringContaining('sales@terminal49.com'),
      alternative: expect.stringContaining('events.timeline'),
    });
  });

  it('list_shipments forwards filters and pagination to SDK', async () => {
    const list = vi.fn().mockResolvedValue({ items: [{ id: 'shipment-1' }] });
    const client = asClient({ shipments: { list } });

    const result = await executeListShipments(
      {
        number: 'MAEU123456789',
        tracking_stopped: false,
        page: 2,
        page_size: 25,
      },
      client,
    );

    expect(list).toHaveBeenCalledWith(
      {
        number: 'MAEU123456789',
        tracking_stopped: false,
        sort: undefined,
        includeContainers: false,
      },
      { format: 'mapped', page: 2, pageSize: 25 },
    );
    expect(result.items).toHaveLength(1);
  });

  it('list_containers forwards filters and pagination to SDK', async () => {
    const list = vi
      .fn()
      .mockResolvedValue(bothFormats({ items: [{ id: 'container-1' }] }));
    const client = asClient({ containers: { list } });

    const result = await executeListContainers(
      {
        include: ['shipment', 'pod_terminal'],
        page: 1,
        page_size: 25,
      },
      client,
    );

    expect(list).toHaveBeenCalledWith(
      {
        actively_tracked: true,
        include: ['shipment', 'pod_terminal'],
      },
      { format: 'both', includeHolds: true, page: 1, pageSize: 25 },
    );
    expect(result.items).toHaveLength(1);
  });

  it('list_containers normalizes include values', async () => {
    const list = vi
      .fn()
      .mockResolvedValue(bothFormats({ items: [{ id: 'container-2' }] }));
    const client = asClient({ containers: { list } });

    const result = await executeListContainers(
      {
        include: undefined,
        page: 1,
        page_size: 10,
      },
      client,
    );

    // Compact rows (the default) include the shipment and POD terminal.
    expect(list).toHaveBeenCalledWith(
      {
        actively_tracked: true,
        include: ['shipment', 'pod_terminal'],
      },
      { format: 'both', includeHolds: true, page: 1, pageSize: 10 },
    );
    expect(result.items).toHaveLength(1);
  });

  it('list_tracking_requests forwards typed filters and pagination to SDK', async () => {
    const list = vi.fn().mockResolvedValue({ items: [{ id: 'tr-1' }] });
    const client = asClient({
      trackingRequests: { list },
    });

    const result = await executeListTrackingRequests(
      {
        request_number: 'CAIU1234567',
        status: 'created',
        scac: 'MAEU',
        page: 3,
        page_size: 10,
      },
      client,
    );

    expect(list).toHaveBeenCalledWith(
      {
        'filter[request_number]': 'CAIU1234567',
        'filter[status]': 'created',
        'filter[scac]': 'MAEU',
      },
      { format: 'mapped', page: 3, pageSize: 10 },
    );
    expect(result.items).toHaveLength(1);
  });

  it('list tools use compact defaults when pagination and relationships are omitted', async () => {
    const containersList = vi
      .fn()
      .mockResolvedValue(bothFormats({ items: [] }));
    const shipmentsList = vi.fn().mockResolvedValue({ items: [] });
    const trackingRequestsList = vi.fn().mockResolvedValue({ items: [] });
    const client = asClient({
      containers: { list: containersList },
      shipments: { list: shipmentsList },
      trackingRequests: { list: trackingRequestsList },
    });

    await executeListContainers({}, client);
    await executeListShipments({}, client);
    await executeListTrackingRequests({}, client);

    expect(containersList).toHaveBeenCalledWith(expect.any(Object), {
      format: 'both',
      includeHolds: true,
      page: undefined,
      pageSize: 25,
    });
    expect(shipmentsList).toHaveBeenCalledWith(
      expect.objectContaining({ includeContainers: false }),
      {
        format: 'mapped',
        page: undefined,
        pageSize: 25,
      },
    );
    expect(trackingRequestsList).toHaveBeenCalledWith(
      {},
      {
        format: 'mapped',
        page: undefined,
        pageSize: 25,
      },
    );
  });

  it('list executors defensively clamp page sizes to 25', async () => {
    const containersList = vi
      .fn()
      .mockResolvedValue(bothFormats({ items: [] }));
    const shipmentsList = vi.fn().mockResolvedValue({ items: [] });
    const trackingRequestsList = vi.fn().mockResolvedValue({ items: [] });
    const client = asClient({
      containers: { list: containersList },
      shipments: { list: shipmentsList },
      trackingRequests: { list: trackingRequestsList },
    });

    await executeListContainers({ page_size: 100 }, client);
    await executeListShipments({ page_size: 100 }, client);
    await executeListTrackingRequests({ page_size: 100 }, client);

    expect(containersList).toHaveBeenCalledWith(expect.any(Object), {
      format: 'both',
      includeHolds: true,
      page: undefined,
      pageSize: 25,
    });
    expect(shipmentsList).toHaveBeenCalledWith(expect.any(Object), {
      format: 'mapped',
      page: undefined,
      pageSize: 25,
    });
    expect(trackingRequestsList).toHaveBeenCalledWith(expect.any(Object), {
      format: 'mapped',
      page: undefined,
      pageSize: 25,
    });
  });

  it('list_tracking_requests maps supported args to filter keys', async () => {
    const list = vi.fn().mockResolvedValue({ items: [{ id: 'tr-2' }] });
    const client = asClient({
      trackingRequests: { list },
    });

    const result = await executeListTrackingRequests(
      {
        request_number: 'MAEU123456789',
        status: 'failed',
        scac: 'MAEU',
      },
      client,
    );

    expect(list).toHaveBeenCalledWith(
      {
        'filter[request_number]': 'MAEU123456789',
        'filter[status]': 'failed',
        'filter[scac]': 'MAEU',
      },
      { format: 'mapped', page: undefined, pageSize: 25 },
    );
    expect(result.items).toHaveLength(1);
  });

  it('buildListContract does not claim filter-match for an unfiltered firehose', () => {
    const contract = buildListContract(
      { items: [{ id: 'c1' }, { id: 'c2' }], meta: { total: 2 } },
      'container',
      { filters: {} },
    );

    expect(contract.can_answer).not.toContain('which records match filters');
    expect(
      contract.requires_more_data.some((entry) =>
        entry.startsWith('a filter to scope this list'),
      ),
    ).toBe(true);
  });

  it('buildListContract treats an unfiltered tracking request page as unscoped', () => {
    const contract = buildListContract(
      { items: [{ id: 't1' }, { id: 't2' }], meta: { total: 250000 } },
      'tracking_request',
      { filters: {} },
    );

    expect(contract.can_answer).not.toContain(
      'which records match the applied filters',
    );
    expect(contract.total_is_reliable).toBe(false);
    expect(
      contract.requires_more_data.some((entry) =>
        entry.startsWith('a filter to scope this list'),
      ),
    ).toBe(true);
  });

  it('buildListContract treats typed tracking-request filters as scoped', () => {
    const contract = buildListContract(
      { items: [{ id: 't1' }], meta: { total: 5 } },
      'tracking_request',
      {
        filters: {
          request_number: 'CAIU1234567',
          status: 'failed',
          scac: 'MAEU',
        },
      },
    );

    expect(contract.can_answer).toContain(
      'which records match the applied filters',
    );
    expect(contract.total_is_reliable).toBe(true);
  });

  it('buildListContract presentation guidance does not claim a single result when empty', () => {
    const contract = buildListContract(
      { items: [], meta: { total: 0 } },
      'container',
    );

    expect(contract.presentation_guidance).not.toContain('single result');
    expect(contract.presentation_guidance).toContain('empty_state');
  });

  it('buildListContract reports which shipments match a supported filter', () => {
    const contract = buildListContract(
      { items: [{ id: 's1' }], meta: { total: 1 } },
      'shipment',
      { filters: { number: 'MAEU123456789' } },
    );

    expect(contract.can_answer).toContain(
      'which records match the applied filters',
    );
  });

  it('buildListContract never treats SDK-unsupported filters as applied', () => {
    const contract = buildListContract(
      {
        items: [{ id: 'c1' }],
        meta: { total: 1 },
      },
      'container',
      {
        filters: { status: 'available_for_pickup' },
        unsupportedFilters: ['status'],
      },
    );

    expect(contract.can_answer).not.toContain(
      'which records match the applied filters',
    );
    expect(contract.dropped_filters).toEqual(['status']);
    expect(
      contract.requires_more_data.some((entry) => entry.includes('status')),
    ).toBe(true);
  });

  it('buildListContract does not surface an implausibly large total as the worklist size', () => {
    const contract = buildListContract(
      { items: [{ id: 'c1' }, { id: 'c2' }], meta: { total: 250000 } },
      'container',
      { filters: {} },
    );

    expect(contract.total_is_reliable).toBe(false);
    expect(
      contract.requires_more_data.some((entry) => /total/i.test(entry)),
    ).toBe(true);
  });

  it('buildListContract trusts a plausible total when a filter is applied', () => {
    const contract = buildListContract(
      { items: [{ id: 's1' }], meta: { total: 12 } },
      'shipment',
      { filters: { tracking_stopped: false } },
    );

    expect(contract.total_is_reliable).toBe(true);
  });

  it('buildListContract recognizes advanced filters and false-valued common filters', () => {
    const contract = buildListContract(
      {
        items: [{ id: 'c1' }],
        meta: { total: 1200 },
        links: { next: '/containers?page[number]=2' },
      },
      'container',
      {
        filters: {
          has_holds: false,
          advanced_filters: { pod_code: 'USLAX', picked_up_at: '@not_exists' },
          sort: '-number',
        },
      },
    );
    expect(contract.applied_filters).toEqual({
      has_holds: false,
      pod_code: 'USLAX',
      picked_up_at: '@not_exists',
    });
    expect(contract.dropped_filters).toBeUndefined();
    expect(contract.total_is_reliable).toBe(true);
    expect(contract.pagination_state).toBe('partial_page');
    expect(contract.requires_more_data.join(' ')).toContain(
      'same filters and sort',
    );
    expect(contract.presentation_guidance).toContain('partial page');
  });

  it('buildListContract does not use shape or sort arguments to scope a list', () => {
    const contract = buildListContract(
      { items: [], meta: { total: 1200 } },
      'container',
      {
        filters: {
          include: ['shipment'],
          page: 2,
          page_size: 25,
          sort: 'number',
          advanced_filters: {},
        },
      },
    );
    expect(contract.applied_filters).toEqual({});
    expect(contract.total_is_reliable).toBe(false);
    expect(contract.pagination_state).toBe('unknown');
  });

  it('buildListContract distinguishes a last page from a fully retrieved worklist', () => {
    const contract = buildListContract(
      { items: [{ id: 's1' }], links: { next: null } },
      'shipment',
      {
        filters: { advanced_filters: { actively_tracked: false } },
      },
    );
    expect(contract.pagination_state).toBe('last_page');
    expect(contract.presentation_guidance).toContain(
      'Earlier pages may not have been retrieved',
    );
    expect(contract.applied_filters).toEqual({ actively_tracked: false });
  });

  it('buildListContract omits the heavy column_catalog from the per-call contract', () => {
    const contract = buildListContract(
      { items: [{ id: 'c1' }], meta: { total: 1 } },
      'container',
      { filters: {} },
    );

    expect(contract.display).toBeDefined();
    expect((contract.display as any).column_catalog).toBeUndefined();
    // The catalog must remain discoverable via a one-time resource.
    expect((contract.display as any).column_catalog_resource).toBe(
      'terminal49://docs/list-display-columns',
    );
  });

  it('get_supported_shipping_lines hides the T49 Test Carrier', async () => {
    const shippingList = vi.fn().mockResolvedValue([
      { scac: 'MAEU', name: 'Maersk', shortName: 'Maersk' },
      { scac: 'TEST', name: 'T49 Test Carrier', shortName: 'TEST' },
    ]);

    const client = asClient({ shippingLines: { list: shippingList } });

    const result = await executeSupportedShippingLines({}, client);

    expect(result.shipping_lines.some((line) => line.scac === 'TEST')).toBe(
      false,
    );
    expect(
      result.shipping_lines.some((line) => line.name === 'T49 Test Carrier'),
    ).toBe(false);
    expect(result.total_lines).toBe(1);
  });

  it('search_container never invents a status from milestones', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'sr-real',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: 'CAIU7777777',
              scac: 'MAEU',
              // No explicit status field, but availability/timestamps are present.
              available_for_pickup: true,
              pod_discharged_at: '2026-02-16T01:00:00Z',
            },
          },
        ],
      }),
    });

    const result = await executeSearchContainer(
      { query: 'CAIU7777777' },
      client,
    );

    expect(result.containers[0].status).toBeUndefined();
  });

  it('search_container disambiguates duplicate container numbers', async () => {
    const client = asClient({
      search: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'dup-1',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: 'DUPU0000001',
              scac: 'MAEU',
              available_for_pickup: false,
              pod_discharged_at: '2026-02-16T01:00:00Z',
            },
          },
          {
            id: 'dup-2',
            type: 'search_result',
            attributes: {
              entity_type: 'container',
              number: 'DUPU0000001',
              scac: 'MSCU',
              available_for_pickup: true,
            },
          },
        ],
      }),
    });

    const result = await executeSearchContainer(
      { query: 'DUPU0000001' },
      client,
    );

    // Both rows survive (distinct ids) and are flagged so the agent can disambiguate.
    expect(result.containers).toHaveLength(2);
    expect(result.containers.every((c) => c.duplicate_number === true)).toBe(
      true,
    );
  });
});

describe('list_account_users', () => {
  function user(
    id: string,
    attributes: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      id,
      type: 'user',
      attributes: {
        role: 'member',
        disabled: false,
        notification_settings: { daily_delivery_digest: true },
        phone_number: '+1 555 0100',
        ...attributes,
      },
    };
  }

  function clientListing(data: unknown[]) {
    const list = vi.fn().mockResolvedValue({ data });
    return { client: asClient({ listUsers: list }), list };
  }

  const roster = [
    user('u-3', { name: 'Zoe Old', email: 'zoe@acme.example', disabled: true }),
    user('u-1', {
      name: 'Jordan Lee',
      email: 'jordan@acme.example',
      role: 'account_manager',
      job_title: 'Logistics Manager',
    }),
    user('u-2', { name: null, email: 'ops@acme.example' }),
  ];

  it('lists active users first, then by name, with only name, email, role and status', async () => {
    const { client, list } = clientListing(roster);

    const result = await executeListAccountUsers({}, client);

    expect(list).toHaveBeenCalledOnce();
    expect(result).toEqual({
      total_matched: 3,
      truncated: false,
      users: [
        {
          name: 'Jordan Lee',
          email: 'jordan@acme.example',
          role: 'account_manager',
          status: 'active',
        },
        {
          name: null,
          email: 'ops@acme.example',
          role: 'member',
          status: 'active',
        },
        {
          name: 'Zoe Old',
          email: 'zoe@acme.example',
          role: 'member',
          status: 'deactivated',
        },
      ],
    });
  });

  it('matches part of a name or email case-insensitively and filters by status', async () => {
    const { client } = clientListing(roster);

    const byName = await executeListAccountUsers({ query: ' JORD ' }, client);
    const byEmail = await executeListAccountUsers({ query: 'ops@' }, client);
    const deactivated = await executeListAccountUsers(
      { query: 'acme', status: 'deactivated' },
      client,
    );

    expect(byName.users?.map((row) => row.email)).toEqual([
      'jordan@acme.example',
    ]);
    expect(byEmail.users?.map((row) => row.email)).toEqual([
      'ops@acme.example',
    ]);
    expect(deactivated.users?.map((row) => row.email)).toEqual([
      'zoe@acme.example',
    ]);
    expect(
      (await executeListAccountUsers({ query: 'nobody' }, client)).users,
    ).toEqual([]);
  });

  it(`caps the list at ${MAX_USERS} users and says so`, async () => {
    const many = Array.from({ length: MAX_USERS + 5 }, (_, index) =>
      user(`u-${index}`, {
        name: `User ${String(index).padStart(3, '0')}`,
        email: `u${index}@acme.example`,
      }),
    );
    const { client } = clientListing(many);

    const result = await executeListAccountUsers({}, client);

    expect(result.total_matched).toBe(MAX_USERS + 5);
    expect(result.users).toHaveLength(MAX_USERS);
    expect(result.truncated).toBe(true);
  });

  it('explains instead of failing when the credential cannot list users', async () => {
    const list = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('Unauthorized'), { status: 401 }),
      );

    const result = await executeListAccountUsers(
      {},
      asClient({ listUsers: list }),
    );

    expect(result).toEqual({
      total_matched: 0,
      users: null,
      truncated: false,
      users_note: USERS_AUTH_NOTE,
    });
  });

  it('rethrows other errors', async () => {
    const list = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));

    await expect(
      executeListAccountUsers({}, asClient({ listUsers: list })),
    ).rejects.toThrow('boom');
  });
});

describe('MCP write tool contracts', () => {
  const SHIPMENT_ID = '0b5e3a1c-7d2f-4e6a-8b9c-1d2e3f4a5b6c';
  const REQUEST_ID = '6c1f0d52-8a3e-4b9f-9d21-0e5f4a7b8c90';

  function rawShipment(stoppedAt: string | null) {
    return {
      data: {
        id: SHIPMENT_ID,
        type: 'shipment',
        attributes: {
          bill_of_lading_number: 'MAEU123456789',
          shipping_line_scac: 'MAEU',
          line_tracking_stopped_at: stoppedAt,
          line_tracking_stopped_reason: stoppedAt ? 'user' : null,
        },
        relationships: {
          containers: { data: [{ id: 'container-1', type: 'container' }] },
        },
      },
    };
  }

  function rawTrackingRequest(status: string) {
    return {
      data: {
        id: REQUEST_ID,
        type: 'tracking_request',
        attributes: {
          request_number: 'MAEU123456780',
          request_type: 'bill_of_lading',
          scac: 'MAEU',
          status,
          failed_reason: null,
        },
        relationships: { tracked_object: { data: null } },
      },
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stop_shipment_tracking previews, then stops with the token', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stopTracking = vi
      .fn()
      .mockResolvedValue(rawShipment('2026-10-17T12:00:00Z'));
    const client = asClient({
      me: vi.fn().mockResolvedValue({
        features: { stop_tracking: { status: 'available' } },
      }),
      shipments: {
        get: vi.fn().mockResolvedValue(rawShipment(null)),
        stopTracking,
      },
    });

    const preview = await executeStopShipmentTracking(
      { shipment_id: SHIPMENT_ID },
      client,
      writeContext(client),
    );
    expect(stopTracking).not.toHaveBeenCalled();
    const result = await executeStopShipmentTracking(
      {
        shipment_id: SHIPMENT_ID,
        confirmation_token: tokenOf(preview),
      },
      client,
      writeContext(client),
    );

    expect(stopTracking).toHaveBeenCalledWith(SHIPMENT_ID, { format: 'raw' });
    expect(result).toMatchObject({
      status: 'stopped',
      shipment: { id: SHIPMENT_ID, tracking: 'stopped', container_count: 1 },
      undo: 'resume_shipment_tracking',
    });
  });

  it('resume_shipment_tracking resumes a stopped shipment in one call', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const resumeTracking = vi.fn().mockResolvedValue(rawShipment(null));
    const client = asClient({
      shipments: {
        get: vi.fn().mockResolvedValue(rawShipment('2026-10-10T08:00:00Z')),
        resumeTracking,
      },
    });

    const result = await executeResumeShipmentTracking(
      { shipment_id: SHIPMENT_ID },
      client,
      writeContext(client),
    );

    expect(resumeTracking).toHaveBeenCalledWith(SHIPMENT_ID, {
      format: 'raw',
    });
    expect(result).toMatchObject({
      status: 'resumed',
      shipment: { id: SHIPMENT_ID, tracking: 'active' },
      undo: 'stop_shipment_tracking',
    });
  });

  it('cancel_tracking_request previews, then cancels with the token', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const get = vi
      .fn()
      .mockResolvedValueOnce(rawTrackingRequest('pending'))
      .mockResolvedValueOnce(rawTrackingRequest('pending'))
      .mockResolvedValueOnce(rawTrackingRequest('cancelled'));
    const cancel = vi.fn().mockResolvedValue({});
    const client = asClient({ trackingRequests: { get, cancel } });

    const preview = await executeCancelTrackingRequest(
      { tracking_request_id: REQUEST_ID },
      client,
      writeContext(client),
    );
    expect(preview).toMatchObject({
      preview: {
        current: { id: REQUEST_ID, scac: 'MAEU', status: 'pending' },
        proposed: { status: 'cancelled' },
      },
    });
    expect(cancel).not.toHaveBeenCalled();
    const result = await executeCancelTrackingRequest(
      {
        tracking_request_id: REQUEST_ID,
        confirmation_token: tokenOf(preview),
      },
      client,
      writeContext(client),
    );

    expect(cancel).toHaveBeenCalledWith(REQUEST_ID, { format: 'raw' });
    expect(result).toMatchObject({
      status: 'cancelled',
      tracking_request: { id: REQUEST_ID, status: 'cancelled' },
    });
  });
});

describe('send_feedback', () => {
  it('queues technical terms from a known tool and acknowledges only acceptance', () => {
    const handle = createFeedbackHandler(new Set(['list_containers']));
    const submit = vi.fn(() => true);
    const result = executeSendFeedback(
      {
        category: 'missing_capability',
        tool_name: 'list_containers',
        feedback:
          'Missing CSV export for EXAM1234567 (sample@example.invalid).',
        suggested_improvement: 'Add bulk export for ExampleCompany.',
        severity: 'medium',
      },
      handle,
      submit,
    );
    expect(submit).toHaveBeenCalledWith({
      category: 'missing_capability',
      tool_name: 'list_containers',
      feedback: 'missing csv export',
      suggested_improvement: 'add bulk export',
      severity: 'medium',
    });
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Feedback queued.' }],
    });
  });
});

describe('pickup deadline after inland arrival', () => {
  const port = '2025-01-05T08:00:00Z';
  const rail = '2025-01-10T07:00:00Z';
  const deadlines = {
    pickup_lfd_terminal: port,
    pickup_lfd_line: port,
    pickup_lfd_rail: rail,
  };

  afterEach(() => vi.useRealTimers());

  async function read(overrides: Record<string, unknown> = {}) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-01-08T15:00:00Z'));
    const raw = buildContainerRaw();
    Object.assign(raw.data.attributes, {
      final_destination_timezone: 'America/Chicago',
      pod_rail_departed_at: '2025-01-04T09:00:00Z',
      ind_ata_at: '2025-01-07T08:00:00Z',
      terminal_checked_at: '2025-01-06T12:00:00Z',
      fees_at_pod_terminal: [{ amount: 25, currency_code: 'USD' }],
      pickup_lfd: port,
      import_deadlines: deadlines,
      ...overrides,
    });
    const client = asClient({
      containers: {
        get: vi.fn().mockResolvedValue({ raw, mapped: { id: raw.data.id } }),
      },
      getContainer: vi.fn().mockResolvedValue(raw),
    });
    const result = await executeGetContainer({ id: raw.data.id }, client);
    const resource = await readContainerResource(
      't49:container/123e4567-e89b-12d3-a456-426614174000',
      client,
    );
    return { ...result.demurrage, text: resource.text };
  }

  it('uses the destination calendar for the rail deadline and keeps port fees', async () => {
    const result = await read();
    expect(result).toMatchObject({
      pickup_lfd: rail,
      days_until_lfd: 2,
      urgency: 'imminent',
      last_free_days: { terminal: port, line: port, rail },
      fees_total_amount: 25,
    });
    expect(result.pickup_lfd_local).toContain('01/10/2025');
  });

  it('uses rail when the port deadlines span one local day', async () => {
    const result = await read({
      import_deadlines: {
        ...deadlines,
        pickup_lfd_terminal: '2025-01-06T07:59:59Z',
      },
    });
    expect(result.pickup_lfd).toBe(rail);
    expect(result.urgency).toBe('imminent');
    expect(result.text).toContain('Last Free Day (LFD):** 01/10/2025');
  });

  it('keeps the original deadline across local midnight', async () => {
    const result = await read({
      import_deadlines: {
        ...deadlines,
        pickup_lfd_terminal: '2025-01-06T08:00:00Z',
      },
    });
    expect(result.pickup_lfd).toBe(port);
    expect(result.urgency).toBe('overdue');
  });

  it('displays the same primary deadline in the container resource', async () => {
    expect((await read()).text).toContain('Last Free Day (LFD):** 01/10/2025');
  });

  it('keeps the port deadline without unambiguous onward evidence', async () => {
    for (const change of [
      { ind_ata_at: null },
      { ind_ata_at: '2025-01-03T00:00:00Z' },
      { ind_ata_at: '2025-01-09T00:00:00Z' },
      { pod_rail_departed_at: null },
      { final_destination_timezone: 'invalid' },
      { holds_at_pod_terminal: [{ status: 'hold' }] },
      { holds_at_pod_terminal: null },
      { import_deadlines: { ...deadlines, pickup_lfd_line: rail } },
      { import_deadlines: { ...deadlines, pickup_lfd_line_ind: port } },
      {
        import_deadlines: {
          ...deadlines,
          ind: { unified: { current_value: port } },
        },
      },
    ]) {
      const result = await read(change);
      expect(result.pickup_lfd).toBe(port);
      expect(result.urgency).toBe('overdue');
    }
  });
});
