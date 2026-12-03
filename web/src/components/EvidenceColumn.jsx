import { Fragment } from "react";
import SequenceView from "../evidence/SequenceView";
import MovieReel from "../evidence/MovieReel";
import StepDetailPanel from "../evidence/StepDetailPanel";
import DiagramView from "./DiagramView";
import TokenView from "./TokenView";
import { DIAGRAMS, VIEWS, VIEW_LABEL } from "../quickConfig";
import { appsOf, handoffCarry, routeOf } from "../handoff";
import { SourceTag, Tag } from "./Bits";
import { notRunText, ranCount } from "../lib";
import { HANDOFF_WHY } from "../chat";
import { visible } from "../safeText";
import { GoDeeper } from "./HandoffCard";
import SiemEvidence from "./SiemEvidence";

// Why this run went the way it did: how the use case was chosen, then what the run did (chat.js reasoningOf). The chat shows only the reply.
function Why({ steps, testId }) {
  if (!steps?.length) return null;
  return (
    <div className="evwhy" data-testid={testId}>
      <p className="kicker">Why</p>
      <ol className="steps">{steps.map((s, i) => <li key={i}><span className="steps__n">Step {i + 1}</span> {visible(s)}</li>)}</ol>
    </div>
  );
}

// The hand-off summary the evidence column shows while a Hand off use case is selected and has not been previewed.
export function HandoffSummary({ uc, catalog, vertical, userId }) {
  const all = (catalog?.tracks || []).flatMap((t) => t.usecases);
  const n = (f) => all.filter((u) => f(routeOf(u).route)).length;
  const mine = appsOf(routeOf(uc));
  const same = all.filter((u) => routeOf(u).route === "Hand off" && appsOf(routeOf(u)).some((a) => mine.includes(a)));
  return (
    <section className="evsum" aria-label="Hand-off" data-testid="handoff-summary">
      <Why steps={HANDOFF_WHY(uc)} testId="handoff-why" />
      <ul className="card-grid evsum__cards">
        <li className="card card--ok"><h3>Runs here · {n((r) => r === "Here" || r === "Here + go deeper")}</h3><p className="muted">One agent; the mock engine decides.</p></li>
        <li className="card"><h3>Hands off · {n((r) => r === "Hand off")}</h3><p className="muted">Opens its own standalone app, same tab.</p></li>
        <li className="card card--neutral"><h3>Guides · {n((r) => r === "Guide")}</h3><p className="muted">Learning pages and scripts, no lab yet.</p></li>
      </ul>
      <div className="evsum__carry">
        <div>
          <p className="kicker">Carried in the link</p>
          <dl className="kv">
            {(handoffCarry(uc.id, vertical, userId) || []).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd className="mono">{v}</dd></Fragment>)}
          </dl>
        </div>
        <div>
          <p className="kicker">Never carried</p>
          <ul className="plain"><li>tokens</li><li>secrets or keys</li><li>cookies</li></ul>
        </div>
      </div>
      <p className="kicker">Everything this lab hands to {mine.map((a, i) => <Fragment key={a}>{i ? " or " : ""}<code>{a}</code></Fragment>)}</p>
      <ul className="evsum__list">{same.map((u) => <li key={u.id} data-current={u.id === uc.id ? "true" : undefined}><span className="mono">{u.id}</span> {u.title}</li>)}</ul>
      <p className="muted">Open goes in this tab; this chat is kept. This app does not check whether the other one is running (no outbound calls). If it does not load, start it from the Shelf.</p>
    </section>
  );
}

// `children`: the selected use case's panel (inputs, persona, Run and the raw result), at the bottom of the column (owner, 2026-11-09).
// 'Where each hop ran' (HopSources) was removed entirely (owner, 2026-11-21): the sequence/reel steps already carry their REAL/MOCK tags; a second per-hop list was noise.
export default function EvidenceColumn({ run, selHop, onSelect, config, onTab, onFull, vertical, resetSignal, lastRun, real = false, uc, catalog, userId, showHandoff, why, children }) {
  const hops = run?.hops || [];
  const tabs = VIEWS.filter((v) => DIAGRAMS.includes(v) || config.views.tokens === "embedded");
  const tab = tabs.includes(config.tab) && (config.tab === "tokens" || config.views[config.tab] === "embedded") ? config.tab : null;
  return (
    <section className="evcol" aria-label="Evidence" data-testid="evidence-column">
      <header className="evcol__head">
        <h2 className="evcol__title"><span className="step-num" aria-hidden="true">2</span>Evidence</h2>
        <span className="muted" data-testid="evidence-count">{run ? `${run.useCase?.id} · ${ranCount(hops)} hops${notRunText(hops)}${run.kind === "real" ? " · REAL" : run.mode === "mock" ? " · MOCK engine" : run.mode === "live" ? " · LIVE, identity provider only" : ""}` : "nothing run yet"}</span>
        <span className="spacer" />
        <button type="button" onClick={() => onFull("sequence")} data-testid="full-sequence" title="The sequence view on a page of its own">Full page</button>
      </header>
      {showHandoff ? <HandoffSummary uc={uc} catalog={catalog} vertical={vertical} userId={userId} /> : (
        <>
          {/* A Here + go deeper use case: the lab that covers this run in depth (moved out of the chat, owner 2026-11-09). */}
          {run && uc && run.useCase?.id === uc.id && <GoDeeper uc={uc} vertical={vertical} userId={userId} />}
          {/* MA11's Real SIEM evidence, when the run carries it (Real mode + the SIEM configured) */}
          {run && run.siem && <SiemEvidence siem={run.siem} />}
          {run && <div data-catalog=""><Why steps={why} testId="evidence-why" /></div>}
          {/* A segmented control, not a second tablist: the page's tabpanel is the agent area itself. Pressed = the view on show. */}
          <div className="evtabs seg" role="group" aria-label="Evidence view" data-testid="evidence-tabs">
            {tabs.map((v) => (
              <button key={v} type="button" aria-pressed={tab === v} aria-controls="evpanel" onClick={() => onTab(v)} data-testid={`evtab-${v}`}>{VIEW_LABEL[v]}</button>
            ))}
          </div>
          <div id="evpanel" role="region" aria-label={tab ? `${VIEW_LABEL[tab]} view` : "Evidence view"} className="evcol__panel" data-view={tab || "none"}>
            {!tab && <p className="muted" data-testid="no-view">No evidence view is embedded. Pick a tab, or turn one on in Quick Config.</p>}
            {tab === "sequence" && <SequenceView hops={hops} selected={selHop} onSelect={onSelect} />}
            {tab === "reel" && <MovieReel hops={hops} selected={selHop} onSelect={onSelect} />}
            {(tab === "sequence" || tab === "reel") && hops.length > 0 && selHop != null && <StepDetailPanel hops={hops} selected={selHop} onSelect={onSelect} onClose={() => onSelect(null)} />}
            {(tab === "sequence" || tab === "reel") && hops.length > 0 && selHop == null && <p className="muted">Click a step, an actor or a tool-call pill for its full detail.</p>}
            {tab === "topology" && <DiagramView vertical={vertical} resetSignal={resetSignal} lastRun={lastRun} real={real} />}
            {tab === "tokens" && (
              <div data-testid="evidence-tokens">
                <p className="muted">The tokens this run used, raw and decoded. {run?.kind === "real" ? <>Every one is a REAL token <Tag state="ok">REAL</Tag> from your PingOne environment, shown raw for teaching; they expire in minutes. Client secrets and your password are never sent to this page.</> : run?.mode === "live" ? "A live token is masked: the server never sends its raw value." : <>Every one is a MOCK token <Tag state="info">MOCK</Tag> issued by this lab and signed with a public mock key; showing it raw is the point (education).</>}</p>
                {run ? <TokenView tokens={run.tokens} /> : <p className="muted">Run a use case to see its tokens.</p>}
              </div>
            )}
          </div>
        </>
      )}
      {children}
    </section>
  );
}
