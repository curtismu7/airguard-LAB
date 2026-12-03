// A Real step says ok only after the thing it names answered. MA6: the CIBA request is not "sent, ok" when PingOne refused it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReal, realConfig } from '../src/real.js';
import { post, run, withServer } from './helpers.js';
import { DEMO_PASSWORD, SCOPE, AGENT_SCOPE, fullSettingsFor, startFakePingOne } from './fakePingone.js';
import { startFakeGateway } from './fakeGateway.js';
import { eventsOf } from '../src/runObs.js';


test('MA6 Real: a refused approval request writes no ok step and no hold', async () => {
  const p1 = await startFakePingOne(); p1.state.full = { signin: 'ok', exchange: 'ok' };
  const gw = await startFakeGateway({ behaviour: 'hold', isDelegated: (t) => p1.issued.delegated.has(t) });
  const envFile = path.join(os.tmpdir(), `ma-ciba-test-${process.pid}-${Date.now()}.env`);
  fs.writeFileSync(envFile, 'MA_CIBA_CLIENT_ID=fake-ciba-client\nMA_CIBA_CLIENT_SECRET=fake-ciba-pair\n', { mode: 0o600 });
  const was = process.env.MA_ENV_FILE; process.env.MA_ENV_FILE = envFile;
  const real = createReal({ config: realConfig(fullSettingsFor(gw.url, { MA_GATEWAY_SCOPE: SCOPE, MA_AGENT_SCOPE: AGENT_SCOPE }), { MA_LIVE_TEST_BASE: p1.base }), missing: [], wanted: true });
  try {
    await withServer(async (url) => {
      await post(url, '/api/mode', { source: 'real' }); await post(url, '/api/signin', { password: DEMO_PASSWORD });
      const r = await run(url, 'MA6', { vertical: 'airlines' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const ciba = r.body.run.hops.filter((h) => String(h.kind).startsWith('ciba'));
      assert.ok(ciba.length >= 1, `the approval was attempted: ${r.body.run.hops.map((h) => h.kind).join(' ')}`);
      assert.deepEqual(ciba.filter((h) => h.verdict === 'ok' || h.verdict === 'held'), [], 'nothing was accepted by PingOne');
      assert.match(JSON.stringify(ciba), /failed/);
    }, { env: { ALLOW_MOCK_SIGNIN: '1', MA_ENV_FILE: envFile }, real });
  } finally { await p1.close(); await gw.close(); fs.rmSync(envFile, { force: true }); if (was === undefined) delete process.env.MA_ENV_FILE; else process.env.MA_ENV_FILE = was; }
});
