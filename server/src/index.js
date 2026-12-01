import { installNetguard } from './netguard.js';
import { startHttpServer, createApp } from './app.js';
import { allPassed, runChecks } from './doctor.js';
import { assertBindAllowed, bindHost, isLoopbackHost, liveRefusal, resolvePort } from './safety.js';
import { siemConfig } from './siem.js';
import { llmConfig } from './llm.js';
import { registryConfig } from './registry.js';
import { a2aConfig } from './a2a.js';
import { defaultMode, deployModeFrom, modeFrom } from './config.js';
import { applySharedSettings, fullWanted, liveSettingsFor, missingFull, missingIn, takeLiveSettingsFromEnv } from './settings.js';
import { createReal, realConfig } from './real.js';
import { createLive, hostToAllow, liveConfig } from './live.js';
import { createHealth } from './health.js';
import { createWorkspaces } from './workspaces.js';
import { allowBrainHost, brainConfig, createBrain } from './brain.js';

const guard = installNetguard(); // before anything else can open a socket

// The hosted build (MA_DEPLOY_MODE=hosted, the mock-only SE k8s pod) reads no settings file and no live settings: it is mock only.
const hosted = deployModeFrom(process.env) === 'hosted'; // refuses anything but local or hosted
// Docker: compose passes the four PINGONE_* names (MA_LIVE_FROM_ENV=1). They leave process.env here, before the doctor or anything else runs.
// Hosted takes nothing: it is mock only.
if (!hosted) takeLiveSettingsFromEnv(process.env);
// The app's own .env beside docker-compose.yml (settings.js; MA_ENV_FILE for tests). Optional; only this lab's own key is taken; never printed.
if (!hosted) applySharedSettings();

const checks = await runChecks();
if (!allPassed(checks)) {
  for (const c of checks.filter((x) => x.level === 'fail')) console.error(`[airguard-lab] refusing to start: ${c.id}: ${c.detail}`);
  process.exit(1);
}
const mode = modeFrom(process.env); // refuses anything but mock or live
const host = assertBindAllowed(bindHost(), process.env);
// Real (step 3): the worker client and environment come from the app's .env (host run) or from compose substitution of it (Docker), and stay in live.js
// (never in process.env). When they are complete and no guard refuses, the netguard allows the one PingOne host; with MA_ALLOW_LIVE=0, no configuration,
// a refusing guard or a loopback test base it allows nothing and the lab reaches no network.
const liveSettings = hosted ? {} : liveSettingsFor(process.env);
// Full Real (owner, 2026-11-10): the MA_* settings. When any of them is set, the old identity-provider-only path (PINGONE_CLIENT_*, AI-DEMO2's worker
// client) is not built at all: its secret is never read into a client, and only the full chain can be selected.
const wanted = !hosted && fullWanted(liveSettings);
const real = hosted ? createReal() : createReal({ config: realConfig(liveSettings, process.env), missing: missingFull(liveSettings), wanted });
const live = hosted || wanted ? createLive() : createLive({ config: liveConfig(liveSettings, process.env), missing: missingIn(liveSettings) });
const liveRefused = liveRefusal({ env: process.env, bind: host, headers: {} });
const fullOn = real.configured() && liveRefused === null;
const liveOn = fullOn || (live.configured() && liveRefused === null);
// The netguard: in full Real, the PingOne auth host and the Agent Gateway host (loopback is always allowed); in the old path, the one PingOne host;
// otherwise nothing. Mock runs never use them (a test asserts zero attempts).
const allowHosts = fullOn ? real.hosts().filter((h) => !isLoopbackHost(h)) : [hostToAllow(live, liveRefused)].filter(Boolean);
for (const h of allowHosts) guard.allowHost(h);
// MA11's SIEM evidence leg (optional): when configured, the lab reads the owner's Elasticsearch through the
// owner's port-forward. From Docker that is host.docker.internal (the Mac); from a host run it is loopback.
const siem = siemConfig(liveSettings);
if (siem.ok) {
  const siemHost = new URL(siem.base).hostname;
  if (!isLoopbackHost(siemHost)) guard.allowHost(siemHost);
}
// MA5's Agent Registry read (optional): the owner's local Privilege console. The host is allowed only
// when the owner has explicitly configured it (MA_REGISTRY_*), the same opt-in shape as the SIEM host.
const registry = registryConfig(liveSettings);
if (registry.ok) {
  const regHost = new URL(registry.base).hostname;
  if (!isLoopbackHost(regHost)) guard.allowHost(regHost);
}
// MA4's partner-agent endpoint (optional): the owner's A2A lab through the shared proxy. Same opt-in shape.
const a2aCfg = a2aConfig(liveSettings);
if (a2aCfg.ok) {
  const a2aHost = new URL(a2aCfg.url).hostname;
  if (!isLoopbackHost(a2aHost)) guard.allowHost(a2aHost);
}
// MA2 and MA3's LLM route (optional): the owner's Privilege AI gateway (MA_LLM_URL). Same opt-in shape: the host is allowed only when configured.
const llmCfg = llmConfig(liveSettings);
if (llmCfg.ok) {
  const llmHost = new URL(llmCfg.url).hostname;
  if (!isLoopbackHost(llmHost)) guard.allowHost(llmHost);
}
// The llama.cpp brain (Step 2, owner opt-in): one origin from MA_BRAIN_URL, loopback or host.docker.internal only. Loopback is already allowed; from Docker the
// netguard allows host.docker.internal and nothing else. Unset or invalid: no brain, and the page offers Scripted only.
const brainCfg = brainConfig(process.env);
allowBrainHost(guard, brainCfg);
const brain = createBrain({ config: brainCfg });
const app = createApp({ bind: host, workspaces: createWorkspaces({ defaultMode: defaultMode() }), live, real, brain, health: createHealth({ runtime: () => (liveOn ? 'live' : 'offline') }), liveSettings, log: (line) => process.stdout.write(`${line}\n`) });
const { url } = await startHttpServer({ port: resolvePort(), host, app });
console.log(`[airguard-lab] lab at ${url} (opens in ${mode} mode; ${hosted ? 'hosted build, mock only' : 'loopback'}; ${fullOn ? `full Real is on: outbound only to ${real.origins().join(' and ')}` : liveOn ? `Real (identity provider only) is on: outbound only to ${live.origin()}` : 'no outbound network'}${brain.configured() ? `; brain: ${brain.label()}` : ''})`);
console.log(`[airguard-lab] health: ${url}api/health`);
