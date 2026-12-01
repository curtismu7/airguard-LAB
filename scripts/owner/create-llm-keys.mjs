#!/usr/bin/env node
// OWNER-RUN. Adds the two Privilege LLM keys the Real MA2 and MA3 use (docs/specs/2026-12-01-real-refusals.md, scripts/owner/llm-keys-setup.md) through the local console API,
// then writes the two virtual keys, the model and the gateway URL into this lab's .env. Names follow privilege/NAMING-CONVENTION.md (lab-<system>-<role>-key, system meridian).
//
//   node scripts/owner/create-llm-keys.mjs             # DRY RUN (default): reads the console, writes nothing, prints the plan (names and lengths only)
//   node scripts/owner/create-llm-keys.mjs --apply     # creates the missing keys and writes the .env lines
//
// Flags: --env-file <lab .env> (default: this repo's .env), --key-file <file holding the Anthropic key> (default ~/.config/demo-kit/anthropic-real-key.env), --key-var <NAME> (which
// variable, when the file has several), --a2a-env <the A2A lab's .env, read for ANTHROPIC_BASE_URL> or --gateway-url <https://.../llm/anthropic>, --model (default claude-haiku-4-5),
// --custodian-from <existing key whose custodian is copied> (default lab-agent), --console-base (default https://local.procyon.ai:8643), --backup-dir (default ~/.config/demo-kit/backups).
//
// Secrets: the provider key is read from the file at run time, sent to the console in the create body only, and never printed, logged or written to the lab .env. The virtual keys the
// console returns go straight into the lab .env (mode 600; the .env is backed up first, mode 600) and are never printed. Nothing existing is overwritten or deleted: a key that already
// exists with the same Spec is reused, one that differs stops the run. If the second create fails the first is kept and the run says so (re-run to create the missing one).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
export const KEYS = [
  { id: 'normal', name: 'lab-meridian-llm-key', rpm: 30, budget: 5, envName: 'MA_LLM_KEY', for: 'MA2' },
  { id: 'limited', name: 'lab-meridian-llm-limited-key', rpm: 2, budget: 1, envName: 'MA_LLM_KEY_LIMITED', for: 'MA3' },
];
const TPM = 20000;

function parseArgs(argv) {
  const o = { apply: false, envFile: path.join(repoRoot, '.env'), keyFile: path.join(os.homedir(), '.config/demo-kit/anthropic-real-key.env'), keyVar: null,
    a2aEnv: path.join(os.homedir(), 'Development/AI-DEMO-Standalone/standalone/privilege-a2a-anthropic-demo-LAB/.env'), gatewayUrl: null, model: 'claude-haiku-4-5',
    custodianFrom: 'lab-agent', consoleBase: 'https://local.procyon.ai:8643', backupDir: path.join(os.homedir(), '.config/demo-kit/backups'), expiry: null };
  const takes = { '--env-file': 'envFile', '--key-file': 'keyFile', '--key-var': 'keyVar', '--a2a-env': 'a2aEnv', '--gateway-url': 'gatewayUrl', '--model': 'model', '--custodian-from': 'custodianFrom', '--console-base': 'consoleBase', '--backup-dir': 'backupDir', '--expiry': 'expiry' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true; else if (a === '--dry-run') o.apply = false;
    else if (takes[a]) { o[takes[a]] = argv[++i]; if (o[takes[a]] === undefined) throw new Error(`${a} needs a value`); }
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}
const fail = (msg) => { console.error(`create-llm-keys: ${msg}`); process.exit(1); };
const readEnv = (file) => { try { return parseEnv(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// ---- the console API (the local desktop app's listener; a self-signed certificate, so it is verified by being loopback and by name) ----
function consoleRequest(base, method, urlPath, body) {
  const u = new URL(base); const lib = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = lib.request({ hostname: u.hostname, port: u.port, path: urlPath, method, rejectUnauthorized: false, servername: u.hostname, timeout: 30_000,
      headers: { 'x-procyon-session-id': crypto.randomUUID(), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let raw = ''; res.on('data', (c) => { raw += c; });
      res.on('end', () => { let json = null; try { json = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ } resolve({ status: res.statusCode, json }); });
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

const sameSpec = (existing, want) => existing?.Spec?.Provider === 'anthropic' && JSON.stringify(existing?.Spec?.Scopes?.Elems ?? []) === JSON.stringify(['llm']) && existing?.Spec?.RPMLimit === want.rpm;

function bodyFor(k, { realKey, userRef, model, expiry }) {
  return {
    ObjectMeta: { Kind: 'AgentAccessKey', Name: k.name, Namespace: 'default', Labels: { Map: {} }, CTags: { Map: { capability: 'llm-gateway', env: 'demo', protection: 'governed', purpose: 'airguard-real-ma2-ma3', source: 'airguard-lab' } } },
    Spec: { Provider: 'anthropic', RealKey: realKey, UserRef: userRef, AllowedModels: { Elems: [model] }, RPMLimit: k.rpm, TPMLimit: TPM, BudgetUSD: k.budget, BudgetDuration: 'monthly', NotAfter: expiry, Revoked: false, Scopes: { Elems: ['llm'] } },
  };
}

function setEnvLines(file, pairs) {
  const lines = fs.readFileSync(file, 'utf8').split('\n'); const done = new Set();
  const out = lines.map((l) => { const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/.exec(l); if (m && Object.hasOwn(pairs, m[1]) && !done.has(m[1])) { done.add(m[1]); return `${m[1]}=${pairs[m[1]]}`; } return l; });
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [k, v] of Object.entries(pairs)) if (!done.has(k)) out.push(`${k}=${v}`);
  fs.writeFileSync(file, `${out.join('\n')}\n`, { mode: 0o600 }); fs.chmodSync(file, 0o600);
}

async function main() {
  let o; try { o = parseArgs(process.argv.slice(2)); } catch (e) { return fail(e.message); }
  const labEnv = readEnv(o.envFile); if (!labEnv) return fail(`cannot read the lab .env at ${o.envFile}`);
  const tenant = labEnv.MA_REGISTRY_TENANT; if (!tenant) return fail(`MA_REGISTRY_TENANT is not set in ${o.envFile} (the Privilege environment id)`);
  const [keyVar, realKey] = pickProviderKey(o.keyFile, o.keyVar);
  const gateway = gatewayUrlOf(o);
  const expiry = o.expiry ?? new Date(Date.now() + 90 * 86_400_000).toISOString().replace(/T.*$/, 'T00:00:00.000Z');

  const base = `/api/${tenant}/v1/agentaccesskeys`;
  const listed = await consoleRequest(o.consoleBase, 'GET', `${base}?ObjectMeta.Namespace=default`);
  if (listed.status !== 200) return fail(`listing the keys answered HTTP ${listed.status}`);
  const existing = new Map((listed.json?.AgentAccessKeys ?? []).map((k) => [k.ObjectMeta?.Name, k]));
  const userRef = existing.get(o.custodianFrom)?.Spec?.UserRef;
  if (!userRef) return fail(`no custodian to copy: the key ${o.custodianFrom} was not found (or has no UserRef); pass --custodian-from <an existing key of yours>`);

  const plan = KEYS.map((k) => { const have = existing.get(k.name); return { ...k, have, action: !have ? 'create' : sameSpec(have, k) ? 'reuse' : 'differs' }; });
  console.log(`${o.apply ? 'APPLY' : 'dry run (nothing is created or written; add --apply)'}: tenant ${tenant.slice(0, 8)}…, ${listed.json.AgentAccessKeys.length} keys exist`);
  console.log(`Anthropic key: variable ${keyVar} in ${o.keyFile}, ${realKey.length} chars (the value is never shown)`);
  console.log(`gateway URL: ${gateway}; model: ${o.model}; custodian copied from: ${o.custodianFrom}; expiry: ${expiry.slice(0, 10)}`);
  for (const p of plan) {
    if (p.action === 'differs') console.log(`  ${p.name}: already exists and its Spec differs (provider, scope or RPM): not touched, the run stops`);
    else if (p.action === 'reuse') console.log(`  ${p.name} (${p.for}): already exists with the same Spec: will be reused, not touched`);
    else console.log(`  ${p.name} (${p.for}): create, scope llm, anthropic, RPM ${p.rpm}, TPM ${TPM}, budget $${p.budget} a month`);
  }
  console.log(`.env lines to set (${path.basename(o.envFile)}): MA_LLM_URL, MA_LLM_MODEL, ${KEYS.map((k) => k.envName).join(', ')}`);
  if (plan.some((p) => p.action === 'differs')) return fail('an existing key differs from what this script would create; fix or remove it by hand, then re-run');
  if (!o.apply) return;

  fs.mkdirSync(o.backupDir, { recursive: true, mode: 0o700 });
  const backup = path.join(o.backupDir, `airguard-lab.env.${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.copyFileSync(o.envFile, backup); fs.chmodSync(backup, 0o600);
  const virtual = {}; const created = [];
  for (const p of plan) {
    let key = p.have;
    if (p.action === 'create') {
      const r = await consoleRequest(o.consoleBase, 'POST', base, bodyFor(p, { realKey, userRef, model: o.model, expiry }));
      if (r.status < 200 || r.status > 299) { console.error(`${created.map((n) => `${n} created`).join('; ') || 'nothing created'}; ${p.name} failed (HTTP ${r.status}, not created). The .env is unchanged. Fix the cause and re-run: the key already created is reused.`); process.exit(1); }
      created.push(p.name); key = r.json;
      console.log(`  created ${p.name}`);
    }
    let vk = key?.Spec?.VirtualKey;
    if (!vk) { const g = await consoleRequest(o.consoleBase, 'GET', `${base}/default/${encodeURIComponent(p.name)}`); vk = g.json?.Spec?.VirtualKey; }
    if (!vk) { console.error(`${p.name}: the console returned no virtual key. The .env is unchanged; re-run to read it back.`); process.exit(1); }
    virtual[p.envName] = vk;
  }
  setEnvLines(o.envFile, { MA_LLM_URL: gateway, MA_LLM_MODEL: o.model, ...virtual });
  console.log(`wrote MA_LLM_URL, MA_LLM_MODEL, ${KEYS.map((k) => k.envName).join(', ')} to ${o.envFile} (mode 600; the previous file is saved at ${backup})`);
  console.log('Next: wait about 4 minutes for the gateway, then save both keys in Bitwarden: export BW_SESSION=$(bw unlock --raw); bash ~/Development/bw-airguard-llm-keys.sh --dry-run; then without --dry-run.');
}
main().catch((e) => fail(e.message));
