# Real video claims rest on what the run showed

**Status:** built (MA10 held back from Real until its own wording is approved)   **Owner:** curtismu7

## Goal
A Real take records a caption only when the live run showed the thing it claims.

## Acceptance criteria
1. A "permit" scene needs its own step, really run and ok: a dispatched tool call (MA1, MA2, MA8, MA11), the registry's answer (MA5); MA2 also its LLM plan. `check("MA1", [])` and a refused agent token are NOT met.
2. A Real MA10 run writes no `credential-swap` step: the lab does not observe the gateway injecting anything. Mock is unchanged.
3. No Real take records the Mock MA10 wording: MA10 stays unmet in Real (so the Real short, MA1 and MA10, cannot be recorded for now).
4. A refused or unreadable registry read, an empty registry and a failed approval request meet no claim and write no ok step.
5. A live rehearsal of MA1 still meets its claim and MA10 is refused.

## Unhappy paths
Empty run, only skipped steps, refused token, refused registry read, tool error (tool step not ok), simulated hops (already refused).

## Out of scope
Proving credential injection or brokering. Other caption statements no step can show (MA1's front-door and filtering lines, MA8's redaction, MA11's SIEM entry).

## Must not break
Mock takes and the Mock engine's chain; MA3, MA4, MA6, MA7 claim rules.

## Verification
Unit tests (claims, Real run), live rehearsal MA1 and MA10, independent review, owner approves the merge.
