import React, { useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import StoryToggle, { storyKey, readView } from "./story/StoryToggle.jsx";

// Story mode is loaded only when the viewer switches it on, so the page in Demo mode does not pay for it.
const StoryRoot = lazy(() => import("./StoryRoot.jsx"));
export const STORY_PREFIX = "ma";

// If the Story chunk cannot load (the lab was rebuilt, a stale file name, the network) the top bar must survive: Demo mode is never taken down by Story.
class StoryBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="story-bar" role="alert" data-testid="story-error">
        <span className="story-msg">Story could not load. Reload the page and try again.</span>
        <button type="button" onClick={this.props.onExit}>Exit</button>
      </div>
    );
  }
}

import UseCasePicker from "./components/UseCasePicker";
import RunPanel from "./components/RunPanel";
import DiagramView from "./components/DiagramView";
import ExtraPage from "./components/ExtraPage";
import RunHistory from "./components/RunHistory";
import TalkTrack from "./components/TalkTrack";
import AgentColumn, { statusOf } from "./components/AgentColumn";
import EvidenceColumn from "./components/EvidenceColumn";
import FullPageEvidence from "./components/FullPageEvidence";
import QuickConfig from "./components/QuickConfig";
import Rail from "./rail/Rail";
import SetupSidebar, { VerticalSelect } from "./components/SetupSidebar";
import { getJson, postJson, resetWorkspace } from "./api";
import { EXTRAS, HOSTED_REAL_NOTE, newTraceparent } from "./lib";
import { matchPrompt, reasoningOf } from "./chat";
import { isHandoff } from "./handoff";
import { chooseTab, cleanConfig, loadConfig, saveConfig, setView } from "./quickConfig";
import { workspaceId } from "./workspace";
import { loadResume, saveResume, takeReturn } from "./resume";
import ShelfLink from "./components/ShelfLink.jsx";
import VerifyMark from "./components/VerifyMark.jsx";
import SignInDialog from "./components/SignInDialog";
import ControlPlaneRail from "./components/ControlPlaneRail";
import PrivilegeConsole from "./components/PrivilegeConsole";
import TopMenu from "./top-menu/TopMenu.jsx";
import TalkTrackDialog from "./talk-track/TalkTrackDialog.jsx";
import "./top-menu/top-menu.css";
import "./layout.css";
import "./story/story.css";
import ModeModal from "./mode-modal/ModeModal.jsx";

// The nav holds the agent's own areas only. An extra page joins the "More" menu beside it when a run of a use case that opens it succeeds, and
// Reset removes it (one menu, so the shell bar stays one row however many extra pages are open).
export const BASE_NAV = [
  { id: "chat", label: "Chat" },
  { id: "agent", label: "Agent detail" },
  { id: "runs", label: "Run history" },
  { id: "diagram", label: "Diagram" },
  { id: "talk", label: "Talk track" },
  { id: "console", label: "Privilege Console" },
];
// The Chat tab: the conversation only, none of the detail chrome. The Agent detail tab is the original page, unchanged.
const EXTRA_PREFIX = "page-";
// Full-page evidence views of the agent area (#sequence, #reel): the nav keeps Agent selected.
export const FULL_PAGES = ["sequence", "reel"];
// The Real-or-mock modal's lines. The modal shows nothing before the server has said which mode this is (mode={null} until /api/mode and /api/info
// answer, and if /api/mode never does). Hosted is Mock only and has its own Mock line; Real has a line per level.
export const MODE_LINES = {
  mock: "Simulated: a mock engine produces every token, hop and decision offline, and the tokens are labelled MOCK. Thresholds, personas and event staging are lab-invented; no tenant, gateway or identity provider is touched.",
  hosted: "Hosted and simulated: this is the hosted copy, mock only. No tenant, gateway, identity provider or model is reached, and Real is not available here; your runs are kept apart by a workspace id in this browser tab.",
  realFull: "You sign in for real, and a run gets the agent's token and two token exchanges from your PingOne and calls the SE Agent Gateway, for the use cases the SE server serves; MA4, MA5, MA6, MA9 and MA11 also reach the partner agent, the Agent Registry, the CIBA app or the SIEM when their settings are filled. The rest run Mock and say why, every hop says REAL, MOCK or NOT RUN, and any other human approval is simulated.",
  realIdp: "A run makes two real calls to your PingOne (discovery and a client-credentials token, shown masked): identity provider only. The rest of the use case is not run.",
};
const PRESENTER_TALK = { agent: ["say-first", "tracks", "delegation", "live"], runs: ["honesty"], diagram: ["delegation", "obligations", "attacks"], talk: [], extra: ["obligations", "honesty"] };
const THEME_KEY = "cal.theme";
const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];

const savedTheme = () => { try { const t = window.localStorage.getItem(THEME_KEY); return THEMES.some(([id]) => id === t) ? t : "auto"; } catch { return "auto"; } };
const applyTheme = (t) => { const root = document.documentElement; if (t === "light" || t === "dark") root.setAttribute("data-theme", t); else root.removeAttribute("data-theme"); };
const viewFromHash = () => window.location.hash.replace("#", "") || "chat";
const resultKey = (id, vertical, persona, mode) => `${id}|${vertical}|${persona}|${mode}`;
// The hop the evidence opens on after a run: the one that decided or stopped it, else none (the visitor clicks).
const focusHop = (run) => (run?.hops || []).find((h) => h.decision || (h.verdict && h.verdict !== "ok" && h.verdict !== "skip"))?.n ?? null;

export default function App() {
  // Drag a divider to resize the setup panel or the control-plane rail; the widths persist.
  const onAgnoHandleDown = useCallback((e) => {
    e.preventDefault();
    const grid = e.target.closest(".agno");
    if (!grid) return;
    const side = e.target.dataset.side;
    const rect = grid.getBoundingClientRect();
    const move = (ev) => {
      ev.preventDefault();
      if (side === "setup") {
        const w = Math.min(Math.max(ev.clientX - rect.left, 200), rect.width * 0.4);
        grid.style.setProperty("--setup-w", `${w}px`);
      } else {
        const w = Math.min(Math.max(rect.right - ev.clientX, 180), rect.width * 0.35);
        grid.style.setProperty("--cp-w", `${w}px`);
      }
    };
    const up = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      try {
        const cs = getComputedStyle(grid);
        localStorage.setItem("ma.cols", JSON.stringify({
          setup: parseFloat(cs.getPropertyValue("--setup-w")) || undefined,
          cp: parseFloat(cs.getPropertyValue("--cp-w")) || undefined,
        }));
      } catch { /* none */ }
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }, []);
  // Resume (sessionStorage per workspace, ids and shown text only; see resume.js), read once before the first render, and ONLY when the page
  // loads with a valid ?returned=<known app>&uc=<id> (Back from a hand-off). A plain load or reload starts fresh, as before.
  const [back] = useState(() => takeReturn());
  const [resumed] = useState(() => (back ? loadResume(workspaceId()) : null));
  const [info, setInfo] = useState(null);
  const [story, setStory] = useState(null);
  const [storyOn, setStoryOn] = useState(() => readView(STORY_PREFIX) === "story");
  const [toggleKey, setToggleKey] = useState(0);
  const [mode, setMode] = useState(null);
  const [liveReason, setLiveReason] = useState(null);
  const [modeMsg, setModeMsg] = useState("");
  const [modeFailed, setModeFailed] = useState(false);
  const [vertical, setVertical] = useState(resumed?.vertical || "airlines");
  const [persona, setPersona] = useState(resumed?.persona || "standard");
  const [catalog, setCatalog] = useState(null);
  const [prompts, setPrompts] = useState([]);
  const [selectedId, setSelectedId] = useState(resumed?.selectedId ?? null);
  const [results, setResults] = useState({});
  const [running, setRunning] = useState(false);
  const [opened, setOpened] = useState({});
  const [last, setLast] = useState(null);
  const [runCount, setRunCount] = useState(0);
  const [view, setView_] = useState(viewFromHash());
  const [theme, setThemeState] = useState(savedTheme);
  const [cfg, setCfg] = useState(() => loadConfig(workspaceId()));
  const [qcOpen, setQcOpen] = useState(false);
  const [turns, setTurns] = useState(resumed?.turns || []);
  const [selHop, setSelHop] = useState(null);
  const [several, setSeveral] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [resetSignal, setResetSignal] = useState(0);
  const [resetMsg, setResetMsg] = useState("");
  const [error, setError] = useState(null);
  // Full Real (owner, 2026-11-10): who is signed in for this workspace, the Sign in dialog, and the run that waits for the sign-in.
  const [signin, setSignin] = useState(null);
  const [signOpen, setSignOpen] = useState(false);
  const pendingRun = useRef(null);
  const runRef = useRef(null);
  const runSeq = useRef(0);
  const turnSeq = useRef(resumed?.turns.length || 0);
  useEffect(() => { saveResume(workspaceId(), { turns, selectedId, vertical, persona }); }, [turns, selectedId, vertical, persona]);
  // Back from a hand-off: the chat above is already restored and the address bar cleaned (takeReturn); select the use case and add a short
  // note, unless the last turn is already that same note.
  useEffect(() => {
    if (!back) return;
    setSelectedId(back.uc);
    const said = `Back from ${back.app} (${back.uc})`;
    setTurns((ts) => (ts.length && ts[ts.length - 1].status === "note" && ts[ts.length - 1].said === said ? ts : [...ts, { id: ++turnSeq.current, status: "note", said }]));
  }, [back]);

  const presenter = cfg.presenter;
  const [talkOpen, setTalkOpen] = useState(false);
  const setPresenter = useCallback((f) => setCfg((c) => ({ ...c, presenter: typeof f === "function" ? f(c.presenter) : f })), []);
  // The setup sidebar can be collapsed (chat and evidence get the room). Presenter mode hides it entirely; collapse is a lighter version of the same.
  useEffect(() => { saveConfig(workspaceId(), cfg); }, [cfg]);
  useEffect(() => { applyTheme(theme); }, [theme]);
  const setTheme = (t) => { setThemeState(t); try { window.localStorage.setItem(THEME_KEY, t); } catch { /* storage blocked */ } };

  // If the server does not answer, the mode stays unknown (the chip says so and the modal stays away); a mode it never told us is not claimed.
  const loadMode = useCallback(() => getJson("/api/mode").then((m) => { setMode(m.mode); setModeFailed(false); setLiveReason(m.live === "allowed" ? null : m.liveReason); }, () => setModeFailed(true)), []);
  useEffect(() => { getJson("/api/info").then(setInfo, (e) => setError(e.message)); loadMode(); }, [loadMode]);
  const realLevel = info?.real?.level ?? null;
  const loadSignin = useCallback(() => getJson("/api/signin").then(setSignin, () => setSignin(null)), []);
  useEffect(() => { if (realLevel === "full") loadSignin(); }, [realLevel, loadSignin]);
  // The llama.cpp brain: is it configured, and (only once the visitor has picked it) does the model answer. The plain call touches no model.
  const [brainInfo, setBrainInfo] = useState(null);
  useEffect(() => { getJson(`/api/brain${cfg.brain === "llama" ? "?check=1" : ""}`).then(setBrainInfo, () => setBrainInfo({ configured: false, available: false, message: "The server did not answer." })); }, [cfg.brain]);

  // The story (talk track, cast) comes from a full vertical; a stub has none, so the last good story stays.
  const verticalInfo = info?.verticals.find((v) => v.id === vertical);
  useEffect(() => {
    if (info && verticalInfo?.pack !== "full") return undefined;
    let live = true;
    getJson(`/api/story?vertical=${encodeURIComponent(vertical)}`).then((j) => { if (live) setStory(j); }, (e) => { if (live && e.status !== 501) setError(e.message); });
    return () => { live = false; };
  }, [vertical, info]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true; // a late catalog for a vertical the visitor has already left is dropped
    getJson(`/api/usecases?vertical=${encodeURIComponent(vertical)}`).then((j) => { if (live) setCatalog(j); }, (e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [vertical]);
  useEffect(() => {
    let live = true; // What to type for this vertical; a failure leaves the list empty (the catalog error already speaks for a dead server)
    setPrompts([]);
    getJson(`/api/prompts?vertical=${encodeURIComponent(vertical)}`).then((j) => { if (live) setPrompts(Array.isArray(j.prompts) ? j.prompts : []); }, () => {});
    return () => { live = false; };
  }, [vertical]);
  useEffect(() => {
    let live = true;
    getJson("/api/runs").then((j) => { if (live) setSessions((j.runs || []).slice(-6).reverse()); }, () => {});
    return () => { live = false; };
  }, [runCount]);
  useEffect(() => {
    const on = () => setView_(viewFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const on = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; // Cmd/Ctrl+P is the browser's print, not presenter mode
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "p" || e.key === "P") setPresenter((v) => !v);
      else if (e.key === "Escape") setPresenter(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [setPresenter]);

  const extras = Object.keys(opened).filter((k) => Object.hasOwn(EXTRAS, k));
  const extraNav = extras.map((k) => ({ id: `${EXTRA_PREFIX}${k}`, label: EXTRAS[k].label, extra: true }));
  const nav = [...BASE_NAV, ...extraNav];
  const page = FULL_PAGES.includes(view) ? view : null;
  const current = page ? "agent" : nav.some((n) => n.id === view) ? view : "chat"; // a hash for a page that is not open falls back to the chat
  const select = (id) => { setView_(id); try { window.history.replaceState(null, "", `#${id}`); } catch { /* ignore */ } };
  // Saved divider widths re-apply when the agent page mounts.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ma.cols") || "null");
      if (!saved) return;
      const el = document.querySelector(".agno");
      if (!el) return;
      if (saved.setup) el.style.setProperty("--setup-w", `${saved.setup}px`);
      if (saved.cp) el.style.setProperty("--cp-w", `${saved.cp}px`);
    } catch { /* none */ }
  }, [current, page, presenter]);

  const allUc = catalog?.tracks.flatMap((t) => t.usecases) || [];
  // A restored turn holds a use case id only; it gets the use case back from this vertical's catalog (another vertical's turn stays text only).
  const shownTurns = turns.map((t) => (t.restored && !t.uc && t.ucId && t.vertical === vertical ? { ...t, uc: allUc.find((u) => u.id === t.ucId) } : t));
  const uc = allUc.find((u) => u.id === selectedId) || null;
  const personas = info?.personas || ["standard", "premium"];
  const result = uc ? results[resultKey(uc.id, vertical, persona, mode)] : null;
  const evRun = result?.ok ? result.body.run : null;
  // The Why line above the evidence tabs: how the turn that made this run chose its use case, then what the run did (the chat shows the reply only).
  const evTurn = evRun ? [...turns].reverse().find((t) => t.result?.ok && t.result.body.run === evRun) : null;
  const why = evRun && uc ? reasoningOf(evTurn ? { ...evTurn, uc } : { uc, how: "picked" }, evRun) : null;
  const cast = story?.cast || {};
  const userId = persona === "premium" ? cast.castUser2 : cast.castUser;
  const verticals = info?.verticals || [];
  const stub = verticalInfo ? verticalInfo.pack !== "full" : false;

  // A use case whose lab inputs name a persona (UC21 needs premium) selects it, so the first Run gives the result the page shows and the README promises.
  const personaFor = (u) => { const needs = u?.labInputs?.persona; return needs && personas.includes(needs) ? needs : null; };
  const pick = (id) => {
    setSelectedId(id);
    setSelHop(null);
    const u = allUc.find((x) => x.id === id);
    const needs = personaFor(u);
    if (needs) setPersona(needs);
    // A hand-off picked from the list answers in the conversation, the same way a typed prompt does: the reasoning and the hand-off card.
    if (u && isHandoff(u)) { const tid = ++turnSeq.current; setTurns((ts) => [...ts, { id: tid, said: `${u.id} ${u.title} (picked from the list)`, uc: u, vertical, how: "picked", status: "handoff" }]); }
    // One column (phones, tablets): bring the answer into view, the hand-off reply for a hand-off, else the use case panel.
    setTimeout(() => {
      if (!window.matchMedia?.("(max-width: 900px)").matches) return;
      const target = u && isHandoff(u) ? [...document.querySelectorAll('[data-testid="turn"]')].pop() : runRef.current;
      target?.scrollIntoView?.({ block: "start" });
    }, 0);
  };

  const patchTurn = (id, patch) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  // One run of use case `u`. `turn` (optional) is the chat exchange it answers; `who` overrides the persona when the use case names one.
  const startRun = async (u, turn = null, who = persona) => {
    if (!u || running) return;
    const mine = ++runSeq.current;
    const key = resultKey(u.id, vertical, who, mode);
    const tid = turn ? ++turnSeq.current : null;
    if (turn) setTurns((ts) => [...ts, { id: tid, uc: u, vertical, status: "running", ...turn }]);
    setRunning(true);
    try { window.dispatchEvent(new CustomEvent("ma:run-start")); } catch { /* no window events */ }
    // A typed or chip turn tells the server what was said and which brain actually picked the use case ("llama" only when llama.cpp did;
    // a fallback is "scripted"). A picked or previewed run sends neither.
    const typed = turn && turn.how !== "picked" ? { said: String(turn.said).slice(0, 400), brain: turn.how === "llm" ? "llama" : "scripted" } : {};
    const res = await postJson(`/api/run/${encodeURIComponent(u.id)}`, { vertical, persona: who, ...typed }, { traceparent: newTraceparent() }).catch(() => ({ ok: false, status: 0, body: { error: "network", detail: "The server did not answer. Is it running?" } }));
    if (mine !== runSeq.current) return; // a Reset or a newer run took over
    setRunning(false);
    try { window.dispatchEvent(new CustomEvent("ma:run-end", { detail: { ok: res.status !== 0 } })); } catch { /* no window events */ }
    // Real runs as the person: no sign-in yet opens the Sign in dialog, and the run goes again once it succeeds.
    if (res.status === 401 && res.body?.error === "sign_in_required") { pendingRun.current = { u, turn: turn ? { said: turn.said, how: turn.how, source: turn.source } : null, who }; setSignOpen(true); }
    setResults((r) => ({ ...r, [key]: res }));
    setRunCount((n) => n + 1);
    if (tid) patchTurn(tid, { status: "done", result: res });
    if (res.ok) {
      setLast({ run: res.body.run, ucId: u.id });
      setSelHop(focusHop(res.body.run));
      if (res.body.run.kind !== "live" && Object.hasOwn(EXTRAS, u.opens)) setOpened((o) => ({ ...o, [u.opens]: { run: res.body.run, uc: u } }));
    }
  };
  const run = () => startRun(uc, { said: `Run ${uc?.id} (picked from the list)`, how: "picked" });

  // The brain picks one use case of this vertical's What to type list, and the engine runs it. Scripted matches the words here. llama.cpp asks the
  // server, which returns only an id from that list (or a reason); when it cannot answer, Routing decides: Fallback uses Scripted and says so,
  // LLM only says so and runs nothing. Neither brain ever writes the answer.
  const [picking, setPicking] = useState(false);
  const busy = running || picking;
  // A pick in flight is dropped when the chat is reset, a new chat starts or the vertical changes: its answer belongs to the old context.
  const pickSeq = useRef(0);
  const dropPick = () => { pickSeq.current += 1; setPicking(false); };
  useEffect(() => { dropPick(); }, [vertical]);
  const answer = (said, source, m, brainNote) => {
    const u = m ? allUc.find((x) => x.id === m.uc) : null;
    if (!u) { const id = ++turnSeq.current; setTurns((ts) => [...ts, { id, said, status: "nomatch", source, brainNote }]); return; }
    const who = personaFor(u) || persona;
    setSelectedId(u.id); setSelHop(null); setPersona(who);
    if (isHandoff(u)) { const id = ++turnSeq.current; setTurns((ts) => [...ts, { id, said, uc: u, vertical, how: m.how, status: "handoff", source, brainNote }]); return; }
    startRun(u, { said, how: m.how, source, brainNote }, who);
  };
  const say = async (text, source) => {
    if (busy) return;
    const said = String(text).slice(0, 400);
    if (stub) return answer(said, source, null);
    if (cfg.brain !== "llama") return answer(said, source, matchPrompt(said, prompts));
    const mine = ++pickSeq.current;
    setPicking(true);
    const res = await postJson("/api/brain/pick", { vertical, text: said }).catch(() => ({ ok: false, body: {} }));
    if (mine !== pickSeq.current) return; // a Reset, a new chat or another vertical took over
    setPicking(false);
    const b = res.ok ? res.body : { ok: false, message: res.body?.message || "The server did not answer." };
    if (b.ok && b.uc && prompts.some((p) => p.uc === b.uc)) return answer(said, source, { uc: b.uc, how: "llm" });
    if (b.ok) return answer(said, source, null, "llama.cpp found no use case on this list for those words.");
    const why = `llama.cpp brain unavailable: ${b.message || "no reason given"}`;
    if (cfg.routing === "llm-only") return answer(said, source, null, `${why} Routing is LLM only, so nothing ran.`);
    const m = matchPrompt(said, prompts);
    return answer(said, source, m, `${why} Used the Scripted brain instead.`);
  };
  const preview = (turn) => { setSelectedId(turn.uc.id); startRun(turn.uc, { said: `Preview ${turn.uc.id} here (mock engine)`, how: "picked", preview: true }); };
  const onHop = (turn, n) => {
    if (turn?.uc && turn.uc.id !== selectedId) setSelectedId(turn.uc.id);
    setSelHop(n ?? (turn?.result?.ok ? focusHop(turn.result.body.run) : null)); // See evidence (no hop): the run's own focus hop
    if (!["sequence", "reel"].includes(cfg.tab) || cfg.views[cfg.tab] !== "embedded") setCfg((c) => chooseTab(c, "sequence"));
    setQcOpen(false);
  };

  // The Mock | Live toggle. The server decides: when it says Real is refused (not configured, switched off, a guard) the Real button is disabled and its
  // tooltip is the server's how-to; a refused switch stays Mock and says why, in the server's own words.
  // The hosted build is mock only: its Real button is disabled with a note, and Real never asks the server there.
  const hostedOnly = info?.hosted === true;
  const chooseMode = async (m) => {
    if (m === mode || (m === "live" && hostedOnly)) return;
    const res = await postJson("/api/mode", { source: m === "live" ? "real" : "mock" }).catch(() => ({ ok: false, status: 0, body: { detail: "The server did not answer." } }));
    if (res.ok) {
      setMode(res.body.source === "real" ? "live" : "mock");
      setModeMsg(res.body.source !== "real" ? "Mock selected." : realLevel === "full"
        ? "Real selected. Sign in (pi.flow), then a run calls PingOne (agent token, token exchange) and the Agent Gateway for the use cases SE serves; the others run Mock and say why."
        : "Real selected, identity provider only. A run makes two real calls to your PingOne environment (its discovery document and the worker client's token) and runs nothing else.");
      if (res.body.source === "real" && realLevel === "full") loadSignin();
    }
    else setModeMsg(`${m === "live" ? "Real" : "That mode"} was refused (HTTP ${res.status || "none"}): ${res.body?.message || res.body?.detail || "no reason given"}`);
    loadMode();
  };

  // Reset: the server clears this workspace's mode and runs; results, the chat, extra pages and the diagram go back to the start.
  const reset = useCallback(async () => {
    runSeq.current += 1;
    dropPick();
    setRunning(false);
    const ok = await resetWorkspace().catch(() => false);
    setResults({}); setOpened({}); setLast(null); setTurns([]); setSelHop(null); setRunCount((n) => n + 1); setModeMsg("");
    setResetSignal((n) => n + 1);
    try { window.dispatchEvent(new CustomEvent("ma:reset")); } catch { /* no window events */ }
    if (viewFromHash().startsWith(EXTRA_PREFIX)) select("chat");
    await loadMode();
    if (realLevel === "full") loadSignin();
    setResetMsg(ok ? "Reset: your workspace's runs, results, the chat, extra pages and the diagram are back to the start." : "Reset failed on the server; the view was cleared anyway.");
  }, [loadMode, loadSignin, realLevel]);

  // Story: the toggle hands the view over; Exit in the Story bar goes back to Demo, remembers it, and drops ?story=1 from the address so a reload stays in Demo.
  const onStoryView = useCallback((on) => setStoryOn(on), []);
  const leaveStory = useCallback(() => {
    try { window.localStorage.setItem(storyKey(STORY_PREFIX), "demo"); } catch { /* not remembered */ }
    try { const u = new URL(window.location.href); if (u.searchParams.has("story")) { u.searchParams.delete("story"); window.history.replaceState(null, "", u); } } catch { /* no address to tidy */ }
    setStoryOn(false);
    setToggleKey((k) => k + 1);
  }, []);

  const signedIn = Boolean(signin?.signedIn);
  const afterSignIn = (body) => {
    setSignOpen(false);
    setSignin((s) => ({ ...(s || {}), signedIn: true, user: body.user }));
    setModeMsg(`Signed in with PingOne (pi.flow) as ${body.user?.name || "the demo user"}.`);
    const p = pendingRun.current; pendingRun.current = null;
    if (p?.u) startRun(p.u, p.turn, p.who);
  };
  const signOut = async () => { await postJson("/api/signout", {}).catch(() => null); pendingRun.current = null; loadSignin(); setModeMsg("Signed out."); };
  const realTitle = info?.real?.label || "Real";

  const onKeyNav = (e, i) => {
    const fwd = e.key === "ArrowDown" || e.key === "ArrowRight";
    if (!fwd && e.key !== "ArrowUp" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = BASE_NAV[(i + (fwd ? 1 : BASE_NAV.length - 1)) % BASE_NAV.length];
    select(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  // The hosted build (mock only) has its own Mock line: it says hosted and simulated whatever the mode chip shows.
  const hosted = info?.hosted === true && typeof info.hostedBanner === "string";
  const modeLines = { mock: hosted ? MODE_LINES.hosted : MODE_LINES.mock, real: realLevel === "full" ? MODE_LINES.realFull : MODE_LINES.realIdp };
  const extraKey = current.startsWith(EXTRA_PREFIX) ? current.slice(EXTRA_PREFIX.length) : null;
  const sayIds = PRESENTER_TALK[extraKey ? "extra" : current] || [];
  const verticalLabel = verticalInfo?.label || vertical;
  const verticalSelect = <VerticalSelect vertical={vertical} verticals={verticals} onChange={setVertical} />;
  const lastTurn = shownTurns[shownTurns.length - 1];
  const showHandoff = Boolean(uc && isHandoff(uc) && !evRun);
  return (
    <div className="app" data-presenter={presenter ? "true" : undefined} data-text={cfg.text}>
      <button type="button" className="skip" onClick={() => document.getElementById("main")?.focus()} data-testid="skip">Skip to the main content</button>
      <header className="shell-bar">
        <div className="shell-brand">
          <span className="shell-logo" aria-hidden="true">P</span>
          <h1 className="shell-name">Meridian Air — Privilege in One Demo</h1>
          <span className="shell-badge" data-testid="mode-badge">{mode === "live" ? "Real" : mode === "mock" ? "Mock" : "Mode ?"}</span>
        </div>
        {!presenter && (
          <nav className="shell-nav" aria-label="Agent areas">
            <div role="tablist" aria-orientation="horizontal" className="shell-nav__list" data-testid="nav">
              {BASE_NAV.map((n, i) => (
                <button key={n.id} id={`tab-${n.id}`} role="tab" type="button" aria-selected={current === n.id} aria-controls={current === n.id ? `panel-${n.id}` : undefined} tabIndex={current === n.id || (extraKey && i === 0) ? 0 : -1}
                  onClick={() => select(n.id)} onKeyDown={(e) => onKeyNav(e, i)} data-testid={`nav-${n.id}`}>{n.label}</button>
              ))}
            </div>
            {extraNav.length > 0 && (
              <label className="shell-more">
                <span className="sr-only">More pages</span>
                <select id="tab-more" value={extraKey ? current : ""} onChange={(e) => { if (e.target.value) select(e.target.value); }} aria-controls={extraKey ? `panel-${current}` : undefined} data-current={extraKey ? "true" : undefined} data-testid="nav-more">
                  <option value="">More ({extraNav.length})</option>
                  {extraNav.map((n) => <option key={n.id} value={n.id} data-testid={`nav-${n.id}`}>{n.label}</option>)}
                </select>
              </label>
            )}
          </nav>
        )}
        <div className="shell-right">
          <TopMenu
            mode={{ value: mode === "live" ? "real" : "mock", onChange: (m) => chooseMode(m === "real" ? "live" : "mock"), realAvailable: hostedOnly ? false : Boolean(liveReason) && mode !== "live" ? false : null, realHint: liveReason || (hostedOnly ? HOSTED_REAL_NOTE : realTitle) }}
            theme={{ value: theme, onChange: setTheme }}
            present={{ active: presenter, onToggle: () => setPresenter((v) => !v), label: "Presenter (P)" }}
            talkTrack={{ active: talkOpen, onToggle: () => setTalkOpen((v) => !v) }}
            help={{ href: "https://github.com/curtismu7/meridian-air-LAB#readme" }}
            version={info?.version || null}
            onReset={reset}
            showSignIn={mode === "live" && realLevel === "full"}
            signedIn={{ subject: signedIn ? (signin?.user?.name || "demo user") : null, onSignIn: () => setSignOpen(true), onSignOut: signOut }}
            extra={<><button type="button" aria-expanded={qcOpen} aria-controls={qcOpen && current === "agent" && !page ? "quick-config" : undefined} onClick={() => { setQcOpen((v) => !v); if (page || current !== "agent") select("agent"); }} data-testid="qc-open">Quick Config</button><StoryToggle key={toggleKey} prefix={STORY_PREFIX} onChange={onStoryView} /></>}          >
            <ShelfLink url={info?.shelfUrl} headers={() => ({ "x-workspace": workspaceId() })} />
            <VerifyMark id="meridian-air-lab" headers={() => ({ "x-workspace": workspaceId() })} />
          </TopMenu>
          {storyOn ? <StoryBoundary onExit={leaveStory}><Suspense fallback={null}><StoryRoot mode={mode === "live" ? "real" : "mock"} ready={Boolean(mode)} onExit={leaveStory} prefix={STORY_PREFIX} /></Suspense></StoryBoundary> : null}
          {hostedOnly && <span className="seg__note" id="real-hosted-note" data-testid="real-hosted-note">{HOSTED_REAL_NOTE}</span>}
          {/* rule 19: the Real option in the shared TopMenu carries data-testid="mode-real" itself; no alias needed. */}
        </div>
      </header>
      <div className="statusline">
        <span className="chip" data-testid="mode">Mode: {mode || (modeFailed ? "unknown" : "...")}{mode === "live" ? (realLevel === "full" ? " (real: sign-in, token exchange, Agent Gateway)" : " (real calls, identity provider only)") : mode === "mock" ? " (engine, offline)" : modeFailed ? " (server did not answer)" : ""}</span>
        <span className="chip" data-testid="workspace">Workspace: {workspaceId()}</span>
        {modeMsg && <p className="notice" role="status" data-testid="mode-msg">{modeMsg}</p>}
      </div>
      <p className="sr-only" role="status" aria-live="polite">{resetMsg}</p>
      <main className="content" id="main" tabIndex={-1}>
        <div id={`panel-${current}`} role="tabpanel" aria-labelledby={extraKey ? "tab-more" : `tab-${current}`}>
          {error && <p className="app-error" role="alert">Could not load the lab ({error}). Is the server running?</p>}
          {presenter && story && sayIds.length > 0 && (
            <aside className="say" data-testid="presenter-say" aria-label="Talk track">
              {story.talkTrack.filter((t) => sayIds.includes(t.id)).map((t) => <p key={t.id}><strong>{t.title}.</strong> {t.say}</p>)}
            </aside>
          )}
          {current === "chat" && (
            <div className="chatpage" data-testid="chat-page">
              <AgentColumn agent={cast.castAgent} brand={cast.castBrand} userId={userId} vertical={vertical} verticalLabel={verticalLabel} stub={stub} prompts={prompts} turns={shownTurns}
                status={busy ? "running" : statusOf(lastTurn)} onSay={say} onHop={(t, n) => { onHop(t, n); select("agent"); }} onPreview={(t) => { preview(t); select("agent"); }} running={busy} />
            </div>
          )}
          {current === "agent" && page && (
            <FullPageEvidence page={page} onPage={select} onBack={() => select("agent")} catalog={catalog} selectedId={selectedId} failed={!catalog && !!error}
              onPickRun={(id) => { pick(id); const u = allUc.find((x) => x.id === id); startRun(u, null, personaFor(u) || persona); }}
              run={evRun} running={running} selHop={selHop} onSelect={setSelHop} verticalSelect={verticalSelect} />
          )}
          {current === "agent" && !page && (
            <div className="agno" data-several={several ? "true" : undefined}>
              {!presenter && (
                <Rail storageKey="ma.setup" label="Setup panel" defaultCollapsed>
                  <SetupSidebar onNewChat={() => { dropPick(); setTurns([]); setSelHop(null); }} mode={mode} host={cast.castHost} several={several} setSeveral={setSeveral} agent={cast.castAgent}
                    vertical={vertical} verticals={verticals} onVertical={setVertical} sessions={sessions} onSession={pick}
                    brain={cfg.brain} brainInfo={brainInfo} onBrain={(b) => setCfg((c) => ({ ...c, brain: b }))}>
                    <UseCasePicker catalog={catalog} selectedId={selectedId} onPick={pick} failed={!catalog && !!error} keep={several ? isHandoff : null} />
                  </SetupSidebar>
                </Rail>
              )}
              {!presenter && (
                <div className="col-handle" role="separator" aria-orientation="vertical" aria-label="Resize setup panel" data-side="setup" onPointerDown={onAgnoHandleDown} />
              )}
              <div className="work">
                <AgentColumn agent={cast.castAgent} brand={cast.castBrand} userId={userId} vertical={vertical} verticalLabel={verticalLabel} stub={stub} prompts={prompts} turns={shownTurns}
                  status={busy ? "running" : statusOf(lastTurn)} onSay={say} onHop={onHop} onPreview={preview} running={busy} />
                {qcOpen ? (
                  <QuickConfig id="quick-config" mode={mode} liveReason={liveReason} realTitle={realTitle} hostedOnly={hostedOnly} onMode={chooseMode} config={cfg}
                    brainInfo={brainInfo} onBrain={(b) => setCfg((c) => ({ ...c, brain: b }))} onRouting={(r) => setCfg((c) => ({ ...c, routing: r }))}
                    onView={(v, s) => setCfg((c) => setView(c, v, s))} onText={(t) => setCfg((c) => ({ ...c, text: t }))} onPresenter={setPresenter}
                    onReset={() => setCfg(cleanConfig(null))} onClose={() => { setQcOpen(false); document.querySelector('[data-testid="qc-open"]')?.focus(); }} />
                ) : (
                  <EvidenceColumn run={evRun} selHop={selHop} onSelect={setSelHop} config={cfg} onTab={(v) => setCfg((c) => chooseTab(c, v))} onFull={select}
                    vertical={vertical} resetSignal={resetSignal} lastRun={last} uc={uc} catalog={catalog} userId={userId} showHandoff={showHandoff} why={why}>
                    {uc && (
                      <details className="ucpanel" open ref={runRef} data-testid="uc-panel">
                        <summary>Use case {uc.id}: inputs, persona, Run and the raw result</summary>
                        <RunPanel uc={uc} vertical={vertical} verticals={verticals} persona={persona} setPersona={setPersona} personas={personas} onRun={run} running={busy} result={result} mode={mode} />
                      </details>
                    )}
                  </EvidenceColumn>
                )}
              </div>
              {!presenter && <div className="col-handle" role="separator" aria-orientation="vertical" aria-label="Resize control-plane rail" data-side="cp" onPointerDown={onAgnoHandleDown} />}
              {!presenter && <ControlPlaneRail uc={uc} />}
            </div>
          )}
          {current === "runs" && <RunHistory refresh={runCount} />}
          {current === "diagram" && <DiagramView vertical={vertical} resetSignal={resetSignal} lastRun={last} />}
          {current === "talk" && (story ? <TalkTrack talk={story.talkTrack} /> : <p className="muted">{error ? "The talk track could not be loaded." : "Loading..."}</p>)}
          {current === "console" && <PrivilegeConsole catalog={catalog} selectedId={selectedId} onPickScene={(id) => { select("agent"); pick(id); const u = allUc.find((x) => x.id === id); if (u) startRun(u, null, personaFor(u) || persona); }} />}
          {extraKey && opened[extraKey] && <ExtraPage opens={extraKey} entry={opened[extraKey]} />}
        </div>
      </main>
      <SignInDialog isOpen={signOpen} username={signin?.username} onClose={() => { setSignOpen(false); pendingRun.current = null; }} onSignedIn={afterSignIn} />
      <TalkTrackDialog isOpen={talkOpen} onClose={() => setTalkOpen(false)} talk={story?.talkTrack ?? []} />
      <ModeModal mode={mode === null || (info === null && !error) ? null : mode === "live" ? "real" : "mock"} lines={modeLines} suppress={storyOn} storageKey="ma-mode" />
    </div>
  );
}

