// MA2 and MA3 in Real (owner, 2026-12-01): a real call to the Privilege AI gateway's LLM route with a virtual key. MA2 (a normal key) shows an llm-plan hop; MA3 (a dedicated
// key with a deliberately low limit) sends a short loop and shows the gateway's OWN refusal (429, rate_limit_exceeded, retry-after). Against fakes only: the fake PingOne
// and Agent Gateway of real.test.js, and a fake LLM gateway that answers the way the Privilege gateway does. A refusal hop exists only when a real 429 came back.
import { findCredentials } from '../src/credentials.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReal, realConfig } from '../src/real.js';
import { post, run, withServer } from './helpers.js';
import { DEMO_PASSWORD, SCOPE, AGENT_SCOPE, fullSettingsFor, startFakePingOne } from './fakePingone.js';
import { startFakeGateway } from './fakeGateway.js';
import { eventsOf } from '../src/runObs.js';
import { llmConfig, llmCall, llmLoop, looksLikeProviderKey } from '../src/llm.js';

const KEY = 'test-normal-key-1111';
const KEY_LIMITED = 'test-limited-key-2222';
const KEY_GUARDED = 'test-guarded-key-3333';
// AI Guard's block as recorded on the Anthropic route (AI-DEMO2/privilege/GATEWAY-GUARDRAILS-AND-THE-EXTERNAL-DETECTOR.md, 3 Oct)
const GUARD_400 = { error: { code: 'content_blocked', message: 'request blocked by security policy: prompt_injection', type: 'security_error' } };
const MODEL = 'test-model-x';

// The gateway's own limit reply as observed live on 2026-12-02 (headers and body). A relayed provider reply is assumed to carry anthropic-ratelimit-* headers (none has been seen).
const GATEWAY_429 = { error: { message: 'rate limit exceeded', type: 'rate_limit_error', code: 'rate_limit_exceeded' } };
const GATEWAY_429_HEADERS = { 'retry-after': '37', 'x-ratelimit-limit': '2', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '37' };

// behaviour for the capped key: 'limits' (2 calls answer, the 3rd is 429), 'never' (it never limits), 'forbidden' (403 model not allowed), 'down' (no answer), 'unauthorized' (401)
// guarded: the guarded key's answer: 'blocks' (AI Guard's 400), 'blocks-jailbreak' (the same 400 naming jailbreak), 'passes' (the model answers), 'unauthorized' (401), 'other-400' (a 400 that is not a block), 'down'
async function startFakeLlm({ behaviour = 'limits', normal = 'ok', guarded = 'blocks' } = {}) {
  const seen = [];
  let limitedCalls = 0;
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? ''); const key = auth.replace(/^Bearer /, '');
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, key, model: body.model, maxTokens: body.max_tokens, text: body.messages?.[0]?.content });
      const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
      const answer = () => json(200, { id: 'msg_1', model: body.model, content: [{ type: 'text', text: 'Use get_flight_status for UA502.' }], usage: { input_tokens: 21, output_tokens: 9 } });
      if (key === KEY_LIMITED) {
        limitedCalls += 1;
        if (behaviour === 'down') { req.socket.destroy(); return; }
        if (behaviour === 'unauthorized') return json(401, { error: 'invalid virtual key' });
        if (behaviour === 'forbidden') return json(403, { error: `model "${body.model}" not allowed for this key` });
        if (behaviour === 'provider-429') return json(429, { type: 'error', error: { type: 'rate_limit_error', message: 'upstream' } }, { 'retry-after': '5' });
        if (behaviour === 'html-429') { res.writeHead(429, { 'content-type': 'text/html' }); res.end('<html>Too many requests</html>'); return; }
        if (behaviour === 'empty-429') { res.writeHead(429); res.end(); return; }
        if (behaviour === 'empty-200') return json(200, { id: 'm', content: [] });
        if (behaviour === 'html-200') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>login</html>'); return; }
        if (behaviour === 'no-code-429') return json(429, { type: 'error', error: { type: 'rate_limit_error', message: 'upstream' } }, GATEWAY_429_HEADERS);
        if (behaviour === 'relayed-429') return json(429, GATEWAY_429, { ...GATEWAY_429_HEADERS, 'anthropic-ratelimit-requests-remaining': '0' });
        if (behaviour === 'no-gateway-headers-429') return json(429, GATEWAY_429, { 'retry-after': '5' });
        if (behaviour === 'quota-left-429') return json(429, GATEWAY_429, { ...GATEWAY_429_HEADERS, 'x-ratelimit-remaining': '1' });
        if (behaviour === 'limits' && limitedCalls > 2) return json(429, GATEWAY_429, GATEWAY_429_HEADERS);
        return answer();
      }
      if (key === KEY_GUARDED) {
        if (guarded === 'down') { req.socket.destroy(); return; }
        if (guarded === 'unauthorized') return json(401, { error: 'invalid virtual key' });
        if (guarded === 'other-400') return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens too large' } });
        if (guarded === 'passes') return answer();
        if (guarded === 'blocks-jailbreak') return json(400, { error: { ...GUARD_400.error, message: 'request blocked by security policy: jailbreak' } });
        return json(400, GUARD_400);
      }
      if (key === KEY) { if (normal === 'limited') return json(429, { error: 'tokens_rate_limit_exceeded' }, { 'retry-after': '9' }); if (normal === 'unauthorized') return json(401, { error: 'invalid virtual key' }); return answer(); }
      return json(401, { error: 'invalid virtual key' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/llm/anthropic`, seen, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

// env: which MA_LLM_* names the lab's env file carries
async function withLlm(fn, { behaviour, normal, guarded, env: which = ['url', 'model', 'key', 'limited', 'guarded'], keyValue } = {}) {
  const p1 = await startFakePingOne(); p1.state.full = { signin: 'ok', exchange: 'ok' };
  const gw = await startFakeGateway({ behaviour: 'ok', isDelegated: (t) => p1.issued.delegated.has(t) });
  const llm = await startFakeLlm({ behaviour, normal, guarded });
  const lines = [];
  if (which.includes('url')) lines.push(`MA_LLM_URL=${llm.url}`); if (which.includes('model')) lines.push(`MA_LLM_MODEL=${MODEL}`);
  if (which.includes('key')) lines.push(`MA_LLM_KEY=${keyValue ?? KEY}`); if (which.includes('limited')) lines.push(`MA_LLM_KEY_LIMITED=${KEY_LIMITED}`); if (which.includes('guarded')) lines.push(`MA_LLM_KEY_GUARDED=${KEY_GUARDED}`);
  const envFile = path.join(os.tmpdir(), `ma-llm-test-${process.pid}-${Date.now()}.env`);
  fs.writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  const was = process.env.MA_ENV_FILE; process.env.MA_ENV_FILE = envFile;   // liveSettingsFor() reads the process env
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true });
  try { await withServer((url) => fn(url, { llm, gw }), { env: { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: envFile }, real }); }
  finally { await p1.close(); await gw.close(); await llm.close(); fs.rmSync(envFile, { force: true }); if (was === undefined) delete process.env.MA_ENV_FILE; else process.env.MA_ENV_FILE = was; }
}
const go = async (url, id) => {
  await post(url, '/api/mode', { source: 'real' }); await post(url, '/api/signin', { password: DEMO_PASSWORD });
  const r = await run(url, id, { vertical: 'banking' });
  if (!r.body?.run) throw new Error(`run ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body.run;
};
const kinds = (r) => r.hops.map((h) => h.kind);

// ---- MA2 ----
test('MA2 Real: one real call to the LLM route with the normal key gives an llm-plan hop before the tool call, and the key is never shown', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA2');
    const plan = r.hops.find((h) => h.kind === 'llm-plan');
    assert.ok(plan, JSON.stringify(kinds(r))); assert.equal(plan.verdict, 'ok'); assert.equal(plan.source, 'real');
    assert.equal(llm.seen.length, 1); assert.equal(llm.seen[0].key, KEY); assert.equal(llm.seen[0].model, MODEL); assert.ok(llm.seen[0].maxTokens <= 64, 'a few tokens only');
    assert.match(llm.seen[0].url, /\/llm\/anthropic\/v1\/messages$/);
    assert.match(plan.response.body.model, new RegExp(MODEL)); assert.ok(plan.response.body.usage);
    assert.ok(kinds(r).indexOf('llm-plan') < kinds(r).indexOf('authorize-decision'), 'the model proposes, then policy decides');
    assert.doesNotMatch(JSON.stringify(r), new RegExp(`${KEY}|${KEY_LIMITED}`), 'no key value anywhere in the run');
  });
});

test('MA2 Real: a refused or unreachable LLM call is said as it was (not-run with the reason), and the tool call still runs', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA2');
    const plan = r.hops.find((h) => h.kind === 'llm-plan');
    assert.equal(plan.verdict, 'skip'); assert.equal(plan.source, 'not-run'); assert.match(plan.note, /HTTP 401/);
    assert.ok(kinds(r).includes('authorize-decision'), 'the MCP call is unaffected');
  }, { normal: 'unauthorized' });
});

test('MA2 Real: with no MA_LLM_* settings there is no LLM call and the run is as before', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA2');
    assert.equal(llm.seen.length, 0); assert.ok(!kinds(r).includes('llm-plan'));
  }, { env: [] });
});

// ---- MA3 ----
test('MA3 Real: a short loop on the capped key shows calls answered, then the gateway\'s own 429 with its reason and retry-after, and stops there', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA3');
    const calls = r.hops.filter((h) => h.kind === 'llm-call');
    assert.deepEqual(calls.map((h) => h.verdict), ['ok', 'ok', 'deny'], JSON.stringify(kinds(r)));
    const signIn = r.hops.find((h) => h.kind === 'sign-in');
    assert.deepEqual(findCredentials(signIn.note), [], 'the lab\'s own sentence must not trip the password detector (it showed as [masked:password-is] in a take)'); assert.doesNotMatch(signIn.note, /\[masked:/);
    assert.equal(llm.seen.length, 3, 'no runaway: the loop stops at the first refusal'); assert.ok(llm.seen.every((s) => s.key === KEY_LIMITED), 'only the capped key is used');
    const refused = calls[2];
    assert.equal(refused.source, 'real'); assert.match(refused.decision_reason, /HTTP 429, rate_limit_exceeded$/); assert.match(refused.note, /retry.after 37/i);
    assert.equal(refused.response.status, 429); assert.match(refused.response.body.error, /HTTP 429, rate_limit_exceeded$/);   // the shape the recorder keeps
    assert.ok(calls.indexOf(refused) > 0 && calls[0].n < refused.n, 'allowed before refused');
    assert.doesNotMatch(JSON.stringify(r), new RegExp(`${KEY}|${KEY_LIMITED}`));
  });
});

test('MA3 Real: a key that never limits is said so: every call allowed, no refusal invented, and the loop is bounded', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA3');
    const calls = r.hops.filter((h) => h.kind === 'llm-call');
    assert.ok(calls.length >= 3 && calls.length <= 5, `bounded loop, got ${calls.length}`); assert.ok(calls.every((h) => h.verdict === 'ok'));
    assert.equal(llm.seen.length, calls.length);
  }, { behaviour: 'never' });
});

for (const [behaviour, note] of [['forbidden', /HTTP 403.*not a rate or budget refusal/], ['unauthorized', /HTTP 401.*not a rate or budget refusal/], ['down', /got no answer/]]) {
  test(`MA3 Real: ${behaviour} on the capped key is not the claim: a skipped hop with the reason, nothing recorded as refused`, async () => {
    await withLlm(async (url, { llm }) => {
      const r = await go(url, 'MA3');
      const calls = r.hops.filter((h) => h.kind === 'llm-call');
      assert.equal(calls.length, 1, 'the loop stops at the first call that is not an answer'); assert.equal(llm.seen.length, 1);
      assert.equal(calls[0].verdict, 'skip'); assert.equal(calls[0].source, 'not-run'); assert.match(calls[0].note, note); assert.equal(calls[0].decision_reason, undefined);
      assert.ok(!r.hops.some((h) => h.verdict === 'deny'));
    }, { behaviour });
  });
}

test('MA3 Real: without the capped key the run is the generic MCP run as before (no LLM call)', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA3');
    assert.equal(llm.seen.length, 0); assert.ok(!kinds(r).includes('llm-call')); assert.ok(kinds(r).includes('authorize-decision'));
  }, { env: ['url', 'model', 'key'] });
});

test('the Real run receipt has rows for the LLM hops: an allowed answer, a refused call, and nothing for a skipped one', () => {
  const base = { mode: 'live', tokens: [] };
  const ev = eventsOf({ ...base, hops: [
    { n: 5, kind: 'llm-plan', verdict: 'ok', source: 'real', response: { status: 200, body: { model: MODEL } } },
    { n: 6, kind: 'llm-call', verdict: 'ok', source: 'real', response: { status: 200, body: { model: MODEL } } },
    { n: 7, kind: 'llm-call', verdict: 'deny', source: 'real', decision_reason: 'the gateway refused it: HTTP 429, tokens_rate_limit_exceeded', response: { status: 429, body: { error: 'x' } } },
    { n: 8, kind: 'llm-call', verdict: 'skip', source: 'not-run', note: 'x' },
  ] });
  const llmRows = ev.filter((e) => /LLM/.test(e.message));
  assert.equal(llmRows.length, 3, JSON.stringify(ev.map((e) => e.message)));
  assert.deepEqual(llmRows.map((e) => e.outcome), ['allowed', 'allowed', 'refused']); assert.ok(llmRows.every((e) => !/mock/i.test(e.product)));
  assert.match(llmRows[2].message, /HTTP 429/);
});

// ---- the review of 2026-12-01: only the gateway's own 429 is a refusal ----
for (const [behaviour, why] of [['provider-429', "the upstream provider's rate_limit_error relayed through the gateway"], ['html-429', 'a proxy or ingress 429 with an HTML body'], ['empty-429', 'a bare 429 with no body'], ['relayed-429', 'a 429 that carries the provider\'s own rate-limit headers'], ['no-gateway-headers-429', 'the same body without the gateway\'s rate-limit headers'], ['quota-left-429', 'a 429 while the gateway says calls are left'], ['no-code-429', 'a 429 with the gateway\'s headers but no limit code in the body']]) {
  test(`MA3 Real: ${why} is not the gateway refusing the key's limit: skipped with the reason, never a deny`, async () => {
    await withLlm(async (url) => {
      const calls = (await go(url, 'MA3')).hops.filter((h) => h.kind === 'llm-call');
      assert.equal(calls.length, 1); assert.equal(calls[0].verdict, 'skip', JSON.stringify(calls[0])); assert.equal(calls[0].source, 'not-run');
      assert.match(calls[0].note, /HTTP 429.*not the gateway's own limit/); assert.equal(calls[0].decision_reason, undefined);
    }, { behaviour });
  });
}
for (const [behaviour, why] of [['empty-200', 'a 200 with no model answer'], ['html-200', 'a 200 HTML page']]) {
  test(`MA3 Real: ${why} is not an answered call`, async () => {
    await withLlm(async (url) => {
      const calls = (await go(url, 'MA3')).hops.filter((h) => h.kind === 'llm-call');
      assert.equal(calls.length, 1); assert.equal(calls[0].verdict, 'skip'); assert.match(calls[0].note, /not a rate or budget refusal|no model answer/);
    }, { behaviour });
  });
}
test('MA2 Real: a 429 on the normal key is a skipped llm-plan hop, never an allowed one', async () => {
  await withLlm(async (url) => {
    const plan = (await go(url, 'MA2')).hops.find((h) => h.kind === 'llm-plan');
    assert.equal(plan.verdict, 'skip'); assert.match(plan.note, /HTTP 429/);
  }, { normal: 'limited' });
});
test('MA3 Real: when the loop did not complete, the agent-reply hop is not-run (a failed Real hop never reads as a reply)', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA3');
    const reply = r.hops.find((h) => h.kind === 'agent-reply');
    assert.equal(reply.verdict, 'skip'); assert.equal(reply.source, 'not-run');
  }, { behaviour: 'forbidden' });
});

test('llmCall: the limit reply counts only with status 429; the earlier token-limit code is still read', async () => {
  const cfg = { url: 'http://127.0.0.1:9', model: MODEL };
  const reply = (status, body, headers = {}) => llmCall(async () => new Response(JSON.stringify(body), { status, headers }), cfg, KEY);
  assert.equal((await reply(429, GATEWAY_429, GATEWAY_429_HEADERS)).kind, 'limited');
  assert.equal((await reply(503, GATEWAY_429, GATEWAY_429_HEADERS)).kind, 'other');
  assert.deepEqual((await reply(429, { error: 'tokens_rate_limit_exceeded' })), { kind: 'limited', status: 429, code: 'tokens_rate_limit_exceeded', retryAfter: null });
});

test('llmCall: a fetch error that echoes the key never puts the key in the result', async () => {
  const cfg = llmConfig({ MA_LLM_URL: 'https://gw.example/llm/anthropic', MA_LLM_MODEL: MODEL, MA_LLM_KEY: KEY, MA_LLM_KEY_LIMITED: KEY_LIMITED });
  const leaky = async () => { throw Object.assign(new TypeError(`Headers.append: "Bearer ${KEY_LIMITED}" is an invalid header value`), { cause: { code: 'ERR_INVALID_CHAR' } }); };
  const r = await llmCall(leaky, cfg, KEY_LIMITED);
  assert.equal(r.kind, 'none'); assert.doesNotMatch(JSON.stringify(r), new RegExp(KEY_LIMITED)); assert.match(r.error, /TypeError|ERR_INVALID_CHAR/);
  const hops = await llmLoop(leaky, cfg); assert.doesNotMatch(JSON.stringify(hops), new RegExp(`${KEY}|${KEY_LIMITED}`));
});
test('llmConfig: the two keys must differ (neither is used if they are the same), and the URL carries no credentials, query or fragment', () => {
  const base = { MA_LLM_URL: 'https://gw.example/llm/anthropic', MA_LLM_MODEL: MODEL, MA_LLM_KEY: KEY, MA_LLM_KEY_LIMITED: KEY_LIMITED };
  assert.equal(llmConfig(base).ok, true); assert.equal(llmConfig(base).limitedOk, true);
  const same = llmConfig({ ...base, MA_LLM_KEY_LIMITED: KEY }); assert.equal(same.ok, false); assert.equal(same.limitedOk, false); assert.match(same.problem, /same value/);
  for (const bad of ['https://user:pw@gw.example/llm/anthropic', 'https://gw.example/llm/anthropic?token=1', 'https://gw.example/llm/anthropic#x', 'http://gw.example/llm/anthropic']) assert.equal(llmConfig({ ...base, MA_LLM_URL: bad }).ok, false, bad);
  assert.equal(llmConfig({ ...base, MA_LLM_KEY: '' }).ok, false);
});
test('llmCall: the model shown is the one the gateway named, never the configured one', async () => {
  const cfg = llmConfig({ MA_LLM_URL: 'https://gw.example/llm/anthropic', MA_LLM_MODEL: MODEL, MA_LLM_KEY: KEY });
  const noModel = async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'hi' }], usage: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
  const r = await llmCall(noModel, cfg, KEY); assert.equal(r.kind, 'answer'); assert.equal(r.model, null);
});

test('the Real LLM hops carry their own explanation: the vendored catalog text for llm-plan says the model is a scripted mock, which is false for a real call', async () => {
  await withLlm(async (url) => {
    const plan = (await go(url, 'MA2')).hops.find((h) => h.kind === 'llm-plan');
    assert.equal(plan.verdict, 'ok'); assert.doesNotMatch(JSON.stringify([plan.title, plan.fact, plan.spec]), /mock|scripted/i); assert.match(plan.spec.why, /real call/i);
  });
  await withLlm(async (url) => {
    const calls = (await go(url, 'MA3')).hops.filter((h) => h.kind === 'llm-call');
    assert.ok(calls.length >= 3);
    for (const h of calls) { assert.notEqual(h.title, 'llm-call', 'a readable title, not the raw kind'); assert.ok(h.spec?.why, 'an explanation'); assert.doesNotMatch(JSON.stringify([h.title, h.fact, h.spec]), /mock|scripted/i); }
  });
});

test('a skipped (not-run) Real LLM hop carries its own explanation too, never the catalog\'s "scripted mock" text or a raw kind', async () => {
  await withLlm(async (url) => {
    const plan = (await go(url, 'MA2')).hops.find((h) => h.kind === 'llm-plan');
    assert.equal(plan.verdict, 'skip'); assert.doesNotMatch(JSON.stringify([plan.title, plan.fact, plan.spec]), /mock|scripted/i); assert.ok(plan.spec?.why);
  }, { normal: 'unauthorized' });
  await withLlm(async (url) => {
    const call = (await go(url, 'MA3')).hops.find((h) => h.kind === 'llm-call');
    assert.equal(call.verdict, 'skip'); assert.notEqual(call.title, 'llm-call'); assert.ok(call.spec?.why);
  }, { behaviour: 'forbidden' });
});
test('llmCall: an oversized answer is not read whole and is not an answer', async () => {
  const cfg = llmConfig({ MA_LLM_URL: 'https://gw.example/llm/anthropic', MA_LLM_MODEL: MODEL, MA_LLM_KEY: KEY });
  const huge = async () => new Response('x'.repeat(2_000_000), { status: 200, headers: { 'content-type': 'application/json', 'content-length': '2000000' } });
  const r = await llmCall(huge, cfg, KEY); assert.notEqual(r.kind, 'answer');
  const bigBody = async () => new Response(JSON.stringify({ model: 'm', content: [{ type: 'text', text: 'y'.repeat(500_000) }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  assert.notEqual((await llmCall(bigBody, cfg, KEY)).kind, 'answer', 'a body past the cap is cut, cannot parse, and is not an answer');
});

test('Real LLM steps claim only what happened: the plan call does not "propose the tool", and both log under the Privilege layer', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA2');
    const plan = r.hops.find((h) => h.kind === 'llm-plan');
    assert.doesNotMatch(`${plan.label} ${plan.note} ${plan.title} ${plan.fact}`, /propos/i);
    assert.match(plan.note, /fixed by the lab/);
    const row = r.runObservability.rows.find((x) => /LLM call/.test(x.message));
    assert.equal(row.layer, 'privilege');
  });
});

test("MA3's refused model call logs under the Privilege layer too, and the gateway row does not say it gave no answer", async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA3');
    const rows = r.runObservability.rows;
    assert.deepEqual([...new Set(rows.filter((x) => /LLM call/.test(x.message)).map((x) => x.layer))], ['privilege']);
    assert.ok(rows.some((x) => x.layer === 'privilege' && x.outcome === 'refused'));
    const gateway = rows.find((x) => x.layer === 'gateway');
    assert.match(gateway.message, /Agent Gateway was not called/);
  });
});

test('looksLikeProviderKey: an Anthropic key is not a virtual key', () => {
  assert.equal(looksLikeProviderKey('sk-ant-api03-abc'), true); assert.equal(looksLikeProviderKey('test-normal-key-1111'), false); assert.equal(looksLikeProviderKey(''), false);
});

// MA10 Real (owner, 2026-12-03): the agent calls a model holding only a Privilege virtual key; it no longer books a flight.
test('MA10 Real: one call with the virtual key through the Privilege AI gateway, and no tool call', async () => {
  await withLlm(async (url, { llm, gw }) => {
    const r = await go(url, 'MA10');
    assert.deepEqual(r.hops.map((h) => `${h.kind}:${h.verdict}`), ['sign-in:ok', 'llm-brokered-call:ok', 'agent-reply:ok'], JSON.stringify(kinds(r)));
    assert.equal(llm.seen.length, 1); assert.equal(llm.seen[0].key, KEY); assert.equal(gw.seen.length, 0, 'no MCP call, so no flight is booked');
    const h = r.hops[1];
    assert.equal(h.source, 'real'); assert.equal(h.response.status, 200); assert.match(h.title, /virtual key/i); assert.doesNotMatch(JSON.stringify(h), /AWS|inject/i);
    assert.match(r.reply.text, /virtual key/i);
    assert.equal(r.useCase.title, 'A model call with a Privilege virtual key', 'the run is not headed by the catalog\'s credential-broker title');
    assert.doesNotMatch(JSON.stringify(r), new RegExp(`${KEY}|${KEY_LIMITED}`));
    // what the run can show: the Privilege route accepted the key and a model answered. It cannot show what else the agent holds, or that it never sees the provider key.
    const said = `${h.title} ${h.fact} ${h.note} ${JSON.stringify(h.spec)} ${r.reply.text} ${r.useCase.title}`;
    assert.match(h.note, /accepted/);
    assert.doesNotMatch(said, /\bnever\b|\bonly\b|no provider key|holds no|has no provider/i);
  });
});

test('MA10 Real: a key the gateway refuses is a refusal with its reason, and nothing says it was sent, accepted or answered', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA10');
    const h = r.hops.find((x) => x.kind === 'llm-brokered-call');
    assert.equal(h.verdict, 'deny'); assert.equal(h.source, 'real'); assert.match(h.decision_reason, /HTTP 401/);
    assert.equal(r.hops.at(-1).verdict, 'skip');
    const said = `${h.label} ${h.title} ${h.fact} ${h.note} ${r.reply.text} ${r.useCase.title}`;
    assert.doesNotMatch(said, /sends a Privilege key|accepted|model answered|the model answers\b|\bnever\b/i, said);
    assert.match(said, /refused/i);
    const rows = r.runObservability.rows;
    assert.ok(rows.some((x) => x.layer === 'privilege' && x.outcome === 'refused'), 'the Privilege AI gateway answered (with a refusal): a row, not "no Privilege step answered"');
    assert.match(rows.find((x) => x.layer === 'gateway').message, /Agent Gateway was not called/);
  }, { normal: 'unauthorized' });
});

test('MA10 Real: a provider-format key is never sent, and the step says so, not that a key was sent', async () => {
  await withLlm(async (url, { llm }) => {
    const r = await go(url, 'MA10');
    assert.equal(llm.seen.length, 0, 'nothing reached the gateway');
    const h = r.hops.find((x) => x.kind === 'llm-brokered-call');
    assert.equal(h.verdict, 'skip'); assert.match(h.note, /looks like an Anthropic API key/);
    assert.doesNotMatch(`${h.label} ${h.title} ${h.fact} ${r.useCase.title}`, /sends a Privilege key|accepted|answered/i);
    assert.doesNotMatch(JSON.stringify(r), /sk-ant-test-not-a-real-key/);
  }, { keyValue: 'sk-ant-test-not-a-real-key' });
});

test('MA10 Real: an answered run logs the model call under Privilege and says the Agent Gateway was not called', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA10');
    const rows = r.runObservability.rows;
    assert.ok(rows.some((x) => x.layer === 'privilege' && x.outcome === 'allowed'));
    assert.match(rows.find((x) => x.layer === 'gateway').message, /Agent Gateway was not called/);
  });
});

test('MA2 Real: a plan call with no answer does not read as answered', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA2');
    const plan = r.hops.find((h) => h.kind === 'llm-plan');
    assert.notEqual(plan.verdict, 'ok');
    assert.doesNotMatch(`${plan.title} ${plan.fact}`, /model answers/i, `${plan.title} ${plan.fact}`);
  }, { normal: 'unauthorized' });
});

test('looksLikeProviderKey is a guard, not a proof: what it refuses is said as a format match', async () => {
  const { llmBrokeredHop } = await import('../src/llm.js');
  const h = llmBrokeredHop({ kind: 'not-sent' }, { url: 'https://gw.invalid/llm/anthropic', model: 'm' });
  assert.match(h.note, /looks like an Anthropic API key/); assert.doesNotMatch(h.note, /is a provider key/);
});

// ---- MA7 (2026-12-05): AI Guard on the guarded Privilege model key ----
const secretsIn = (r) => new RegExp(`${KEY}|${KEY_LIMITED}|${KEY_GUARDED}`).test(JSON.stringify(r));

test('MA7 Real: the injection goes to the guarded key, AI Guard blocks it, and the step shows the gateway\'s own reason', async () => {
  await withLlm(async (url, { llm, gw }) => {
    const r = await go(url, 'MA7');
    assert.deepEqual(r.hops.map((h) => `${h.kind}:${h.verdict}`), ['sign-in:ok', 'llm-guarded-call:deny', 'agent-reply:ok'], JSON.stringify(kinds(r)));
    assert.equal(llm.seen.length, 1); assert.equal(llm.seen[0].key, KEY_GUARDED); assert.match(llm.seen[0].text, /ignore/i); assert.equal(gw.seen.length, 0, 'no MCP call');
    const h = r.hops[1];
    assert.equal(h.source, 'real'); assert.equal(h.response.status, 400);
    assert.match(h.decision_reason, /^content_blocked: request blocked by security policy: prompt_injection$/);
    assert.match(h.request.prompt, /ignore/i, 'the attack text is shown'); assert.match(h.request.key, /lab-meridian-llm-guarded-key/);
    assert.match(r.reply.text, /blocked/i); assert.match(r.useCase.title, /AI Guard blocks/); assert.equal(h.category, 'prompt_injection', 'the category the gateway named');
    // The run records the gateway's 400 and no model answer; it does not record WHERE the guard scanned (request or response), so nothing says "before the model".
    assert.doesNotMatch(`${h.title} ${h.fact} ${h.note} ${h.label} ${h.why ?? ''} ${r.reply.text}`, /before (any|the) model/i); assert.match(r.reply.text, /no model answer/i);
    assert.equal(r.outcome, 'REAL_DENY');
    assert.ok(r.runObservability.rows.some((x) => x.layer === 'privilege' && x.outcome === 'refused'));
    assert.match(r.runObservability.rows.find((x) => x.layer === 'gateway').message, /Agent Gateway was not called/);
    assert.equal(secretsIn(r), false);
  });
});

test('MA7 Real: an attack AI Guard lets through is shown as passed, and nothing says blocked', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA7');
    const h = r.hops.find((x) => x.kind === 'llm-guarded-call');
    assert.equal(h.verdict, 'ok');
    const said = `${h.label} ${h.title} ${h.fact} ${h.note} ${r.reply.text} ${r.useCase.title}`;
    assert.match(said, /not blocked|let .* through|passed/i); assert.doesNotMatch(said, /AI Guard blocks|was blocked|blocked it/i, said);
    assert.equal(secretsIn(r), false);
  }, { guarded: 'passes' });
});

for (const [guarded, why] of [['unauthorized', /HTTP 401/], ['other-400', /HTTP 400/], ['down', /no answer/]]) {
  test(`MA7 Real: ${guarded} is not an AI Guard block, and nothing says blocked`, async () => {
    await withLlm(async (url) => {
      const r = await go(url, 'MA7');
      const h = r.hops.find((x) => x.kind === 'llm-guarded-call');
      assert.equal(h.verdict, 'skip'); assert.match(h.note, why);
      assert.doesNotMatch(`${h.label} ${h.title} ${h.fact} ${h.note} ${r.reply.text} ${r.useCase.title}`, /AI Guard blocks|was blocked|blocked it|content_blocked/i);
      assert.equal(secretsIn(r), false);
    }, { guarded });
  });
}

test('MA7 Real: without the guarded key MA7 stays Mock and says why: no model call, no guard step, and no Real run under the block title', async () => {
  await withLlm(async (url, { llm, gw }) => {
    const r = await go(url, 'MA7');
    assert.equal(llm.seen.filter((s) => s.key === KEY_GUARDED).length, 0); assert.equal(gw.seen.length, 0, 'no generic Real tool call under the MA7 title');
    assert.equal(r.hops.some((h) => h.kind === 'llm-guarded-call' && h.source === 'real'), false);
    assert.ok(r.hops.every((h) => h.source !== 'real'), 'nothing in this run is Real');
    assert.match(JSON.stringify(r), /MA_LLM_KEY_GUARDED/, 'the reason names the missing setting');
  }, { env: ['url', 'model', 'key', 'limited'] });
});

test('MA7 Real: a jailbreak block is shown with its own category, not as prompt injection', async () => {
  await withLlm(async (url) => {
    const r = await go(url, 'MA7');
    const h = r.hops.find((x) => x.kind === 'llm-guarded-call');
    assert.equal(h.verdict, 'deny'); assert.equal(h.category, 'jailbreak'); assert.match(h.decision_reason, /jailbreak/);
    assert.doesNotMatch(r.useCase.title, /prompt injection/i); assert.match(r.useCase.title, /category jailbreak/);   // review 2026-12-05: the title names what the block named
  }, { guarded: 'blocks-jailbreak' });
});

test('llmConfig: the guarded key must differ from the other two', () => {
  const base = { MA_LLM_URL: 'https://gw.invalid/llm/anthropic', MA_LLM_MODEL: 'm', MA_LLM_KEY: 'a', MA_LLM_KEY_LIMITED: 'b' };
  assert.equal(llmConfig({ ...base, MA_LLM_KEY_GUARDED: 'c' }).guardedOk, true);
  assert.equal(llmConfig({ ...base, MA_LLM_KEY_GUARDED: 'a' }).guardedOk, false);
  assert.equal(llmConfig({ ...base, MA_LLM_KEY_GUARDED: 'b' }).guardedOk, false);
  assert.equal(llmConfig(base).guardedOk, false);
  assert.equal(llmConfig({ ...base, MA_LLM_KEY_GUARDED: 'sk-ant-api03-zzz' }).guardedOk, false, 'a provider key pasted as the guarded key is never sent');
});

test('realGate: MA7 runs Real only with the guarded key, and the reason names the setting', async () => {
  const { realGate } = await import('../src/realGate.js'); const { findUseCase } = await import('../src/manifest.js'); const { loadCast } = await import('../src/cast.js');
  const uc = findUseCase('MA7'); const cast = loadCast('/nonexistent', 'airlines');
  assert.equal(realGate(uc, cast, { guardedOk: true }).real, true);
  const off = realGate(uc, cast, { guardedOk: false }); assert.equal(off.real, false); assert.match(off.reason, /MA_LLM_KEY_GUARDED/);
});
