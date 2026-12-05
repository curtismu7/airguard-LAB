import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import RunPanel from "./components/RunPanel";

const uc = { id: "MA10", track: "t", title: "Keys never touch the agents — the credential broker", buyerStory: "it will never hold one", pingOneSolution: "injects JIT", productRoles: { privilege: "the agent sees nothing" }, trigger: "x", expectedOutcome: "PERMIT" };
const props = { vertical: "v", verticals: [{ id: "v" }], persona: null, setPersona: () => {}, personas: [], onRun: () => {}, running: false };
const realRun = { kind: "real", mode: "live", outcome: "REAL_PERMIT", useCase: { id: "MA10", title: "A model call with a Privilege virtual key" }, hops: [] };

describe("MA6's catalog note (\"It runs in mock\") never shows when MA6 runs Real (take 2026-12-05 showed it)", () => {
  const ma6 = { ...uc, id: "MA6", title: "A refund waits for a person", live: { status: "needs-flag", needs: "ciba_enabled", message: "Needs live feature ciba_enabled. It runs in mock; the live run here reaches the identity provider only and does not exercise it." } };
  const realRun6 = { ...realRun, useCase: { id: "MA6", title: "A refund waits for a person" }, live: ma6.live };
  it("Real MA6: neither the use-case note nor the run note", () => {
    render(<RunPanel uc={{ ...ma6, realGate: { real: true, tool: "cancel_airline_reservation" } }} {...props} mode="live" result={realRun6} />);
    expect(screen.queryByTestId("flag-note")).toBeNull(); expect(screen.queryByTestId("live-note")).toBeNull();
    expect(screen.getByTestId("run-panel").textContent).not.toMatch(/runs in mock/i);
    cleanup();
  });
  it("Mock MA6, or Real mode where MA6 runs Mock: the note stays", () => {
    render(<RunPanel uc={ma6} {...props} mode="mock" result={null} />);
    expect(screen.getByTestId("flag-note").textContent).toMatch(/ciba_enabled/); cleanup();
    render(<RunPanel uc={{ ...ma6, realGate: { real: false, reason: "no CIBA app" } }} {...props} mode="live" result={null} />);
    expect(screen.getByTestId("flag-note").textContent).toMatch(/ciba_enabled/); cleanup();
  });
});

describe("Real MA10's run panel shows what the run did, not the catalog's broker story", () => {
  it("after a Real run: the run's own title; none of the catalog's never/inject story", () => {
    render(<RunPanel uc={uc} {...props} mode="live" result={realRun} />);
    expect(screen.getByTestId("run-title").textContent).toBe("A model call with a Privilege virtual key");
    expect(screen.getByTestId("run-panel").textContent).not.toMatch(/never|inject|sees nothing/i);
    expect(screen.getByTestId("run-catalog-note").textContent).toMatch(/catalog describes a brokered AWS credential/);
  });
  it("in Mock nothing changes", () => {
    render(<RunPanel uc={uc} {...props} mode="mock" result={null} />);
    expect(screen.getByTestId("run-title").textContent).toBe(uc.title);
    expect(screen.queryByTestId("run-catalog-note")).toBeNull();
    cleanup();
  });
});
