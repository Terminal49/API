import type { components } from '../generated/terminal49.js';

/** Simplified shipping line returned by mapped SDK responses. */
export interface ShippingLine {
  scac: string;
  name: string;
  shortName?: string;
  bolPrefix?: string;
  notes?: string;
  /** Additional SCACs the carrier tracks under. */
  alternativeScacs?: string[];
  /** Whether the carrier supports tracking by bill of lading number. */
  billOfLadingTrackingSupport?: boolean;
  /** Whether the carrier supports tracking by booking number. */
  bookingNumberTrackingSupport?: boolean;
  /** Whether the carrier supports tracking by container number. */
  containerNumberTrackingSupport?: boolean;
}

/** Pagination links returned by Terminal49 list endpoints. */
export interface PaginationLinks {
  self?: string;
  current?: string;
  next?: string;
  prev?: string;
  first?: string;
  last?: string;
}

/** Mapped list response containing records plus pagination metadata. */
export interface PaginatedResult<T> {
  items: T[];
  links?: PaginationLinks;
  meta?: Record<string, any>;
}

/** Simplified container model returned by mapped SDK responses. */
export interface Container {
  id: string;
  number?: string;
  status?: string;
  /** Raw `current_status` from the API (also surfaced via `status`). */
  currentStatus?: string;
  equipment?: {
    type?: string;
    length?: number;
    height?: number;
    weightLbs?: number;
  };
  location?: {
    currentLocation?: string;
    availableForPickup?: boolean;
    podArrivedAt?: string | null;
    podDischargedAt?: string | null;
  };
  demurrage?: {
    pickupLfd?: string | null;
    pickupAppointmentAt?: string | null;
    fees?: any[];
    holds?: any[];
  };
  terminals?: {
    podTerminal?: {
      id?: string;
      name?: string;
      nickname?: string;
      firmsCode?: string;
    } | null;
    destinationTerminal?: {
      id?: string;
      name?: string;
      nickname?: string;
      firmsCode?: string;
    } | null;
  };
  shipment?: Shipment | null;
  [key: string]: any;
}

/** Simplified shipment model returned by mapped SDK responses. */
export interface Shipment {
  id: string;
  billOfLading?: string;
  shippingLineScac?: string;
  customerName?: string;
  /** Set on the shipment summary embedded in a mapped container. */
  portOfDischargeName?: string | null;
  portOfDischargeLocode?: string | null;
  podVesselName?: string | null;
  podEtaAt?: string | null;
  podAtaAt?: string | null;
  ports?: {
    portOfLading?: {
      locode?: string | null;
      name?: string | null;
      code?: string | null;
      countryCode?: string | null;
      etd?: string | null;
      atd?: string | null;
      timezone?: string | null;
    } | null;
    portOfDischarge?: {
      locode?: string | null;
      name?: string | null;
      code?: string | null;
      countryCode?: string | null;
      eta?: string | null;
      ata?: string | null;
      originalEta?: string | null;
      timezone?: string | null;
      terminal?: {
        id?: string;
        name?: string;
        nickname?: string;
        firmsCode?: string;
      } | null;
    } | null;
    destination?: {
      locode?: string | null;
      name?: string | null;
      eta?: string | null;
      ata?: string | null;
      timezone?: string | null;
      terminal?: {
        id?: string;
        name?: string;
        nickname?: string;
        firmsCode?: string;
      } | null;
    } | null;
  };
  tracking?: {
    lineTrackingLastAttemptedAt?: string | null;
    lineTrackingLastSucceededAt?: string | null;
    lineTrackingStoppedAt?: string | null;
    lineTrackingStoppedReason?: string | null;
  };
  containers?: Array<{ id: string; number?: string }>;
  [key: string]: any;
}

/** A `[longitude, latitude]` GeoJSON point, named so the axis order cannot be swapped. */
export interface RouteCoordinates {
  longitude: number;
  latitude: number;
}

/** One port on a container route, from a `port` feature of `GET /containers/{id}/map_geojson`. */
export interface RoutePort {
  locationId: string | null;
  name: string | null;
  countryCode: string | null;
  /** `POL`, `POD`, or `TS1`, `TS2`, and so on for transshipment ports. */
  label: string | null;
  /** Position in the route: 1 is the POL, the last is the POD. */
  sequence: number | null;
  coordinates: RouteCoordinates | null;
  inbound: { eta: string | null; ata: string | null };
  outbound: { etd: string | null; atd: string | null };
}

/** A port the current vessel left or is heading to, as the `current_vessel` feature names it. */
export interface RouteVesselPort {
  /** Matches {@link RoutePort.locationId} of the same port. */
  locationId: string | null;
  name: string | null;
  /** `POL`, `POD`, or `TS1`, `TS2`, and so on for transshipment ports. */
  label: string | null;
}

/** The vessel carrying the container right now. Present only while it is at sea. */
export interface RouteVessel {
  name: string | null;
  imo: string | null;
  voyage: string | null;
  coordinates: RouteCoordinates | null;
  /** Degrees, 0-360. */
  heading: number | null;
  /** Knots. */
  speed: number | null;
  /** When the vessel reported `coordinates`, `heading`, and `speed` (ISO 8601). */
  positionAt: string | null;
  departurePort: RouteVesselPort;
  arrivalPort: RouteVesselPort;
}

/** Mapped container route: ports in route order plus the current vessel. */
export interface ContainerRoute {
  ports: RoutePort[];
  currentVessel: RouteVessel | null;
  totalPorts: number;
}

/** One estimated future position of a vessel. */
export interface VesselPosition {
  latitude: number;
  longitude: number;
  /** Degrees clockwise from north. */
  heading: number | null;
  timestamp: string;
  estimated: boolean;
}

/** Simplified vessel model returned by mapped vessel methods. */
export interface Vessel {
  id: string;
  name: string | null;
  imo: string | null;
  mmsi: string | null;
  /** Last reported latitude. */
  latitude: number | null;
  /** Last reported longitude. */
  longitude: number | null;
  speedKnots: number | null;
  /** Degrees clockwise from north. */
  headingDegrees: number | null;
  /** When the last position was reported. */
  positionAt: string | null;
}

/** A vessel with its estimated future positions, returned by the mapped future-position methods. */
export interface VesselWithFuturePositions extends Vessel {
  positions: VesselPosition[];
}

/** Simplified tracking request model returned by mapped SDK responses. */
export interface TrackingRequest {
  id: string;
  requestType?: string;
  requestNumber?: string;
  status?: string;
  scac?: string;
  refNumbers?: string[];
  /** The tracked shipment, from the `tracked_object` relationship. */
  shipment?: Shipment | null;
  [key: string]: any;
}

/** Value accepted when setting a custom field; its shape depends on the field's data type. */
export type CustomFieldValue = components['schemas']['custom_field_value'];

/** Account-defined custom field value on a container, shipment, or tracking request. */
export interface CustomField {
  id: string;
  slug: string;
  name?: string;
  value: unknown;
  displayValue?: string | null;
  dataType?: string;
  updatedAt?: string | null;
}

/** Availability of one gated feature for the current credential on the current account. */
export interface FeatureAvailability {
  status:
    | 'available'
    | 'requires_paid_plan'
    | 'requires_user_credential'
    | 'not_enabled';
}

/** Tracking-slot usage on free and trial plans. */
export interface TrackingSlots {
  /** Slots the plan allows. */
  limit: number;
  /** Slots in use: active containers plus pending requests, deduplicated by container number. */
  used: number;
  /** Slots held by containers currently being tracked. */
  activeContainers?: number;
  /** Slots reserved by tracking requests that have not resolved yet. */
  pendingTrackingRequests?: number;
  /** Slots still available, never below zero. */
  remaining: number;
}

/** An account as `GET /me` describes it. */
export interface CurrentAccount {
  id: string;
  companyName: string;
  companyType?: string;
  scac?: string;
  abbrName?: string;
  city?: string;
  stateAbbr?: string;
  country?: string;
  /** Billing lifecycle state: free_plan, in_trial, customer, locked, or churned. */
  plan?: string;
  /** Present only on the account the credential is scoped to; `null` when not slot-limited. */
  trackingSlots?: TrackingSlots | null;
}

/** The signed-in user as `GET /me` describes them. */
export interface CurrentUser {
  id: string;
  email: string;
  name?: string;
  role?: string;
  jobRole?: string;
  jobTitle?: string;
  /** `true` only for Terminal49 staff. */
  admin: boolean;
  /** Every open account this user can select with `x-account-id`. */
  accounts: CurrentAccount[];
}

/** Mapped `GET /me` response: the credential behind the current request. */
export interface CurrentCredential {
  /** The API key id or the user id, depending on `kind`. */
  id: string;
  kind: 'api_key' | 'user';
  /** api, dashboard, mcp, or askt49. */
  channel: string;
  /** API key label; undefined for user tokens. */
  name?: string;
  features: Record<string, FeatureAvailability>;
  account: CurrentAccount;
  /** `null` for an API key that is not acting as a user. */
  user: CurrentUser | null;
}
