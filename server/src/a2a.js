// MA4's Real A2A settings: the partner agent's endpoint (the owner's AWS AgentCore agent through the
// Privilege gateway, served by the privilege-a2a-anthropic-demo-LAB). The HTTP call lives in real.js
// beside the other real legs. Settings (OPTIONAL): MA_A2A_URL (the full endpoint URL).
import { liveSettingsFor } from './settings.js';

export function a2aConfig(live = null) {
  const s = live ?? liveSettingsFor();
  const url = s.MA_A2A_URL || '';
  if (!url) return { ok: false, problem: 'MA_A2A_URL is not set (the partner agent endpoint)' };
  try { const u = new URL(url); if (u.protocol !== 'https:' && !isLocal(u)) return { ok: false, problem: 'MA_A2A_URL must be https' }; } catch { return { ok: false, problem: 'MA_A2A_URL is not a URL' }; }
  return { ok: true, url, problem: null };
}

const isLocal = (u) => /(^|\.)local\.ping-devops\.com$/.test(u.hostname) || ['127.0.0.1', 'localhost', 'host.docker.internal'].includes(u.hostname);

export const a2aConfigured = (live = null) => a2aConfig(live).ok;

// MA4's second act, as a REAL call (owner, 2026-12-01): the same message sent with a deliberately invalid credential. The privilege-a2a-anthropic-demo-LAB
// has this as its refused-call demo (POST {"message", "refusal": true}: it swaps in a fixed string no gateway accepts); against a live gateway the gateway
// refuses and that lab relays the real HTTP status and challenge in a trace of kind "error". This function only READS that answer: a hop that says
// "refused" exists only when the gateway's own 4xx came back. Anything else is said as it was: accepted (the story's claim is then false and the take
// is refused by video/claims.py), or skipped with the reason (no answer, or an answer that is not a refusal).
const REFUSAL_STATUSES = new Set([400, 401, 403, 429]);
const LABEL = 'Refused call: the same request with a deliberately invalid credential';

export async function refusedCall(fetchImpl, url, { timeoutMs = 120_000 } = {}) {
  let res; let text;
  try {
    res = await fetchImpl(url, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', origin: new URL(url).origin, accept: 'text/event-stream, application/json' },
      body: JSON.stringify({ message: 'Our partner agent is stranded: a passenger on UA502 (ORD to LHR) needs a rebooking to the next available flight. Which agent are you, and what can you do?', refusal: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await res.text();
  } catch (e) {
    return { label: LABEL, verdict: 'skip', note: `the refused call got no answer: ${String(e.message).slice(0, 120)}` };
  }
  if (res.status !== 200) return { label: LABEL, verdict: 'skip', note: `the A2A lab answered HTTP ${res.status} to the refused call, which is not a gateway refusal` };
  const events = text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } }).filter(Boolean);
  const err = events.find((e) => e?.kind === 'error' && Number.isInteger(e?.wire?.status));
  if (err && REFUSAL_STATUSES.has(err.wire.status)) {
    const code = /error="([A-Za-z_]{1,40})"/.exec(String(err.response ?? ''))?.[1] ?? null;   // only the challenge's error code, never its URLs
    const reason = `the gateway refused it: HTTP ${err.wire.status}${code ? `, ${code}` : ''}`;
    return {
      label: LABEL, verdict: 'deny', decision_reason: reason,
      note: "the same request, sent with a fixed string no gateway accepts; the status and challenge are the gateway's, relayed in the A2A lab's trace",
      response: { status: err.wire.status, body: { error: reason, ...(code ? { challenge_error: code } : {}) } },   // the shape of a gateway hop's response, which the recorder keeps
    };
  }
  if (err) return { label: LABEL, verdict: 'skip', note: `the gateway answered HTTP ${err.wire.status} to the refused call, which is not a refusal` };
  if (events.some((e) => e && (typeof e.text === 'string' || e.kind === 'reply')) || /\nevent: (token|done)\n/.test(`\n${text}`)) {
    return { label: LABEL, verdict: 'ok', note: 'the gateway accepted the invalid credential and the agent answered' };
  }
  return { label: LABEL, verdict: 'skip', note: 'the refused call ended with no answer and no refusal in the stream' };
}
