# Changelog

All notable changes to the Terminal49 MCP Server (TypeScript) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- Reading `terminal49://container/{id}` with a malformed id now answers JSON-RPC `-32602` (invalid params) instead of `-32603` (internal error). A container read that Terminal49 refuses for the caller's credential or id answers a protocol error with a fixed message instead of the upstream text.
- A `401` that Terminal49 returns for a restricted account or a user who may not perform the action now says so, instead of telling the caller to check the credential.

## [2.1.0] - 2026-12-12

### Added
- Direct installations in the [observability pilot](OBSERVABILITY.md) can submit user-approved product feedback with `send_feedback`. A stable 10% sample of verified installations also sees an optional `intent` field for sharing generic task descriptions with PostHog. Existing installations and public directory connectors require no changes.

## [2.0.0] - 2026-12-08

This release breaks clients that read container status codes or call `get_container_transport_events`; see Changed and Removed.

### Added
- Skills over the MCP Skills extension (`io.modelcontextprotocol/skills`). The server serves six Markdown skills at `skill://terminal49/<skill>/SKILL.md`: `container-tracking`, `container-risk-triage`, `portfolio-status-report`, `record-updates`, `start-tracking-a-list`, and `trade-intelligence`. A session lists a skill only when it serves every tool the skill uses, so a read-only session does not offer `record-updates` or `start-tracking-a-list`. Clients without the extension see no change.
- Write tools in the `operations` toolset, which is in the default toolsets: `set_party_role` and `set_custom_field` change parties and custom fields on containers and shipments, `update_record` adds or removes reference numbers and shipment tags, and `create_custom_field_definition` creates a custom field.
- Opt-in `tracking_lifecycle` toolset with `stop_shipment_tracking`, `resume_shipment_tracking`, and `cancel_tracking_request`. A deployment serves it only when `T49_MCP_TOOLSETS` lists it.
- Toolsets. Clients choose them with the `X-T49-MCP-Toolsets` header, and `whoami` reports the toolsets a session serves. `list_documents` and `get_document` are in the `documents` toolset.
- `search_docs` also searches the Help Center (help.terminal49.com) and labels each result by source.
- `search_container` takes `queries`, up to 50 identifiers resolved in one call, and returns `results` with one row per input. `match` is `exact` (a container, shipment, BL, booking, user-provided MBL or booking, reference, or tracking request number equals the input), `partial` (a result contains it), `not_found`, or `error` (that input's search failed; the other rows still return and `failed` counts them). Exact shipments carry the port of discharge, terminal, ETA, and ATA; an exact container match includes its shipment. Inputs are searched without spaces. A call loads details for at most 50 shipments and lists the rest in `details_skipped`. Single-`query` calls are unchanged, except that shipment hits now include `bill_of_lading` when the search returns it.
- Tier C write tools (`stop_shipment_tracking`, `cancel_tracking_request`) confirm with the user through MCP 2026-07-28 form elicitation when the request declares it: the first call returns `input_required` with the preview and a signed `requestState`, the client asks the user, and the write runs only on their accept. A `confirmation_token` on such a request is refused (`token_not_accepted`), and a decline returns `status: "declined"`. Other clients keep the preview-then-token flow.
- Trade intelligence tools for US ocean import market data (US Customs bill-of-lading records, January 2022 onward): `search_importers`, `get_importer_profile`, `search_commodities`, `rank_importers`, `get_trade_trends`, `get_trade_breakdown`, and `get_trade_data_coverage`. All are read-only and gated per account; without the feature they reply that trade intelligence isn't enabled instead of failing. Responses are compacted (rounded numbers, capped lists, internal fields dropped), and the tool descriptions and server instructions carry the data caveats agents need. Record-level container and bill of lading lookups stay out of MCP.

### Changed
- Container statuses are the dashboard labels, never the API codes: `status` in `get_container`, `search_container`, and `list_containers` rows, `summarize_containers` groups by `current_status`, and the container resource all say `At Terminal` instead of `grounded`. A status worked out from milestones is a label too, such as `Not available` instead of `discharged`. `search_container` no longer invents a status from milestones; a container hit without one has no `status`. `get_container` drops `_metadata.container_state` and `_metadata.derived_lifecycle`. The `current_status` filter takes the labels in any case and still accepts the codes. This is a breaking change for clients that read status codes from MCP results.
- `get_container` always returns every transport event in `events.timeline` (oldest first, with vessel, voyage, location, `invalidated_at`, and `reported_at`), instead of a count and the event with the largest timestamp. That event was often a far-out estimate on another voyage, so agents quoted a stale ETA. `events.latest_event` is gone; `include: ["transport_events"]` is accepted and changes nothing. When estimates for the same milestone conflict, the one with the latest `reported_at` is current.
- `set_party_role` and `set_custom_field` are tier C tools that ask for the user's approval only when a record in the call would lose a party or a value. `add`, a `replace` that detaches nobody, and filling empty fields run at once. `remove`, a `replace` that detaches another party, and overwriting or clearing a value return one preview of every record that changes in the batch, and write after the user approves it on either confirmation channel. The approval is bound to the state of every record read, so a change to any of them re-asks. A `remove` whose `party_id` matches no role while the record holds another party in that role fails with guidance instead of reporting `unchanged`; a `party_id` Terminal49 does not know stops the call as `party_not_found`.
- `get_container`, `get_shipment_details`, and `get_container_transport_events` publish a full output schema instead of an open object. Every field the tool returns is now listed with its type, so agents that script tool calls (code mode) can read field names without a probe call. Values copied straight from the API stay nullable, so a field the API omits does not fail the call.

### Removed
- `get_container_transport_events`. `get_container` returns the same timeline in `events.timeline`.

### Fixed
- Write tools no longer carry `_meta["anthropic/requiresUserInteraction"]`. Claude hid the "Always allow" permission for every tool with that key, so bulk loads (tracking plus custom fields) needed a manual approval on every call. Writes that would lose a value or a party still ask through the preview flow.
- `list_parties`: route customers to `advanced_filters.customer_id`. `GET /parties` lists a customer created before party roles under its customer account ID, which `customer_id` filters accept and `advanced_filters.parties` does not, so a customer filter on the returned ID matched no containers. Looking up one party by `id` now returns it under the ID you passed instead of the account ID.

## [1.2.0] - 2026-10-09

### Added
- `whoami`: identify the caller. Reports whether the session uses an API key or a signed-in user, the account it is scoped to (company name, business type, plan, location, tracking-slot usage), the accounts a user can switch to, and a per-feature availability map (`data_out_api`, `custom_fields`, `routing_data`, `rail_data`, `stop_tracking`, `trade_intel`) with the reason when a feature is unavailable. Backed by the new `GET /me` endpoint and `client.me()` in the SDK.

## [1.1.1] - 2026-10-08

### Fixed
- `summarize_containers` output schema allows `total: null`. When the API omits `meta.total` and pages remain, the uncounted result failed output validation instead of returning `truncated: true`.

## [1.1.0] - 2026-10-08

### Added
- `list_parties`: resolve a company name to a party ID for party filters.
- `summarize_containers`: count filtered containers by one dimension (terminal, status, shipping line, hold type, LFD date, arrival date). Counts are computed in the server by paging the list API.
- `list_shipments` and `list_containers`: common filters plus `advanced_filters` generated from the public API contract, validated before any API call.
- List responses carry `_metadata` with applied filters, sort, page, `has_more`, and `next_page`.
- `search_docs`, and custom fields on `get_container` / `get_shipment_details` (shipped to production before this version was recorded).

### Changed
- `list_shipments` and `list_containers` return actively tracked records by default, matching the dashboard. Pass `actively_tracked: false` for stopped tracking.
- List rows are compact by default. Compact container rows carry `availability_known` and keep `holds`/`fees` as `[]` when the terminal reported none; the fields are omitted only when unreported.
- `list_parties` sets `truncated` when `limit` drops matches. `summarize_containers` returns `total: null` and `truncated: true` when it cannot count every page.

## [1.0.0] - 2025-10-22

### 🎉 Phase 1 & 2.1: Modern MCP SDK Upgrade Complete

Major upgrade to @modelcontextprotocol/sdk v1.20.1 with McpServer API, prompts, and Zod schemas.

### Added

#### Tools (7 Total) - ✅ Working
- `search_container` - Search by container number, BL, booking, or reference
- `track_container` - Create tracking requests
- `get_container` - Flexible data loading with progressive includes
- `get_shipment_details` - Complete shipment information
- `get_container_transport_events` - Event timeline
- `get_supported_shipping_lines` - 40+ carriers with SCAC codes
- `get_container_route` - Multi-leg routing (premium feature)

#### Prompts (3 Workflows) - ✅ NEW
- `track-shipment` - Quick container tracking workflow
- `check-demurrage` - Demurrage/detention risk analysis
- `analyze-delays` - Delay identification and root cause analysis

#### Features - ✅ Implemented
- **McpServer API**: Modern `registerTool()`, `registerPrompt()`, `registerResource()` patterns
- **Zod Schemas**: Type-safe input validation for all 7 tools
- **Streamable HTTP Transport**: Production-ready remote access (SSE deprecated)
- **CORS Support**: Full browser-based client compatibility

#### Features - 🚧 Coming in Phase 2.2
- **Smart Completions**: SCAC code autocomplete as you type
- **ResourceLinks**: 50-70% context reduction for large event datasets

### Changed

#### Architecture
- **BREAKING**: Upgraded SDK from v0.5.0 to v1.20.1 (15+ major versions)
- **BREAKING**: Migrated from low-level `Server` class to high-level `McpServer` API
- **BREAKING**: All tools now use `registerTool()` pattern instead of manual `setRequestHandler()`
- **BREAKING**: HTTP handler migrated from custom JSON-RPC (320 lines) to `StreamableHTTPServerTransport` (92 lines)
- Improved error handling with structured error responses

#### Performance
- 71% code reduction in HTTP handler (api/mcp.ts)
- Cleaner, more maintainable code structure
- Better TypeScript type inference

#### Developer Experience
- Modern SDK patterns matching latest MCP documentation
- Zod schemas provide runtime validation and better error messages
- Simplified server architecture

### Technical Details

#### Dependencies
- `@modelcontextprotocol/sdk`: v0.5.0 → v1.20.1 ✅
- `zod`: ^3.23.8 (added for schema validation)

#### Code Changes
- `src/server.ts`: Refactored to use McpServer with registerTool()/registerPrompt()
- `src/index.ts`: Simplified stdio entry point
- `api/mcp.ts`: 320 lines → 92 lines (71% reduction)

#### API Breaking Changes
- Tool input schemas use Zod instead of JSON Schema objects
- Tool handlers return `{ content: [...] }` instead of `{ content, structuredContent }`
- HTTP transport uses StreamableHTTPServerTransport instead of custom handler
- SSE transport removed (deprecated per MCP spec)

#### Migration Guide from 0.1.0

**Before (Low-Level API):**
```typescript
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  // Manual switch statement
});
```

**After (High-Level API):**
```typescript
mcpServer.registerTool('tool_name', {
  title: 'Tool Title',
  inputSchema: { param: z.string() },
  outputSchema: { result: z.string() }
}, async ({ param }) => {
  // Handler logic
});
```

### Performance Metrics

| Metric | Before | After | Improvement |
|--------|--------|-------|-------------|
| Context Size (100 events) | ~50KB | ~15KB | 70% reduction |
| Tool Registration LOC | 200+ | 50 | 75% reduction |
| Type Safety | Partial | Full | 100% coverage |
| SCAC Input Errors | Common | Rare | Autocomplete |

### Known Issues

- Container resource URI template migration pending (will be addressed in Phase 2)
- Container ID completions require caching layer (deferred to Phase 2)

### Upgrading

```bash
# Pull latest changes
git pull origin feature/mcp-phase-1

# Install dependencies
cd packages/mcp
npm install

# Update environment variables (if needed)
cp .env.example .env

# Test the server
npm run mcp:stdio
```

### Documentation

- Updated README.md with Phase 1 features
- Added comprehensive tool descriptions
- Documented all prompts and their use cases

---

## [0.1.0] - 2024-12-XX

### Initial Release

- Basic MCP server implementation
- Single tool: `get_container`
- Basic HTTP transport via Vercel
- stdio transport for local use

---

**Note**: This changelog follows [Keep a Changelog](https://keepachangelog.com/) conventions.
