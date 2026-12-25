# Navigation And Information Architecture

Use this guide when editing `docs/docs.json`, landing pages, cards, cross-links, and page placement.

## Navigation model

The Documentation tab has one menu item per product: Platform, SDK, DataSync, and Migrate to T49. The API Reference tab holds REST API and TypeScript SDK. MCP & Agents, Data Coverage, and Changelog are separate tabs.

Groups in the Platform menu item:

- Getting Started: tutorials and first success.
- Tracking Fundamentals: concepts and core workflow explanations, including container statuses and holds, fees, and last free day.
- Working with the API: related resources, filtering, and rate limits.
- Webhooks & Events: webhook concept, setup how-to, event reference, payload reference, and best practices.
- Use Case Guides: how-to guides for one outcome, such as last free day alerts, rail data, route data, or ETA changes.
- Documents, and Customers & Parties: how-to guides for those objects.
- Integrations & Embeds: tracking widget, container map, dashboard links, and Excel formulas.
- Account & Billing: pricing and entitlements.

API Reference pages are endpoint or SDK lookup only.

## Canonical links

Internal links in MDX content must be root-relative paths that match the file path under `docs/`: `/api-docs/...`, `/sdk/...`, `/datasync/...`, `/mcp/...`, or `/updates/...` (e.g., `/api-docs/webhooks/overview` for `docs/api-docs/webhooks/overview.mdx`). Never add a `/docs/` prefix — hosting adds it, and prefixed links break on the published site. Anchors must match a real heading in the target file.

Inside `docs/docs.json`, page IDs use the same convention: the file path under `docs/` without the extension and without any `/docs/` prefix.

## Cross-linking rules

- Tutorial pages link to the next tutorial step and deeper references.
- How-to pages link to exact API reference endpoints.
- Reference pages link to related how-to or concept pages, but do not depend on them for required facts.
- Concept pages link to implementation guides and exact references.
- Landing pages should route by reader task, not internal taxonomy alone.

## Missing pages

If a page points to a nonexistent route:

1. Create the missing page if the target is a real documentation need.
2. Otherwise remove or replace the link.
3. Add the new page to `docs/docs.json`.

## Checklist

- Is the page in the right section for its job?
- Are related pages findable within one or two clicks?
- Are card links and markdown links canonical?
- Did new pages get added to `docs/docs.json`?
- Did generated or API reference pages avoid hand-written navigation drift?
