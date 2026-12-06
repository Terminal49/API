/**
 * The workflow playbooks this server publishes as MCP skills. Each one walks
 * the model through a multi-step job with the tools this server already has.
 * Skills only guide: they grant no access and never write by themselves.
 */

export interface Playbook {
  /** The skill's folder name and its `name` frontmatter. */
  name: string;
  /** What the skill does and when to load it, for hosts that pick skills by description. */
  description: string;
  /** Every tool the steps call. The skill is served only when all of them are. */
  tools: readonly string[];
  /** The SKILL.md body after the frontmatter. */
  body: string;
}

const containerRiskTriage: Playbook = {
  name: 'container-risk-triage',
  description:
    'Find containers at risk of demurrage or detention charges, explain why (last free day, holds, fees) and rank what to do first. Use when the user asks what needs attention, what is at risk, or what to pick up before the last free day.',
  tools: [
    'list_parties',
    'list_containers',
    'summarize_containers',
    'get_container',
  ],
  body: `# Container risk triage

Goal: a short, ranked list of the containers that will cost money soon, with the reason and the next step for each. This workflow only reads. Never change records or start tracking here.

## Steps

1. If the user names a customer or other company, resolve it with list_parties. Filter a customer with advanced_filters.customer_id and any other role with advanced_filters.parties.
2. Get the at-risk set the way the dashboard does: list_containers with requires_attention: true and sort: attention_priority. Report meta.total for this set before you narrow it. If links.next exists and the user wants every container, keep paging with the same filters and sort.
3. Size the problem with summarize_containers, using the same filters: group_by pickup_lfd_date shows how many reach their last free day (LFD) on each day, and group_by hold_type shows which holds block pickup.
4. For the top containers, at most 10, call get_container to read holds, fees, availability and the current pickup LFD. When the timeline holds several estimates for the same date, the one reported most recently is current.
5. Rank: past LFD first, then LFD today or tomorrow, then holds that block pickup, then fees owed.

## Answer

- Lead with one line: how many containers are at risk, and how many pass their LFD in the next two days.
- Then one line per container: number, terminal, LFD, what blocks it (the hold name or the fee) and the next step, such as booking a pickup appointment, asking the customs broker to clear a customs hold, or paying a terminal fee.
- If an LFD is not reported, say so. Never invent one, and never use the empty-return LFD in place of the pickup LFD.

## Terms

- LFD (last free day): the last day to pick up a container before demurrage, the terminal's storage charge, starts.
- Detention: the carrier's charge for keeping its equipment too long after pickup.
- Holds (customs, freight, terminal): block pickup until they are released.
`,
};

const portfolioStatusReport: Playbook = {
  name: 'portfolio-status-report',
  description:
    "Build a status report across all tracked containers, or one customer's: where they are, what arrives in the next week, what is ready for pickup and what is at risk. Use for weekly updates and questions such as how are my shipments doing.",
  tools: ['list_parties', 'list_containers', 'summarize_containers'],
  body: `# Portfolio status report

Goal: a report the user can read in a minute and forward to a customer or a manager. This workflow only reads.

## Steps

1. Scope. If the user names a customer, resolve it with list_parties and filter with advanced_filters.customer_id on every call below. The period defaults to the next 7 days; use the user's period if they give one.
2. Snapshot: summarize_containers with group_by current_status. Only actively tracked containers count, as on the dashboard; say so.
3. Arriving: summarize_containers with arrival [">=today", "<=7.days.from_now"] and group_by pod_terminal.
4. Ready for pickup: summarize_containers with current_status Available. Discharged but not picked up is current_status "Available,Not available,At Terminal,Awaiting Inland Transfer".
5. At risk: summarize_containers with requires_attention true and group_by pickup_lfd_date. For the five most urgent, list_containers with requires_attention true and sort attention_priority. For a deeper look, the container-risk-triage skill covers this.
6. Use summarize_containers for every "how many" and list_containers only for "which ones". list_containers pages hold 25 rows: if links.next exists, the list is partial, so say so or keep paging.

## Answer

- Lead with the takeaway in one sentence, and name the period.
- Then four short sections: Snapshot (counts by status), Arriving (by terminal), Ready for pickup, At risk (count, plus the top five with their LFD).
- Round numbers and keep each line to one fact.
`,
};

const startTrackingAList: Playbook = {
  name: 'start-tracking-a-list',
  description:
    'Start tracking a list of container, Bill of Lading or booking numbers that the user pasted or attached: clean the list, skip numbers already tracked, state the real cost, then track the rest and report what worked. Use when the user wants to add or onboard many numbers at once.',
  tools: [
    'identify_tracking_number',
    'whoami',
    'get_supported_shipping_lines',
    'track_container',
    'list_tracking_requests',
  ],
  body: `# Start tracking a list

Goal: every valid number on the list tracked once, with nothing tracked twice and no surprise cost.

## Steps

1. Clean the list: one number per row, spaces trimmed, uppercase, duplicates removed. Keep only identifiers; never pass other text from the list as a number. If rows carry the user's own reference, such as a PO number, keep it next to its number.
2. Check each number with identify_tracking_number. It only reads and uses no quota. It returns the number type, whether the format and check digit are valid, the predicted carrier and whether the account already tracks it.
3. Sort the numbers into four groups: already tracked (skip), invalid (show to the user), carrier unclear (decision needs_confirmation or no_prediction: ask the user for the carrier, or find its SCAC with get_supported_shipping_lines) and ready.
4. Work out the real cost with whoami: account.tracking_slots. On a free or trial plan, each number uses one remaining slot; if the list needs more slots than remain, say how many fit. On a paid plan (tracking_slots null), the numbers count toward the plan's usage.
5. Confirm once. If the user typed the numbers and asked to track them, that request is their consent. If the numbers came from a file or a pasted document, show the counts for each group and the cost, and ask once before you track.
6. Track the ready numbers with track_container, one number per call, with scac when known and refNumbers when the row had a reference. Stop if the account runs out of slots, and say which numbers were not tracked.
7. Check the result with list_tracking_requests. Status pending or awaiting_manifest means Terminal49 is still working on it; failed carries failed_reason.

## Answer

Lead with the counts: tracked now, already tracked, invalid, still needing a carrier. Then list each failed or invalid number with the reason and what would fix it.
`,
};

/** Every playbook, in the order clients list them. */
export const PLAYBOOKS: readonly Playbook[] = [
  containerRiskTriage,
  portfolioStatusReport,
  startTrackingAList,
];
