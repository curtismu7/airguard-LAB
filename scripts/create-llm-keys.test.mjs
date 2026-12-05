// scripts/owner/create-llm-keys.mjs: the owner-run script that adds the three Privilege LLM keys (lab-meridian-llm-key, -limited-key, -guarded-key) through the console API,
// reads the provider key from a file at run time, and writes the two virtual keys into the lab's .env. Against an in-process FAKE console only: nothing here reaches a tenant.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'owner/create-llm-keys.mjs');
const TENANT = '5bfb4e12-test-tenant';
const REAL = 'sk-ant-api03-REALKEYVALUE-ZZZ';
const VIRT = (name) => `sk-orion-virtual-${name}-VV`;
const CUSTODIAN = { RefKind: 'User', RefID: 'Q1VTVE9ESUFO' };

async function fakeConsole({ existing = [], failSecond = false, resetSecond = false, noVirtualInPost = false, failFirst = null, deadProviderKey = false, providerStatus = null, putDrops = false, resetSecondPut = false, dropGuard = false } = {}) {
  const keys = new Map(existing.map((k) => [k.ObjectMeta.Name, k]));
  const log = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null; log.push({ method: req.method, url: req.url, body, apiKey: req.headers['x-api-key'] });
      const json = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      const base = `/api/${TENANT}/v1/agentaccesskeys`;
      if (req.method === 'GET' && req.url.startsWith(`${base}?`)) return json(200, { AgentAccessKeys: [...keys.values()] });
      if (req.method === 'GET' && req.url.startsWith(`${base}/default/`)) { const k = keys.get(decodeURIComponent(req.url.split('/').pop())); return k ? json(200, k) : json(404, {}); }
      if (req.method === 'GET' && req.url === '/v1/models' && providerStatus) return json(providerStatus, {});
      if (req.method === 'GET' && req.url === '/v1/models') return deadProviderKey ? json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) : json(200, { data: [] });   // the provider's side of the same fake
      if (req.method === 'PUT' && req.url.startsWith(`${base}/default/`)) { const name = decodeURIComponent(req.url.split('/').pop()); if (!keys.has(name)) return json(401, {}); if (resetSecondPut && log.filter((e) => e.method === 'PUT').length > 1) { req.socket.destroy(); return; } const spec = { ...body.Spec, RealKey: '' }; if (putDrops) delete spec.AIGuardConfig; keys.set(name, { ...body, Spec: spec }); return json(200, keys.get(name)); }
      if (req.method === 'POST' && req.url === base) {
        if (failFirst) return json(failFirst.status, failFirst.body);
        if (resetSecond && keys.size > existing.length) { req.socket.destroy(); return; }
        if (failSecond && keys.size > existing.length) return json(500, { error: 'boom' });
        const name = body.ObjectMeta.Name; const { AIGuardConfig, ...kept } = body.Spec; const saved = { ...body, Spec: { ...(dropGuard ? kept : body.Spec), RealKey: '', VirtualKey: VIRT(name) } }; keys.set(name, saved);   // dropGuard: a console that silently keeps no guard
        return json(200, noVirtualInPost ? { ObjectMeta: body.ObjectMeta } : saved);
      }
      return json(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, keys, log, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

function setup({ keyFile = `ANTHROPIC_API_KEY=${REAL}\n`, envFile = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-keys-test-'));
  const env = path.join(dir, 'lab.env'); const kf = path.join(dir, 'anthropic.env'); const a2a = path.join(dir, 'a2a.env');
  fs.writeFileSync(env, envFile ?? `MA_REGISTRY_TENANT=${TENANT}\nMA_DEMO_USERNAME=demouser\nOTHER=keep-me\n`, { mode: 0o600 });
  fs.writeFileSync(kf, keyFile, { mode: 0o600 });
  fs.writeFileSync(a2a, 'ANTHROPIC_BASE_URL=https://gw.example/llm/anthropic\n', { mode: 0o600 });
  return { dir, env, kf, a2a, backups: path.join(dir, 'backups') };
}
const run = (args, extraEnv = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, [script, ...args], { env: { ...process.env, ...extraEnv } }); let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => resolve({ code, out, err, all: out + err }));
});
const common = (c, s, extra = []) => ['--console-base', c.base, '--anthropic-base', c.base, '--env-file', s.env, '--key-file', s.kf, '--a2a-env', s.a2a, '--backup-dir', s.backups, ...extra];
const lab = { ObjectMeta: { Name: 'lab-agent', Namespace: 'default' }, Spec: { Provider: 'anthropic', Scopes: { Elems: ['llm'] }, UserRef: CUSTODIAN, VirtualKey: 'sk-orion-other' } };
// The guard MA7 needs: AI Guard on, the injection and jailbreak detectors on, both categories BLOCK at 0.9 (alert 0.6, sanitize off), not fail-closed.
// The defaults mostly alert and never block, so a guarded key without these thresholds would let the attack through.
const assertGuard = (gc) => {
  assert.ok(gc, 'the guarded key carries an AIGuardConfig'); assert.equal(gc.Enabled, true); assert.equal(gc.FailClosed, false); assert.notEqual(gc.Disabled, true);
  assert.equal(gc.Detectors.injection, true); assert.equal(gc.Detectors.jailbreak, true);
  for (const cat of ['prompt_injection', 'jailbreak']) assert.deepEqual(gc.Categories[cat], { AlertThreshold: 0.6, SanitizeThreshold: 0, BlockThreshold: 0.9 }, cat);
};
const noSecrets = (text) => { assert.ok(!text.includes(REAL), 'the provider key is never printed'); assert.ok(!/sk-orion-virtual/.test(text), 'a virtual key is never printed'); };

test('dry run (the default): reads, prints the plan with names and lengths only, and creates nothing', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup();
  try {
    const r = await run(common(c, s));
    assert.equal(r.code, 0, r.all); noSecrets(r.all);
    assert.ok(!c.log.some((e) => e.method === 'POST'), 'no create in a dry run');
    assert.match(r.out, /lab-meridian-llm-key/); assert.match(r.out, /lab-meridian-llm-limited-key/); assert.match(r.out, /RPM 30/); assert.match(r.out, /RPM 2/); assert.match(r.out, /dry run/i);
    assert.match(r.out, /ANTHROPIC_API_KEY/); assert.match(r.out, /\d+ chars/);
    assert.equal(fs.readFileSync(s.env, 'utf8'), `MA_REGISTRY_TENANT=${TENANT}\nMA_DEMO_USERNAME=demouser\nOTHER=keep-me\n`, 'the .env is untouched');
  } finally { await c.close(); }
});

test('--apply creates both keys with the right Spec, writes four .env lines (mode 600, backup made), and never prints a secret', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply']));
    assert.equal(r.code, 0, r.all); noSecrets(r.all);
    const posts = c.log.filter((e) => e.method === 'POST'); assert.equal(posts.length, 3);
    const [a, b, g] = posts.map((p) => p.body);
    assert.equal(a.ObjectMeta.Name, 'lab-meridian-llm-key'); assert.equal(b.ObjectMeta.Name, 'lab-meridian-llm-limited-key'); assert.equal(g.ObjectMeta.Name, 'lab-meridian-llm-guarded-key'); assert.equal(a.ObjectMeta.Namespace, 'default');
    for (const k of [a, b, g]) {
      assert.equal(k.ObjectMeta.Tenant, TENANT, 'the console authorizes the write against the tenant in the body');
      assert.equal(Buffer.from(k.ObjectMeta.ID, 'base64').toString(), `${TENANT}@@@default@@@${k.ObjectMeta.Name}`);
      assert.equal(k.Spec.Provider, 'anthropic'); assert.deepEqual(k.Spec.Scopes.Elems, ['llm']); assert.deepEqual(k.Spec.AllowedModels.Elems, ['claude-haiku-4-5']);
      assert.equal(k.Spec.RealKey, REAL, 'the provider key goes to the console, in the create body only'); assert.deepEqual(k.Spec.UserRef, CUSTODIAN, 'custodian copied from lab-agent');
      assert.ok(k.Spec.BudgetUSD > 0 && k.Spec.BudgetDuration === 'monthly'); assert.match(k.Spec.NotAfter, /^20\d\d-\d\d-\d\dT/); assert.equal(k.Spec.VirtualKey, undefined);
    }
    assert.equal(a.Spec.RPMLimit, 30); assert.equal(b.Spec.RPMLimit, 2); assert.ok(b.Spec.BudgetUSD <= a.Spec.BudgetUSD);
    assert.equal(a.Spec.AIGuardConfig, undefined, 'the MA2 key gets no guard from this script'); assert.equal(b.Spec.AIGuardConfig, undefined);
    assertGuard(g.Spec.AIGuardConfig); assert.ok(g.Spec.RPMLimit <= 5 && g.Spec.BudgetUSD <= 1, 'the guarded key is small: it only ever gets one blocked prompt a take');
    const env = fs.readFileSync(s.env, 'utf8');
    assert.match(env, /^MA_LLM_URL=https:\/\/gw\.example\/llm\/anthropic$/m); assert.match(env, /^MA_LLM_MODEL=claude-haiku-4-5$/m);
    assert.match(env, new RegExp(`^MA_LLM_KEY=${VIRT('lab-meridian-llm-key')}$`, 'm')); assert.match(env, new RegExp(`^MA_LLM_KEY_LIMITED=${VIRT('lab-meridian-llm-limited-key')}$`, 'm'));
    assert.match(env, new RegExp(`^MA_LLM_KEY_GUARDED=${VIRT('lab-meridian-llm-guarded-key')}$`, 'm'));
    assert.match(env, /^OTHER=keep-me$/m); assert.ok(!env.includes(REAL), 'the provider key is never written to the lab .env');
    assert.equal((fs.statSync(s.env).mode & 0o777), 0o600);
    const backups = fs.readdirSync(s.backups); assert.equal(backups.length, 1); assert.equal((fs.statSync(path.join(s.backups, backups[0])).mode & 0o777), 0o600);
    assert.ok(!fs.readFileSync(path.join(s.backups, backups[0]), 'utf8').includes('MA_LLM_KEY='), 'the backup is the .env as it was');
  } finally { await c.close(); }
});

test('--apply reads the virtual key back by name when the create response does not carry it', async () => {
  const c = await fakeConsole({ existing: [lab], noVirtualInPost: true }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all);
    assert.match(fs.readFileSync(s.env, 'utf8'), new RegExp(`^MA_LLM_KEY=${VIRT('lab-meridian-llm-key')}$`, 'm'));
  } finally { await c.close(); }
});

const FUTURE = '2027-06-01T00:00:00.000Z';
const GUARD = { Enabled: true, FailClosed: false, MaxScanBytes: 0, MaxSnippet: 0, Detectors: { injection: true, jailbreak: true },
  Categories: { prompt_injection: { AlertThreshold: 0.6, SanitizeThreshold: 0, BlockThreshold: 0.9 }, jailbreak: { AlertThreshold: 0.6, SanitizeThreshold: 0, BlockThreshold: 0.9 } } };
const full = (name, over = {}) => { const g = name.includes('guarded'); return { ObjectMeta: { Name: name, Namespace: 'default' }, Spec: { Provider: 'anthropic', Scopes: { Elems: ['llm'] }, RPMLimit: name.includes('limited') ? 2 : g ? 5 : 30, TPMLimit: 20000,
  BudgetUSD: name.includes('limited') || g ? 1 : 5, BudgetDuration: 'monthly', AllowedModels: { Elems: ['claude-haiku-4-5'] }, Revoked: false, NotAfter: FUTURE, UserRef: CUSTODIAN, VirtualKey: VIRT(name), ...(g ? { AIGuardConfig: GUARD } : {}), ...over } }; };

test('a key that already exists with the SAME full Spec is reused, never overwritten', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key')] }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all);
    assert.deepEqual(c.log.filter((e) => e.method === 'POST').map((p) => p.body.ObjectMeta.Name), ['lab-meridian-llm-limited-key', 'lab-meridian-llm-guarded-key'], 'only the missing keys are created');
    assert.ok(!c.log.some((e) => e.method === 'PUT' || e.method === 'DELETE'), 'nothing is overwritten or deleted'); assert.match(r.out, /already exists/i);
  } finally { await c.close(); }
});

for (const [why, over] of [['revoked', { Revoked: true }], ['expired', { NotAfter: '2026-01-01T00:00:00.000Z' }], ['a different model', { AllowedModels: { Elems: ['claude-opus-5'] } }], ['a different budget', { BudgetUSD: 500 }],
  ['a different RPM', { RPMLimit: 500 }], ['a different custodian', { UserRef: { RefKind: 'User', RefID: 'T1RIRVI=' } }], ['an extra scope', { Scopes: { Elems: ['llm', 'mcp'] } }]]) {
  test(`an existing key with ${why} is NOT reused: the run stops before creating or writing anything`, async () => {
    const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-limited-key', over)] }); const s = setup();
    try {
      const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /differs/i);
      assert.ok(!c.log.some((e) => e.method === 'POST'), 'nothing is created when an existing key differs'); assert.ok(!fs.existsSync(s.backups), 'no backup either: nothing was going to be written');
    } finally { await c.close(); }
  });
}

test('a refused create prints the console reason (cut short, the provider key redacted) so the cause can be read', async () => {
  const c = await fakeConsole({ existing: [lab], failFirst: { status: 401, body: { message: `invalid x-api-key ${REAL} rejected by provider` } } }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); noSecrets(r.all);
    assert.match(r.all, /HTTP 401/); assert.match(r.all, /invalid x-api-key/); assert.match(r.all, /not created/);
    assert.equal(fs.readFileSync(s.env, 'utf8'), `MA_REGISTRY_TENANT=${TENANT}\nMA_DEMO_USERNAME=demouser\nOTHER=keep-me\n`);
  } finally { await c.close(); }
});
test('a failure creating the second key keeps the first and says so; the .env is left unchanged', async () => {
  const c = await fakeConsole({ existing: [lab], failSecond: true }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); noSecrets(r.all);
    assert.match(r.all, /lab-meridian-llm-key.*created/is); assert.match(r.all, /lab-meridian-llm-limited-key.*(failed|not created)/is); assert.match(r.all, /re-run/i);
    assert.equal(fs.readFileSync(s.env, 'utf8'), `MA_REGISTRY_TENANT=${TENANT}\nMA_DEMO_USERNAME=demouser\nOTHER=keep-me\n`);
  } finally { await c.close(); }
});

test('refusals before any call: no provider key in the file, two candidate keys, a key without the sk-ant- shape, no custodian key, a missing tenant', async () => {
  const c = await fakeConsole({ existing: [lab] });
  try {
    for (const [keyFile, re] of [['NOTHING=1\n', /no .*sk-ant/i], [`A=${REAL}\nB=${REAL}2\n`, /more than one/i], ['A=not-an-anthropic-key\n', /no .*sk-ant/i]]) {
      const s = setup({ keyFile }); const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, re); noSecrets(r.all);
    }
    assert.ok(!c.log.some((e) => e.method === 'POST'));
  } finally { await c.close(); }
  const c2 = await fakeConsole({ existing: [] }); const s2 = setup();
  try { const r = await run(common(c2, s2, ['--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /lab-agent|custodian/i); assert.ok(!c2.log.some((e) => e.method === 'POST')); } finally { await c2.close(); }
  const c3 = await fakeConsole({ existing: [lab] }); const s3 = setup({ envFile: 'OTHER=1\n' });
  try { const r = await run(common(c3, s3, ['--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /MA_REGISTRY_TENANT/); } finally { await c3.close(); }
});

test('--key-var picks a named variable, and an existing .env line is replaced in place (not duplicated)', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup({ keyFile: `FIRST=${REAL}\nSECOND=${REAL}2\n`, envFile: `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY=old-value\nOTHER=keep-me\n` });
  try {
    const r = await run(common(c, s, ['--apply', '--key-var', 'FIRST'])); assert.equal(r.code, 0, r.all);
    const env = fs.readFileSync(s.env, 'utf8'); assert.equal((env.match(/^MA_LLM_KEY=/gm) || []).length, 1); assert.ok(!env.includes('old-value'));
    assert.equal(c.log.filter((e) => e.method === 'POST')[0].body.Spec.RealKey, REAL);
  } finally { await c.close(); }
});

// ---- the review of 2026-12-01 ----
import { assertLoopbackConsole } from './owner/create-llm-keys.mjs';

test('the console base must be loopback: a remote host, a plain-http remote host, and a name that does not resolve to loopback are refused before any request or key read', async () => {
  const c = await fakeConsole({ existing: [lab] });
  try {
    for (const base of ['https://203.0.113.5:8643', 'http://console.example.test:8643', 'https://console.example.test']) {
      const s = setup({ keyFile: 'NOPE=1\n' }); const r = await run(['--console-base', base, '--env-file', s.env, '--key-file', s.kf, '--a2a-env', s.a2a, '--backup-dir', s.backups, '--apply']);
      assert.notEqual(r.code, 0, base); assert.match(r.all, /loopback/i, base); assert.doesNotMatch(r.all, /sk-ant/, 'the key file is not even read'); assert.ok(!/no variable/i.test(r.all), 'refused before the key file was read');
    }
  } finally { await c.close(); }
  await assert.rejects(() => assertLoopbackConsole('https://local.procyon.ai:8643', async () => [{ address: '10.1.2.3' }]), /loopback/i);
  await assert.rejects(() => assertLoopbackConsole('https://local.procyon.ai:8643', async () => [{ address: '127.0.0.1' }, { address: '10.1.2.3' }]), /loopback/i);
  await assertLoopbackConsole('https://local.procyon.ai:8643', async () => [{ address: '127.0.0.1' }]);
  await assertLoopbackConsole('http://127.0.0.1:9', async () => { throw new Error('no lookup for a loopback address'); });
});

test('--model is validated: a value with spaces or a newline is refused before anything is written', async () => {
  const c = await fakeConsole({ existing: [lab] });
  try {
    for (const model of ['a b', 'x\nMA_LLM_KEY=injected', '']) { const s = setup(); const r = await run(common(c, s, ['--apply', '--model', model])); assert.notEqual(r.code, 0, JSON.stringify(model)); assert.match(r.all, /model/i); }
    assert.ok(!c.log.some((e) => e.method === 'POST'));
  } finally { await c.close(); }
});

for (const [why, envText, check] of [
  ['CRLF line endings are kept', `MA_REGISTRY_TENANT=${TENANT}\r\nMA_LLM_KEY=old\r\nOTHER=1\r\n`, (e) => { assert.ok(!/[^\r]\n/.test(e), 'every line still ends CRLF'); assert.match(e, /MA_LLM_KEY=sk-orion-virtual-lab-meridian-llm-key-VV\r\n/); }],
  ['duplicate assignments collapse to one (a later duplicate would win in dotenv)', `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY=old1\nOTHER=1\nMA_LLM_KEY=old2\n`, (e) => { assert.equal((e.match(/^MA_LLM_KEY=/gm) || []).length, 1); assert.ok(!/old1|old2/.test(e)); }],
  ['an indented or exported assignment is replaced, not duplicated', `MA_REGISTRY_TENANT=${TENANT}\n  MA_LLM_KEY=old\nexport MA_LLM_MODEL=old\n`, (e) => { assert.equal((e.match(/MA_LLM_KEY=/g) || []).length, 1); assert.equal((e.match(/MA_LLM_MODEL=/g) || []).length, 1); assert.ok(!/=old/.test(e)); }],
  ['a quoted old value is replaced', `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY="old value"\n`, (e) => { assert.ok(!/old value/.test(e)); }],
  ['a file with no trailing newline is handled', `MA_REGISTRY_TENANT=${TENANT}`, (e) => { assert.match(e, new RegExp(`^MA_REGISTRY_TENANT=${TENANT}\\n`)); assert.match(e, /^MA_LLM_URL=/m); }],
]) {
  test(`.env rewrite: ${why}`, async () => {
    const c = await fakeConsole({ existing: [lab] }); const s = setup({ envFile: envText });
    try { const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all); check(fs.readFileSync(s.env, 'utf8')); } finally { await c.close(); }
  });
}

test('a pre-existing world-readable .env ends up mode 600 and is never briefly left readable with the keys in it (the file is replaced, not edited in place)', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup(); fs.chmodSync(s.env, 0o644); const inodeBefore = fs.statSync(s.env).ino;
  try { const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all); assert.equal(fs.statSync(s.env).mode & 0o777, 0o600); assert.notEqual(fs.statSync(s.env).ino, inodeBefore, 'written to a new 600 file and renamed over the old one'); } finally { await c.close(); }
});

test('a connection reset on the second create still says the first key was created and that a re-run reuses it', async () => {
  const c = await fakeConsole({ existing: [lab], resetSecond: true }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); noSecrets(r.all);
    assert.match(r.all, /lab-meridian-llm-key created/i); assert.match(r.all, /re-run/i); assert.match(r.all, /unchanged/i);
    assert.equal(fs.readFileSync(s.env, 'utf8'), `MA_REGISTRY_TENANT=${TENANT}\nMA_DEMO_USERNAME=demouser\nOTHER=keep-me\n`);
  } finally { await c.close(); }
});

test('the dry run creates no backup directory and warns when the provider key file is readable by others', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup(); fs.chmodSync(s.kf, 0o644);
  try { const r = await run(common(c, s)); assert.equal(r.code, 0, r.all); assert.ok(!fs.existsSync(s.backups)); assert.match(r.all, /readable by (group|others)|chmod 600/i); noSecrets(r.all); } finally { await c.close(); }
});

const WIRED = `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY=${VIRT('lab-meridian-llm-key')}\nMA_LLM_KEY_LIMITED=${VIRT('lab-meridian-llm-limited-key')}\n`;
// ---- the dead provider key of 2026-12-01: both keys were created holding a key Anthropic refuses, and nothing said so until the first call ----
for (const [mode, args] of [['dry run', []], ['--apply', ['--apply']], ['--update-real-key --apply', ['--update-real-key', '--apply']]]) {
  test(`a provider key Anthropic refuses stops the ${mode} before anything is written`, async () => {
    const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key'), full('lab-meridian-llm-limited-key')], deadProviderKey: true }); const s = setup();
    try {
      const r = await run(common(c, s, args)); assert.notEqual(r.code, 0); noSecrets(r.all); assert.match(r.all, /Anthropic refused.*401/i);
      assert.ok(!c.log.some((e) => e.method === 'POST' || e.method === 'PUT'), 'nothing is written'); assert.ok(!fs.existsSync(s.backups));
    } finally { await c.close(); }
  });
}

test('the provider key is checked with the provider before a create', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all);
    const check = c.log.findIndex((e) => e.url === '/v1/models'); assert.ok(check >= 0 && check < c.log.findIndex((e) => e.method === 'POST')); assert.equal(c.log[check].apiKey, REAL);
  } finally { await c.close(); }
});

test('--anthropic-base may only be Anthropic or this machine: the provider key is not sent anywhere else', async () => {
  const c = await fakeConsole({ existing: [lab] });
  try {
    for (const base of ['https://api.anthropic.com.example.test', 'http://api.anthropic.com', 'https://203.0.113.5']) {
      const s = setup(); const r = await run(['--console-base', c.base, '--anthropic-base', base, '--env-file', s.env, '--key-file', s.kf, '--a2a-env', s.a2a, '--backup-dir', s.backups]);
      assert.notEqual(r.code, 0, base); assert.match(r.all, /--anthropic-base/, base); noSecrets(r.all);
    }
    assert.equal(c.log.length, 0);
  } finally { await c.close(); }
});

test('--update-real-key replaces the provider key inside the two existing keys: same names, same virtual keys, .env untouched, each key backed up first', async () => {
  const old = [full('lab-meridian-llm-key', { AIGuardConfig: { keep: 1 } }), full('lab-meridian-llm-limited-key')];
  const c = await fakeConsole({ existing: [lab, ...old] }); const s = setup({ envFile: WIRED }); const envBefore = fs.readFileSync(s.env, 'utf8');
  try {
    const dry = await run(common(c, s, ['--update-real-key'])); assert.equal(dry.code, 0, dry.all); assert.match(dry.out, /dry run/i); assert.ok(!c.log.some((e) => e.method === 'PUT'));
    const r = await run(common(c, s, ['--update-real-key', '--apply'])); assert.equal(r.code, 0, r.all); noSecrets(r.all);
    const puts = c.log.filter((e) => e.method === 'PUT'); assert.equal(puts.length, 2);
    assert.deepEqual(puts.map((p) => p.url.split('/').slice(-2).join('/')), ['default/lab-meridian-llm-key', 'default/lab-meridian-llm-limited-key']);
    for (const [i, p] of puts.entries()) assert.deepEqual(p.body, { ...old[i], Spec: { ...old[i].Spec, RealKey: REAL } }, 'the whole object as read, with only the provider key changed');
    assert.ok(!c.log.some((e) => e.method === 'POST' || e.method === 'DELETE')); assert.equal(fs.readFileSync(s.env, 'utf8'), envBefore);
    const backups = fs.readdirSync(s.backups); assert.equal(backups.length, 2); for (const f of backups) assert.equal(fs.statSync(path.join(s.backups, f)).mode & 0o777, 0o600);
  } finally { await c.close(); }
});

test('--update-real-key creates nothing: a missing key stops the run', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key')] }); const s = setup({ envFile: WIRED });
  try {
    const r = await run(common(c, s, ['--update-real-key', '--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /lab-meridian-llm-limited-key.*not found/i);
    assert.ok(!c.log.some((e) => e.method === 'POST' || e.method === 'PUT'));
  } finally { await c.close(); }
});

const both = () => [lab, full('lab-meridian-llm-key', { AIGuardConfig: { keep: 1 } }), full('lab-meridian-llm-limited-key', { AIGuardConfig: { keep: 1 } })];
const update = async (consoleOpts, setupOpts = { envFile: WIRED }, extra = []) => {
  const c = await fakeConsole({ existing: both(), ...consoleOpts }); const s = setup(setupOpts);
  try { const r = await run(common(c, s, ['--update-real-key', '--apply', ...extra])); noSecrets(r.all); return { r, puts: c.log.filter((e) => e.method === 'PUT') }; } finally { await c.close(); }
};

test('--update-real-key never claims the new provider key works: the console cannot show it', async () => {
  const { r } = await update({}); assert.equal(r.code, 0, r.all); assert.match(r.out, /NOT (yet )?verified/); assert.doesNotMatch(r.out, /^\s*updated lab-/m);
});

test('--update-real-key stops before any write when a key is not the one the lab .env holds', async () => {
  for (const envFile of [`MA_REGISTRY_TENANT=${TENANT}\n`, WIRED.replace(VIRT('lab-meridian-llm-limited-key'), 'sk-orion-someone-else')]) {
    const { r, puts } = await update({}, { envFile }); assert.notEqual(r.code, 0); assert.match(r.all, /MA_LLM_KEY(_LIMITED)?\b.*(match|\.env)/i); assert.equal(puts.length, 0);
  }
});

test('--update-real-key reads each key back and stops before the second one when anything else changed', async () => {
  const { r, puts } = await update({ putDrops: true }); assert.notEqual(r.code, 0); assert.match(r.all, /lab-meridian-llm-key.*AIGuardConfig/); assert.equal(puts.length, 1); assert.match(r.all, /backup/i);
});

test('--update-real-key says which key was sent and which may have applied when the connection drops', async () => {
  const { r } = await update({ resetSecondPut: true }); assert.notEqual(r.code, 0);
  assert.match(r.all, /lab-meridian-llm-key accepted/i); assert.match(r.all, /lab-meridian-llm-limited-key.*may/i); assert.match(r.all, /re-run/i);
});

test('--update-real-key refuses an expired key', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key', { NotAfter: '2026-01-01T00:00:00.000Z' }), full('lab-meridian-llm-limited-key')] }); const s = setup({ envFile: WIRED });
  try { const r = await run(common(c, s, ['--update-real-key', '--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /expired/i); assert.ok(!c.log.some((e) => e.method === 'PUT')); } finally { await c.close(); }
});

test('reusing an existing key says its stored provider key was not changed or checked, and names --update-real-key', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key'), full('lab-meridian-llm-limited-key')] }); const s = setup();
  try { const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all); assert.match(r.out, /provider key.*not (changed|checked)/i); assert.match(r.out, /--update-real-key/); } finally { await c.close(); }
});

test('a busy or broken provider is not reported as a refused key, and nothing is written', async () => {
  const c = await fakeConsole({ existing: [lab], providerStatus: 529 }); const s = setup();
  try { const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); assert.match(r.all, /could not confirm.*529/i); assert.doesNotMatch(r.all, /refused the provider key/i); assert.ok(!c.log.some((e) => e.method === 'POST')); } finally { await c.close(); }
});

test('run through a symlinked path it still runs (it must not exit 0 having done nothing)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-link-')); const link = path.join(dir, 'owner'); fs.symlinkSync(path.dirname(script), link);
  const r = await new Promise((resolve) => { const p = spawn(process.execPath, [path.join(link, 'create-llm-keys.mjs'), '--nonsense']); let all = ''; p.stderr.on('data', (d) => { all += d; }); p.on('close', (code) => resolve({ code, all })); });
  assert.notEqual(r.code, 0); assert.match(r.all, /unknown argument/);
});

test('the guarded key (MA7): an existing one with the same guard is reused; a weaker guard is not', async () => {
  for (const [why, guard, ok] of [['the same guard (extra detectors the console adds are fine)', { ...GUARD, Detectors: { ...GUARD.Detectors, pii: true } }, true],
    ['no guard', undefined, false], ['the guard disabled', { ...GUARD, Enabled: false }, false], ['injection only alerting', { ...GUARD, Categories: { ...GUARD.Categories, prompt_injection: { AlertThreshold: 0.6, SanitizeThreshold: 0, BlockThreshold: 0 } } }, false],
    ['the injection detector off', { ...GUARD, Detectors: { injection: false, jailbreak: true } }, false], ['fail-closed on', { ...GUARD, FailClosed: true }, false]]) {
    const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key'), full('lab-meridian-llm-limited-key'), full('lab-meridian-llm-guarded-key', { AIGuardConfig: guard })] }); const s = setup();
    try {
      const r = await run(common(c, s, ['--apply']));
      if (ok) { assert.equal(r.code, 0, `${why}: ${r.all}`); assert.ok(!c.log.some((e) => e.method === 'POST' || e.method === 'PUT'), why); }
      else { assert.notEqual(r.code, 0, why); assert.match(r.all, /lab-meridian-llm-guarded-key.*differs/i, why); assert.ok(!c.log.some((e) => e.method === 'POST'), why); }
    } finally { await c.close(); }
  }
});

test('the dry run names the guarded key, its guard and MA7', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup();
  try {
    const r = await run(common(c, s)); assert.equal(r.code, 0, r.all); noSecrets(r.all);
    assert.match(r.out, /lab-meridian-llm-guarded-key \(MA7\).*AI Guard: prompt_injection and jailbreak block at 0\.9/); assert.match(r.out, /MA_LLM_KEY_GUARDED/);
  } finally { await c.close(); }
});

test('--update-real-key skips a guarded key that does not exist yet, says so, and still updates the other two', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key'), full('lab-meridian-llm-limited-key')] });
  const s = setup({ envFile: `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY=${VIRT('lab-meridian-llm-key')}\nMA_LLM_KEY_LIMITED=${VIRT('lab-meridian-llm-limited-key')}\n` });
  try {
    const r = await run(common(c, s, ['--update-real-key', '--apply'])); assert.equal(r.code, 0, r.all); noSecrets(r.all);
    assert.deepEqual(c.log.filter((e) => e.method === 'PUT').map((e) => e.body.ObjectMeta.Name), ['lab-meridian-llm-key', 'lab-meridian-llm-limited-key']);
    assert.match(r.out, /lab-meridian-llm-guarded-key.*not created yet.*skipped/i);
  } finally { await c.close(); }
});

test('--update-real-key includes the guarded key when it exists and keeps its guard', async () => {
  const c = await fakeConsole({ existing: [lab, full('lab-meridian-llm-key'), full('lab-meridian-llm-limited-key'), full('lab-meridian-llm-guarded-key')] });
  const s = setup({ envFile: `MA_REGISTRY_TENANT=${TENANT}\nMA_LLM_KEY=${VIRT('lab-meridian-llm-key')}\nMA_LLM_KEY_LIMITED=${VIRT('lab-meridian-llm-limited-key')}\nMA_LLM_KEY_GUARDED=${VIRT('lab-meridian-llm-guarded-key')}\n` });
  try {
    const r = await run(common(c, s, ['--update-real-key', '--apply'])); assert.equal(r.code, 0, r.all); noSecrets(r.all);
    const puts = c.log.filter((e) => e.method === 'PUT'); assert.equal(puts.length, 3); assertGuard(puts[2].body.Spec.AIGuardConfig);
  } finally { await c.close(); }
});

test('the guarded key is read back after the create: a console that kept no guard stops the run before the .env is written', async () => {
  const c = await fakeConsole({ existing: [lab], dropGuard: true }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.notEqual(r.code, 0); noSecrets(r.all);
    assert.match(r.all, /lab-meridian-llm-guarded-key.*AI Guard.*(did not|not) (stick|kept|saved)/i);
    assert.ok(!/MA_LLM_KEY/.test(fs.readFileSync(s.env, 'utf8')), 'the .env is not written');
  } finally { await c.close(); }
});

test('the guarded key is tagged for MA7, the other two for MA2 and MA3', async () => {
  const c = await fakeConsole({ existing: [lab] }); const s = setup();
  try {
    const r = await run(common(c, s, ['--apply'])); assert.equal(r.code, 0, r.all);
    const tag = (n) => c.log.find((e) => e.method === 'POST' && e.body.ObjectMeta.Name === n).body.ObjectMeta.CTags.Map.purpose;
    assert.equal(tag('lab-meridian-llm-guarded-key'), 'airguard-real-ma7'); assert.equal(tag('lab-meridian-llm-key'), 'airguard-real-ma2-ma3');
  } finally { await c.close(); }
});
