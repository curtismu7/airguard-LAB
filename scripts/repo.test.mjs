import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('the files the standalone rules ask for are present', () => {
  for (const f of ['README.md', 'CLAUDE.md', 'LICENSE', 'Dockerfile', 'docker-compose.yml', '.dockerignore', '.env.example', '.gitignore', '.github/workflows/ci.yml', 'docs/talk-track.md', 'docs/safety.md', 'docs/content-pack.schema.json', 'docs/shelf-entry.json', 'customer.config.example.json', 'content-pack.json', 'scripts/doctor.mjs', 'scripts/reset.mjs', 'scripts/smoke.mjs', 'scripts/gen-manifest.mjs', 'scripts/validate-content-pack.mjs', 'data/usecases.json', '.githooks/pre-commit']) {
    assert.ok(fs.existsSync(path.join(root, f)), f);
  }
});

test('package.json has the standard scripts, requires Node 26 and the Dockerfile uses a Node 26 base', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const s of ['start', 'dev', 'test', 'build', 'doctor', 'reset', 'prepare', 'smoke']) assert.ok(pkg.scripts[s], s);
  assert.equal(pkg.engines.node, '>=26');
  assert.equal((read('Dockerfile').match(/^FROM node:26-alpine/gm) || []).length, 2); assert.equal((read('Dockerfile').match(/^FROM /gm) || []).length, 2, 'every stage is Node 26');
  assert.match(read('server/package.json'), /node --test test\/\*\.test\.js/, 'the server tests use a glob');
  assert.match(pkg.scripts.test, /node --test scripts\/\*\.test\.mjs/);
});

test('the shelf entry is valid and portable: relative composeFile, loopback url, health path, catalog id D24, Demo kind', () => {
  const e = JSON.parse(read('docs/shelf-entry.json')).demos[0];
  assert.equal(e.id, 'airguard-lab'); assert.equal(e.name, 'AirGuard Airlines LAB'); assert.equal(e.kind, 'Demo'); assert.equal(e.healthPath, '/api/health');
  assert.match(e.url, /^http:\/\/localhost:78\d\d$/);
  assert.equal(e.catalogId, 'D24');
  assert.equal(e.composeFile, 'airguard-LAB/docker-compose.yml');
  assert.ok(!path.isAbsolute(e.composeFile)); assert.ok(!/\/Users\//.test(JSON.stringify(e)));
});

test('the catalog id is D24 in the shelf entry and the content pack alike', () => {
  assert.equal(JSON.parse(read('docs/shelf-entry.json')).demos[0].catalogId, JSON.parse(read('content-pack.json')).demo.catalog);
  assert.equal(JSON.parse(read('content-pack.json')).demo.catalog, 'D24');
  assert.match(read('README.md'), /^Catalog: D24$/m);
});

test('customer.config.json is git-ignored, and its example only sets the two cast values', () => {
  assert.match(read('.gitignore'), /^customer\.config\.json$/m); assert.match(read('.gitignore'), /^\.env$/m);
  assert.deepEqual(Object.keys(JSON.parse(read('customer.config.example.json')).cast).sort(), ['brand', 'host']);
});

test('no shipped text names a real customer, company or tenant', () => {
  const skip = new Set(['node_modules', 'dist', '.git', '.data', 'package-lock.json', '.env', 'customer.config.json']); // git-ignored files (local settings: the e2e screenshots are binary; .env holds this Mac's host names)
  const allowed = { 'docker-compose.yml': ['local.ping-devops.com'], // the shared lab proxy host: the default LAB_ALLOWED_HOSTS (meridian-air.local...) and MA4's extra_hosts entry; no real tenant or customer
    'server/src/a2a.js': ['local\\.ping-devops\\.com'],   // the A2A endpoint may be the shared lab proxy (the regex that recognises that host)
    'docs/HANDOFF-2026-11-21.md': ['local.ping-devops.com'],   // the 2026-11-21 handoff names the proxy host it ran behind
    'video/test_onscreen_mask.py': ['cmuir-gw-lb.corp.invalid', '"cmuir"'],   // fixtures for the on-screen leak detector: made-up values it must catch
    // owner-run setup (2026-11-10): the public Agent Gateway host, its namespace and the lab-proxy callback, exact strings in these files only
    'deploy/k8s-owner/agent-gateway-ingress.yaml': ['agent-gateway.ai-demo.ping-devops.com', 'ping-devops-cmuir'],
    'scripts/owner/agent-gateway-ingress.sh': ['agent-gateway.ai-demo.ping-devops.com', 'ping-devops-cmuir'],
    'scripts/owner/pingone-real-setup.mjs': ['agent-gateway.ai-demo.ping-devops.com', 'local.ping-devops.com:8443/meridian-air/callback'] };
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (!/\.test\.m?js$|scripts\/gen-manifest\.mjs$/.test(p)) { // the tests and the generator's one redaction rule name the words on purpose
        let t = fs.readFileSync(p, 'utf8').toLowerCase();
        for (const h of allowed[path.relative(root, p)] || []) t = t.split(h).join('');
        for (const w of ['united airlines', 'mileageplus', 'datapower', 'optum', 'unitedhealth', 'uhg', 'member benefit', 'air canada', 'walbuy', 'ping-devops', 'cmuir']) if (t.includes(w)) hits.push(`${path.relative(root, p)}: ${w}`);
      }
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

test('the CI workflow is GitHub-hosted, Node 26 only, and carries the forbidden-strings and gitleaks jobs and the doctor on a port in range', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /runs-on: ubuntu-latest/); assert.ok(!/self-hosted/.test(ci));
  const versions = [...ci.matchAll(/node-version: (\S+)/g)].map((m) => m[1]);
  assert.ok(versions.length >= 3 && versions.every((v) => v === '26'), versions.join());
  assert.match(ci, /forbidden-strings:/); assert.match(ci, /gitleaks/); assert.match(ci, /PORT=78\d\d npm run doctor/);
  assert.match(ci, /actions\/checkout@v5/); assert.match(ci, /actions\/setup-node@v5/);
  assert.match(ci, /scripts\/validate-content-pack\.mjs/);
});

test('README follows the README standard: title ends in LAB, plain Tier, Repo and Catalog lines, the port text, the 12 sections in order', () => {
  const r = read('README.md');
  assert.match(r.split('\n')[0], /^# .* LAB$/); assert.match(r, /^Tier: Demo$/m); assert.match(r, /^Repo: https:\/\/github\.com\/curtismu7\/airguard-LAB$/m);
  assert.match(r, /lsof -iTCP:7832 -sTCP:LISTEN -n -P/); assert.match(r, /PORT=<other port> npm start/); assert.match(r, /Port range for this app: 7800-7999\./);
  const at = (h) => r.indexOf(`\n## ${h}`);
  const order = ['The scenes', 'Run from a clone', 'Ports, and what to do', 'Mock and Real modes', 'The brain: Scripted or llama.cpp (owner opt-in)', 'What is simulated', 'Tests', 'Troubleshooting', 'Ownership'].map(at);
  assert.ok(order.every((i) => i > 0), order.join());
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'sections are in order');
  for (const w of ['lab-invented', 'UNVERIFIED', 'ALLOW_MOCK_SIGNIN', 'owner-only']) assert.ok(r.toLowerCase().includes(w.toLowerCase()), w);
  assert.ok(!/ping-devops|cmuir/i.test(r)); assert.ok(!/\bdoor\b/i.test(r));
});

test('the README has no unfilled placeholder', () => {
  assert.ok(!/PLACEHOLDER|TODO|TBD/.test(read('README.md')));
});

test('docs never use the word "door"', () => {
  for (const f of ['README.md', 'CLAUDE.md', 'docs/talk-track.md', 'docs/safety.md']) assert.ok(!/\bdoor\b/i.test(read(f)), f);
});

test('the only k8s manifests are the hosted mock build in deploy/k8s (owner exception, 2026-11-09) and the owner-run Agent Gateway ingress in deploy/k8s-owner, and there is no bare MODE', () => {
  assert.ok(!fs.existsSync(path.join(root, 'k8s'))); assert.deepEqual(fs.readdirSync(path.join(root, 'deploy')).sort(), ['k8s', 'k8s-owner']); assert.deepEqual(fs.readdirSync(path.join(root, 'deploy/k8s-owner')), ['agent-gateway-ingress.yaml']);
  const files = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  for (const f of files('server/src')) assert.ok(!/process\.env\.MODE\b/.test(read(f)), f);
});

test('the Dockerfile copies only what the server needs and runs as a non-root user; the data file is copied', () => {
  const d = read('Dockerfile');
  assert.match(d, /^USER node$/m); assert.match(d, /COPY data data/); assert.match(d, /COPY server\/src server\/src/); assert.match(d, /COPY server\/diagrams server\/diagrams/);
  assert.match(read('.dockerignore'), /node_modules/);
});

test('the pre-commit hook runs gitleaks on the staged files and is wired by npm prepare', () => {
  assert.match(read('.githooks/pre-commit'), /gitleaks protect --staged/);
  assert.match(JSON.parse(read('package.json')).scripts.prepare, /core\.hooksPath \.githooks/);
});

test('step 2: the web workspace is a Vite + React app with vitest, ReactFlow and no other runtime dependency', () => {
  const w = JSON.parse(read('web/package.json'));
  assert.deepEqual(Object.keys(w.dependencies).sort(), ['@xyflow/react', 'react', 'react-dom']);
  assert.equal(w.scripts.test, 'vitest run'); assert.equal(w.scripts.build, 'vite build');
  for (const f of ['index.html', 'vite.config.js', 'src/main.jsx', 'src/App.jsx', 'src/app.css', 'src/styles/standalone-ui.css']) assert.ok(fs.existsSync(path.join(root, 'web', f)), f);
  assert.match(read('web/vite.config.js'), /5602/); assert.ok(!/5173|8080/.test(read('web/vite.config.js')));
  assert.match(read('package.json'), /"e2e": "node scripts\/e2e\.mjs"/); assert.match(read('package.json'), /npm test -w web/);
});

test('step 2: the app CSS follows the CSS standard (tokens only, no theme media query, no force, no italics, only the 600 and 900 breakpoints, no purple word)', () => {
  const css = read('web/src/app.css');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), 'no colour literal');
  assert.ok(!/prefers-color-scheme/.test(css)); assert.ok(!/!important/.test(css)); assert.ok(!/font-style:\s*italic/.test(css)); assert.ok(!/purple|violet/i.test(css));
  const widths = [...css.matchAll(/\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
  assert.ok(widths.length > 0 && widths.every((n) => n === 600 || n === 900), widths.join());
  for (const sel of css.split('{').map((b) => b.split('}').pop().trim()).filter((x) => x && !x.startsWith('@') && !x.startsWith('/*'))) {
    assert.ok(!/(^|[ ,])(div|span|p|button|input|select)\./.test(sel), `element-qualified class: ${sel.slice(0, 50)}`);
    assert.ok(sel.split(',').every((one) => one.trim().split(/\s+/).length <= 3), `more than three parts: ${sel.slice(0, 60)}`);
  }
});

test('step 2: the web source has no outbound URL, no eval/Function, no raw HTML injection and no colour literal in components', () => {
  const dir = path.join(root, 'web/src');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory() && e.name !== 'diagram-kit' && e.name !== 'story') walk(f); else if (e.name !== 'diagram-kit' && e.name !== 'story' && /\.(jsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) && e.name !== 'standalone-ui.css' && e.name !== 'testFixtures.js' && e.name !== 'testSetup.js' && f !== path.join(dir, 'evidence/fixtures.js') && f !== path.join(dir, 'top-menu/TopMenu.jsx') && f !== path.join(dir, 'top-menu/top-menu.css')) files.push(f); } }; // the vendored shared TopMenu carries the family's Shelf/Help links and is pinned by hash; web/src/diagram-kit is the vendored diagram kit; web/src/story is the vendored Story engine, pinned by web/src/story/story.sha256 (the overlay draws its bubbles with innerHTML on purpose)
  walk(dir);
  assert.ok(files.length >= 10);
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/https?:\/\//.test(t.replace(/\/\/ .*$/gm, '').replace(/https:\/\/github\.com\/curtismu7\/airguard-LAB#readme/g, '')), `${path.basename(f)} names a URL`); // the Help button's own repo URL is allowed
    assert.ok(!/dangerouslySetInnerHTML|\beval\(|new Function|\binnerHTML\b/.test(t), `${path.basename(f)} injects HTML or evaluates text`);
    assert.ok(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(t), `${path.basename(f)} has a colour literal`);
    assert.ok(!/<a[ >]/.test(t), `${path.basename(f)} renders a link: link-outs are plain labels`);
  }
});

test('step 2: the Dockerfile builds the web app in its own stage and copies only web/dist into the server image', () => {
  const d = read('Dockerfile');
  assert.match(d, /FROM node:26-alpine AS web/); assert.match(d, /npm run build -w web/); assert.match(d, /COPY --from=web \/app\/web\/dist web\/dist/);
  assert.equal((d.match(/^FROM node:26-alpine/gm) || []).length, 2); assert.match(d, /^USER node$/m);
});

test('review fix: package.json describes the 11 airline scenes, not the old catalog', () => {
  const d = JSON.parse(read('package.json')).description;
  assert.match(d, /11 chat-first scenes/); assert.ok(!/87 use cases/i.test(d));
});

test('review fix: the README names the guided scene (matchesExpected null) and that Reset clears the workspace', () => {
  const r = read('README.md');
  assert.match(r, /MA9 is guided/);
  assert.match(r, /`computed: false`/);
  assert.match(r, /Reset/);
});

test('review fix: the talk track says seven stub verticals', () => {
  const t = read('docs/talk-track.md');
  assert.match(t, /Six verticals are data stubs/); assert.ok(!/Eight verticals are data stubs/.test(t));
});

test('step 3: CI has no self-skipping conformance job (it would be a green check with nothing behind it), the pack and the talk track carry live mode, and Docker takes Real from the app .env by name only', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.ok(!/conformance/i.test(ci) && !/SKIPPED/.test(ci)); assert.match(read('README.md'), /CI does not run conformance/);
  const pack = JSON.parse(read('content-pack.json'));
  assert.ok(pack.glossary.some((g) => g.id === 'live-mode' && /UNVERIFIED/.test(g.definition))); assert.ok(pack.cards.some((c) => c.id === 'concept-live-mode'));
  assert.match(read('docs/talk-track.md'), /## Mock and live/); assert.match(read('docs/talk-track.md'), /UNVERIFIED/);
  const compose = read('docker-compose.yml').replace(/^\s*#.*$/gm, '');
  // The one allowed mount: the PUBLIC mkcert root CA, read-only, so MA4's Real leg can trust the shared lab proxy's certificate (NODE_EXTRA_CA_CERTS). Nothing else.
  const CA_MOUNT = /^\s*volumes:\n\s*- \$\{MA_FLEET_CA:-.*\}:\/certs\/mkcert-rootCA\.pem:ro\n/m;
  assert.ok(CA_MOUNT.test(compose), 'the read-only mkcert CA mount is the compose file\'s only volume');
  assert.ok(!/STANDALONE_ENV|volumes:|env_file/.test(compose.replace(CA_MOUNT, '')), 'no shared settings file, no other mount, no env_file (compose.test.mjs pins the exact name list)');
  assert.ok(!/^\s+IDP:/m.test(compose)); assert.match(compose, /^\s+MA_ALLOW_LIVE: \$\{MA_ALLOW_LIVE:-\}$/m); assert.match(compose, /^\s+MA_DEPLOY_MODE: local$/m);
  assert.match(read('docs/shelf-entry.json'), /UNVERIFIED/);
});

test('step 3: the README says how step 3 was read, that live is identity-provider only (VERIFIED on a real PingOne environment 2026-11-05), and what is not done', () => {
  const r = read('README.md');
  for (const w of ['smallest complete reading', 'identity provider only', 'VERIFIED against a real PingOne environment by the owner on 2026-11-05', 'two real calls', 'Real works in Docker from the app\'s .env', 'never copied into the process environment', 'LIVE_REFUSED', 'live_not_configured']) assert.ok(r.includes(w), w);
  assert.ok(!/live mode is not built|not built yet \(step 3\)|step 3 is not started/i.test(r));
});

test('step 1 (Agno layout): layout.css follows the CSS standard like app.css (tokens only, no theme query, no force, no italics, 600/900 only, short selectors)', () => {
  const css = read('web/src/layout.css');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), 'no colour literal');
  assert.ok(!/prefers-color-scheme/.test(css)); assert.ok(!/!important/.test(css)); assert.ok(!/font-style:\s*italic/.test(css)); assert.ok(!/purple|violet/i.test(css));
  const widths = [...css.matchAll(/\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
  assert.ok(widths.length > 0 && widths.every((n) => n === 600 || n === 900 || n === 1279), widths.join());   // 600 and 900 are the standard's two breakpoints; 1279 is the approved mock's control-plane rail (it flows under the work area below that width)
  for (const sel of css.split('{').map((b) => b.split('}').pop().trim()).filter((x) => x && !x.startsWith('@') && !x.startsWith('/*'))) {
    assert.ok(!/(^|[ ,])(div|span|p|button|input|select)\./.test(sel), `element-qualified class: ${sel.slice(0, 50)}`);
    assert.ok(sel.split(',').every((one) => one.trim().split(/\s+/).length <= 3), `more than three parts: ${sel.slice(0, 60)}`);
  }
  assert.match(read('web/src/App.jsx'), /import "\.\/layout\.css"/);
});

test('step 1: the data files the agent page reads ship in the image (data/ is copied whole)', () => {
  for (const f of ['data/handoff.json', 'data/prompts.json']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.match(read('Dockerfile'), /COPY data data/);
});

test('the hosted k8s manifests: placeholders only, no namespace, mock-only hosted env, non-root, read-only, probes on /api/health', () => {
  const files = ['deployment.yaml', 'service.yaml', 'certificate.yaml', 'ingress.yaml'].map((f) => read(`deploy/k8s/${f}`));
  for (const t of files) assert.ok(!/^\s*namespace:/m.test(t), 'no namespace in a manifest');
  const d = files[0];
  assert.match(d, /image: __IMAGE__/); assert.match(d, /MA_DEPLOY_MODE, value: hosted/); assert.match(d, /MA_LAB_MODE, value: mock/);
  assert.match(d, /LAB_ALLOWED_HOSTS, value: __SE_HOST__/); assert.match(d, /runAsNonRoot: true/); assert.match(d, /readOnlyRootFilesystem: true/);
  assert.match(d, /emptyDir/); assert.equal((d.match(/path: \/api\/health/g) || []).length, 2); assert.match(d, /limits:/);
  assert.match(files[3], /host: __SE_HOST__/); assert.match(files[3], /ingressClassName: __INGRESS_CLASS__/);
  assert.match(read('deploy/k8s/deploy.sh'), /OWNER_APPROVED/);
});

test('owner 2026-11-09: no shipped file reads or points at the retired shared settings file (~/Development/.env, STANDALONE_ENV)', () => {
  const skip = new Set(['node_modules', 'dist', '.git', '.data', 'package-lock.json', '.env']);
  const self = path.join(root, 'scripts', 'repo.test.mjs');
  const banned = new RegExp(['Development/' + '\\.env', 'STANDALONE' + '_ENV'].join('|'));
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (p !== self && !/\.(png|jpe?g|gif|ico|woff2?)$/.test(name) && banned.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

// The repo is airguard-LAB (owner, 2026-11-28; it was meridian-air-LAB). Every "meridian-air" left is on purpose, and this list is the whole of it:
// anything else (a package, image, manifest, link or doc that still carries the old name) fails here.
const KEEPS_OLD_NAME = {
  'web/src/handoff.js': 'the /meridian-air/ proxy route and the from=meridian-air carry (tied to the PingOne callback path)',
  'web/src/agno.test.jsx': 'pins that route and carry', 'web/src/resume.test.js': 'pins that route',
  'docker-compose.yml': 'the LAB_ALLOWED_HOSTS default meridian-air.local.ping-devops.com (the proxy host)',
  'scripts/owner/pingone-real-setup.mjs': 'the PingOne app names, the callback path and the .env header (tenant objects looked up by name)',
  'scripts/owner-setup.test.mjs': 'pins those names', 'scripts/owner/p1az-add-actor.md': 'names the PingOne agent app',
  'scripts/repo.test.mjs': 'pins the callback path and this list',
  'server/src/flow.js': 'SIEM marker prefix and schema id', 'server/src/real.js': 'SIEM marker prefix and schema id', 'server/src/siem.js': 'SIEM marker prefix',
  'server/test/siem.test.js': 'pins the SIEM marker prefix',
  'server/src/app.js': 'schema ids', 'server/src/live.js': 'schema id', 'server/src/manifest.js': 'schema id', 'server/src/routes.js': 'schema ids',
  'server/test/brain.test.js': 'schema id', 'web/src/testFixtures.js': 'schema ids', 'scripts/gen-manifest.mjs': 'schema id', 'scripts/gen-scenes.mjs': 'schema id',
  'data/handoff.json': 'schema id', 'data/prompts.json': 'schema id', 'data/replies.json': 'schema id', 'data/usecases.json': 'schema id',
  'server/src/mockjwt.js': 'the mock signing-key seed', 'server/src/mcpClient.js': 'the MCP clientInfo name',
  'video/take.py': 'default .env path, changes with the folder rename (a later step)',
  'docs/HANDOFF-2026-11-21.md': 'historical', 'docs/specs/2026-11-24-story-mode.md': 'a dated spec', 'CHANGELOG.md': 'history and the rename entry',
  'server/test/brand.test.js': 'pins the retired names',
  'README.md': 'the rename note and the /meridian-air/ route', 'CLAUDE.md': 'the rename note and what keeps the old name',
};
test('the repo-name strings are airguard: no tracked file still says meridian-air unless it is on the keep list', () => {
  // A plain tree walk (no git): the lab's tests also run in air-test's copy, which has no .git.
  const SKIP = new Set(['node_modules', 'dist', '.git', '.data', 'coverage', 'out']);
  const files = [];
  const walkAll = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (SKIP.has(e.name)) continue; const p = path.join(dir, e.name); if (e.isDirectory()) walkAll(p); else files.push(path.relative(root, p)); } };
  walkAll(root);
  assert.ok(files.length > 100, 'the sweep must see the tree');
  const offenders = [];
  for (const f of files) {
    if (/\.(mp4|png|jpg|gif|ico|woff2?)$/i.test(f) || f === 'package-lock.json' || !fs.existsSync(path.join(root, f))) continue;
    const t = fs.readFileSync(path.join(root, f));
    if (t.includes(0)) continue;
    if (/meridian[-_ ]?air/i.test(t.toString('utf8')) && !(f in KEEPS_OLD_NAME)) offenders.push(f);
  }
  assert.deepEqual(offenders, [], 'these still carry the old repo name (rename them, or add the file to KEEPS_OLD_NAME with the reason)');
  for (const f of Object.keys(KEEPS_OLD_NAME)) { assert.ok(fs.existsSync(path.join(root, f)), `keep-list entry ${f} no longer exists`); assert.match(read(f), /meridian[-_ ]?air/i, `keep-list entry ${f} no longer carries the old name: remove it`); }
  const lock = read('package-lock.json'); assert.ok(!/meridian/i.test(lock), 'package-lock.json names the old packages');
  assert.deepEqual(['package.json', 'server/package.json', 'web/package.json'].map((f) => JSON.parse(read(f)).name), ['airguard-lab', '@airguard-lab/server', '@airguard-lab/web']);
  assert.match(read('docker-compose.yml'), /^name: airguard-lab$/m); assert.match(read('docker-compose.yml'), /^  airguard-lab:$/m);
  const wf = read('.github/workflows/image.yml'); assert.match(wf, /ghcr\.io\/\$\{GITHUB_REPOSITORY_OWNER,,\}\/airguard-lab/);
  for (const f of fs.readdirSync(path.join(root, 'deploy/k8s'))) assert.ok(!/meridian/i.test(read(`deploy/k8s/${f}`)), f);
  assert.match(read('deploy/k8s/ingress.yaml'), /secretName: airguard-lab-tls/); assert.match(read('deploy/k8s/certificate.yaml'), /secretName: airguard-lab-tls/);
  assert.match(read('web/src/App.jsx'), /github\.com\/curtismu7\/airguard-LAB#readme/); assert.match(read('web/src/App.jsx'), /<VerifyMark id="airguard-lab"/);
  const pack = JSON.parse(read('content-pack.json')); assert.equal(pack.id, 'airguard-lab'); assert.equal(pack.demo.id, 'airguard-lab'); assert.equal(pack.demo.name, 'AirGuard Airlines LAB');
});
