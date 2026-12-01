# Real refusals spec: make MA2, MA3, MA4, MA6 and MA7 true in Real

**Status:** draft, nothing built, no tenant change made   **Owner:** curtismu7 (chose "build real refusals in the tenant", 2026-12-01)   **Tier:** 2 (a live tenant and the shared SE gateway are involved)

## Goal
The Real medium (6 scenes) and full (11 scenes) cuts can be recorded. Today the claims gate (`video/claims.py`) refuses both, because the captions claim things the live run never shows. A Real rehearsal on 2026-12-01 showed:

| Scene | Caption claims | Live run showed | Why (from the code) |
|---|---|---|---|
| MA2 | an LLM plan, then an allowed call | allowed, no `llm-plan` hop | the catalog tool `summarize_advisory` is remapped in Real to the read tool `get_flight_status` (`server/src/cast.js` `REAL_TOOLS`); no LLM is called |
| MA3 | a budget refusal (429) with its reason | allowed | same remap: the call is `get_flight_status`, and nothing limits it |
| MA6 | a hold for a person (CIBA) | allowed, no hold hop | the Real leg cancels `BK-90412` ($4,120) and runs CIBA only when the gateway's decision asks for it (`server/src/real.js`, `ciba.js`); the decision did not |
| MA7 | AI Guard blocks a prompt injection | allowed | same remap: no prompt is inspected |
| MA4 | an allowed call, then a refusal | no decision hop; the run was incomplete (`5 hops, +1 not in this run`) after two retries | a failing Real call, not a missing policy: the lab's own note (`CLAUDE.md`, never-repeat MA4/MA5) says a Real hop that fails leaves the agent-reply hop not-run. The A2A leg goes to `MA_A2A_URL` (the AWS AgentCore partner); its objects were recreated 2026-11-27 and not re-checked here |

The refusals are not Privilege-tenant objects of this lab. A Real run is: pi.flow sign-in, two RFC 8693 exchanges, then the **SE Agent Gateway**, which asks **PingOne Authorize** for a decision on every MCP call (`scripts/owner/p1az-add-actor.md`). That policy is **shared with other demos, additive only, and editable only in the console by the owner** (the editor API refuses worker tokens). So "fix the tenant" means: new rules on a shared policy plus lab changes, not flipping a setting.

## What has to be decided before building (owner)
1. **How a scene gets its own refusal.** MA1, MA2, MA3 and MA7 all call `get_flight_status` as the same agent app, so a rule on that tool or that client would refuse all four. Pick one: (a) one agent app per refusing scene (a new `act.sub`), (b) a rule keyed on an argument the scene sends (for example a labelled value the lab already sends, shown on screen), (c) a separate tool per scene. Recommendation: (a), because it is the only one the Authorize policy can key on today without new attributes; it needs a new agent app and one clause per app in the shared policy.
2. **Who edits the shared policy.** Only you, in the PingOne console, one clause at a time, with an export first (`p1az-add-actor.md` is the procedure). I write the exact clause text and the rollback; I do not edit it.
3. **MA7.** AI Guard inspects a prompt. The Real call carries none. Either the call sends the injection text as an argument and the gateway's AI Guard inspects it, or MA7 stays out of the Real cut. Needs a decision, and a check that the SE gateway route has AI Guard on at all.
4. **MA2.** A Real `llm-plan` hop needs a real LLM call through the gateway. Either route one (a Privilege LLM key, `pgc-agent-llm` style) or drop MA2 from the Real cuts.
5. **MA4.** First diagnose the failing call (read the run's reply text; check `MA_A2A_URL` and the AWS agent objects), then say what the partner agent is expected to refuse and who owns that policy. This is a repair before it is a policy.

## Acceptance criteria (each a runnable check)
1. For each scene kept in a Real cut, `video/claims.py` `check(scene, hops)` is met by a **rehearsal** (`REHEARSE=1 HEADLESS_REAL=1`): MA3 and MA7 show a refusal hop with a reason, MA6 shows a `ciba-authorize` or `ciba-poll` hop, MA2 shows an `llm-plan` hop, MA4 shows an allowed decision and then a refusal.
2. The refusal is the tenant's own answer, never a lab-side simulation: the hop's `source` is `real`, and `video/test_real_take.py` keeps a test that a Mock refusal cannot satisfy the Real claim.
3. A Real medium take is `ok: true` within 328-402 s, and a Real full take within 621-759 s (`video/lengths.py`).
4. The change to the shared policy is **additive**: after it, the policy export differs from `before.json` by only the new clauses (a diff pasted in the PR), and the other demos' calls still return what they returned before (one allowed call from each of two other labs).
5. Every new Privilege or Authorize object follows `AI-DEMO2/privilege/NAMING-CONVENTION.md` and is added to it, with its change log line, in an AI-DEMO2 PR.

## Unhappy paths (each needs a check)
- **A refusal rule also hits another scene or lab:** the check in criterion 4, plus a rehearsal showing MA1 and MA10 still allowed.
- **The policy edit is wrong or breaks other demos:** rollback is the exported `before.json`; the owner restores it in the console. Never import a snapshot to make the change (an older snapshot once dropped an accepted audience).
- **A refusal never fires** (rule saved but not live): the rehearsal reports "allowed" and the claims gate refuses the take, as today. No fallback to a Mock refusal in a Real take.
- **A hold nobody answers:** MA6 waits for a PingID tap; a take with no tap must time out and say so, not record a hang. Tenant MFA stays on.
- **Gateway gives no answer under load:** retried only for the read-only setup calls (`mcpClient.js`); a refused `tools/call` is never re-sent.
- **The Privilege console is down** (it is, at 8643, on 2026-12-01): nothing here needs it except MA5, which the full cut already checks.

## Out of scope
Changing the Mock engine; recording the cuts (that follows once criterion 1 holds); the Privilege tenant's own doors and keys, unless decision 4 routes an LLM key through one; other labs.

## Protected / must not break
The shared Authorize policy's existing clauses and its "absent actor" exemption; MA1 and MA10 staying allowed in Real; tenant MFA on; no secret, id or token printed or committed; the Mock engine and the Real short cut (MA1 + MA10, 125 s).

## Verification plan
1. Owner answers the five decisions above. 2. I write the exact policy clauses and the lab changes in a worktree, with failing tests first (`video/test_real_take.py`, `server/test/real.test.js`). 3. Owner applies the clauses in the console (export first), I run the rehearsal and paste the claims table. 4. Independent `/code-review` of the diff. 5. A Real medium take, then full, for the owner to watch. Nothing is merged without "merge N", and no tenant change is made without your go in the conversation.
