import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  createTerminal49McpServer,
  type Terminal49McpServerOptions,
} from '../server.js';
import { TOOL_REGISTRY } from '../tools/registry.js';
import { PLAYBOOKS } from './playbooks.js';
import { SKILL_URI_PREFIX } from './index.js';

const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()));
});

async function connect(
  era: 'modern' | '2025-11-25',
  options: Terminal49McpServerOptions = {},
): Promise<Client> {
  const handler = createMcpHandler(
    () =>
      createTerminal49McpServer(
        'test-token',
        'https://api.test',
        undefined,
        options,
      ),
    { legacy: 'stateless', responseMode: 'json' },
  );
  const client = new Client(
    { name: 'terminal49-skills-test', version: '1.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { supportedProtocolVersions: [era] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  open.push(async () => {
    await client.close();
    await handler.close();
  });
  return client;
}

const uriOf = (name: string) => `${SKILL_URI_PREFIX}${name}/SKILL.md`;
const TOOL_NAMES = new Set(TOOL_REGISTRY.map((tool) => tool.name));

describe('playbooks', () => {
  it('name only registered tools, and list every tool their steps call', () => {
    for (const playbook of PLAYBOOKS) {
      for (const tool of playbook.tools) {
        expect(TOOL_NAMES, `${playbook.name}: ${tool}`).toContain(tool);
      }
      const mentioned = [...TOOL_NAMES].filter((tool) =>
        new RegExp(`\\b${tool}\\b`).test(playbook.body),
      );
      expect(new Set(playbook.tools), playbook.name).toEqual(
        new Set(mentioned),
      );
    }
  });

  it('have unique names that are valid skill folder names', () => {
    const names = PLAYBOOKS.map((playbook) => playbook.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });
});

describe('Skills extension', () => {
  it('lists every playbook and serves SKILL.md files that pass client verification', async () => {
    const skills = new SkillsClient(await connect('modern'));
    expect(skills.supported).toBe(true);

    const listing = await skills.list();
    expect(listing.invalid).toEqual([]);
    expect(listing.skills.map((skill) => skill.uri)).toEqual(
      PLAYBOOKS.map((playbook) => uriOf(playbook.name)),
    );

    for (const skill of listing.skills) {
      const file = await skills.read(skill);
      expect(file.verified).toBe(true);
      const playbook = PLAYBOOKS.find(
        (candidate) => uriOf(candidate.name) === skill.uri,
      );
      expect(file.frontmatter).toEqual({
        name: playbook?.name,
        description: playbook?.description,
      });
      expect(file.body?.trim()).toBe(playbook?.body.trim());
    }
  });

  it('looks a skill up by URI without listing', async () => {
    const skills = new SkillsClient(await connect('modern'));
    const { skill } = await skills.get(uriOf('container-risk-triage'));
    expect(skill.frontmatter.name).toBe('container-risk-triage');
  });

  it('leaves out a playbook whose tools this server does not register', async () => {
    const skills = new SkillsClient(
      await connect('modern', { readOnly: true }),
    );
    const listing = await skills.list();
    const uris = listing.skills.map((skill) => skill.uri);

    expect(uris).toContain(uriOf('container-risk-triage'));
    expect(uris).not.toContain(uriOf('start-tracking-a-list'));
    await expect(skills.get(uriOf('start-tracking-a-list'))).rejects.toThrow();
  });

  it('keeps tools working for 2025-era clients', async () => {
    const client = await connect('2025-11-25');
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
  });
});
