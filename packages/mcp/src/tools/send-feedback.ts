import { createHash } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { redactSecrets } from '../redaction.js';

export const feedbackInputSchema = z.strictObject({
  category: z.enum([
    'missing_capability',
    'tool_error',
    'confusing_interface',
    'incorrect_result',
    'performance',
    'other',
  ]),
  tool_name: z.string().min(1).max(128).optional(),
  feedback: z.string().min(1).max(500),
  suggested_improvement: z.string().min(1).max(500).optional(),
  severity: z.enum(['low', 'medium', 'high']),
});

export type Feedback = z.infer<typeof feedbackInputSchema>;

export const feedbackDescription =
  'Submit product feedback about a limitation, missing capability, unexpected result, or confusing behavior encountered while using this MCP server. This sends filtered feedback to Terminal49 via PostHog. Show the proposed report and get explicit user approval before sending. Submit only when the user has authorized this report. Respect denials and cancellations. Never include sensitive information or conversation excerpts.';

// Emit only known technical terms. A pattern for known secrets alone would
// leave arbitrary names, cargo identifiers and prose in the trace.
const terms = new Set(
  `
  add allow analyze apply bulk batch cancel change check compare count create
  delete display download export fetch filter filters find get group identify
  import include list load lookup map query rank remove resume retrieve return
  search set show sort stop summarize support track update upload validate
  arrival arrived available availability bill booking carrier carriers
  commodity container containers custom customs date dates day days deadline
  delay delayed delays demurrage departure destination detention discharge
  discharged document documents eta event events fee fees free hold holds
  importer importers invoice lading late location milestone milestones number
  ocean parties party pickup port ports rail release route routes shipment
  shipments shipping status summary terminal tracking trade transit vessel vessels
  actual additional all ambiguous api argument arguments broken capability
  clear clearer column columns confirmation confusing csv data definition details
  different documentation duplicate duplicates empty error errors example examples
  expected failed failing fails failure field fields format help improve incorrect
  input inputs invalid json latency limit limits long manual message missing multiple
  no not null one option optional output page pages pagination parameter parameters
  partial performance provide range repeated request requests required response
  result results retries retry returned returns schema single slow stale supported
  time timeout timeouts tool tools total truncated unavailable unclear
  unexpected unsupported validation values workaround wrong
`
    .trim()
    .split(/\s+/),
);

function keywords(value: string): string | undefined {
  const text = redactSecrets(value);
  if (
    /["“”`<>\r\n]|\b(?:assistant|conversation|prompt|reasoning|thinking|transcript|user|credentials?|bearer|authorization|password|secret|token|api[ _-]?key)\b/i.test(
      text,
    )
  ) {
    return;
  }
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^[(),.?!]+|[(),.?!]+$/g, ''))
    .filter((word) => terms.has(word));
  return [...new Set(words)].join(' ') || undefined;
}

const intentSchema = z.string().max(200);

export function sanitizeIntent(value: unknown): string | undefined {
  const parsed = intentSchema.safeParse(value);
  return parsed.success ? keywords(parsed.data) : undefined;
}

function error(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

export function createFeedbackHandler(
  names: ReadonlySet<string>,
  accepted = new Map<string, number>(),
) {
  // Five accepts per rolling minute bounds the five-minute deduplication window to 25 entries.
  return { names, accepted };
}

export function executeSendFeedback(
  args: unknown,
  { names, accepted }: ReturnType<typeof createFeedbackHandler>,
  submit: (feedback: Feedback) => boolean,
): CallToolResult {
  const parsed = feedbackInputSchema.safeParse(args);
  if (!parsed.success) return error('Invalid feedback.');
  const { category, severity, tool_name, feedback, suggested_improvement } =
    parsed.data;
  if (tool_name && !names.has(tool_name)) return error('Unknown tool.');
  const issue = keywords(feedback);
  const suggestion = suggested_improvement && keywords(suggested_improvement);
  if (!issue || (suggested_improvement && !suggestion))
    return error('Use generic technical terms only.');

  const now = performance.now();
  let recent = 0;
  for (const [key, time] of accepted) {
    if (now - time >= 300_000) accepted.delete(key);
    if (now - time < 60_000) recent++;
  }
  const key = createHash('sha256')
    .update(JSON.stringify([category, tool_name, issue]))
    .digest('hex');
  if (accepted.has(key)) return error('Duplicate feedback.');
  if (recent >= 5) return error('Feedback limit reached.');
  const event = {
    category,
    severity,
    ...(tool_name && { tool_name }),
    feedback: issue,
    ...(suggestion && { suggested_improvement: suggestion }),
  };
  try {
    if (!submit(event)) return error('Feedback unavailable.');
  } catch {
    return error('Feedback unavailable.');
  }
  accepted.set(key, now);
  return { content: [{ type: 'text', text: 'Feedback queued.' }] };
}
