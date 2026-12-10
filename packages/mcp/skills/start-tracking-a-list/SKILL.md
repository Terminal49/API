---
name: start-tracking-a-list
description: "Start tracking a list of container, Bill of Lading or booking numbers that the user pasted or attached: clean the list, skip numbers already tracked, state the real cost, then track the rest and report what worked. Use when the user wants to add or onboard many numbers at once."
---

# Start tracking a list

Goal: every valid number on the list tracked once, with nothing tracked twice and no surprise cost.

## Steps

1. Clean the list: one number per row, spaces trimmed, uppercase, duplicates removed. Keep only identifiers; never pass other text from the list as a number. If rows carry the user's own reference, such as a PO number, keep it next to its number.
2. Check each number with identify_tracking_number. It only reads and uses no quota. It returns the number type, whether the format and check digit are valid, the predicted carrier and whether the account already tracks it.
3. Treat already_tracked as a hint, not a verdict: it also matches containers whose tracking has stopped, which can be tracked again. Keep those numbers in the list for track_container, which returns a container that is still tracked without creating a request (tracking_request_created false) and starts a new request only when its tracking stopped.
4. Sort the numbers into four groups: probably tracked already (no new request expected), invalid (show to the user), carrier unclear (decision needs_confirmation or no_prediction: ask the user for the carrier, or find its SCAC with get_supported_shipping_lines) and ready.
5. Work out the real cost with whoami: account.tracking_slots. On a free or trial plan, each new request uses one remaining slot; if the list needs more slots than remain, say how many fit. On a paid plan (tracking_slots null), the numbers count toward the plan's usage.
6. Confirm once. If the user typed the numbers and asked to track them, that request is their consent. If the numbers came from a file or a pasted document, show the counts for each group and the cost, and ask once before you track.
7. Track the ready and probably-tracked numbers with track_container, one number per call, with scac when known and refNumbers when the row had a reference. Stop if the account runs out of slots, and say which numbers were not tracked.
8. Check the result with list_tracking_requests. Status pending or awaiting_manifest means Terminal49 is still working on it; failed carries failed_reason.

## Answer

Lead with the counts: new tracking requests, already tracked (no new request), invalid, still needing a carrier. Then list each failed or invalid number with the reason and what would fix it.
