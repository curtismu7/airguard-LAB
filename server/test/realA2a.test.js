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

const sse = (res, event, obj) => res.write(`event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`);

// behaviour: 'refuses' (the gateway answers 401 to the invalid credential, as it does), 'accepts' (it would let the invalid credential through),
// 'down' (the refused call never gets an answer).
async function startFakeA2a({ behaviour = 'refuses' } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}; seen.push(body);
      if (body.refusal === true && behaviour === 'down') { req.socket.destroy(); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (body.refusal === true && behaviour === 'refuses') {
        sse(res, 'trace', { kind: 'delegate', text: 'main → aws-agent through Privilege (deliberately invalid credential)' });
        sse(res, 'trace', { kind: 'error', text: 'The AWS agent call did not complete', detail: 'HTTP 401: unauthorized', wire: { status: 401 }, response: 'HTTP 401\nWWW-Authenticate: Bearer error="invalid_token", resource_metadata="https://gw.example/.well-known/x"\n\n{"error":"unauthorized"}' });
        sse(res, 'error', { error: 'The AWS agent call did not complete: HTTP 401' });
      } else {
        sse(res, 'trace', { kind: 'reply', text: 'Rebooked on the next flight.' });
        sse(res, 'token', { text: 'Rebooked on the next flight.' }); sse(res, 'done', {});
      }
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
    assert.equal(probe.verdict, 'skip'); assert.match(probe.note, /no answer|did not|failed/i); assert.equal(probe.decision_reason, undefined);
  }, { behaviour: 'down' });
});
