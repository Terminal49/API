import { describe, expect, it } from 'vite-plus/test';
import { evaluateDemurrageUrgency } from './demurrage.js';

const NOW = new Date('2026-02-10T00:00:00Z');

describe('evaluateDemurrageUrgency', () => {
  it('surfaces real fees with currency and never fabricates a per-day estimate', () => {
    const result = evaluateDemurrageUrgency(
      {
        fees_at_pod_terminal: [
          { type: 'demurrage', amount: 320, currency_code: 'USD' },
          { type: 'exam', amount: 75, currency_code: 'USD' },
        ],
        terminal_checked_at: '2026-02-09T00:00:00Z',
      },
      NOW,
    );

    expect(result.fees).toEqual([
      { type: 'demurrage', amount: 320, currency_code: 'USD' },
      { type: 'exam', amount: 75, currency_code: 'USD' },
    ]);
    expect(result.total_amount).toBe(395);
    expect(result.currency_code).toBe('USD');
    // No invented "~$75-150/day" guidance anywhere in the output.
    expect(JSON.stringify(result)).not.toMatch(/\/day/);
    expect(JSON.stringify(result)).not.toMatch(/75-150/);
  });

  it('uses a terminal total when there are no priced line items', () => {
    const result = evaluateDemurrageUrgency(
      {
        fees_at_pod_terminal: [
          { type: 'total', amount: 95, currency_code: 'CAD' },
        ],
      },
      NOW,
    );

    expect(result.total_amount).toBe(95);
    expect(result.currency_code).toBe('CAD');
  });

  it('keeps a reported total when the item has no amount', () => {
    const result = evaluateDemurrageUrgency(
      {
        fees_at_pod_terminal: [
          { type: 'exam', currency_code: 'USD' },
          { type: 'total', amount: 60, currency_code: 'USD' },
        ],
      },
      NOW,
    );

    expect(result.total_amount).toBe(60);
  });

  it('sums line items even when a separate total differs', () => {
    const result = evaluateDemurrageUrgency(
      {
        fees_at_pod_terminal: [
          { type: 'total', amount: 100, currency_code: 'USD' },
          { type: 'exam', amount: 80, currency_code: 'USD' },
          { type: 'other', amount: 10, currency_code: 'USD' },
        ],
      },
      NOW,
    );

    expect(result.total_amount).toBe(90);
  });

  it('flags overdue urgency when LFD is in the past and data is fresh', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-05T00:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
      },
      NOW,
    );

    expect(result.urgency).toBe('overdue');
    expect(result.days_until_lfd).toBe(-5);
    expect(result.urgency_suppressed).toBe(false);
  });

  it('flags imminent urgency when LFD is within 3 days and data is fresh', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-12T00:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
      },
      NOW,
    );

    expect(result.urgency).toBe('imminent');
    expect(result.days_until_lfd).toBe(2);
  });

  it('suppresses urgency when terminal data is stale', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-05T00:00:00Z',
        // Last checked 20 days before now -> stale (default threshold 7d).
        terminal_checked_at: '2026-01-21T00:00:00Z',
      },
      NOW,
    );

    expect(result.urgency).toBe('unknown');
    expect(result.urgency_suppressed).toBe(true);
    expect(result.suppression_reason).toContain('stale');
  });

  it('suppresses urgency when tracking is stopped/closed', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-05T00:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
        tracking_stopped: true,
      },
      NOW,
    );

    expect(result.urgency).toBe('unknown');
    expect(result.urgency_suppressed).toBe(true);
    expect(result.suppression_reason).toContain('tracking');
  });

  it('reports a missing terminal refresh timestamp', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-05T00:00:00Z',
        terminal_checked_at: null,
      },
      NOW,
    );

    expect(result.suppression_reason).toBe(
      'terminal refresh timestamp is missing',
    );

    expect(result.urgency).toBe('unknown');
    expect(result.urgency_suppressed).toBe(true);
  });

  it('reports no urgency (none) when LFD is comfortably in the future', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-03-01T00:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
      },
      NOW,
    );

    expect(result.urgency).toBe('none');
    expect(result.urgency_suppressed).toBe(false);
  });

  it('classifies urgency from the supplied terminal-local day count', () => {
    // pickup_lfd would round to 4 UTC days (none), but the terminal-local
    // count is 3 -> urgency must follow the local count and read "imminent".
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-13T12:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
        days_until_lfd: 3,
      },
      NOW,
    );

    expect(result.days_until_lfd).toBe(3);
    expect(result.urgency).toBe('imminent');
    expect(result.urgency_suppressed).toBe(false);
  });

  it('treats an explicit null day count as "no LFD" (urgency unknown)', () => {
    const result = evaluateDemurrageUrgency(
      {
        pickup_lfd: '2026-02-12T00:00:00Z',
        terminal_checked_at: '2026-02-09T00:00:00Z',
        days_until_lfd: null,
      },
      NOW,
    );

    expect(result.days_until_lfd).toBeNull();
    expect(result.urgency).toBe('unknown');
  });

  const pastDeadline = {
    pickup_lfd: '2026-02-08T00:00:00Z',
    terminal_checked_at: '2026-02-09T00:00:00Z',
    fees_at_pod_terminal: [{ amount: 90, currency_code: 'USD' }],
  };

  it('retains charges and dates after pickup', () => {
    for (const current_status of ['picked_up', 'delivered', 'empty_returned']) {
      const result = evaluateDemurrageUrgency(
        { ...pastDeadline, current_status },
        NOW,
      );
      expect(result.urgency).toBe('unknown');
      expect(result.urgency_suppressed).toBe(true);
      expect(result.days_until_lfd).toBe(-2);
      expect(result.total_amount).toBe(90);
      expect(result.fees).toEqual(pastDeadline.fees_at_pod_terminal);
    }
  });

  for (const line of [null, pastDeadline.pickup_lfd]) {
    const source = line ? 'matching line and terminal dates' : 'terminal only';
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      pod_rail_departed_at: '2026-02-07T18:00:00Z',
      import_deadlines: {
        pickup_lfd_terminal: pastDeadline.pickup_lfd,
        pickup_lfd_line: line,
        pickup_lfd_rail: null,
        pickup_lfd_line_ind: null,
      },
    };

    it(`keeps urgency for an active port hold on rail (${source})`, () => {
      const result = evaluateDemurrageUrgency(
        {
          ...rail,
          holds_at_pod_terminal: [{ status: 'released' }, { status: 'hold' }],
        },
        NOW,
      );
      expect(result.urgency).toBe('overdue');
      expect(result.urgency_suppressed).toBe(false);
      expect(result.total_amount).toBe(90);
    });

    it(`suppresses the old port deadline without an active hold (${source})`, () => {
      for (const holds of [
        [],
        [{ status: 'pending' }],
        [{ status: 'released' }],
      ]) {
        const result = evaluateDemurrageUrgency(
          { ...rail, holds_at_pod_terminal: holds },
          NOW,
        );
        expect(result.urgency_suppressed).toBe(true);
        expect(result.total_amount).toBe(90);
      }
    });
  }

  it('keeps competing dates when rail departure is unconfirmed', () => {
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      import_deadlines: { pickup_lfd_terminal: pastDeadline.pickup_lfd },
    };
    expect(evaluateDemurrageUrgency(rail, NOW).urgency_suppressed).toBe(true);
    for (const date of ['2026-02-08', '2026-02-08T00:00:00+00:00']) {
      const result = evaluateDemurrageUrgency(
        {
          ...rail,
          pod_timezone: 'UTC',
          import_deadlines: { pickup_lfd_terminal: date },
        },
        NOW,
      );
      expect(result.urgency_suppressed).toBe(true);
    }
    for (const alternative of [
      { pickup_lfd_terminal: '2026-02-07' },
      { pickup_lfd_rail: pastDeadline.pickup_lfd },
      { pickup_lfd_line: pastDeadline.pickup_lfd },
      { pickup_lfd_terminal: null },
    ]) {
      const result = evaluateDemurrageUrgency(
        {
          ...rail,
          import_deadlines: { ...rail.import_deadlines, ...alternative },
        },
        NOW,
      );
      expect(result.urgency).toBe('overdue');
    }
    const blocked = { ...rail, current_status: 'not_available' };
    expect(evaluateDemurrageUrgency(blocked, NOW).urgency).toBe('overdue');
  });

  it('recognizes matching port dates after rail departure with no inland deadline', () => {
    const deadlines = {
      pickup_lfd_terminal: pastDeadline.pickup_lfd,
      pickup_lfd_line: '2026-02-08',
      pickup_lfd_rail: null,
      pickup_lfd_line_ind: null,
    };
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      pod_rail_departed_at: '2026-02-07T18:00:00Z',
      import_deadlines: deadlines,
      pod_timezone: 'UTC',
    };
    const result = evaluateDemurrageUrgency(rail, NOW);
    expect(result.urgency_suppressed).toBe(true);
    expect(result.urgency).toBe('unknown');
    expect(result.total_amount).toBe(90);
    expect(result.days_until_lfd).toBe(-2);

    for (const departure of [null, 'invalid', '2026-02-11T00:00:00Z']) {
      const pending = { ...rail, pod_rail_departed_at: departure };
      expect(evaluateDemurrageUrgency(pending, NOW).urgency).toBe('overdue');
    }
    for (const other of [
      { pickup_lfd_line: '2026-02-09' },
      { pickup_lfd_line_ind: undefined },
      { pickup_lfd_line_ind: '2026-02-08' },
      { pickup_lfd_rail: '2026-02-08' },
      { ind: { unified: { current_value: '2026-02-08' } } },
      { pickup_lfd_line: null, pickup_lfd_line_ind: '2026-02-08' },
    ]) {
      const active = { ...rail, import_deadlines: { ...deadlines, ...other } };
      expect(evaluateDemurrageUrgency(active, NOW).urgency).toBe('overdue');
    }
  });

  it('handles the public deadline fields without an inland line extension', () => {
    const deadlines = {
      pickup_lfd_terminal: pastDeadline.pickup_lfd,
      pickup_lfd_line: pastDeadline.pickup_lfd,
      pickup_lfd_rail: null,
    };
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      pod_rail_departed_at: '2026-02-07T18:00:00Z',
      holds_at_pod_terminal: [],
      import_deadlines: deadlines,
    };
    expect(evaluateDemurrageUrgency(rail, NOW).urgency_suppressed).toBe(true);

    for (const change of [
      { holds_at_pod_terminal: [{ status: 'hold' }] },
      { holds_at_pod_terminal: null },
      { pod_rail_departed_at: null },
      { import_deadlines: { ...deadlines, pickup_lfd_rail: undefined } },
      { import_deadlines: { ...deadlines, pickup_lfd_rail: '2026-02-08' } },
      { import_deadlines: { ...deadlines, pickup_lfd_line_ind: '2026-02-08' } },
    ]) {
      const result = evaluateDemurrageUrgency({ ...rail, ...change }, NOW);
      expect(result.urgency).toBe('overdue');
    }
  });

  it('compares date-only deadlines in the port calendar in either direction', () => {
    const midnightUtc = pastDeadline.pickup_lfd;
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      pod_timezone: 'America/Los_Angeles',
      pod_rail_departed_at: '2026-02-07T18:00:00Z',
      holds_at_pod_terminal: [],
    };
    for (const day of ['2026-02-08', '2026-02-07']) {
      for (const [pickup, terminal, line] of [
        [midnightUtc, day, midnightUtc],
        [midnightUtc, midnightUtc, day],
        [day, midnightUtc, day],
        [day, day, midnightUtc],
        [midnightUtc, day, null],
      ]) {
        const attrs = {
          ...rail,
          pickup_lfd: pickup,
          import_deadlines: {
            pickup_lfd_terminal: terminal,
            pickup_lfd_line: line,
            pickup_lfd_rail: null,
          },
        };
        const result = evaluateDemurrageUrgency(attrs, NOW);
        expect(result.urgency_suppressed).toBe(day === '2026-02-07');
        for (const pod_timezone of [null, 'Invalid/Zone']) {
          const unknown = evaluateDemurrageUrgency(
            { ...attrs, pod_timezone },
            NOW,
          );
          expect(unknown.urgency_suppressed).toBe(false);
        }
      }
    }
  });

  it('recognizes the same local pickup day only after a confirmed transfer', () => {
    const rail = {
      ...pastDeadline,
      current_status: 'on_rail',
      pod_timezone: 'America/Los_Angeles',
      pod_rail_departed_at: '2026-02-07T20:00:00Z',
      holds_at_pod_terminal: [],
      pickup_lfd: '2026-02-08T08:00:00Z',
      import_deadlines: {
        pickup_lfd_terminal: '2026-02-09T07:59:59Z',
        pickup_lfd_line: '2026-02-08T08:00:00Z',
        pickup_lfd_rail: null,
        pickup_lfd_line_ind: null,
      },
    };
    const result = evaluateDemurrageUrgency(rail, NOW);
    expect(result.urgency_suppressed).toBe(true);
    expect(result.total_amount).toBe(90);

    for (const change of [
      { pickup_lfd: '2026-02-08T08:00:01Z' },
      { pod_timezone: null },
      { pod_timezone: 'Invalid/Zone' },
      { pod_timezone: 'UTC' },
      { pod_rail_departed_at: null },
      { holds_at_pod_terminal: null },
      { holds_at_pod_terminal: [{ status: 'hold' }] },
    ]) {
      const active = evaluateDemurrageUrgency({ ...rail, ...change }, NOW);
      expect(active.urgency).toBe('overdue');
    }
    for (const change of [
      { pickup_lfd_terminal: 'invalid' },
      { pickup_lfd_terminal: '2026-02-09T08:00:00Z' },
      { pickup_lfd_rail: '2026-02-08' },
      { pickup_lfd_line_ind: '2026-02-08' },
      { pickup_lfd_line: null },
    ]) {
      const active = {
        ...rail,
        import_deadlines: { ...rail.import_deadlines, ...change },
      };
      expect(evaluateDemurrageUrgency(active, NOW).urgency).toBe('overdue');
    }
  });

  it('preserves null fees as null rather than coercing to an empty array', () => {
    const result = evaluateDemurrageUrgency(
      {
        fees_at_pod_terminal: null,
        terminal_checked_at: '2026-02-09T00:00:00Z',
      },
      NOW,
    );

    expect(result.fees).toBeNull();
    expect(result.total_amount).toBeNull();
  });
});
