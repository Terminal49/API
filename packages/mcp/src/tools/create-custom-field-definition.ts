/**
 * create_custom_field_definition tool (tier A)
 * Adds a custom field to the account for containers or shipments, with its
 * options for enum fields. It removes nothing, so it runs in one call; the
 * user's request is the consent.
 */

import type { Terminal49Client } from '@terminal49/sdk';
import { z } from 'zod';
import type { ToolContext } from './context.js';
import {
  CUSTOM_FIELDS_AUTH_NOTE,
  CUSTOM_FIELDS_FEATURE_NOTE,
} from './custom-fields.js';
import {
  httpStatus,
  isFeatureNotEnabled,
  isNotAuthorized,
} from './soft-results.js';
import {
  auditOutcome,
  runWrite,
  type WriteRateLimited,
  writeResultSchema,
} from './write-kit.js';

const ENTITY_TYPES = { container: 'Cargo', shipment: 'Shipment' } as const;
const OPTION_DATA_TYPES = new Set(['enum', 'enum_multi']);

/**
 * Rails requires an api_slug and never derives one, so build it the way the
 * dashboard form does (Ember's `underscore`, then only [a-zA-Z0-9_]).
 */
export function apiSlugFor(name: string): string {
  return name
    .trim()
    .replace(/([a-z\d])([A-Z]+)/g, '$1_$2')
    .replace(/-|\s+/g, '_')
    .toLowerCase()
    .replace(/[^a-zA-Z0-9_]/g, '');
}

/**
 * Rails requires each option's value, unique per field, and keeps only
 * [a-zA-Z0-9 _-] of it, trimmed. The dashboard derives it from the label.
 */
export function optionValueFor(label: string): string {
  return label.replace(/[^a-zA-Z0-9\s_-]/g, '').trim();
}

export const createCustomFieldDefinitionInputSchema = z
  .object({
    entity_type: z
      .enum(['container', 'shipment'])
      .describe('The kind of record the field goes on.'),
    display_name: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe('The field name the user chose, e.g. "Team Motto".'),
    data_type: z
      .enum([
        'short_text',
        'number',
        'date',
        'datetime',
        'boolean',
        'enum',
        'enum_multi',
      ])
      .describe(
        'short_text, number, date, datetime, boolean, enum (one option) or enum_multi (several options).',
      ),
    api_slug: z
      .string()
      .trim()
      .max(100)
      .optional()
      .describe(
        'Optional key for the field in exports and the API. Leave out to derive it from display_name (e.g. "Team Motto" → team_motto); set it only if the user asks or that slug is taken.',
      ),
    options: z
      .array(z.string().trim().min(1).max(100))
      .max(50)
      .optional()
      .default([])
      .describe(
        'For enum and enum_multi only: the option labels, in order. Leave out "no value"; an unset field is already empty.',
      ),
    description: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe('Optional help text shown with the field.'),
  })
  .strict();

export type CreateCustomFieldDefinitionArgs = z.input<
  typeof createCustomFieldDefinitionInputSchema
>;

export const createCustomFieldDefinitionOutputSchema = writeResultSchema({
  definition: z
    .object({
      id: z.string(),
      api_slug: z.string().nullable(),
      display_name: z.string(),
      entity_type: z.enum(['container', 'shipment']),
      data_type: z.string(),
      options: z.array(z.string()),
    })
    .optional(),
  options_failed: z.array(z.string()).optional(),
  custom_fields_note: z.string().optional(),
});

type Definition = NonNullable<
  z.infer<typeof createCustomFieldDefinitionOutputSchema>['definition']
>;

export type CreateCustomFieldDefinitionResult =
  | {
      status: 'created';
      message: string;
      definition: Definition;
      options_failed?: string[];
    }
  | { status: 'not_created'; message: string; custom_fields_note?: string }
  | WriteRateLimited;

const createdSchema = z.object({
  data: z.object({
    id: z.string(),
    attributes: z.object({ api_slug: z.string().nullable().catch(null) }),
  }),
});

const apiErrorsSchema = z.object({
  details: z.object({
    errors: z.array(z.object({ detail: z.string().optional() }).passthrough()),
  }),
});

/** Rails's reasons from an SDK error's JSON:API body, e.g. "Api slug has already been taken". */
function apiErrorDetail(error: unknown): string | undefined {
  const parsed = apiErrorsSchema.safeParse(error);
  if (!parsed.success) return undefined;
  const details = parsed.data.details.errors.flatMap((item) =>
    item.detail ? [item.detail] : [],
  );
  return details.length ? details.join('; ') : undefined;
}

export async function executeCreateCustomFieldDefinition(
  args: CreateCustomFieldDefinitionArgs,
  client: Terminal49Client,
  context: ToolContext,
): Promise<CreateCustomFieldDefinitionResult> {
  const {
    entity_type,
    display_name,
    data_type,
    options,
    description,
    ...rest
  } = createCustomFieldDefinitionInputSchema.parse(args);
  const api_slug = rest.api_slug
    ? rest.api_slug.replace(/[^a-zA-Z0-9_]/g, '')
    : apiSlugFor(display_name);
  if (!api_slug) {
    return {
      status: 'not_created',
      message: rest.api_slug
        ? 'api_slug needs at least one letter, digit or underscore.'
        : 'Cannot make an api_slug from that name; pass api_slug (letters, digits and underscores).',
    };
  }
  const wantsOptions = OPTION_DATA_TYPES.has(data_type);
  if (wantsOptions && options.length === 0) {
    return {
      status: 'not_created',
      message: `A ${data_type} field needs at least one option.`,
    };
  }
  if (!wantsOptions && options.length > 0) {
    return {
      status: 'not_created',
      message: 'Options apply only to enum and enum_multi fields.',
    };
  }

  const optionValues = options.map(optionValueFor);
  const blank = options.filter((_, i) => !optionValues[i]);
  if (blank.length) {
    return {
      status: 'not_created',
      message: `Each option needs a letter or digit: ${blank.map((l) => `"${l}"`).join(', ')}.`,
    };
  }
  const clashing = options.filter(
    (_, i) => optionValues.indexOf(optionValues[i] as string) !== i,
  );
  if (clashing.length) {
    return {
      status: 'not_created',
      message: `Options must differ in their letters, digits, spaces, - and _: ${clashing.map((l) => `"${l}"`).join(', ')} repeat an earlier option.`,
    };
  }

  return runWrite(
    context,
    {
      tool: 'create_custom_field_definition',
      entityType: 'custom_field_definition',
      entityId: undefined,
    },
    async (): Promise<CreateCustomFieldDefinitionResult> => {
      let created: z.infer<typeof createdSchema>;
      try {
        created = createdSchema.parse(
          await client.customFieldDefinitions.create(
            {
              data: {
                type: 'custom_field_definition',
                attributes: {
                  entity_type: ENTITY_TYPES[entity_type],
                  api_slug,
                  display_name,
                  data_type,
                  ...(description ? { description } : {}),
                },
              },
            },
            { format: 'raw' },
          ),
        );
      } catch (error) {
        if (isFeatureNotEnabled(error)) {
          return {
            status: 'not_created',
            message: CUSTOM_FIELDS_FEATURE_NOTE,
            custom_fields_note: CUSTOM_FIELDS_FEATURE_NOTE,
          };
        }
        if (isNotAuthorized(error)) {
          return {
            status: 'not_created',
            message: CUSTOM_FIELDS_AUTH_NOTE,
            custom_fields_note: CUSTOM_FIELDS_AUTH_NOTE,
          };
        }
        if (httpStatus(error) === 422) {
          return {
            status: 'not_created',
            message: `Terminal49 refused the field: ${apiErrorDetail(error) ?? 'it is not valid'}.`,
          };
        }
        throw error;
      }

      const { id } = created.data;
      // One request at a time, in order, so positions follow the list.
      const saved: string[] = [];
      const failed: string[] = [];
      for (const [position, label] of options.entries()) {
        try {
          await client.customFieldOptions.create(id, {
            data: {
              type: 'custom_field_option',
              attributes: {
                label,
                value: optionValues[position],
                position,
              },
            },
          });
          saved.push(label);
        } catch {
          failed.push(label);
        }
      }
      return {
        status: 'created',
        message: failed.length
          ? `Created the field, but ${failed.length} option(s) could not be added.`
          : 'Created the field.',
        definition: {
          id,
          api_slug: created.data.attributes.api_slug,
          display_name,
          entity_type,
          data_type,
          options: saved,
        },
        ...(failed.length ? { options_failed: failed } : {}),
      };
    },
    (result) => ({
      outcome: auditOutcome(result),
      entityId: 'definition' in result ? result.definition.id : undefined,
    }),
  );
}
