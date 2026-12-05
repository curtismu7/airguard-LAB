// MA6 Real in its three approval variants (docs/specs/2026-12-05-real-ma6-ma7.md), against a fake PingOne (CIBA), a fake Agent Gateway and a fake Privilege
// MCP door. Nothing here reaches a network: every URL is a loopback fake. Each test checks what the run says happened, in which order, and that no secret
// (the CIBA app's secret, the door key, a full auth_req_id) reaches the run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReal, realConfig } from '../src/real.js';
import { realGate } from '../src/realGate.js';
import { findUseCase } from '../src/manifest.js';
import { loadCast } from '../src/cast.js';
import { ma6Approval, hitlConfig, doorCall } from '../src/hitl.js';
import { post, run, withServer } from './helpers.js';
import { DEMO_PASSWORD, SCOPE, AGENT_SCOPE, USER_SUB, CIBA_CLIENT_ID, CIBA_CLIENT_SECRET, AUTH_REQ_ID, fullSettingsFor, startFakePingOne } from './fakePingone.js';
import { startFakeGateway } from './fakeGateway.js';
import { startFakeHitlDoor, DOOR_KEY, POLICY_ID } from './fakeHitlDoor.js';

const TOOL = 'cancel_airline_reservation';
// variant: MA_MA6_APPROVAL ('' leaves it unset); ciba: the fake's CIBA behaviour; gateway: the fake gateway's; door: the fake door's (privilege-hitl).
async function withMa6(fn, { variant = '', ciba = { start: 'ok', poll: 'approve' }, gateway = 'ok', door = 'approves', approveAfter = 2, cibaSet = true, doorSet = true } = {}) {
  const p1 = await startFakePingOne(); p1.state.full = { signin: 'ok', exchange: 'ok' }; p1.state.ciba = ciba;
  const gw = await startFakeGateway({ behaviour: gateway, isDelegated: (t) => p1.issued.delegated.has(t) });
  const dr = await startFakeHitlDoor({ behaviour: door, approveAfter });
  const lines = [];
  if (variant) lines.push(`MA_MA6_APPROVAL=${variant}`);
  if (cibaSet) lines.push(`MA_CIBA_CLIENT_ID=${CIBA_CLIENT_ID}`, `MA_CIBA_CLIENT_SECRET=${CIBA_CLIENT_SECRET}`);
  if (doorSet) lines.push(`MA_HITL_URL=${dr.url}`, `MA_HITL_KEY=${DOOR_KEY}`, `MA_HITL_TOOL=${TOOL}`, 'MA_HITL_ARGS={"booking_id":"BK-90412","amount":4120}');
  const envFile = path.join(os.tmpdir(), `ma-ma6-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.env`);
  fs.writeFileSync(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  const was = process.env.MA_ENV_FILE; process.env.MA_ENV_FILE = envFile;
  // The approval wait is 3 minutes live; here a short one, and a sleep that does not wait the poll interval.
  const slept = [];   // what the lab ASKED to sleep (the fake sleeps 2 ms): the live pacing is checked from this
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true,
    sleep: (ms) => { slept.push(ms); return new Promise((r) => setTimeout(r, 2)); }, approvalWaitMs: 300 });
  try { await withServer((url) => fn(url, { p1, gw, dr, slept }), { env: { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: envFile }, real }); }
  finally { await p1.close(); await gw.close(); await dr.close(); fs.rmSync(envFile, { force: true }); if (was === undefined) delete process.env.MA_ENV_FILE; else process.env.MA_ENV_FILE = was; }
}
const go = async (url) => {
  await post(url, '/api/mode', { source: 'real' }); await post(url, '/api/signin', { password: DEMO_PASSWORD });
  const r = await run(url, 'MA6', { vertical: 'banking' });
  if (!r.body?.run) throw new Error(`run ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body.run;
};
const ran = (r) => r.hops.filter((h) => h.source !== 'not-run' && h.verdict !== 'skip').map((h) => `${h.kind}:${h.verdict}`);
const first = (r, kind, verdict) => r.hops.find((h) => h.kind === kind && (!verdict || h.verdict === verdict));
const toolCalls = (gw) => gw.seen.filter((s) => s.rpc?.method === 'tools/call' && s.rpc.params?.name === TOOL).length;
const noSecrets = (r) => {
  const s = JSON.stringify(r);
  assert.ok(!s.includes(CIBA_CLIENT_SECRET), 'the CIBA secret never reaches the run'); assert.ok(!s.includes(DOOR_KEY), 'the door key never reaches the run');
  assert.ok(!s.includes(AUTH_REQ_ID), 'the full auth_req_id is never shown');
};

// ---- lab-ciba (the default): the lab asks first ----
test('MA6 lab-ciba (default): the lab asks PingOne for the approval BEFORE the refund call, and calls the tool only after the approval arrived', async () => {
  await withMa6(async (url, { p1, gw }) => {
    const r = await go(url);
    assert.deepEqual(ran(r), ['sign-in:ok', 'actor-token:ok', 'token-exchange:ok', 'token-exchange:ok', 'gateway-check:ok', 'ciba-authorize:ok', 'ciba-poll:held', 'ciba-poll:ok', 'authorize-decision:ok', 'tool-dispatched:ok', 'api-call:ok', 'agent-reply:ok']);
    assert.equal(toolCalls(gw), 1, 'one refund call, after the approval');
    assert.equal(p1.state.cibaSeen.authorize, 1); assert.deepEqual(p1.state.cibaSeen.hints, [USER_SUB], 'the approver is the signed-in user');
    const ask = first(r, 'ciba-authorize');
    assert.match(ask.label, /the lab asks/i); assert.equal(ask.asked_by, 'lab');
    assert.equal(ask.response.expires_in, 300); assert.match(ask.note, /PingOne keeps the request open for 300 s/);   // PingOne's own window, recorded (2026-12-05: a take's request expired)
    assert.doesNotMatch(JSON.stringify(r.hops.map((h) => [h.label, h.note, h.title, h.fact])), /polic(y|ies) (held|holds)|the gateway held/i, 'the lab-ciba run never says a policy held the call');
    assert.equal(r.outcome, 'REAL_PERMIT'); assert.equal(r.approval?.variant, 'lab-ciba');
    noSecrets(r);
  });
});

test('MA6 lab-ciba: an approval that comes on the second poll still releases the call once', async () => {
  await withMa6(async (url, { gw, p1 }) => {
    const r = await go(url);
    assert.equal(p1.state.cibaSeen.poll, 2); assert.equal(toolCalls(gw), 1); assert.equal(r.outcome, 'REAL_PERMIT');
  }, { ciba: { start: 'ok', poll: 'approve-2nd' } });
});

for (const [why, ciba, saysRe, hopKind] of [
  ['the approver declines', { start: 'ok', poll: 'deny' }, /declined/i, 'ciba-poll'],
  ['nobody approves in time', { start: 'ok', poll: 'pending' }, /did not arrive/i, 'ciba-poll'],
  ['PingOne refuses the CIBA request', { start: 'refuse', poll: 'approve' }, /could not start/i, 'ciba-authorize'],
  ['a 200 poll with no token', { start: 'ok', poll: 'no-token' }, /no access_token/i, 'ciba-poll'],
]) {
  test(`MA6 lab-ciba: ${why} → the refund tool is NEVER called, and the run says why`, async () => {
    await withMa6(async (url, { gw }) => {
      const r = await go(url);
      assert.equal(toolCalls(gw), 0, 'no refund call without an approval');
      assert.ok(!ran(r).includes('tool-dispatched:ok') && !ran(r).includes('ciba-poll:ok'));
      const failed = r.hops.filter((h) => h.kind === hopKind && h.verdict === 'deny').pop();
      assert.ok(failed, `a ${hopKind} deny hop`); assert.match(failed.note, saysRe);
      assert.notEqual(failed.title, 'CIBA approved', 'a failed CIBA step never reads as approved'); assert.notEqual(failed.fact, 'approved on phone');
      assert.equal(r.outcome, 'REAL_CIBA_INCOMPLETE'); assert.match(r.reply.text, saysRe);
      noSecrets(r);
    }, { ciba });
  });
}

test('MA6 lab-ciba: a waiting poll does not read as approved', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    const held = first(r, 'ciba-poll', 'held');
    assert.ok(held); assert.notEqual(held.title, 'CIBA approved'); assert.notEqual(held.fact, 'approved on phone');
  });
});

test('MA6 lab-ciba: if the gateway also holds the call after the approval, the lab asks only once and shows the hold', async () => {
  await withMa6(async (url, { p1 }) => {
    const r = await go(url);
    assert.equal(p1.state.cibaSeen.authorize, 1, 'no second CIBA request'); assert.ok(!ran(r).includes('tool-dispatched:ok'));
  }, { gateway: 'hold' });
});

// ---- authorize: the gateway's policy holds, then the lab's CIBA leg ----
test('MA6 authorize: the gateway holds the refund, the lab collects the approval over CIBA, and the retry runs', async () => {
  await withMa6(async (url, { gw }) => {
    const r = await go(url);
    assert.deepEqual(ran(r), ['sign-in:ok', 'actor-token:ok', 'token-exchange:ok', 'token-exchange:ok', 'gateway-check:ok', 'authorize-decision:held', 'ciba-authorize:ok', 'ciba-poll:held', 'ciba-poll:ok', 'authorize-decision:ok', 'tool-dispatched:ok', 'agent-reply:ok']);
    assert.equal(toolCalls(gw), 2, 'the held call, then the retry');
    assert.equal(first(r, 'ciba-authorize').asked_by, 'gateway-hold'); assert.match(first(r, 'ciba-authorize').label, /after the gateway held/i);
    assert.equal(r.outcome, 'REAL_PERMIT'); assert.equal(r.approval?.variant, 'authorize');
    noSecrets(r);
  }, { variant: 'authorize', gateway: 'hold-once' });
});

test('MA6 authorize: a gateway that does not hold runs the refund with no approval, and the run asks nobody', async () => {
  await withMa6(async (url, { p1, gw }) => {
    const r = await go(url);
    assert.equal(p1.state.cibaSeen.authorize, 0); assert.equal(toolCalls(gw), 1); assert.ok(!r.hops.some((h) => h.kind.startsWith('ciba')));
  }, { variant: 'authorize', gateway: 'ok' });
});

test('MA6 authorize: approved, but the gateway still holds the retry → incomplete, and it says so', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    assert.ok(ran(r).includes('ciba-poll:ok')); assert.ok(!ran(r).includes('tool-dispatched:ok'));
    assert.equal(r.outcome, 'REAL_CIBA_INCOMPLETE'); assert.match(r.reply.text, /still/i);
  }, { variant: 'authorize', gateway: 'hold' });
});

// ---- privilege-hitl: the Privilege door's own hold ----
test('MA6 privilege-hitl: the door holds the refund, the lab retries with the LATEST approval id, and the approved call runs', async () => {
  await withMa6(async (url, { dr, gw }) => {
    const r = await go(url);
    assert.deepEqual(ran(r), ['sign-in:ok', 'privilege-hitl-hold:held', 'privilege-hitl-call:ok', 'agent-reply:ok']);
    assert.equal(gw.seen.length, 0, 'the Agent Gateway is not part of this variant');
    const calls = dr.seen.filter((s) => s.rpc?.method === 'tools/call');
    assert.equal(calls.at(-1).headers['x-procyon-approval-id'], dr.state.approved, 'the run that executed carried the approved (latest) id');
    assert.equal(calls[0].headers['x-procyon-approval-id'], undefined, 'the first call carries no approval id');
    const hold = first(r, 'privilege-hitl-hold');
    assert.deepEqual(hold.response.policy_ids, [POLICY_ID]); assert.match(hold.response.instruction_id, /^ins_/);
    assert.match(hold.request.headers.authorization, /^Bearer \[[^\]]+\]$/, 'a placeholder, never the key');
    assert.equal(r.outcome, 'REAL_PERMIT'); assert.equal(r.approval?.variant, 'privilege-hitl');
    noSecrets(r);
  }, { variant: 'privilege-hitl', approveAfter: 3 });
});

for (const [why, door, verdict, saysRe, outcome] of [
  ['nobody approves in time', 'never', 'skip', /no approval/i, 'REAL_HITL_INCOMPLETE'],
  ['the approver rejects', 'rejects', 'deny', /rejected/i, 'REAL_DENY'],
  ['the approved call fails at the tool', 'tool-error', 'deny', /error/i, 'REAL_TOOL_ERROR'],
]) {
  test(`MA6 privilege-hitl: ${why} → no executed call, and the run says so`, async () => {
    await withMa6(async (url) => {
      const r = await go(url);
      assert.ok(ran(r).includes('privilege-hitl-hold:held'));
      const c = r.hops.find((h) => h.kind === 'privilege-hitl-call');
      assert.equal(c.verdict, verdict); assert.match(`${c.note} ${r.reply.text}`, saysRe);
      assert.equal(r.outcome, outcome); noSecrets(r);
    }, { variant: 'privilege-hitl', door });
  });
}

test('MA6 privilege-hitl: a door that runs the call without a hold is shown as that, with no hold hop', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    assert.deepEqual(ran(r), ['sign-in:ok', 'privilege-hitl-call:ok', 'agent-reply:ok']);
    assert.match(r.hops.find((h) => h.kind === 'privilege-hitl-call').note, /without a hold/i);
  }, { variant: 'privilege-hitl', door: 'no-hold' });
});

for (const [why, door, saysRe] of [['the door refuses the key', 'key-refused', /401/], ['the door answers a web page', 'html', /not a JSON-RPC answer/i]]) {
  test(`MA6 privilege-hitl: ${why} → not a hold and not a run`, async () => {
    await withMa6(async (url) => {
      const r = await go(url);
      assert.ok(!r.hops.some((h) => h.kind === 'privilege-hitl-hold'));
      const c = r.hops.find((h) => h.kind === 'privilege-hitl-call'); assert.notEqual(c.verdict, 'ok'); assert.match(c.note, saysRe);
      noSecrets(r);
    }, { variant: 'privilege-hitl', door });
  });
}

// ---- review fixes (2026-12-05) ----
test('MA6 authorize: a PERMIT whose audit trail names an approval policy is a permit: no CIBA, and the refund is called once', async () => {
  await withMa6(async (url, { p1, gw }) => {
    const r = await go(url);
    assert.equal(p1.state.cibaSeen.authorize, 0, 'no approval is asked for a call that already ran'); assert.equal(toolCalls(gw), 1, 'the refund runs once');
    assert.ok(ran(r).includes('tool-dispatched:ok'));
  }, { variant: 'authorize', gateway: 'permit-approval-audit' });
});

test('MA6 authorize: the held decision says the lab asks for the approval next, not that it is simulated', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    const held = r.hops.find((h) => h.kind === 'authorize-decision' && h.verdict === 'held');
    assert.doesNotMatch(held.note, /simulated/i); assert.match(held.note, /CIBA/);
  }, { variant: 'authorize', gateway: 'hold-once' });
});

test('MA6 lab-ciba: a decline reads as declined in the observability rows, and a failed request does not read as an approval request', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    assert.ok(r.runObservability.rows.some((x) => /declined/i.test(x.message)), JSON.stringify(r.runObservability.rows.map((x) => x.message)));
    assert.ok(!r.runObservability.rows.some((x) => /did not arrive in time/i.test(x.message)));
  }, { ciba: { start: 'ok', poll: 'deny' } });
  await withMa6(async (url) => {
    const r = await go(url);
    const a = r.hops.find((h) => h.kind === 'ciba-authorize'); assert.equal(a.verdict, 'deny');
    assert.notEqual(a.title, 'CIBA request'); assert.notEqual(a.fact, 'approval requested');
  }, { ciba: { start: 'refuse', poll: 'approve' } });
});

test('MA6 privilege-hitl: an HTTP 200 whose text says pending_approval is neither "executed" nor a hold: the lab does not retry (review 2026-12-05: a retry could run the call twice)', async () => {
  await withMa6(async (url, { dr }) => {
    const r = await go(url);
    assert.equal(dr.seen.filter((s) => s.rpc?.method === 'tools/call').length, 1, 'one call, no retry');
    assert.ok(!ran(r).includes('privilege-hitl-call:ok')); assert.ok(!ran(r).includes('privilege-hitl-hold:held')); assert.doesNotMatch(r.reply.text, /\bran\b/i);
  }, { variant: 'privilege-hitl', door: 'holds-200', approveAfter: 2 });
});

test('doorCall: a long door key, or one with characters the step filter drops, never reaches the result even in part (review 2026-12-05)', async () => {
  const key = ['pk', 'Zx9+Qm/Lr7=Tt'.repeat(6), 'Vv~Ww+Yy=='].join('_');
  const res = (status, body, h = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...h } });
  const fetchImpl = async (_u, init) => {
    const rpc = JSON.parse(init.body);
    if (rpc.method === 'initialize') return res(200, { jsonrpc: '2.0', id: 0, result: {} }, { 'mcp-session-id': 's1' });
    if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
    return res(403, { jsonrpc: '2.0', id: 1, error: { code: -32600, message: `bad credentials: ${init.headers.authorization} were not accepted`, data: { reason: `key ${key}` } } });
  };
  const out = await doorCall(fetchImpl, { url: 'https://door.example.test/mcp', key, tool: 'refund', args: {} });
  const s = JSON.stringify(out);
  assert.ok(!s.includes(key));
  // compare letters and digits only, so a piece that lost its + / = ~ to the step filter is still found
  const alnum = (t) => t.replace(/[^A-Za-z0-9]/g, ''); const flat = alnum(s); const k = alnum(key);
  for (let i = 0; i + 10 <= k.length; i += 1) assert.ok(!flat.includes(k.slice(i, i + 10)), `a 10-character piece of the key at ${i}`);
  assert.equal(out.outcome, 'refused');
});

test('MA6 privilege-hitl: a key the door echoes back never reaches the run', async () => {
  await withMa6(async (url) => {
    const r = await go(url);
    assert.ok(!JSON.stringify(r).includes(DOOR_KEY)); assert.notEqual(r.hops.find((h) => h.kind === 'privilege-hitl-call').verdict, 'ok');
  }, { variant: 'privilege-hitl', door: 'echo-key' });
});

test('MA6 privilege-hitl: a newer hold whose id is not an id stops the wait at once (the approval binds to the newest id)', async () => {
  await withMa6(async (url, { dr }) => {
    const r = await go(url);
    assert.ok(dr.seen.filter((s) => s.rpc?.method === 'tools/call').length <= 2, 'no retrying with a stale id');
    const c = r.hops.find((h) => h.kind === 'privilege-hitl-call'); assert.notEqual(c.verdict, 'ok'); assert.match(c.note, /request id/i);
  }, { variant: 'privilege-hitl', door: 'bad-id-later' });
});

test('MA6 privilege-hitl: the retries are paced at 3 s live, and the approved call does not claim a person was seen approving', async () => {
  await withMa6(async (url, { slept }) => {
    const r = await go(url);
    assert.ok(slept.length >= 2 && slept.every((ms) => ms === 3000), JSON.stringify(slept));
    const c = r.hops.find((h) => h.kind === 'privilege-hitl-call');
    assert.match(c.fact, /retry carrying the held request's id/i); assert.doesNotMatch(`${c.fact} ${c.note}`, /a person approved/i);
  }, { variant: 'privilege-hitl', approveAfter: 3 });
});

// ---- settings and the gate ----
test('ma6Approval: the default is lab-ciba; the three names are accepted; anything else is a problem in fixed words', () => {
  assert.deepEqual(ma6Approval({}), { variant: 'lab-ciba' });
  for (const v of ['lab-ciba', 'authorize', 'privilege-hitl']) assert.equal(ma6Approval({ MA_MA6_APPROVAL: v }).variant, v);
  const bad = ma6Approval({ MA_MA6_APPROVAL: 'phone<script>' });
  assert.equal(bad.variant, null); assert.match(bad.problem, /MA_MA6_APPROVAL/); assert.doesNotMatch(bad.problem, /script/);
});

test('hitlConfig: https (or loopback http), a key that is not a provider key, a plain tool name, JSON-object arguments', () => {
  const ok = { MA_HITL_URL: 'https://gw.example/lab-meridian-hitl/mcp', MA_HITL_KEY: DOOR_KEY, MA_HITL_TOOL: TOOL };
  assert.equal(hitlConfig(ok).ok, true); assert.deepEqual(hitlConfig(ok).args, {});
  assert.equal(hitlConfig({ ...ok, MA_HITL_URL: 'http://127.0.0.1:9/x' }).ok, true);
  for (const [why, over] of [['plain http remote', { MA_HITL_URL: 'http://gw.example/x' }], ['credentials in the URL', { MA_HITL_URL: 'https://u:p@gw.example/x' }], ['a query', { MA_HITL_URL: 'https://gw.example/x?k=1' }],
    ['no key', { MA_HITL_KEY: '' }], ['a provider key', { MA_HITL_KEY: 'sk-ant-api03-xyz' }], ['a bad tool', { MA_HITL_TOOL: 'a b' }], ['args not an object', { MA_HITL_ARGS: '[1]' }], ['args not JSON', { MA_HITL_ARGS: '{' }]]) {
    const c = hitlConfig({ ...ok, ...over }); assert.equal(c.ok, false, why); assert.ok(!JSON.stringify(c).includes('sk-ant'), `${why}: the problem never echoes the key`);
  }
});

test('realGate: MA6 runs Real only when its variant is configured, and says which setting is missing', () => {
  const uc = findUseCase('MA6'); const cast = loadCast('/nonexistent', 'banking');
  assert.equal(realGate(uc, cast, { cibaOk: true, ma6: { variant: 'lab-ciba' } }).real, true);
  assert.match(realGate(uc, cast, { cibaOk: false, ma6: { variant: 'lab-ciba' } }).reason, /MA_CIBA_/);
  assert.equal(realGate(uc, cast, { cibaOk: true, ma6: { variant: 'authorize' } }).real, true);
  assert.match(realGate(uc, cast, { cibaOk: true, ma6: { variant: 'privilege-hitl' }, hitlOk: false }).reason, /MA_HITL_/);
  const h = realGate(uc, cast, { cibaOk: false, ma6: { variant: 'privilege-hitl' }, hitlOk: true }); assert.equal(h.real, true);
  assert.match(realGate(uc, cast, { cibaOk: true, ma6: { variant: null, problem: 'MA_MA6_APPROVAL must be one of …' } }).reason, /MA_MA6_APPROVAL/);
});
