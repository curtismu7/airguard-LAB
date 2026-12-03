// Rule 27: the run-observability record this lab builds for every run, and the decision lines its server writes. Mock runs are checked over HTTP; Real runs
// against the FAKE PingOne and the FAKE Agent Gateway only (nothing here reaches a real tenant).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRunObservability, classify, createMasker, layerMatchers, LAYERS } from '../src/runObservability.js';
import { createReal, realConfig } from '../src/real.js';
import { createWorkspaces } from '../src/workspaces.js';
import { decisionLine, eventsOf, observeRun } from '../src/runObs.js';
import { MANIFEST } from '../src/manifest.js';
import { createApp, startHttpServer } from '../src/app.js';
import { createHealth } from '../src/health.js';
import { post, run, W, get } from './helpers.js';
import { AGENT_SCOPE, DEMO_PASSWORD, SCOPE, fullSettingsFor, startFakePingOne, AGENT_CLIENT_SECRET, USER_CLIENT_SECRET, CLIENT_SECRET } from './fakePingone.js';
import { startFakeGateway } from './fakeGateway.js';

const ENV = { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: new URL('./real.test.env', import.meta.url).pathname };
const MA_IDS = MANIFEST.usecases.map((u) => u.id);
const LINE = /^\d{4}-\d\d-\d\dT[\d:.]+Z airguard-lab decision step=[A-Za-z0-9._:@/-]+ actor=[A-Za-z0-9._:@/-]+ result=(passed|stopped|unclear) run=[A-Za-z0-9._:@/-]+$/;

// A lab on an ephemeral loopback port, with a collector for the stdout lines. `real` and `workspaces` as the other tests inject them.
async function withLab(fn, { real, env = ENV } = {}) {
  const lines = [];
  const health = createHealth({ runChecks: async () => [], intervalMs: 3_600_000 });
  await health.ready;
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ health, configFile: '/nonexistent/customer.config.json', workspaces: createWorkspaces(), env, bind: '127.0.0.1', webDist: '/nonexistent/web-dist', ...(real ? { real } : {}), log: (l) => lines.push(l) }) });
  try { await fn(url.replace(/\/$/, ''), { lines }); } finally { health.stop(); await new Promise((res) => server.close(res)); }
}
async function withFull(fn, { gateway = 'ok' } = {}) {
  const p1 = await startFakePingOne({});
  p1.state.full = { signin: 'ok', exchange: 'ok' };
  const gw = await startFakeGateway({ behaviour: gateway, isDelegated: (t) => p1.issued.delegated.has(t) });
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true });
  try { await withLab((url, ctx) => fn(url, ctx), { real }); } finally { await p1.close(); await gw.close(); }
}
const toReal = (url, ws) => post(url, '/api/mode', { source: 'real' }, W(ws));
const signIn = (url, ws) => post(url, '/api/signin', { password: DEMO_PASSWORD }, W(ws));
const rows = (rec, layer) => rec.rows.filter((r) => r.layer === layer);
const rec = (r) => r.body.run.runObservability;
const SECRETS = [DEMO_PASSWORD, AGENT_CLIENT_SECRET, USER_CLIENT_SECRET, CLIENT_SECRET];

test('mock: every use case answers a valid record: source mock, six layers, every row simulated, and nothing in it was cut by the masker', async () => {
  await withLab(async (url) => {
    for (const id of MA_IDS) {
      const r = await run(url, id, {}, W('obs-all'));
      assert.equal(r.status, 200, id);
      const x = rec(r);
      assert.deepEqual(assertRunObservability(x), [], id);
      assert.equal(x.source, 'mock'); assert.deepEqual(Object.keys(x.coverage).sort(), [...LAYERS].sort());
      assert.ok(x.rows.every((row) => row.origin === 'simulated' || row.origin === 'not-logged'), `${id}: only simulated and not-logged rows in a Mock record`);
      assert.ok(!JSON.stringify(x).includes('[masked'), `${id}: the masker cut a word out of a message`);
      assert.ok(!/eyJ[\w-]{8,}/.test(JSON.stringify(x)) && !/\bBearer\s+\S{8,}/i.test(JSON.stringify(x)), `${id}: no token in the record`);
    }
  });
});

test('mock: a permitted run (MA1) has a row per layer the mock touched, tells the Privilege layer nothing ran, and counts nothing as refused', async () => {
  await withLab(async (url) => {
    const x = rec(await run(url, 'MA1', {}, W('obs-a')));
    assert.deepEqual(x.coverage, { person: 'simulated', agent: 'simulated', authorize: 'simulated', privilege: 'not-logged', gateway: 'simulated', resource: 'simulated' });
    assert.equal(x.summary.refused, 0); assert.equal(x.summary.blocked, 0);
    assert.ok(rows(x, 'authorize').some((r) => r.outcome === 'allowed' && /PERMIT/.test(r.message)));
    assert.ok(rows(x, 'agent').some((r) => /act = /.test(r.message)));
    assert.ok(rows(x, 'resource').some((r) => /MCP server ran/.test(r.message)));
    assert.match(x.reasons.privilege, /No Privilege step/);
    assert.ok(rows(x, 'gateway').some((r) => r.outcome === 'info' && /401 challenge/.test(r.message)), 'the 401 challenge is information, not a refusal of the run');
  });
});

test('mock: a refused run (MA3 rate limit) shows the gateway refusal and says the tool server was never reached', async () => {
  await withLab(async (url) => {
    const x = rec(await run(url, 'MA3', {}, W('obs-b')));
    assert.ok(rows(x, 'gateway').some((r) => r.outcome === 'refused' && /rate_limited/.test(r.message) && /429/.test(r.message)));
    assert.equal(x.coverage.resource, 'not-logged'); assert.match(x.reasons.resource, /never reached/);
    assert.equal(rows(x, 'resource').filter((r) => r.origin === 'simulated').length, 0, 'no tool row for a call that never ran');
  });
});

test('mock: MA7 (AI Guard) is blocked in the Privilege layer and refused at the gateway; no tool row, no model row', async () => {
  await withLab(async (url) => {
    const x = rec(await run(url, 'MA7', {}, W('obs-c')));
    assert.ok(rows(x, 'privilege').some((r) => r.outcome === 'blocked' && /AI Guard/.test(r.message)));
    assert.ok(rows(x, 'gateway').some((r) => r.outcome === 'refused' && /aiguard_block/.test(r.message)));
    assert.equal(x.summary.blocked, 1);
    assert.equal(x.coverage.resource, 'not-logged');
  });
});

test('mock: a hold (MA6, CIBA) is information, never counted as passed; the person layer shows the approval', async () => {
  await withLab(async (url) => {
    const x = rec(await run(url, 'MA6', {}, W('obs-d')));
    const obl = rows(x, 'authorize').filter((r) => /Obligation|CIBA/.test(r.message));
    assert.ok(obl.length >= 1 && obl.every((r) => r.outcome === 'info'), 'the obligation rows are information');
    assert.ok(rows(x, 'person').some((r) => /Approval granted on the mock phone/.test(r.message)));
    assert.ok(x.summary.info >= 2);
  });
});

test('mock: a guided use case (MA9) ran nothing, so every layer is not-logged and says so', async () => {
  await withLab(async (url) => {
    const x = rec(await run(url, 'MA9', {}, W('obs-e')));
    assert.ok(Object.values(x.coverage).every((c) => c === 'not-logged'));
    assert.ok(Object.values(x.reasons).every((t) => /guided page/.test(t)));
    assert.deepEqual(assertRunObservability(x), []);
  });
});

test('a second run replaces the first (each answer carries its own record, windows differ), and workspaces never share one', async () => {
  await withLab(async (url) => {
    const a = rec(await run(url, 'MA1', {}, W('obs-f')));
    const b = rec(await run(url, 'MA7', {}, W('obs-g')));
    assert.notEqual(a.runId, b.runId);
    assert.ok(!rows(a, 'privilege').some((r) => r.outcome === 'blocked') && rows(b, 'privilege').some((r) => r.outcome === 'blocked'));
  });
});

test('the server writes one stdout line per decision row, sanitised, with the same time as the record row; no token in any line', async () => {
  await withLab(async (url, { lines }) => {
    const x = rec(await run(url, 'MA1', {}, W('obs-h')));
    const decided = x.rows.filter((r) => r.origin !== 'not-logged');
    assert.equal(lines.length, decided.length);
    for (const l of lines) { assert.match(l, LINE); assert.ok(!/eyJ/.test(l)); assert.equal(l.split(' ')[0], decided[0].atExact); assert.ok(!/refused|denied|rejected|forbidden|failed|invalid|expired|mismatch|token|audience|scope|served/i.test(l), `the line uses a word the shared matchers read as a decision: ${l}`); }
    assert.ok(lines.every((l) => l.includes(`run=${x.runId}`)));
  });
});

test('stdout lines are never read as a decision by any shared matcher, and the masker leaves them alone', async () => {
  await withLab(async (url, { lines }) => {
    for (const id of MA_IDS) await run(url, id, {}, W('obs-i'));
    assert.ok(lines.length > 40);
    const masker = createMasker();
    const products = [...new Set(layerMatchers.map((m) => m.product))];
    for (const l of lines) {
      for (const product of products) {
        for (const message of [l, `${l.split(' ')[0]} ${l.split(' ').slice(1).join(' ')}`]) assert.equal(classify({ product, message, at: Date.parse(l.split(' ')[0]), atExact: l.split(' ')[0] }), null, `${product} read "${l}" as a decision`);
      }
      assert.equal(masker.mask(l), l, `the masker changed "${l}"`);
    }
  });
});

test('decisionLine strips anything that could forge a second line or a second key=value, and caps long names', () => {
  const l = decisionLine({ at: '2026-11-30T10:00:00.000Z', step: 'tool\nstep=forged', actor: 'x result=passed run=other\r\nmore', outcome: 'refused' }, `ma-1 evil\n`);
  assert.ok(!/[\r\n]/.test(l)); assert.equal(l.split(' ').length, 7, 'exactly the fixed fields');
  assert.match(l, LINE);
  assert.ok(decisionLine({ at: 'x', step: 'a'.repeat(500), actor: 'b'.repeat(500), outcome: 'allowed' }, 'r').length < 400);
});

test('a hostile run id from a hostile traceparent cannot reach the lines or the record as anything but a short hex id', async () => {
  await withLab(async (url, { lines }) => {
    const r = await run(url, 'MA1', {}, { ...W('obs-j'), traceparent: 'run=forged step=forged result=passed' });
    assert.equal(r.status, 200);
    assert.match(rec(r).runId, /^ma-[0-9a-f]{1,12}$/); assert.ok(lines.length > 0 && lines.every((l) => LINE.test(l) && !/forged/.test(l)));
  });
});

test('no token, password or secret reaches the record: the raw mock tokens stay in run.tokens only', async () => {
  await withLab(async (url) => {
    const r = await run(url, 'MA2', {}, W('obs-k'));
    const text = JSON.stringify(rec(r));
    for (const t of r.body.run.tokens) { assert.ok(!text.includes(t.raw)); assert.ok(!text.includes(t.raw.split('.')[1])); }
  });
});

test('this lab declares no correlation ids (the vendored core builds expressions only from them), so nothing is matched against logs', async () => {
  const fs = await import('node:fs');
  const mine = fs.readFileSync(new URL('../src/runObs.js', import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/correlation\s*[:=]/.test(mine), 'runObs.js passes no correlation to collectRun');
  await withLab(async (url) => { const x = rec(await run(url, 'MA1', {}, W('obs-corr'))); assert.ok(x.rows.every((r) => r.matchedBy === undefined)); });
});

test('a failure while building the record is logged (code and message only) and answered as { error, message }; the run still answers', async () => {
  const errs = [];
  const bad = { mode: 'mock', get hops() { throw Object.assign(new Error('boom\nsecret=abc'), { code: 'x' }); } };
  const out = await observeRun(bad, { onError: (e) => errs.push(e) });
  assert.deepEqual(Object.keys(out).sort(), ['error', 'message']); assert.equal(out.error, 'run_observability_failed'); assert.equal(errs.length, 1);
  assert.ok(!JSON.stringify(out).includes('boom'));
});

test('the same hops give the same events (one record per run, computed from the hops, nothing invented): skip and not-run hops add no row', async () => {
  await withLab(async (url) => {
    const r = await run(url, 'MA1', {}, W('obs-l'));
    const run1 = r.body.run;
    const n = eventsOf(run1).length;
    assert.equal(n, rec(r).rows.filter((x) => x.origin === 'simulated').length);
    const skipped = run1.hops.filter((h) => h.verdict === 'skip').map((h) => h.kind);
    assert.ok(skipped.length >= 4, 'MA1 skips several steps');
    assert.deepEqual(skipped.sort(), ['api-key-swap', 'database-query', 'intent-binding-verified', 'step-up', 'vault-key-inject'], 'MA1 skips these five');
    const x = rec(r);
    assert.equal(rows(x, 'authorize').filter((q) => q.origin === 'simulated').length, 1, 'only the one Authorize decision: no step-up and no intent-binding row');
    assert.ok(!x.rows.some((q) => /Obligation|Intent binding|vault|service key/i.test(q.message)), 'a hop that did not run is never narrated');
  });
});

// ---- Real, against the fakes -------------------------------------------------------------------------------------------------------------------------

test('real (fakes): a permitted MA2 gives only response rows and not-logged layers, never logged or simulated; the reasons say the lab reads no logs', async () => {
  await withFull(async (url) => {
    assert.equal((await toReal(url, 'real-a')).status, 200); assert.equal((await signIn(url, 'real-a')).status, 200);
    const r = await run(url, 'MA2', {}, W('real-a'));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const x = rec(r);
    assert.equal(r.body.run.kind, 'real'); assert.equal(x.source, 'real');
    assert.deepEqual(assertRunObservability(x), []);
    assert.ok(x.rows.every((row) => row.origin === 'response' || row.origin === 'not-logged'), JSON.stringify(x.rows.map((q) => q.origin)));
    assert.deepEqual(x.coverage, { person: 'response', agent: 'response', authorize: 'response', privilege: 'not-logged', gateway: 'response', resource: 'response' });
    assert.match(x.reasons.privilege, /reads no product logs/);
    assert.equal(rows(x, 'agent').length, 3, 'the agent token and both exchanges');
    assert.ok(rows(x, 'authorize').some((q) => q.outcome === 'allowed'));
    assert.ok(!rows(x, 'resource').some((q) => /API|api/.test(q.message)), 'the call behind the tool is never seen by the lab, so it is not a row');
    const text = JSON.stringify(x);
    assert.ok(!text.includes('[masked'), 'the masker cut a word out of a Real message');
    for (const s of SECRETS) assert.ok(!text.includes(s));
    for (const t of r.body.run.tokens) assert.ok(!text.includes(t.raw));
  });
});

test('real (fakes): the gateway answers decide the rows: a DENY is refused at Authorize, a hold is information, a 401 is refused at the gateway and is not an Authorize decision, an outage is information, a tool error is refused at the resource', async () => {
  const cases = [
    ['deny', (x) => assert.ok(rows(x, 'authorize').some((q) => q.outcome === 'refused' && /DENY/.test(q.message)))],
    ['hold', (x) => assert.ok(rows(x, 'authorize').some((q) => q.outcome === 'info' && /428/.test(q.message)))],
    ['token', (x) => { assert.ok(rows(x, 'gateway').some((q) => q.outcome === 'refused' && /401 or 403/.test(q.message))); assert.equal(rows(x, 'authorize').filter((q) => q.origin === 'response').length, 0); }],
    ['down', (x) => { assert.ok(rows(x, 'gateway').some((q) => q.outcome === 'info' && /no usable answer/.test(q.message))); assert.ok(!rows(x, 'gateway').some((q) => q.outcome === 'refused')); }],
    ['tool-error', (x) => assert.ok(rows(x, 'resource').some((q) => q.outcome === 'refused' && /error/.test(q.message)))],
  ];
  for (const [behaviour, check] of cases) {
    await withFull(async (url) => {
      await toReal(url, 'real-b'); await signIn(url, 'real-b');
      const r = await run(url, 'MA2', {}, W('real-b'));
      assert.equal(r.status, 200, behaviour);
      const x = rec(r);
      assert.deepEqual(assertRunObservability(x), [], behaviour);
      assert.ok(x.rows.every((q) => q.origin !== 'logged' && q.origin !== 'simulated'), behaviour);
      assert.ok(!JSON.stringify(x).includes('[masked'), `${behaviour}: the masker cut a word out of a message`);
      check(x);
    }, { gateway: behaviour });
  }
});

test('real (fakes): MA10 writes no credential-broker step (the lab never sees one), and the Privilege layer stays not-logged', async () => {
  await withFull(async (url) => {
    await toReal(url, 'real-c'); await signIn(url, 'real-c');
    const r = await run(url, 'MA10', {}, W('real-c'));
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.run.kind, 'real', 'MA10 runs Real against the fakes');
    const x = rec(r);
    assert.ok(!r.body.run.hops.some((h) => h.kind === 'credential-swap'), 'no step the lab did not observe');
    assert.ok(r.body.run.hops.some((h) => h.kind === 'tool-dispatched' && h.verdict === 'ok'), 'the call itself still runs');
    assert.equal(rows(x, 'privilege').filter((q) => q.origin === 'response').length, 0);
    assert.equal(x.coverage.privilege, 'not-logged');
  });
});

test('mode switch both ways: a Real-mode run of a use case that stays Mock is a Mock record; a Mock run after a Real one is Mock; the Real record is not rewritten', async () => {
  await withFull(async (url) => {
    await toReal(url, 'real-d'); await signIn(url, 'real-d');
    const realRun = await run(url, 'MA2', {}, W('real-d'));
    assert.equal(rec(realRun).source, 'real');
    const stays = [];
    for (const id of MA_IDS) { const r = await run(url, id, {}, W('real-d')); if (r.status === 200 && r.body.run.kind !== 'real') stays.push(r); }
    assert.ok(stays.length > 0, 'at least one use case stays Mock in Real mode');
    for (const r of stays) { assert.equal(rec(r).source, 'mock'); assert.ok(r.body.run.hops.every((h) => h.source === 'mock' || h.source === 'not-run')); assert.deepEqual(assertRunObservability(rec(r)), []); }
    assert.equal((await post(url, '/api/mode', { source: 'mock' }, W('real-d'))).status, 200);
    const back = await run(url, 'MA2', {}, W('real-d'));
    assert.equal(rec(back).source, 'mock');
    assert.equal(rec(realRun).source, 'real', 'the earlier answer is unchanged');
    assert.equal((await get(url, '/api/info')).status, 200);
  });
});
