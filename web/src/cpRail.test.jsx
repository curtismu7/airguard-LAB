import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ControlPlaneRail from "./components/ControlPlaneRail";

const uc = { id: "MA10", buyerStory: "story", pingOneSolution: "the gateway injects", productRoles: {} };
describe("the side panel's catalog text is marked as such in Real", () => {
  it("says in Real that it describes the product, not this run; says nothing extra in Mock", () => {
    render(<ControlPlaneRail uc={{ ...uc, id: "MA1" }} real />);
    expect(screen.getByTestId("cp-catalog-note").textContent).toMatch(/describes the product.*not what this run did/);
    cleanup();
    render(<ControlPlaneRail uc={uc} />);
    expect(screen.queryByTestId("cp-catalog-note")).toBeNull();
  });
  it("Real MA10 shows none of the catalog's brokering claims: its run is a model-key call", () => {
    const full = { ...uc, productRoles: { privilege: "swaps the caller bearer for the operator credential" } };
    render(<ControlPlaneRail uc={full} real />);
    const text = screen.getByTestId("cp-rail").textContent;
    expect(text).not.toMatch(/inject|swaps the caller|operator credential|“story”/i);
    expect(screen.queryAllByText("this scene")).toHaveLength(0);
    expect(screen.getByTestId("cp-catalog-note").textContent).toMatch(/catalog describes a brokered AWS credential/);
    expect(screen.getByTestId("cp-catalog-note").textContent).not.toMatch(/model-key call/);   // true whatever this run did (the LLM route may be unset)
    cleanup();
    render(<ControlPlaneRail uc={{ ...full, id: "MA1" }} real />);
    expect(screen.getByTestId("cp-rail").textContent).toMatch(/swaps the caller bearer/);
  });
});
