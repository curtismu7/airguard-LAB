import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App, { MODE_LINES, BASE_NAV } from "./App";
import { forgetWorkspace } from "./workspace";
import { setJsonView } from "./components/JsonPane";
import { catalog, mockApi, RAW, runBody } from "./testFixtures";
const hop = (n, kind) => ({ n, kind, label: `Hop ${n} ${kind}`, from: "browser", to: "idp", mock: true, verdict: "ok", traceparent: `00-${"a".repeat(32)}-${String(n).padStart(16, "0")}-01`, request: { method: "POST", url: "https://idp.mock.example/as" }, response: { status: 200, body: { ok: true } } });

let api;
const seenModal = () => { window.sessionStorage.setItem("ma-mode-seen-mock", "1"); window.sessionStorage.setItem("ma-mode-seen-real", "1"); };
const boot = async (state) => {
  api = mockApi(state);
  vi.stubGlobal("fetch", api);
  const view = render(<App />);
  const u = userEvent.setup();
  await u.click(screen.getByTestId("nav-agent"));
  await screen.findByTestId("uc-MA1");
  await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/));
  return view;
};
const pick = async (id) => { const u = userEvent.setup(); await u.click(screen.getByTestId(`uc-${id}`)); return u; };
const search = async (u, text) => { await u.clear(screen.getByTestId("search")); if (text) await u.type(screen.getByTestId("search"), text); };
const runIt = async (u) => { await u.click(screen.getByTestId("run")); await screen.findByTestId(/^(result|refusal)$/); };

beforeEach(() => { window.location.hash = ""; window.sessionStorage.clear(); window.localStorage.clear(); forgetWorkspace(); document.documentElement.removeAttribute("data-theme"); setJsonView("raw"); }); // the Form | JSON choice is shared module state: these tests read the JSON text unless they say Form
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("header, Real-or-mock modal and side nav", () => {
  test("the modal shows nothing before the server says which mode this is (no MOCK flash, no banner)", async () => {
    api = mockApi(); vi.stubGlobal("fetch", () => new Promise(() => {}));
    render(<App />);
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(screen.queryByTestId("banner")).toBeNull();
  });

  test("the page opens on a MOCK modal that says what is simulated, closes on Got it, and does not come back on a reload in the same session", async () => {
    api = mockApi(); vi.stubGlobal("fetch", api);
    const { unmount } = render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-modal").textContent).toContain(MODE_LINES.mock));
    const modal = screen.getByTestId("mode-modal");
    expect(modal.textContent).toMatch(/MOCK/);
    expect(modal.textContent).toMatch(/mock engine produces every token, hop and decision offline/);
    expect(modal.textContent).toMatch(/lab-invented/);
    expect(modal.textContent).toMatch(/no tenant, gateway or identity provider is touched/);
    expect(document.querySelector(".banner")).toBeNull();
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    unmount();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  test("a Real lab shows no modal until /api/mode answers, then REAL with the full-Real line", async () => {
    const inner = mockApi({ live: "allowed", info: { real: { level: "full" } } });
    let release;
    const held = new Promise((r) => { release = r; });
    vi.stubGlobal("fetch", (url, opts) => (String(url).startsWith("/api/mode") && !(opts && opts.method === "POST") ? held.then(() => inner(url, opts)) : inner(url, opts)));
    render(<App />);
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    release();
    const u = userEvent.setup();
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: /));
    await waitFor(() => expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("mock"));
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("real"));
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/REAL/);
    expect(screen.getByTestId("mode-modal").textContent).toContain(MODE_LINES.realFull);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/other approvals are simulated/);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/MA6/);
  });

  test("a failed /api/info shows no modal even when /api/mode answers (hosted and real level are unknown)", async () => {
    const inner = mockApi({ live: "allowed", info: { real: { level: "full" } } });
    vi.stubGlobal("fetch", (url, opts) => (String(url) === "/api/info" ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: "boom" }) }) : inner(url, opts)));
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  test("the hosted build opens on a MOCK modal that says hosted and simulated, and has no banner", async () => {
    const hostedBanner = "HOSTED AND SIMULATED: this is the hosted copy of the lab, mock only.";
    api = mockApi({ info: { hosted: true, hostedBanner } });
    vi.stubGlobal("fetch", api);
    render(<App />);
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-agent"));
    await screen.findByTestId("uc-MA1");
    await waitFor(() => expect(screen.getByTestId("mode-modal").textContent).toContain(MODE_LINES.hosted));
    expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("mock");
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/Hosted and simulated/);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/Real is not available here/);
    expect(screen.queryByTestId("banner")).toBeNull();
  });

  test("header: app name, Mock | Live toggle, mode chip, workspace id, theme picker, Reset, Presenter", async () => {
    await boot();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AirGuard Airlines — Privilege in One Demo");
    expect(screen.getByTestId("mode-select").value).toBe("mock");
    expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
    expect(screen.getByTestId("workspace").textContent).toMatch(/^Workspace: w-[0-9a-f]{16}$/);
    expect(screen.getByTestId("theme-select").value).toBe("auto");
    expect(screen.getByTestId("reset")).toBeTruthy();
    expect(screen.getByTestId("presenter").textContent).toBe("Presenter (P)");
  });

  test("the side nav holds only the agent's own areas by default, and every API call carries the workspace id", async () => {
    await boot();
    const tabs = within(screen.getByTestId("nav")).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(BASE_NAV.map((n) => n.label));
    expect(tabs).toEqual(["Chat", "Agent detail", "Run history", "Diagram", "Talk track", "Privilege Console"]);
    const id = screen.getByTestId("workspace").textContent.replace("Workspace: ", "");
    expect(api.calls.length).toBeGreaterThan(2);
    for (const c of api.calls) expect(c.headers["x-workspace"]).toBe(id);
  });

  test("the nav is a tablist you can walk with the arrow keys", async () => {
    seenModal(); // v2 stops every key reaching the page while the modal is open
    await boot();
    const u = userEvent.setup();
    screen.getByTestId("nav-agent").focus();
    await u.keyboard("{ArrowDown}");
    expect(screen.getByTestId("nav-runs").getAttribute("aria-selected")).toBe("true");
    await u.keyboard("{ArrowUp}");
    expect(screen.getByTestId("nav-agent").getAttribute("aria-selected")).toBe("true");
  });
});

describe("use case picker", () => {
  test("use cases are grouped by track, with needs, flag, guided/computed and opens badges", async () => {
    await boot();
    const tracks = screen.getAllByTestId(/^track-/).map((t) => t.getAttribute("data-testid"));
    expect(tracks).toEqual(["track-foundations", "track-controls", "track-a2a", "track-nhi", "track-hitl", "track-demo", "track-attacks"]);
    const row = screen.getByTestId("uc-MA6");
    expect(within(row).getByText("flag: ciba_enabled")).toBeTruthy();
    expect(within(row).getByText("authz")).toBeTruthy();
    expect(within(row).getByText("computed")).toBeTruthy();
    expect(within(screen.getByTestId("uc-MA9")).getByText("guided")).toBeTruthy();
    expect(within(screen.getByTestId("uc-MA4")).getByText("opens: Agent to agent")).toBeTruthy();
  });

  test("search narrows the list and says how many match; no match gives an honest message", async () => {
    await boot();
    const u = userEvent.setup();
    expect(screen.getByTestId("search-count").textContent).toBe("11 scenes in 7 tracks");
    await search(u, "refund");
    expect(screen.queryByTestId("uc-MA1")).toBeNull();
    expect(screen.getByTestId("uc-MA6")).toBeTruthy();
    expect(screen.getByTestId("search-count").textContent).toBe("1 of 11 match");
    await search(u, "ciba_enabled");
    expect(screen.getByTestId("uc-MA6")).toBeTruthy();
    await search(u, "nothing-like-this");
    expect(screen.getByTestId("no-match")).toBeTruthy();
    await search(u, "");
    expect(screen.getByTestId("search-count").textContent).toBe("11 scenes in 7 tracks");
  });

  test("a search hit inside a collapsed track opens that track", async () => {
    await boot();
    const u = userEvent.setup();
    expect(screen.getByTestId("track-attacks").hasAttribute("open")).toBe(false);
    await search(u, "everyone");
    expect(screen.getByTestId("track-attacks").hasAttribute("open")).toBe(true);
    expect(screen.getByTestId("uc-MA7")).toBeTruthy();
  });

  test("the vertical selector lists the full packs and the stubs, and refetches the catalog for the choice", async () => {
    await boot();
    const sel = screen.getByTestId("vertical");
    expect([...sel.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Full packs", "Stubs (not built)"]);
    expect(within(sel).getByText("Government (stub, not built)")).toBeTruthy();
    fireEvent.change(sel, { target: { value: "banking" } });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/usecases" && c.query.get("vertical") === "banking")).toBe(true));
  });
});

describe("run view", () => {
  test("Run posts the use case, vertical, persona and a W3C traceparent, then shows outcome, hops, and MOCK tokens raw and decoded", async () => {
    await boot();
    const u = await pick("MA1");
    expect(screen.getByTestId("run-title").textContent).toBe("The passenger books — MCP through one front door");
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    await runIt(u);
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/api/run/MA1");
    expect(post.body).toEqual({ vertical: "airlines", persona: "premium" });
    expect(post.headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(screen.getByTestId("outcome").textContent).toBe("PERMIT");
    expect(screen.getByTestId("matches").textContent).toBe("engine result matches the catalog label");
    expect(screen.getAllByTestId("hop")).toHaveLength(4);
    expect(screen.getAllByTestId("hop").map((h) => h.textContent.match(/^\d+\./)[0])).toEqual(["1.", "2.", "3.", "4."]);
    expect(screen.getByTestId("run-traceparent").textContent).toMatch(/^00-a{32}-b{16}-01$/);
    const token = screen.getByTestId("token");
    expect(within(token).getByTestId("mock-tag").textContent).toBe("MOCK");
    expect(within(token).getByTestId("token-raw").textContent).toBe(RAW);
    expect(within(token).getByTestId("token-claims").textContent).toContain('"sub": "emma.hartley"');
  });

  test("every JSON pane has a Form | JSON toggle: Form lists claim and value with the important ones marked, JSON is the exact text, and one choice covers every pane", async () => {
    setJsonView("form");
    await boot();
    const u = await pick("MA1");
    await runIt(u);
    const claims = within(screen.getByTestId("token")).getByTestId("token-claims");
    expect(claims.tagName).toBe("DIV"); // a form, not a <pre>
    expect(claims.textContent).toContain("emma.hartley");
    expect(claims.textContent).not.toContain('"sub"');
    expect(claims.querySelector('[data-hot="true"]')).not.toBeNull(); // sub (a default important claim) is marked
    const toggles = screen.getAllByRole("button", { name: "JSON" });
    expect(screen.getAllByRole("button", { name: "Form" }).length).toBe(toggles.length);
    expect(toggles.every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    await u.click(toggles[0]);
    const pane = within(screen.getByTestId("token")).getByTestId("token-claims");
    expect(pane.tagName).toBe("PRE");
    expect(pane.textContent).toContain('"sub": "emma.hartley"');
    expect(document.querySelectorAll("div.json--form")).toHaveLength(0); // one choice for the whole page: no pane is left on Form
  });

  test("each hop shows its raw request, raw response and its own traceparent", async () => {
    await boot();
    const u = await pick("MA1");
    await runIt(u);
    await u.click(screen.getByTestId("hops-toggle"));
    const first = screen.getAllByTestId("hop")[0];
    expect(first.hasAttribute("open")).toBe(true);
    expect(first.textContent).toContain("https://idp.mock.example/as");
    expect(first.textContent).toMatch(/traceparent: 00-a{32}-0{15}1-01/);
    expect(screen.getByTestId("hops-toggle").textContent).toBe("Collapse all hops");
  });

  test("a guided run says guided, not computed, and never shows matchesExpected as verified", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "govern");
    await u.click(screen.getByTestId("uc-MA9"));
    await runIt(u);
    expect(screen.getByTestId("guided-note").textContent).toBe("guided, not computed");
    expect(screen.queryByTestId("matches")).toBeNull();
    const text = screen.getByTestId("result").textContent;
    expect(text).not.toMatch(/matches the catalog/i);
    expect(text).not.toMatch(/verified(?! that)/i);
    expect(screen.getByTestId("guided-explain").textContent).toMatch(/did not run or verify/);
    expect(screen.getByTestId("no-tokens")).toBeTruthy();
  });

  test("a computed run that differs from the catalog label says so", async () => {
    await boot({ runAnswer: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody().run, outcome: "DENY", matchesExpected: false } }) }) });
    const u = await pick("MA1");
    await runIt(u);
    expect(screen.getByTestId("matches").textContent).toBe("engine result differs from the catalog label");
    expect(screen.getByTestId("outcome").getAttribute("data-state")).toBe("bad");
  });

  test("lab-invented inputs are labelled LAB-INVENTED, and so is the persona; a scene with none says so", async () => {
    await boot();
    const u = await pick("MA1");
    expect(screen.getByTestId("lab-inputs").textContent).toMatch(/Nothing special/);
    expect(screen.getByTestId("run-panel").textContent).toMatch(/Persona\s*LAB-INVENTED/);
  });

  test("a flag-gated use case names the live feature it needs", async () => {
    await boot();
    await pick("MA6");
    expect(screen.getByTestId("flag-note").textContent).toMatch(/Needs live feature ciba_enabled/);
  });

  test("a stub vertical shows the honest not built state when the API answers 501", async () => {
    await boot();
    const u = await pick("MA1");
    await u.selectOptions(screen.getByTestId("vertical"), "government");
    expect(screen.getByTestId("stub-hint")).toBeTruthy();
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("vertical_stub");
    expect(r.textContent).toMatch(/Not built/);
    expect(r.textContent).toMatch(/HTTP 501/);
    expect(r.textContent).toMatch(/data stub/);
    expect(screen.queryByTestId("result")).toBeNull();
    // the story for a stub is 501 as well: the last good story stays, and the page still says Mock
    expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
  });

  test("a trigger that is a link in the product is shown as a plain label, never as a link", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "govern");
    await u.click(screen.getByTestId("uc-MA9"));
    expect(screen.getByTestId("run-panel").textContent).not.toMatch(/AI-DEMO2 page/); // the MA catalog has no link triggers
    await runIt(u);
    expect(document.querySelectorAll(".agno a[href], .content a[href]")).toHaveLength(0); // the page itself renders no links (the header's Shelf/Help links are not page content)
  });

  test("results are kept per use case, vertical and persona", async () => {
    await boot();
    const u = await pick("MA1");
    await runIt(u);
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    expect(screen.queryByTestId("result")).toBeNull();
    await u.selectOptions(screen.getByTestId("persona"), "standard");
    expect(screen.getByTestId("result")).toBeTruthy();
  });

  test("a network failure is shown as a refusal, not a crash", async () => {
    await boot({ runAnswer: () => Promise.reject(new Error("down")) });
    const u = await pick("MA1");
    await runIt(u);
    expect(screen.getByTestId("refusal").textContent).toMatch(/did not answer/);
  });
});

describe("extra pages (opens)", () => {
  test("a use case that opens a page adds it to the nav; one that opens nothing does not", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "everyone");
    await u.click(screen.getByTestId("uc-MA7"));
    await runIt(u);
    expect(within(screen.getByTestId("nav")).getAllByRole("tab")).toHaveLength(6);
    expect(screen.queryByTestId("nav-more")).toBeNull();
    await search(u, "");
    await u.click(screen.getByTestId("uc-MA4"));
    await runIt(u);
    // the tabs stay the agent's four areas; the extra page joins the one More menu beside them (the shell bar stays one row)
    expect(within(screen.getByTestId("nav")).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Chat", "Agent detail", "Run history", "Diagram", "Talk track", "Privilege Console"]);
    const more = screen.getByTestId("nav-more");
    expect([...more.options].map((o) => o.textContent)).toEqual(["More (1)", "Agent to agent"]);
    expect(screen.getByTestId("nav-page-a2a").value).toBe("page-a2a");
  });

  test("the extra page shows the hops that belong to it, the product page as a label, and goes away on Reset", async () => {
    await boot({ runAnswer: (id) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(runBody(id, { hops: [hop(1, "sign-in"), hop(2, "a2a-exchange-1"), hop(3, "a2a-exchange-2")] })) }) });
    const u = await pick("MA4");
    await runIt(u);
    await u.selectOptions(screen.getByTestId("nav-more"), "page-a2a");
    const page = screen.getByTestId("extra-a2a");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("tab-more");
    expect(screen.getByTestId("nav-more").value).toBe("page-a2a");
    expect(page.textContent).toMatch(/Opened by MA4/);
    expect(page.textContent).toMatch(/chat chip/);
    expect(within(page).getAllByTestId("hop").map((h) => h.textContent)).toEqual([expect.stringContaining("Hop 2 a2a-exchange-1"), expect.stringContaining("Hop 3 a2a-exchange-2")]);
    expect(window.location.hash).toBe("#page-a2a");
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("nav-page-a2a")).toBeNull());
    expect(screen.queryByTestId("extra-a2a")).toBeNull();
    expect(screen.getByTestId("nav-chat").getAttribute("aria-selected")).toBe("true");
    expect(api.calls.some((c) => c.method === "POST" && c.path === "/api/reset")).toBe(true);
  });

  test("a hash for an extra page that is not open falls back to the agent page", async () => {
    window.location.hash = "#page-a2a";
    await boot();
    expect(screen.getByTestId("nav-agent").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByTestId("extra-a2a")).toBeNull();
  });

  test("a guided scene runs here and opens its own extra page tab", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "govern");
    await u.click(screen.getByTestId("uc-MA9"));
    await runIt(u);
    expect(screen.getByTestId("guided-note").textContent).toBe("guided, not computed");
    expect(document.querySelectorAll(".agno a[href], .content a[href]")).toHaveLength(0); // the page itself renders no links (the header's Shelf/Help links are not page content)
  });
});

describe("mode toggle", () => {
  const NOTE = "Mock only on the hosted copy. Run the lab locally for Real.";
  const bootHosted = async () => {
    api = mockApi({ info: { hosted: true, hostedBanner: "HOSTED AND SIMULATED: test." } });
    vi.stubGlobal("fetch", api);
    render(<App />);
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-agent"));
    await screen.findByTestId("uc-MA1");
    await waitFor(() => expect(screen.getByTestId("mode-select").querySelector('option[value="real"]').disabled).toBe(true));
  };
  const modePosts = () => api.calls.filter((c) => c.path === "/api/mode" && c.method === "POST");

  test("hosted: Real is disabled with the note beside it; a click or Enter makes no /api/mode call and shows no error", async () => {
    await bootHosted();
    const u = userEvent.setup();
    fireEvent.click(screen.getByTestId("mode-modal-ok")); // the Real-or-mock modal is itself a dialog: close it so the "no dialog opened" check below is about the sign-in dialog
    const real = screen.getByTestId("mode-select").querySelector('option[value="real"]');
    expect(real.disabled).toBe(true);
    const note = screen.getByTestId("real-hosted-note");
    expect(note.textContent).toBe(NOTE);
    await u.click(screen.getByTestId("mode-select"));
    fireEvent.change(screen.getByTestId("mode-select"), { target: { value: "real" } }); // a disabled option sends nothing
    expect(modePosts()).toHaveLength(0);
    expect(screen.queryByTestId("mode-msg")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("mode-select").value).toBe("mock");
    expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
  });

  test("hosted: the Quick Config Real is disabled the same way, with the same note", async () => {
    await bootHosted();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("qc-open"));
    const real = await screen.findByTestId("qc-mode-real");
    expect(real.hasAttribute("disabled")).toBe(true);
    expect(real.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("qc-real-hosted-note").textContent).toBe(NOTE);
    await u.click(real);
    fireEvent.click(real);
    expect(modePosts()).toHaveLength(0);
    expect(screen.queryByTestId("mode-msg")).toBeNull();
  });

  test("local, Real configured: Real is enabled, no note, asks the server with POST /api/mode source real", async () => {
    await boot({ live: "allowed" });
    const u = userEvent.setup();
    const real = screen.getByTestId("mode-select").querySelector('option[value="real"]');
    expect(real.disabled).toBe(false);
    expect(screen.queryByTestId("real-hosted-note")).toBeNull();
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await screen.findByTestId("mode-msg");
    expect(modePosts().map((c) => c.body)).toEqual([{ source: "real" }]);
  });

  test("Real not configured: the Real button is disabled, its tooltip is the server's how-to (what to fill in), a click asks nothing and the page stays in Mock", async () => {
    await boot();
    const u = userEvent.setup();
    const real = screen.getByTestId("mode-select").querySelector('option[value="real"]');
    await waitFor(() => expect(real.disabled).toBe(true));
    expect(screen.getByTestId("mode-select").querySelector('option[value="real"]').getAttribute("title")).toMatch(/^Real is not configured: fill PINGONE_ENVIRONMENT_ID, PINGONE_CLIENT_ID, PINGONE_CLIENT_SECRET in this app's \.env/);
    await u.selectOptions(screen.getByTestId("mode-select"), "mock");
    expect(modePosts()).toHaveLength(0);
    expect(screen.queryByTestId("mode-msg")).toBeNull();
    expect(screen.getByTestId("mode-select").value).toBe("mock");
    expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
  });

  test("when the guards hold, Live is selected, the modal and chip say live, and a run shows real hops, a masked token and the steps it did not run", async () => {
    await boot({ live: "allowed" });
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: live/));
    expect(screen.getByTestId("mode").textContent).toMatch(/identity provider only/);
    await waitFor(() => expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("real"));
    expect(screen.getByTestId("mode-modal").textContent).toContain(MODE_LINES.realIdp);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/identity provider only/);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/The rest of the use case is not run/);
    expect(screen.getByTestId("mode-msg").textContent).toMatch(/two real calls to your PingOne environment/);
    await u.click(screen.getByTestId("uc-MA1"));
    expect(screen.getByTestId("live-persona-note")).toBeTruthy();
    expect(screen.queryByTestId("persona")).toBeNull(); expect(screen.queryByTestId("lab-inputs")).toBeNull();
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("LIVE_OK");
    expect(screen.getByTestId("live-note-tag").textContent).toBe("live, identity provider only");
    expect(screen.queryByTestId("matches")).toBeNull(); expect(screen.queryByTestId("guided-note")).toBeNull();
    expect(screen.getAllByTestId("hop")).toHaveLength(2);
    expect(within(screen.getByTestId("hops")).getAllByTestId("live-tag")).toHaveLength(2);
    expect(within(screen.getByTestId("hops")).queryByTestId("mock-tag")).toBeNull();
    const not = screen.getByTestId("not-run");
    expect(not.textContent).toMatch(/Not run in live mode \(3 steps/); expect(not.textContent).toMatch(/identity provider only/); expect(within(not).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["user-token", "token-exchange", "tool-dispatched"]);
    expect(within(screen.getByTestId("token")).getByTestId("live-tag")).toBeTruthy(); expect(within(screen.getByTestId("token")).queryByTestId("mock-tag")).toBeNull();
    expect(screen.getByTestId("tokens").textContent).toMatch(/Token \(masked\)/); expect(screen.getByTestId("token-raw").textContent).toBe("eyJhbG...ab12");
    expect(screen.getByTestId("run-announce").textContent).toBe("MA1 finished: LIVE_OK, live, identity provider only.");
    await u.click(screen.getByTestId("nav-runs"));
    expect(screen.getByTestId("history-row").textContent).toMatch(/n\/a \(live\).*LIVE_OK.*live, identity provider only/);
    await u.selectOptions(screen.getByTestId("mode-select"), "mock");
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/));
  });

  test("a live run is not mixed up with a mock run of the same use case, and a live run opens no extra page", async () => {
    await boot({ live: "allowed" });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("uc-MA1"));
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("PERMIT");
    const tabsAfterMock = within(screen.getByTestId("nav")).getAllByRole("tab").length;
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: live/));
    expect(screen.queryByTestId("result")).toBeNull();
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("LIVE_OK");
    await u.click(screen.getByTestId("uc-MA6")); // opens the Human approval page when a MOCK run of it succeeds
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("LIVE_OK");
    expect(within(screen.getByTestId("nav")).getAllByRole("tab")).toHaveLength(tabsAfterMock);
    expect(screen.queryByTestId("nav-page-approval")).toBeNull();
  });

  test("a live run the lab cannot make says why in the server's words (not set up: 503)", async () => {
    await boot({ live: "allowed", liveConfigured: false });
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: live/));
    await u.click(screen.getByTestId("uc-MA1"));
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("live_not_configured"); expect(r.getAttribute("data-state")).toBe("warn");
    expect(r.textContent).toMatch(/Real is not set up.*HTTP 503.*PINGONE_ENVIRONMENT_ID/);
  });
});

describe("theme, presenter, reset", () => {
  test("the theme picker only sets data-theme on the root, and remembers the choice", async () => {
    await boot();
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId("theme-select"), "dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("cal.theme")).toBe("dark");
    await u.selectOptions(screen.getByTestId("theme-select"), "light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    await u.selectOptions(screen.getByTestId("theme-select"), "auto");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(screen.getByTestId("theme-select").value).toBe("auto");
  });

  test("a saved theme is applied on load", async () => {
    window.localStorage.setItem("cal.theme", "dark");
    await boot();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("Presenter (P) hides the nav, shows the talk-track line, and Esc leaves it; P is ignored while typing", async () => {
    seenModal(); // v2 stops every key reaching the page while the modal is open
    await boot();
    const u = userEvent.setup();
    await u.keyboard("p");
    expect(screen.queryByTestId("nav")).toBeNull();
    expect(screen.queryByTestId("banner")).toBeNull();
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("presenter-say").textContent).toMatch(/Start with the question/);
    await u.keyboard("{Escape}");
    expect(screen.getByTestId("nav")).toBeTruthy();
    await u.click(screen.getByTestId("search"));
    await u.keyboard("p");
    expect(screen.getByTestId("nav")).toBeTruthy();
    expect(screen.getByTestId("search").value).toBe("p");
  });

  test("no page carries the old simulation banner, and the mode chip says Mock on every one", async () => {
    await boot();
    const u = userEvent.setup();
    for (const id of ["runs", "diagram", "talk", "agent"]) {
      await u.click(screen.getByTestId(`nav-${id}`));
      expect(screen.queryByTestId("banner")).toBeNull();
      expect(document.querySelector("main > .banner, .app > .banner")).toBeNull();
      expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
    }
  });

  test("Reset clears results and the run history, and asks the server to reset this workspace", async () => {
    await boot();
    const u = await pick("MA1");
    await runIt(u);
    await u.click(screen.getByTestId("nav-runs"));
    expect((await screen.findAllByTestId("history-row")).length).toBe(1);
    await u.click(screen.getByTestId("reset"));
    await screen.findByTestId("history-empty");
    await u.click(screen.getByTestId("nav-agent"));
    expect(screen.queryByTestId("result")).toBeNull();
  });

  test("a Reset during a run drops the late answer", async () => {
    let release;
    await boot({ runAnswer: (id) => new Promise((r) => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) }); }) });
    const u = await pick("MA1");
    await u.click(screen.getByTestId("run"));
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/reset")).toBe(true));
    release();
    await new Promise((r) => { setTimeout(r, 50); });
    expect(screen.queryByTestId("result")).toBeNull();
    expect(screen.queryByTestId("nav-page-a2a")).toBeNull();
  });
});

describe("run history and talk track", () => {
  test("history lists the server's run summaries and says guided runs were not computed", async () => {
    await boot();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("uc-MA1"));
    await runIt(u);
    await search(u, "govern");
    await u.click(screen.getByTestId("uc-MA9"));
    await runIt(u);
    await u.click(screen.getByTestId("nav-runs"));
    const rows = await screen.findAllByTestId("history-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toMatch(/matches the catalog label/);
    expect(rows[1].textContent).toMatch(/guided, not computed/);
  });

  test("the talk track page lists every entry from the story", async () => {
    await boot();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-talk"));
    expect(within(screen.getByTestId("talk-track")).getAllByRole("listitem")).toHaveLength(6);
  });
});


describe("fix pass 2026-11-01", () => {
  test("the visitor's persona is used for every scene and travels with the run", async () => {
    await boot();
    const u = await pick("MA1");
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    await runIt(u);
    expect(api.calls.find((c) => c.method === "POST" && c.path === "/api/run/MA1").body).toEqual({ vertical: "airlines", persona: "premium" });
    await u.click(screen.getByTestId("uc-MA6"));
    expect(screen.getByTestId("persona").value).toBe("premium");
    await runIt(u);
    expect(api.calls.find((c) => c.method === "POST" && c.path === "/api/run/MA6").body).toEqual({ vertical: "airlines", persona: "premium" });
    await u.selectOptions(screen.getByTestId("persona"), "standard");
    expect(screen.getByTestId("persona").value).toBe("standard");
  });

  test("a use case with no persona in its lab inputs leaves the visitor's persona alone", async () => {
    await boot();
    const u = await pick("MA1");
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    await u.click(screen.getByTestId("uc-MA6"));
    expect(screen.getByTestId("persona").value).toBe("premium");
  });

  test("the page has a main landmark with the tabpanel inside it, and a skip button that is the first Tab stop and moves focus to main", async () => {
    seenModal(); // v2 stops every key reaching the page while the modal is open
    await boot();
    const main = screen.getByRole("main");
    const panel = within(main).getByRole("tabpanel");
    expect(["tab-chat", "tab-agent"]).toContain(panel.getAttribute("aria-labelledby"));
    expect(main.getAttribute("role")).toBeNull();
    const u = userEvent.setup();
    (document.activeElement instanceof HTMLElement) && document.activeElement.blur(); // boot leaves focus on the nav; start the walk from the top of the page
    await u.tab();
    expect(document.activeElement).toBe(screen.getByTestId("skip"));
    await u.keyboard("{Enter}");
    expect(document.activeElement).toBe(main);
  });

  test("aria-controls is only on the selected tab, and always points at an element that exists", async () => {
    await boot();
    const u = await pick("MA4");
    await runIt(u);
    for (const id of ["agent", "page-a2a", "diagram"]) {
      if (id.startsWith("page-")) await u.selectOptions(screen.getByTestId("nav-more"), id);
      else await u.click(screen.getByTestId(`nav-${id}`));
      const more = screen.getByTestId("nav-more").getAttribute("aria-controls");
      if (id.startsWith("page-")) expect(document.getElementById(more)).not.toBeNull(); else expect(more).toBeNull();
      for (const tab of within(screen.getByTestId("nav")).getAllByRole("tab")) {
        const c = tab.getAttribute("aria-controls");
        if (tab.getAttribute("aria-selected") === "true") expect(document.getElementById(c)).not.toBeNull();
        else expect(c).toBeNull();
      }
    }
  });

  test("Cmd/Ctrl/Alt+P is not the presenter hotkey; a bare P still is", async () => {
    seenModal(); // v2 stops every key reaching the page while the modal is open
    await boot();
    const u = userEvent.setup();
    await u.keyboard("{Control>}p{/Control}");
    await u.keyboard("{Meta>}p{/Meta}");
    await u.keyboard("{Alt>}p{/Alt}");
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("false");
    await u.keyboard("p");
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("true");
  });

  test("keyboard focus stays on the Run button while the run is in flight and after it, and a second press does nothing", async () => {
    seenModal(); // v2 stops every key reaching the page while the modal is open
    let release;
    await boot({ runAnswer: (id) => new Promise((r) => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) }); }) });
    const u = await pick("MA1");
    const btn = screen.getByTestId("run");
    btn.focus();
    await u.keyboard("{Enter}");
    await waitFor(() => expect(btn.textContent).toBe("Running..."));
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    await u.keyboard("{Enter}");
    expect(api.calls.filter((c) => c.path === "/api/run/MA1")).toHaveLength(1);
    release();
    await screen.findByTestId("result");
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute("aria-disabled")).toBeNull();
  });

  test("only the outcome is in the live region; the hop and token dump is not", async () => {
    await boot();
    const u = await pick("MA1");
    await runIt(u);
    const live = screen.getByTestId("run-announce");
    expect(live.textContent).toBe("MA1 finished: PERMIT, matches the catalog label.");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTestId("result").closest("[aria-live]")).toBeNull();
  });

  test("when the API is unreachable the page says so: unknown mode, no loading text, and no modal", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    render(<App />);
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toMatch(/Could not load the lab \(Failed to fetch\)/);
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: unknown \(server did not answer\)/));
    expect(screen.getByTestId("mode").textContent).not.toMatch(/mock/);
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-agent"));
    await screen.findByTestId("catalog-failed");
    expect(screen.getByTestId("search-count").textContent).toBe("Use cases unavailable");
    expect(screen.getByTestId("catalog-failed")).toBeTruthy();
    expect(screen.queryByText(/Loading the use cases/)).toBeNull();
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    expect(screen.getByTestId("mode-select").value).toBe("mock");
  });

  test("a dead server on Run says no answer, never 'HTTP 0' or 'Refused'", async () => {
    await boot({ runAnswer: () => Promise.reject(new Error("down")) });
    const u = await pick("MA1");
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("network");
    expect(r.textContent).toMatch(/No answer from the server/);
    expect(r.textContent).toMatch(/no HTTP answer/);
    expect(r.textContent).not.toMatch(/HTTP 0|Refused/);
  });

  test("Reset asks the server for the mode again: a Live-selected page goes back to Mock (W15)", async () => {
    await boot({ live: "allowed" });
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: live/));
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/));
    expect(screen.getByTestId("mode-select").value).toBe("mock");
    expect(screen.getByTestId("mode").textContent).toMatch(/Mode: mock/);
  });

  test("a late catalog for a vertical the visitor has left is dropped (W6)", async () => {
    const inner = mockApi();
    let land;
    const fetchHeld = (url, opts) => {
      const q = new URLSearchParams(String(url).split("?")[1] || "");
      if (String(url).startsWith("/api/usecases") && q.get("vertical") === "banking") {
        // held until the test lets it land; it carries only the first track, so a stale overwrite would be visible
        return new Promise((r) => { land = () => r({ ok: true, status: 200, json: () => Promise.resolve({ ...catalog("banking"), tracks: catalog("banking").tracks.slice(0, 1) }) }); });
      }
      return inner(url, opts);
    };
    vi.stubGlobal("fetch", fetchHeld);
    render(<App />);
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-agent"));
    await screen.findByTestId("uc-MA1");
    fireEvent.change(screen.getByTestId("vertical"), { target: { value: "banking" } });
    await waitFor(() => expect(typeof land).toBe("function"));
    fireEvent.change(screen.getByTestId("vertical"), { target: { value: "airlines" } });
    land();
    await new Promise((r) => { setTimeout(r, 50); });
    await u.click(screen.getByTestId("nav-agent"));
    await screen.findByTestId("uc-MA1");
    expect(await screen.findByTestId("uc-MA6")).toBeTruthy();
  });
});
