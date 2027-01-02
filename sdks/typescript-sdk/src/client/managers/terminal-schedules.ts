import type { operations } from '../../generated/terminal49.js';
import { BaseManager } from './base.js';

type ScheduleQuery =
  operations['list-terminal-schedules']['parameters']['query'];

/** Read terminal vessel visits, including published gate dates and cutoffs. */
export class TerminalScheduleManager extends BaseManager {
  /** Find terminals with current schedules, optionally by port UN/LOCODE. */
  async terminals(port?: string) {
    return this.transport.execute(() =>
      this.transport.client.GET('/terminal_schedules/terminals', {
        params: { query: { port } },
      }),
    );
  }

  /** List visits at one terminal. Pass meta.next_page to get the next 25 visits. */
  async list(query: ScheduleQuery) {
    return this.transport.execute(() =>
      this.transport.client.GET('/terminal_schedules', { params: { query } }),
    );
  }
}
