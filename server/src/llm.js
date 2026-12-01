// Real MA2 and MA3 (owner, 2026-12-01): a real call to the Privilege AI gateway's LLM route (MA_LLM_URL, ending /llm/anthropic) with a virtual key (Bearer).
//   MA2 uses MA_LLM_KEY (lab-meridian-llm-key): one answered call, shown as the scene's llm-plan hop.
//   MA3 uses MA_LLM_KEY_LIMITED (lab-meridian-llm-limited-key, a deliberately low RPM): a short loop; the hop that says "refused" exists only when the gateway answered 429.
// This module only builds the call and READS the answer; it never writes a verdict the gateway did not give. A key value is never put in a hop, a note or an error.
import { liveSettingsFor } from './settings.js';
import { isLocal } from './a2a.js';

export const LLM_KEY_NAME = 'lab-meridian-llm-key';
export const LLM_KEY_LIMITED_NAME = 'lab-meridian-llm-limited-key';
// The one code that means "the Privilege gateway refused this key's limit" (the skill's refusal table: `429 tokens_rate_limit_exceeded` + retry-after). Any other 429 (the provider's rate_limit_error relayed through
// the gateway, a proxy's HTML page, an empty body) is NOT the key's limit and is never recorded as a refusal. Confirm the exact code live at the first rehearsal.
export const GATEWAY_LIMIT_CODE = 'tokens_rate_limit_exceeded';
export const LOOP_MAX = 4;          // the loop is bounded: with an RPM of 2 the third call is the refusal; a key that never limits ends after this many
const MAX_TOKENS = 32;
const MAX_BODY_BYTES = 262_144;   // a few tokens come back; anything bigger than this is not an answer to this call
const PROMPT = 'In one short sentence: which tool would you call to answer "what is the status of flight UA502"?';

export function llmConfig(live = null) {
  const s = live ?? liveSettingsFor();
  const url = String(s.MA_LLM_URL ?? '').trim().replace(/\/+$/, ''); const model = String(s.MA_LLM_MODEL ?? '').trim();
  const key = String(s.MA_LLM_KEY ?? '').trim(); const limitedKey = String(s.MA_LLM_KEY_LIMITED ?? '').trim();
  const off = (problem) => ({ ok: false, limitedOk: false, problem });
  if (!url || !model || !key) return off('not configured (MA_LLM_URL, MA_LLM_MODEL and MA_LLM_KEY are needed)');
  if (limitedKey && limitedKey === key) return off('MA_LLM_KEY and MA_LLM_KEY_LIMITED are the same value: they must be two different keys (neither is used, so the capped key\'s limit is not spent by MA2)');
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !isLocal(u)) return off('MA_LLM_URL must be https');
    if (u.username || u.password || u.search || u.hash) return off('MA_LLM_URL must be the bare route (no credentials, query or fragment): the URL is shown in the hops');
  } catch { return off('MA_LLM_URL is not a URL'); }
  return { ok: true, limitedOk: Boolean(limitedKey), url, model, key, limitedKey, problem: null };
}

const codeOf = (text) => {   // the gateway's reason word, from a JSON body (error string, error.type, error.code, code, type) or a bare word; never longer than 60 safe characters
  let c = null;
  try { const j = JSON.parse(text); c = typeof j?.error === 'string' ? j.error : (j?.error?.type ?? j?.error?.code ?? j?.code ?? j?.type ?? null); } catch { c = /^[a-z_]{4,60}$/i.test(String(text).trim()) ? String(text).trim() : null; }
  return typeof c === 'string' && /^[A-Za-z0-9_.:-]{1,60}$/.test(c) ? c : null;
};

// One call. { kind: 'answer', model, usage, preview } | { kind: 'limited', status, code, retryAfter } | { kind: 'other', status, code } | { kind: 'none', error }
export async function llmCall(fetchImpl, cfg, key, { timeoutMs = 60_000 } = {}) {
  let res; let text;
  try {
    res = await fetchImpl(`${cfg.url}/v1/messages`, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model, max_tokens: MAX_TOKENS, messages: [{ role: 'user', content: PROMPT }] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (Number(res.headers.get('content-length')) > MAX_BODY_BYTES) return { kind: 'other', status: res.status, code: null, empty: res.status === 200 };   // never read an oversized answer whole
    text = (await res.text()).slice(0, MAX_BODY_BYTES);
  } catch (e) { return { kind: 'none', error: `${String(e?.name ?? 'Error').slice(0, 40)}${e?.cause?.code ? ` (${String(e.cause.code).slice(0, 40)})` : ''}` }; }   // never e.message: an invalid-header error echoes the Authorization value
  if (res.status === 200) {
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    const preview = Array.isArray(j?.content) ? j.content.filter((p) => p?.type === 'text' && typeof p.text === 'string').map((p) => p.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!preview) return { kind: 'other', status: 200, code: null, empty: true };   // a 200 with no model answer (a proxy page, an empty body) is not an answer
    return { kind: 'answer', model: typeof j.model === 'string' ? j.model.slice(0, 80) : null, usage: j.usage && typeof j.usage === 'object' ? { input_tokens: j.usage.input_tokens ?? null, output_tokens: j.usage.output_tokens ?? null } : null, preview };
  }
  if (res.status === 429 && codeOf(text) === GATEWAY_LIMIT_CODE) return { kind: 'limited', status: 429, code: GATEWAY_LIMIT_CODE, retryAfter: /^\d{1,6}$/.test(res.headers.get('retry-after') ?? '') ? Number(res.headers.get('retry-after')) : null };
  return { kind: 'other', status: res.status, code: codeOf(text) };
}

const shown = (cfg, name) => ({ url: `${cfg.url}/v1/messages`, model: cfg.model, max_tokens: MAX_TOKENS, key: `${name} (the name only; the value is never shown)` });
const skip = (label, note) => ({ kind: null, label, verdict: 'skip', source: 'not-run', note });

// MA2's hop: the model's plan, from one answered call.
export function llmPlanHop(r, cfg) {
  const label = `LLM plan: the model proposes the tool, through the Privilege AI gateway (key ${LLM_KEY_NAME})`;
  if (r.kind === 'answer') return { kind: 'llm-plan', label, verdict: 'ok', request: shown(cfg, LLM_KEY_NAME), response: { status: 200, body: { model: r.model, usage: r.usage } }, note: `the model proposes, policy decides; it never sees a token. It said: ${r.preview}` };
  return { ...skip(label, r.kind === 'none' ? `the LLM call got no answer: ${r.error}` : `the LLM gateway answered HTTP ${r.status}${r.code ? ` (${r.code})` : ''}${r.empty ? ' with no model answer' : ''} to the plan call`), kind: 'llm-plan' };
}

// MA3's loop: up to LOOP_MAX calls on the capped key, stopping at the first call that is not an answer. Returns hop partials in order.
export async function llmLoop(fetchImpl, cfg, { max = LOOP_MAX } = {}) {
  const hops = [];
  for (let i = 1; i <= max; i += 1) {
    const r = await llmCall(fetchImpl, cfg, cfg.limitedKey);
    const label = `LLM call ${i} of up to ${max} on the capped key ${LLM_KEY_LIMITED_NAME}, through the Privilege AI gateway`;
    const base = { kind: 'llm-call', label, request: shown(cfg, LLM_KEY_LIMITED_NAME) };
    if (r.kind === 'answer') { hops.push({ ...base, verdict: 'ok', response: { status: 200, body: { model: r.model, usage: r.usage } }, note: 'the gateway answered' }); continue; }
    if (r.kind === 'limited') {
      const reason = `the gateway refused it: HTTP 429${r.code ? `, ${r.code}` : ''}`;
      hops.push({ ...base, verdict: 'deny', decision_reason: reason, response: { status: 429, body: { error: reason } }, note: `the key's own limit, answered by the gateway${r.retryAfter ? `; retry after ${r.retryAfter} s` : ''}` });
      return hops;
    }
    const why = r.kind === 'none' ? `the LLM call got no answer: ${r.error}` : r.status === 429 ? `the LLM gateway answered HTTP 429${r.code ? ` (${r.code})` : ''}, which is not the gateway's own limit response (it lacks ${GATEWAY_LIMIT_CODE}), so it is not recorded as a refusal` : `the LLM gateway answered HTTP ${r.status}${r.code ? ` (${r.code})` : ''}${r.empty ? ' with no model answer' : ''}, which is not a rate or budget refusal`;
    hops.push({ ...skip(label, why), kind: 'llm-call', request: base.request });
    return hops;
  }
  return hops;
}
