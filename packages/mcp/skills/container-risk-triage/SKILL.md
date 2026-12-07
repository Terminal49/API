---
name: container-risk-triage
description: "Find containers at risk of demurrage or detention charges, explain why (last free day, holds, fees) and rank what to do first. Use when the user asks what needs attention, what is at risk, or what to pick up before the last free day."
---

# Container risk triage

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
