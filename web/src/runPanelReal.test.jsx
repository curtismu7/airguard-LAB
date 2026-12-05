import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import RunPanel from "./components/RunPanel";

const uc = { id: "MA10", track: "t", title: "Keys never touch the agents — the credential broker", buyerStory: "it will never hold one", pingOneSolution: "injects JIT", productRoles: { privilege: "the agent sees nothing" }, trigger: "x", expectedOutcome: "PERMIT" };
const props = { vertical: "v", verticals: [{ id: "v" }], persona: null, setPersona: () => {}, personas: [], onRun: () => {}, running: false };
const realRun = { kind: "real", mode: "live", outcome: "REAL_PERMIT", useCase: { id: "MA10", title: "A model call with a Privilege virtual key" }, hops: [] };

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
