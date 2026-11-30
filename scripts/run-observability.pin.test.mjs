// Rule 27: the vendored shared/run-observability files match web/src/run-observability/run-observability.sha256 byte for byte.
// They come from curtismu7/AI-DEMO-Standalone shared/run-observability: change them there, re-pin, re-vendor; never edit them here.
// This lab reads no logs, so it vendors the core only (no server/src/runObservabilityReaders.js); checkPin skips that pin line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPin } from './run-observability-checkPin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every vendored run-observability file matches its pin, and the core is present', () => {
  assert.deepEqual(checkPin(root), []);
});

test('this lab reads no logs: no readers file, so nothing here needs fetch, node:http or node:fs for observability', () => {
  assert.ok(!fs.existsSync(path.join(root, 'server/src/runObservabilityReaders.js')));
  const core = fs.readFileSync(path.join(root, 'server/src/runObservability.js'), 'utf8');
  assert.ok(!/^\s*import\s/m.test(core), 'the core has no imports');
  assert.ok(!/ElasticsearchReader|DockerLogReader|readersFromEnv|\bfetch\s*\(|node:http|node:fs/.test(core), 'the core names no reader, no network and no file access, not even in a comment');
});

test('this lab lists no reader in its own observability code, and the compose file mounts no Docker socket and passes no RUN_OBS setting', () => {
  const mine = fs.readFileSync(path.join(root, 'server/src/runObs.js'), 'utf8');
  assert.ok(!/runObservabilityReaders|readersFromEnv|\bfetch\s*\(|node:http|node:fs/.test(mine), 'runObs.js reads nothing');
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.ok(!/docker\.sock/.test(compose), 'no Docker socket mount');
  assert.ok(!/RUN_OBS_/.test(compose), 'no reader settings in the container');
  assert.ok(!/RUN_OBS_/.test(fs.readFileSync(path.join(root, '.env.example'), 'utf8')));
});

test('the pin fails when a vendored byte is edited, and when an unpinned file is added', () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'ro-pin-'));
  try {
    for (const rel of ['server/src/runObservability.js', 'scripts/run-observability-checkPin.mjs']) { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.copyFileSync(path.join(root, rel), path.join(tmp, rel)); }
    fs.cpSync(path.join(root, 'web/src/run-observability'), path.join(tmp, 'web/src/run-observability'), { recursive: true });
    assert.deepEqual(checkPin(tmp), []);
    fs.appendFileSync(path.join(tmp, 'server/src/runObservability.js'), '\n// edited');
    assert.ok(checkPin(tmp).length > 0, 'an edited byte is caught');
    fs.copyFileSync(path.join(root, 'server/src/runObservability.js'), path.join(tmp, 'server/src/runObservability.js'));
    fs.writeFileSync(path.join(tmp, 'web/src/run-observability/extra.js'), 'export {};');
    assert.ok(checkPin(tmp).length > 0, 'an unpinned file in the vendored folder is caught');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
