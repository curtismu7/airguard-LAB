import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The recorded video (video/take.py) must use the SAME pop-up code, hold formulas and wording as the live Story. video/test_story_bridge.py checks that: the vendored
// overlay and hold modules become plain scripts, Normal speed equals the numbers take.py always produced, the wording comes from /api/captions, and take.py carries no copy.
const root = dirname(dirname(fileURLToPath(import.meta.url)));

test('video: take.py runs on the shared overlay, hold formulas and wording (video/test_story_bridge.py)', t => {
  const run = spawnSync('python3', ['video/test_story_bridge.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: a public take masks real hosts, ids and names on screen (video/test_onscreen_mask.py)', t => {
  const run = spawnSync('python3', ['video/test_onscreen_mask.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: the guarded take keeps only runs the lab survived (video/test_guarded_take.py)', t => {
  const run = spawnSync('python3', ['video/test_guarded_take.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: chapter marks are read from the scenes, in YouTube shape (video/test_chapters.py)', t => {
  const run = spawnSync('python3', ['video/test_chapters.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: the receipt slide lines are built from the run records, never invented (video/test_receipt.py)', t => {
  const run = spawnSync('python3', ['video/test_receipt.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: the three lengths, recipes and the duration check (video/test_lengths.py)', t => {
  const run = spawnSync('python3', ['video/test_lengths.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test('video: a Real take uses Real wording, labels itself by its own mode and checks each scene\'s claim against the run (video/test_real_take.py)', t => {
  const run = spawnSync('python3', ['video/test_real_take.py'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  if (run.error && (run.error).code === 'ENOENT') { t.skip('python3 is not available here'); return; }
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});
