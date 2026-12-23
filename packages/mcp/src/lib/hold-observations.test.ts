import { describe, expect, it, vi } from 'vite-plus/test';
import type { Terminal49Client } from '@terminal49/sdk';
import { executeListContainers } from '../tools/list-containers.js';
import { bothFormats } from '../test/both-formats.js';
import { indexHoldReports } from './hold-observations.js';

const RECORDED = '2025-01-03T08:00:00Z';

const carrier = (hold_type: string, state: string, bill = 'bill-1') => ({
  type: 'bill_of_lading_hold',
  id: `${bill}-${hold_type}`,
  attributes: {
    hold_type,
    state,
    sources:
      state === 'unknown'
        ? []
        : [{ source: 'shipping_line', state, recorded_at: RECORDED }],
  },
  relationships: {
    bill_of_lading: { data: { type: 'bill_of_lading', id: bill } },
  },
});

const terminal = (hold_type: string, state: string, id = 'pod') => ({
  type: 'container_hold',
  id: `${id}-${hold_type}`,
  attributes: {
    hold_type,
    state,
    sources: [
      { source: 'terminal', state, recorded_at: RECORDED, detail: 'AS TOLD' },
    ],
  },
  relationships: { terminal: { data: { type: 'terminal', id } } },
});

type Hold = ReturnType<typeof carrier> | ReturnType<typeof terminal>;

const relationships = (holds: Hold[]) => {
  const refs = (type: string) => ({
    data: holds
      .filter((hold) => hold.type === type)
      .map(({ id }) => ({ type, id })),
  });
  return {
    general_holds: refs('bill_of_lading_hold'),
    container_holds: refs('container_hold'),
    pod_terminal: { data: { type: 'terminal', id: 'pod' } },
  };
};

const release = (...holds: Hold[]) =>
  indexHoldReports(holds)(relationships(holds)).shipping_line_release;

describe('shipping_line_release', () => {
  it('reports a release only the shipping line has published', () => {
    expect(
      release(carrier('line', 'cleared'), carrier('freight', 'unknown')),
    ).toEqual({
      state: 'released',
      reports: [
        { source: 'shipping_line', state: 'cleared', recorded_at: RECORDED },
      ],
    });
  });

  it('reports a release only the terminal has published', () => {
    expect(
      release(carrier('line', 'unknown'), terminal('line', 'cleared')),
    ).toEqual({
      state: 'released',
      reports: [
        {
          source: 'terminal',
          state: 'cleared',
          recorded_at: RECORDED,
          detail: 'AS TOLD',
        },
      ],
    });
  });

  it('does not read settled freight charges as a release', () => {
    expect(
      release(
        carrier('freight', 'cleared'),
        carrier('line', 'held'),
        terminal('line', 'held'),
      ).state,
    ).toBe('held');
    expect(release(carrier('freight', 'cleared')).state).toBe('unknown');
  });

  it('lets the POD terminal decide and keeps both reports when they differ', () => {
    const result = release(
      carrier('line', 'cleared'),
      terminal('line', 'held'),
    );
    expect(result.state).toBe('held');
    expect(result.reports.map(({ source, state }) => [source, state])).toEqual([
      ['shipping_line', 'cleared'],
      ['terminal', 'held'],
    ]);
  });

  it('ignores another facility and needs every bill released', () => {
    expect(
      release(carrier('line', 'cleared'), terminal('line', 'held', 'ramp'))
        .state,
    ).toBe('released');
    expect(
      release(carrier('line', 'cleared'), carrier('line', 'held', 'bill-2'))
        .state,
    ).toBe('held');
  });

  it('is unknown when nobody has reported', () => {
    expect(release()).toEqual({ state: 'unknown', reports: [] });
  });
});

describe('list_containers', () => {
  it.each(['compact', 'full'] as const)(
    'gives each %s row its own release',
    async (view) => {
      const released = carrier('line', 'cleared');
      const held = carrier('line', 'held', 'bill-2');
      const document = {
        data: [
          { id: 'c1', relationships: relationships([released]) },
          { id: 'c2', relationships: relationships([held]) },
        ],
        included: [released, held],
      };
      const list = vi
        .fn()
        .mockResolvedValue(
          bothFormats({ items: [{ id: 'c1' }, { id: 'c2' }] }, document),
        );
      const result = await executeListContainers(
        { view },
        // SAFETY: executeListContainers only calls containers.list.
        { containers: { list } } as unknown as Terminal49Client,
      );
      expect(
        result.items.map((row: any) => [
          row.id,
          row.shipping_line_release.state,
        ]),
      ).toEqual([
        ['c1', 'released'],
        ['c2', 'held'],
      ]);
    },
  );
});
