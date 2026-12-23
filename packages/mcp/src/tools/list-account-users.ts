/**
 * list_account_users tool
 * Lists the users on the caller's company (name, email, role, active or
 * deactivated), optionally narrowed to a name or email fragment, so an agent
 * can answer "who is on our account?" or "is Jordan a user here?". Read-only:
 * it never invites or deactivates anyone. Backed by GET /users, which lists
 * only the signed-in user's own company and refuses API keys.
 */

import type { Terminal49Client } from '@terminal49/sdk';
import { z } from 'zod';
import { nullableBoolean, nullableString } from './api-fields.js';
import { isNotAuthorized } from './soft-results.js';

export const MAX_USERS = 100;

export const USERS_AUTH_NOTE =
  "The company's users could not be listed with this credential. Listing users needs a signed-in Terminal49 user (OAuth); API keys cannot list users. The people on the account are shown in the Terminal49 dashboard under Settings → Company.";

export const listAccountUsersInputSchema = z.object({
  query: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'Part of a name or email address, case-insensitive, such as "jordan" or "@acme.com". Omit it to list everyone.',
    ),
  status: z
    .enum(['active', 'deactivated', 'all'])
    .optional()
    .default('all')
    .describe(
      'active: users who can sign in. deactivated: users an account manager turned off. all (default): both.',
    ),
});

export type ListAccountUsersArgs = z.input<typeof listAccountUsersInputSchema>;

const userSchema = z.object({
  name: z.string().nullable(),
  email: z.string(),
  role: z
    .enum(['member', 'account_manager'])
    .nullable()
    .describe(
      'account_manager can invite and deactivate users and manage billing.',
    ),
  status: z.enum(['active', 'deactivated']),
});

export const listAccountUsersOutputSchema = z.object({
  total_matched: z
    .number()
    .describe('How many users match query and status, before the cap.'),
  users: z
    .array(userSchema)
    .nullable()
    .describe(
      `Active users first, then by name; at most ${MAX_USERS}. null when this credential cannot list users.`,
    ),
  truncated: z
    .boolean()
    .describe(`true when more than ${MAX_USERS} users matched.`),
  users_note: z.string().optional().describe('Why users is null.'),
});

export type ListAccountUsersResult = z.infer<
  typeof listAccountUsersOutputSchema
>;
type AccountUser = z.infer<typeof userSchema>;

const rawUsersSchema = z.object({ data: z.array(z.unknown()) });

const rawUserSchema = z.object({
  attributes: z.object({
    email: z.string(),
    name: nullableString,
    role: z.enum(['member', 'account_manager']).nullable().catch(null),
    disabled: nullableBoolean,
  }),
});

function toUser(raw: z.infer<typeof rawUserSchema>): AccountUser {
  const { email, name, role, disabled } = raw.attributes;
  return { name, email, role, status: disabled ? 'deactivated' : 'active' };
}

function matches(user: AccountUser, needle: string): boolean {
  return (
    user.email.toLowerCase().includes(needle) ||
    (user.name ?? '').toLowerCase().includes(needle)
  );
}

export async function executeListAccountUsers(
  args: ListAccountUsersArgs,
  client: Terminal49Client,
): Promise<ListAccountUsersResult> {
  const { query, status } = listAccountUsersInputSchema.parse(args);

  let raw: unknown;
  try {
    raw = await client.listUsers();
  } catch (error) {
    if (isNotAuthorized(error)) {
      return {
        total_matched: 0,
        users: null,
        truncated: false,
        users_note: USERS_AUTH_NOTE,
      };
    }
    throw error;
  }

  const needle = query?.toLowerCase() ?? '';
  const matched = rawUsersSchema
    .parse(raw)
    .data.flatMap((item) => {
      const parsed = rawUserSchema.safeParse(item);
      return parsed.success ? [toUser(parsed.data)] : [];
    })
    .filter((user) => status === 'all' || user.status === status)
    .filter((user) => needle === '' || matches(user, needle))
    .sort(
      (a, b) =>
        Number(a.status === 'deactivated') -
          Number(b.status === 'deactivated') ||
        (a.name ?? a.email).localeCompare(b.name ?? b.email),
    );

  return {
    total_matched: matched.length,
    users: matched.slice(0, MAX_USERS),
    truncated: matched.length > MAX_USERS,
  };
}
