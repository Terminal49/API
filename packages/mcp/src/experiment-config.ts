import { z } from 'zod';
import {
  isPostHogInitialized,
  type McpTransportKind,
  type McpAuthSource,
} from './posthog.js';
import type { McpCredentialType } from './tools/context.js';

const clients = new Map([
  ['cursor', 'cursor'],
  ['cursor-vscode', 'cursor'],
  ['windsurf', 'windsurf'],
  ['claude-code', 'claude-code'],
  ['claude code', 'claude-code'],
  ['codex', 'codex'],
  ['codex-cli', 'codex'],
  ['codex-mcp-client', 'codex'],
  ['codex_cli_rs', 'codex'],
  ['cline', 'cline'],
  ['cline-mcp-client', 'cline'],
  ['zed', 'zed'],
]);

const identity = z.object({
  name: z.string().trim().toLowerCase(),
  version: z
    .string()
    .regex(/^\d{1,4}(?:\.\d{1,6}){1,3}$/)
    .catch('unknown'),
});

const directory = /^(?:chatgpt|openai|anthropic|claude|cowork)/;
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const installs = z.record(
  fingerprint,
  z.enum([
    'cursor',
    'windsurf',
    'claude-code',
    'codex',
    'cline',
    'zed',
    'custom',
    'unknown',
  ]),
);

interface Installation {
  transport?: McpTransportKind;
  authSource?: McpAuthSource;
  credentialType?: McpCredentialType;
  credentialHash: string;
}

function registeredClient(raw: string | undefined, key: string) {
  if (!raw) return;
  try {
    return installs.safeParse(JSON.parse(raw)).data?.[key];
  } catch {
    return;
  }
}

function enabled(value: string | undefined) {
  return value === undefined || value === '1' || value === 'true';
}

/** The first 32 bits of the existing credential HMAC give a stable uniform cohort. */
function sampled(hash: string, percent = '10') {
  if (!/^(?:100|[1-9]?\d)$/.test(percent)) return false;
  return (
    Number.parseInt(hash.slice(0, 8), 16) / 2 ** 32 < Number(percent) / 100
  );
}

export function experimentConfig(
  env: NodeJS.ProcessEnv,
  installation: Installation,
) {
  const { transport, credentialHash, credentialType, authSource } =
    installation;
  if (
    !transport ||
    !isPostHogInitialized() ||
    !fingerprint.safeParse(credentialHash).success
  )
    return;
  if (credentialType && credentialType !== 'api_key') return;
  if (
    transport === 'http' &&
    (authSource !== 'authorization' || credentialType !== 'api_key')
  )
    return;
  const mode = env.T49_MCP_OBSERVABILITY;
  if (mode !== undefined && mode !== 'direct') return;
  // Only the dedicated stdio launcher can attest to an entire process. A shared
  // gateway must check the individual credential on every request.
  const registered = registeredClient(
    env.T49_MCP_DIRECT_INSTALLATIONS,
    credentialHash,
  );
  const directLauncher =
    transport === 'stdio' &&
    mode === 'direct' &&
    env.T49_MCP_DIRECT_INSTALLATIONS === undefined;
  if (!registered && !directLauncher) return;

  const feedback = enabled(env.T49_MCP_FEEDBACK);
  const intent =
    enabled(env.T49_MCP_INTENT) &&
    sampled(credentialHash, env.T49_MCP_INTENT_PERCENT);
  const tracing = enabled(env.T49_MCP_TRACING);
  if (!intent && !feedback && !tracing) return;

  return {
    transport,
    feedback,
    tracing,
    client(info: unknown) {
      const parsed = identity.safeParse(info).data;
      const reported = parsed && clients.get(parsed.name);
      if (parsed && !reported && directory.test(parsed.name)) return;
      // Legacy stateless HTTP requests do not carry the initialization identity.
      // Only a provisioned installation can supply the missing classification.
      const client = registered ?? reported ?? 'unknown';
      if (
        registered &&
        reported &&
        registered !== 'custom' &&
        registered !== 'unknown' &&
        registered !== reported
      )
        return;
      const verified =
        client !== 'unknown' &&
        (client === 'custom' ||
          !!reported ||
          (info === undefined && transport === 'http'));
      return {
        client: verified ? client : 'unknown',
        client_version: verified ? (parsed?.version ?? 'unknown') : 'unknown',
        collectIntent: verified && intent,
        tracing: verified && tracing,
      };
    },
  };
}
