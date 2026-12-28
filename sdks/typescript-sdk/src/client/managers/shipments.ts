import type { ShipmentListFilters } from '../../generated/list-filters.js';
import { serializeListQuery } from '../filter-validation.js';
import type { paths } from '../../generated/terminal49.js';
import type { CustomFieldValue, Shipment } from '../../types/models.js';
import type {
  CallOptions,
  IncludeParam,
  ListOptions,
  ShipmentInclude,
} from '../../types/options.js';
import { mapCustomFields, mapShipment, mapShipmentList } from '../mappers.js';
import {
  applyTypedPagination,
  buildShipmentListQuery,
  detailQuery,
  normalizeIncludeWithDefault,
} from '../query.js';
import { callerPayload, type JsonBody } from '../spec.js';
import { BaseManager } from './base.js';

/** Writable shipment attributes. Each list replaces the existing one. */
export type ShipmentUpdateAttributes = NonNullable<
  JsonBody<paths['/shipments/{id}']['patch']>['data']
>['attributes'];
type PartyRoleData = JsonBody<
  paths['/shipments/{shipment_id}/party_roles']['post']
>['data'];

/** Parameters for `addPartyRole`; `role` is limited to what the spec accepts on this route. */
export interface ShipmentAddPartyRoleParams {
  role: PartyRoleData['attributes']['role'];
  partyId: PartyRoleData['relationships']['party']['data']['id'];
}

const DEFAULT_SHIPMENT_INCLUDES = [
  'containers',
  'pod_terminal',
  'port_of_lading',
  'port_of_discharge',
  'destination',
  'destination_terminal',
] as const satisfies readonly ShipmentInclude[];

const SHIPMENT_INCLUDES_WITHOUT_CONTAINERS = [
  'pod_terminal',
  'port_of_lading',
  'port_of_discharge',
  'destination',
  'destination_terminal',
] as const satisfies readonly ShipmentInclude[];

export class ShipmentManager extends BaseManager {
  /** Set `includeHolds: true` with `format: 'raw'` to include hold reports for the requested containers. */
  async get(
    id: string,
    includeContainers = true,
    options?: CallOptions & {
      include?: IncludeParam<ShipmentInclude>;
      includeHolds?: boolean;
    },
  ): Promise<any> {
    const includesStr = normalizeIncludeWithDefault(
      options?.include,
      includeContainers
        ? DEFAULT_SHIPMENT_INCLUDES
        : SHIPMENT_INCLUDES_WITHOUT_CONTAINERS,
    );

    const raw = await this.transport.execute(() =>
      this.transport.client.GET('/shipments/{id}', {
        params: {
          path: { id },
          query: detailQuery(includesStr, options?.includeHolds, 'shipment'),
        },
      }),
    );
    return this.formatResult(raw, options?.format, mapShipment);
  }

  async customFields(id: string, options?: CallOptions): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.GET('/shipments/{shipment_id}/custom_fields', {
        params: { path: { shipment_id: id }, query: { include: 'definition' } },
      }),
    );
    return this.formatResult(raw, options?.format, mapCustomFields);
  }

  /** Pass an AbortSignal in `options.signal` to cancel the page request, including retry waits. */
  async list(
    filters: ShipmentListFilters = {},
    options?: ListOptions & { signal?: AbortSignal },
  ): Promise<any> {
    const defaultInclude =
      filters?.includeContainers === false
        ? SHIPMENT_INCLUDES_WITHOUT_CONTAINERS
        : DEFAULT_SHIPMENT_INCLUDES;
    const { query, unsupportedFilters } = buildShipmentListQuery(
      filters,
      defaultInclude,
    );
    applyTypedPagination(query, options);

    const raw = await this.transport.execute(() =>
      this.transport.client.GET('/shipments', {
        signal: options?.signal,
        params: { query },
        querySerializer: serializeListQuery,
      }),
    );
    return this.formatResult(raw, options?.format, (doc) => ({
      ...this.mapListResult(doc, mapShipmentList),
      unsupportedFilters,
    }));
  }

  iterate(
    filters: Parameters<ShipmentManager['list']>[0] = {},
    options?: Omit<ListOptions, 'page'>,
  ): AsyncGenerator<Shipment, void, unknown> {
    return this.createIterator<Shipment>(
      (pageOpts) =>
        this.list(filters, { ...options, ...pageOpts, format: 'mapped' }),
      options,
    );
  }

  async update(
    id: string,
    attrs: ShipmentUpdateAttributes,
    options?: CallOptions,
  ): Promise<any> {
    const payload = {
      data: {
        type: 'shipment' as const,
        id,
        attributes: attrs,
      },
    };

    const raw = await this.transport.execute(() =>
      this.transport.client.PATCH('/shipments/{id}', {
        params: { path: { id } },
        body: payload,
      }),
    );

    return this.formatResult(raw, options?.format, mapShipment);
  }

  async stopTracking(id: string, options?: CallOptions): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.PATCH('/shipments/{id}/stop_tracking', {
        params: { path: { id } },
      }),
    );
    return this.formatResult(raw, options?.format, mapShipment);
  }

  async resumeTracking(id: string, options?: CallOptions): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.PATCH('/shipments/{id}/resume_tracking', {
        params: { path: { id } },
      }),
    );
    return this.formatResult(raw, options?.format, mapShipment);
  }

  /** Create a custom field value on a shipment. */
  async setCustomField(
    id: string,
    apiSlug: string,
    value: unknown,
    options?: CallOptions,
  ): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.POST('/shipments/{shipment_id}/custom_fields', {
        params: { path: { shipment_id: id } },
        body: {
          data: {
            type: 'custom_field',
            attributes: {
              api_slug: apiSlug,
              value: callerPayload<CustomFieldValue>(value),
            },
          },
        },
      }),
    );
    return this.formatResult(raw, options?.format);
  }

  /** Update an existing custom field value on a shipment. */
  async updateCustomField(
    id: string,
    apiSlug: string,
    value: CustomFieldValue,
    options?: CallOptions,
  ): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.PATCH(
        '/shipments/{shipment_id}/custom_fields/{api_slug}',
        {
          params: { path: { shipment_id: id, api_slug: apiSlug } },
          body: { data: { type: 'custom_field', attributes: { value } } },
        },
      ),
    );
    return this.formatResult(raw, options?.format);
  }

  /** Remove a custom field value from a shipment. */
  async deleteCustomField(
    id: string,
    apiSlug: string,
    options?: CallOptions,
  ): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.DELETE(
        '/shipments/{shipment_id}/custom_fields/{api_slug}',
        {
          params: { path: { shipment_id: id, api_slug: apiSlug } },
        },
      ),
    );
    return this.formatResult(raw, options?.format);
  }

  /** List the party roles assigned to a shipment. */
  async partyRoles(id: string, options?: CallOptions): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.GET('/shipments/{shipment_id}/party_roles', {
        params: { path: { shipment_id: id } },
      }),
    );
    return this.formatResult(raw, options?.format);
  }

  /** Assign a party to a shipment in the given role. */
  async addPartyRole(
    id: string,
    { role, partyId }: ShipmentAddPartyRoleParams,
    options?: CallOptions,
  ): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.POST('/shipments/{shipment_id}/party_roles', {
        params: { path: { shipment_id: id } },
        body: {
          data: {
            type: 'party_role',
            attributes: { role },
            relationships: { party: { data: { type: 'party', id: partyId } } },
          },
        },
      }),
    );
    return this.formatResult(raw, options?.format);
  }

  /** Remove a party role assignment from a shipment. */
  async removePartyRole(
    id: string,
    partyRoleId: string,
    options?: CallOptions,
  ): Promise<any> {
    const raw = await this.transport.execute(() =>
      this.transport.client.DELETE(
        '/shipments/{shipment_id}/party_roles/{id}',
        {
          params: { path: { shipment_id: id, id: partyRoleId } },
        },
      ),
    );
    return this.formatResult(raw, options?.format);
  }
}
