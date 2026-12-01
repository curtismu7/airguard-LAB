# Real refusals spec: make MA2, MA3, MA4, MA6 and MA7 true in Real

**Status:** decisions 1-5 answered by the owner 2026-12-01; nothing built, no tenant change made   **Owner:** curtismu7 (chose "build real refusals in the tenant", 2026-12-01)   **Tier:** 2 (a live tenant and the shared SE gateway are involved)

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

## Decisions (owner, 2026-12-01) and what each needs
1. **A separate agent app per refusing scene** (chosen). MA1, MA2, MA3 and MA7 all call `get_flight_status` as the same agent app, so a rule on that tool or client would refuse all four; a new app has its own `act.sub`. Needs: one new agent app each for MA3 and MA7 (and MA6 if its hold needs one), created with `scripts/owner/pingone-real-setup.mjs` style tooling; one clause per app in the shared policy; the lab reads a per-scene agent client id (new `MA_*` names, in the lab's `.env`, never printed).
2. **The owner edits the shared policy** (the procedure is `scripts/owner/p1az-add-actor.md`: export first, additive only, one clause at a time, never import a snapshot). I write the exact clause text, the diff check and the rollback. I do not edit it.
3. **MA7: send the injection text and let AI Guard inspect it** (chosen). The call carries the labelled attack text as an argument. **First check, read-only:** the SE gateway route has AI Guard on at all. If it does not, this decision cannot be built and MA7 stays out of the Real cut until it is.
4. **MA2: route a real LLM call through the gateway** (chosen). A Privilege LLM key so the run has an `llm-plan` hop. New tenant objects, named per `AI-DEMO2/privilege/NAMING-CONVENTION.md` (an LLM-proxy key keeps its provider name, e.g. `pgc-agent-llm`); the convention's system word for this lab (`meridian`) is checked first, and the convention and its change log are updated in an AI-DEMO2 PR.
5. **MA4: diagnose first** (chosen). Done 2026-12-01, read-only: see "MA4 finding" below.

## MA4 finding (2026-12-01, read-only; corrected after a rehearsal)
The Real MA4 run is incomplete ("The partner agent call did not complete"), and the cause is not a policy. `MA_A2A_URL` points at the shared lab proxy (`local.ping-devops.com:8443`, route `privilege-a2a/aws-agent`), and that route is served by the **privilege-a2a-anthropic-demo-LAB** container (`shared/lab-proxy/nginx.conf`, `privilege-a2a-anthropic-demo-lab-main-1:6881`). **That container does not exist** (not running, not even stopped), so the proxy answers 502 with its "Lab not running" page, from the host and from inside the lab container alike (the container resolves the proxy host to the host gateway, as `docker-compose.yml` intends). A MA4-only Real rehearsal with the Privilege agent `connected` and its proxy `READY` failed in the same way, so the disabled agent seen earlier the same day was a separate problem (it also kept the console, port 8643, down for MA5; the console still answered 000 after the agent reconnected, because the desktop app has to be open and signed in).

**Fix:** start the A2A lab through its Demo Shelf tile (owner rule: restart demos through the shelf; check the header count first, because a start at the 10-demo cap stops the oldest running demo), then re-run the MA4 rehearsal. Only if the run completes and still shows no refusal does MA4 need a policy.

### MA4 after the A2A lab was started (2026-12-01, Real rehearsal)
The A2A lab was started through the Demo Shelf (its four containers healthy; the route now answers the lab, not the proxy's "Lab not running" page). The MA4 Real rehearsal then **completed**: "The partner agent answered through the gateway", allowed, no "+1 not in this run". The claim is still not met ("an allowed call, then a refusal"; saw "no decision hop at all"), for two reasons that are in the lab, not the tenant: (1) the Real A2A leg (`server/src/real.js`, around the `a2a-protocol-*` hops) records only the permitted call, and `video/claims.py` counts decisions only from `authorize-decision` and `gateway-check` hops, so the permitted call is invisible to it; (2) the caption's "an uncredentialed hop is refused" has no Real call behind it, because the leg never makes an uncredentialed second call. The gateway does refuse a missing credential (the run-observability reader has a `pgw-auth-rejected` row for "authorization header missing"), so a real second call without the bearer would give a real refusal with a reason. **Proposed, no shared-policy change:** the leg makes that second call and records the gateway's own answer as a decision hop; `claims.py` counts the A2A hops. To be confirmed before building: what the A2A lab's endpoint answers to an uncredentialed message (a probe could invoke the agent, so it is done with the lab's own test double first).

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
