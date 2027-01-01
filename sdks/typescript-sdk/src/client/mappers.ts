import type { paths } from '../generated/terminal49.js';
import type {
  Container,
  ContainerRoute,
  CustomField,
  RouteCoordinates,
  RoutePort,
  RouteVessel,
  Shipment,
  ShippingLine,
  TrackingRequest,
  CurrentAccount,
  CurrentCredential,
  TrackingSlots,
  CurrentUser,
  Vessel,
  VesselPosition,
  VesselWithFuturePositions,
} from '../types/models.js';
import { JsonApiDocument, omitKeys } from './jsonapi.js';

/**
 * CamelCased raw container attribute keys that already feed a curated nested
 * field (equipment/location/demurrage/terminals/rail) or a curated top-level
 * field. They are dropped from the raw-attribute spread so the spread cannot
 * clobber the curated nests or emit duplicate top-level scalars for the same
 * value.
 */
const CONTAINER_CURATED_ATTR_KEYS = [
  'number',
  'containerNumber',
  'status',
  'currentStatus',
  'equipmentType',
  'equipmentLength',
  'equipmentHeight',
  'weightInLbs',
  'locationAtPodTerminal',
  'availableForPickup',
  'podArrivedAt',
  'podDischargedAt',
  'pickupLfd',
  'pickupAppointmentAt',
  'feesAtPodTerminal',
  'holdsAtPodTerminal',
  'podRailCarrierScac',
  'indRailCarrierScac',
  'podRailLoadedAt',
  'podRailDepartedAt',
  'indRailArrivedAt',
  'indRailUnloadedAt',
  'indEtaAt',
  'indAtaAt',
] as const;

export function mapTransportEvents(doc: any) {
  const apiDoc = new JsonApiDocument(doc);
  const events = Array.isArray(apiDoc.data) ? apiDoc.data : [];

  return events.map((item: any) => {
    const attributes = apiDoc.getAttributes(item);
    const location = apiDoc.getRelationship(item, 'location');
    const terminal = apiDoc.getRelationship(item, 'terminal');

    return {
      id: item.id,
      ...attributes,
      location: location
        ? {
            id: location.id,
            name: location.attributes?.name,
            // Port/terminal resources expose `code`, not `locode`.
            locode: location.attributes?.code ?? location.attributes?.locode,
          }
        : undefined,
      terminal: terminal
        ? {
            id: terminal.id,
            name: terminal.attributes?.name,
            nickname: terminal.attributes?.nickname,
            firmsCode: terminal.attributes?.firms_code,
          }
        : undefined,
    };
  });
}

type ContainerMapGeojson =
  paths['/containers/{id}/map_geojson']['get']['responses'][200]['content']['application/json'];
type RouteFeature = ContainerMapGeojson['features'][number];
type RouteFeatureProperties = RouteFeature['properties'];
type FeatureProperties<K extends RouteFeatureProperties['feature_type']> =
  Extract<RouteFeatureProperties, { feature_type: K }>;

function pointCoordinates(
  geometry: RouteFeature['geometry'],
): RouteCoordinates | null {
  if (geometry.type !== 'Point' || geometry.coordinates.length < 2) {
    return null;
  }
  const [longitude, latitude] = geometry.coordinates;
  return { longitude, latitude };
}

function mapRoutePort(
  props: FeatureProperties<'port'>,
  geometry: RouteFeature['geometry'],
): RoutePort {
  return {
    locationId: props.location_id ?? null,
    name: props.name ?? null,
    countryCode: props.country_code ?? null,
    label: props.label ?? null,
    sequence: props.ports_sequence ?? null,
    coordinates: pointCoordinates(geometry),
    inbound: {
      eta: props.inbound_eta_at ?? null,
      ata: props.inbound_ata_at ?? null,
    },
    outbound: {
      etd: props.outbound_etd_at ?? null,
      atd: props.outbound_atd_at ?? null,
    },
  };
}

function mapRouteVessel(
  props: FeatureProperties<'current_vessel'>,
  geometry: RouteFeature['geometry'],
): RouteVessel {
  return {
    name: props.vessel_name ?? null,
    imo: props.vessel_imo ?? null,
    voyage: props.voyage_number ?? null,
    coordinates: pointCoordinates(geometry),
    heading: props.vessel_location_heading ?? null,
    speed: props.vessel_location_speed ?? null,
    positionAt: props.vessel_location_timestamp ?? null,
    departurePort: {
      locationId: props.departure_port_id ?? null,
      name: props.departure_port_name ?? null,
      label: props.departure_port_label ?? null,
    },
    arrivalPort: {
      locationId: props.arrival_port_id ?? null,
      name: props.arrival_port_name ?? null,
      label: props.arrival_port_label ?? null,
    },
  };
}

/** Map a `map_geojson` FeatureCollection to ports in route order plus the current vessel. */
export function mapContainerRoute(doc: ContainerMapGeojson): ContainerRoute {
  const ports: RoutePort[] = [];
  let currentVessel: RouteVessel | null = null;

  for (const feature of doc.features) {
    const props = feature.properties;
    switch (props.feature_type) {
      case 'port':
        ports.push(mapRoutePort(props, feature.geometry));
        break;
      case 'current_vessel':
        currentVessel = mapRouteVessel(props, feature.geometry);
        break;
      case 'past_vessel_locations':
      case 'estimated_full_legs':
      case 'estimated_partial_leg':
        break;
      default: {
        const _exhaustive: never = props;
        void _exhaustive;
      }
    }
  }

  ports.sort(
    (a, b) =>
      (a.sequence ?? Number.MAX_SAFE_INTEGER) -
      (b.sequence ?? Number.MAX_SAFE_INTEGER),
  );

  return { ports, currentVessel, totalPorts: ports.length };
}

type VesselDocument =
  paths['/vessels/{id}']['get']['responses'][200]['content']['application/json'];
type VesselFuturePositionsDocument =
  paths['/vessels/{id}/future_positions']['get']['responses'][200]['content']['application/json'];
type VesselData = NonNullable<
  VesselDocument['data'] | VesselFuturePositionsDocument['data']
>;

function mapVesselData(data: VesselData | undefined): Vessel {
  const attrs = data?.attributes;
  return {
    id: data?.id ?? '',
    name: attrs?.name ?? null,
    imo: attrs?.imo ?? null,
    mmsi: attrs?.mmsi ?? null,
    latitude: attrs?.latitude ?? null,
    longitude: attrs?.longitude ?? null,
    speedKnots: attrs?.nautical_speed_knots ?? null,
    headingDegrees: attrs?.navigational_heading_degrees ?? null,
    positionAt: attrs?.position_timestamp ?? null,
  };
}

/** Map `GET /vessels/{id}` or `GET /vessels/{imo}` to a `Vessel`. */
export function mapVessel(doc: VesselDocument): Vessel {
  return mapVesselData(doc.data);
}

/** Map a vessel future-positions document to the vessel and its estimated positions. */
export function mapVesselFuturePositions(
  doc: VesselFuturePositionsDocument,
): VesselWithFuturePositions {
  return {
    ...mapVesselData(doc.data),
    positions: (doc.data?.attributes.positions ?? []).map(
      (position): VesselPosition => ({
        latitude: position.latitude,
        longitude: position.longitude,
        heading: position.heading ?? null,
        timestamp: position.timestamp,
        estimated: position.estimated,
      }),
    ),
  };
}

export function mapShippingLines(doc: any): ShippingLine[] {
  const data = Array.isArray(doc?.data) ? doc.data : [];
  return data
    .map((item: any): ShippingLine | null => {
      const attrs = item?.attributes || {};
      const scac = attrs.scac || item?.scac;
      if (!scac) return null;
      return {
        scac,
        name: attrs.name || attrs.full_name || scac,
        shortName: attrs.short_name || attrs.nickname || undefined,
        bolPrefix: attrs.bol_prefix || undefined,
        notes: attrs.notes || undefined,
        alternativeScacs: Array.isArray(attrs.alternative_scacs)
          ? attrs.alternative_scacs
          : undefined,
        billOfLadingTrackingSupport: attrs.bill_of_lading_tracking_support,
        bookingNumberTrackingSupport: attrs.booking_number_tracking_support,
        containerNumberTrackingSupport: attrs.container_number_tracking_support,
      };
    })
    .filter((line: ShippingLine | null): line is ShippingLine => line !== null);
}

export function mapContainer(doc: any): Container {
  const apiDoc = new JsonApiDocument(doc);
  const data = apiDoc.data;
  const attrs = data?.attributes || {};
  const attrCamel = apiDoc.getAttributes(data);

  const shipment = apiDoc.getRelationship(data, 'shipment');
  const podTerminal = apiDoc.getRelationship(data, 'pod_terminal');
  // The inland/destination facility is exposed via the `pickup_facility`
  // relationship; there is no `destination_terminal` relationship on a
  // container resource.
  const pickupFacility = apiDoc.getRelationship(data, 'pickup_facility');

  const transportEvents = apiDoc.included
    .filter((item: any) => item.type === 'transport_event')
    .map((item: any) => {
      const attributes = apiDoc.getAttributes(item);
      const location = apiDoc.getRelationship(item, 'location');
      const terminal = apiDoc.getRelationship(item, 'terminal');
      return {
        id: item.id,
        ...attributes,
        location: location
          ? {
              id: location.id,
              name: location.attributes?.name,
              // Port/terminal resources expose `code`, not `locode`.
              locode: location.attributes?.code ?? location.attributes?.locode,
            }
          : undefined,
        terminal: terminal
          ? {
              id: terminal.id,
              name: terminal.attributes?.name,
              nickname: terminal.attributes?.nickname,
              firmsCode: terminal.attributes?.firms_code,
            }
          : undefined,
      };
    });

  return {
    id: data?.id,
    ...omitKeys(attrCamel, CONTAINER_CURATED_ATTR_KEYS),
    number: attrs.number || attrs.container_number,
    status: attrs.current_status ?? attrs.status,
    currentStatus: attrs.current_status,
    equipment: {
      type: attrs.equipment_type,
      length: attrs.equipment_length,
      height: attrs.equipment_height,
      weightLbs: attrs.weight_in_lbs,
    },
    location: {
      currentLocation: attrs.location_at_pod_terminal,
      availableForPickup: attrs.available_for_pickup,
      podArrivedAt: attrs.pod_arrived_at,
      podDischargedAt: attrs.pod_discharged_at,
    },
    demurrage: {
      pickupLfd: attrs.pickup_lfd,
      pickupAppointmentAt: attrs.pickup_appointment_at,
      fees: attrs.fees_at_pod_terminal,
      holds: attrs.holds_at_pod_terminal,
    },
    terminals: {
      podTerminal: podTerminal
        ? {
            id: podTerminal.id,
            name: podTerminal.attributes?.name,
            nickname: podTerminal.attributes?.nickname,
            firmsCode: podTerminal.attributes?.firms_code,
          }
        : null,
      // The container's inland/final pickup facility (real `pickup_facility`
      // relationship) is surfaced here as the destination terminal.
      destinationTerminal: pickupFacility
        ? {
            id: pickupFacility.id,
            name: pickupFacility.attributes?.name,
            nickname: pickupFacility.attributes?.nickname,
            firmsCode: pickupFacility.attributes?.firms_code,
          }
        : null,
    },
    rail: {
      podRailCarrierScac: attrs.pod_rail_carrier_scac,
      indRailCarrierScac: attrs.ind_rail_carrier_scac,
      podRailLoadedAt: attrs.pod_rail_loaded_at,
      podRailDepartedAt: attrs.pod_rail_departed_at,
      indRailArrivedAt: attrs.ind_rail_arrived_at,
      indRailUnloadedAt: attrs.ind_rail_unloaded_at,
      indEtaAt: attrs.ind_eta_at,
      indAtaAt: attrs.ind_ata_at,
    },
    events: transportEvents,
    shipment: shipment
      ? {
          id: shipment.id,
          billOfLading:
            shipment.attributes?.bill_of_lading_number ||
            shipment.attributes?.bill_of_lading ||
            shipment.attributes?.bl_number,
          shippingLineScac: shipment.attributes?.shipping_line_scac,
          portOfDischargeName: shipment.attributes?.port_of_discharge_name,
          portOfDischargeLocode: shipment.attributes?.port_of_discharge_locode,
          podVesselName: shipment.attributes?.pod_vessel_name,
          podEtaAt: shipment.attributes?.pod_eta_at,
          podAtaAt: shipment.attributes?.pod_ata_at,
        }
      : null,
  };
}

export function mapContainerList(doc: any): Container[] {
  if (!Array.isArray(doc?.data)) return [];
  return doc.data.map((item: any) =>
    mapContainer({ data: item, included: doc.included || [] }),
  );
}

export function mapShipment(doc: any): Shipment {
  const apiDoc = new JsonApiDocument(doc);
  const data = apiDoc.data;
  const attrs = data?.attributes || {};
  const attrCamel = apiDoc.getAttributes(data);

  const shipment: Shipment = {
    id: data?.id,
    billOfLading:
      attrs.bill_of_lading_number || attrs.bill_of_lading || attrs.bl_number,
    shippingLineScac: attrs.shipping_line_scac,
    customerName: attrs.customer_name,
    containers: [],
    ...attrCamel,
  };

  const containerRefs = data?.relationships?.containers?.data;
  shipment.containers = (Array.isArray(containerRefs) ? containerRefs : []).map(
    (ref: { id: string; type: string }) => {
      const container = apiDoc.getIncluded(ref.type, ref.id);
      const number =
        container?.attributes?.number ||
        container?.attributes?.container_number;
      return number ? { id: ref.id, number } : { id: ref.id };
    },
  );

  shipment.refNumbers = attrs.ref_numbers;
  shipment.tags = attrs.tags;
  shipment.vesselAtPod = {
    name: attrs.pod_vessel_name,
    imo: attrs.pod_vessel_imo,
    voyageNumber: attrs.pod_voyage_number,
  };

  const pol = apiDoc.getRelationship(data, 'port_of_lading');
  const pod = apiDoc.getRelationship(data, 'port_of_discharge');
  const destTerminal = apiDoc.getRelationship(data, 'destination_terminal');
  const podTerminal = apiDoc.getRelationship(data, 'pod_terminal');

  shipment.ports = {
    portOfLading: pol
      ? {
          // Port resources expose `code` (e.g. KRPUS), not `locode`.
          locode: pol.attributes?.code ?? pol.attributes?.locode,
          name: pol.attributes?.name,
          code: pol.attributes?.code,
          countryCode: pol.attributes?.country_code,
          etd: attrs.pol_etd_at,
          atd: attrs.pol_atd_at,
          timezone: attrs.pol_timezone,
        }
      : null,
    portOfDischarge: pod
      ? {
          locode: pod.attributes?.code ?? pod.attributes?.locode,
          name: pod.attributes?.name,
          code: pod.attributes?.code,
          countryCode: pod.attributes?.country_code,
          eta: attrs.pod_eta_at,
          ata: attrs.pod_ata_at,
          originalEta: attrs.pod_original_eta_at,
          timezone: attrs.pod_timezone,
          terminal: podTerminal
            ? {
                id: podTerminal.id,
                name: podTerminal.attributes?.name,
                nickname: podTerminal.attributes?.nickname,
                firmsCode: podTerminal.attributes?.firms_code,
              }
            : null,
        }
      : null,
    destination: attrs.destination_locode
      ? {
          locode: attrs.destination_locode,
          name: attrs.destination_name,
          eta: attrs.destination_eta_at,
          ata: attrs.destination_ata_at,
          timezone: attrs.destination_timezone,
          terminal: destTerminal
            ? {
                id: destTerminal.id,
                name: destTerminal.attributes?.name,
                nickname: destTerminal.attributes?.nickname,
                firmsCode: destTerminal.attributes?.firms_code,
              }
            : null,
        }
      : null,
  };

  shipment.tracking = {
    lineTrackingLastAttemptedAt: attrs.line_tracking_last_attempted_at,
    lineTrackingLastSucceededAt: attrs.line_tracking_last_succeeded_at,
    lineTrackingStoppedAt: attrs.line_tracking_stopped_at,
    lineTrackingStoppedReason: attrs.line_tracking_stopped_reason,
  };

  return shipment;
}

export function mapShipmentList(doc: any): Shipment[] {
  if (!Array.isArray(doc?.data)) return [];
  return doc.data.map((item: any) =>
    mapShipment({ data: item, included: doc.included || [] }),
  );
}

export function mapTrackingRequest(doc: any): TrackingRequest {
  const apiDoc = new JsonApiDocument(doc);
  const data = apiDoc.data;
  const attrs = data?.attributes || {};

  return {
    id: data?.id,
    requestType: attrs.request_type,
    requestNumber: attrs.request_number,
    status: attrs.status,
    scac: attrs.scac,
    refNumbers: attrs.ref_numbers,
    shipment: mapTrackedShipment(apiDoc, data),
    ...apiDoc.getAttributes(data),
  };
}

/** The API serializes a tracking request's shipment as the polymorphic `tracked_object`. */
function mapTrackedShipment(apiDoc: JsonApiDocument, data: any) {
  const ref = data?.relationships?.tracked_object?.data;
  if (ref?.type !== 'shipment') return null;
  const shipment = apiDoc.getIncluded(ref.type, ref.id);
  if (!shipment) return { id: ref.id };
  return {
    id: shipment.id,
    billOfLading:
      shipment.attributes?.bill_of_lading_number ||
      shipment.attributes?.bill_of_lading ||
      shipment.attributes?.bl_number,
    shippingLineScac: shipment.attributes?.shipping_line_scac,
  };
}

export function mapTrackingRequestList(doc: any): TrackingRequest[] {
  if (!Array.isArray(doc?.data)) return [];
  return doc.data.map((item: any) =>
    mapTrackingRequest({ data: item, included: doc.included || [] }),
  );
}

export function mapCustomFields(doc: any): CustomField[] {
  const jsonapi = new JsonApiDocument(doc ?? {});
  const rows = Array.isArray(doc?.data)
    ? doc.data
    : doc?.data
      ? [doc.data]
      : [];
  return rows.map((row: any) => {
    const attrs = row.attributes || {};
    const definitionRef = row.relationships?.definition?.data;
    const definition = definitionRef
      ? jsonapi.getIncluded(definitionRef.type, definitionRef.id)
      : undefined;
    const definitionAttrs = definition?.attributes || {};
    return {
      id: row.id,
      slug: attrs.api_slug ?? definitionAttrs.api_slug,
      name: definitionAttrs.display_name,
      value: attrs.value ?? null,
      displayValue: attrs.display_value ?? null,
      dataType: definitionAttrs.data_type,
      updatedAt: attrs.updated_at ?? null,
    };
  });
}

function mapCurrentAccount(
  resource: any,
  trackingSlots: boolean,
): CurrentAccount {
  if (
    typeof resource?.id !== 'string' ||
    typeof resource?.attributes?.company_name !== 'string'
  ) {
    throw new Error(
      'Invalid /me response: linked account must be included with its company name',
    );
  }
  const attrs = resource.attributes;
  const account: CurrentAccount = {
    id: resource.id,
    companyName: attrs.company_name,
    companyType: attrs.company_type ?? undefined,
    scac: attrs.scac ?? undefined,
    abbrName: attrs.abbr_name ?? undefined,
    city: attrs.city ?? undefined,
    stateAbbr: attrs.state_abbr ?? undefined,
    country: attrs.country ?? undefined,
    plan: attrs.plan ?? undefined,
  };
  if (trackingSlots && 'tracking_slots' in attrs) {
    account.trackingSlots = mapTrackingSlots(attrs.tracking_slots);
  }
  return account;
}

// Map the known fields only. The backend adds fields to this object over time, and
// consumers with strict output schemas (the MCP whoami tool) must not see them leak through.
// Slot usage is informational, so a malformed object maps to null instead of failing `me()`.
function mapTrackingSlots(raw: any): TrackingSlots | null {
  if (raw == null) return null;
  const { limit, used, remaining } = raw;
  if (![limit, used, remaining].every((n) => typeof n === 'number'))
    return null;
  const slots: TrackingSlots = { limit, used, remaining };
  if (typeof raw.active_containers === 'number') {
    slots.activeContainers = raw.active_containers;
  }
  if (typeof raw.pending_tracking_requests === 'number') {
    slots.pendingTrackingRequests = raw.pending_tracking_requests;
  }
  return slots;
}

/** Map a `GET /me` document to a {@link CurrentCredential}. */
export function mapCurrentCredential(doc: any): CurrentCredential {
  const data = doc?.data || {};
  const attrs = data.attributes || {};
  const included: any[] = Array.isArray(doc?.included) ? doc.included : [];
  const find = (type: string, id: string | undefined) =>
    included.find((item) => item?.type === type && item?.id === id);

  const accountRef = data.relationships?.account?.data;
  const accountResource = find('account', accountRef?.id);
  const account = mapCurrentAccount(accountResource, true);

  const userRef = data.relationships?.user?.data;
  let user: CurrentUser | null = null;
  if (userRef?.id) {
    const userResource = find('user', userRef.id);
    if (typeof userResource?.attributes?.email !== 'string') {
      throw new Error(
        'Invalid /me response: linked user must be included with its email',
      );
    }
    const userAttrs = userResource.attributes;
    const accountRefs = userResource.relationships?.accounts?.data;
    if (!Array.isArray(accountRefs)) {
      throw new Error(
        'Invalid /me response: linked user must include account-list linkage',
      );
    }
    user = {
      id: userResource.id,
      email: userAttrs.email,
      name: userAttrs.name ?? undefined,
      role: userAttrs.role ?? undefined,
      jobRole: userAttrs.job_role ?? undefined,
      jobTitle: userAttrs.job_title ?? undefined,
      admin: userAttrs.admin === true,
      accounts: accountRefs.map((ref) =>
        mapCurrentAccount(find('account', ref.id), ref.id === account.id),
      ),
    };
  }

  return {
    id: data.id,
    kind: attrs.kind,
    channel: attrs.channel,
    name: attrs.name ?? undefined,
    features: attrs.features || {},
    account,
    user,
  };
}
