// MA4 in Real (owner, 2026-12-01): the refusal in "an allowed call, then a refusal" must be a REAL second call, never a hop the lab writes itself.
// Against fakes only: the fake PingOne and Agent Gateway of real.test.js, and a fake A2A lab that answers the way the privilege-a2a-anthropic-demo-LAB
// does (an SSE stream; with {"refusal": true} the gateway's refusal rides as a trace of kind "error" with the real HTTP status and its challenge).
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
import { sseBlocks } from '../src/a2a.js';

const sse = (res, event, obj) => res.write(`event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`);

// behaviour: 'refuses' (the gateway answers 401 to the invalid credential, as it does), 'accepts' (it would let the invalid credential through),
// 'down' (the refused call never gets an answer).
async function startFakeA2a({ behaviour = 'refuses' } = {}) {
  const seen = [];
  const refusalTrace = (status, extra = {}) => sse2('trace', { kind: 'error', text: 'The AWS agent call did not complete', detail: `HTTP ${status}`, wire: { status }, toLabel: 'AWS agent (AgentCore, through Privilege)', response: `HTTP ${status}\nWWW-Authenticate: Bearer error="invalid_token", resource_metadata="https://gw.example/.well-known/x"\n\n{"error":"unauthorized"}`, ...extra });
  let sse2 = () => {};
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}; seen.push(body);
      sse2 = (event, obj) => sse(res, event, obj);
      const refusing = body.refusal === true;
      if (refusing && behaviour === 'down') { req.socket.destroy(); return; }
      if (refusing && behaviour === 'non200') { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<h1>Lab not running</h1>'); return; }
      if (!(!refusing && behaviour === 'html')) res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (!refusing && behaviour === 'truncated') { sse2('trace', { kind: 'delegate', text: 'main → aws-agent through Privilege' }); res.end(); return; }   // a clean 200 that ends before any answer
      if (!refusing && behaviour === 'permit-simulated') { sse2('trace', { kind: 'reply', text: 'Rebooked.', toLabel: 'AWS agent (simulated stand-in)' }); sse2('token', { text: 'Rebooked.' }); sse2('done', {}); res.end(); return; }
      if (!refusing && behaviour === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><h1>Welcome to the proxy</h1></html>'); return; }
      if (!refusing && behaviour === 'permit-fails') {   // the A2A lab answers 200 and then streams the failure
        sse2('trace', { kind: 'error', text: 'The AWS agent call did not complete', detail: 'HTTP 502', wire: { status: 502 } }); sse2('error', { error: 'The AWS agent call did not complete: HTTP 502' });
      } else if (refusing && behaviour === 'refuses') { sse2('trace', { kind: 'delegate', text: 'main → aws-agent through Privilege (deliberately invalid credential)' }); refusalTrace(401); sse2('error', { error: 'The AWS agent call did not complete: HTTP 401' }); }
      else if (refusing && behaviour === 'stand-in') { refusalTrace(401, { toLabel: 'AWS agent (simulated stand-in)' }); sse2('error', { error: 'x' }); }
      else if (refusing && behaviour === 'forbidden') { refusalTrace(403); sse2('error', { error: 'x' }); }
      else if (refusing && behaviour === 'throttled') { refusalTrace(429); sse2('error', { error: 'x' }); }
      else if (refusing && behaviour === 'bad-request') { refusalTrace(400); sse2('error', { error: 'x' }); }
      else if (refusing && behaviour === 'error-no-status') { sse2('trace', { kind: 'error', text: 'The AWS agent call did not complete', detail: 'did not answer in time' }); sse2('error', { error: 'did not answer in time' }); }
      else if (refusing && behaviour === 'malformed') { res.write('data: {not json\n\n'); }
      else { sse2('trace', { kind: 'reply', text: 'Rebooked on the next flight.' }); sse2('token', { text: 'Rebooked on the next flight.' }); sse2('done', {}); }
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/aws-agent`, seen, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

async function withA2a(fn, { behaviour } = {}) {
  const p1 = await startFakePingOne(); p1.state.full = { signin: 'ok', exchange: 'ok' };
  const gw = await startFakeGateway({ behaviour: 'ok', isDelegated: (t) => p1.issued.delegated.has(t) });
  const a2a = await startFakeA2a({ behaviour });
  // The lab reads MA_A2A_URL from its env file (MA_ENV_FILE), so each test writes its own.
  const envFile = path.join(os.tmpdir(), `ma-a2a-test-${process.pid}-${Date.now()}.env`);
  fs.writeFileSync(envFile, `MA_A2A_URL=${a2a.url}\n`);
  const env = { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: envFile }; const was = process.env.MA_ENV_FILE; process.env.MA_ENV_FILE = envFile;   // liveSettingsFor() reads the process env
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE, MA_A2A_URL: a2a.url }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true });
  try { await withServer((url) => fn(url, { a2a }), { env, real }); } finally { await p1.close(); await gw.close(); await a2a.close(); fs.rmSync(envFile, { force: true }); if (was === undefined) delete process.env.MA_ENV_FILE; else process.env.MA_ENV_FILE = was; }
}
const ma4 = async (url) => {
  await post(url, '/api/mode', { source: 'real' }); await post(url, '/api/signin', { password: DEMO_PASSWORD });
  const r = await run(url, 'MA4', { vertical: 'banking' });
  if (!r.body?.run) throw new Error(`run ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body.run;
};
const kinds = (r) => r.hops.map((h) => h.kind);

test('MA4 Real: the refusal is a second real call with an invalid credential, and the hop carries the gateway\'s own status and challenge', async () => {
  await withA2a(async (url, { a2a }) => {
    const r = await ma4(url);
    assert.equal(a2a.seen.length, 2, 'one permitted call and one refused call');
    assert.equal(a2a.seen[0].refusal, undefined); assert.equal(a2a.seen[1].refusal, true);
    const refused = r.hops.find((h) => h.kind === 'a2a-mismatch-probe');
    assert.equal(refused.verdict, 'deny'); assert.equal(refused.source, 'real');
    assert.match(refused.decision_reason, /HTTP 401/); assert.match(refused.decision_reason, /invalid_token/);
    // video/proof_inputs.compact_hop keeps only the gateway's response shape (status and body), so the reason must ride there too.
    assert.equal(refused.response.status, 401); assert.match(refused.response.body.error, /HTTP 401.*invalid_token/);
    assert.doesNotMatch(JSON.stringify(refused), /\[LAB\]|the lab's own instruction/, 'no hop the lab wrote itself');
    assert.ok(kinds(r).indexOf('a2a-protocol-message') < kinds(r).indexOf('a2a-mismatch-probe'), 'the permitted call comes first');
    assert.ok(r.hops.every((h) => h.source !== 'not-run'), 'the run is complete');
  }, { behaviour: 'refuses' });
});

test('MA4 Real: if the gateway lets the invalid credential through, the hop says allowed, never a refusal', async () => {
  await withA2a(async (url) => {
    const probe = (await ma4(url)).hops.find((h) => h.kind === 'a2a-mismatch-probe');
    assert.equal(probe.verdict, 'ok'); assert.match(probe.note, /accepted/);
  }, { behaviour: 'accepts' });
});

test('MA4 Real: if the refused call gets no answer, the hop is skipped with the reason, and a refusal is not invented', async () => {
  await withA2a(async (url) => {
    const probe = (await ma4(url)).hops.find((h) => h.kind === 'a2a-mismatch-probe');
    assert.equal(probe.verdict, 'skip'); assert.match(probe.note, /got no answer/); assert.equal(probe.decision_reason, undefined);
  }, { behaviour: 'down' });
});

// Each of these must be said as it was, never as "the gateway refused the invalid credential".
for (const [behaviour, why, note] of [
  ['stand-in', 'the A2A lab ran its simulated stand-in, so the 401 is the lab\'s own', /simulated stand-in/],
  ['throttled', 'a 429 is throttling, not a refused credential', /HTTP 429.*not a refusal of the credential/],
  ['bad-request', 'a 400 is a validation error, not a refused credential', /HTTP 400.*not a refusal of the credential/],
  ['error-no-status', 'an error with no HTTP status is not a refusal, and is not "accepted" either', /no refusal|no HTTP status/],
  ['non200', 'the A2A lab itself answering 502 is not a gateway refusal', /HTTP 502/],
  ['malformed', 'a stream with nothing readable is not a refusal', /no answer and no refusal/],
]) {
  test(`MA4 Real: ${why}`, async () => {
    await withA2a(async (url) => {
      const probe = (await ma4(url)).hops.find((h) => h.kind === 'a2a-mismatch-probe');
      assert.equal(probe.verdict, 'skip', JSON.stringify(probe)); assert.match(probe.note, note); assert.equal(probe.decision_reason, undefined);
      assert.equal(probe.source, 'not-run', 'a skipped call is "not in this run", so the take retries the scene');
    }, { behaviour });
  });
}

test('MA4 Real: a 403 is a refused credential too', async () => {
  await withA2a(async (url) => {
    const probe = (await ma4(url)).hops.find((h) => h.kind === 'a2a-mismatch-probe');
    assert.equal(probe.verdict, 'deny'); assert.match(probe.decision_reason, /HTTP 403/);
  }, { behaviour: 'forbidden' });
});

// Each of these must be a FAILED permitted call: no allowed hop, no refused call, a deny hop with the reason, and the run says so.
for (const [behaviour, why, note] of [
  ['permit-fails', 'HTTP 200 and then an error in the stream', /failed after HTTP 200/],
  ['truncated', 'a stream that ends before any answer', /no answer/],
  ['html', 'a 200 page that is not an answer (a proxy or login page)', /not an answer/],
  ['permit-simulated', "the A2A lab's simulated stand-in answering", /simulated stand-in/],
]) {
  test(`MA4 Real: a failed partner call is never the allowed half: ${why}`, async () => {
    await withA2a(async (url, { a2a }) => {
      const r = await ma4(url);
      assert.equal(a2a.seen.length, 1, 'no refused call after a failed permitted call');
      assert.ok(!r.hops.some((h) => h.kind === 'a2a-protocol-message' && h.verdict === 'ok'), 'no allowed decision from a failed call');
      assert.ok(!r.hops.some((h) => h.kind === 'a2a-mismatch-probe' && h.verdict === 'deny'));
      const failed = r.hops.find((h) => h.kind === 'a2a-protocol-message' && h.verdict === 'deny');
      assert.ok(failed, JSON.stringify(r.hops.map((h) => `${h.kind}:${h.verdict}`))); assert.match(failed.note, note);
      assert.equal(r.outcome, 'REAL_A2A_FAILED');
    }, { behaviour });
  });
}

test('sseBlocks: CRLF streams read the same, and a token or done block with unreadable data is not an answer', () => {
  const crlf = sseBlocks('event: trace\r\ndata: {"kind":"reply"}\r\n\r\nevent: token\r\ndata: {"text":"hi"}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n');
  assert.deepEqual(crlf.map((b) => b.event), ['trace', 'token', 'done']);
  assert.equal(sseBlocks('event: token\ndata: {oops\n\n').find((b) => b.event === 'token').data, null);
});

test('MA4 Real: the run receipt has a refused row for the refused call (what the gateway answered), and none for a skipped one', () => {
  const base = { mode: 'live', tokens: [], hops: [{ n: 5, kind: 'a2a-protocol-message', verdict: 'ok', source: 'real' }] };
  const refused = eventsOf({ ...base, hops: [...base.hops, { n: 6, kind: 'a2a-mismatch-probe', verdict: 'deny', source: 'real', decision_reason: 'the gateway refused it: HTTP 401, invalid_token' }] });
  const row = refused.find((e) => /invalid credential/i.test(e.message));
  assert.ok(row, JSON.stringify(refused.map((e) => e.message))); assert.equal(row.outcome, 'refused'); assert.equal(row.layer, 'gateway'); assert.match(row.message, /HTTP 401/);
  assert.doesNotMatch(row.product, /mock/i);
  const skipped = eventsOf({ ...base, hops: [...base.hops, { n: 6, kind: 'a2a-mismatch-probe', verdict: 'skip', source: 'not-run', note: 'x' }] });
  assert.ok(!skipped.some((e) => /invalid credential/i.test(e.message)));
});
