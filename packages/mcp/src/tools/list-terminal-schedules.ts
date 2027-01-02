import type { Terminal49Client } from '@terminal49/sdk';
import { z } from 'zod';

const pageNumber = z.number().int().min(1).max(1000);
export const listTerminalSchedulesInputSchema = z.strictObject({
  terminal_id: z
    .uuid()
    .describe('Use terminal_id from list_schedule_terminals.'),
  vessel: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Part of the vessel name, matched literally and without regard to case.',
    ),
  page: pageNumber
    .optional()
    .default(1)
    .describe('Use next_page from the previous result with the same filters.'),
});

const timestamp = z.iso.datetime({ offset: true });
const visit = z.strictObject({
  terminal_id: z.uuid(),
  vessel_name: z.string().min(1),
  voyages: z.array(
    z.strictObject({ direction: z.string().min(1), number: z.string().min(1) }),
  ),
  dates: z.array(
    z.strictObject({
      code: z.string().min(1),
      at: z.union([z.iso.date(), timestamp]),
      cargo_type: z.string().nullable(),
      line_scac: z.string().nullable(),
    }),
  ),
  time_zone: z.string().min(1),
  observed_at: timestamp,
});
const pagination = z.strictObject({ next_page: pageNumber.nullable() });
const response = z.object({
  data: z
    .array(
      z.object({
        id: z.uuid(),
        type: z.literal('terminal_schedule'),
        attributes: visit,
      }),
    )
    .max(25),
  meta: pagination,
});

export const listTerminalSchedulesOutputSchema = pagination.extend({
  visits: z.array(visit.extend({ schedule_id: z.uuid() })).max(25),
});

export async function executeListTerminalSchedules(
  args: z.input<typeof listTerminalSchedulesInputSchema>,
  client: Terminal49Client,
) {
  const query = listTerminalSchedulesInputSchema.parse(args);
  const { data, meta } = response.parse(
    await client.terminalSchedules.list(query),
  );
  if (
    data.some(
      (row) =>
        row.attributes.terminal_id.toLowerCase() !==
        query.terminal_id.toLowerCase(),
    )
  ) {
    throw new Error(
      'The schedule response contained a visit for another terminal.',
    );
  }
  return {
    visits: data.map(({ id, attributes }) => ({
      schedule_id: id,
      ...attributes,
    })),
    next_page: meta.next_page,
  };
}
