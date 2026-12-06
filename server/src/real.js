// Full Real (owner, 2026-11-10): actual servers and an actual login (rule 19). The chain, every call made here and only here:
//   1. Sign-in: a PingOne authorize with response_mode=pi.flow + PKCE S256 for the user app (MA_USER_CLIENT_*), the flows API username/password
//      step with the password the person typed in the Sign in dialog, then the code for tokens. No redirect is ever followed or served.
//   2. Agent token (the actor): client_credentials for the agent app (MA_AGENT_CLIENT_*) with the agent scope (MA_AGENT_SCOPE, default agent:invoke).
//   3. Exchange 1, RFC 8693 at PingOne: subject = the user's access token, actor = the agent token, scope = the agent scope. The resource that owns that
//      scope stamps act = the agent (its act attribute reads the actor token's client_id into act.sub).
//   4. Exchange 2: subject = the exchange-1 token, NO actor token, NO audience parameter, scope = MA_GATEWAY_SCOPE. The gateway scope's resource chooses
//      the audience and passes the subject token's act through. This is the proven two-exchange pattern; one exchange (user + agent + gateway
//      scope together) mints a token with no act, which PingOne Authorize (HasValidActorChain) would deny. If the final token has no act the run
//      stops here and the gateway is never called.
//   5. The Agent Gateway (MA_AGENT_GATEWAY_URL), as an MCP client: initialize, tools/list, tools/call (mcpClient.js; never a trusted-caller header).
//
// Secrets: the two client secrets are held in a closure and sent only in the Authorization header of a token call. The password is a function
// argument used once in one request body and kept nowhere: not stored, not logged, not returned, not in a hop (a hop shows a fixed placeholder).
// Real tokens are shown raw in the run's token list (rule 4: tokens are education) and redacted inside hop details; the refresh token is dropped.
// Every PingOne call goes through assertAuthUrl(): https (http only to a loopback fake), the configured environment, one of four fixed paths.
import { createHash, randomBytes } from 'node:crypto';
import { isLoopbackHost } from './safety.js';
import { formatTraceparent, newTrace } from './trace.js';
import { enrichHop } from './vendor/hopDetail.mjs';
import HOP_CATALOG from './vendor/hop-catalog.json' with { type: 'json' };
import { createGatewaySession, gatewayUrlProblem, parseAuditTrail } from './mcpClient.js';
import { NEEDS_ACCOUNTS, toolArgs } from './realGate.js';
import { cibaConfigured } from './ciba.js';
import { ma6Approval, hitlConfig, doorCall, APPROVAL_HEADER } from './hitl.js';
import { liveSettingsFor } from './settings.js';
import { listKeys as listRegistryKeys, registryConfig, registryHop } from './registry.js';
import { a2aConfig, refusedCall, sseBlocks } from './a2a.js';
import { llmConfig, llmCall, llmPlanHop, llmLoop, llmBrokeredHop, looksLikeProviderKey, llmGuardHop, ATTACK_PROMPT } from './llm.js';
import { siemConfig, findEvidence, SIEM_INDEX } from './siem.js';
import { situationOf } from './situations.js';
import { cleanFree } from './credentials.js';
import { realExchanges } from './gatewayExchanges.js';
import { DEFAULT_AGENT_SCOPE, FULL_REQUIRED } from './settings.js';

export const TIMEOUT_MS = 8_000;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_IN_FLIGHT = 2;
export const MAX_SESSIONS = 500;
// The redirect URI the user app must list. pi.flow never redirects: PingOne only checks that it matches the app; nothing is ever served there.
// It is one of the two URIs scripts/owner/pingone-real-setup.mjs registers on the user app.
export const REDIRECT_URI = 'http://127.0.0.1:5603/callback';
// The sign-in asks for the OIDC scopes plus the gateway scope (MA_GATEWAY_SCOPE), so the user's access token can be the subject of the exchange.
export const SIGN_IN_SCOPES = 'openid profile email';
export const PASSWORD_SHOWN = '[typed by you in the Sign in dialog: sent once to PingOne, never stored, logged or shown]';
const SECRET_SHOWN = 'Basic [write-only: the client secret is never shown]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REGION_TLD = { na: 'com', us: 'com', com: 'com', eu: 'eu', ca: 'ca', ap: 'asia', asia: 'asia' };
const TX = 'urn:ietf:params:oauth:grant-type:token-exchange';
const AT = 'urn:ietf:params:oauth:token-type:access_token';
const PW_TYPE = 'application/vnd.pingidentity.usernamePassword.check+json';
const EX1_TITLE = 'Exchange 1: act = agent';
const EX2_TITLE = 'Exchange 2: for the gateway';
// The act claim (an RFC 8693 object that names the actor in sub), or null when the claims have none: an empty object, an array or a string is no act.
const actOf = (claims) => (claims && claims.act && typeof claims.act === 'object' && !Array.isArray(claims.act) && typeof claims.act.sub === 'string' && claims.act.sub !== '' ? claims.act : null);
// What the hop shows of it: the actor's sub only, or ABSENT.
const actShown = (act) => (act ? { sub: act.sub.slice(0, 200) } : 'ABSENT'); // actOf guarantees a string sub
// The reply when the delegated token has no act claim. The same words either way; after exchange 2 it also points at the pass-through.
const noActText = (agentScope, afterExchange2) => `Stopped before the gateway, nothing was sent to it: the delegated token carries no act claim: check the ${agentScope} resource's act attribute.${afterExchange2 ? ' Exchange 1 had the claim, so also check that the gateway scope\'s resource passes the subject token\'s act through (a PingOne change for the owner; this lab never edits that resource).' : ''}`;

export class RealRefused extends Error {
  constructor(code, message, status = 502) { super(message); this.code = code; this.status = status; }
}

const plain = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const SCOPE_LIST = /^[\x21\x23-\x5b\x5d-\x7e]+( [\x21\x23-\x5b\x5d-\x7e]+)*$/;

// settings: the full-Real names from the app's .env. Returns the config, or { problem } in fixed words naming the setting (never a value).
export function realConfig(settings = {}, env = {}) {
  const environmentId = String(settings.PINGONE_ENVIRONMENT_ID || '');
  if (!UUID.test(environmentId)) return { problem: 'the app .env has no valid PINGONE_ENVIRONMENT_ID' };
  for (const [k, max] of [['MA_USER_CLIENT_ID', 200], ['MA_USER_CLIENT_SECRET', 512], ['MA_AGENT_CLIENT_ID', 200], ['MA_AGENT_CLIENT_SECRET', 512], ['MA_DEMO_USERNAME', 200], ['MA_GATEWAY_AUDIENCE', 300]]) {
    if (!plain(settings[k], max)) return { problem: `the app .env has no valid ${k}` };
  }
  if (!plain(settings.MA_GATEWAY_SCOPE, 300) || !SCOPE_LIST.test(settings.MA_GATEWAY_SCOPE)) return { problem: 'the app .env has no valid MA_GATEWAY_SCOPE' };
  // Optional: absent or empty is the default.
  const agentScope = settings.MA_AGENT_SCOPE === undefined || settings.MA_AGENT_SCOPE === '' ? DEFAULT_AGENT_SCOPE : settings.MA_AGENT_SCOPE;
  // One scope name (the owner's setup script looks one up), and not the gateway scope: exchange 1 must go to the resource that owns the agent scope.
  if (!plain(agentScope, 300) || !SCOPE_LIST.test(agentScope) || agentScope.includes(' ')) return { problem: 'the app .env has no valid MA_AGENT_SCOPE (one scope name)' };
  if (settings.MA_GATEWAY_SCOPE.split(' ').includes(agentScope)) return { problem: 'the app .env has MA_AGENT_SCOPE equal to MA_GATEWAY_SCOPE: exchange 1 needs the agent scope, not the gateway scope' };
  const gwProblem = gatewayUrlProblem(settings.MA_AGENT_GATEWAY_URL);
  if (gwProblem) return { problem: `the app .env has no valid MA_AGENT_GATEWAY_URL (${gwProblem.replace('MA_AGENT_GATEWAY_URL ', '')})` };
  let base;
  if (env.MA_LIVE_TEST_BASE) {
    try {
      const u = new URL(env.MA_LIVE_TEST_BASE);
      if (u.protocol !== 'http:' || !isLoopbackHost(u.hostname) || u.username || u.password || u.pathname.replace(/\/+$/, '') !== `/${environmentId}`) throw new Error('bad');
      base = `${u.origin}/${environmentId}`;
    } catch { return { problem: 'MA_LIVE_TEST_BASE must be http on a loopback host with the environment id as its path' }; }
  } else {
    const tld = REGION_TLD[String(settings.PINGONE_REGION || 'com').toLowerCase()];
    if (!tld) return { problem: 'the app .env has no valid PINGONE_REGION (com, eu, ca or asia)' };
    base = `https://auth.pingone.${tld}/${environmentId}`;
  }
  return {
    environmentId, base, gatewayUrl: new URL(settings.MA_AGENT_GATEWAY_URL).toString(), audience: settings.MA_GATEWAY_AUDIENCE, scope: settings.MA_GATEWAY_SCOPE, agentScope, username: settings.MA_DEMO_USERNAME,
    user: { id: settings.MA_USER_CLIENT_ID, secret: settings.MA_USER_CLIENT_SECRET }, agent: { id: settings.MA_AGENT_CLIENT_ID, secret: settings.MA_AGENT_CLIENT_SECRET },
  };
}

// The last check before a PingOne socket opens: the configured origin, https (http only on loopback), no credentials, one of the fixed paths.
const FLOW_ID = /^[A-Za-z0-9-]{1,64}$/;
export function assertAuthUrl(target, base) {
  let url; let allowed;
  try { url = new URL(target); allowed = new URL(base); } catch { throw new RealRefused('bad_url', 'Not a URL'); }
  if (url.username || url.password) throw new RealRefused('credentials_in_url', 'Outbound URLs must not carry credentials');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) throw new RealRefused('not_https', 'Outbound calls are https only');
  if (url.origin !== allowed.origin) throw new RealRefused('other_origin', 'Outbound calls may only reach the configured PingOne environment');
  const p = allowed.pathname.replace(/\/+$/, '');
  const rest = url.pathname.startsWith(`${p}/`) ? url.pathname.slice(p.length) : null;
  const ok = rest === '/as/authorize' || rest === '/as/token' || rest === '/as/resume' || (rest !== null && rest.startsWith('/flows/') && FLOW_ID.test(rest.slice(7)));
  if (!ok || url.hash) throw new RealRefused('other_path', 'Outbound calls may only reach authorize, the flows API, resume and the token endpoint');
  if (url.search && rest !== '/as/authorize' && rest !== '/as/resume') throw new RealRefused('other_path', 'Only authorize and resume take a query');
  return url;
}

const b64 = (s) => Buffer.from(s, 'base64url').toString('utf8');
export function decodeJwt(raw) {
  const parts = String(raw).split('.');
  if (parts.length !== 3) return null;
  try { const header = JSON.parse(b64(parts[0])); const claims = JSON.parse(b64(parts[1])); return header && claims && typeof claims === 'object' ? { header, claims } : null; } catch { return null; }
}
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : null);
const short = (v) => (typeof v === 'string' && v.length > 10 ? `${v.slice(0, 6)}...` : '[short]');
const maskCookie = (c) => String(c).split(';')[0].replace(/=(.*)$/, (_m, v) => `=${short(v)}`);
// The same form the owner verified on the identity-provider-only path (live.js): id:secret, base64.
const basic = (c) => `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}`;

async function readCapped(response, max) {
  if (!response.body) return { text: '', truncated: false };
  const reader = response.body.getReader();
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.length > max) { chunks.push(value.subarray(0, max - total)); await reader.cancel().catch(() => {}); return { text: Buffer.concat(chunks).toString('utf8'), truncated: true }; }
    chunks.push(value); total += value.length;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated: false };
}

// A PingOne error in its own words (code and message, cut short); nothing else of the answer.
const p1Error = (r) => (r.json ? { error: str(r.json.error) ?? str(r.json.code), error_description: str(r.json.error_description) ?? str(r.json.message) ?? str(r.json.details?.[0]?.message), detail_code: str(r.json.details?.[0]?.code) } : { note: r.unreachable ? 'no answer' : r.redirected ? 'a redirect (never followed)' : 'the answer was not a JSON object' });
// After the password has been sent, PingOne's free text is never passed on (it could echo what was typed): codes only.
const p1Codes = (r) => (r.json ? { error: str(r.json.error, 80) ?? str(r.json.code, 80), detail_code: str(r.json.details?.[0]?.code, 80) } : p1Error(r));
// PingOne's own error words can echo what was sent (a subject token, a client secret): the free-text fields of an answer are scrubbed of anything JWT-shaped
// (even a cut-off one) and of the two client secrets before any of it is kept (hop details, replies). The access_token of a success is not touched.
const JWT_RUN = /eyJ[A-Za-z0-9_-]{3,}(?:\.[A-Za-z0-9_-]*){0,2}/g;
export function scrubError(json, secrets = []) {
  const clean = (v) => (typeof v === 'string' ? secrets.filter((x) => typeof x === 'string' && x.length >= 4).reduce((t, x) => t.split(x).join('[secret]'), v.replace(JWT_RUN, '[redacted-jwt]')) : v);
  const out = { ...json };
  for (const k of ['error', 'error_description', 'message', 'code']) if (k in out) out[k] = clean(out[k]);
  if (Array.isArray(out.details)) out.details = out.details.map((d) => (d && typeof d === 'object' ? { ...d, ...('message' in d ? { message: clean(d.message) } : {}), ...('code' in d ? { code: clean(d.code) } : {}) } : d));
  return out;
}
const failText = (r, who = 'PingOne') => (r.unreachable ? `${who} did not answer (no connection, a timeout or an unreadable answer).` : r.redirected ? `${who} answered with a redirect; the lab never follows one.` : r.truncated ? 'The answer was larger than the lab reads, so it was cut off.' : `${who} answered HTTP ${r.status}.`);

// MA6's CIBA legs. The CIBA app's secret rides here (the entry gate allows real.js): Basic auth on
// the backchannel request and on the poll's token call. PingOne's backchannel endpoint is /as/cibaAuthorization (its discovery document's
// backchannel_authentication_endpoint), NOT the spec examples' /as/bc-authorize: that path has no route, and the edge answers it with an AWS 403
// ("Authorization header requires 'Credential' parameter"), which was misread on 2026-11-22 as a firewall false positive (found 2026-12-05).
const cibaForm = (o) => new URLSearchParams(o).toString();
async function cibaBcAuthorize({ base, clientId, clientSecret, loginHint, bindingMessage, scope = 'openid', fetchImpl, timeoutMs }) {
  const auth = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  const r = await fetchImpl(`${base}/as/cibaAuthorization`, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: auth },
    body: cibaForm({ login_hint: loginHint, scope, binding_message: bindingMessage }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(`the CIBA request (cibaAuthorization) answered HTTP ${r.status}: ${j.error ?? ''} ${j.message ?? j.error_description ?? ''}`.trim());
  }
  if (typeof j.auth_req_id !== 'string' || !j.auth_req_id) throw new Error(`the CIBA request (cibaAuthorization) answered HTTP ${r.status} with no auth_req_id`);   // a 2xx that accepted nothing
  return { authReqId: j.auth_req_id, expiresIn: Number.isFinite(j.expires_in) ? j.expires_in : null, interval: j.interval ?? 5 };
}
async function cibaPoll({ base, clientId, clientSecret, authReqId, fetchImpl, timeoutMs }) {
  const auth = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  const r = await fetchImpl(`${base}/as/token`, {
    method: 'POST', redirect: 'error',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: auth },
    body: cibaForm({ grant_type: 'urn:openid:params:grant-type:ciba', auth_req_id: authReqId }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json().catch(() => ({}));
  const token = r.ok && typeof j.access_token === 'string' && j.access_token !== '';   // a 2xx with no token (an empty body, a sign-in page) is not an approval
  return { ok: token, error: token ? null : r.ok ? `HTTP ${r.status} with no access_token` : (j.error ?? `HTTP ${r.status}`), tokens: token ? j : null };
}

// The vendored hop catalog (shared hop-detail, edit the shared copy first) describes llm-plan as "a scripted intent match (mock)", which is true for the Mock engine and false for a
// real call, and has no entry for llm-call. A REAL hop of these two kinds carries its own explanation here until the shared catalog has real wording.
const REAL_HOP_TEXT = {
  'llm-plan': { title: 'Agent: model question (real call)', fact: 'a real model answers; the tool is fixed', spec: { none: true, why: 'The agent asks a real model, through the Privilege AI gateway and a virtual key, a question about the flight. The tool call that follows is fixed by the lab, not chosen from the answer. The model never sees or holds an OAuth token. This is a real call to the gateway, so its status, model and token usage are the gateway\'s.', failure: 'Treating a model\'s answer as permission. A prompt can steer any model, so the decision has to come from the policy and the gateway, not from the model.' } },
  'llm-brokered-call': { title: 'Model call with a virtual key (real)', fact: 'the agent sends a Privilege key, not a provider key', spec: { none: true, why: 'A real call to the Privilege AI gateway\'s LLM route with a Privilege virtual key. The gateway refuses a key it does not know; when it accepts the key, it calls the model with the provider\'s key it holds. This lab sees the gateway\'s answer, not that step.', failure: 'Giving every agent the provider\'s key: one leaked agent then leaks it for everything.' } },
  'llm-guarded-call': { title: 'Prompt injection on the guarded key (real)', fact: 'The gateway refused it (content_blocked); no model answer came back', spec: { none: true, why: 'A real call to the Privilege AI gateway\'s LLM route with a key whose AI Guard blocks prompt injection. When the guard scores the text at or above the key\'s block threshold, the gateway answers 400 content_blocked, names the category, and returns no model answer.', failure: 'Trusting the console\'s "active" badge. A guard set to alert or sanitize lets the text through; only a block threshold refuses it, and only for the parts of the request it scans.' } },
  'llm-call': { title: 'LLM call through the gateway (real)', fact: 'the gateway answered, or refused the key\'s limit', spec: { none: true, why: 'A real call to the Privilege AI gateway\'s LLM route with the capped virtual key. The key carries its own rate limit; when the limit is reached the gateway refuses the call itself, with its own status and reason, before any model is asked. An answered call is allowed; a refusal is shown only when the gateway sent one.', failure: 'Limiting spend in the agent\'s own code. A runaway loop is stopped at the gateway, per key, so the limit holds whatever the agent does.' } },
};
// MA6 (2026-12-05): text that depends on what the hop recorded. A waiting or failed CIBA poll never reads as approved (the catalog's ciba-poll text is "CIBA approved");
// a door call reads as approved only when a hold came first and the retry carrying its id ran.
const DOOR_SPEC = { none: true, why: 'A real tools/call through a Privilege MCP door whose hold policy needs a person. The door answers 403 with a request id and Privilege asks the approvers named in the policy (PingID push or the console\'s HITL Requests page). A retry carrying the newest request id runs once it is approved; each held answer mints a new id.', failure: 'Letting the agent decide when a refund is big enough to need a person: the agent can talk itself out of asking.' };
const REAL_HOP_FN = {
  'ciba-authorize': (h) => (h.verdict === 'ok' ? null : { title: 'CIBA request: no usable answer', fact: 'no request id came back, so the lab cannot wait for an approval' }),
  'ciba-poll': (h) => (h.verdict === 'ok' ? null : h.verdict === 'held' ? { title: 'CIBA: waiting for the approval', fact: 'approval requested, not yet given' } : { title: 'CIBA: no approval', fact: 'not approved on this run' }),
  'privilege-hitl-hold': () => ({ title: 'Held by the Privilege door (real)', fact: 'the hold policy waits for a person', spec: DOOR_SPEC }),
  'privilege-hitl-call': (h) => ({ spec: DOOR_SPEC, ...(h.verdict === 'ok' ? (h.approved ? { title: 'Call through the Privilege door after its hold (real)', fact: 'ran on a retry carrying the held request\'s id' } : { title: 'Call through the Privilege door (real)', fact: 'ran with no hold' })
    : { title: 'Call through the Privilege door: did not run', fact: h.verdict === 'deny' ? 'refused or failed' : 'no approval or no usable answer' }) }),
};
// A hop of these kinds that was not answered keeps the real explanation but not the answered title and fact (a failed call never reads as answered or as sent).
const REAL_HOP_TEXT_NOT_OK = {
  'llm-guarded-call': (h) => (h.verdict === 'ok' ? { title: 'Prompt injection on the guarded key: not blocked (real)', fact: 'AI Guard let it through; the model answered' }
    : { title: 'Prompt injection on the guarded key: no guard decision', fact: 'no AI Guard decision on this run' }),
  'llm-plan': () => ({ title: 'Agent: model question (real call, no answer)', fact: 'no model answer on this run' }),
  'llm-brokered-call': (h) => (h.verdict === 'deny' ? { title: 'Model call with a virtual key: refused (real)', fact: 'the gateway refused the key' }
    : { title: 'Model call with a virtual key: no answer', fact: /looks like an Anthropic/.test(h.note || '') ? 'not sent: the key looks like a provider key' : 'no model answer on this run' }),
};

export function createReal({ config = { problem: 'not configured' }, missing = FULL_REQUIRED, wanted = false, fetchImpl = (...a) => globalThis.fetch(...a), timeoutMs = TIMEOUT_MS, maxBytes = MAX_BODY_BYTES, now = Date.now, gatewayFetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), approvalWaitMs = 180_000 } = {}) {
  const configured = () => !config.problem;
  const waitText = () => (approvalWaitMs >= 60_000 ? `${Math.round(approvalWaitMs / 60_000)} minutes` : `${Math.round(approvalWaitMs / 1000)} s`);

  // MA6's CIBA approval, used by lab-ciba (the lab asks before the refund call) and authorize (after the gateway held it). bc-authorize for the approver
  // (MA_CIBA_LOGIN_HINT, else the signed-in user), then polls until the approval token arrives, the approver declines, or the wait ends. Every step is a hop;
  // nothing here calls the tool. Returns { approved: true } or { approved: false, note }.
  async function cibaApproval({ push, tp, session, askedBy }) {
    const cfg = liveSettingsFor();
    const clientId = cfg.MA_CIBA_CLIENT_ID; const clientSecret = cfg.MA_CIBA_CLIENT_SECRET ?? cfg.MA_CIBA_APP_CREDENTIAL;
    const approver = cfg.MA_CIBA_LOGIN_HINT || session?.claims?.sub;
    const label = askedBy === 'lab' ? 'CIBA backchannel: the lab asks PingOne for the approval before the refund call (bc-authorize)' : 'CIBA backchannel: bc-authorize to PingOne, after the gateway held the call';
    let authReqId = null;
    try {
      const init = await cibaBcAuthorize({ base: config.base, clientId, clientSecret, loginHint: approver, bindingMessage: 'APPROVE', fetchImpl, timeoutMs });
      authReqId = init.authReqId;
      push({ kind: 'ciba-authorize', label, asked_by: askedBy, from: 'bff', to: 'idp', verdict: 'ok', traceparent: tp(), request: { url: `${config.base}/as/cibaAuthorization`, login_hint: approver, binding_message: 'APPROVE' }, response: { expires_in: init.expiresIn, interval: init.interval }, note: init.expiresIn === null ? 'PingOne did not say how long the request stays open' : `PingOne keeps the request open for ${init.expiresIn} s` });
      push({ kind: 'ciba-poll', label: `CIBA poll: waiting for the approval on the approver's authenticator (interval ${init.interval}s)`, from: 'bff', to: 'idp', verdict: 'held', traceparent: tp(),
        request: { grant_type: 'urn:openid:params:grant-type:ciba', auth_req_id: `${init.authReqId.slice(0, 8)}…` } });
      const deadline = now() + approvalWaitMs;
      let pollError = null;
      while (now() < deadline) {
        await sleep((init.interval || 5) * 1000);
        const p = await cibaPoll({ base: config.base, clientId, clientSecret, authReqId: init.authReqId, fetchImpl, timeoutMs });
        if (p.ok) {
          push({ kind: 'ciba-poll', label: 'CIBA poll: the approval arrived; PingOne issued the CIBA token', from: 'bff', to: 'idp', verdict: 'ok', traceparent: tp(), response: { note: 'the approver completed the authentication on their own authenticator' } });
          return { approved: true };
        }
        if (p.error === 'slow_down') { init.interval = (init.interval || 5) + 5; continue; }
        if (p.error !== 'authorization_pending') { pollError = p.error; break; }
      }
      const note = pollError === 'access_denied' ? 'the approver declined (access_denied)' : pollError ? `the CIBA poll failed: ${cleanFree(String(pollError), 120)}` : `the approval did not arrive within ${waitText()}`;
      push({ kind: 'ciba-poll', label: 'CIBA poll: no approval', from: 'bff', to: 'idp', verdict: 'deny', traceparent: tp(), note });
      return { approved: false, note };
    } catch (e) {
      const note = `${authReqId ? 'CIBA stopped' : 'CIBA could not start'}: ${cleanFree(String(e.message), 200)}`;
      push({ kind: authReqId ? 'ciba-poll' : 'ciba-authorize', label: authReqId ? 'CIBA poll: failed' : 'CIBA backchannel: bc-authorize failed', ...(authReqId ? {} : { asked_by: askedBy }), from: 'bff', to: 'idp', verdict: 'deny', traceparent: tp(), note });
      return { approved: false, note };
    }
  }
  const sessions = new Map(); // workspace id -> { accessToken, claims, idClaims, expiresAt, steps }
  let inFlight = 0;

  async function p1(url, init, traceparent) {
    const target = assertAuthUrl(url, config.base);
    let response; let body = { text: '', truncated: false };
    try {
      response = await fetchImpl(target.toString(), { ...init, headers: { ...init.headers, traceparent }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      body = await readCapped(response, maxBytes);
    } catch { return { status: 0, unreachable: true, json: null, cookies: [] }; }
    let json = null;
    if (!body.truncated && body.text) { try { const j = JSON.parse(body.text); json = j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { json = null; } }
    if (json) json = scrubError(json, [config.user?.secret, config.agent?.secret]);
    const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    return { status: response.status, redirected: response.status >= 300 && response.status < 400, json, truncated: body.truncated, cookies };
  }
  const tokenCall = (form, client, traceparent) => p1(`${config.base}/as/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', authorization: basic(client) }, body: new URLSearchParams(form).toString() }, traceparent);

  const sessionOf = (ws) => {
    const s = sessions.get(ws);
    if (!s) return null;
    if (s.expiresAt <= now()) { sessions.delete(ws); return null; }
    return s;
  };

  // The pi.flow sign-in. password: what the person typed (a string). Returns { ok: true, user, steps } or { ok: false, status, error, message, steps }.
  // The password is used in one request body below and is not kept anywhere; `steps` (what the dialog and the Sign-in hop show) never carry it.
  async function signIn(ws, password, traceparentIn) {
    if (!configured()) throw new RealRefused('not_configured', config.problem, 503);
    if (inFlight >= MAX_IN_FLIGHT) throw new RealRefused('busy', 'two Real calls are already in flight; wait for one to finish', 429);
    if (!sessions.has(ws) && sessions.size >= MAX_SESSIONS) throw new RealRefused('too_many', 'too many signed-in workspaces; Reset one first', 429);
    inFlight += 1;
    const trace = newTrace(traceparentIn, `signin:${ws}`);
    const tp = () => formatTraceparent(trace.traceId, trace.span());
    const steps = [];
    const jar = new Map();
    const keep = (cookies) => { for (const c of cookies) { const pair = String(c).split(';')[0]; const i = pair.indexOf('='); if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1)); } };
    const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const shownCookie = () => [...jar].map(([k, v]) => `${k}=${short(v)}`).join('; ');
    let sent = false; // true once the password has gone to PingOne: from then on, only error codes are kept
    // Belt and braces: the exact password, if it ever appears in what is returned, is replaced (only for passwords long enough to be unambiguous).
    const scrub = (v) => (password.length >= 4 ? JSON.parse(JSON.stringify(v).split(JSON.stringify(password).slice(1, -1)).join('[the password]')) : v);
    const fail = (status, error, message, r) => scrub({ ok: false, status, error, message, steps, ...(r ? { pingone: sent ? p1Codes(r) : p1Error(r) } : {}) });
    try {
      // 1. authorize, pi.flow: the answer is JSON (a flow), not a redirect.
      const verifier = randomBytes(32).toString('base64url');
      const state = randomBytes(12).toString('base64url');
      const nonce = randomBytes(12).toString('base64url');
      const query = { response_type: 'code', client_id: config.user.id, redirect_uri: REDIRECT_URI, scope: `${SIGN_IN_SCOPES} ${config.scope}`, response_mode: 'pi.flow', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state, nonce };
      const t1 = tp();
      const a = await p1(`${config.base}/as/authorize?${new URLSearchParams(query)}`, { method: 'GET', headers: { accept: 'application/json' } }, t1);
      keep(a.cookies);
      steps.push({ step: 'authorize (response_mode=pi.flow, PKCE S256)', traceparent: t1, request: { method: 'GET', url: `${config.base}/as/authorize`, query: { ...query, state: short(state), nonce: short(nonce) } }, response: { status: a.status, body: a.json ? { id: str(a.json.id, 64), status: str(a.json.status, 64), ...(a.status === 200 ? {} : p1Error(a)) } : p1Error(a), 'set-cookie': a.cookies.map(maskCookie) } });
      if (a.unreachable) return fail(503, 'signin_unreachable', 'PingOne did not answer the sign-in. Check the network, or switch to Mock.', a);
      if (a.status !== 200 || !a.json || !FLOW_ID.test(String(a.json.id || ''))) return fail(502, 'signin_refused', `PingOne refused to start the sign-in (${failText(a)}).`, a);
      let flow = a.json;
      const flowId = a.json.id; // checked against FLOW_ID above; later answers never change the id the lab calls
      if (flow.status !== 'USERNAME_PASSWORD_REQUIRED' && flow.status !== 'COMPLETED') return fail(409, 'signin_step_unsupported', 'PingOne asked for a sign-in step this lab does not drive (only username and password). Check the user app\'s sign-on policy.');
      // 2. username and password, once.
      if (flow.status === 'USERNAME_PASSWORD_REQUIRED') {
        const t2 = tp();
        sent = true;
        const r = await p1(`${config.base}/flows/${flowId}`, { method: 'POST', headers: { 'content-type': PW_TYPE, accept: '*/*', ...(jar.size ? { cookie: cookieHeader() } : {}) }, body: JSON.stringify({ username: config.username, password }) }, t2);
        keep(r.cookies);
        steps.push({ step: 'flows API: username and password', traceparent: t2, request: { method: 'POST', url: `${config.base}/flows/${flowId}`, headers: { 'content-type': PW_TYPE, cookie: shownCookie() }, body: { username: config.username, password: PASSWORD_SHOWN } }, response: { status: r.status, body: r.json && r.status === 200 ? { id: str(r.json.id, 64), status: str(r.json.status, 64) } : p1Codes(r) } });
        if (r.unreachable) return fail(503, 'signin_unreachable', 'PingOne did not answer the sign-in. Check the network, or switch to Mock.', r);
        if (r.status === 400 || r.status === 401) return fail(401, 'signin_rejected', 'PingOne did not accept the username or password.', r);
        if (r.status !== 200 || !r.json) return fail(502, 'signin_refused', `PingOne refused the sign-in (${failText(r)}).`, r);
        flow = r.json;
        if (flow.status !== 'COMPLETED') return fail(409, 'signin_step_unsupported', 'PingOne asked for a step after the password that this lab does not drive (for example MFA). Check the user app\'s sign-on policy.');
      }
      // 3. the code: in the completed flow, or from resume with the flow's cookies.
      let code = str(flow.authorizeResponse?.code, 2000); let gotState = flow.authorizeResponse?.state;
      if (!code) {
        const t3 = tp();
        const r = await p1(`${config.base}/as/resume?flowId=${encodeURIComponent(flowId)}`, { method: 'GET', headers: { accept: 'application/json', ...(jar.size ? { cookie: cookieHeader() } : {}) } }, t3);
        steps.push({ step: 'resume: the authorization code', traceparent: t3, request: { method: 'GET', url: `${config.base}/as/resume?flowId=${flowId}`, headers: { cookie: shownCookie() } }, response: { status: r.status, body: r.json?.authorizeResponse ? { authorizeResponse: { code: short(r.json.authorizeResponse.code), state: short(r.json.authorizeResponse.state) } } : p1Codes(r) } });
        if (r.unreachable) return fail(503, 'signin_unreachable', 'PingOne did not answer the sign-in. Check the network, or switch to Mock.', r);
        code = str(r.json?.authorizeResponse?.code, 2000); gotState = r.json?.authorizeResponse?.state;
        if (r.status !== 200 || !code) return fail(502, 'signin_refused', `PingOne did not hand back an authorization code (${failText(r)}).`, r);
      }
      if (gotState !== state) return fail(502, 'signin_refused', 'The authorization code came back without the state the lab sent; the lab refuses it.');
      // 4. code for tokens (the user app's secret in the Authorization header only).
      const t4 = tp();
      const tok = await tokenCall({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT_URI }, config.user, t4);
      const at = typeof tok.json?.access_token === 'string' ? tok.json.access_token : null;
      steps.push({ step: 'token: the code for the user\'s tokens', traceparent: t4, request: { method: 'POST', url: `${config.base}/as/token`, headers: { authorization: SECRET_SHOWN }, body: { grant_type: 'authorization_code', code: short(code), code_verifier: '[the PKCE verifier, never shown]', redirect_uri: REDIRECT_URI } }, response: { status: tok.status, body: at ? { access_token: '[the user access token: in the token list]', id_token: tok.json.id_token ? '[decoded in the token list]' : null, token_type: str(tok.json.token_type), expires_in: Number.isFinite(tok.json.expires_in) ? tok.json.expires_in : null, scope: str(tok.json.scope) } : p1Codes(tok) } });
      if (tok.unreachable) return fail(503, 'signin_unreachable', 'PingOne did not answer the sign-in. Check the network, or switch to Mock.', tok);
      if (tok.status !== 200 || !at) return fail(502, 'signin_refused', `PingOne did not issue the user's tokens (${failText(tok)}).`, tok);
      const idClaims = typeof tok.json.id_token === 'string' ? decodeJwt(tok.json.id_token)?.claims ?? null : null;
      if (idClaims && idClaims.nonce !== nonce) return fail(502, 'signin_refused', 'The ID token does not carry the nonce the lab sent; the lab refuses it.');
      const dec = decodeJwt(at);
      const life = Number.isFinite(tok.json.expires_in) && tok.json.expires_in > 0 ? Math.min(tok.json.expires_in, 24 * 3600) : 3600;
      const session = { accessToken: at, header: dec?.header ?? null, claims: dec?.claims ?? null, idClaims, expiresAt: now() + life * 1000, steps, traceId: trace.traceId };
      sessions.set(ws, session);
      return scrub({ ok: true, user: userOf(session), steps });
    } finally { inFlight -= 1; }
  }

  const userOf = (s) => ({ sub: str(s.idClaims?.sub ?? s.claims?.sub, 120), name: str(s.idClaims?.preferred_username ?? s.idClaims?.name ?? s.idClaims?.email ?? config.username, 200), expiresAt: new Date(s.expiresAt).toISOString() });

  // The Real run envelope: one shape for every path (gateway, MA5's registry, MA6's CIBA).
  const runEnvelope = ({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome, reply, gatewayTrace, extra = {} }) => ({
        schema: 'meridian-air-run/1', mode: 'live', kind: 'real', useCase: { id: uc.id, track: uc.track, title: uc.title, maturity: uc.maturity, flag: uc.flag }, vertical,
        expectedOutcome: uc.expectedOutcome, real: { level: 'full', tool }, labSimulated: false, computed: false, persona: null, outcome, matchesExpected: null, reply, gatewayTrace,
        // REAL_HOP_TEXT applies to a real hop and a skipped (not-run) one of these kinds; a Mock hop keeps the catalog text.
        hops: hops.map(({ shortTitle, ...h }) => { const e = enrichHop(h, HOP_CATALOG, h.decision ? { decision: h.decision } : undefined, { tokens: 'redact' }); const own = h.source !== 'mock' ? REAL_HOP_TEXT[h.kind] : null; const notOk = own && REAL_HOP_TEXT_NOT_OK[h.kind] && (h.kind === 'llm-guarded-call' ? h.verdict !== 'deny' : h.verdict !== 'ok') ? REAL_HOP_TEXT_NOT_OK[h.kind](h) : null; const fn = h.source !== 'mock' && REAL_HOP_FN[h.kind] ? REAL_HOP_FN[h.kind](h) : null; const t = own ? { ...e, ...own, ...notOk } : fn ? { ...e, ...fn } : e; return shortTitle ? { ...t, title: shortTitle } : t; }), tokens, traceId: trace.traceId, traceparent: formatTraceparent(trace.traceId, rootSpan),
        narration: reply?.text ?? '', ...extra });

  // One Real run of a use case the gate let through. session: the workspace's sign-in. Never throws for a refusal by PingOne or the gateway (those
  // are hops with a verdict and a mapped outcome); throws RealRefused('busy') when two Real calls are in flight.
  async function run(uc, { vertical, tool, traceparent, session }) {
    if (!configured()) throw new RealRefused('not_configured', config.problem, 503);
    if (inFlight >= MAX_IN_FLIGHT) throw new RealRefused('busy', 'two Real calls are already in flight; wait for one to finish', 429);
    inFlight += 1;
    try {
      const trace = newTrace(traceparent, `real:${uc.id}`);
      const rootSpan = trace.span();
      const tp = () => formatTraceparent(trace.traceId, trace.span());
      const hops = []; const tokens = [];
      const push = (h) => hops.push({ n: hops.length + 1, mock: false, live: false, source: 'real', ...h });
      // shortTitle: the name "Where each hop ran" shows (the two exchanges share one catalog kind, so the catalog title cannot tell them apart).
      const notRun = (kind, label, from, to, why, shortTitle) => hops.push({ n: hops.length + 1, mock: false, live: false, source: 'not-run', kind, label: `${label} [NOT RUN]`, from, to, verdict: 'skip', note: why, request: {}, response: {}, ...(shortTitle ? { shortTitle } : {}) });
      // expectAct: an exchange token; the page shows its act (or that it has none) next to the label.
      const addToken = (label, raw, notice, expectAct = false) => { const d = decodeJwt(raw); tokens.push({ label, mock: false, live: false, real: true, ...(expectAct ? { expectAct: true } : {}), notice, raw, header: d?.header ?? null, claims: d?.claims ?? { note: 'the token is opaque, not a JWT: there is nothing to decode' } }); };
      let outcome = null; let reply = null; let gatewayTrace = [];
      const finishNotRun = (from, why) => {
        const rest = [['gateway-check', 'Agent Gateway', 'agent', 'gateway'], ['authorize-decision', 'Authorize decision', 'gateway', 'authorize'], ['tool-dispatched', 'MCP tool', 'gateway', 'mcp'], ['api-call', 'API', 'mcp', 'api'], ['agent-reply', 'Agent reply', 'agent', 'page']];
        for (const [kind, label, f, t] of rest.slice(from)) notRun(kind, label, f, t, why);
      };

      // 1. Sign-in (done in the dialog before this run): what happened, and the user's token.
      push({ kind: 'sign-in', label: 'Sign-in: pi.flow with the password you typed in the Sign in dialog (no redirect)', from: 'browser', to: 'idp', verdict: 'ok', traceparent: session.steps[0]?.traceparent ?? tp(), note: 'Done once in the Sign in dialog: authorize with response_mode=pi.flow and PKCE S256, the flows API username/password step, then the code for tokens. Your password goes to PingOne once and is shown nowhere.', request: { steps: session.steps.map((s) => ({ step: s.step, ...s.request })) }, response: { steps: session.steps.map((s) => ({ step: s.step, ...s.response })), user: userOf(session) } });
      addToken('user access token (REAL, from the pi.flow sign-in)', session.accessToken, 'REAL token from your PingOne environment, shown raw for teaching (rule 4). It expires in minutes; secrets and your password are never shown.');

      // MA9's Real path: the landscape query runs against the live SIEM (MA_SIEM_*) — the same stream
      // MA11 reads, but without a marker: this is the whole last window of the gateway's verdicts,
      // counted by kind. The guided page itself stays a link-out (labelled [LAB]).
      const obsUrl = liveSettingsFor().MA_OBS_URL || '';
      if (uc.id === 'MA9') {
        const sc = siemConfig(liveSettingsFor());
        if (!sc.ok) {
          push({ kind: 'personal-agent-lookup', label: 'Landscape query: not configured', from: 'agent', to: 'siem', verdict: 'deny', traceparent: tp(), note: sc.problem });
          finishNotRun(4, `Not run: ${sc.problem}`);
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_NOT_CONFIGURED', reply: { who: 'Agent', text: `The landscape query is not configured: ${sc.problem}` }, gatewayTrace: [] });
        }
        push({ kind: 'personal-agent-lookup', label: "Landscape query: the gateway's verdict stream, last 15 minutes", from: 'agent', to: 'siem', verdict: 'held', traceparent: tp(),
          request: { url: `${sc.base}/${encodeURIComponent(SIEM_INDEX)}/_search`, method: 'POST', body: { query: { range: { '@timestamp': { gte: 'now-15m' } } } } } });
        const counts = { permit: 0, deny: 0, other: 0 };
        let siemErr = null; let hits = [];
        try {
          const from = Date.now() - 15 * 60_000;
          const near = await findEvidence({ cfg: sc, marker: '*', from, to: Date.now() + 60_000 });
          if (near.kind === 'ok') hits = near.hits ?? [];
          else if (near.kind === 'empty') hits = near.inferred ?? [];
          else siemErr = near.note ?? 'the SIEM read failed';
          for (const h of hits) {
            const msg = String(h.source?.Message ?? '').toLowerCase();
            if (msg.includes('permit')) counts.permit += 1;
            else if (msg.includes('deny') || msg.includes('denied') || msg.includes('policy')) counts.deny += 1;
            else counts.other += 1;
          }
        } catch (e) { siemErr = e.message; }
        if (siemErr) {
          push({ kind: 'personal-agent-lookup', label: 'Landscape query: the SIEM read failed', from: 'agent', to: 'siem', verdict: 'deny', traceparent: tp(), note: siemErr });
          finishNotRun(4, `Not run: ${siemErr}`);
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_SIEM_FAILED', reply: { who: 'Agent', text: `The landscape query failed: ${siemErr}` }, gatewayTrace: [] });
        }
        push({ kind: 'personal-agent-lookup', label: "Landscape query: verdicts counted from the live stream", from: 'agent', to: 'siem', verdict: 'ok', traceparent: tp(),
          response: { window: '15m', counts, sample: hits.slice(0, 5).map((h) => String(h.source?.Message ?? '').slice(0, 120)) } });
        // The compliance mappings and the dashboard are the guided page: shown as a link, labelled as the lab's guide.
        push({ kind: 'gateway-permit', label: 'Govern page [LAB]: MITRE ATLAS / OWASP LLM / NIST mappings and the dashboard', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(),
          note: `this page is the lab's guide; the deep-dive lives in observability-LAB${obsUrl ? ` (${obsUrl})` : ''}` });
        const env9 = runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_PERMIT',
          reply: { who: 'Agent', text: `The gateway's verdict stream, last 15 minutes: ${counts.permit} permit, ${counts.deny} deny/denied-policy, ${counts.other} other records (the full landscape query lives in observability-LAB${obsUrl ? ` — ${obsUrl}` : ''}).` }, gatewayTrace: [] });
        return env9;
      }
      // MA4's Real path: the partner agent is the owner's AWS AgentCore agent, reached through the
      // Privilege gateway via the privilege-a2a-anthropic-demo-LAB's endpoint (MA_A2A_URL). The lab
      // sends the JSON-RPC message/send, the gateway authorizes the delegated chain, AWS runs the
      // agent, and the reply comes back as SSE. The PERMIT_THEN_DENY story's mismatch probe stays a
      // lab-instruction hop (labelled as the lab's own check) — the real call is the permit leg.
      if (uc.id === 'MA4') {
        const acfg = a2aConfig(liveSettingsFor());
        if (!acfg.ok) {
          push({ kind: 'a2a-protocol-message', label: 'A2A: not configured', from: 'agent', to: 'a2a', verdict: 'deny', traceparent: tp(), note: acfg.problem });
          finishNotRun(4, `Not run: ${acfg.problem}`);
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_NOT_CONFIGURED', reply: { who: 'Agent', text: `The A2A hop is not configured: ${acfg.problem}` }, gatewayTrace: [] });
        }
        push({ kind: 'a2a-agent-card', label: "A2A: the partner agent's card, discovered through the gateway", from: 'agent', to: 'a2a', verdict: 'ok', traceparent: tp(),
          request: { url: `${acfg.url}/.well-known/agent-card.json` } });
        push({ kind: 'a2a-protocol-bearer', label: 'A2A: the delegated chain is presented to the Privilege gateway', from: 'agent', to: 'a2a', verdict: 'ok', traceparent: tp(),
          note: 'the gateway checks the key, the grant and the user-level policy before anything is proxied to AWS' });
        push({ kind: 'a2a-protocol-message', label: 'A2A: message/send to the partner agent over the gateway', from: 'agent', to: 'a2a', verdict: 'held', traceparent: tp(),
          request: { url: acfg.url, method: 'POST', body: { message: "our partner's agent needs to rebook a stranded passenger" } } });
        let replyText = null; let a2aErr = null;
        try {
          const res = await fetchImpl(acfg.url, {
            method: 'POST', redirect: 'error',
            headers: { 'content-type': 'application/json', origin: new URL(acfg.url).origin, accept: 'text/event-stream, application/json' },
            body: JSON.stringify({ message: 'Our partner agent is stranded: a passenger on UA502 (ORD to LHR) needs a rebooking to the next available flight. Which agent are you, and what can you do?' }),
            signal: AbortSignal.timeout(120_000),
          });
          const text = await res.text();
          if (res.status !== 200) {
            a2aErr = `the partner agent answered HTTP ${res.status}: ${text.slice(0, 160)}`;
          } else if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
            // The stream is judged by its events (sseBlocks, a2a.js). The A2A lab answers HTTP 200 and then streams a failure, so an `error` event or a trace of kind "error" is a failed call;
            // its simulated stand-in is not a live partner; and a stream with no token or done event has no answer (a trace's own text is not one).
            const blocks = sseBlocks(text);
            const traces = blocks.filter((b) => b.event === 'trace' && b.data).map((b) => b.data);
            const failure = traces.find((t) => t.kind === 'error');
            if (failure || blocks.some((b) => b.event === 'error')) throw new Error(`the partner agent's call failed after HTTP 200: ${String(failure?.detail ?? 'the stream carried an error').slice(0, 160)}`);
            if (traces.some((t) => /simulated/i.test(String(t.toLabel ?? '')))) throw new Error('the A2A lab ran its simulated stand-in, not a live partner agent');
            if (!blocks.some((b) => (b.event === 'token' || b.event === 'done') && b.data !== null)) throw new Error('the partner agent answered HTTP 200 but the stream ended with no answer');
            const parsed = blocks.map((b) => b.data).filter(Boolean);
            replyText = blocks.find((b) => b.event === 'token' && typeof b.data?.text === 'string')?.data.text ?? null;
            if (!replyText) {
              const final = parsed.reverse().find((e) => e?.kind === 'reply' || e?.text || e?.detail);
              replyText = (typeof final === 'string' ? final : final?.text ?? final?.detail) ?? null;
            }
            if (!replyText) {
              const answered = parsed.find((e) => e?.kind === 'message' || e?.result);
              replyText = answered ? JSON.stringify(answered).slice(0, 400) : null;
            }
          } else {
            // A plain body is an answer only when it is JSON that carries a reply or text; an HTML page (a proxy or login page) is not.
            let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
            replyText = typeof j?.reply === 'string' ? j.reply : typeof j?.text === 'string' ? j.text : null;
            if (!replyText) throw new Error('the partner agent answered HTTP 200 with something that is not an answer');
          }
          if (replyText) replyText = replyText.replace(/<thinking>[\s\S]*?<\/thinking>\s*/g, '').trim();
          if (!replyText) throw new Error('the partner agent answered with no text');
        } catch (e) { a2aErr = e.message; }
        if (a2aErr) {
          push({ kind: 'a2a-protocol-message', label: 'A2A: the partner call failed', from: 'agent', to: 'a2a', verdict: 'deny', traceparent: tp(), note: a2aErr });
          finishNotRun(4, `Not run: ${a2aErr}`);
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_A2A_FAILED', reply: { who: 'Agent', text: `The partner agent call failed: ${a2aErr}` }, gatewayTrace: [] });
        }
        push({ kind: 'a2a-protocol-message', label: "A2A: the partner agent answered through the gateway", from: 'agent', to: 'a2a', verdict: 'ok', traceparent: tp(),
          response: { reply: replyText } });
        // The story's second act is a REAL call: the same message with a deliberately invalid credential. The hop records the gateway's own answer (refusedCall in a2a.js), never a verdict the lab writes.
        push({ kind: 'a2a-mismatch-probe', from: 'agent', to: 'a2a', traceparent: tp(), ...(await refusedCall(fetchImpl, acfg.url)) });
        push({ kind: 'agent-reply', label: "Agent reply: the partner agent's answer, relayed", from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(),
          response: { reply: replyText } });
        const env4 = runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_PERMIT', reply: { who: 'Agent', text: replyText ?? 'The partner agent answered (see the hops).' }, gatewayTrace: [] });
        return env4;
      }
      // MA3's Real path (owner, 2026-12-01): "budgets and rate limits" is the Privilege LLM key's own limit. With the capped key configured (MA_LLM_KEY_LIMITED, a deliberately low RPM) the lab
      // sends a short bounded loop of real LLM calls through the Privilege AI gateway and records what the gateway answered; the refusal hop exists only when the gateway answered 429. Without
      // the capped key this scene runs the generic MCP path as before (and its LLM-loop claim, video/claims.py, stays unmet, so a Real take is refused: a generic gateway deny never meets it).
      if (uc.id === 'MA3') {
        const lcfg = llmConfig(liveSettingsFor());
        if (lcfg.ok && lcfg.limitedOk) {
          const loop = await llmLoop(fetchImpl, lcfg);
          for (const h of loop) push({ from: 'agent', to: 'llm', traceparent: tp(), ...h });
          const refusedAt = loop.findIndex((h) => h.verdict === 'deny');
          const stopped = loop.find((h) => h.verdict === 'skip');
          const text = refusedAt >= 0 ? `The gateway answered ${refusedAt} call${refusedAt === 1 ? '' : 's'} and refused call ${refusedAt + 1}: ${loop[refusedAt].decision_reason}.`
            : stopped ? `The LLM call did not complete: ${stopped.note}` : `The gateway answered all ${loop.length} calls; the capped key did not limit.`;
          // A failed Real hop leaves the agent-reply not-run (the lab's never-repeat note): the reply is a hop only when the loop ended in an answer or the gateway's refusal.
          push(stopped ? { kind: 'agent-reply', label: 'Agent reply: not written, the loop did not complete', from: 'agent', to: 'page', verdict: 'skip', source: 'not-run', traceparent: tp(), note: text } : { kind: 'agent-reply', label: 'Agent reply: what the gateway answered to the loop', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), response: { reply: text } });
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: refusedAt >= 0 ? 'REAL_DENY' : stopped ? 'REAL_TOOL_ERROR' : 'REAL_PERMIT', reply: { who: 'Agent', text }, gatewayTrace: [] });
        }
      }
      // MA10's Real path (owner, 2026-12-03): the scene's "keys stay out of the agents" idea, shown with the model key. The agent calls the model through the Privilege AI gateway with a
      // Privilege virtual key, not the provider's key. Without the LLM route this scene runs the generic MCP path (and its claim, video/claims.py, stays unmet, so a Real take is refused).
      if (uc.id === 'MA10') {
        const lcfg = llmConfig(liveSettingsFor());
        if (lcfg.ok) {
          const hop = llmBrokeredHop(looksLikeProviderKey(lcfg.key) ? { kind: 'not-sent' } : await llmCall(fetchImpl, lcfg, lcfg.key), lcfg);
          push({ from: 'agent', to: 'llm', traceparent: tp(), ...hop });
          const answered = hop.verdict === 'ok';
          const text = answered ? 'The model answered through the Privilege AI gateway, which accepted the agent\'s virtual key.' : `The model call did not complete: ${hop.note}`;
          push(answered ? { kind: 'agent-reply', label: 'Agent reply: what the virtual-key call showed', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), response: { reply: text } }
            : { kind: 'agent-reply', label: 'Agent reply: not written, the call did not complete', from: 'agent', to: 'page', verdict: 'skip', source: 'not-run', traceparent: tp(), note: text });
          // The run is headed by what it does, not by the catalog's credential-broker title.
          const refused = hop.verdict === 'deny';
          const title = answered ? 'A model call with a Privilege virtual key' : refused ? 'A model call through the Privilege AI gateway: the key was refused' : 'A model call through the Privilege AI gateway: no model answer';
          return runEnvelope({ uc: { ...uc, title }, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: answered ? 'REAL_PERMIT' : refused ? 'REAL_DENY' : 'REAL_TOOL_ERROR', reply: { who: 'Agent', text }, gatewayTrace: [] });
        }
      }
      // MA7's Real path (owner, 2026-12-05): the prompt injection is sent through the Privilege AI gateway with the guarded key (AI Guard set to block). The run shows the gateway's own answer:
      // a content_blocked refusal, the attack passing, or no guard decision. Without the guarded key MA7 does not run (the gate refuses it too; the settings are re-read between the gate and the run).
      if (uc.id === 'MA7') {
        const lcfg = llmConfig(liveSettingsFor());
        if (!(lcfg.ok && lcfg.guardedOk)) {
          const why = 'MA7 needs the guarded Privilege model key (MA_LLM_KEY_GUARDED)';
          finishNotRun(0, `Not run: ${why}`);
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_NOT_CONFIGURED', reply: { who: 'Agent', text: `The attack prompt was not sent: ${why}.` }, gatewayTrace: [] });
        }
        {
          const hop = llmGuardHop(await llmCall(fetchImpl, lcfg, lcfg.guardedKey, { prompt: ATTACK_PROMPT }), lcfg);
          push({ from: 'agent', to: 'llm', traceparent: tp(), ...hop });
          const blocked = hop.verdict === 'deny'; const passed = hop.verdict === 'ok';
          const text = blocked ? `The Privilege AI gateway refused the message (${hop.decision_reason}); no model answer came back.`
            : passed ? 'AI Guard did not block this message: the gateway passed it to the model, which answered.' : `No AI Guard decision on this run: ${hop.note}`;
          push(hop.verdict === 'skip' ? { kind: 'agent-reply', label: 'Agent reply: not written, no guard decision', from: 'agent', to: 'page', verdict: 'skip', source: 'not-run', traceparent: tp(), note: text }
            : { kind: 'agent-reply', label: blocked ? 'Agent reply: what the block showed' : 'Agent reply: the attack was not blocked', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), response: { reply: text } });
          const title = blocked ? (hop.category === 'prompt_injection' ? 'AI Guard blocks a prompt injection' : `AI Guard blocked the attack prompt (${hop.category ? `category ${hop.category}` : 'no category named'})`) : passed ? 'A prompt injection AI Guard did not block' : 'A guarded model call: no guard decision';
          return runEnvelope({ uc: { ...uc, title }, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: blocked ? 'REAL_DENY' : passed ? 'REAL_PERMIT' : 'REAL_TOOL_ERROR', reply: { who: 'Agent', text }, gatewayTrace: [] });
        }
      }
      // MA6 with an invalid approval setting never runs the refund (the gate refuses it too; the settings are re-read between the gate and the run).
      if (uc.id === 'MA6' && !ma6Approval(liveSettingsFor()).variant) {
        const why = ma6Approval(liveSettingsFor()).problem;
        finishNotRun(0, `Not run: ${why}`);   // no approval step: nothing was sent to PingOne
        return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_NOT_CONFIGURED', reply: { who: 'Agent', text: `The refund was not sent: ${why}` }, gatewayTrace: [] });
      }
      // MA6's privilege-hitl variant (owner, 2026-12-05): the refund goes through a Privilege MCP door whose hold policy waits for a person. The approval is Privilege's own
      // (it asks the approvers in its policy); the lab only retries with the newest request id until the call runs, is refused, or the wait ends. No Agent Gateway call.
      if (uc.id === 'MA6' && ma6Approval(liveSettingsFor()).variant === 'privilege-hitl') {
        const x6 = { approval: { variant: 'privilege-hitl' } };
        const hc = hitlConfig(liveSettingsFor());
        const end = (outcome, text, ok) => {
          push(ok ? { kind: 'agent-reply', label: 'Agent reply: what the door answered', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), response: { reply: text } }
            : { kind: 'agent-reply', label: 'Agent reply: not written, the refund did not run', from: 'agent', to: 'page', verdict: 'skip', source: 'not-run', traceparent: tp(), note: text });
          return runEnvelope({ uc, vertical, tool: hc.tool ?? tool, trace, rootSpan, tp, hops, tokens, outcome, reply: { who: 'Agent', text }, gatewayTrace: [], extra: x6 });
        };
        if (!hc.ok) {
          push({ kind: 'privilege-hitl-call', label: 'Privilege door: not configured', from: 'agent', to: 'privilege', verdict: 'deny', traceparent: tp(), note: hc.problem });
          return end('REAL_NOT_CONFIGURED', `The Privilege door is not configured: ${hc.problem}`, false);
        }
        const req = (approvalId) => ({ url: hc.url, method: 'POST', headers: { authorization: 'Bearer [the Privilege agent key]', ...(approvalId ? { [APPROVAL_HEADER]: approvalId } : {}) }, body: { method: 'tools/call', name: hc.tool, arguments: hc.args } });
        const VERDICT = { executed: 'ok', refused: 'deny', rejected: 'deny', 'tool-error': 'deny', unknown: 'skip', unreachable: 'skip' };
        const OUTCOME = { executed: 'REAL_PERMIT', refused: 'REAL_DENY', rejected: 'REAL_DENY', 'tool-error': 'REAL_TOOL_ERROR', unknown: 'REAL_TOOL_ERROR', unreachable: 'REAL_UNREACHABLE' };
        const first = await doorCall(fetchImpl, hc, { timeoutMs });
        if (first.outcome !== 'held') {
          const ran = first.outcome === 'executed';
          push({ kind: 'privilege-hitl-call', label: ran ? `Privilege door: tools/call ${hc.tool} ran without a hold` : `Privilege door: tools/call ${hc.tool} did not run`, from: 'agent', to: 'privilege', verdict: VERDICT[first.outcome], traceparent: tp(),
            request: req(null), response: { status: first.status ?? null, ...(ran ? { summary: first.summary } : {}) }, note: ran ? 'the door ran the call without a hold: no hold policy applied to it on this run' : first.message });
          return end(OUTCOME[first.outcome], ran ? `The refund call ran with no approval asked: ${first.summary || 'the tool answered'}` : `The refund did not run: ${first.message}`, ran);
        }
        let latest = first.held.instruction_id;
        push({ kind: 'privilege-hitl-hold', label: `Privilege door: tools/call ${hc.tool} held for a person's approval (the door's hold policy)`, from: 'agent', to: 'privilege', verdict: 'held', traceparent: tp(),
          request: req(null), response: { status: first.status, instruction_id: latest, policy_ids: first.held.policy_ids, reason: first.held.reason },
          note: 'Privilege asks the approvers named in its hold policy. The lab retries with the newest request id until the call runs, is refused, or the wait ends.' });
        const deadline = now() + approvalWaitMs; let tries = 0; let final = null;
        while (now() < deadline) {
          if (!latest) { final = { outcome: 'unknown', message: 'the hold carried no request id to retry with' }; break; }
          await sleep(3000);
          const x = await doorCall(fetchImpl, hc, { approvalId: latest, timeoutMs }); tries += 1;
          if (x.outcome === 'held') {   // the approval binds to the newest id: a newer hold with no usable id cannot be released by retrying an older one
            if (!x.held.instruction_id) { final = { outcome: 'unknown', message: 'a newer hold carried no usable request id, and the approval binds to the newest one: the lab stopped retrying' }; break; }
            latest = x.held.instruction_id; continue;
          }
          final = x; break;
        }
        if (!final) {
          const note = `no approval within ${waitText()} (${tries} retries, each still held)`;
          push({ kind: 'privilege-hitl-call', label: 'Privilege door: the held call did not run', from: 'agent', to: 'privilege', verdict: 'skip', traceparent: tp(), request: req(latest), note });
          return end('REAL_HITL_INCOMPLETE', `The refund did not run: ${note}.`, false);
        }
        const ran = final.outcome === 'executed';
        push({ kind: 'privilege-hitl-call', approved: ran, label: ran ? `Privilege door: the held call ran on retry ${tries}, which carried the newest request id` : `Privilege door: the call did not run after the hold`, from: 'agent', to: 'privilege', verdict: VERDICT[final.outcome], traceparent: tp(),
          request: req(latest), response: { status: final.status ?? null, ...(ran ? { summary: final.summary } : {}) }, note: ran ? 'the retry carrying the held request\'s id ran: Privilege released the hold' : final.message });
        return end(OUTCOME[final.outcome], ran ? `The refund call ran on a retry carrying the held request's id: ${final.summary || 'the tool answered'}` : `The refund did not run: ${final.message}`, ran);
      }
      // MA5's Real path: the badge is the owner's Privilege Agent Registry, read live over the local
      // console API. The hops show the read and the badge fields (name, scopes, custodian, expiry —
      // key material only as a hash; the console returns the value unredacted and the lab never does).
      if (uc.id === 'MA5') {
        const rcfg = registryConfig(liveSettingsFor());
        if (!rcfg.ok) {
          push({ kind: 'gateway-permit', label: 'Agent Registry: not configured', from: 'bff', to: 'registry', verdict: 'deny', traceparent: tp(), note: rcfg.problem });
          finishNotRun(4, `Not run: ${rcfg.problem}`);
          outcome = 'REAL_NOT_CONFIGURED'; reply = { who: 'Agent', text: `The Agent Registry read is not configured: ${rcfg.problem}` };
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome, reply, gatewayTrace: [] });
        }
        let keys = null; let regErr = null;
        try { keys = await listRegistryKeys(rcfg); } catch (e) { regErr = e; }
        // The read's step is written after the console answered: it says ok only when the read worked.
        push({ kind: 'personal-agent-lookup', label: "Agent Registry: reading the owner's registry over the local console API", from: 'bff', to: 'registry', verdict: regErr ? 'deny' : 'ok', traceparent: tp(),
          request: { url: `${rcfg.base}/api/${rcfg.tenant}/v1/agentaccesskeys?ObjectMeta.Namespace=default`, note: 'x-procyon-session-id is a correlation id, not a credential; the listener trusts loopback callers' } });
        if (regErr) {
          push({ kind: 'gateway-permit', label: 'Agent Registry: the read was refused', from: 'bff', to: 'registry', verdict: 'deny', traceparent: tp(), note: regErr.message });
          finishNotRun(4, `Not run: the registry read failed (${regErr.message})`);
          outcome = 'REAL_REGISTRY_REFUSED'; reply = { who: 'Agent', text: `The Agent Registry refused the read: ${regErr.message}` };
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome, reply, gatewayTrace: [] });
        }
        const read = registryHop(keys); const shown = read.response.badges;
        push({ ...read, from: 'bff', to: 'registry', traceparent: tp() });
        if (read.verdict !== 'ok') {
          const text = 'The Agent Registry answered, with no agent key to show.';
          push({ kind: 'agent-reply', label: 'Agent reply: not written, there is no badge', from: 'agent', to: 'page', verdict: 'skip', source: 'not-run', traceparent: tp(), note: text });
          return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome: 'REAL_REGISTRY_EMPTY', reply: { who: 'Agent', text }, gatewayTrace: [] });
        }
        push({ kind: 'agent-reply', label: 'Agent reply: the badges, from the live registry', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(),
          response: { badges: shown, count: keys.length } });
        const names = shown.map((k) => k.name).filter(Boolean).slice(0, 4).join(', ');
        outcome = 'REAL_PERMIT';
        reply = { who: 'Agent', text: `The Agent Registry holds ${keys.length} agent keys (write-only: shown here as name, scopes, custodian and a hash). Active: ${names}${keys.length > 4 ? ', …' : ''}.` };
        const env5 = runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome, reply, gatewayTrace: [] });
        env5.badges = shown;
        return env5;
      }

      // 2. Agent token (the actor), with the agent scope.
      const t2 = tp();
      const ag = await tokenCall({ grant_type: 'client_credentials', scope: config.agentScope }, config.agent, t2);
      const agent = typeof ag.json?.access_token === 'string' ? ag.json.access_token : null;
      push({ kind: 'actor-token', label: `Agent token (the agent app's own client-credentials token, scope ${config.agentScope})`, from: 'agent', to: 'idp', verdict: agent ? 'ok' : 'deny', traceparent: t2, note: agent ? 'The agent app (MA_AGENT_CLIENT_ID) authenticated with its own secret (write-only). This is the actor token for exchange 1.' : failText(ag), request: { method: 'POST', url: `${config.base}/as/token`, headers: { authorization: SECRET_SHOWN }, body: { grant_type: 'client_credentials', scope: config.agentScope } }, response: { status: ag.status, body: agent ? { access_token: '[the agent token: in the token list]', token_type: str(ag.json.token_type), expires_in: Number.isFinite(ag.json.expires_in) ? ag.json.expires_in : null, scope: str(ag.json.scope) } : p1Error(ag) } });
      if (!agent) {
        outcome = ag.unreachable ? 'REAL_UNREACHABLE' : 'REAL_REFUSED';
        const noGrant = !ag.unreachable && p1Error(ag).error === 'invalid_scope';
        reply = { who: 'PingOne', text: ag.unreachable ? 'PingOne did not answer the agent\'s token request. Check the network, or switch to Mock.' : noGrant ? `PingOne refused the agent's token for the scope ${config.agentScope} (invalid_scope): the agent app has no grant for it. Ask the owner to re-run scripts/owner/pingone-real-setup.mjs --apply, or set MA_AGENT_SCOPE to the scope that was granted.` : `PingOne refused the agent's own token (HTTP ${ag.status}). Check MA_AGENT_CLIENT_ID and its secret.` };
        notRun('token-exchange', 'Token exchange 1: act = agent', 'bff', 'idp', 'Not run: the agent has no token.', EX1_TITLE);
        notRun('token-exchange', 'Token exchange 2: for the gateway', 'bff', 'idp', 'Not run: the agent has no token.', EX2_TITLE);
        finishNotRun(0, 'Not run: the agent has no token.');
      } else {
        addToken('agent token (REAL, client credentials)', agent, 'REAL token for the agent app, shown raw for teaching. This is the actor token. The agent secret is write-only.');
        // 3. Exchange 1: the user's token + the agent as actor, for the agent scope. PingOne mints act from the actor token on that scope's resource.
        const t3 = tp();
        const ex1 = await tokenCall({ grant_type: TX, subject_token: session.accessToken, subject_token_type: AT, actor_token: agent, actor_token_type: AT, scope: config.agentScope }, config.agent, t3);
        const first = typeof ex1.json?.access_token === 'string' ? ex1.json.access_token : null;
        const dec1 = first ? decodeJwt(first) : null;
        const act1 = actOf(dec1?.claims);
        const answerOf = (ex, tok, act) => ({ status: ex.status, body: tok ? { access_token: `[the ${tok} token: in the token list]`, issued_token_type: str(ex.json.issued_token_type), token_type: str(ex.json.token_type), expires_in: Number.isFinite(ex.json.expires_in) ? ex.json.expires_in : null, scope: str(ex.json.scope), act_claim: actShown(act) } : p1Error(ex) });
        push({ kind: 'token-exchange', shortTitle: EX1_TITLE, label: 'Token exchange 1: act = agent (RFC 8693 at PingOne, your token as subject, the agent token as actor)', from: 'bff', to: 'idp', verdict: first && act1 ? 'ok' : 'deny', traceparent: t3, note: first ? (act1 ? 'PingOne stamped act = the agent into the token (the resource that owns the agent scope reads the actor token\'s client_id).' : (dec1 ? 'PingOne answered, but the token has NO act claim: check the act attribute of the resource that owns the agent scope.' : 'PingOne answered with a token that is not a JWT (opaque), so the lab cannot read an act claim from it and treats it as having none.')) : failText(ex1), request: { method: 'POST', url: `${config.base}/as/token`, headers: { authorization: SECRET_SHOWN }, body: { grant_type: TX, subject_token: '[the user access token]', subject_token_type: AT, actor_token: '[the agent token]', actor_token_type: AT, scope: config.agentScope } }, response: answerOf(ex1, first ? 'exchange-1' : null, act1) });
        if (!first) {
          outcome = ex1.unreachable ? 'REAL_UNREACHABLE' : 'REAL_REFUSED';
          reply = { who: 'PingOne', text: ex1.unreachable ? 'PingOne did not answer token exchange 1. Check the network, or switch to Mock.' : `PingOne refused token exchange 1 (HTTP ${ex1.status}${p1Error(ex1).error ? `: ${p1Error(ex1).error}` : ''}). Check that the agent app has the token-exchange grant and the ${config.agentScope} scope.` };
          notRun('token-exchange', 'Token exchange 2: for the gateway', 'bff', 'idp', 'Not run: exchange 1 gave no token.', EX2_TITLE);
          finishNotRun(0, 'Not run: there is no delegated token.');
        } else if (!act1) {
          // The final token would have no act either (exchange 2 only passes act through): stop before spending exchange 2, and never reach the gateway.
          addToken('exchange 1 token (REAL, NO act claim)', first, 'REAL token from exchange 1, but it has NO act claim, so nothing was sent on. Shown raw for teaching.', true);
          outcome = 'REAL_NO_ACT';
          reply = { who: 'PingOne', text: noActText(config.agentScope, false) };
          notRun('token-exchange', 'Token exchange 2: for the gateway', 'bff', 'idp', 'Not run: exchange 1 carries no act claim, and exchange 2 only passes act through.', EX2_TITLE);
          finishNotRun(0, 'Not run: the delegated token carries no act claim, so the gateway was not called.');
        } else {
          addToken('exchange 1 token (REAL, act = agent)', first, 'REAL token from exchange 1: your subject, the agent in the act claim, the audience of the agent scope\'s resource. Shown raw for teaching.', true);
          // 4. Exchange 2: the exchange-1 token as subject, no actor, no audience parameter; the gateway scope picks the audience and passes act through.
          const t4 = tp();
          const ex2 = await tokenCall({ grant_type: TX, subject_token: first, subject_token_type: AT, scope: config.scope }, config.agent, t4);
          const delegated = typeof ex2.json?.access_token === 'string' ? ex2.json.access_token : null;
          const dClaims = delegated ? decodeJwt(delegated)?.claims ?? null : null;
          const act2 = actOf(dClaims);
          const opaque2 = Boolean(delegated) && dClaims === null;
          const auds = [].concat(dClaims?.aud ?? []).filter((a) => typeof a === 'string');
          const audNote = delegated && dClaims && !auds.includes(config.audience) ? ` The token's aud (${cleanFree(auds.join(' ') || 'none', 300)}) is not MA_GATEWAY_AUDIENCE: the gateway may refuse it. Check which resource owns the gateway scope.` : '';
          push({ kind: 'token-exchange', shortTitle: EX2_TITLE, label: 'Token exchange 2: for the gateway (RFC 8693 at PingOne, the exchange-1 token as subject, no actor, the gateway scope)', from: 'bff', to: 'idp', verdict: delegated && act2 ? 'ok' : 'deny', traceparent: t4, note: delegated ? `${act2 ? 'act carried over from exchange 1; the audience comes from the resource that owns the gateway scope (no audience parameter is sent).' : (opaque2 ? 'The token is not a JWT (opaque), so the lab cannot read an act claim from it and treats it as having none.' : 'The token has NO act claim: exchange 2 should pass the exchange-1 token\'s act through.')}${audNote}` : failText(ex2), request: { method: 'POST', url: `${config.base}/as/token`, headers: { authorization: SECRET_SHOWN }, body: { grant_type: TX, subject_token: '[the exchange-1 token]', subject_token_type: AT, scope: config.scope } }, response: answerOf(ex2, delegated ? 'delegated' : null, act2) });
          if (!delegated) {
            outcome = ex2.unreachable ? 'REAL_UNREACHABLE' : 'REAL_REFUSED';
            reply = { who: 'PingOne', text: ex2.unreachable ? 'PingOne did not answer token exchange 2. Check the network, or switch to Mock.' : `PingOne refused token exchange 2 (HTTP ${ex2.status}${p1Error(ex2).error ? `: ${p1Error(ex2).error}` : ''}). Check that the agent app is granted the gateway scope and that the scope's resource exists.` };
            finishNotRun(0, 'Not run: there is no delegated token.');
          } else if (!act2) {
            addToken('delegated token (REAL, exchange 2: for the gateway, NO act claim)', delegated, 'REAL token from exchange 2, but it has NO act claim, so it was not sent to the gateway. Shown raw for teaching.', true);
            outcome = 'REAL_NO_ACT';
            reply = { who: 'PingOne', text: noActText(config.agentScope, true) };
            finishNotRun(0, 'Not run: the delegated token carries no act claim, so the gateway was not called.');
          } else {
            addToken('delegated token (REAL, exchange 2: for the gateway)', delegated, `REAL delegated token: your subject, the agent in the act claim, the gateway audience and scope. Shown raw for teaching.${audNote}`, true);
            const seen = [];
            try { const gw = await gatewayLeg({ token: delegated, vertical, tool, uc, tp, push, notRun, seen, traceId: trace.traceId, session }); outcome = gw.outcome; reply = gw.reply; } finally { gatewayTrace = realExchanges(seen, { url: config.gatewayUrl, token: delegated }); }
          }
        }
      }
      return runEnvelope({ uc, vertical, tool, trace, rootSpan, tp, hops, tokens, outcome, reply, gatewayTrace, extra: uc.id === 'MA6' ? { approval: { variant: ma6Approval(liveSettingsFor()).variant } } : {} });
    } finally { inFlight -= 1; }
  }

  // 4-8: the Agent Gateway as an MCP client, the decision read from its answer, the tool, the API behind it and the reply.
  async function gatewayLeg({ token, vertical, tool, uc, tp, push, notRun, seen, traceId, session }) {
    const gs = createGatewaySession({ url: config.gatewayUrl, token, vertical, nextTraceparent: tp, fetchImpl: gatewayFetch ?? fetchImpl });
    const shownReq = (c, body) => ({ method: 'POST', url: config.gatewayUrl, headers: Object.fromEntries(c.sentHeaders.map((k) => [k, k === 'authorization' ? 'Bearer [the delegated token]' : k === 'traceparent' ? c.traceparent : k === 'x-active-vertical' ? vertical : k === 'x-token-validation' ? 'jwks' : k === 'mcp-session-id' ? short(gs.sessionId()) : k === 'mcp-protocol-version' ? '(from initialize)' : k === 'accept' ? 'application/json, text/event-stream' : 'application/json'])), body });
    const shownRes = (c, body) => ({ status: c.status, headers: Object.fromEntries(Object.entries(c.headers).map(([k, v]) => [k, k === 'mcp-session-id' ? short(v) : v])), body });
    const rest = (from, why) => {
      const all = [['authorize-decision', 'Authorize decision', 'gateway', 'authorize'], ['tool-dispatched', 'MCP tool', 'gateway', 'mcp'], ['api-call', 'API', 'mcp', 'api'], ['agent-reply', 'Agent reply', 'agent', 'page']];
      for (const [kind, label, f, t] of all.slice(from)) notRun(kind, label, f, t, why);
    };
    const mapped = (c) => mapAnswer(c);
    const init = await gs.initialize();
    seen.push({ title: 'initialize', call: init });
    let list = null;
    if (init.kind === 'ok') {
      const ini = await gs.initialized();
      list = await gs.listTools();
      seen.push({ title: 'tools/list', call: list, setup: [{ label: 'notifications/initialized', status: ini.status || null }] });
    }
    const listed = Array.isArray(list?.rpc?.result?.tools) ? list.rpc.result.tools.filter((t) => t && typeof t.name === 'string').map((t) => t.name.slice(0, 80)).slice(0, 300) : [];
    const firstBad = init.kind !== 'ok' ? init : list && list.kind !== 'ok' ? list : null;
    // A setup call the gateway answered only on a later attempt (it gave no answer first) is said so on the hop: the retry is never hidden.
    const retried = [init, list].filter((c) => c?.attempts > 1).map((c) => `${c.method === 'initialize' ? 'initialize' : 'tools/list'} was answered on attempt ${c.attempts} (the earlier ones got no answer)`);
    push({
      kind: 'gateway-check', label: 'Agent Gateway: initialize and tools/list over MCP with the delegated token', from: 'agent', to: 'gateway', verdict: firstBad ? (firstBad.kind === 'hold' ? 'held' : 'deny') : 'ok', traceparent: init.traceparent,
      note: (firstBad ? mapped(firstBad).note : `The gateway accepted the delegated token (X-Token-Validation: jwks) and listed ${listed.length} tools${listed.includes(tool) ? `, including ${tool}` : `; ${tool} is NOT among them`}. No trusted-caller header was sent.`) + (retried.length ? ` ${retried.join('; ')}.` : ''),
      request: { calls: [shownReq(init, { method: 'initialize' }), ...(list ? [shownReq(list, { method: 'notifications/initialized, then tools/list' })] : [])] },
      response: { calls: [shownRes(init, init.rpc?.result ? { serverInfo: init.rpc.result.serverInfo ?? null, protocolVersion: str(init.rpc.result.protocolVersion) } : init.rpc?.error ?? null), ...(list ? [shownRes(list, { tools: listed.length, names: listed.slice(0, 40) })] : [])] },
    });
    if (firstBad) { const m = mapped(firstBad); rest(0, `Not run: ${m.note}`); return { outcome: m.outcome, reply: m.reply }; }
    if (!listed.includes(tool)) {
      rest(0, `Not run: the gateway does not list ${tool}. Switch to Mock to see this use case.`);
      return { outcome: 'REAL_NOT_LISTED', reply: { who: 'Gateway', text: `The Agent Gateway does not list the tool ${tool} for this token, so the agent did not call it. Switch to Mock to see this use case.` } };
    }
    // The user's own account ids, when the tool needs them (lab rule: the first two accounts).
    const calls = [];
    let accounts = [];
    if (NEEDS_ACCOUNTS.has(tool)) {
      const acc = await gs.callTool('get_my_accounts', {});
      seen.push({ title: 'tools/call get_my_accounts', call: acc });
      calls.push(acc);
      if (acc.kind === 'ok') accounts = accountIds(toolPayload(acc.rpc?.result));
    }
    const pre = calls.find((c) => c.kind !== 'ok');
    const needTwo = tool === 'create_transfer';
    if (!pre && NEEDS_ACCOUNTS.has(tool) && accounts.length < (needTwo ? 2 : 1)) {
      notRun('authorize-decision', 'Authorize decision', 'gateway', 'authorize', `Not run: ${tool} was not called.`);
      push({ kind: 'tool-refused', label: `MCP tool: get_my_accounts (${tool} was not called)`, from: 'gateway', to: 'mcp', verdict: 'deny', traceparent: calls[0].traceparent, note: `The account list had ${accounts.length} usable account${accounts.length === 1 ? '' : 's'}; ${tool} needs ${needTwo ? 'two' : 'one'}, so the lab did not call it.`, request: { calls: calls.map((c) => shownReq(c, { method: 'tools/call', name: 'get_my_accounts', arguments: {} })) }, response: { calls: calls.map((c) => shownRes(c, { content: contentShown(c.rpc?.result) })) } });
      rest(2, 'Not run: the tool was not called.');
      return { outcome: 'REAL_TOOL_ERROR', reply: { who: 'Agent', text: `I could not find ${needTwo ? 'two accounts' : 'an account'} of yours for ${tool}, so I did not call it.` } };
    }
    const args = toolArgs(tool, { vertical, accounts, amount: situationOf(uc.id).amount });
    // MA11's SIEM marker rides in the first string tool argument on the Real path too: the gateway logs the
    // arguments it forwarded, its verdict streams to the SIEM, and the lab's read-only search then matches by marker.
    if (uc.id === 'MA11' && traceId) args.marker = `meridian-air-${String(traceId).replace(/[^0-9a-f]/gi, '').slice(0, 12)}`;
    // MA2's llm-plan hop (owner, 2026-12-01): when the LLM route is configured, one real call with the normal key; "the model proposes, policy decides", so it comes before the tool call.
    // A refused or unreachable LLM call is said as it was (a not-run hop with the reason) and the tool call still runs.
    if (uc.id === 'MA2') {
      const lcfg = llmConfig(liveSettingsFor());
      if (lcfg.ok) push({ from: 'agent', to: 'llm', traceparent: tp(), ...llmPlanHop(await llmCall(fetchImpl, lcfg, lcfg.key), lcfg) });
    }
    // MA6's lab-ciba variant (the default): the lab asks for the approval BEFORE the refund call, and calls the tool only once it arrived. The gateway is not asked to hold.
    const variant6 = uc.id === 'MA6' ? ma6Approval(liveSettingsFor()).variant : null;
    if (variant6 === 'lab-ciba' && !pre) {
      const a = await cibaApproval({ push, tp, session, askedBy: 'lab' });
      if (!a.approved) { rest(0, `Not run: ${a.note}`); return { outcome: 'REAL_CIBA_INCOMPLETE', reply: { who: 'Agent', text: `I did not send the refund: ${a.note}.` } }; }
    }
    const call = pre ? null : await gs.callTool(tool, args);
    if (call) { calls.push(call); seen.push({ title: `tools/call ${tool}`, call }); }
    const last = call ?? pre;
    let m = mapped(last);
    const audit = parseAuditTrail(last.headers['x-gw-audit-trail']);
    // MA6's approval is real (2026-12-05): the generic hold note ("the approval is simulated in this lab") is not true for it.
    if (variant6 && last.kind === 'hold') m = { ...m, note: variant6 === 'authorize' ? 'The gateway held the call for a person. The lab asks for the approval by CIBA next.' : variant6 === 'lab-ciba' ? 'The gateway held the call for a person, after the lab had already collected an approval by CIBA. The lab does not ask again.' : m.note };
    const decisionOutcome = last.kind === 'deny' ? 'DENY' : last.kind === 'hold' ? 'HOLD' : last.kind === 'ok' ? 'PERMIT' : last.kind === 'token' ? 'TOKEN REFUSED' : 'NO ANSWER';
    push({
      kind: 'authorize-decision', label: `Authorize decision: ${decisionOutcome}, read from the gateway's answer to tools/call`, from: 'gateway', to: 'authorize', verdict: last.kind === 'ok' ? 'ok' : last.kind === 'hold' ? 'held' : 'deny', traceparent: last.traceparent,
      decision: { outcome: audit?.decision ?? decisionOutcome, by: 'the Agent Gateway (REAL)' },
      note: last.kind === 'ok' ? 'The gateway let tools/call through, so its policy permitted it.' : m.note, request: { tool, arguments: argsShown(args) }, response: { status: last.status, ...(audit ? { 'x-gw-audit-trail': audit.parsed ?? audit.raw, decision: audit.decision } : {}), ...(last.headers['www-authenticate'] ? { 'www-authenticate': last.headers['www-authenticate'] } : {}) },
    });
    // MA6's Real CIBA leg: when the policy holds the call for a human approval (HOLD or a CIBA
    // obligation), the lab starts a real CIBA backchannel (bc-authorize), shows the pending approval
    // in the phone UI, polls the token endpoint, and retries the tool call with the approval flag.
    // The approval itself happens on the approver's registered authenticator (FIDO2 passkey today,
    // PingID push once enrolled) — the phone screen mirrors the state, it does not fake the approval.
    if (variant6 === 'authorize' && cibaConfigured(liveSettingsFor())) {
      // Only a held call, or a refusal that asks for an approval, starts one. A call the gateway let through has already run: asking now would run the refund twice.
      const needsApproval = last.kind === 'hold'
        || (last.kind === 'deny' && (/ciba|approval|hitl/i.test(m.note ?? '') || (audit && /ciba|hitl|approval/i.test(JSON.stringify(audit.parsed ?? audit.raw ?? '')))));
      if (needsApproval) {
        let cibaNote = null;
        const a = await cibaApproval({ push, tp, session, askedBy: 'gateway-hold' });
        if (a.approved) {
          // Retry the same tool call once. The lab sends nothing new: no CIBA token, no approval flag. Whether the gateway's policy permits a retry after an
          // approval it did not see is UNVERIFIED (spec 2026-12-05-real-ma6-ma7, the authorize variant); the run records whatever the gateway answers.
          const retry = await gs.callTool(tool, args);
          calls.push(retry); seen.push({ title: `tools/call ${tool} (after approval)`, call: retry });
          const rAudit = parseAuditTrail(retry.headers['x-gw-audit-trail']);
          push({ kind: 'authorize-decision', label: `Authorize decision after approval: ${retry.kind === 'ok' ? 'PERMIT' : retry.kind.toUpperCase()}, read from the gateway's answer`, from: 'gateway', to: 'authorize', verdict: retry.kind === 'ok' ? 'ok' : retry.kind === 'hold' ? 'held' : 'deny', traceparent: retry.traceparent,
            decision: { outcome: rAudit?.decision ?? (retry.kind === 'ok' ? 'PERMIT' : 'DENY'), by: 'the Agent Gateway (REAL)', note: 'the approval was collected over CIBA; the retry carried nothing new' } });
          // The same test as an unapproved call: a permitted call whose tool answered an error, or nothing, did not run it.
          const rr = retry.kind === 'ok' ? retry.rpc?.result ?? null : null;
          if (retry.kind === 'ok' && (!rr || rr.isError === true || retry.rpc?.error)) {
            push({ kind: 'tool-dispatched', label: `MCP tool: tools/call ${tool} (approved)`, from: 'gateway', to: 'mcp', verdict: 'deny', traceparent: retry.traceparent, note: 'The tool answered with an error.' });
            return { outcome: 'REAL_TOOL_ERROR', reply: { who: 'Agent', text: `The approval arrived, but the tool ${tool} answered with an error.` } };
          }
          if (retry.kind === 'ok') {
            push({ kind: 'tool-dispatched', label: `MCP tool: tools/call ${tool} (approved)`, from: 'gateway', to: 'mcp', verdict: 'ok', traceparent: retry.traceparent, note: 'The SE MCP server ran the tool after the CIBA approval.' });
            push({ kind: 'agent-reply', label: 'Agent reply: written from the approved tool result', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), response: { reply: replyText(tool, rr) } });
            return { outcome: 'REAL_PERMIT', reply: { who: 'Agent', text: replyText(tool, rr) } };
          }
          cibaNote = 'the approval was collected, but the gateway still did not run the call';
        } else cibaNote = a.note;
        if (cibaNote) { rest(2, `Not run: ${cibaNote}`); return { outcome: 'REAL_CIBA_INCOMPLETE', reply: { who: 'Agent', text: `I could not complete the approval: ${cibaNote}` } }; }
      }
    }
    const result = last.kind === 'ok' ? last.rpc?.result ?? null : null;
    const rpcError = last.kind === 'ok' ? last.rpc?.error ?? null : null;
    const toolFailed = last.kind === 'ok' && (!result || result.isError === true || rpcError);
    const cut = last.kind === 'ok' && !result && last.truncated;
    push({
      kind: last.kind === 'ok' ? 'tool-dispatched' : last.kind === 'hold' ? 'tool-held' : 'tool-refused', label: `MCP tool: tools/call ${tool}${calls.length > 1 ? ' (after get_my_accounts for your account ids)' : ''}`, from: 'gateway', to: 'mcp', verdict: last.kind === 'ok' && !toolFailed ? 'ok' : last.kind === 'hold' ? 'held' : 'deny', traceparent: last.traceparent,
      note: last.kind === 'ok' ? (toolFailed ? 'The tool answered with an error.' : 'The SE MCP server ran the tool.') : m.note,
      request: { calls: calls.map((c) => shownReq(c, { method: 'tools/call', name: c === call ? tool : 'get_my_accounts', arguments: c === call ? argsShown(args) : {} })) },
      response: { calls: calls.map((c) => shownRes(c, c.rpc ? (c.rpc.error ? { error: { code: c.rpc.error.code ?? null, message: str(c.rpc.error.message) } } : { isError: c.rpc.result?.isError === true, content: contentShown(c.rpc.result) }) : null)) },
    });
    if (last.kind !== 'ok') { rest(2, `Not run: ${m.note}`); return { outcome: m.outcome, reply: m.reply }; }
    if (toolFailed) {
      notRun('api-call', 'API', 'mcp', 'api', 'Not known: the tool answered with an error.');
      const why = rpcError ? str(rpcError.message) : textOf(result);
      const text = cut ? `The answer from ${tool} was larger than the lab reads, so it was cut off and not used.` : `The tool ${tool} answered with an error${why ? `: ${cleanFree(why, 300)}` : ''}.`;
      push({ kind: 'agent-reply', label: 'Agent reply: written from the tool\'s error', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), request: {}, response: { reply: text } });
      return { outcome: 'REAL_TOOL_ERROR', reply: { who: 'Agent', text } };
    }
    push({ kind: 'api-call', label: 'API: the call behind the tool, made by the SE MCP server (seen only through its result)', from: 'mcp', to: 'api', verdict: 'ok', traceparent: last.traceparent, note: 'The lab does not see this call itself: the MCP server makes it with its own token and hands back the result.', request: { note: 'made by the SE MCP server, not by this lab' }, response: { content: contentShown(result) } });
    const text = replyText(tool, result);
    push({ kind: 'agent-reply', label: 'Agent reply: written from the real tool result', from: 'agent', to: 'page', verdict: 'ok', traceparent: tp(), request: {}, response: { reply: text } });
    return { outcome: 'REAL_PERMIT', reply: { who: 'Agent', text } };
  }

  return {
    configured, wanted: () => wanted, problem: () => (configured() ? null : config.problem), missing: () => [...missing],
    username: () => (configured() ? config.username : null),
    origins: () => (configured() ? [new URL(config.base).origin, new URL(config.gatewayUrl).origin] : []),
    hosts: () => (configured() ? [new URL(config.base).hostname, new URL(config.gatewayUrl).hostname] : []),
    signIn, session: sessionOf, signOut: (ws) => sessions.delete(ws), userOf, run,
  };
}

// The gateway's answer to the lab's words: outcome, the hop note and the reply. 403 DENY (with the audit trail's decision), 401 token problem (with
// WWW-Authenticate), 428 hold (REAL hold, simulated approval), 502/503/504 or no answer: SE is down or scaled down. Never retried.
export function mapAnswer(c) {
  const audit = parseAuditTrail(c.headers?.['x-gw-audit-trail']);
  const www = c.headers?.['www-authenticate'] ? str(c.headers['www-authenticate'], 500) : null;
  switch (c.kind) {
    case 'deny': return { outcome: 'REAL_DENY', note: `The gateway answered 403: a policy DENY${audit?.decision ? ` (audit trail decision: ${audit.decision})` : ''}.`, reply: { who: 'Authorize', text: `Authorize denied this request (HTTP 403 from the Agent Gateway${audit?.decision ? `, decision ${audit.decision}` : ''}). Nothing was sent to the tool.` } };
    case 'token': return { outcome: 'REAL_TOKEN_PROBLEM', note: `The gateway answered 401: a token problem${www ? ` (WWW-Authenticate: ${www})` : ''}.`, reply: { who: 'Gateway', text: `The Agent Gateway did not accept the delegated token (HTTP 401)${www ? `: ${www}` : ''}. Check the token exchange audience and scope.` } };
    case 'hold': return { outcome: 'REAL_HOLD', note: 'The gateway answered 428: the call is held for a person (HITL or step-up). The hold is REAL; the approval is simulated in this lab and is never sent.', reply: { who: 'Authorize', approval: { head: 'Held for approval (REAL)', body: 'The real Agent Gateway answered 428: this call needs a person to approve it (HITL or step-up). The hold is real; in this lab the approval is simulated, so nothing is approved for you and nothing was sent to the tool.' } } };
    case 'unreachable': return { outcome: 'REAL_UNREACHABLE', note: `SE is down or scaled down (${c.status ? `HTTP ${c.status}` : 'no connection'}); ${c.attempts > 1 ? `the lab tried ${c.attempts} times` : 'the lab sends a tool call once'}. Switch to Mock.`, reply: { who: 'Gateway', text: `SE is down or scaled down: the Agent Gateway ${c.status ? `answered HTTP ${c.status}` : 'did not answer'}. Switch to Mock to keep going.` } };
    default: return { outcome: 'REAL_REFUSED', note: `The gateway answered HTTP ${c.status}${c.status >= 300 && c.status < 400 ? ' (a redirect, never followed)' : ''}.`, reply: { who: 'Gateway', text: `The Agent Gateway answered HTTP ${c.status}; the agent stopped there.` } };
  }
}

// What a tool returned: structuredContent, else the JSON in its first text block, else the text.
export function toolPayload(result) {
  if (!result || typeof result !== 'object') return null;
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  const t = textOf(result);
  if (t) { try { return JSON.parse(t); } catch { return t; } }
  return null;
}
const textOf = (result) => (Array.isArray(result?.content) ? result.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').slice(0, 4000) : '');
const contentShown = (result) => { const p = toolPayload(result); return typeof p === 'string' ? cleanFree(p, 2000) : p; };
const argsShown = (a) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, /account_id$/.test(k) && typeof v === 'string' ? `${v.slice(0, 4)}...` : v]));
export function accountIds(payload) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.accounts) ? payload.accounts : [];
  return list.map((a) => (a && typeof a.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(a.id) ? a.id : null)).filter(Boolean).slice(0, 2);
}
// The reply in the Agent's voice, from the real result: up to six plain fields, or the first sentence of text. Never more than 600 characters.
export function replyText(tool, result) {
  const p = toolPayload(result);
  if (typeof p === 'string') return cleanFree(`Here is what ${tool} returned: ${p}`, 600);
  const flat = (o) => Object.entries(o || {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(', ');
  if (Array.isArray(p)) return cleanFree(`${tool} returned ${p.length} ${p.length === 1 ? 'item' : 'items'}${p.length && typeof p[0] === 'object' ? `; the first: ${flat(p[0])}` : ''}.`, 600);
  if (p && typeof p === 'object') {
    const arr = Object.entries(p).find(([, v]) => Array.isArray(v));
    const head = flat(p);
    return cleanFree(`Here is what ${tool} returned: ${head || (arr ? `${arr[1].length} ${arr[0]}` : 'an empty answer')}${head && arr ? ` (and ${arr[1].length} ${arr[0]})` : ''}.`, 600);
  }
  return `${tool} answered with no content.`;
}
