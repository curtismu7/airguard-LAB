import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import MovieReel from "./evidence/MovieReel";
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
});
