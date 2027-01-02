import type { Terminal49Client } from '@terminal49/sdk';
import { z } from 'zod';

const portCode = z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}$/);

export const listScheduleTerminalsInputSchema = z.strictObject({
  port: portCode
    .optional()
    .describe(
      'Port UN/LOCODE, such as USNYC. Omit to find terminals across ports.',
    ),
});

const terminal = z.strictObject({
  name: z.string().min(1),
  port_code: portCode,
  port_name: z.string().min(1),
  facility_code: z.string().min(1),
  time_zone: z.string().min(1),
  observed_at: z.iso.datetime({ offset: true }),
});

const response = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      type: z.literal('terminal'),
      attributes: terminal,
    }),
  ),
});

export const listScheduleTerminalsOutputSchema = z.strictObject({
  terminals: z.array(terminal.extend({ terminal_id: z.uuid() })),
});

export async function executeListScheduleTerminals(
  args: z.input<typeof listScheduleTerminalsInputSchema>,
  client: Terminal49Client,
) {
  const { port } = listScheduleTerminalsInputSchema.parse(args);
  const { data } = response.parse(
    await client.terminalSchedules.terminals(port),
  );
  return {
    terminals: data.map(({ id, attributes }) => ({
      terminal_id: id,
      ...attributes,
    })),
  };
}
