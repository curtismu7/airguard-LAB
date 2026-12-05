// Rule 27: this lab's side of the shared run-observability panel. Pure functions around the vendored core (runObservability.js, never edited here).
//
// The lab reads NO product logs, so no row is ever `logged`: a Mock run's rows are `simulated` (the mock computed them), a Real run's rows are `response`
// (an answer this lab received: PingOne, the Agent Gateway, the Agent Registry), and every other layer is `not-logged` with the true reason.
// The rows come from the run's own hop list (the one record of what the run did), so the panel can never say more than the hops do. Skipped and not-run
// hops are never narrated, and neither is anything the Real run only describes (the lab's own mismatch probe, the MA10 credential-broker note).
//
// Time: hops carry no wall-clock time (the mock clock is fixed, Real hops are unstamped), so a run's events are computed ONCE and stamped ONCE with the
// moment the lab recorded them. Rows of one run share that time and keep hop order. "Time = when the lab computed it."
import { createRunObservability, LAYERS } from './runObservability.js';

export const SERVICE = 'airguard-lab';
const ID = /[^A-Za-z0-9._:@/-]/g;
const idText = (v) => String(v == null || v === '' ? '-' : v).replace(ID, '_').slice(0, 64);
const text = (v, n = 220) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});

// One timestamped line per decision: actor and result, never a token. `step` is this lab's own short name for the stage (never a hop kind: kinds such as
// "actor-token" hold words the shared line matchers read as a decision, and the line must never look like one). Every value passes through idText, which keeps only
// [A-Za-z0-9._:@/-], so a hostile value cannot add a second key=value or a second line.
const RESULT = { allowed: 'passed', refused: 'stopped', blocked: 'stopped', info: 'unclear' };
export function decisionLine(e, runId) {
  return `${e.at} ${SERVICE} decision step=${idText(e.step)} actor=${idText(e.actor)} result=${RESULT[e.outcome] ?? 'unclear'} run=${idText(runId)}`;
}

const statusOf = (h) => { const s = Number(h?.response?.status); return Number.isFinite(s) ? s : null; };
const callStatuses = (h) => (Array.isArray(h?.response?.calls) ? h.response.calls : []).map((c) => Number(c?.status)).filter(Number.isFinite);

// ---- Mock: what the engine computed ----------------------------------------------------------------------------------------------------------------
function mockEvents(run) {
  const out = [];
  const user = run.tokens?.[0]?.claims?.sub;
  const exchanged = (run.tokens || []).filter((t) => /^exchanged token/.test(t.label || ''));
  let exchanges = 0;
  const add = (layer, step, outcome, message, product, detail = {}, actor) => out.push({ layer, step, outcome, message, product, detail: { ...(user ? { user } : {}), ...detail }, actor: actor ?? detail.agent ?? user });
  for (const h of run.hops || []) {
    if (h.verdict === 'skip' || h.source === 'not-run') continue;
    const body = obj(h.response?.body);
    switch (h.kind) {
      case 'sign-in': add('person', 'signin', 'allowed', `Mock sign-in as ${text(user || 'the persona', 80)}: a persona picker; the lab never asks for or keeps a password`, 'lab mock sign-in'); break;
      case 'consent': add('person', 'consent', 'allowed', 'Consent recorded: the person lets the agent act for them (may_act)', 'lab mock consent', { agent: text(obj(h.request?.body).actor, 80) || undefined }); break;
      case 'ciba-authorize': add('person', 'approval', 'info', 'Approval requested on the mock phone (simulated: nothing reaches a device)', 'lab mock approval'); break;
      case 'ciba-poll': add('person', 'approval', 'allowed', 'Approval granted on the mock phone (simulated)', 'lab mock approval'); break;
      case 'actor-token': add('agent', 'agent', 'allowed', 'The agent got its own client-credentials token (mock)', 'lab mock identity provider', { agent: text(obj(h.request?.body).client_id, 80) || undefined }); break;
      case 'token-exchange': case 'a2a-exchange-1': case 'a2a-exchange-2': case 'sim-exchange-ok': {
        const t = exchanged[exchanges++];
        const claims = obj(t?.claims);
        const act = obj(claims.act).sub;
        const scopes = text(claims.scope, 200).split(' ').filter(Boolean);
        if (/no act claim/i.test(h.note || '')) add('agent', 'exchange', 'info', 'Token exchange issued a token with NO act claim (a staged missing actor)', 'lab mock identity provider', { scopes });
        else add('agent', 'exchange', 'allowed', `Token exchange issued a token carrying act = ${text(act || 'the agent', 80)}`, 'lab mock identity provider', { agent: act ? text(act, 80) : undefined, scopes });
        break;
      }
      case 'id-jag-issued': add('agent', 'exchange', 'allowed', 'An ID-JAG assertion was issued for one MCP server (mock)', 'lab mock identity provider'); break;
      case 'id-jag-redeemed': add('agent', 'exchange', 'allowed', 'The ID-JAG was redeemed for an access token scoped to that one server (mock)', 'lab mock identity provider'); break;
      case 'verified-trust-issuance': add('agent', 'assertion', 'allowed', 'A signed agent assertion was issued (mock)', 'lab mock credential issuer'); break;
      case 'exchange-skipped': add('agent', 'exchange', 'refused', 'The BFF refused to forward the user\'s own credential to a tool: it must exchange first (fail closed)', 'lab mock BFF'); break;
      case 'enterprise-managed-mode': add('person', 'policy', 'allowed', 'Group policy allowed issuance: no per-server consent screen (mock)', 'lab mock identity provider'); break;
      case 'authorize-decision': case 'intent-binding-verified': case 'a2a-mismatch-probe': {
        const d = text(body.decision, 40) || 'unknown';
        const outcome = d === 'PERMIT' ? 'allowed' : /^DENY/.test(d) ? 'refused' : 'info';
        const what = h.kind === 'intent-binding-verified' ? 'Intent binding' : h.kind === 'a2a-mismatch-probe' ? 'Mismatch probe (the same key asking for a different app)' : 'Authorize decision';
        add('authorize', h.kind === 'authorize-decision' ? 'authorize' : 'check', outcome, `${what}: ${d}${body.reason ? ` (${text(body.reason, 160)})` : ''}`, 'lab mock Authorize', { policy: { product: 'lab mock Authorize', decision: d } });
        break;
      }
      case 'step-up': add('authorize', 'obligation', 'info', `Obligation ${text(body.obligation, 40)}: the call waits for approval; the lab simulates the approval (nothing reaches a person)`, 'lab mock Authorize'); break;
      case 'hitl-receipt': add('authorize', 'obligation', 'info', 'No verified approval receipt yet: the call stays held', 'lab mock Authorize'); break;
      case 'tools-list-challenge': case 'tools-call-challenge': add('gateway', 'challenge', 'info', 'A call with no token got a 401 challenge naming the resource metadata (expected); nothing ran', 'lab mock gateway'); break;
      case 'tools-list': add('gateway', 'list', 'allowed', 'tools/list answered with the tools this caller may use', 'lab mock gateway'); break;
      case 'gateway-check': {
        const checks = Array.isArray(body.checks) ? body.checks : [];
        if (h.verdict === 'ok') add('gateway', 'gateway', 'allowed', `Gateway checks passed: ${checks.map((c) => text(c.check, 40)).join(', ') || 'none listed'}`, 'lab mock gateway');
        else {
          add('gateway', 'gateway', 'refused', `Gateway stopped the call at ${text(body.error, 60) || 'a check'} (HTTP ${statusOf(h) ?? '?'})`, 'lab mock gateway');
          if (body.error === 'aiguard_block') add('privilege', 'guard', 'blocked', 'AI Guard blocked the prompt: the model was never called', 'lab mock AI Guard');
        }
        if (h.verdict === 'ok' && checks.some((c) => c.check === 'aiguard' && c.ok)) add('privilege', 'guard', 'allowed', 'AI Guard let the prompt through', 'lab mock AI Guard');
        break;
      }
      case 'vault-key-inject': add('gateway', 'vault', 'allowed', 'The gateway fetched the route\'s service key from the vault bridge (mock)', 'lab mock gateway'); break;
      case 'api-key-swap': add('gateway', 'vault', 'allowed', 'The gateway swapped the OAuth bearer for the service key before calling the back end (mock)', 'lab mock gateway'); break;
      case 'personal-agent-lookup': if (h.to === 'registry') add('privilege', 'registry', body.registered === false ? 'refused' : 'allowed', `Agent Registry lookup: the agent is ${body.registered === false ? 'not ' : ''}registered (mock)`, 'lab mock Agent Registry'); break;
      case 'privilege-gateway-leg': add('privilege', 'privilege', 'allowed', 'The Privilege gateway accepted the call (mock)', 'lab mock Privilege'); break;
      case 'credential-swap': add('privilege', 'credential', 'allowed', 'The caller\'s bearer was swapped for the operator credential before the call left (mock)', 'lab mock Privilege'); break;
      case 'tool-dispatched': add('resource', 'tool', 'allowed', `The MCP server ran ${text(obj(obj(h.request?.body).params).name, 80) || 'the tool'} and answered (lab-invented values)`, 'lab mock MCP server'); break;
      case 'api-call': add('resource', 'api', 'allowed', 'The resource server answered with synthetic data', 'lab mock resource server'); break;
      default: break; // website, prompt, agent-receive, llm-plan, reply, guided, a2a-* messages, tool-held, tool-refused: not a decision of one of the six layers
    }
  }
  return out;
}

// ---- Real: only answers the lab actually received ---------------------------------------------------------------------------------------------------
function realEvents(run) {
  const out = [];
  const user = run.tokens?.[0]?.claims?.sub;
  const add = (layer, step, outcome, message, product, detail = {}) => out.push({ layer, step, outcome, message, product, detail: { ...(user ? { user } : {}), ...detail }, actor: detail.agent ?? user });
  let exchanges = 0;
  for (const h of run.hops || []) {
    if (h.verdict === 'skip' || h.source === 'not-run' || h.source === 'mock') continue;
    const st = statusOf(h);
    const refusedOrInfo = st !== null && st >= 400 && st < 500 ? 'refused' : 'info';
    switch (h.kind) {
      case 'sign-in': add('person', 'signin', h.verdict === 'ok' ? 'allowed' : refusedOrInfo, h.verdict === 'ok' ? 'PingOne answered the sign-in (pi.flow); the lab holds the answer' : 'PingOne did not complete the sign-in', 'PingOne (API response)'); break;
      case 'ciba-authorize': add('person', 'approval', 'info', h.verdict === 'ok' ? 'PingOne accepted the CIBA request (bc-authorize); the approval is on the approver\'s own authenticator' : `The CIBA request got no usable answer (${text(h.note, 120) || 'no reason recorded'})`, h.verdict === 'ok' ? 'PingOne (API response)' : 'the lab (what it received)'); break;
      case 'ciba-poll': if (h.verdict === 'ok') add('person', 'approval', 'allowed', 'PingOne issued the CIBA token: the approver approved', 'PingOne (API response)'); else if (h.verdict === 'deny') add('person', 'approval', 'info', `The approval did not complete (${text(h.note, 120) || 'no reason recorded'})`, 'PingOne (API response)'); break;
      case 'actor-token': case 'live-actor-token': add('agent', 'agent', h.verdict === 'ok' ? 'allowed' : refusedOrInfo, h.verdict === 'ok' ? 'PingOne issued the agent its own client-credentials token' : 'PingOne did not issue the agent token', 'PingOne (API response)'); break;
      case 'token-exchange': {
        exchanges += 1;
        add('agent', 'exchange', h.verdict === 'ok' ? 'allowed' : refusedOrInfo, h.verdict === 'ok' ? `PingOne token exchange ${exchanges} returned a token carrying act` : `PingOne token exchange ${exchanges} gave no usable token (refused, no act claim, or no answer)`, 'PingOne (API response)');
        break;
      }
      case 'gateway-check': {
        const sts = callStatuses(h);
        if (h.verdict === 'ok') add('gateway', 'gateway', 'allowed', 'The Agent Gateway accepted the delegated token (initialize and tools/list were answered)', 'Agent Gateway (API response)');
        else if (h.verdict === 'held') add('gateway', 'gateway', 'info', 'The Agent Gateway held the call for a person', 'Agent Gateway (API response)');
        else add('gateway', 'gateway', sts.some((s) => s === 401 || s === 403) ? 'refused' : 'info', sts.some((s) => s === 401 || s === 403) ? 'The Agent Gateway refused the delegated token (HTTP 401 or 403)' : 'The Agent Gateway gave no usable answer to initialize or tools/list', 'Agent Gateway (API response)');
        break;
      }
      case 'authorize-decision': {
        const d = text(obj(h.decision).outcome, 40);
        if (h.verdict === 'ok') add('authorize', 'authorize', 'allowed', `The gateway let tools/call through, so its policy permitted it${d ? ` (${d})` : ''}`, 'Agent Gateway (API response)', { policy: d ? { product: 'Agent Gateway', decision: d } : undefined });
        else if (h.verdict === 'held') add('authorize', 'obligation', 'info', 'The gateway held tools/call for approval (HTTP 428)', 'Agent Gateway (API response)');
        else if (/^DENY/i.test(d)) add('authorize', 'authorize', 'refused', `The gateway answered tools/call with a policy DENY (${d})`, 'Agent Gateway (API response)', { policy: { product: 'Agent Gateway', decision: d } });
        else add('authorize', 'authorize', 'info', 'The gateway\'s answer to tools/call was not an Authorize decision (a token problem or no answer)', 'Agent Gateway (API response)');
        break;
      }
      case 'tool-dispatched': add('resource', 'tool', h.verdict === 'ok' ? 'allowed' : 'refused', h.verdict === 'ok' ? 'The MCP server ran the tool and answered' : 'The MCP server answered with an error', 'MCP server (API response)'); break;
      case 'personal-agent-lookup': if (h.to === 'registry') add('privilege', 'registry', h.verdict === 'ok' ? 'allowed' : 'info', h.verdict === 'ok' ? 'The Agent Registry answered the read (console API)' : 'The Agent Registry gave no usable answer', 'Agent Registry (API response)'); break;
      case 'a2a-protocol-message': if (h.verdict === 'ok') add('gateway', 'a2a', 'allowed', 'The partner agent answered through the gateway', 'Agent Gateway (API response)'); else if (h.verdict === 'deny') add('gateway', 'a2a', 'info', 'The partner agent call did not complete', 'Agent Gateway (API response)'); break;
      case 'llm-plan': case 'llm-call': case 'llm-brokered-call': case 'llm-guarded-call': {   // MA2's plan call, MA3's loop and MA10's virtual-key call: real calls to the Privilege AI gateway's LLM route; a skipped (not-run) hop is not a row
        // Under the Privilege layer: it is the Privilege AI gateway that answered (the gateway layer is the Agent Gateway's).
        if (h.verdict === 'deny') add('privilege', 'llm', 'refused', `The Privilege AI gateway refused the LLM call (${text(h.decision_reason, 120)})`, 'Privilege AI gateway (API response)');
        else if (h.verdict === 'ok') add('privilege', 'llm', 'allowed', `The Privilege AI gateway answered the LLM call (${text(obj(h.response?.body).model, 60) || 'model not named'})`, 'Privilege AI gateway (API response)');
        break;
      }
      case 'privilege-hitl-hold': add('privilege', 'approval', 'info', 'The Privilege door held the call for a person\'s approval (its hold policy)', 'Privilege MCP door (API response)'); break;
      case 'privilege-hitl-call':   // MA6's privilege-hitl variant: the door's own answer to the call (after the approval, or with no hold)
        if (h.verdict === 'ok') add('privilege', 'tool', 'allowed', h.approved ? 'The Privilege door ran the held call on a retry carrying its request id' : 'The Privilege door ran the call with no hold', 'Privilege MCP door (API response)');
        else if (h.verdict === 'deny') add('privilege', 'tool', 'refused', `The Privilege door did not run the call (${text(h.note, 120)})`, 'Privilege MCP door (API response)');
        break;
      case 'a2a-mismatch-probe':   // MA4's refused call: a real second call with an invalid credential; only a hop that really ran is a row (a skipped one is not-run)
        if (h.verdict === 'deny') add('gateway', 'a2a', 'refused', `The gateway refused the call sent with an invalid credential (${text(h.decision_reason, 120)})`, 'Agent Gateway (API response)');
        else if (h.verdict === 'ok') add('gateway', 'a2a', 'allowed', 'The gateway accepted the call sent with an invalid credential', 'Agent Gateway (API response)');
        break;
      default: break; // credential-swap (the lab's narration), api-call (never seen by the lab), siem reads, tool-refused, tool-held
    }
  }
  return out;
}

export const eventsOf = (run) => (run?.mode === 'live' ? realEvents(run) : mockEvents(run));

// Why a layer has no row: true for THIS run.
export function reasonFor(layer, run, real, ranKinds) {
  if (run?.kind === 'guided') return 'A guided page: the lab opens the product\'s own page and ran nothing, so no layer made a decision.';
  const stopped = (run.hops || []).some((h) => h.verdict === 'deny') && !ranKinds.has('tool-dispatched');
  const modelOnly = (ranKinds.has('llm-call') || ranKinds.has('llm-plan') || ranKinds.has('llm-brokered-call') || ranKinds.has('llm-guarded-call')) && !ranKinds.has('gateway-check');
  const tail = {
    person: 'No sign-in or approval step answered on this run.',
    agent: 'No token exchange answered on this run.',
    authorize: 'No Authorize decision on this run (this use case has none, or the run was stopped before it).',
    privilege: 'No Privilege step (AI Guard, Agent Registry, credential broker) answered on this run.',
    gateway: modelOnly ? 'The Agent Gateway was not called on this run (the model calls are in the Privilege rows).' : 'The gateway gave no answer on this run.',
    resource: stopped ? 'The tool server was never reached: the call was stopped earlier.' : 'No tool call reached the resource server on this run.',
  }[layer];
  return real ? `This lab reads no product logs, so nothing here is logged. ${tail}` : `The mock produced no event for this layer. ${tail}`;
}

export const layerSpecsOf = (run, events, at) => {
  const real = run?.mode === 'live';
  const kinds = new Set((run.hops || []).filter((h) => h.verdict !== 'skip').map((h) => h.kind));
  return LAYERS.map((layer) => {
    const rows = events.filter((e) => e.layer === layer).map((e) => ({ at, product: e.product, outcome: e.outcome, message: e.message, detail: Object.keys(e.detail || {}).length ? e.detail : undefined }));
    return { layer, products: [], reason: reasonFor(layer, run, real, kinds), ...(real ? { responses: rows } : { simulated: rows }) };
  });
};

// Builds the record (and the stdout lines) for one run. Never throws: a failure is `{ error, message }` (rule 23) and the run still answers.
export async function observeRun(run, { now = Date.now, log = () => {}, onError = () => {} } = {}) {
  try {
    const at = new Date(now()).toISOString();
    const events = eventsOf(run);
    const runId = `ma-${String(run.traceId || '').replace(/[^0-9a-f]/gi, '').slice(0, 12) || 'run'}`;
    const record = await createRunObservability({ clock: now }).collectRun({
      runId, startedAt: at, endedAt: at, source: run.mode === 'live' ? 'real' : 'mock', layers: layerSpecsOf(run, events, at),
      // No ids are declared: nothing here is matched against logs, and names stay readable.
    });
    for (const e of events) log(decisionLine({ ...e, at }, runId));
    return record;
  } catch (e) {
    onError(e);
    return { error: 'run_observability_failed', message: 'The run observability record could not be built for this run.' };
  }
}
