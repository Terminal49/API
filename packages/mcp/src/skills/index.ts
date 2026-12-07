/**
 * Serves the skills in packages/mcp/skills through the MCP Skills extension
 * (`io.modelcontextprotocol/skills`, SEP-2640). Clients that support it list
 * them with `skills/list` and read each file with `resources/read`; Claude
 * Code runs one as `/<server>:<skill>`. Clients without the extension never
 * see it. The Markdown reaches this module through src/generated/skills.ts.
 */
import type { McpServer } from '@modelcontextprotocol/server';
import {
  type Skill,
  type SkillSource,
  SkillsExtension,
  skillEntry,
} from '@modelcontextprotocol/server/ext/skills';
import { SKILL_FILES } from '../generated/skills.js';
import type { ToolName } from '../tools/registry.js';

/** Skills are served as `skill://terminal49/<name>/SKILL.md`. */
export const SKILL_URI_PREFIX = 'skill://terminal49/';

/**
 * The tools each skill cannot work without. A server lists a skill only when
 * it registers every one of them, so a read-only server does not offer a
 * skill whose job is to write.
 */
export const SKILL_REQUIRED_TOOLS = {
  'container-tracking': ['search_container', 'get_container'],
  'container-risk-triage': [
    'list_containers',
    'summarize_containers',
    'get_container',
  ],
  'portfolio-status-report': ['list_containers', 'summarize_containers'],
  // The writes, plus the lookups its steps use to find records, parties and
  // custom field slugs (a connection can select operations without core).
  'record-updates': [
    'set_party_role',
    'set_custom_field',
    'update_record',
    'search_container',
    'list_parties',
    'list_custom_field_definitions',
  ],
  'start-tracking-a-list': [
    'identify_tracking_number',
    'whoami',
    'track_container',
    'list_tracking_requests',
  ],
  'trade-intelligence': [
    'search_importers',
    'get_importer_profile',
    'rank_importers',
    'get_trade_trends',
    'get_trade_breakdown',
  ],
} as const satisfies Record<string, readonly ToolName[]>;

interface PublishedSkill {
  name: string;
  entry: Skill;
  /** File text by resource URI. */
  files: ReadonlyMap<string, string>;
}

let published: Promise<PublishedSkill[]> | undefined;

/** Entries (digests, sizes, frontmatter) are built once per process from the bytes served. */
function publishedSkills(): Promise<PublishedSkill[]> {
  published ??= Promise.all(
    Object.entries(SKILL_FILES).map(async ([name, files]) => ({
      name,
      entry: await skillEntry(`terminal49/${name}`, files, {
        baseUri: 'skill://',
      }),
      files: new Map(
        Object.entries(files).map(([path, text]) => [
          `${SKILL_URI_PREFIX}${name}/${path}`,
          text,
        ]),
      ),
    })),
  );
  return published;
}

/** The skills whose required tools are all registered on this server. */
export function skillsFor(toolNames: ReadonlySet<string>): string[] {
  return Object.entries(SKILL_REQUIRED_TOOLS)
    .filter(([, tools]) => tools.every((tool) => toolNames.has(tool)))
    .map(([name]) => name);
}

function skillSource(names: readonly string[]): SkillSource {
  const served = new Set(names);
  const available = async () =>
    (await publishedSkills()).filter((skill) => served.has(skill.name));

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
          return { text, mimeType: 'text/markdown' };
        }
      }
      return undefined;
    },
  };
}

/** Serves on `server` the skills that fit the tools it registers. */
export function attachSkills(
  server: McpServer,
  toolNames: ReadonlySet<string>,
): void {
  new SkillsExtension({
    source: skillSource(skillsFor(toolNames)),
    baseUri: SKILL_URI_PREFIX,
    // The set depends on the caller's toolsets, so it is not shared.
    cacheHint: { ttlMs: 60 * 60 * 1000, cacheScope: 'private' },
  }).attach(server);
}
