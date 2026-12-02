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
  createCustomFieldDefinitionOutputSchema,
  executeCreateCustomFieldDefinition,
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
          display_name: 'Team Motto',
          data_type: 'enum',
        },
      },
    });
    expect(writes[2]?.body).toEqual({
      data: {
        type: 'custom_field_option',
        attributes: { label: 'NEVER LOSE TRACK', position: 1 },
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
            { status: '422', detail: 'Display name has already been taken' },
          ],
        },
      },
    });

    const result = await executeCreateCustomFieldDefinition(
      { entity_type: 'shipment', display_name: 'PO', data_type: 'short_text' },
      client,
      writeContext(client),
    );

    expect(result).toMatchObject({ status: 'not_created' });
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
});
