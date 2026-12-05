import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import MovieReel from "./evidence/MovieReel";
import SequenceView from "./evidence/SequenceView";
import StepDetailPanel from "./evidence/StepDetailPanel";
import ActorCard from "./evidence/ActorCard";
import { actorOf, ranReal } from "./evidence/lanes";

const hop = (source) => ({ n: 1, kind: "sign-in", from: "browser", to: "idp", title: "Sign-in", verdict: "ok", source });

describe("actor labels follow the hop's source (a Real run never says mock)", () => {
  it("a real sign-in frame names the identity provider, not the mock one", () => {
    render(<MovieReel hops={[hop("real")]} />);
    expect(screen.getByRole("button", { name: /Step 1/ }).textContent).toMatch(/Identity provider/);
    expect(document.body.textContent).not.toMatch(/mock/i);
  });
  it("a mock sign-in frame still says Mock IdP", () => {
    render(<MovieReel hops={[hop("mock")]} />);
    expect(screen.getByRole("button", { name: /Step 1/ }).textContent).toMatch(/Mock IdP/);
  });
  it("the actor text of a real run does not describe a mock", () => {
    for (const id of ["idp", "llm"]) { expect(actorOf(id, true).role).not.toMatch(/mock/i); expect(actorOf(id, true).label).not.toMatch(/mock/i); expect(actorOf(id).role).toMatch(/mock/i); }
    expect(ranReal([hop("real")], "idp")).toBe(true); expect(ranReal([hop("mock")], "idp")).toBe(false); expect(ranReal([hop("real")], "llm")).toBe(false);
  });
  it("the sequence view, its actor card and the step detail follow the source too", () => {
    render(<SequenceView hops={[hop("real")]} selected={null} onSelect={() => {}} />);
    expect(document.body.textContent).toMatch(/Identity provider/); expect(document.body.textContent).not.toMatch(/mock/i);
    cleanup();
    render(<ActorCard actorId="idp" hops={[hop("real")]} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).not.toMatch(/mock|consent/i);
    cleanup();
    render(<StepDetailPanel hops={[hop("real")]} selected={1} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).not.toMatch(/mock/i);
  });
  it("the real model text claims nothing a step may not show", () => {
    const m = actorOf("llm", true);
    expect(`${m.role} ${m.sees}`).not.toMatch(/gateway|propose|tools it may call/i);
  });
  it("a skipped step of a real run does not read as mock; of a mock run it still does", () => {
    const run = (source) => [hop(source), { ...hop("not-run"), n: 2, from: "bff", verdict: "skip" }];
    render(<StepDetailPanel hops={run("real")} selected={2} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).not.toMatch(/mock idp/i);
    cleanup();
    render(<StepDetailPanel hops={run("mock")} selected={2} onSelect={() => {}} onClose={() => {}} />);
    expect(document.body.textContent).toMatch(/Mock IdP/);
  });
});

describe("the Real model actor does not contradict a step that sends it a key", () => {
  it("in Real it never claims the model sees no token or secret", () => {
    expect(actorOf("llm", true).never || "").not.toMatch(/token or secret/);
    expect(actorOf("llm", false).never).toMatch(/token or secret/);   // Mock unchanged
  });
});
