// MA6's Real approval variants (owner, 2026-12-05; docs/specs/2026-12-05-real-ma6-ma7.md). MA_MA6_APPROVAL picks one:
//   lab-ciba (the default): the lab asks PingOne for the approval (CIBA) before the refund call
//   authorize:              the Agent Gateway's Authorize policy holds the call; the lab's CIBA leg collects the approval, then retries
//   privilege-hitl:         the refund goes through a Privilege MCP door whose hold policy waits for a person (the product's own approval)
// This file holds the settings checks and the Privilege door's client. The door key (MA_HITL_KEY) is a credential: it is sent as the bearer and never
// appears in a step, a log or an error. The hold's shape is the one the live door answered in hitl-mfa-lab-LAB (2026-11-17 to 11-27): HTTP 403 with a
// JSON-RPC error whose data says pending_approval and carries an instruction id; each held answer mints a new id and an approval binds to the latest one.
import { liveSettingsFor } from './settings.js';

export const MA6_VARIANTS = ['lab-ciba', 'authorize', 'privilege-hitl'];
export const APPROVAL_HEADER = 'X-Procyon-Approval-Id';
const PROTOCOL = '2025-06-18';
const TOOL_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const ID_RE = /^ins_[A-Za-z0-9_-]{1,60}$/;
const isLoopback = (h) => /^(127(\.\d{1,3}){3}|localhost|\[::1\])$/.test(h);

export function ma6Approval(s = liveSettingsFor()) {
  const raw = s.MA_MA6_APPROVAL;
  const variant = raw === undefined || raw === '' ? 'lab-ciba' : raw;
  if (!MA6_VARIANTS.includes(variant)) return { variant: null, problem: `MA_MA6_APPROVAL must be one of ${MA6_VARIANTS.join(', ')}` };
  return { variant };
}

// { ok, url, key, tool, args } or { ok: false, problem } in fixed words (never a value).
export function hitlConfig(s = liveSettingsFor()) {
  const off = (problem) => ({ ok: false, problem });
  const url = String(s.MA_HITL_URL ?? '').trim(); const key = String(s.MA_HITL_KEY ?? '').trim(); const tool = String(s.MA_HITL_TOOL ?? '').trim();
  if (!url || !key || !tool) return off('not configured (MA_HITL_URL, MA_HITL_KEY and MA_HITL_TOOL are needed)');
  let u; try { u = new URL(url); } catch { return off('MA_HITL_URL is not a URL'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) return off('MA_HITL_URL must be https');
  if (u.username || u.password || u.search || u.hash) return off('MA_HITL_URL must be the bare door URL (no credentials, query or fragment): it is shown in the steps');
  if (/^sk-ant-/.test(key) || key.length > 512 || /\s/.test(key)) return off('MA_HITL_KEY must be the Privilege agent key for the door (not a provider key)');
  if (!TOOL_RE.test(tool)) return off('MA_HITL_TOOL must be a plain tool name');
  let args = {};
  if (s.MA_HITL_ARGS !== undefined && s.MA_HITL_ARGS !== '') {
    try { args = JSON.parse(s.MA_HITL_ARGS); } catch { return off('MA_HITL_ARGS must be a JSON object'); }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return off('MA_HITL_ARGS must be a JSON object');
  }
  return { ok: true, url: u.toString(), key, tool, args };
}
export const hitlConfigured = (s = liveSettingsFor()) => hitlConfig(s).ok;

// MA6's Real readiness for realGate: { real, tool } or { real: false, reason }.
export function ma6Readiness({ ma6 = ma6Approval(), cibaOk, hitlOk = hitlConfigured(), hitlTool = hitlConfig().tool } = {}) {
  if (!ma6.variant) return { real: false, reason: `its approval variant is not valid (${ma6.problem})` };
  if (ma6.variant === 'privilege-hitl') return hitlOk ? { real: true, tool: hitlTool ?? null } : { real: false, reason: "its Privilege approval needs the door (fill the MA_HITL_* settings in the lab's .env)" };
  return cibaOk ? { real: true, tool: 'cancel_airline_reservation' } : { real: false, reason: "its CIBA approval needs the owner's CIBA app (fill the MA_CIBA_* settings in the lab's .env)" };
}

const safe = (v, max = 200) => String(v ?? '').replace(/[^\w .,:;()'/$-]/g, '').trim().slice(0, max);
async function readBounded(res, max) {
  const reader = res.body?.getReader?.(); if (!reader) return { text: '', truncated: false };
  const chunks = []; let size = 0; let truncated = false;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.byteLength; if (size > max) { truncated = true; await reader.cancel().catch(() => {}); break; }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'), truncated };
}
const parseBody = (text, ct) => {
  const t = /event-stream/.test(ct) ? (text.split('\n').filter((l) => l.startsWith('data:')).pop() ?? '').slice(5) : text;
  try { return JSON.parse(t); } catch { return null; }
};
// Every string taken from the door's answer loses the key, whatever echoed it (the door, a proxy or the tool behind it).
const scrub = (o, key) => (key ? JSON.parse(JSON.stringify(o).split(key).join('[the Privilege agent key]')) : o);
const isRpc = (b) => b !== null && typeof b === 'object' && !Array.isArray(b) && b.jsonrpc === '2.0';
const textOf = (b) => (Array.isArray(b?.result?.content) ? b.result.content.filter((c) => c?.type === 'text').map((c) => String(c.text)).join(' ') : '');

// What the door's answer to tools/call means. held: a hold for a person (observed in the error data, or inferred from its words); executed: a complete
// JSON-RPC answer to OUR call with a result that is not an error; refused / tool-error / unknown otherwise. Never says "executed" for a page, an empty body or a cut body.
export function classifyDoor(status, body, { truncated = false } = {}) {
  const err = isRpc(body) ? body.error : null;
  if (err?.data?.status === 'pending_approval' || (status === 403 && /pending_approval|requires human approval/i.test(JSON.stringify(err ?? {})))) {
    const d = err?.data ?? {};
    return { outcome: 'held', held: { instruction_id: ID_RE.test(String(d.instruction_id)) ? d.instruction_id : null, policy_ids: Array.isArray(d.policy_ids) ? d.policy_ids.slice(0, 5).map((p) => safe(p, 80)) : [], reason: d.reason ? safe(d.reason, 160) : null } };
  }
  // A 200 whose text says pending_approval is never "executed" and never a hold either: a tool's own answer can say it, and retrying a call that already ran would run it twice.
  // (The reference lab inferred 200 holds; whether the tenant answers a hold as 403 or 200 is not verified. Only the observed 403 shape above is a hold.)
  if (status === 200 && !truncated && isRpc(body) && body.id === 1 && /pending_approval/i.test(textOf(body))) {
    return { outcome: 'unknown', message: 'HTTP 200 whose text mentions pending_approval: the lab cannot tell a hold from a tool answer that says it, so it does not retry (a retry could run the call twice)' };
  }
  if (status === 401) return { outcome: 'refused', message: 'the door refused the agent key (HTTP 401)' };
  if (err?.data?.status === 'rejected' || (err && /reject|denied by approver/i.test(String(err.message)))) return { outcome: 'rejected', message: `the approver rejected the request (${safe(err.message, 120)})` };
  if (err) return { outcome: 'refused', message: `the door refused the call (HTTP ${status}: ${safe(err.message, 120)})` };
  if (status === 403) return { outcome: 'refused', message: 'the door refused the call (HTTP 403)' };
  if (status === 200) {
    if (truncated) return { outcome: 'unknown', message: 'the answer was too large to read in full, so the lab cannot say what the door did' };
    if (!isRpc(body) || body.id !== 1 || !body.result || typeof body.result !== 'object') return { outcome: 'unknown', message: 'HTTP 200, but not a JSON-RPC answer to this call (a proxy, sign-in page or wrong URL?): the lab cannot say the tool ran' };
    if (body.result?.isError) return { outcome: 'tool-error', message: `the tool answered with an error: ${safe(textOf(body), 160) || 'no detail'}` };
    return { outcome: 'executed', summary: safe(textOf(body), 300) };
  }
  return { outcome: 'unknown', message: `the door answered HTTP ${status}` };
}

// One call through the door: initialize, notifications/initialized, tools/call (carrying the approval id on a retry). Returns { outcome, status, ... } (classifyDoor),
// or { outcome: 'unreachable', message }. The key is only ever in the Authorization header.
export async function doorCall(fetchImpl, cfg, { approvalId = null, timeoutMs = 15_000, maxBytes = 256 * 1024 } = {}) {
  let session = null;
  const send = async (body, extra = {}) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${cfg.key}`, ...extra };
    if (session) headers['mcp-session-id'] = session;
    if (body.method !== 'initialize') headers['mcp-protocol-version'] = PROTOCOL;
    const res = await fetchImpl(cfg.url, { method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify(body) });
    const { text, truncated } = await readBounded(res, maxBytes);
    // The key leaves the parsed answer before classifyDoor cuts or filters any string: a cut or filtered key would no longer match the scrub.
    return { status: res.status, sid: res.headers.get('mcp-session-id'), body: scrub(parseBody(text.split(cfg.key).join('[the Privilege agent key]'), res.headers.get('content-type') || ''), cfg.key), truncated };
  };
  try {
    const init = await send({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'airguard-lab', version: '1' } } });
    if (init.status < 200 || init.status > 299) return scrub({ ...classifyDoor(init.status, init.body), status: init.status, step: 'initialize' }, cfg.key);
    if (init.sid) session = init.sid;
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const out = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: cfg.tool, arguments: cfg.args } }, approvalId ? { [APPROVAL_HEADER.toLowerCase()]: approvalId } : {});
    return scrub({ ...classifyDoor(out.status, out.body, { truncated: out.truncated }), status: out.status, step: 'tools/call' }, cfg.key);
  } catch (e) {
    const why = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `no answer in ${Math.round(timeoutMs / 1000)} s` : safe(e?.cause?.code ?? e?.code ?? 'the door could not be reached', 60);
    return { outcome: 'unreachable', message: `the door did not answer (${why})` };
  }
}
