// A fake Privilege MCP door with a hold policy, for MA6's privilege-hitl variant. It is not the gateway: it answers initialize,
// notifications/initialized and tools/call, records every request, and holds tools/call the way the live door did
// (hitl-mfa-lab-LAB recordings 2026-11-17 to 11-27): HTTP 403 with a JSON-RPC error whose data says pending_approval and carries an
// instruction id. Every held answer mints a NEW id, and an approval binds to the latest id: only a retry carrying that id runs.
// behaviour:
//   'approves' (the person approves after `approveAfter` held answers) | 'never' (always held) | 'rejects' (after the first hold, the retry is refused)
//   | 'no-hold' (the call runs at once) | 'key-refused' (401 on initialize) | 'html' (200 with a web page on tools/call) | 'tool-error' (approved, then the tool fails)
//   | 'holds-200' (like 'approves', but each hold is a 200 JSON-RPC result whose text says pending_approval) | 'echo-key' (403 whose error message repeats the bearer)
//   | 'bad-id-later' (the first hold has a good id, later holds an id that is not one)
import http from 'node:http';

export const DOOR_KEY = 'test-hitl-door-key-4444';
export const DOOR_SESSION = 'fake-door-session-0001';
export const POLICY_ID = 'lab-meridian-hitl-hold:1';

export async function startFakeHitlDoor({ behaviour = 'approves', approveAfter = 2 } = {}) {
  const seen = [];
  const state = { behaviour, approveAfter, minted: [], approved: null };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let rpc = null; try { rpc = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { rpc = null; }
      seen.push({ method: req.method, url: req.url, headers: req.headers, rpc });
      const send = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(obj ? JSON.stringify(obj) : ''); };
      const b = state.behaviour;
      if (req.method !== 'POST' || req.url !== '/lab-meridian-hitl/mcp' || !rpc) return send(404, { error: 'not_found' });
      if (b === 'key-refused' || req.headers.authorization !== `Bearer ${DOOR_KEY}`) return send(401, { error: 'invalid key' });
      if (rpc.method === 'initialize') return send(200, { jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-door', version: '0' } } }, { 'mcp-session-id': DOOR_SESSION });
      if (rpc.method === 'notifications/initialized') { res.writeHead(202); res.end(); return undefined; }
      if (rpc.method !== 'tools/call') return send(200, { jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: 'fake: unknown method' } });
      if (b === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><body>Sign in</body></html>'); return undefined; }
      const ran = () => send(200, { jsonrpc: '2.0', id: rpc.id, result: b === 'tool-error' ? { isError: true, content: [{ type: 'text', text: 'fake: booking not found' }] } : { content: [{ type: 'text', text: JSON.stringify({ ok: true, refunded: 4120, currency: 'USD' }) }] } });
      if (b === 'no-hold') return ran();
      if (b === 'echo-key') return send(403, { jsonrpc: '2.0', id: rpc.id, error: { code: -32600, message: `bad credentials: ${req.headers.authorization}` } });
      const carried = req.headers['x-procyon-approval-id'];
      if (carried && carried === state.approved) return ran();
      if (b === 'rejects' && state.minted.length >= 1) return send(403, { jsonrpc: '2.0', id: rpc.id, error: { code: -32600, message: 'request rejected by approver', data: { status: 'rejected', policy_ids: [POLICY_ID] } } });
      const id = b === 'bad-id-later' && state.minted.length >= 1 ? 'not an id' : `ins_fake${String(state.minted.length + 1).padStart(4, '0')}`;
      state.minted.push(id);
      if (b !== 'never' && b !== 'bad-id-later' && state.minted.length >= state.approveAfter) state.approved = id;   // the person approves the request they see: the latest one
      if (b === 'holds-200') return send(200, { jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: `status: pending_approval, request ${id}: a person must approve` }] } });
      return send(403, { jsonrpc: '2.0', id: rpc.id, error: { code: -32600, message: 'action requires human approval', data: { instruction_id: id, policy_ids: [POLICY_ID], reason: 'Refunds need a person', retry_header: 'X-Procyon-Approval-Id', status: 'pending_approval', expires_at: '2099-01-01T00:00:00Z' } } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { seen, state, url: `http://127.0.0.1:${port}/lab-meridian-hitl/mcp`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
