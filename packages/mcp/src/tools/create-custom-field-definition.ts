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

function apiErrorDetail(error: unknown): string | undefined {
  const body = (error as { body?: { errors?: { detail?: unknown }[] } })?.body;
  const detail = body?.errors?.find((item) => typeof item.detail === 'string')
    ?.detail as string | undefined;
  return detail;
}

export async function executeCreateCustomFieldDefinition(
  args: CreateCustomFieldDefinitionArgs,
  client: Terminal49Client,
  context: ToolContext,
): Promise<CreateCustomFieldDefinitionResult> {
  const { entity_type, display_name, data_type, options, description } =
    createCustomFieldDefinitionInputSchema.parse(args);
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
              attributes: { label, position },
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
