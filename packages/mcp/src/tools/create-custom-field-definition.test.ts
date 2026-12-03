import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';
import { fakeApiClient } from '../test/fake-api.js';
import { auditEvents, writeContext } from '../test/write-context.js';
import {
  apiSlugFor,
  createCustomFieldDefinitionOutputSchema,
  executeCreateCustomFieldDefinition,
  optionValueFor,
} from './create-custom-field-definition.js';

const DEFINITION_ID = '3f1a2b3c-4d5e-4f6a-8b7c-9d0e1f2a3b4c';
const CREATE = 'POST /accounts/current/custom_field_definitions';
const OPTIONS = `POST /custom_field_definitions/${DEFINITION_ID}/options`;
const created = {
  status: 201,
  body: {
    data: {
      id: DEFINITION_ID,
      type: 'custom_field_definition',
      attributes: { api_slug: 'team_motto' },
    },
  },
};

describe('create_custom_field_definition', () => {
  let logged: string[];

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => {
      logged.push(line);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a container enum field, then its options in order', async () => {
    const { client, requests } = fakeApiClient({
      [CREATE]: created,
      [OPTIONS]: {
        status: 201,
        body: {
          data: { id: 'o', type: 'custom_field_option', attributes: {} },
        },
      },
    });

    const result = await executeCreateCustomFieldDefinition(
      {
        entity_type: 'container',
        display_name: 'Team Motto',
        data_type: 'enum',
        options: ['ALWAYS BE SHIPPING', 'NEVER LOSE TRACK'],
      },
      client,
      writeContext(client),
    );

    expect(result).toEqual({
      status: 'created',
      message: 'Created the field.',
      definition: {
        id: DEFINITION_ID,
        api_slug: 'team_motto',
        display_name: 'Team Motto',
        entity_type: 'container',
        data_type: 'enum',
        options: ['ALWAYS BE SHIPPING', 'NEVER LOSE TRACK'],
      },
    });
    expect(createCustomFieldDefinitionOutputSchema.parse(result)).toEqual(
      result,
    );
    const writes = requests.filter((request) => request.method === 'POST');
    expect(writes.map((request) => request.path)).toEqual([
      '/accounts/current/custom_field_definitions',
      `/custom_field_definitions/${DEFINITION_ID}/options`,
      `/custom_field_definitions/${DEFINITION_ID}/options`,
    ]);
    expect(writes[0]?.body).toEqual({
      data: {
        type: 'custom_field_definition',
        attributes: {
          entity_type: 'Cargo',
          api_slug: 'team_motto',
          display_name: 'Team Motto',
          data_type: 'enum',
        },
      },
    });
    expect(writes[2]?.body).toEqual({
      data: {
        type: 'custom_field_option',
        attributes: {
          label: 'NEVER LOSE TRACK',
          value: 'NEVER LOSE TRACK',
          position: 1,
        },
      },
    });
    expect(auditEvents(logged)).toEqual([
      expect.objectContaining({
        tool: 'create_custom_field_definition',
        tier: 'A',
        outcome: 'created',
        entity_type: 'custom_field_definition',
        entity_id: DEFINITION_ID,
      }),
    ]);
  });

  it('refuses options that do not fit the data type without calling the API', async () => {
    const { client, requests } = fakeApiClient({});
    const context = writeContext(client);

    await expect(
      executeCreateCustomFieldDefinition(
        { entity_type: 'shipment', display_name: 'X', data_type: 'enum' },
        client,
        context,
      ),
    ).resolves.toMatchObject({
      status: 'not_created',
      message: expect.stringMatching(/at least one option/),
    });
    await expect(
      executeCreateCustomFieldDefinition(
        {
          entity_type: 'shipment',
          display_name: 'X',
          data_type: 'number',
          options: ['a'],
        },
        client,
        context,
      ),
    ).resolves.toMatchObject({ status: 'not_created' });
    expect(requests).toEqual([]);
  });

  it('reports a field the API rejects, with its reason', async () => {
    const { client } = fakeApiClient({
      [CREATE]: {
        status: 422,
        body: {
          errors: [
            { status: '422', detail: 'Api slug has already been taken' },
          ],
        },
      },
    });

    const result = await executeCreateCustomFieldDefinition(
      { entity_type: 'shipment', display_name: 'PO', data_type: 'short_text' },
      client,
      writeContext(client),
    );

    expect(result).toMatchObject({
      status: 'not_created',
      message: 'Terminal49 refused the field: Api slug has already been taken.',
    });
    expect(createCustomFieldDefinitionOutputSchema.parse(result)).toEqual(
      result,
    );
  });

  it('keeps the field and names the options that failed', async () => {
    const { client } = fakeApiClient({
      [CREATE]: created,
      [OPTIONS]: (request) =>
        (request.body as { data: { attributes: { label: string } } }).data
          .attributes.label === 'B'
          ? { status: 422 }
          : {
              status: 201,
              body: {
                data: { id: 'o', type: 'custom_field_option', attributes: {} },
              },
            },
    });

    const result = await executeCreateCustomFieldDefinition(
      {
        entity_type: 'shipment',
        display_name: 'Pick',
        data_type: 'enum_multi',
        options: ['A', 'B'],
      },
      client,
      writeContext(client),
    );

    expect(result).toMatchObject({
      status: 'created',
      definition: { options: ['A'] },
      options_failed: ['B'],
    });
  });

  it('derives api_slug the way the dashboard form does', () => {
    expect(apiSlugFor('Team Motto')).toBe('team_motto');
    expect(apiSlugFor('  PO Number ')).toBe('po_number');
    expect(apiSlugFor('customerRef')).toBe('customer_ref');
    expect(apiSlugFor('Pick-up  Date')).toBe('pick_up_date');
    expect(apiSlugFor('PO # (Vendor)')).toBe('po__vendor');
    expect(apiSlugFor('税関')).toBe('');
  });

  it('derives option values the way the dashboard form does', () => {
    expect(optionValueFor('ALWAYS BE SHIPPING')).toBe('ALWAYS BE SHIPPING');
    expect(optionValueFor(' A/B test ')).toBe('AB test');
    expect(optionValueFor('in-transit_2')).toBe('in-transit_2');
    expect(optionValueFor('✅')).toBe('');
  });

  it('sends an api_slug the caller chose, kept to [a-zA-Z0-9_]', async () => {
    const { client, requests } = fakeApiClient({ [CREATE]: created });

    await executeCreateCustomFieldDefinition(
      {
        entity_type: 'shipment',
        display_name: 'Status',
        api_slug: 'ops-status!',
        data_type: 'short_text',
      },
      client,
      writeContext(client),
    );

    expect(requests[0]?.body).toMatchObject({
      data: { attributes: { api_slug: 'opsstatus', display_name: 'Status' } },
    });
  });

  it('refuses names, slugs and options Rails could not save, without calling the API', async () => {
    const { client, requests } = fakeApiClient({});
    const context = writeContext(client);
    const run = (
      args: Parameters<typeof executeCreateCustomFieldDefinition>[0],
    ) => executeCreateCustomFieldDefinition(args, client, context);

    await expect(
      run({
        entity_type: 'shipment',
        display_name: '税関',
        data_type: 'short_text',
      }),
    ).resolves.toMatchObject({
      status: 'not_created',
      message: expect.stringMatching(/pass api_slug/),
    });
    await expect(
      run({
        entity_type: 'shipment',
        display_name: 'Ok',
        api_slug: '!!',
        data_type: 'short_text',
      }),
    ).resolves.toMatchObject({ status: 'not_created' });
    await expect(
      run({
        entity_type: 'shipment',
        display_name: 'Mood',
        data_type: 'enum',
        options: ['Good', '✅'],
      }),
    ).resolves.toMatchObject({
      status: 'not_created',
      message: expect.stringContaining('"✅"'),
    });
    await expect(
      run({
        entity_type: 'shipment',
        display_name: 'Split',
        data_type: 'enum_multi',
        options: ['AB', 'A/B', 'C'],
      }),
    ).resolves.toMatchObject({
      status: 'not_created',
      message: expect.stringContaining('"A/B"'),
    });
    expect(requests).toEqual([]);
  });
});
