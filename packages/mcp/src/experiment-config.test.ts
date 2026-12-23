import { describe, expect, it, vi } from 'vite-plus/test';
import { experimentConfig } from './experiment-config.js';
import { isPostHogInitialized } from './posthog.js';
vi.mock('./posthog.js', () => ({ isPostHogInitialized: vi.fn(() => true) }));

const direct = { T49_MCP_OBSERVABILITY: 'direct' };
const stdio = { transport: 'stdio', credentialHash: '0'.repeat(64) } as const;
const hosted = {
  ...stdio,
  transport: 'http',
  credentialType: 'api_key',
  authSource: 'authorization',
} as const;
const registered = (client: string) => ({
  T49_MCP_DIRECT_INSTALLATIONS: JSON.stringify({
    [hosted.credentialHash]: client,
  }),
});
const cursor = { name: 'Cursor', version: '1.2.3' };

describe('direct installation rollout', () => {
  it('keeps existing users, shared credentials and directory OAuth out', () => {
    expect(experimentConfig({}, stdio)).toBeUndefined();
    expect(experimentConfig(direct, hosted)).toBeUndefined();
    expect(
      experimentConfig(registered('cursor'), {
        ...hosted,
        credentialHash: '1'.repeat(64),
      }),
    ).toBeUndefined();
    expect(
      experimentConfig(registered('cursor'), {
        ...hosted,
        authSource: 'workos_mcp',
        credentialType: 'user',
      }),
    ).toBeUndefined();
    expect(
      experimentConfig(registered('cursor'), {
        ...hosted,
        authSource: 'environment',
        credentialType: 'shared_token',
      }),
    ).toBeUndefined();
    expect(
      experimentConfig(registered('cursor'), {
        ...hosted,
        credentialType: 'agent',
      }),
    ).toBeUndefined();
    expect(
      experimentConfig({ T49_MCP_DIRECT_INSTALLATIONS: '{' }, hosted),
    ).toBeUndefined();
    expect(experimentConfig(registered('*'), hosted)).toBeUndefined();
    vi.mocked(isPostHogInitialized).mockReturnValueOnce(false);
    expect(experimentConfig(direct, stdio)).toBeUndefined();
  });
  it.each([
    'ChatGPT',
    'openai-mcp',
    'openai-mcp (Codex)',
    'Anthropic/ClaudeAI',
    'claude',
    'claude-ai',
    'claude-desktop',
    'Claude-Code-directory',
    'Cowork',
  ])('blocks directory identity %s', (name) => {
    expect(experimentConfig(direct, stdio)?.client({ name })).toBeUndefined();
    expect(
      experimentConfig(registered('custom'), hosted)?.client({ name }),
    ).toBeUndefined();
  });
  it.each([
    ['cursor', 'Cursor'],
    ['windsurf', 'Windsurf'],
    ['codex', 'codex-mcp-client'],
    ['claude-code', 'Claude Code'],
    ['cline', 'cline'],
    ['zed', 'zed'],
  ])('recognizes %s only in a trusted distribution', (client, name) => {
    const config = experimentConfig(direct, stdio)!;
    expect(config.client({ name, version: '1.2.3' })).toMatchObject({
      client,
      client_version: '1.2.3',
      collectIntent: true,
    });
    expect(
      config.client({ name, version: '1.2.3-secret' })?.client_version,
    ).toBe('unknown');
  });
  it('limits unverified clients to feedback and accepts a verified custom client', () => {
    const config = experimentConfig(direct, stdio)!;
    expect(config.feedback).toBe(true);
    expect(config.client({ name: 'private' })).toMatchObject({
      client: 'unknown',
      tracing: false,
      collectIntent: false,
    });
    expect(
      experimentConfig(registered('unknown'), hosted)?.client(cursor)
        ?.collectIntent,
    ).toBe(false);
    expect(
      experimentConfig(registered('custom'), hosted)?.client({
        name: 'private',
      }),
    ).toMatchObject({ client: 'custom', collectIntent: true });
    expect(
      experimentConfig(registered('cursor'), hosted)?.client({ name: 'zed' }),
    ).toBeUndefined();
  });
  it('uses the same 10% of credential hashes across sessions by default', () => {
    const buckets = Array.from({ length: 100 }, (_, n) =>
      Math.floor(((n + 0.5) * 2 ** 32) / 100)
        .toString(16)
        .padStart(8, '0')
        .padEnd(64, '0'),
    );
    const sample = () =>
      buckets.filter((credentialHash) => {
        const config = experimentConfig(direct, { ...stdio, credentialHash })!;
        expect(config.feedback).toBe(true);
        return config.client(cursor)?.collectIntent;
      });
    expect(sample()).toEqual(buckets.slice(0, 10));
    expect(sample()).toEqual(buckets.slice(0, 10));
  });
  it('honors independent kill switches and rejects invalid sampling rates', () => {
    for (const percent of ['0', '-1', '101', '10x', '']) {
      const config = experimentConfig(
        { ...direct, T49_MCP_INTENT_PERCENT: percent },
        stdio,
      )!;
      expect(config.client(cursor)?.collectIntent).toBe(false);
      expect(config.feedback).toBe(true);
    }
    expect(
      experimentConfig({ ...direct, T49_MCP_INTENT: '0' }, stdio)?.client(
        cursor,
      )?.collectIntent,
    ).toBe(false);
    expect(
      experimentConfig({ ...direct, T49_MCP_FEEDBACK: 'false' }, stdio)
        ?.feedback,
    ).toBe(false);
    expect(
      experimentConfig({ ...direct, T49_MCP_TRACING: '0' }, stdio)?.client(
        cursor,
      )?.tracing,
    ).toBe(false);
    expect(
      experimentConfig(
        { ...registered('cursor'), T49_MCP_OBSERVABILITY: '0' },
        hosted,
      ),
    ).toBeUndefined();
  });
});
