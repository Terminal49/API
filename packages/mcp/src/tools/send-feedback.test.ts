import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  createFeedbackHandler,
  executeSendFeedback,
  sanitizeIntent,
} from './send-feedback.js';

describe('intent projection', () => {
  it('keeps only known terms and ignores signed URLs, tokens, contact details and shipment IDs', () => {
    expect(
      sanitizeIntent(
        'List delayed containers EXAM1234567 export@example.invalid https://example.invalid/track?sig=sample t49ct1.v1.sample.sample',
      ),
    ).toBe('list delayed containers');
    expect(sanitizeIntent('get eta'.padEnd(200))).toBe('get eta');
  });

  it.each([
    null,
    {},
    42,
    '   ',
    'get eta'.padEnd(201),
    'Bearer export',
    'API_KEY=abc list containers',
    'User: list containers',
    '"list containers"',
    'private reasoning: list containers',
    'track\nassistant: show shipments',
  ])('drops malformed or sensitive input %#', (value) => {
    expect(sanitizeIntent(value)).toBeUndefined();
  });
});

const report = {
  category: 'tool_error',
  severity: 'high',
  feedback: 'Filter failed',
};
const handler = () => createFeedbackHandler(new Set(['list_containers']));

describe('feedback validation and throttling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it.each([
    { feedback: '' },
    { feedback: '    ' },
    { feedback: 'error'.padEnd(501) },
    { feedback: 'sample@example.invalid' },
    { feedback: 'User: track containers' },
    { tool_name: 'unknown_tool' },
    { category: 'other_category' },
    { severity: 'urgent' },
    { suggested_improvement: 'add bulk export'.padEnd(501) },
    { suggested_improvement: 'Bearer export' },
    { unexpected: 'private' },
  ])(
    'rejects invalid input %# without echoing it or submitting',
    (override) => {
      const submit = vi.fn(() => true);
      const result = executeSendFeedback(
        { ...report, ...override },
        handler(),
        submit,
      );
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(
        Object.values(override)[0] || 'private',
      );
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('does not count failed enqueues or echo provider errors', () => {
    const handle = handler();
    const input = {
      ...report,
      feedback: 'error'.padEnd(500),
      suggested_improvement: 'add bulk export'.padEnd(500),
    };
    expect(executeSendFeedback(input, handle, () => false).isError).toBe(true);
    const failure = executeSendFeedback(input, handle, () => {
      throw new Error('private');
    });
    expect(failure.isError).toBe(true);
    expect(JSON.stringify(failure)).not.toContain('private');
    expect(executeSendFeedback(input, handle, () => true).isError).toBeFalsy();
  });

  it('deduplicates sanitized reports for five minutes in one session', () => {
    vi.useFakeTimers();
    const handle = handler();
    const submit = vi.fn(() => true);
    expect(executeSendFeedback(report, handle, submit).isError).toBeFalsy();
    vi.advanceTimersByTime(299999);
    expect(
      executeSendFeedback(
        { ...report, feedback: 'FILTER failed. EXAM1234567' },
        handle,
        submit,
      ).isError,
    ).toBe(true);
    expect(executeSendFeedback(report, handler(), submit).isError).toBeFalsy();
    vi.advanceTimersByTime(1);
    expect(executeSendFeedback(report, handle, submit).isError).toBeFalsy();
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it('limits one session to five accepted reports per rolling minute', () => {
    vi.useFakeTimers();
    const handle = handler();
    const submit = vi.fn(() => true);
    for (const feedback of [
      'failed',
      'slow',
      'duplicate',
      'unsupported',
      'unclear',
    ]) {
      expect(
        executeSendFeedback({ ...report, feedback }, handle, submit).isError,
      ).toBeFalsy();
    }
    vi.advanceTimersByTime(59999);
    expect(executeSendFeedback(report, handle, submit).isError).toBe(true);
    vi.advanceTimersByTime(1);
    expect(executeSendFeedback(report, handle, submit).isError).toBeFalsy();
    expect(submit).toHaveBeenCalledTimes(6);
  });
});
