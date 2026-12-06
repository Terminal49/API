/**
 * Serves the playbooks in ./playbooks.ts through the MCP Skills extension
 * (`io.modelcontextprotocol/skills`, SEP-2640). Clients that support it list
 * the skills with `skills/list` and read each SKILL.md with `resources/read`;
 * clients that do not simply never see the extension.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import {
  type Skill,
  type SkillSource,
  SkillsExtension,
  skillEntry,
} from '@modelcontextprotocol/server/ext/skills';
import { PLAYBOOKS, type Playbook } from './playbooks.js';

/** Skills are served as `skill://terminal49/<name>/SKILL.md`. */
export const SKILL_URI_PREFIX = 'skill://terminal49/';

const SKILL_MIME_TYPE = 'text/markdown';

/** The playbook's SKILL.md: YAML frontmatter, then the body. */
export function renderSkillMarkdown(playbook: Playbook): string {
  // JSON strings are valid YAML scalars, so the frontmatter parses back to
  // exactly these values whatever punctuation the description holds.
  return `---\nname: ${JSON.stringify(playbook.name)}\ndescription: ${JSON.stringify(playbook.description)}\n---\n\n${playbook.body}`;
}

interface PublishedSkill {
  entry: Skill;
  files: ReadonlyMap<string, string>;
}

let published: Promise<PublishedSkill[]> | undefined;

/** Digests are computed once per process from the bytes served. */
function publishedSkills(): Promise<PublishedSkill[]> {
  published ??= Promise.all(
    PLAYBOOKS.map(async (playbook) => {
      const markdown = renderSkillMarkdown(playbook);
      const entry = await skillEntry(
        `terminal49/${playbook.name}`,
        { 'SKILL.md': markdown },
        { baseUri: 'skill://' },
      );
      return {
        entry,
        files: new Map([
          [`${SKILL_URI_PREFIX}${playbook.name}/SKILL.md`, markdown],
        ]),
      };
    }),
  );
  return published;
}

/** The playbooks whose every tool is registered on this server. */
export function playbooksFor(toolNames: ReadonlySet<string>): Playbook[] {
  return PLAYBOOKS.filter((playbook) =>
    playbook.tools.every((tool) => toolNames.has(tool)),
  );
}

function skillSource(playbooks: readonly Playbook[]): SkillSource {
  const served = new Set(playbooks.map((playbook) => playbook.name));
  const available = async () =>
    (await publishedSkills()).filter((skill) =>
      served.has(String(skill.entry.frontmatter.name)),
    );

  return {
    async list() {
      return { skills: (await available()).map((skill) => skill.entry) };
    },
    async get(uri) {
      return (await available()).find((skill) => skill.entry.uri === uri)
        ?.entry;
    },
    async read(uri) {
      for (const skill of await available()) {
        const text = skill.files.get(uri);
        if (text !== undefined) {
          return { text, mimeType: SKILL_MIME_TYPE };
        }
      }
      return undefined;
    },
  };
}

/**
 * Serves the skills that fit this server's tools on `server`. A server with
 * none of them (for example a read-only toolset without the tools a playbook
 * needs) still declares the extension and lists fewer skills.
 */
export function attachSkills(
  server: McpServer,
  toolNames: ReadonlySet<string>,
): void {
  new SkillsExtension({
    source: skillSource(playbooksFor(toolNames)),
    baseUri: SKILL_URI_PREFIX,
    // The set depends on the caller's toolsets, so it is not shared.
    cacheHint: { ttlMs: 60 * 60 * 1000, cacheScope: 'private' },
  }).attach(server);
}
