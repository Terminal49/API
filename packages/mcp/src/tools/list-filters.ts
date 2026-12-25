import { z } from 'zod';
import { ValidationError } from '@terminal49/sdk';
import type {
  ShipmentListFilters,
  ContainerListFilters,
} from '@terminal49/sdk';
import {
  shipmentFilterShape,
  containerFilterShape,
  shipmentSortSchema,
  containerSortSchema,
  SHIPMENT_FILTER_KEYS,
  CONTAINER_FILTER_KEYS,
  EXACT_FILTER_GRAMMAR,
  DATE_FILTER_GRAMMAR,
  SHIPMENT_FILTER_GRAMMAR,
  CONTAINER_FILTER_GRAMMAR,
} from '../generated/list-filter-schemas.js';
import {
  CONTAINER_STATUS_LABEL_LIST,
  OFF_DOCK_EXPLANATION,
  statusCode,
  statusLabel,
} from '../lib/container-status.js';
export { SHIPMENT_FILTER_KEYS, CONTAINER_FILTER_KEYS };

/**
 * How filter values are read, stated once for every filter here and at the
 * top level instead of on each field.
 */
export const FILTER_VALUE_GUIDE = `Exact-match filters: ${EXACT_FILTER_GRAMMAR} Date filters: ${DATE_FILTER_GRAMMAR} A field's own description overrides these rules.`;

const GRAMMAR = { exact: EXACT_FILTER_GRAMMAR, date: DATE_FILTER_GRAMMAR };

/**
 * A filter offered at the top level, outside advanced_filters, so its own
 * description carries the value grammar FILTER_VALUE_GUIDE states there.
 */
function topLevel<
  Shape extends Record<string, z.ZodOptional<z.ZodType>>,
  Key extends keyof Shape & string,
>(
  shape: Shape,
  grammar: Partial<Record<string, keyof typeof GRAMMAR>>,
  key: Key,
): Shape[Key] {
  const kind = grammar[key];
  const inner = shape[key].unwrap();
  if (!kind) return shape[key];
  return inner
    .describe(`${inner.description} ${GRAMMAR[kind]}`)
    .optional() as Shape[Key];
}
const shipmentTop = <Key extends keyof typeof shipmentFilterShape & string>(
  key: Key,
) => topLevel(shipmentFilterShape, SHIPMENT_FILTER_GRAMMAR, key);
const containerTop = <Key extends keyof typeof containerFilterShape & string>(
  key: Key,
) => topLevel(containerFilterShape, CONTAINER_FILTER_GRAMMAR, key);

const PRESENCE_OPERATORS = new Set(['@exists', '@not_exists']);

/** Maps each status in a filter value to its code; undefined if one is unknown. */
function statusFilterToCodes(value: string): string | undefined {
  const trimmed = value.trim();
  if (PRESENCE_OPERATORS.has(trimmed)) return trimmed;
  const codes: string[] = [];
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    const exact = token.startsWith('=');
    const code = statusCode(exact ? token.slice(1) : token);
    if (!code) return undefined;
    codes.push(exact ? `=${code}` : code);
  }
  return codes.join(',');
}

/** Maps each status code in a filter value to its dashboard label. */
function statusFilterToLabels(value: string): string {
  if (PRESENCE_OPERATORS.has(value)) return value;
  return value
    .split(',')
    .map((token) =>
      token.startsWith('=')
        ? `=${statusLabel(token.slice(1))}`
        : statusLabel(token),
    )
    .join(',');
}

const statusFilterValue = z
  .string()
  .refine((value) => statusFilterToCodes(value) !== undefined, {
    message: `Unknown container status. Use one of: ${CONTAINER_STATUS_LABEL_LIST.join(', ')}.`,
  });

// Accepts the dashboard labels, and the API codes for older clients.
const currentStatusFilter = z
  .union([statusFilterValue, z.array(statusFilterValue).min(1)])
  .describe(
    `Container status as the dashboard shows it: ${CONTAINER_STATUS_LABEL_LIST.join(', ')}. Case does not matter. ${OFF_DOCK_EXPLANATION} Comma-separated statuses mean OR; arrays mean AND. Use @exists or @not_exists for presence.`,
  )
  .optional();

const lastFreeDayOn = containerFilterShape.last_free_day_on.unwrap();

const containerFiltersWithLabels = {
  ...containerFilterShape,
  current_status: currentStatusFilter,
  last_free_day_on: lastFreeDayOn
    .describe(
      (lastFreeDayOn.description ?? '').replace(
        'available/not_available/off_dock containers',
        'Available, Not available and Available at Shippers containers',
      ),
    )
    .optional(),
};

const paginationShape = {
  page: z
    .number()
    .int()
    .positive()
    .describe(
      'Page to fetch. Fetch one page per call, and ask for the next page only when has_more is true (next_page gives its number).',
    )
    .optional(),
  page_size: z
    .number()
    .int()
    .positive()
    .max(25)
    .describe('Number of rows to return on this page.')
    .default(25),
};

export const shipmentListInputSchema = z.strictObject({
  number: shipmentTop('number'),
  tracking_stopped: shipmentTop('tracking_stopped'),
  actively_tracked: shipmentTop('actively_tracked'),
  voyage_status: shipmentTop('voyage_status'),
  pod_code: shipmentTop('pod_code'),
  pol_code: shipmentTop('pol_code'),
  pod_arrival: shipmentTop('pod_arrival'),
  created_at: shipmentTop('created_at'),
  tags: shipmentTop('tags'),
  advanced_filters: z
    .strictObject(shipmentFilterShape)
    .describe(
      `All confirmed public shipment filters. Supply a filter here or at the top level, never both. Different filters combine with AND. IDs must come from account-visible resources. ${FILTER_VALUE_GUIDE}`,
    )
    .optional(),
  include_stopped_tracking: z
    .boolean()
    .describe(
      'Like the dashboard, results include only records whose tracking is still active unless this is true. Set true for history questions (pickups, dwell or arrivals over a past period) or when the user asks about stopped tracking. Ignored when actively_tracked is set.',
    )
    .default(false),
  sort: shipmentSortSchema,
  include_containers: z
    .boolean()
    .describe(
      "Also return each shipment's containers, so container questions need no second call.",
    )
    .default(false),
  ...paginationShape,
});

export const containerListInputSchema = z.strictObject({
  number: containerTop('number'),
  current_status: currentStatusFilter,
  pod_code: containerTop('pod_code'),
  pol_code: containerTop('pol_code'),
  shipping_line_scac: containerTop('shipping_line_scac'),
  has_holds: containerTop('has_holds'),
  has_fees: containerTop('has_fees'),
  requires_attention: containerTop('requires_attention'),
  actively_tracked: containerTop('actively_tracked'),
  arrival: containerTop('arrival'),
  pickup_lfd: containerTop('pickup_lfd'),
  tags: containerTop('tags'),
  advanced_filters: z
    .strictObject(containerFiltersWithLabels)
    .describe(
      `All confirmed public container filters. Supply a filter here or at the top level, never both. Different filters combine with AND. Dynamic IDs and carrier codes must come from visible resources. ${FILTER_VALUE_GUIDE}`,
    )
    .optional(),
  include_stopped_tracking: z
    .boolean()
    .describe(
      'Like the dashboard, results include only records whose tracking is still active unless this is true. Set true for history questions (pickups, dwell or arrivals over a past period) or when the user asks about stopped tracking. Ignored when actively_tracked is set.',
    )
    .default(false),
  sort: containerSortSchema,
  include: z
    .array(z.enum(['shipment', 'pod_terminal']))
    .max(2)
    .describe(
      'Related records to load with each row: shipment (BL, carrier, POD ETA) and pod_terminal. Compact rows include both by default.',
    )
    .optional(),
  view: z
    .enum(['compact', 'full'])
    .describe(
      'compact: number, status, availability, POD terminal, key dates, LFD, holds, fees and the shipment BL, carrier, POD LOCODE (when present, its first two letters are the country, such as US) and POD ETA. full: every attribute, for fields compact rows omit.',
    )
    .default('compact'),
  ...paginationShape,
});
export type ListShipmentsArgs = z.input<typeof shipmentListInputSchema>;
export type ListContainersArgs = z.input<typeof containerListInputSchema>;

function canonicalFilters(
  args: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const advanced = (args.advanced_filters ?? {}) as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (args[key] !== undefined && advanced[key] !== undefined) {
      throw new ValidationError(
        `Invalid list filter "${key}": duplicate filter; use the top level or advanced_filters, not both.`,
        400,
        { filter: key },
      );
    }
    const value = args[key] ?? advanced[key];
    if (value !== undefined) result[key] = value;
  }
  return result;
}
// The dashboard always limits worklists to actively tracked records, so the
// list tools do too unless the caller sets actively_tracked or asks for history.
function withTrackingDefault(
  filters: Record<string, unknown>,
  includeStopped: boolean | undefined,
): Record<string, unknown> {
  if (
    filters.actively_tracked !== undefined ||
    filters.tracking_stopped !== undefined ||
    includeStopped
  )
    return filters;
  return { ...filters, actively_tracked: true };
}
export function getShipmentFilters(
  args: ListShipmentsArgs,
): ShipmentListFilters {
  const parsed = shipmentListInputSchema.parse(args);
  const filters = canonicalFilters(parsed, SHIPMENT_FILTER_KEYS);
  if (filters.tag !== undefined && filters.tags !== undefined) {
    throw new ValidationError(
      'Invalid list filter "tag": tag and tags are aliases; supply only one.',
      400,
      { filter: 'tag' },
    );
  }
  return withTrackingDefault(
    filters,
    parsed.include_stopped_tracking,
  ) as ShipmentListFilters;
}
export function getContainerFilters(
  args: ListContainersArgs,
): ContainerListFilters {
  const parsed = containerListInputSchema.parse(args);
  const filters = canonicalFilters(parsed, CONTAINER_FILTER_KEYS);
  if (filters.current_status !== undefined) {
    filters.current_status = mapStatusFilter(
      filters.current_status as string | string[],
      (value) => statusFilterToCodes(value) ?? value,
    );
  }
  return withTrackingDefault(
    filters,
    parsed.include_stopped_tracking,
  ) as ContainerListFilters;
}

function mapStatusFilter(
  value: string | string[],
  map: (value: string) => string,
): string | string[] {
  return Array.isArray(value) ? value.map(map) : map(value);
}

/** Applied filters with the status filter shown as dashboard labels. */
export function labelStatusFilter<T extends object>(filters: T): T {
  const status = (filters as Record<string, unknown>).current_status;
  if (typeof status !== 'string' && !Array.isArray(status)) return filters;
  return {
    ...filters,
    current_status: mapStatusFilter(
      status as string | string[],
      statusFilterToLabels,
    ),
  };
}

export const listResponseMetadataSchema = z.strictObject({
  applied_filters: z
    .record(z.string(), z.unknown())
    .describe(
      'Canonical filters applied to this page, excluding response shape, sorting, and pagination.',
    ),
  sort: z.string().optional(),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1).max(25),
  has_more: z
    .boolean()
    .nullable()
    .describe(
      'True when the API provides a next link; false when it explicitly reports none; null when next-link information is missing.',
    ),
  next_page: z.number().int().min(1).optional(),
});

export function getListResponseMetadata(
  result: unknown,
  filters: ShipmentListFilters | ContainerListFilters,
  args: { sort?: string; page?: number },
  pageSize: number,
): z.infer<typeof listResponseMetadataSchema> {
  const links = (result as { links?: Record<string, unknown> } | null)?.links;
  const next = links?.next;
  const hasMore =
    !links || !Object.hasOwn(links, 'next') ? null : Boolean(next);
  let nextPage: number | undefined;
  const href =
    typeof next === 'string' ? next : (next as { href?: string } | null)?.href;
  if (href) {
    try {
      const value = new URL(
        href,
        'https://api.terminal49.com',
      ).searchParams.get('page[number]');
      if (
        value &&
        /^\d+$/.test(value) &&
        Number.isSafeInteger(Number(value)) &&
        Number(value) >= 1
      )
        nextPage = Number(value);
    } catch {}
  }
  return {
    applied_filters: { ...filters },
    ...(args.sort !== undefined ? { sort: args.sort } : {}),
    page: args.page ?? 1,
    page_size: pageSize,
    has_more: hasMore,
    ...(nextPage !== undefined ? { next_page: nextPage } : {}),
  };
}
