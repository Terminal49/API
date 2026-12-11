---
name: portfolio-status-report
description: "Build a status report across all tracked containers, or one customer's: where they are, what arrives in the next week, what is ready for pickup and what is at risk. Use for weekly updates and questions such as how are my shipments doing."
---

# Portfolio status report

Goal: a report the user can read in a minute and forward to a customer or a manager. This workflow only reads.

## Steps

1. Scope. If the user names a customer, resolve it with list_parties and filter with advanced_filters.customer_id on every call below. The period defaults to the next 7 days; use the user's period if they give one.
2. Snapshot: summarize_containers with group_by current_status. Only actively tracked containers count, as on the dashboard; say so.
3. Arriving: summarize_containers with arrival bounds for the period chosen in step 1, such as [">=today", "<=7.days.from_now"] for the default 7 days, and group_by pod_terminal.
4. Ready for pickup: summarize_containers with current_status Available and group_by pod_terminal. Discharged but not picked up is current_status "Available,Not available,At Terminal,Awaiting Inland Transfer", with the same grouping.
5. At risk: summarize_containers with requires_attention true and group_by pickup_lfd_date. For the five most urgent, list_containers with requires_attention true and sort attention_priority. For a deeper look, the container-risk-triage skill covers this.
6. Every summarize_containers call needs a group_by. Use summarize_containers for every "how many" and list_containers only for "which ones". list_containers pages hold 25 rows: if links.next exists, the list is partial, so say so or keep paging.

## Answer

- Lead with the takeaway in one sentence, and name the period.
- Then four short sections: Snapshot (counts by status), Arriving (by terminal), Ready for pickup, At risk (count, plus the top five with their LFD).
- Round numbers and keep each line to one fact.
