// A Real step says ok only after the thing it names answered: MA6's approval (CIBA) and MA5's registry read, through the whole engine.
// The CIBA calls go to a fixed PingOne host, so every test answers them itself and refuses any other outbound request: no test may reach the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { installNetguard } from '../src/netguard.js';
import { createReal, realConfig } from '../src/real.js';
import { post, run, withServer } from './helpers.js';
import { DEMO_PASSWORD, SCOPE, AGENT_SCOPE, fullSettingsFor, startFakePingOne } from './fakePingone.js';
import { startFakeGateway } from './fakeGateway.js';

// The registry client uses https directly, so the fetch stub below cannot see it: the netguard blocks every non-loopback socket in this process.
const guard = installNetguard();
assert.ok(guard);
const TENANT = '11111111-2222-3333-4444-555555555555';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const loopbackOnly = (ciba) => async (url, init) => {
  const u = new URL(url);
  // MA6's CIBA calls go to the configured PingOne base (the loopback fake here), so they are stubbed by path and grant, before the fake sees them.
  if (u.pathname.endsWith('/as/cibaAuthorization') && ciba.authorize) return ciba.authorize();
  if (u.pathname.endsWith('/as/token') && ciba.poll && String(init?.body ?? '').includes('grant-type%3Aciba')) return ciba.poll();
  if (['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return fetch(url, init);
  throw new Error(`outbound refused in tests: ${u.hostname}`);
};

async function withReal(fn, { gateway = 'ok', env = {}, ciba = {} } = {}) {
  const p1 = await startFakePingOne(); p1.state.full = { signin: 'ok', exchange: 'ok' };
  const gw = await startFakeGateway({ behaviour: gateway, isDelegated: (t) => p1.issued.delegated.has(t) });
  const envFile = path.join(os.tmpdir(), `ma-steps-test-${process.pid}-${Date.now()}.env`);
  fs.writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(''), { mode: 0o600 });
  const was = process.env.MA_ENV_FILE; process.env.MA_ENV_FILE = envFile;
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true, fetchImpl: loopbackOnly(ciba(gw)) });
  try {
    await withServer(async (url) => {
      await post(url, '/api/mode', { source: 'real' }); await post(url, '/api/signin', { password: DEMO_PASSWORD });
      await fn(async (id) => { const r = await run(url, id, { vertical: 'airlines' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.run; });
    }, { env: { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: envFile }, real });
  } finally { await p1.close(); await gw.close(); fs.rmSync(envFile, { force: true }); if (was === undefined) delete process.env.MA_ENV_FILE; else process.env.MA_ENV_FILE = was; }
}

// These tests are the authorize variant: the gateway holds, then the lab's CIBA leg runs (realMa6.test.js covers all three variants).
const CIBA_ENV = { MA_CIBA_CLIENT_ID: 'fake-ciba-client', MA_CIBA_CLIENT_SECRET: 'fake-ciba-pair', MA_MA6_APPROVAL: 'authorize' };
const cibaSteps = (r) => r.hops.filter((h) => String(h.kind).startsWith('ciba')).map((h) => `${h.kind}:${h.verdict}`);
const approval = (answers) => ({ gateway: 'hold', env: CIBA_ENV, ciba: (gw) => answers(gw) });
const accepted = () => json(200, { auth_req_id: 'fake-auth-request-id', interval: 1 });

test('MA6 Real: a refused approval request writes no ok step and no hold', async () => {
  await withReal(async (go) => {
    const r = await go('MA6');
    assert.deepEqual(cibaSteps(r), ['ciba-authorize:deny'], JSON.stringify(r.hops.map((h) => h.kind)));
    assert.match(r.hops.find((h) => h.kind === 'ciba-authorize').note, /HTTP 401: invalid_client/);
  }, approval(() => ({ authorize: () => json(401, { error: 'invalid_client' }) })));
});

test('MA6 Real: a 200 with no auth_req_id is not an accepted request', async () => {
  await withReal(async (go) => {
    const r = await go('MA6');
    assert.deepEqual(cibaSteps(r), ['ciba-authorize:deny']);
    assert.match(r.hops.find((h) => h.kind === 'ciba-authorize').note, /no auth_req_id/);
  }, approval(() => ({ authorize: () => json(200, {}) })));
});

test('MA6 Real: an approval that arrives is a hold, then the approval, then the call', async () => {
  await withReal(async (go) => {
    const r = await go('MA6');
    assert.deepEqual(cibaSteps(r), ['ciba-authorize:ok', 'ciba-poll:held', 'ciba-poll:ok'], r.hops.map((h) => `${h.kind}:${h.verdict}`).join(' '));
    assert.ok(r.hops.some((h) => h.kind === 'tool-dispatched' && h.verdict === 'ok'));
  }, approval((gw) => ({ authorize: accepted, poll: () => { gw.state.behaviour = 'ok'; return json(200, { access_token: 'fake-ciba-token' }); } })));
});

test('MA6 Real: a denied approval is a failed poll and no call', async () => {
  await withReal(async (go) => {
    const r = await go('MA6');
    assert.deepEqual(cibaSteps(r), ['ciba-authorize:ok', 'ciba-poll:held', 'ciba-poll:deny']);
    assert.ok(!r.hops.some((h) => h.kind === 'tool-dispatched' && h.verdict === 'ok'));
  }, approval(() => ({ authorize: accepted, poll: () => json(400, { error: 'access_denied' }) })));
});

test('MA6 Real: the request shown is the request sent', async () => {
  let sent = null;
  await withReal(async (go) => {
    const r = await go('MA6');
    assert.equal(r.hops.find((h) => h.kind === 'ciba-authorize').request.binding_message, 'APPROVE');
  }, { gateway: 'hold', env: CIBA_ENV, ciba: () => ({ authorize: () => { sent = true; return accepted(); }, poll: () => json(400, { error: 'access_denied' }) }) });
  assert.ok(sent);
});

for (const [behaviour, why] of [['tool-error', 'the approved call answered with a tool error'], ['hold', 'the gateway held the approved call again']]) {
  test(`MA6 Real: ${why}: the approval arrived, no call is shown as run, and it is not a permit`, async () => {
    await withReal(async (go) => {
      const r = await go('MA6');
      assert.ok(cibaSteps(r).includes('ciba-poll:ok'));
      assert.ok(!r.hops.some((h) => h.kind === 'tool-dispatched' && h.verdict === 'ok'), r.hops.map((h) => `${h.kind}:${h.verdict}`).join(' '));
      assert.notEqual(r.outcome, 'REAL_PERMIT');
    }, approval((gw) => ({ authorize: accepted, poll: () => { gw.state.behaviour = behaviour; return json(200, { access_token: 'fake-ciba-token' }); } })));
  });
}

for (const [name, answer] of [['an empty object', () => json(200, {})], ['a sign-in page', () => new Response('<html>sign in</html>', { status: 200 })]]) {
  test(`MA6 Real: a 200 poll answer that is ${name} is not an approval`, async () => {
    await withReal(async (go) => {
      const r = await go('MA6');
      assert.deepEqual(cibaSteps(r), ['ciba-authorize:ok', 'ciba-poll:held', 'ciba-poll:deny']);
    }, approval(() => ({ authorize: accepted, poll: answer })));
  });
}

// ---- MA5 ----
function selfSigned() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-steps-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=local.procyon.ai', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  const out = { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}
async function withRegistry(status, body, fn) {
  const server = https.createServer({ ...selfSigned(), SNICallback: (name, cb) => cb(null, undefined) }, (req, res) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { await withReal(fn, { env: { MA_REGISTRY_URL: `https://127.0.0.1:${server.address().port}`, MA_REGISTRY_TENANT: TENANT }, ciba: () => ({}) }); }
  finally { await new Promise((r) => server.close(r)); }
}
const steps = (r) => r.hops.slice(1).map((h) => `${h.kind}:${h.verdict}`);

test('MA5 Real: a refused registry read writes no ok step, and the run record does not say the registry answered the read', async () => {
  await withRegistry(401, { message: 'User is not authorized' }, async (go) => {
    const r = await go('MA5');
    assert.deepEqual(steps(r).slice(0, 2), ['personal-agent-lookup:deny', 'gateway-permit:deny']);
    assert.doesNotMatch(JSON.stringify(r.runObservability), /answered the read/);
  });
});

test('MA5 Real: an empty or all-revoked registry is no success', async () => {
  await withRegistry(200, { AgentAccessKeys: [{ ObjectMeta: { Name: 'old' }, Spec: { Revoked: true } }] }, async (go) => {
    const r = await go('MA5');
    assert.deepEqual(steps(r), ['personal-agent-lookup:ok', 'gateway-permit:skip', 'agent-reply:skip']);
    assert.notEqual(r.outcome, 'REAL_PERMIT'); assert.match(r.reply.text, /no agent key to show/);
  });
});

test('MA5 Real: a read with a badge is ok all the way', async () => {
  await withRegistry(200, { AgentAccessKeys: [{ ObjectMeta: { Name: 'agent-one' }, Spec: { Revoked: false } }] }, async (go) => {
    const r = await go('MA5');
    assert.deepEqual(steps(r), ['personal-agent-lookup:ok', 'gateway-permit:ok', 'agent-reply:ok']);
    assert.equal(r.outcome, 'REAL_PERMIT');
  });
});
