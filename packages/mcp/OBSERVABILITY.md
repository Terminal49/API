# Pilot intent and feedback on Terminal49 MCP

New, verified direct installations get `send_feedback` by default. A stable 10% of eligible installations also see the optional `intent` parameter. Unconfigured servers keep the existing catalogue. Provision only new installations with a dedicated key. Never enroll an existing user's key, a public directory integration or a shared credential.

| Installation | Feedback | Intent | Experiment call metrics |
| --- | --- | --- | --- |
| Verified direct client, hosted or stdio | Yes | 10% | Yes |
| Direct installation with unknown client | Yes | No | No |
| Public directories, OAuth, shared tokens and unregistered hosted credentials | No | No | No |

The core toolset must be available and writes must be permitted for feedback. A read-only deployment can still participate in the intent experiment. This applies only to experiment events. Existing operational logs and audit events have their own controls.

## Check eligibility before rollout

1. Review the client's current terms, the organization's data policy, and the participant's permission to transfer data to PostHog. Record consent outside MCP. Limit the pilot to installations where users can review and approve each feedback submission. Disable auto-approval for `send_feedback`. A tool description cannot enforce that permission.
2. Verify access and retention for the existing PostHog project. Use a short retention period agreed with participants. Leave the pilot off if the project cannot enforce it.
3. Explain which options are enabled before installation. Give participants the retention period, recipients, potential token costs, withdrawal steps and a contact for deletion. For example, adapt this disclosure to the settings you actually enable.

> With your permission, Terminal49 sends tool names, client and server versions, timing, outcomes, result counts and retry indicators to PostHog for product research. An optional task description and feedback are reduced to approved English technical terms. Feedback includes category, severity and an optional tool name. Review feedback before authorizing each submission. Keep private information, customer identifiers, credentials, conversation excerpts and reasoning out of these fields. You can disable the pilot and restart the server at any time.

[OpenAI's directory guidelines](https://developers.openai.com/apps-sdk/app-submission-guidelines/) restrict unnecessary inputs and tracking. An analytics-only intent field conflicts with data minimization there. [Anthropic's directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy) requires disclosure and notice of material changes. Exclude both directories, including plugins that run inside coding clients. Direct client support does not grant policy approval. Check tool permissions in [Cursor](https://cursor.com/docs/context/mcp), [Windsurf](https://docs.windsurf.com/windsurf/cascade/mcp), [Claude Code](https://code.claude.com/docs/en/mcp), [Codex](https://developers.openai.com/codex/mcp/) or [Cline](https://docs.cline.bot/mcp/configuring-mcp-servers).

## Provision the pilot

Use the existing PostHog project configuration. If PostHog is disabled or the project key is absent, the experiment stays off. Build from the repository root with Node 24.22.1 and `npm ci && npm run build`. Use a trusted launcher or deployment secret store. Never commit keys or fingerprints.

### Hosted gateway

The gateway has no installation date or reliable distribution field. Keep eligibility in trusted deployment configuration. For each new, approved direct install, issue a dedicated API key and use the existing credential fingerprint function. In a secure shell that already has the new key in `T49_API_TOKEN`, run the following from the repository root.

```sh
node --input-type=module -e '
  import { credentialHash } from "./packages/mcp/dist/tools/write-kit.js"
  if (!process.env.T49_API_TOKEN) throw new Error("Missing API key")
  console.log(credentialHash(process.env.T49_API_TOKEN))
'
```

Store the result only in the server-side registry. Leave `T49_API_TOKEN` unset on the hosted gateway because setting it there selects shared-token mode. Clients continue to use `https://mcp.terminal49.com` with `Authorization: Token YOUR_API_KEY`. They need no experiment headers or flags.

```dotenv
T49_MCP_DIRECT_INSTALLATIONS={"FIRST_FINGERPRINT":"cursor","SECOND_FINGERPRINT":"unknown"}
```

Replace each placeholder with its 64-character lowercase hexadecimal fingerprint. Valid classifications are `cursor`, `windsurf`, `claude-code`, `codex`, `cline`, `zed`, `custom` and `unknown`. Reserve `custom` for reviewed integrations. Use `unknown` for feedback-only installations. A malformed registry disables participation. Removing a fingerprint withdraws that key from the pilot after configuration takes effect. The registry grants no API permissions.

### Direct stdio

For new dedicated local processes, the trusted launcher can set `T49_MCP_OBSERVABILITY=direct` without a registry. This setting alone cannot enable hosted traffic. Configure the client to run `node` with the absolute path to `packages/mcp/dist/index.js`.

```dotenv
T49_API_TOKEN=YOUR_TERMINAL49_API_KEY
T49_MCP_OBSERVABILITY=direct
POSTHOG_PROJECT_API_KEY=YOUR_EXISTING_PROJECT_KEY
```

[MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) supplies identity per request. Legacy stdio clients supply it at initialization. Legacy stateless HTTP calls often lack that identity, so the server relies on the dedicated key's classification. A reported name alone never enrolls a client. Directory names and conflicting recognized client names are excluded. Some applications share client names, so keep direct credentials out of directory clients.

### Adjust the rollout

The first 32 bits of the credential fingerprint assign an installation to a stable bucket. A 10% threshold gives approximately 10% of installations, independent of call volume. Rotating the key can change its bucket. The fingerprint never goes to PostHog.

| Variable | Default for eligible installations | Effect |
| --- | --- | --- |
| `T49_MCP_FEEDBACK` | On | Set to `0` to hide the tool and reject direct calls. |
| `T49_MCP_INTENT` | On | Set to `0` to remove intent from every cohort. |
| `T49_MCP_INTENT_PERCENT` | `10` | Whole number from 0 to 100. Invalid values disable intent. Use 100 only in an isolated test environment before expanding the pilot. |
| `T49_MCP_TRACING` | On for verified clients | Set to `0` to omit call metrics. Usable intent and accepted feedback can still produce events independently. |
| `T49_MCP_OBSERVABILITY` | Registry only | Set to `0` to disable all three features on either transport. |

## Test what the agent supplies

Restart the server and refresh the tool list in the client. Use an isolated project and synthetic inputs. The agent sees the optional `intent` field in `tools/list`. Only include a task description after the user explicitly approves sharing intent with PostHog. If approval is absent or withdrawn, omit the field and continue the requested task. For example, a user can authorize this generic description.

```json
{
  "name": "list_containers",
  "arguments": { "intent": "Check container availability" }
}
```

The server removes the field before business validation. If the agent leaves it out, the call still works and the server records no intent. The server never reconstructs it from the user's message, arguments, or results.

Permission to read or change a record never authorizes intent sharing or a feedback submission. Feedback is a separate write. For example, a user can ask the agent to report a missing CSV export. Review the proposed arguments and approve the submission in the client. A failed call never triggers feedback automatically. These are example arguments for `send_feedback`.

```json
{
  "category": "missing_capability",
  "tool_name": "list_containers",
  "feedback": "Missing bulk export",
  "suggested_improvement": "Add CSV export",
  "severity": "low"
}
```

Intent over 200 characters or of the wrong type is discarded before business validation. Feedback and suggestions each allow up to 500 characters. Unrecognized words disappear, so specific details and languages other than English can be lost. Sensitive-looking text or a report without recognized terms can be rejected. The filter cannot establish the origin of a phrase. Each stdio session or hosted credential accepts five reports per rolling minute and suppresses repeats for five minutes by category, tool and filtered issue. Hosted instances retain only report hashes and retry timestamps for these checks. They evict idle entries after five minutes on the next lookup and suspend new enrollments at 512 active keys per instance. Cold starts and parallel instances have independent limits. Use shared rate limiting before relying on a fleet-wide cap.

Check the existing PostHog project for these events. The server uses the same PostHog client, host, bounded in-memory queue and shutdown hook as existing analytics. If PostHog is disabled or unavailable at startup, the experiment stays off. Delivery is best effort. Acknowledgement means accepted for local queuing. Network failures, queue overflow or forced termination can lose events.

| Event | Contents |
| --- | --- |
| `$mcp_tool_call` | One event per traced business call. The optional `$mcp_intent` contains filtered terms. With only intent enabled, calls with usable intent omit duration and outcome. |
| `$mcp_feedback` | One event per accepted report. The filtered summary populates `$mcp_feedback_summary` and `$mcp_intent`. The optional tool and suggestion populate `$mcp_feedback_tool` and `$mcp_feedback_suggested_improvement`. Feedback adds no tool call event. |

Filter on `mcp_experiment = true` to separate the pilot from regular MCP analytics. Use [PostHog intent analytics](https://posthog.com/docs/mcp-analytics/intent) for tool calls. The [Missing capabilities tab](https://posthog.com/docs/mcp-analytics/missing-capability) uses `$mcp_feedback_type = missing_capability`. Tool errors, confusing interfaces, incorrect results and performance reports map to `issue`. Other reports map to `other`. Use `feedback_category` and `feedback_severity` for the original classifications.

These events use a fixed service ID with person profiles disabled. Count events, never unique users. The experiment omits account IDs, raw arguments and response bodies. Pilot servers skip both MCP autocapture wrappers to keep these fields out of standard PostHog and Sentry traces. Existing operational error handling and write audits remain separate.

Run the [agent consent eval](eval/README.md#check-agent-consent-decisions) before expanding the pilot. Check real client approval prompts separately. An MCP request alone cannot prove that a user approved the content.

## Compare cohorts and investigate patterns

Start with synthetic runs, then compare the sampled group with the remaining verified installations. Both groups get feedback. To measure the effect of offering feedback, run a separate control deployment with feedback disabled. Match client, server version, tool mix and time window. With all switches off there is no experiment data. Use a local replay of identical fixtures to measure the fully disabled baseline.

For each cohort, use `$mcp_tool_call` events with `mcp_experiment = true` and a recorded outcome. Group by `intent_enabled` and `feedback_enabled`. Count only delivered events and report denominators. Outages can bias comparisons.

| Measure | Calculation |
| --- | --- |
| Usable intent completion | Business calls with filtered intent divided by calls offering intent |
| Feedback submission rate | Accepted feedback events per 100 business calls with feedback available |
| Tool success | Fraction of calls with `success=true`. Validation and recognized soft errors count as failures. Exclude pending and declined confirmations, which omit `success`. |
| Retry proxy | Fraction marked `retry` after a failure of the same tool within 60 seconds on the same instance for that installation. Different tasks can look like retries. |
| Latency overhead | Compare end-to-end median and p95 for repeated fixed calls with and without the experiment. Server `$mcp_duration_ms` excludes network delivery. |
| Token overhead | Subtract client-reported aggregate token usage for matched replays, including tool schemas. Leave unknown if unavailable. MCP cannot infer billed tokens from text length. |
| Actionable improvements | Count distinct reproducible findings with an owner and proposed change per review period. Track fixes separately. |

In PostHog, break down feedback by category, tool and filtered terms. Rank missing capabilities by frequency. Compare intent terms with tool names to identify possible mismatches. Look for validation errors alongside confusing-interface reports. Use retry rates and long durations to find high-friction tools. Check proposed improvements for repeated workarounds and opportunities for new tools.

Review weekly against synthetic reproductions. These independent events cannot reconstruct workflows, link a report to a specific call or identify the exact invalid argument. Validate those hypotheses separately with consenting testers.

## Roll back

Set `T49_MCP_OBSERVABILITY=0` on the affected deployment, restart its processes and reconnect to refresh cached schemas. Remove the registry before removing the kill switch. Preserve shared PostHog settings. Verify that `tools/list` matches the original catalogue, direct feedback calls fail and no new experiment events arrive. Delete retained pilot events and derived findings according to the agreed policy. Restarting does not erase data already sent.
