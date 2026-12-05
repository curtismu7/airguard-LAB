// Which use cases run Real (owner, 2026-11-10). A use case runs Real only when the tool it calls (resolved for the vertical) is served by the SE
// mcp-server itself, and when nothing in it needs a part this lab keeps simulated. Everything else stays Mock in Real mode, and its hops say why.
//
// SE_MCP_TOOLS: tool NAMES only, read once from AI-DEMO2's oauth-mcp source (src/tools/BankingToolRegistry.ts and
// src/tools/handlers/verticalTools.generated.ts at origin/main, 2026-11-10), limited to the tools the use cases here can call. Tools that need a service
// that is scaled to 0 on SE (api-resource-server, mcp-resource-server, agent-service) or a service not known to run there are NOT in the list; their
// reason is in TOOL_NEEDS. The gateway's own tools/list is checked at run time as well: a tool it does not list is never called.
import { isFlow, chainOf } from './flow.js';
import { toolFor } from './cast.js';
import { cibaConfigured } from './ciba.js';
import { registryConfigured } from './registry.js';
import { a2aConfigured } from './a2a.js';
import { siemConfigured } from './siem.js';
import { llmConfig } from './llm.js';
import { ma6Approval, ma6Readiness, hitlConfig, hitlConfigured } from './hitl.js';

export const SE_MCP_TOOLS = new Set([
  'get_my_accounts', 'get_account_balance', 'create_transfer', 'get_sensitive_account_details', 'get_branch_hours', 'request_fee_waiver',
  'redeem_miles', 'book_airline_flight', 'view_coverage', 'pay_bill', 'sensitive_patient_records', 'list_orders', 'checkout', 'sensitive_order_history',
  // The airlines vertical's own tool family, served by the same SE mcp-server (verticalTools.generated.ts): the Real
  // role remap (cast.js AIRLINES_REAL_TOOLS) points the airline scenes' roles at these, so MA1/2/3/7/8/11 run genuinely Real.
  'get_flight_status', 'get_airline_bookings', 'get_loyalty_status', 'check_seat_availability',
  'cancel_airline_reservation', 'pay_airline_fee', 'sensitive_airline_bookings', 'sensitive_passenger_record',
]);
export const TOOL_NEEDS = {
  get_portfolio_summary: 'the A2A agent-service, which is scaled to 0 on SE',
  show_mortgage: 'api-resource-server, which is scaled to 0 on SE',
  code_search: 'a code-search service that is not known to run on SE (UNVERIFIED)',
  get_weather: 'a tool server the SE mcp-server does not serve',
  brave_news_search: 'a tool server the SE mcp-server does not serve',
};
// Trusted-caller features: they need headers a caller must never send (forced actor, rate-limit toggle, TraT, tiers).
const TRUSTED_FEATURE = { UC13: 'the forced actor', UC18: 'the rate-limit toggle', UC21: 'the entitlement tiers' };
const A2A = /^a2a-|^verified-trust-issuance$/;
const PRIVILEGE_LANE = /^(privilege-gateway-leg|credential-swap|enterprise-managed-mode|id-jag-)/;
const APPROVAL = new Set(['ciba-poll', 'ciba-authorize', 'hitl-receipt']);

// { real: true, tool } or { real: false, reason } (fixed words; the reason names the part that keeps it Mock).
export function realGate(uc, cast, { cibaOk = cibaConfigured(), registryOk = registryConfigured(), a2aOk = a2aConfigured(), siemOk = siemConfigured(), guardedOk = llmConfig().guardedOk, ma6 = ma6Approval(), hitlOk = hitlConfigured(), hitlTool = hitlConfig().tool } = {}) {
  // MA7's Real path is the guarded model key (real.js, 2026-12-05). Without it MA7 stays Mock: a generic Real tool call under the "AI Guard blocks" title would claim a block nobody ran.
  if (uc.id === 'MA7' && !guardedOk) return { real: false, reason: "its AI Guard block needs the guarded Privilege model key (fill MA_LLM_KEY_GUARDED, with MA_LLM_URL, MA_LLM_MODEL and MA_LLM_KEY, in the lab's .env)" };
  // MA9 is the one guided scene with a Real path: the landscape query runs against the live SIEM
  // (MA_SIEM_*), the same stream MA11 reads. Other guided pages stay Mock (the lab shows, not computes).
  if (uc.id === 'MA9') return siemOk ? { real: true, tool: null } : { real: false, reason: "its landscape query needs the SIEM (fill the MA_SIEM_* settings in the lab's .env)" };
  if (!isFlow(uc)) return { real: false, reason: 'it is a guided page: the lab shows it and does not compute it' };
  const chain = chainOf(uc);
  if (uc.track === 'hitl' || chain.some((k) => APPROVAL.has(k))) {
    // MA6 is the one approval scene with a Real path: the CIBA backchannel + poll run against the owner's
    // CIBA app (MA_CIBA_*), the approval arrives on the registered authenticator (FIDO2 passkey), and the
    // mock phone UI mirrors it. Other approval scenes stay Mock. Gated by the CIBA settings' presence.
    // MA6 picks its approval with MA_MA6_APPROVAL (2026-12-05): lab-ciba and authorize need the CIBA app, privilege-hitl the Privilege door (hitl.js).
    if (uc.id === 'MA6') return ma6Readiness({ ma6, cibaOk, hitlOk, hitlTool });
    return { real: false, reason: 'its human approval (HITL, CIBA or elicitation) is simulated in this lab' };
  }
  if (Object.hasOwn(TRUSTED_FEATURE, uc.id)) return { real: false, reason: `${TRUSTED_FEATURE[uc.id]} is a trusted-caller feature, and this lab never sends trusted-caller headers` };
  if (/\btrat\b|transaction token/i.test(`${uc.title} ${uc.pingOneSolution}`)) return { real: false, reason: 'transaction tokens (TraT) are a trusted-caller feature, and this lab never sends trusted-caller headers' };
  if (chain.some((k) => A2A.test(k)) || uc.primaryTool === 'get_portfolio_summary') {
    // MA4 is the one A2A scene with a Real path: the partner agent is the owner's AWS AgentCore agent
    // through the Privilege gateway (MA_A2A_URL). Other A2A scenes stay Mock (the agent-service is scaled to 0).
    if (uc.id === 'MA4') return a2aOk ? { real: true, tool: 'request_rebooking' } : { real: false, reason: "the A2A hop needs the partner agent endpoint (fill MA_A2A_URL in the lab's .env)" };
    return { real: false, reason: 'agent-to-agent (A2A) multi-hop runs on the agent-service, which is scaled to 0 on SE' };
  }
  // The chain decides: the catalog's `needs` list names the products the scene's story touches (every AirGuard Airlines scene touches Privilege),
  // not the hops the engine runs; only a real Privilege-lane hop (credential-swap, id-jag, ...) keeps a use case Mock.
  // MA10 is the one exception (owner, 2026-11-25): its catalog chain has a Privilege-lane hop (credential-swap) the lab cannot show. In Real it makes a model call with a Privilege virtual key
  // (real.js, 2026-12-03); without the LLM route it falls back to the delegated-token MCP path, whose run backs no MA10 claim.
  if (chain.some((k) => PRIVILEGE_LANE.test(k)) && uc.id !== 'MA10') return { real: false, reason: 'the Privilege, PingFederate and ID-JAG lanes are not part of this Real path' };
  if (chain.includes('personal-agent-lookup')) {
    // MA5 is the one registry scene with a Real path: the badge is read live from the owner's Privilege
    // Agent Registry (the local console API; MA_REGISTRY_TENANT). Other personal-agent scenes stay Mock.
    if (uc.id === 'MA5') return registryOk ? { real: true, tool: 'get_loyalty_status' } : { real: false, reason: "the Agent Registry read needs the owner's local console (fill MA_REGISTRY_TENANT in the lab's .env)" };
    return { real: false, reason: 'the personal-agent lane is not part of this Real path' };
  }
  if (chain.some((k) => k.startsWith('sim-'))) return { real: false, reason: 'it stages an attack, which only the mock engine can stage' };
  if (uc.flag) return { real: false, reason: `it needs the AI-DEMO2 feature flag ${uc.flag}, which is not known to be on in SE` };
  if (!uc.primaryTool) return { real: false, reason: 'it calls no tool, so there is nothing for the SE MCP server to run' };
  // Real runs against the SE mcp-server, which serves the vertical's own tool names: resolve the role
  // remap even for a namespaced gateway tool (booking__book-seat -> the vertical's write tool).
  const tool = toolFor(cast, uc.primaryTool, { remap: true });
  if (Object.hasOwn(TOOL_NEEDS, tool)) return { real: false, reason: `its tool ${tool} needs ${TOOL_NEEDS[tool]}` };
  if (!SE_MCP_TOOLS.has(tool)) return { real: false, reason: `its tool ${tool} is not served by the SE mcp-server` };
  return { real: true, tool };
}

// The arguments the lab sends for each tool (lab-invented, labelled). Account ids come from get_my_accounts in the same session (the user's own).
export const NEEDS_ACCOUNTS = new Set(['get_account_balance', 'create_transfer', 'request_fee_waiver']);
export function toolArgs(tool, { vertical, accounts = [], amount }) {
  const a0 = accounts[0] ?? null; const a1 = accounts[1] ?? accounts[0] ?? null;
  const amt = Number.isFinite(amount) ? amount : 25;
  switch (tool) {
    case 'get_account_balance': return { account_id: a0 };
    case 'create_transfer': return { from_account_id: a0, to_account_id: a1, amount: amt, description: 'AirGuard Airlines — Privilege in One Demo (Real)' };
    case 'request_fee_waiver': return { account_id: a0, reason: 'Customer request' };
    case 'get_branch_hours': return { vertical };
    case 'pay_bill': case 'checkout': return { amount: amt };
    // The airlines family (the Real role remap): the lab's own argument values, labelled in the hop.
    // UA502 carries the SE gateway's catalogue fare ($346) — a catalogue flight must book at its fare, so
    // amount is the fare, not the caller's number (the gateway's backstop denies unknown flights / wrong fares).
    case 'get_flight_status': return { flight_number: 'UA502' };
    case 'book_airline_flight': return { flight_number: 'UA502', origin: 'SFO', destination: 'ORD', amount: 346, passengers: 1 };
    case 'sensitive_airline_bookings': return {};
    // MA6's Real refund: the gateway's catalogue has no refund tool, so the story's refund is realized
    // by cancelling the $4,120 booking (the CIBA obligation trips at this value).
    case 'cancel_airline_reservation': return { booking_id: 'BK-90412', reason: 'Customer refund request — AirGuard Airlines Privilege in One Demo (Real)' };
    default: return {};
  }
}
