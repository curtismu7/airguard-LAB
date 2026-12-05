#!/usr/bin/env node
// OWNER-RUN. Adds the three Privilege LLM keys the Real MA2, MA3 and MA7 use (docs/specs/2026-12-01-real-refusals.md, 2026-12-05-real-ma6-ma7.md, scripts/owner/llm-keys-setup.md)
// through the local console API, then writes the three virtual keys, the model and the gateway URL into this lab's .env. Names follow privilege/NAMING-CONVENTION.md (lab-<system>-<role>-key, system meridian).
//
//   node scripts/owner/create-llm-keys.mjs             # DRY RUN (default): reads the console, writes nothing, prints the plan (names and lengths only)
//   node scripts/owner/create-llm-keys.mjs --apply     # creates the missing keys and writes the .env lines
//   node scripts/owner/create-llm-keys.mjs --update-real-key [--apply]   # replaces the provider key INSIDE the existing keys (a dead or rotated one); names and virtual keys stay
//
// Every run first asks Anthropic (GET /v1/models) whether the provider key works, and stops before writing anything when it does not.
//
// Flags: --env-file <lab .env> (default: this repo's .env), --key-file <file holding the Anthropic key> (default ~/.config/demo-kit/anthropic-real-key.env), --key-var <NAME> (which
// variable, when the file has several), --a2a-env <the A2A lab's .env, read for ANTHROPIC_BASE_URL> or --gateway-url <https://.../llm/anthropic>, --model (default claude-haiku-4-5),
// --custodian-from <existing key whose custodian is copied> (default lab-agent), --console-base (default https://local.procyon.ai:8643), --backup-dir (default ~/.config/demo-kit/backups),
// --anthropic-base (default https://api.anthropic.com; only that or this machine).
//
// Secrets: the provider key is read from the file at run time and sent to two places only, Anthropic (to check it) and the console (a create or update body); it is never printed, logged
// or written to the lab .env. The virtual keys the console returns go into the lab .env (mode 600; the .env is backed up first, mode 600) and are never printed; the --update-real-key
// backups hold them too. Nothing is deleted, and outside --update-real-key nothing existing is overwritten: a key that already
// exists with the same Spec is reused, one that differs stops the run. If the second create fails the first is kept and the run says so (re-run to create the missing one).
// --update-real-key is that one exception: it PUTs each key back as read with only the provider key changed, after saving what it read (mode 600), and reads it back to see that nothing else
// changed. The console never shows a stored provider key and a 2xx does not prove it was taken: ONE LLM CALL through each virtual key is the only proof. A backup cannot restore a provider key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
export const KEYS = [
  { id: 'normal', name: 'lab-meridian-llm-key', rpm: 30, budget: 5, envName: 'MA_LLM_KEY', for: 'MA2' },
  { id: 'limited', name: 'lab-meridian-llm-limited-key', rpm: 2, budget: 1, envName: 'MA_LLM_KEY_LIMITED', for: 'MA3' },
  // MA7: AI Guard set to BLOCK prompt injection (the defaults mostly alert, so the attack would reach the model). Added later than the other two, so --update-real-key skips it until it exists.
  { id: 'guarded', name: 'lab-meridian-llm-guarded-key', rpm: 5, budget: 1, envName: 'MA_LLM_KEY_GUARDED', for: 'MA7', guard: true, optional: true },
];
const BLOCK_AT = { AlertThreshold: 0.6, SanitizeThreshold: 0, BlockThreshold: 0.9 };
export const GUARD = { Enabled: true, FailClosed: false, MaxScanBytes: 0, MaxSnippet: 0, Detectors: { injection: true, jailbreak: true }, Categories: { prompt_injection: BLOCK_AT, jailbreak: BLOCK_AT } };
const TPM = 20000;

function parseArgs(argv) {
  const o = { apply: false, updateRealKey: false, anthropicBase: 'https://api.anthropic.com', envFile: path.join(repoRoot, '.env'), keyFile: path.join(os.homedir(), '.config/demo-kit/anthropic-real-key.env'), keyVar: null,
    a2aEnv: path.join(os.homedir(), 'Development/AI-DEMO-Standalone/standalone/privilege-a2a-anthropic-demo-LAB/.env'), gatewayUrl: null, model: 'claude-haiku-4-5',
    custodianFrom: 'lab-agent', consoleBase: 'https://local.procyon.ai:8643', backupDir: path.join(os.homedir(), '.config/demo-kit/backups'), expiry: null };
  const takes = { '--env-file': 'envFile', '--key-file': 'keyFile', '--key-var': 'keyVar', '--a2a-env': 'a2aEnv', '--gateway-url': 'gatewayUrl', '--model': 'model', '--custodian-from': 'custodianFrom', '--console-base': 'consoleBase', '--backup-dir': 'backupDir', '--expiry': 'expiry', '--anthropic-base': 'anthropicBase' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true; else if (a === '--dry-run') o.apply = false; else if (a === '--update-real-key') o.updateRealKey = true;
    else if (takes[a]) { o[takes[a]] = argv[++i]; if (o[takes[a]] === undefined) throw new Error(`${a} needs a value`); }
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}
const fail = (msg) => { console.error(`create-llm-keys: ${msg}`); process.exit(1); };
const readEnv = (file) => { try { return parseEnv(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// The provider key travels in the create body, and TLS to the console is NOT verified (a self-signed certificate on a loopback listener). So the console must be provably this
// machine: a loopback address, or the default name local.procyon.ai only when EVERY address it resolves to is loopback. Anything else is refused before any file is read.
const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|\[::1\]|localhost)$/;
export async function assertLoopbackConsole(base, lookup = (h) => dns.lookup(h, { all: true })) {
  let u; try { u = new URL(base); } catch { throw new Error(`--console-base is not a URL`); }
  if (LOOPBACK.test(u.hostname)) return;
  if (u.protocol === 'https:' && u.hostname === 'local.procyon.ai') {
    const addrs = (await lookup(u.hostname)).map((a) => a.address);
    if (addrs.length && addrs.every((a) => a === '::1' || /^127\./.test(a))) return;
    throw new Error(`the console name ${u.hostname} does not resolve to loopback only (${addrs.join(', ') || 'no address'}): refusing to send the provider key over unverified TLS to it`);
  }
  throw new Error(`--console-base must be a loopback address (or https://local.procyon.ai resolving to loopback): refusing to send the provider key to ${u.hostname}`);
}

// The provider's own answer on whether the key works, asked before it is stored anywhere (both keys were once created holding a dead one).
function assertAnthropicBase(base) {
  let u; try { u = new URL(base); } catch { throw new Error('--anthropic-base is not a URL'); }
  if (LOOPBACK.test(u.hostname) || (u.protocol === 'https:' && u.hostname === 'api.anthropic.com')) return;
  throw new Error('--anthropic-base must be https://api.anthropic.com (or loopback): the provider key is not sent anywhere else');
}
async function checkProviderKey(base, realKey) {
  let res;
  try { res = await fetch(`${base.replace(/\/+$/, '')}/v1/models`, { redirect: 'error', headers: { 'x-api-key': realKey, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(20_000) }); }
  catch (e) { return fail(`could not ask Anthropic whether the provider key works (${String(e?.cause?.code ?? e?.name ?? 'Error').slice(0, 40)}): nothing was written`); }   // never e.message: it can echo a header
  if (res.status === 401 || res.status === 403) return fail(`Anthropic refused the provider key (HTTP ${res.status}): nothing was written. Point --key-file (and --key-var) at a working key.`);
  if (res.status !== 200) return fail(`could not confirm the provider key with Anthropic (HTTP ${res.status}): nothing was written. Try again.`);   // 200 means it authenticates, not that it has credit
}

// ---- the console API (the local desktop app's listener; a self-signed certificate, so it is verified by being loopback and by name) ----
function consoleRequest(base, method, urlPath, body) {
  const u = new URL(base); const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = lib.request({ hostname: u.hostname, port: u.port, path: urlPath, method, rejectUnauthorized: false, servername: u.hostname, timeout: 30_000,
      headers: { 'x-procyon-session-id': crypto.randomUUID(), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let raw = ''; res.on('data', (c) => { raw += c; });
      res.on('end', () => { let json = null; try { json = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ } resolve({ status: res.statusCode, json, raw }); });
    });
    req.on('timeout', () => req.destroy(new Error('the console did not answer in 30 s'))); req.on('error', (e) => reject(new Error(`the console is not reachable (${e.code ?? e.message}): open the PingOne Privilege app and check that port 8643 listens`)));
    if (data) req.write(data); req.end();
  });
}

function pickProviderKey(file, wanted) {
  const env = readEnv(file); if (!env) fail(`cannot read the provider key file ${file}`);
  const candidates = Object.entries(env).filter(([, v]) => typeof v === 'string' && v.startsWith('sk-ant-'));
  if (wanted) { const v = env[wanted]; if (typeof v !== 'string' || !v.startsWith('sk-ant-')) fail(`${wanted} in ${file} is not an Anthropic key (it must start with sk-ant-)`); return [wanted, v]; }
  if (candidates.length === 0) fail(`no variable in ${file} holds an Anthropic key (a value starting with sk-ant-)`);
  if (candidates.length > 1) fail(`more than one variable in ${file} holds an Anthropic key (${candidates.map(([k]) => k).join(', ')}): pick one with --key-var`);
  return candidates[0];
}

function gatewayUrlOf(o) {
  const raw = o.gatewayUrl ?? readEnv(o.a2aEnv)?.ANTHROPIC_BASE_URL ?? '';
  if (!raw) fail(`no gateway URL: pass --gateway-url https://<gateway>/llm/anthropic, or point --a2a-env at the A2A lab's .env (ANTHROPIC_BASE_URL)`);
  try { const u = new URL(raw); if (u.username || u.password || u.search || u.hash) fail('the gateway URL must be the bare route (no credentials, query or fragment)'); if (u.protocol !== 'https:' && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) fail('the gateway URL must be https (or loopback)'); return raw.replace(/\/+$/, ''); }
  catch { return fail('the gateway URL is not a URL'); }
}

// An existing key is reused only when it is what this script would have created: provider, scope, limits, budget, ONE allowed model, not revoked, not expired, same custodian.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Reuse needs the parts MA7 depends on; detectors or categories the console adds on its own do not matter.
const sameGuard = (g) => g?.Enabled === true && g.Disabled !== true && g.FailClosed === false && g.Detectors?.injection === true && g.Detectors?.jailbreak === true
  && Object.entries(GUARD.Categories).every(([c, t]) => same(g.Categories?.[c], t));
const sameSpec = (e, want, { model, userRef, now = Date.now() }) => { const sp = e?.Spec ?? {}; return (!want.guard || sameGuard(sp.AIGuardConfig)) && sp.Provider === 'anthropic' && same(sp.Scopes?.Elems ?? [], ['llm']) && sp.RPMLimit === want.rpm && sp.TPMLimit === TPM && sp.BudgetUSD === want.budget && sp.BudgetDuration === 'monthly'
  && same(sp.AllowedModels?.Elems ?? [], [model]) && sp.Revoked !== true && Date.parse(sp.NotAfter) > now && sp.UserRef?.RefKind === userRef.RefKind && sp.UserRef?.RefID === userRef.RefID; };

// The console's own reason for a refusal, cut short, with the provider key and anything key-shaped masked.
function reasonOf(r, realKey) {
  const t = r.json?.message ?? r.json?.error ?? r.json?.Message ?? r.json?.Error ?? r.raw ?? '';
  const s = (typeof t === 'string' ? t : JSON.stringify(t)).split(realKey).join('[key]').replace(/sk-[A-Za-z0-9_-]{8,}/g, '[key]').replace(/\s+/g, ' ').trim().slice(0, 200);
  return s ? `: ${s}` : '';
}

function bodyFor(k, { tenant, realKey, userRef, model, expiry }) {
  return {
    ObjectMeta: { Kind: 'AgentAccessKey', Tenant: tenant, ID: Buffer.from(`${tenant}@@@default@@@${k.name}`).toString('base64'), Name: k.name, Namespace: 'default', Labels: { Map: {} }, CTags: { Map: { capability: 'llm-gateway', env: 'demo', protection: 'governed', purpose: k.guard ? 'airguard-real-ma7' : 'airguard-real-ma2-ma3', source: 'airguard-lab' } } },
    Spec: { Provider: 'anthropic', RealKey: realKey, UserRef: userRef, AllowedModels: { Elems: [model] }, RPMLimit: k.rpm, TPMLimit: TPM, BudgetUSD: k.budget, BudgetDuration: 'monthly', NotAfter: expiry, Revoked: false, Scopes: { Elems: ['llm'] }, ...(k.guard ? { AIGuardConfig: GUARD } : {}) },
  };
}

function setEnvLines(file, pairs) {
  const text = fs.readFileSync(file, 'utf8'); const eol = text.includes('\r\n') ? '\r\n' : '\n'; const seen = new Set();
  const out = [];
  for (const l of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
    if (m && Object.hasOwn(pairs, m[1])) { if (seen.has(m[1])) continue; seen.add(m[1]); out.push(`${m[1]}=${pairs[m[1]]}`); } else out.push(l);   // a later duplicate would win in dotenv, so it is dropped
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [k, v] of Object.entries(pairs)) if (!seen.has(k)) out.push(`${k}=${v}`);
  const tmp = `${file}.tmp-${process.pid}`;   // a new file created at 600 and renamed over the old one: the keys are never in a readable file, and an interrupted write cannot truncate the .env
  fs.writeFileSync(tmp, `${out.join(eol)}${eol}`, { mode: 0o600, flag: 'wx' }); fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, file);
}

// What must survive an update: every Spec field except the provider key (never shown), and the tags. Key order does not matter.
const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const changedFields = (before, after) => {
  const names = new Set([...Object.keys(before.Spec ?? {}), ...Object.keys(after?.Spec ?? {})]); names.delete('RealKey');
  const out = [...names].filter((f) => stable(before.Spec?.[f] ?? null) !== stable(after?.Spec?.[f] ?? null));
  if (stable(before.ObjectMeta?.CTags ?? null) !== stable(after?.ObjectMeta?.CTags ?? null)) out.push('CTags');
  return out;
};

// Replaces the provider key inside the two existing keys. A PUT of the object as read keeps everything else, the virtual key included, so the .env and the vault stay right.
async function updateRealKey(o, { tenant, keyVar, realKey, labEnv }) {
  const base = `/api/${tenant}/v1/agentaccesskeys`; const one = (name) => `${base}/default/${encodeURIComponent(name)}`;
  const have = [];
  for (const k of KEYS) {
    const g = await consoleRequest(o.consoleBase, 'GET', one(k.name));
    if (k.optional && g.status === 404) { console.log(`  ${k.name} (${k.for}): not created yet, skipped (run without --update-real-key to create it)`); continue; }
    if (g.status !== 200 || g.json?.ObjectMeta?.Name !== k.name || !g.json?.Spec) return fail(`${k.name}: not found (HTTP ${g.status}). Nothing was changed; create the keys first (run without --update-real-key).`);
    const sp = g.json.Spec;
    if (sp.Provider !== 'anthropic' || sp.Revoked === true) return fail(`${k.name}: not an active anthropic key. Nothing was changed.`);
    if (!(Date.parse(sp.NotAfter) > Date.now())) return fail(`${k.name}: expired (or has no expiry date). Nothing was changed.`);
    if (!sp.VirtualKey || sp.VirtualKey !== labEnv[k.envName]) return fail(`${k.name}: the console's virtual key does not match ${k.envName} in the lab .env, so a PUT of what was read cannot be trusted. Nothing was changed. (If the .env was never written, run once with plain --apply first: it reuses the keys and writes it.)`);
    have.push([k, g.json]);
  }
  console.log(`${o.apply ? 'APPLY' : 'dry run (nothing is changed; add --apply)'}: tenant ${tenant.slice(0, 8)}…`);
  console.log(`Anthropic key: variable ${keyVar} in ${o.keyFile}, ${realKey.length} chars, accepted by Anthropic (the value is never shown)`);
  for (const [k] of have) console.log(`  ${k.name} (${k.for}): replace the provider key; everything else is sent back as read`);
  if (!o.apply) return;
  fs.mkdirSync(o.backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const done = [];
  const state = () => (done.length ? `${done.join(', ')} accepted the change` : 'no key confirmed changed');
  for (const [k, obj] of have) {
    const backup = path.join(o.backupDir, `${k.name}.${stamp}.json`);
    fs.writeFileSync(backup, JSON.stringify(obj, null, 2), { mode: 0o600, flag: 'wx' });
    try {
      const r = await consoleRequest(o.consoleBase, 'PUT', one(k.name), { ...obj, Spec: { ...obj.Spec, RealKey: realKey } });
      if (r.status < 200 || r.status > 299) { console.error(`${state()}; ${k.name} refused (HTTP ${r.status}${reasonOf(r, realKey)}). Re-run to finish.`); process.exit(1); }
      const after = await consoleRequest(o.consoleBase, 'GET', one(k.name));
      const diff = after.status === 200 ? changedFields(obj, after.json) : [`unreadable (HTTP ${after.status})`];
      if (diff.length) { console.error(`${state()}; STOPPED: ${k.name} reads back with other fields changed: ${diff.join(', ')}. Compare with the backup ${backup} and fix it in the console. Do NOT re-run until it is fixed: a re-run compares against the changed key.`); process.exit(1); }
    } catch (e) { console.error(`${state()}; ${k.name}: the change may or may not have applied (${String(e.message).slice(0, 120)}). Re-run: sending it again is safe.`); process.exit(1); }
    done.push(k.name); console.log(`  ${k.name}: the console accepted the change; other fields read back the same`);
  }
  console.log('NOT yet verified: the console never shows a stored provider key. Wait about 4 minutes, then one LLM call through each virtual key is the proof. The lab .env and the Bitwarden items are unchanged.');
}

async function main() {
  let o; try { o = parseArgs(process.argv.slice(2)); } catch (e) { return fail(e.message); }
  try { await assertLoopbackConsole(o.consoleBase); assertAnthropicBase(o.anthropicBase); } catch (e) { return fail(e.message); }
  if (!/^[\w.:-]{1,80}$/.test(o.model)) return fail('--model must be a plain model name (letters, digits, dot, dash, colon, underscore)');
  const labEnv = readEnv(o.envFile); if (!labEnv) return fail(`cannot read the lab .env at ${o.envFile}`);
  const tenant = labEnv.MA_REGISTRY_TENANT; if (!tenant) return fail(`MA_REGISTRY_TENANT is not set in ${o.envFile} (the Privilege environment id)`);
  const [keyVar, realKey] = pickProviderKey(o.keyFile, o.keyVar);
  const keyStat = fs.statSync(o.keyFile);
  if (keyStat.isFile() && keyStat.mode & 0o077) console.error(`warning: ${o.keyFile} is readable by group or others: chmod 600 it`);
  await checkProviderKey(o.anthropicBase, realKey);
  if (o.updateRealKey) return updateRealKey(o, { tenant, keyVar, realKey, labEnv });
  const gateway = gatewayUrlOf(o);
  const expiry = o.expiry ?? new Date(Date.now() + 90 * 86_400_000).toISOString().replace(/T.*$/, 'T00:00:00.000Z');

  const base = `/api/${tenant}/v1/agentaccesskeys`;
  const listed = await consoleRequest(o.consoleBase, 'GET', `${base}?ObjectMeta.Namespace=default`);
  if (listed.status !== 200) return fail(`listing the keys answered HTTP ${listed.status}`);
  const existing = new Map((listed.json?.AgentAccessKeys ?? []).map((k) => [k.ObjectMeta?.Name, k]));
  const userRef = existing.get(o.custodianFrom)?.Spec?.UserRef;
  if (!userRef) return fail(`no custodian to copy: the key ${o.custodianFrom} was not found (or has no UserRef); pass --custodian-from <an existing key of yours>`);

  const plan = KEYS.map((k) => { const have = existing.get(k.name); return { ...k, have, action: !have ? 'create' : sameSpec(have, k, { model: o.model, userRef }) ? 'reuse' : 'differs' }; });
  console.log(`${o.apply ? 'APPLY' : 'dry run (nothing is created or written; add --apply)'}: tenant ${tenant.slice(0, 8)}…, ${listed.json.AgentAccessKeys.length} keys exist`);
  console.log(`Anthropic key: variable ${keyVar} in ${o.keyFile}, ${realKey.length} chars (the value is never shown)`);
  console.log(`gateway URL: ${gateway}; model: ${o.model}; custodian copied from: ${o.custodianFrom}; expiry: ${expiry.slice(0, 10)}`);
  for (const p of plan) {
    if (p.action === 'differs') console.log(`  ${p.name}: already exists and differs from what this script would create (provider, scope, limits, budget, model, revoked, expired, custodian or AI Guard): not touched, the run stops`);
    else if (p.action === 'reuse') console.log(`  ${p.name} (${p.for}): already exists with the same Spec: will be reused, not touched`);
    else console.log(`  ${p.name} (${p.for}): create, scope llm, anthropic, RPM ${p.rpm}, TPM ${TPM}, budget $${p.budget} a month${p.guard ? '; AI Guard: prompt_injection and jailbreak block at 0.9 (alert 0.6, sanitize off), not fail-closed' : ''}`);
  }
  console.log(`.env lines to set (${path.basename(o.envFile)}): MA_LLM_URL, MA_LLM_MODEL, ${KEYS.map((k) => k.envName).join(', ')}`);
  if (plan.some((p) => p.action === 'reuse')) console.log('A reused key keeps the provider key it already has: that was not changed or checked here. To replace it, run with --update-real-key.');
  if (plan.some((p) => p.action === 'differs')) return fail('an existing key differs from what this script would create; fix or remove it by hand, then re-run');
  if (!o.apply) return;

  fs.mkdirSync(o.backupDir, { recursive: true, mode: 0o700 });
  const backup = path.join(o.backupDir, `airguard-lab.env.${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.writeFileSync(backup, fs.readFileSync(o.envFile), { mode: 0o600, flag: 'wx' });
  const virtual = {}; const created = [];
  const state = () => `${created.length ? created.map((n) => `${n} created`).join('; ') : 'nothing created'}; the .env is unchanged`;
  try {
    for (const p of plan) {
      let key = p.have;
      if (p.action === 'create') {
        const r = await consoleRequest(o.consoleBase, 'POST', base, bodyFor(p, { tenant, realKey, userRef, model: o.model, expiry }));
        if (r.status < 200 || r.status > 299) { console.error(`${state()}; ${p.name} failed (HTTP ${r.status}, not created${reasonOf(r, realKey)}). Fix the cause and re-run: a key already created is reused.`); process.exit(1); }
        created.push(p.name); key = r.json;
        console.log(`  created ${p.name}`);
        if (p.guard) {   // a 2xx does not prove the guard was kept (a console outage can eat part of a Save): read it back
          const g = await consoleRequest(o.consoleBase, 'GET', `${base}/default/${encodeURIComponent(p.name)}`);
          if (g.status !== 200 || !sameGuard(g.json?.Spec?.AIGuardConfig)) { console.error(`${state()}; ${p.name}: created, but its AI Guard settings did not stick (read back HTTP ${g.status}). Set them in the console (Runtime Protection: injection and jailbreak block at 0.9, alert 0.6, sanitize off, not fail-closed), then re-run: the key is reused once its guard matches.`); process.exit(1); }
          key = g.json;
        }
      }
      let vk = key?.Spec?.VirtualKey;
      if (!vk) { const g = await consoleRequest(o.consoleBase, 'GET', `${base}/default/${encodeURIComponent(p.name)}`); vk = g.json?.Spec?.VirtualKey; }
      if (!vk) { console.error(`${state()}; ${p.name}: the console returned no virtual key. Re-run to read it back.`); process.exit(1); }
      virtual[p.envName] = vk;
    }
    setEnvLines(o.envFile, { MA_LLM_URL: gateway, MA_LLM_MODEL: o.model, ...virtual });
  } catch (e) { console.error(`${state()}; stopped: ${String(e.message).slice(0, 160)}. Re-run: a key already created is reused.`); process.exit(1); }
  console.log(`wrote MA_LLM_URL, MA_LLM_MODEL, ${KEYS.map((k) => k.envName).join(', ')} to ${o.envFile} (mode 600; the previous file is saved at ${backup})`);
  console.log('Next: wait about 4 minutes for the gateway, then save the keys in Bitwarden: export BW_SESSION=$(bw unlock --raw); bash ~/Development/bw-airguard-llm-keys.sh --dry-run; then without --dry-run.');
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => fail(e.message));
