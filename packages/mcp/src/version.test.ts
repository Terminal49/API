import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';
import { SERVER_VERSION } from './posthog.js';

const readJson = (path: string): { version: string } =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

describe('server version', () => {
  it('matches the MCP Registry entry and the package, so a release bumps all three', () => {
    expect(readJson('../../../server.json').version).toBe(SERVER_VERSION);
    expect(readJson('../package.json').version).toBe(SERVER_VERSION);
  });

  it('has a changelog section', () => {
    const changelog = readFileSync(
      new URL('../CHANGELOG.md', import.meta.url),
      'utf8',
    );
    expect(changelog).toContain(`## [${SERVER_VERSION}]`);
  });
});
