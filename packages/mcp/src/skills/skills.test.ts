import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { SKILL_FILES } from '../generated/skills.js';
import {
  createTerminal49McpServer,
  type Terminal49McpServerOptions,
} from '../server.js';
import { TOOL_REGISTRY } from '../tools/registry.js';
import { SKILL_URI_PREFIX } from './index.js';

const SKILLS_ROOT = new URL('../../skills/', import.meta.url);
const TOOL_NAMES = new Set(TOOL_REGISTRY.map((tool) => tool.name));
const SKILL_NAMES = Object.keys(SKILL_FILES);
const uriOf = (name: string) => `${SKILL_URI_PREFIX}${name}/SKILL.md`;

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

function filesOnDisk(dir: URL, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? Object.entries(
            filesOnDisk(
              new URL(`${entry.name}/`, dir),
              `${prefix}${entry.name}/`,
            ),
          )
        : [
            [
              `${prefix}${entry.name}`,
              readFileSync(new URL(entry.name, dir), 'utf8'),
            ],
          ],
    ),
  );
}

describe('skill files', () => {
  it('match packages/mcp/skills (run npm run generate:skills after editing a skill)', () => {
    const onDisk = Object.fromEntries(
      readdirSync(SKILLS_ROOT, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => [
          entry.name,
          filesOnDisk(new URL(`${entry.name}/`, SKILLS_ROOT)),
        ]),
    );
    expect(SKILL_FILES).toEqual(onDisk);
  });

  it('name only tools this server has', () => {
    // Anything shaped like a registered tool name: one of their first words
    // followed by `_more_words`, or a one-word tool such as whoami.
    const tools = [...TOOL_NAMES];
    const verbs = new Set(tools.map((tool) => tool.split('_')[0]));
    const singles = tools.filter((tool) => !tool.includes('_'));
    const toolLike = new RegExp(
      `\\b(?:(?:${[...verbs].join('|')})(?:_[a-z0-9]+)+|${singles.join('|')})\\b`,
      'g',
    );
    for (const [name, files] of Object.entries(SKILL_FILES)) {
      for (const [path, text] of Object.entries(files)) {
        for (const [mention] of text.matchAll(toolLike)) {
          expect(TOOL_NAMES, `${name}/${path} names ${mention}`).toContain(
            mention,
          );
        }
      }
    }
  });
});

describe('Skills extension', () => {
  it('lists every skill and serves files that pass client verification', async () => {
    const skills = new SkillsClient(await connect('modern'));
    expect(skills.supported).toBe(true);

    const listing = await skills.list();
    expect(listing.invalid).toEqual([]);
    expect(listing.skills.map((skill) => skill.uri).sort()).toEqual(
      SKILL_NAMES.map(uriOf).sort(),
    );

    for (const [name, files] of Object.entries(SKILL_FILES)) {
      const skill = listing.skills.find((entry) => entry.uri === uriOf(name));
      expect(skill?.frontmatter.name).toBe(name);
      expect(skill?.resources).toHaveLength(Object.keys(files).length);
      for (const [path, text] of Object.entries(files)) {
        const file = await skills.read(
          skill!,
          path === 'SKILL.md' ? undefined : path,
        );
        expect(file.verified, `${name}/${path}`).toBe(true);
        expect(file.text).toBe(text);
      }
    }
  });

  it('looks a skill up by URI without listing', async () => {
    const skills = new SkillsClient(await connect('modern'));
    const { skill } = await skills.get(uriOf('container-tracking'));
    expect(skill.frontmatter.name).toBe('container-tracking');
  });

  it('leaves out skills whose tools a read-only server does not register', async () => {
    const skills = new SkillsClient(
      await connect('modern', { readOnly: true }),
    );
    const uris = (await skills.list()).skills.map((skill) => skill.uri);

    expect(uris).toContain(uriOf('container-tracking'));
    expect(uris).toContain(uriOf('container-risk-triage'));
    expect(uris).not.toContain(uriOf('start-tracking-a-list'));
    expect(uris).not.toContain(uriOf('record-updates'));
    await expect(skills.get(uriOf('record-updates'))).rejects.toThrow();
  });

  it('reads only files a skill has', async () => {
    const client = await connect('modern');
    for (const path of ['nope.md', 'toString', '__proto__']) {
      await expect(
        client.readResource({
          uri: `${SKILL_URI_PREFIX}container-tracking/${path}`,
        }),
        path,
      ).rejects.toThrow();
    }
  });

  it('leaves out record-updates when the lookups it needs are not registered', async () => {
    const skills = new SkillsClient(
      await connect('modern', { toolsets: ['operations'] }),
    );
    const uris = (await skills.list()).skills.map((skill) => skill.uri);
    expect(uris).not.toContain(uriOf('record-updates'));
  });
});
