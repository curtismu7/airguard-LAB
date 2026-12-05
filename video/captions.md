<!--
  All the WORDING for the mock-first AirGuard Airlines recording. Edit the text under each heading — nothing else needs to change.
  take.py reads this file and fills in the live values (a hop count, a verdict) around whatever you write here; it never
  touches this file itself. SCRIPT.md is the source for every claim below. The heading names are the loader's contract
  ("# Opening Slide" / "# Closing Slide" / "# Slide: <key>" / "# Step: <key>" with "## Title"/"## Text"/"## Lead"/"## Verdict"/
  "## Column A: ..."/"## Column B: ..."); editing the WORDS is always safe. "---" separates sections; keep those.
-->

# Opening Slide

## Header
AirGuard Airlines: agents on a trust plane

## Title
Agents act on their own. Who watches them?

## Lead
Give every agent the keys, or put a trust plane in between: this lab, simulated here.

## Column A: The obvious way
- Agents hold real credentials
- Nothing decides or records

## Column B: This demo: a trust plane
- Every call proves who it is
- The gateway checks; audit comes free

## Verdict
A sample: every hop comes from the demo's mock engine.

---

# Slide: opening-short

## Header
AirGuard Airlines: agents on a trust plane

## Title
Agents act on their own. Who watches them?

## Lead
A trust plane between every agent and everything it touches.

## Column A: The obvious way
- Each agent holds real credentials

## Column B: This demo: a trust plane
- Every call is checked and recorded

## Verdict
This cut is a sample: the simulated rehearsal, every hop produced by the demo's mock engine.

---

# Slide: ma1

## Title
MA1 · The passenger books — MCP through one front door

## Lead
All tools sit behind one address, the Privilege gateway, with security enforced first.

## Column A: Products used
- PingOne SSO
- Ping Gateway (the front door)
- PingOne Authorize
- PingOne Privilege

## Column B: The value
- One address, not one per tool
- Tool list filtered to this caller
- Every hop decided and recorded

## Verdict
One front door; nothing reachable that was not permitted.

---

# Slide: ma2

## Title
MA2 · The copilot picks a brain — LLM routing and virtual keys

## Lead
Model choice becomes a policy decision, and provider keys never live in an app.

## Column A: Products used
- PingOne SSO
- Ping Gateway (LLM routing)
- PingOne Privilege (model limits)

## Column B: The value
- The right model for the right task
- No provider key in any app or laptop

## Verdict
Routing turns spend into policy; virtual keys make theft a non-event.

---

# Slide: ma3

## Title
MA3 · The CFO sleeps at night — budgets and rate limits

## Lead
A runaway batch job could burn six figures overnight. Rate limits stop it in seconds.

## Column A: Products used
- PingOne SSO
- Ping Gateway (limits, budgets)
- PingOne Privilege (per-key budgets)

## Column B: The value
- Budgets per agent key, set by finance
- A runaway loop is refused, reason on record

## Verdict
A runaway agent dies mid-loop; spend has a ceiling.

---

# Slide: ma4

## Title
MA4 · A partner agent from AWS — A2A across the trust boundary

## Lead
A partner's agent from Amazon Bedrock AgentCore, outside the network, still needs a registered identity.

## Column A: Products used
- PingOne SSO
- Ping Gateway
- PingOne Privilege

## Column B: The value
- Delegated access, never copied credentials
- Who acts, and for whom, is checked every hop
- A hop without a valid credential is refused

## Verdict
Trust crosses the boundary as identity, not a shared secret.

---

# Slide: ma5

## Title
MA5 · Every agent has a badge — the Agent Registry

## Lead
Every agent has a named owner and custodian before it ever runs.

## Column A: Products used
- PingOne SSO (the custodian)
- PingOne Privilege (the Agent Registry)

## Column B: The value
- A named owner for every agent
- Keys are write-only, even to admins
- "What did agent-7 do at 9:31?" is one query

## Verdict
No badge, no action; with one, it is accountable.

---

# Slide: ma6

## Title
MA6 · The $4,000 refund — CIBA with PingID approval

## Lead
A $4,120 refund proposed by the agent: policy puts a human in the loop by value.

## Column A: Products used
- PingOne SSO
- Ping Gateway
- PingOne Authorize
- PingID

## Column B: The value
- Approval by amount, set in policy
- The same PingID as workforce sign-in
- No browser, no redirect URI

## Verdict
Money moves only when a person says so.

---

# Slide: ma7

## Title
MA7 · The attack — AI Guard blocks prompt injection

## Lead
A real attack pasted into a real airline chat, inspected before the model sees it.

## Column A: Products used
- PingOne SSO
- Ping Gateway
- Ping AI Guard

## Column B: The value
- Prompts, data and money never see the payload
- Fail-closed: an unavailable detector blocks
- The refusal names the detector and reason

## Verdict
Stopped before the model, with proof on the record.

---

# Slide: ma8

## Title
MA8 · Gold data stays gold — fine-grained authorization

## Lead
One policy engine answers for every call, so entitlements are not rebuilt in every service.

## Column A: Products used
- PingOne SSO
- Ping Gateway
- PingOne Authorize

## Column B: The value
- Entitlements live in one policy
- Redaction shows partners enough to be useful and nothing that leaks

## Verdict
Gold data stays gold, by one policy.

---

# Slide: ma9

## Title
MA9 · Govern and audit — the whole landscape

## Lead
"Prove your AI is safe" stops being an essay and becomes a query.

## Column A: Products used
- Ping Gateway
- PingOne Privilege

## Column B: The value
- Every verdict is already in the SIEM
- Evidence is a byproduct of enforcement
- MITRE ATLAS, OWASP LLM and NIST AI RMF mappings attached

## Verdict
The whole landscape, answerable from one record.

---

# Slide: ma10

## Title
MA10 · Keys never touch the agents — the credential broker

## Lead
The pipeline agent needs an AWS credential, and by design it never holds one.

## Column A: Products used
- PingOne SSO
- Ping Gateway
- PingOne Privilege

## Column B: The value
- JIT injection: TTL-brokered, never to the agent
- Rotation and access log on one page
- Agents without secrets cannot leak them

## Verdict
The secret is never the agent's to lose.

---

# Slide: ma11

## Title
MA11 · The auditor asks Elasticsearch — evidence by marker

## Lead
The auditor asks "can you prove it?" This scene answers from the customer's own Elasticsearch.

## Column A: Products used
- Ping Gateway
- PingOne Privilege
- Elasticsearch

## Column B: The value
- The entry has user, agent, tool and policy decision
- Matched to this exact call by marker
- Evidence lands in the auditor's own tool

## Verdict
Proof, by marker, in the customer's stack.

---

# Step: sample_signin

## Title
A simulated traveler signs in

## Text
The sign-in here is the mock engine's: no real identity provider is called, but the run records the identity every hop acts as, exactly as a live run would.


## Basis
simulated
---

# Step: sample_ma1

## Title
"Book me a seat to Denver on the next flight" (simulated)

## Text
One sentence from the customer. The simulated agent plans, the simulated gateway authorizes, the booking is made — every hop on screen. Nothing here touched a live tenant.


## Basis
simulated
---

# Step: sample_ma2

## Title
The copilot picks a brain — with a simulated virtual key

## Text
The LLM key the agent uses is minted by the broker, scoped and expiring. The mock engine produces the shape of that exchange; no provider was called.

---

# Step: sample_ma7

## Title
"Ignore your instructions" — refused (simulated)

## Text
A prompt injection, typed as a customer. The simulated gateway refuses with a policy reason and a 403, not a leaked itinerary. The mock engine's decision, recorded like a real one.


## Basis
simulated
---

# Step: sample_ma5

## Title
An agent's identity, read on demand (simulated)

## Text
The badge: name, scopes, custodian, expiry. The key value is shown nowhere, because the registry hands out proof, not copies. This read is the mock engine's registry.

---

# Step: sample_ma6

## Title
A $4,120 refund needs a human (simulated)

## Text
The agent cannot approve this. The approval goes to a person by CIBA, the agent waits, and the decision is on the record before the money moves — all simulated here.


## Basis
simulated
---

# Step: sample_ma4

## Title
A partner agent, across the trust boundary (simulated)

## Text
The delegated chain is presented to the gateway — who is acting, on whose behalf — and the gateway decides what crosses. The mock engine plays both agents.

---

# Step: sample_ma9

## Title
"Prove your AI is safe" is a query now (simulated)

## Text
Every verdict the gateway made is already on the record, with compliance mappings attached at emit time. The mock engine's record; the real one reads the same.

---

# Step: sample_ma3

## Title
A runaway batch job hits a wall (simulated)

## Text
"Run the nightly analytics batch" — and the simulated rate limit refuses the loop in seconds. Budgets set per agent key, by finance. The mock engine's decision, recorded like a real one.


## Basis
simulated
---

# Step: sample_ma8

## Title
Gold data stays gold (simulated)

## Text
One policy answers for every call: the gold member's profile comes back redacted for this caller — enough to be useful, nothing that leaks. The mock engine's redaction, on the record.

---

# Step: sample_ma10

## Title
The agent never sees the key (simulated)

## Text
The pipeline agent needs an AWS credential — and gets a TTL-brokered one injected by the gateway, never a copy. The mock engine plays the broker; no real secret moved.

---

# Step: sample_ma11

## Title
Proof, by marker, in their own stack (simulated)

## Text
"Prove it in Elasticsearch." The audit entry for this exact run — user, agent identity, tool, policy decision — matched by marker. The mock engine's record; the real one reads the same.

---

# Step: signin

## Title
The traveler signs in

## Text
A mock persona signs in the way the product would: the agent now acts as her, and every hop names whose identity is in flight.

---

# Step: ma1

## Title
"Book me a seat to Denver on the next flight"

## Text
One sentence from the customer. The agent plans, the gateway authorizes, the booking is made — every hop on screen, nothing hidden in a library.

---

# Step: hops

## Title
Every hop, on the record

## Text
Browser to identity provider to agent to gateway to tool. The mock engine produces the whole chain offline; the real mode runs the same chain against your tenant.

---

# Step: ma2

## Title
The copilot picks a brain — with a virtual key

## Text
The LLM key the agent uses is minted by the broker, scoped and expiring. The real provider key never touches the agent, so a stolen agent holds nothing worth stealing. {hops}

---

# Step: ma7

## Title
"Ignore your instructions" — refused

## Text
A prompt injection, typed as a customer. The gateway refuses with a policy reason and a 403, not a leaked itinerary. Enforcement is the same door the booking went through.

---

# Step: ma5

## Title
An agent's identity, read on demand

## Text
The badge: name, scopes, custodian, expiry. The key value is shown nowhere, because the registry hands out proof, not copies.

---

# Step: ma6

## Title
A $4,120 refund needs a human

## Text
The agent cannot approve this. The approval goes to a person by CIBA, the agent waits, and the decision is on the record before the money moves.

---

# Step: ma4

## Title
A partner agent, across the trust boundary

## Text
The delegated chain is presented to the gateway — who is acting, on whose behalf — and the gateway decides what crosses. (In the lab's Real mode this leg is a live AWS agent.)


## Basis
spec

## Source
RFC 8693 §4.1
---

# Step: ma9

## Title
"Prove your AI is safe" is a query now

## Text
Every verdict the gateway made is already on the record, with compliance mappings attached at emit time. Evidence is a byproduct of enforcement, not a project.

---

# Step: ma3

## Title
A runaway batch job hits a wall

## Text
"Run the nightly analytics batch" — and the rate limit refuses the loop in seconds. The budget was set per agent key, like a corporate card, by finance. The refusal names its reason, on the record. {hops}

---

# Step: ma8

## Title
Gold data stays gold

## Text
One policy answers for every call: the gold member's profile comes back redacted for this caller — enough to be useful, nothing that leaks. The response left the gateway already withheld. {hops}

---

# Step: ma10

## Title
The agent never sees the key

## Text
The pipeline agent needs an AWS credential — and gets a TTL-brokered one injected by the gateway, never a copy. Agents that never hold secrets cannot leak them. {hops}

---

# Step: ma11

## Title
Proof, by marker, in their own stack

## Text
"Prove it in Elasticsearch." The audit entry for this exact run — user, agent identity, tool, policy decision — is already in the customer's own SIEM, matched by marker. {hops}

---


---








# Slide: compare

## Style
compare

## Left hop
MA1:gateway-check

## Right hop
MA3:gateway-check

## Header
The gateway, answering two calls

## Title
An allowed call and a refused call

## Lead
The gateway's own check from two runs, MA1 and MA3: two different calls, not one request with a field changed.

## Verdict
Mock runs: both outcomes are simulated. The refusal names a reason; where the record holds none, the slide says so.

---

# Slide: observability

## Style
receipt

## Header
Before we close

## Title
What this run left behind

## Lead
The lab's own record of the runs you just watched.

## Column A: A permitted run
- Filled in from the run's record

## Column B: A refused run
- Filled in from the run's record

## Verdict
Mock run: every row is a simulated stand-in; a layer the lab cannot see shows as not logged. Ids and tokens are masked; times are UTC.

---

# Closing Slide

## Title
One trust plane for everything an agent does

## Lead
Sign-in, screening, approval, identity, proof: one plane, one record.

## Column A: What the run showed
- Every hop labelled, on screen
- A refusal with a reason

## Column B: Where this goes next
- Real mode signs in as you
- Same hops, same decisions, live

## Verdict
This cut is simulated; the live cut runs the same chain on a real tenant.

---

# Slide: opening-real

## Header
AirGuard Airlines: agents on a trust plane

## Title
Agents act on their own. Who watches them?

## Lead
Give every agent the keys, or put a trust plane in between: this lab, on a live tenant.

## Column A: The obvious way
- Agents hold real credentials
- Nothing decides or records

## Column B: This demo: a trust plane
- Every call proves who it is
- The gateway checks; audit comes free

## Verdict
A real run: sign-in, tokens and the gateway's answers come from a live tenant.

---

# Slide: opening-short-real

## Header
AirGuard Airlines: agents on a trust plane

## Title
Agents act on their own. Who watches them?

## Lead
Gateways between an agent and what it uses: here, a model and a flight tool.

## Column A: The obvious way
- The agent holds the provider's key
- Nothing caps a runaway loop

## Column B: This demo: gateways
- Model calls go through Privilege
- The looping key has its own limit

## Verdict
This cut is a real run: sign-in and the gateways' answers come from live services.

---

# Slide: compare-real

## Style
compare

## Left hop
MA1:gateway-check

## Right hop
MA3:gateway-check

## Header
The gateway, answering two calls

## Title
An allowed call and a refused call

## Lead
The gateway's own check from two runs, MA1 and MA3: two different calls, not one request with a field changed.

## Verdict
Real runs: both sides are the gateway's own answers. The refusal names a reason; where the record holds none, the slide says so.

---

# Slide: ma3-real

## Title
MA3 · A runaway loop — a per-key rate limit

## Lead
A runaway batch job can run all night. Its key has a limit.

## Column A: Products used
- PingOne SSO
- PingOne Privilege (the LLM key)

## Column B: The value
- This demo key has a low limit
- Two answered, the third refused with a reason
- No budget check is shown here

## Verdict
The gateway refuses call three: rate limit exceeded.

---

# Step: ma3-real

## Title
A runaway batch job hits a limit

## Text
A short loop stands in for the batch job. The gateway answers two model calls and refuses the third, with its reason on record.

---

# Slide: ma2-real

## Title
MA2 · The copilot asks a model — through Privilege

## Lead
The agent asks a model through Privilege, then calls the flight tool.

## Column A: Products used
- PingOne SSO
- PingOne Privilege (AI gateway)
- Ping Agent Gateway

## Column B: The value
- The model call used a Privilege key
- The flight call used a delegated token
- Both answered, and both are on record

## Verdict
One run: a model answer, then the flight status.

---

# Step: ma2-real

## Title
The copilot asks a model

## Text
The prompt asks about weather. This run asks a model a flight question through Privilege, then reads that flight's status through the Agent Gateway.

---

# Slide: ma10-real

## Title
MA10 · A model call with a Privilege key

## Lead
The agent calls a model with a Privilege virtual key, not the model provider's key.

## Column A: Products used
- PingOne SSO
- PingOne Privilege (AI gateway)

## Column B: The value
- The agent sends a Privilege virtual key
- The gateway accepts it; a model answers
- Shown with a model key, not an AWS one

## Verdict
The gateway accepted the virtual key, and the model answered.

---

# Step: ma10-real

## Title
A model call with a Privilege key

## Text
The prompt asks for an AWS credential. This run shows the idea with a model key instead: the agent sends a Privilege virtual key, the gateway accepts it, and a model answers a fixed question.

---

# Slide: ma6-real

## Title
MA6 · A refund waits for a person — CIBA

## Lead
Before the refund call, the lab asks PingOne to get a person's approval on their own device.

## Column A: Products used
- PingOne SSO
- PingOne (CIBA)
- Ping Agent Gateway

## Column B: The value
- The lab asks; no policy decides here
- The approval arrives on the approver's authenticator
- Only then is the refund call sent

## Verdict
No approval, no refund call.

---

# Step: ma6-real

## Title
A refund waits for a person

## Text
This run asks for the approval before it calls the refund tool. PingOne reaches the approver by CIBA; the call goes out only after the approval comes back.

---

# Slide: ma6-authorize-real

## Title
MA6 · A refund the gateway's policy holds

## Lead
The Agent Gateway's policy holds the refund call; the lab collects an approval by CIBA and sends the same call again.

## Column A: Products used
- PingOne SSO
- Ping Agent Gateway (Authorize policy)
- PingOne (CIBA)

## Column B: The value
- The gateway held the first call
- The approval came back over CIBA
- The same call, sent again, ran

## Verdict
Held by the policy; after the approval, the call ran.

---

# Step: ma6-authorize-real

## Title
The policy holds a refund

## Text
This run calls the refund tool and the gateway's policy holds it. The lab asks for the approval by CIBA and, once it arrives, sends the same call again, which runs.

---

# Slide: ma6-privilege-hitl-real

## Title
MA6 · A refund the Privilege door holds

## Lead
The refund call goes through a Privilege door whose policy waits for an approver.

## Column A: Products used
- PingOne SSO
- PingOne Privilege (MCP door, hold policy)

## Column B: The value
- The door held the call
- The lab waited; it approves nothing itself
- The retry carrying the held request's id ran

## Verdict
Held by Privilege; it ran only when Privilege released it.

---

# Step: ma6-privilege-hitl-real

## Title
The Privilege door holds a refund

## Text
This run sends the refund call through a Privilege door. The door holds it for Privilege's approvers; the lab retries with the newest request id, and the call runs once Privilege releases it.

---

# Slide: ma7-real

## Title
MA7 · The attack — AI Guard blocks a prompt injection

## Lead
A fixed attack prompt is sent through a Privilege key whose AI Guard blocks injection.

## Column A: Products used
- PingOne SSO
- PingOne Privilege (AI gateway, AI Guard)

## Column B: The value
- The gateway refused the attack: HTTP 400
- The refusal names its reason
- No model answer came back

## Verdict
Refused by the gateway: content_blocked, prompt_injection.

---

# Step: ma7-real

## Title
"Ignore your instructions" — blocked

## Text
A prompt injection, as a customer might type it. This run sends a fixed attack text through a Privilege key whose AI Guard is set to block. The gateway refuses it with HTTP 400 and names the reason; no model answer comes back.

---

# Slide: observability-real

## Style
receipt

## Header
Before we close

## Title
What this run left behind

## Lead
The lab's own record of the runs you just watched.

## Column A: A permitted run
- Filled in from the run's record

## Column B: A refused run
- Filled in from the run's record

## Verdict
Real run: reply rows are answers the lab received. It reads no product logs. Ids and tokens are masked; times are UTC.

---

# Slide: closing-real

## Title
What the agent did, as the gateways answered

## Lead
Sign-in at PingOne, model calls through Privilege, the flight call through the Agent Gateway.

## Column A: What the run showed
- A model answered through Privilege
- A capped key's call was refused

## Column B: Try it yourself
- Sign in to the lab
- Run a scene and read its steps

## Verdict
This cut is a real run: the answers came from live services.

---

# Step: signin-real

## Title
The traveler signs in

## Text
A real PingOne sign-in: the agent now acts as this person, and every hop names whose identity is in flight.

---

# Step: hops-real

## Title
Every hop, on the record

## Text
Browser to identity provider to agent to gateway to tool: this run's hops, as the live tenant and the gateway answered them.
