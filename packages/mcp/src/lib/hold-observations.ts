import { z } from 'zod';

const observationSchema = z.object({
  source: z.string(),
  state: z.string(),
  observed_at: z
    .string()
    .nullable()
    .default(null)
    .describe('Time supplied by the source, if known.'),
  recorded_at: z
    .string()
    .nullable()
    .default(null)
    .describe('When Terminal49 recorded the report.'),
  detail: z.string().optional(),
  reported_names: z.array(z.string()).optional(),
});

// Carrier observed_at can be the time Terminal49 checked the status.
const freightReleaseSchema = observationSchema
  .omit({ observed_at: true })
  .extend({
    bill_of_lading_id: z.string(),
    source: z.literal('shipping_line').nullable(),
    state: z.enum(['held', 'pending', 'cleared', 'unknown']),
  });

export const holdFields = {
  carrier_freight_releases: z
    .array(freightReleaseSchema)
    .describe(
      'Latest carrier freight report per bill of lading. Only cleared confirms release. An empty list means unknown. The carrier release time is unavailable.',
    ),
  facility_holds: z
    .array(
      z.object({
        terminal_id: z.string().nullable(),
        hold_type: z.string(),
        state: z.string(),
        disposition: z.string().nullable(),
        sources: z.array(observationSchema),
      }),
    )
    .describe(
      'Latest reports by facility and hold type, including cleared holds. Earlier reports from the same source are omitted.',
    ),
};

interface Linkage {
  id: string;
  type: string;
}

interface ContainerRelationships {
  general_holds?: { data?: Linkage[] };
  container_holds?: { data?: Linkage[] };
}

interface HoldResource extends Linkage {
  attributes?: {
    hold_type?: string;
    state?: string;
    disposition?: string | null;
    sources?: unknown[];
  };
  relationships?: {
    bill_of_lading?: { data?: Linkage | null };
    terminal?: { data?: Linkage | null };
  };
}

function observations(hold: HoldResource) {
  const sources = hold.attributes?.sources;
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((source) => {
    const parsed = observationSchema.safeParse(source);
    return parsed.success ? [parsed.data] : [];
  });
}

function freightRelease(hold: HoldResource) {
  const billId = hold.relationships?.bill_of_lading?.data?.id;
  if (!billId || hold.attributes?.hold_type !== 'freight') return;

  // A bill can have a seeded freight hold before the carrier reports anything.
  const report = observations(hold).find(
    (row) => row.source === 'shipping_line',
  );
  const release = freightReleaseSchema.safeParse({
    ...report,
    bill_of_lading_id: billId,
  });
  if (release.success) return release.data;
  return {
    bill_of_lading_id: billId,
    source: null,
    state: 'unknown' as const,
    recorded_at: null,
  };
}

function facilityHold(hold: HoldResource) {
  const attrs = hold.attributes;
  if (!attrs?.hold_type || !attrs.state) return;
  return {
    terminal_id: hold.relationships?.terminal?.data?.id ?? null,
    hold_type: attrs.hold_type,
    state: attrs.state,
    disposition: attrs.disposition ?? null,
    sources: observations(hold),
  };
}

function linked<T>(
  refs: Linkage[] | undefined,
  type: string,
  rows: Map<string, T>,
) {
  return (refs ?? []).flatMap((ref) => {
    const row = ref.type === type && rows.get(ref.id);
    return row ? [row] : [];
  });
}

// A shipment can contain unrelated bills and several containers can share a bill.
// Follow only the current container's linkages, using both JSON:API type and ID.
export function indexHoldReports(included: HoldResource[]) {
  const bills = new Map<string, ReturnType<typeof freightRelease>>();
  const facilities = new Map<string, ReturnType<typeof facilityHold>>();
  for (const resource of included) {
    if (resource.type === 'bill_of_lading_hold')
      bills.set(resource.id, freightRelease(resource));
    if (resource.type === 'container_hold')
      facilities.set(resource.id, facilityHold(resource));
  }

  return (relationships?: ContainerRelationships) => ({
    carrier_freight_releases: linked(
      relationships?.general_holds?.data,
      'bill_of_lading_hold',
      bills,
    ),
    facility_holds: linked(
      relationships?.container_holds?.data,
      'container_hold',
      facilities,
    ),
  });
}
