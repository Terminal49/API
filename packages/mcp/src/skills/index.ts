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
  SkillsExtension,
  skillEntry,
} from '@modelcontextprotocol/server/ext/skills';
import { SKILL_FILES, type SkillName } from '../generated/skills.js';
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
} as const satisfies Record<SkillName, readonly ToolName[]>;

let entries: Promise<ReadonlyMap<SkillName, Skill>> | undefined;

/** Entries (digests, sizes, frontmatter) are built once per process from the bytes served. */
function skillEntries(): Promise<ReadonlyMap<SkillName, Skill>> {
  entries ??= Promise.all(
    (Object.keys(SKILL_FILES) as SkillName[]).map(
      async (name) =>
        [
          name,
          await skillEntry(name, SKILL_FILES[name], {
            baseUri: SKILL_URI_PREFIX,
          }),
        ] as const,
    ),
  ).then((pairs) => new Map(pairs));
  return entries;
}

/** Serves on `server` the skills whose required tools it all registers. */
export function attachSkills(
  server: McpServer,
  toolNames: ReadonlySet<string>,
): void {
  const served: ReadonlySet<string> = new Set(
    Object.entries(SKILL_REQUIRED_TOOLS)
      .filter(([, tools]) => tools.every((tool) => toolNames.has(tool)))
      .map(([name]) => name),
  );
  const isServed = (name: string): name is SkillName => served.has(name);
  /** The served skill that `uri` points into, and the file's path inside it. */
  const locate = (uri: string) => {
    if (!uri.startsWith(SKILL_URI_PREFIX)) return undefined;
    const [name = '', ...path] = uri.slice(SKILL_URI_PREFIX.length).split('/');
    return isServed(name) ? { name, path: path.join('/') } : undefined;
  };

  new SkillsExtension({
    source: {
      async list() {
        const all = [...(await skillEntries())];
        return {
          skills: all.filter(([name]) => isServed(name)).map(([, e]) => e),
        };
      },
      async get(uri) {
        const found = locate(uri);
        return found?.path === 'SKILL.md'
          ? (await skillEntries()).get(found.name)
          : undefined;
      },
      async read(uri) {
        const found = locate(uri);
        const files = found && SKILL_FILES[found.name];
        // hasOwn, so `.../toString` reads as missing, not as Object.prototype's.
        return files && Object.hasOwn(files, found.path)
          ? { text: files[found.path], mimeType: 'text/markdown' }
          : undefined;
      },
    },
    baseUri: SKILL_URI_PREFIX,
    // The set depends on the caller's toolsets, so it is not shared.
    cacheHint: { ttlMs: 60 * 60 * 1000, cacheScope: 'private' },
  }).attach(server);
}
