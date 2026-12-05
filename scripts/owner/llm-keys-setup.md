# Owner checklist: three Privilege LLM keys for MA2, MA3 and MA7 in Real

Real MA2 ("the copilot picks a brain") and Real MA3 ("the CFO sleeps at night") call the Privilege AI gateway's LLM route with a virtual key. MA2 uses a normal key and shows
an `llm-plan` hop. MA3 uses a second key whose limit is deliberately low, sends a short loop, and shows the gateway's own refusal (`429 rate_limit_exceeded`, with
`retry-after` and `x-ratelimit-remaining: 0` headers). MA7 uses a third key whose AI Guard is set to block prompt injection, sends one fixed attack text, and shows the
gateway's own refusal (`400 content_blocked`, naming `prompt_injection`). This is console work: agents do not create keys, enter a provider key or copy a key value (specs: `docs/specs/2026-12-01-real-refusals.md`, `docs/specs/2026-12-05-real-ma6-ma7.md`).

**Nothing here touches a shared policy or another lab's key.** Do not raise or exhaust the limits on the A2A lab's keys; the MA3 limit lives on its own key.

## The quick way: one script (it uses the console API, not the wizard)
`scripts/owner/create-llm-keys.mjs` creates the keys through the local console API (a key that already exists with the same settings is reused) and writes the `.env` lines. It reads your Anthropic key from `~/.config/demo-kit/anthropic-real-key.env` at run time (it finds the one variable that starts with `sk-ant-`; `--key-var NAME` picks one if there are several), sends it to the console in the create body only, and never prints it. The two virtual keys it gets back go straight into the lab `.env` (mode 600; the old file is saved first) and are never printed. It never overwrites or deletes: a key that already exists with the same settings is reused, one that differs stops the run.

```
node scripts/owner/create-llm-keys.mjs --env-file <path to the lab's .env>            # DRY RUN: prints the plan, creates nothing
node scripts/owner/create-llm-keys.mjs --env-file <path to the lab's .env> --apply    # creates the keys and writes the .env
```
The PingOne Privilege app must be open and its console answering (port 8643). Each run first asks Anthropic whether the provider key works, and writes nothing if it does not.

**A dead or rotated provider key** (calls through a Privilege key answer `401 invalid x-api-key`): point the script at the new one. It sends the new key into the existing Privilege keys (a guarded key not created yet is skipped) and keeps their names and virtual keys, so the `.env` and Bitwarden items stay as they are. The console accepting that is not proof it took the key (it never shows a stored one, and this has not yet been tried on the real tenant): one LLM call through each virtual key after about 4 minutes is the proof. If calls still answer `401 invalid x-api-key`, the other route is delete and recreate.
```
node scripts/owner/create-llm-keys.mjs --env-file <path to the lab's .env> --key-file <file> --key-var <NAME> --update-real-key            # dry run
node scripts/owner/create-llm-keys.mjs --env-file <path to the lab's .env> --key-file <file> --key-var <NAME> --update-real-key --apply
```
The steps below are what the script does, kept for doing it by hand in the console.

## Before you start
- The PingOne Privilege desktop app is open, signed in (PingID tap done), and `AgentState` reads `connected`. MFA stays on.
- You have the **real Anthropic API key** at hand (the console requires it to create an `llm` key; Privilege injects it server-side, the agent never sees it). Type it into the
  console only. Never into a chat, a file or a command.
- The route `llm/anthropic` already exists in the tenant (the A2A lab uses it). Check it in the console before you start; if it is missing, stop and tell the agent.
- Decide the model: one Claude model your provider key can call (cheapest is fine; MA2 and MA3 send a few tokens). Write its exact string down: the lab needs it in `MA_LLM_MODEL`.

## Key 1: `lab-meridian-llm-key` (MA2, normal limits)
Agent Privilege, Agent Registry, Add Agent.
1. **Identity and Access:** name `lab-meridian-llm-key` (permanent: a rename is delete and recreate, and the key value changes). Custodian: yourself. Expiry: pick a date and
   put it in your calendar. Scopes: **`llm` only**.
2. **Gateway and Apps:** provider **anthropic**, ONE allowed model (the one you chose), the real provider key, RPM **30**, TPM generous (for example 20000), no budget or a
   large one.
3. **Runtime Protection:** the same guardrail as your other lab keys (or leave the default).
4. **Review and Create:** the key is shown ONCE. Copy it straight into the lab's `.env` as `MA_LLM_KEY=` (see "Putting the values in" below).

## Key 2: `lab-meridian-llm-limited-key` (MA3, the capped key)
Same steps, with these differences only:
- name `lab-meridian-llm-limited-key`
- RPM **2** (the demo limit; if the console also asks for a TPM or budget, leave them generous so the RPM is what refuses)
- the same provider, the same ONE model, the same provider key.
Copy its value into the lab's `.env` as `MA_LLM_KEY_LIMITED=`.

## Key 3: `lab-meridian-llm-guarded-key` (MA7, AI Guard blocks prompt injection)
Same steps as key 1, with these differences only:
- name `lab-meridian-llm-guarded-key`; RPM **5**, budget **$1** a month (it only ever gets one blocked prompt a take)
- **Runtime Protection:** AI Guard **on**, Fail Closed **off**, the `injection` and `jailbreak` detectors on, and the `prompt_injection` and `jailbreak` categories set to
  alert 0.6, sanitize off, **block 0.9**. The defaults mostly alert and do not block, so a default guard lets the attack through and MA7's claim stays unmet.
- the same provider, the same ONE model, the same provider key.
Copy its value into the lab's `.env` as `MA_LLM_KEY_GUARDED=`. Check the key's AI Guard tab reads active after saving (a console outage can eat a Save).

Wait about **4 minutes** before testing: policy and app changes take that long to reach the gateway (a brand-new key is usually picked up at once).

## Putting the values in (never printed, never committed)
1. Add these lines to the lab's own `.env` (beside `docker-compose.yml`, mode 600; never `~/Documents`). Use an editor, not `echo` in a shared terminal:
   - `MA_LLM_URL=` the gateway base URL ending in `/llm/anthropic` (the same host the A2A lab's `ANTHROPIC_BASE_URL` uses)
   - `MA_LLM_MODEL=` the model string you chose
   - `MA_LLM_KEY=`, `MA_LLM_KEY_LIMITED=` and `MA_LLM_KEY_GUARDED=` from the three keys
2. Paste each key once: a doubled key is refused as `invalid virtual key`.
3. Save them in Bitwarden (global rule 14), values read from the `.env` at run time, never printed:
   `export BW_SESSION=$(bw unlock --raw)` then `bash ~/Development/bw-airguard-llm-keys.sh --dry-run`, then without `--dry-run`.
   Items: `AirGuard Airlines LAB - LLM key lab-meridian-llm-key (<your user>)`, `... lab-meridian-llm-limited-key (<your user>)` and `... lab-meridian-llm-guarded-key (<your user>)`
   (the third only when `MA_LLM_KEY_GUARDED` is set; existing items are skipped).

## Check it (read-only for the lab; one cheap call each)
Tell the agent when the values are in. It runs a rehearsal that makes one normal call and a short loop on the capped key, and pastes the claims table. Expected: MA2 shows an
`llm-plan` hop and an allowed call; MA3 shows two calls allowed (the limit is 2 a minute) and then a refusal from the gateway (`429`, `rate_limit_exceeded`); MA7 shows one
`llm-guarded-call` refused with `400 content_blocked` and the reason `prompt_injection`.

## Running it twice in a row
The capped key's limit is per minute. If a rehearsal or a take has just run MA3, the next MA3 run in the same minute starts already limited: the first call is refused and the loop shows no answered call, which does not meet the caption ("answered, then refused"). Wait about a minute between MA3 runs.
If a misconfiguration switches the leg off (the two keys are the same value, or `MA_LLM_URL` carries credentials or a query), the lab simply runs MA2 and MA3 as before with no LLM call; check the `.env` values first when no `llm-plan` or `llm-call` hop appears.

## Names (rule 13)
`lab-meridian-llm-key`, `lab-meridian-llm-limited-key` and `lab-meridian-llm-guarded-key` follow `lab-<system>-<role>-key` with system `meridian` and roles `llm`, `llm-limited` and `llm-guarded`. The naming convention says LLM
proxy keys "keep provider names"; these are new keys and take the lab grammar instead, so `privilege/NAMING-CONVENTION.md` section 3 and its change log get a line and the
`tag-map-key-llm` family gains the three keys, in an AI-DEMO2 PR, once the keys exist.

## Rollback
Revoke a key (`Revoked: true`) to stop it: that is the only non-destructive kill. Deleting an `llm` key means you must have the provider key in hand to recreate it. Snapshot
the key's Spec to a mode-600 file before any delete. Clear `MA_LLM_*` from the `.env` and the lab falls back to Mock for MA2 and MA3 with its plain reason; without `MA_LLM_KEY_GUARDED`, Real MA7 makes no model call and its claim stays unmet.
