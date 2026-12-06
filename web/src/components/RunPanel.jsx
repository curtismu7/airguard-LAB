import { NEEDS_LABELS, TRACK_LABELS, outcomeState, triggerText } from "../lib";
import { realTag } from "../chat";
import { InventedTag, Json, LiveTag, RealTag, Tag } from "./Bits";
import HopList from "./HopList";
import TokenView from "./TokenView";
import GatewayTrace from "../gateway-trace/GatewayTrace";
import RunObservability from "../run-observability/RunObservability";

// Rule 27: where this lab's own logs live and where they stream (the README says the same). The lab reads no product logs.
export const RUN_OBS_STREAMS = [
  { product: "AirGuard Airlines lab server (this lab)", lives: "the lab container's stdout: one timestamped line per decision (step, actor, result, run id; never a token)", streams: "the family log collector, then a SIEM, when the collector is set to watch this container (the lab does not ship them itself)" },
  { product: "PingOne, the Agent Gateway, PingOne Authorize, the Agent Registry", lives: "not read by this lab: Mock computes them, and Real shows only the answers the lab received", streams: "nothing to stream from here" },
];

// The honest refusal text for each answer the API can give instead of a run. The server's own detail is shown as it is.
const REFUSAL = {
  vertical_stub: ["Not built", "This vertical is a data stub: it has a name and no pack yet. Pick Banking, Healthcare or Retail to run."],
  live_not_configured: ["Real is not set up", "The app's .env does not have the Real settings yet. Switch to Mock, or fill .env from .env.example."],
  sign_in_required: ["Sign in first", "Real runs as you: sign in (pi.flow) and run again."],
  live_busy: ["Live is busy", "Two live runs are already in flight. Wait a moment and run again."],
  live_not_allowed: ["Live is refused", "Live mode is not allowed on this machine."],
  mock_signin_refused: ["Mock sign-in refused", "The mock sign-in guards did not hold."],
  workspace_full: ["Workspace full", "This workspace holds the most runs it keeps. Reset it to continue."],
  network: ["No answer from the server", "The server did not answer. Is it running?"],
};

export function Refusal({ result }) {
  const code = result.body?.error || `http_${result.status}`;
  const [head, fallback] = REFUSAL[code] || ["Refused", "The server refused this run."];
  const noAnswer = !result.status; // status 0 = the request never got an HTTP answer
  return (
    <div className="panel panel--inner" data-state={result.status === 501 || result.status === 503 ? "warn" : "bad"} role="alert" data-testid="refusal" data-code={code}>
      <h3 className="panel__sub">{head} <Tag state={result.status === 501 || result.status === 503 ? "warn" : "bad"}>{noAnswer ? "no HTTP answer" : `HTTP ${result.status}`}</Tag></h3>
      <p>{result.body?.detail || fallback}</p>
      {result.body?.live?.message && <p className="muted">{result.body.live.message}</p>}
    </div>
  );
}

function Inputs({ uc }) {
  const entries = Object.entries(uc.labInputs || {});
  return (
    <div className="inputs" data-testid="lab-inputs">
      <p className="field-label">What the lab feeds the engine {entries.length ? <InventedTag /> : null}</p>
      {entries.length === 0
        ? <p className="muted">Nothing special: the lab runs the catalog's evidence chain for the everyday read tool and the persona you pick below.</p>
        : <ul className="plain">{entries.map(([k, v]) => (v !== null && typeof v === "object"
          ? <li key={k}><code>{k}</code>: <InventedTag /><Json value={v} label={`${k} (lab-invented input)`} hot={["maxAmount", "amount"]} /></li>
          : <li key={k}><code>{k}</code>: <code>{JSON.stringify(v)}</code> <InventedTag /></li>))}</ul>}
    </div>
  );
}

// The steps a live run did not run, and why. Live reaches the identity provider only; nothing mock is mixed in.
function NotRun({ notRun }) {
  return (
    <div className="panel panel--inner" data-state="warn" data-testid="not-run">
      <h3 className="panel__sub">Not run in live mode ({notRun.steps.length} step{notRun.steps.length === 1 ? "" : "s"} of this use case)</h3>
      <p>{notRun.reason}</p>
      {notRun.steps.length > 0 && <ol className="plain">{notRun.steps.map((s, i) => <li key={`${s}-${i}`}><code>{s}</code></li>)}</ol>}
    </div>
  );
}

export function RunResult({ run }) {
  const guided = run.kind === "guided";
  const isLive = run.kind === "live";
  const isReal = run.kind === "real";
  return (
    <section className="result" aria-label="Run result" data-testid="result">
      <div className="result__head">
        <Tag state={outcomeState(run.outcome)} testId="outcome">{run.outcome}</Tag>
        {isReal
          ? <Tag state="ok" testId="real-note-tag" title="Every hop that ran called a real server: each step names which">{realTag(run)}</Tag>
          : isLive
          ? <Tag state="info" testId="live-note-tag" title="Only the identity provider was called; the rest of the use case was not run">live, identity provider only</Tag>
          : guided
          ? <Tag state="warn" testId="guided-note" title="The lab did not compute this">guided, not computed</Tag>
          : <Tag state={run.matchesExpected ? "ok" : "bad"} testId="matches">{run.matchesExpected ? "engine result matches the catalog label" : "engine result differs from the catalog label"}</Tag>}
        {run.labSimulated && <Tag state="warn">lab-simulated (source says needs-build)</Tag>}
        <Tag state="info">mode: {run.mode}</Tag>
        {isReal ? <RealTag /> : isLive ? <LiveTag /> : <Tag state="info">persona: {run.persona}</Tag>}
      </div>
      <p data-testid="narration">{run.narration}</p>
      {run.realGate && run.realGate.real === false && <p className="muted" data-testid="mock-in-real">Real mode, but this use case runs Mock: {run.realGate.reason}.</p>}
      {guided && <p className="muted" data-testid="guided-explain">Guided, not computed: the lab opened the page the product would open and shows the catalog's label ({run.expectedOutcome}). It did not run or verify that outcome.</p>}
      {run.live?.status === "needs-flag" && !isReal && <p className="muted" data-testid="live-note">{run.live.message}</p>}
      {isLive && <NotRun notRun={run.notRun} />}
      <HopList hops={run.hops} traceparent={run.traceparent} />
      {run.gatewayTrace?.length > 0 && <GatewayTrace exchanges={run.gatewayTrace} source={isReal ? "real" : "mock"} />}
      {/* Rule 27: what each layer decided for this run. `source` is the mode of what ran (a Real-mode use case can stay Mock), never the toggle. */}
      {run.runObservability && <div className="ro-host"><RunObservability record={run.runObservability} source={run.mode === "live" ? "real" : "mock"} streams={RUN_OBS_STREAMS} /></div>}
      <h3 className="panel__sub">Tokens</h3>
      <TokenView tokens={run.tokens} />
    </section>
  );
}

// The one line a screen reader hears when a run finishes.
const announce = (run) => `${run.useCase?.id || "Run"} finished: ${run.outcome}${run.kind === "real" ? ", real" : run.kind === "live" ? ", live, identity provider only" : run.kind === "guided" ? ", guided, not computed" : run.matchesExpected ? ", matches the catalog label" : ", differs from the catalog label"}.`;

export default function RunPanel({ uc, vertical, verticals, persona, setPersona, personas, onRun, running, result, mode }) {
  if (!uc) return <section className="panel" data-testid="run-empty"><h2 className="panel__title">Run a use case</h2><p className="muted">Pick a use case on the left. Then choose a vertical pack and a persona, and Run.</p></section>;
  const v = verticals.find((x) => x.id === vertical);
  const stub = v?.pack === "stub";
  return (
    <section className="panel" aria-label="Run a use case" data-testid="run-panel">
      <p className="muted" data-testid="run-track">{TRACK_LABELS[uc.track] || uc.track} / {uc.id}</p>
      {/* data-catalog: text about the product, from the catalog. A Real video take hides it, so only what the run showed is on screen. */}
      {/* A Real run of this scene is headed by what it did (the server names it); before one, the catalog's title. */}
      <h2 className="panel__title" data-testid="run-title" data-catalog="">{(result?.kind === "real" && result.useCase?.id === uc.id && result.useCase.title) || uc.title}</h2>
      {/* Real MA10 does not show the catalog's brokered AWS credential: its story (never, inject) is not shown beside it. */}
      {mode === "live" && uc.id === "MA10" ? (
        <p className="muted" data-catalog="" data-testid="run-catalog-note">The catalog describes a brokered AWS credential for this scene. A Real run shows only what its own steps record.</p>
      ) : (<>
        <p data-catalog="">{uc.buyerStory}</p>
        <details data-catalog="">
          <summary>What the product does (catalog text, from AI-DEMO2)</summary>
          <p>{uc.pingOneSolution}</p>
          <ul className="plain">{Object.entries(uc.productRoles || {}).map(([k, t]) => <li key={k}><strong>{NEEDS_LABELS[k] || k}:</strong> {t}</li>)}</ul>
        </details>
      </>)}
      <p className="muted" data-catalog="">Trigger in the product: <code>{triggerText(uc.trigger)}</code></p>
      <p className="muted" data-catalog="">Expected outcome (the catalog's label): <Tag state={outcomeState(uc.expectedOutcome)}>{uc.expectedOutcome}</Tag> {uc.tool && <>Tool in this vertical: <code>{uc.tool}</code></>}</p>
      {/* the catalog note ("It runs in mock; the live run ... does not exercise it") is false for a scene that runs Real (MA6 since 2026-12-05) */}
      {uc.live?.status === "needs-flag" && !(mode === "live" && uc.realGate?.real) && <p className="muted" data-testid="flag-note">{uc.live.message}</p>}
      {uc.live?.status === "needs-build" && <p className="muted">{uc.live.message}</p>}
      {mode !== "live" && <Inputs uc={uc} />}
      <div className="runbar">
        {mode === "live" && <p className="muted" data-testid="live-persona-note">{uc.realGate?.real ? "A Real run uses the person who signed in; the persona is not used." : "A live run reaches the identity provider only; the persona is not used."}</p>}
        {mode !== "live" && (
          <label className="field">Persona <InventedTag />
            <select value={persona} onChange={(e) => setPersona(e.target.value)} data-testid="persona">
              {personas.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        )}
        {/* aria-disabled, not disabled: a disabled button drops keyboard focus to the page body while the run is in flight. */}
        <button type="button" className="primary" onClick={running ? undefined : onRun} aria-disabled={running ? "true" : undefined} data-testid="run">{running ? "Running..." : mode ? `Run in ${mode}` : "Run"}</button>
      </div>
      {stub && <p className="muted" data-testid="stub-hint">The selected vertical ({v.label}) is a stub. Running it shows the server's honest "not built" answer.</p>}
      {/* The live region says the outcome only; the hop and token dump is not announced. */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="run-announce">{result?.ok ? announce(result.body.run) : ""}</p>
      {result && !result.ok && <Refusal result={result} />}
      {result?.ok && <RunResult run={result.body.run} />}
    </section>
  );
}
