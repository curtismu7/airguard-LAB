# Run observability (rule 27) in AirGuard Airlines (airguard-LAB) spec

**Status:** built, local, not pushed   **Owner:** Curtis decides the open points below   **Tier:** 2 (colleagues and the recorded videos use this lab)
**Written:** 2026-11-30. Procedure: `AI-DEMO-Standalone/shared/run-observability/ADDING-TO-A-LAB.md`. Reference labs: `a2a-lab-LAB` (core only).

## Goal
After a run, the Run page shows what each of the six layers (person, agent, Authorize, Privilege, agent gateway, resource server) decided for THIS run, in order, each row tagged with where it came from. Today the lab has hops but no rule-27 panel, so the recorded video has no honest data for its observability slide, and the receipt slide (video program idea 6) has nothing to draw.

## What the lab really has, per layer
This lab reads **no product logs** (no Elasticsearch, no Docker socket). So no row is ever `logged`. A layer with no row is `not-logged` and says that this lab reads no logs.

| Layer | Mock (origin `simulated`, the mock computed it) | Real (origin `response`, an answer the lab received; never `logged`) |
|---|---|---|
| Person | `sign-in` (persona picker, no password), `consent` (may_act), CIBA approval requested / granted on the mock phone | `sign-in` (PingOne pi.flow answer), CIBA bc-authorize / poll |
| Agent | `actor-token`, token exchanges (`act` present, or a staged missing act = `info`), A2A exchanges, ID-JAG | `actor-token`, `token-exchange` 1 and 2 |
| Authorize | `authorize-decision` (PERMIT = allowed, DENY = refused, obligation = `info`), `intent-binding-verified`, `a2a-mismatch-probe`, `step-up`, `hitl-receipt` | `authorize-decision`, read from the gateway's answer to tools/call (a 401 or no answer is `info`, not an Authorize decision) |
| Privilege | AI Guard verdict on MA7 (`blocked`, or passed), `privilege-gateway-leg`, `credential-swap`, agent registry lookup | agent registry read (MA5). NOT the lab-narrated MA10 `credential-swap` |
| Agent gateway | `gateway-check` (its checks: allowed, or refused with the failing check), the two 401 challenges (`info`, expected), `tools-list`, `vault-key-inject`, `api-key-swap` | `gateway-check` (initialize + tools/list), A2A message through the gateway |
| Resource | `tool-dispatched`, `api-call` | `tool-dispatched` (the MCP server ran it, or answered with an error = refused). NOT `api-call`: the lab never sees that call |

Never narrated: hops marked skip or not-run; `tool-refused` and `tool-held` (consequences, already shown by the refusing layer); the Real `a2a-mismatch-probe` (the lab's own instruction, not a call) and Real MA10 `credential-swap` (the lab's narration, no observed event); the Real MA11 SIEM read (read by the lab's own evidence panel, not this one).

**Time.** The lab's mock clock is a fixed 2026-01-01 (hops carry no real time) and Real hops carry none either. Each run's events are computed once, from the run's own hop list, and stamped once with the wall-clock time the lab recorded them. Rows of one run therefore share one timestamp and keep hop order. The README says "time = when the lab computed it".

## Decisions made (conservative; the owner can change them)
1. **Core only**, no readers file (no `fetch`, no socket, no safety-test exemption, no `RUN_OBS_*` setting, no Docker socket).
2. **The record travels inside the run answer** (`run.runObservability`), not on a new route. The page already keeps one result per use case, vertical, persona and mode, so the panel can never show a Mock record under Real.
3. **The panel's `source` is the mode of what ran** (`run.mode`: `live` = real, else mock), not the toggle: in Real mode a use case can stay Mock (rule 19, hop-by-hop) and its record is then `simulated` and labelled Mock.
4. **Stdout**: one line per decision, `<iso> airguard-lab decision step=<s> actor=<id> result=passed|stopped|unclear run=<id>`, every value sanitised to `[A-Za-z0-9._:/@-]`, step names chosen to contain none of the words the shared matchers read (refused, denied, token, audience, scope ...).

## Acceptance criteria (each a runnable check)
1. `node scripts/run-observability-checkPin.mjs .` prints ok; an edited vendored byte fails `scripts/run-observability.pin.test.mjs`; no readers file, no `docker.sock`, no `RUN_OBS_` in compose or `.env.example`.
2. A Mock run of every `MA*` use case returns a `runObservability` record whose `assertRunObservability` problem list is empty, `source: "mock"`, every row `simulated`, six layers named, and no layer claims a row the hops do not support.
3. A Real run against the fake PingOne and fake gateway (`server/test/real.test.js` harness) returns `source: "real"`, every row `response` or `not-logged`, none `logged` or `simulated`, `assertRunObservability` empty, and the reasons say the lab reads no logs.
4. A Real-mode use case that stays Mock returns a Mock record.
5. Each decision writes exactly one stdout line; `classify()` returns null for every line kind under every product; a hostile persona or use-case value cannot add a second line or a second `key=value`.
6. No token, password or secret in the record or the lines (scanned by `assertRunObservability` and a direct scan).
7. Page: the panel shows under the Run in Mock and Real, mode flip does not carry a record across, empty state before a run, `source` prop is the run's mode. Playwright, 1280 and 375 wide, light and dark, a long name, a refused run (MA3 or MA7) and a permitted run (MA1), screenshots read.
8. `npm test` (server, web, scripts) and `npm run build` pass; `scripts/check-no-ai-attribution.sh` clean.

## Unhappy paths
- Record build throws (`RunObsError` or anything): the run still returns; `runObservability` is `{ error, message }` (rule 23) and the page shows it; the error is logged to stderr as code and message only.
- No run yet: the panel shows its "Run the demo" empty state.
- A refused or held run (MA3, MA7, MA6): rows show the refusal; the layers after it are `not-logged` with the reason "the call was stopped earlier".
- Real run that stops early (no act claim, gateway unreachable, not listed): rows only for hops that ran; outcomes `info` when the answer is not a policy decision.
- Hostile or very long names in `said`, persona or use case: masked and capped by the collector; stdout values sanitised.
- Guided use case (MA9): no engine hops, so every layer `not-logged` with "a guided page, nothing ran".

## Out of scope
Reading product logs (Real `logged` rows, readers file, Elasticsearch); real per-hop timestamps (needs a change in `real.js`); the receipt adoption in the video (`video/` is not touched: follow-up in the report); changing any hop, scope, toggle or Real behaviour; the shared canonical files.

## Protected / must not break
Rule 19 toggle and `GET /api/info`; Real never gets a Mock row and Mock never a Real row; the 11 scenes and their hop order (engine tests); `res.json` masking; the vendored pins; the hosted build stays Mock only.

## Verification plan
Server `node --test test/*.test.js` (plus the Real fakes), web `vitest`, `node --test scripts/*.test.mjs`, build; mutation checks (a simulated row tagged logged, mode ignored, a refusal word in the line, an invented event, a vendored byte edited, an unpinned file added); Playwright against a local server on its own port (Mock) and against the Real fakes. Heavy runs via `air-test`; local only if it exits 3 (said in the report). Go-ahead: the owner, before push, PR, merge or deploy.
