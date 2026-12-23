# MCP Directory Preflight

Run these checks before submitting or editing a Terminal49 directory listing.

## Update Claude's published listing

1. Open the [existing connector](https://claude.ai/directory/manage/terminal49)
   in the owning organization. Check pending edits and reviewer feedback first.
   Keep the name, slug, OAuth settings and universal URL unchanged.
2. Compare the connected server's tools with
   [the portal reference](../../claude-connector-submission.json). This file
   supplies copy and names for the editor. GitHub does not upload it to Claude.
   Verify the default set of 31 tools (26 reads and five writes) and three
   prompts. The optional tracking lifecycle tools and direct-installation
   feedback pilot are outside this OAuth listing.
3. Edit the description, categories, tool names and prompt names. Remove
   `get_container_transport_events` if still listed. The replacement is
   `get_container` with `events.timeline`. Include document access, record
   changes, account requirements and trade intelligence availability.
4. Check the links, both icons, support contact and privacy disclosures.
   Verify account access, quota use and write previews in an authorized test
   account. Do not certify tests that have not run. Notify Anthropic of material
   changes under the [directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).
5. Save and submit the [listing edit for review](https://claude.com/docs/connectors/building/managing-your-listing).
   After approval, compare the [public card](https://claude.com/marketplace/connectors/terminal49)
   with the portal reference again. A successful deployment or MCP Registry
   publication does not update the card. If the editor cannot apply the change,
   email `mcp-review@anthropic.com` with the listing URL and discrepancy.
6. Check the separate [plugin submission](https://claude.com/docs/plugins/submit).
   It tracks the `plugins/terminal49` folder of `Terminal49/agent-plugins`.
   Verify the tracked branch or tag, check for new commits after a release,
   and review the scan and publication status. Pair it with the existing
   connector in the same organization when available.

## Verify the server

- [ ] Run `npm run test --workspace @terminal49/mcp -- --run`,
      `npm run build --workspace @terminal49/mcp`, and
      `npm run lint --workspace @terminal49/mcp`.
- [ ] Confirm every tool has a non-empty `title`, `readOnlyHint`, and
      `destructiveHint`. Confirm the only write tools in the default toolsets
      are `track_container`, `set_party_role`, `set_custom_field`,
      `update_record`, and `create_custom_field_definition`, that only
      `set_party_role`, `set_custom_field`, and `update_record` are destructive
      (they detach parties, overwrite or clear field values, and remove
      reference numbers or tags), and that every tier C tool is
      destructive and takes an optional `confirmation_token`. CI enforces all
      of this in
      [`annotations.test.ts`](./src/annotations.test.ts).
- [ ] Before a ChatGPT resubmission, confirm every tool on the dashboard's
      **MCPs** tab has the annotations and justifications from
      [`chatgpt-app-submission.json`](../../chatgpt-app-submission.json). OpenAI
      holds new tools until they're approved, so rescan after each deploy.
- [ ] Confirm tool names remain at most 64 characters, list `page_size` stays
      bounded to 1–25, and the advertised `include` choices/defaults remain
      lean. CI locks these contracts in
      [`protocol-compat.test.ts`](./src/protocol-compat.test.ts).
- [ ] Compare the live `tools/list` response with the tool reference in
      `docs/mcp/home.mdx`. Confirm parameter names, required fields, defaults,
      limits, and descriptions match.
- [ ] Confirm the live connector still uses HTTPS, OAuth, and Streamable HTTP
      at `https://mcp.terminal49.com`. CI checks the locked submission metadata
      and exercises the protocol surface over Streamable HTTP in the annotation
      and protocol-compatibility tests.
- [ ] Confirm the tool surface stays task-specific with no catch-all request
      tool such as `api_request`.
- [ ] Confirm tools and server instructions request only their declared
      parameters—not chat history, conversation context, or user memory. CI
      rejects conversation- or memory-shaped arguments and instructions in
      [`protocol-compat.test.ts`](./src/protocol-compat.test.ts).
- [ ] Inspect successful tool results and server/tool instructions. They must
      not contain `_agent_steering`, `_response_contract`,
      `presentation_guidance`, `suggested_follow_ups`, or `suggested_tools`.
- [ ] Exercise validation, not-found, entitlement, and upstream failure cases.
      Each known failure must identify its cause and next action; do not wrap
      non-retryable failures in a generic retry message.
- [ ] Confirm `track_container.number` is required and `get_container`
      always returns the full `events.timeline`, each event with `reported_at`.
- [ ] Recheck the [privacy policy](https://terminal49.com/privacy) and MCP data
      practices: tools access the authenticated private account, use only tool
      arguments, and only the five write tools above change data.
- [ ] Populate and run `mcpdemo` with at least three working prompts. Exercise
      every tool in MCP Inspector and a Claude custom connector; use the
      [live eval](./eval/README.md) as the automated baseline.
- [ ] Review the results against Anthropic's
      current [submission requirements](https://claude.com/docs/connectors/building/submission)
      and [Software Directory Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).
      Resolve every failure before resubmitting.
