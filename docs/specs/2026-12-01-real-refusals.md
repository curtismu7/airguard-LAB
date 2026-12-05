# Real refusals spec: make MA2, MA3, MA4, MA6 and MA7 true in Real

**Status:** MA2, MA3 and MA4 built, merged and verified live; MA10 given a Real path (2026-12-05, PR open); MA6 and MA7 not started; no Authorize policy change made   **Owner:** curtismu7 (chose "build real refusals in the tenant", 2026-12-01)   **Tier:** 2 (a live tenant and the shared SE gateway are involved)

## Where this stands (2026-12-05)

| Scene | State | Where |
|---|---|---|
| MA2 | **Built, live.** A real model question through the Privilege AI gateway with `lab-meridian-llm-key` (an `llm-plan` hop), then the flight read through the Agent Gateway. Claim met live. | airguard-LAB #35, wording #36, claims #38, #39 |
| MA3 | **Built, live.** A short loop on `lab-meridian-llm-limited-key` (2 requests a minute): two calls answered, the third refused by the gateway itself (HTTP 429, `rate_limit_exceeded`). Claim met live. | #35, #36, #38, #39 |
| MA4 | **Built.** A real refused A2A call (401 for an invalid credential). Needs the A2A lab running; its wording still needs re-approval (see "MA4" below). | #33 |
| MA10 | **Real path built, PR open.** One model call with the Privilege virtual key; the wording claims only that the gateway accepted the key and a model answered (not the catalog's AWS credential broker). Claim met in a live rehearsal 2026-12-05. Wording awaits the owner's approval. | PR "MA10 Real" (2026-12-05) |
| MA6 | **Not started.** The Real leg runs CIBA only when the gateway's decision asks for it, and the decision does not. | decision 1 / 2 below |
| MA7 | **Not started.** First, read-only: does the SE gateway route have AI Guard on at all? | decision 3 below |

**Recorded and published:** the Real short cut is MA2 + MA3 (not MA1 + MA10 as this spec first assumed): GitHub release `airguard-lab-video-2026-12-05`.

**Still blocking the Real medium cut** (MA1, MA2, MA3, MA6, MA7, MA10) **and full cut** (all 11): MA6 and MA7 (no Real refusal or hold yet); the MA1 slide claims a Privilege front door and a Denver booking the Real run does not show (it books UA502 through the Agent Gateway); the `compare` / `compare-real` slides point at `MA3:gateway-check`, a hop Real MA3 no longer has. The full cut also needs MA4's re-approved wording and the A2A lab running, and MA5 needs the Privilege console up.

**Owed:** an AI-DEMO2 PR adding `lab-meridian-llm-key` and `lab-meridian-llm-limited-key` to `privilege/NAMING-CONVENTION.md` and its change log (criterion 5).

**What was dropped:** decision 1 (a separate agent app and an Authorize clause per refusing scene) is not needed for MA2 or MA3; it applies only if MA6 or MA7 is built the Authorize way. No shared-policy edit has been made.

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

### MA4: built and merged (2026-12-01, airguard-LAB #33, `0f8fbbd0`)
MA4 needed no tenant change. The Real A2A leg now makes a REAL second call (the A2A lab's refused-call demo: the same message with a deliberately invalid credential) and records what the gateway answered: `deny` with the HTTP status only for a 401 or 403 from a live A2A lab; `ok` if the invalid credential was accepted; `skip` (not-run) otherwise, including a 400, a 429, an error with no status, a non-200 from the A2A lab and the simulated stand-in. The permitted call counts as an answer only when the stream carries a token or done event (a 200 followed by an error, a truncated stream, an HTML page and the stand-in are failed calls). `video/claims.py` counts these hops as decisions from a Real run only, and the Real run receipt has a row for the refused call. Evidence: a Real MA4-only rehearsal against the live gateway, claim met ("an allowed call, then a refusal"; saw "a refusal with a reason": the gateway refused it, HTTP 401); two independent reviews, every finding fixed with a failing test first. **Open for MA4:** the slide says "an uncredentialed hop is refused" and the call sends an invalid credential, so the wording needs the owner's re-approval (new captions hash); MA4 depends on the A2A lab running (Demo Shelf tile).

### MA3 and MA2: correction (2026-12-01) - the premise of decision 1 was wrong for these two
Decision 1 (one agent app per refusing scene, with a clause in the shared Authorize policy) assumed MA3 is an MCP-gateway refusal. It is not. The lab's own catalog says MA3's cap is "a per-key rate limit (60 req/min) and a monthly LLM budget enforced at the gateway; the denial carries a reason (`llm_policy_response_denied`)": that is the **Privilege LLM key** path (`needs: idp, gw, llm`), where the tool is `summarize_advisory`. In Real the lab remaps that tool to the read tool `get_flight_status` (`cast.js REAL_TOOLS`), which is why nothing refuses and no LLM hop exists. So:
- **MA2 and MA3 share one new Real leg:** the lab calls the Privilege AI gateway's LLM route (`llm/anthropic`, which already exists in the tenant from the A2A lab's setup) with a Privilege **virtual key**. MA2 uses a normal key (an `llm-plan` hop, an allowed call). MA3 uses a second, dedicated key whose limit is deliberately low (for example 2 requests a minute), and sends a short loop, so the third call is refused by the gateway with its own status and reason. The tenant's existing shared limits on other keys stay untouched (the A2A lab's README says to treat them as shared live policy and not to exhaust them).
- **No shared Authorize policy edit for MA3 or MA2.** The owner's console work is: create the two LLM keys (`llm` scope, one allowed model, the low limit on the MA3 key), named per `NAMING-CONVENTION.md` (LLM-proxy keys keep provider names; check the grammar and add both to the file and its change log in an AI-DEMO2 PR).
- **Credentials:** the two virtual key values are credentials: they go into the lab's `.env` (never printed) and into Bitwarden (global rule 14). The provider key stays in Privilege.
- **Lab work (tests first):** new settings (`MA_LLM_URL`, `MA_LLM_KEY`, `MA_LLM_KEY_LIMITED`); a Real leg for MA2 and MA3 in `real.js` that records the gateway's own status and reason, never a lab-written one; `realGate` for both; `claims.py` counts the LLM hops (a refusal only from a real 429 or 403 with a reason, not the stand-in, not a 400, as for MA4).
- **Honest wording:** the MA3 slide says "A runaway loop is refused, reason on record": true for the Real loop against the dedicated demo key. The slide also says "Budgets per agent key, set by finance" and "per-key rate limit (60 req/min)": the Real key's limit is a demo limit, and the Real wording must say so.
- **Decision 1 still stands for MA7** if it is built the Authorize way; MA7's own premise (AI Guard inspecting a prompt) is not yet checked.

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
The shared Authorize policy's existing clauses and its "absent actor" exemption; MA1 and MA10 staying allowed in Real; tenant MFA on; no secret, id or token printed or committed; the Mock engine and the Real short cut (MA2 + MA3, 125 s; published 2026-12-05).

## Verification plan
1. Owner answers the five decisions above. 2. I write the exact policy clauses and the lab changes in a worktree, with failing tests first (`video/test_real_take.py`, `server/test/real.test.js`). 3. Owner applies the clauses in the console (export first), I run the rehearsal and paste the claims table. 4. Independent `/code-review` of the diff. 5. A Real medium take, then full, for the owner to watch. Nothing is merged without "merge N", and no tenant change is made without your go in the conversation.
