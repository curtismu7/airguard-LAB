import { describe, expect, it } from "vitest";
import { realTag, reasoningOf } from "./chat";

const run = (kinds) => ({ kind: "real", hops: kinds.map((kind, i) => ({ n: i + 1, kind, source: "real" })) });
describe("a Real run is tagged by what its steps did", () => {
  it("names the token exchange and the Agent Gateway only when the run used them", () => {
    expect(realTag(run(["sign-in", "token-exchange", "gateway-check"]))).toMatch(/token exchange, Agent Gateway/);
    const llm = realTag(run(["sign-in", "llm-call", "llm-call"]));
    expect(llm).toBe("Real: sign-in, Privilege AI gateway");
    expect(realTag(run(["sign-in", "personal-agent-lookup"]))).toBe("Real: sign-in, live services");
  });
  it("names Privilege when a model call was made, and counts only steps that ran", () => {
    const ma2 = run(["sign-in", "token-exchange", "gateway-check", "llm-plan"]);
    expect(realTag(ma2)).toBe("Real: sign-in, token exchange, Agent Gateway, Privilege AI gateway");
    const why = reasoningOf({ uc: { id: "MA2", title: "t" }, how: "picked" }, ma2).join(" | ");
    expect(why).toMatch(/PingOne, the Agent Gateway and the Privilege AI gateway/);
    const refused = { kind: "real", hops: [{ n: 1, kind: "sign-in", source: "real" }, { n: 2, kind: "token-exchange", source: "not-run" }, { n: 3, kind: "gateway-check", source: "not-run" }] };
    expect(realTag(refused)).toBe("Real: sign-in, live services");
  });
  it("names Privilege for MA10's virtual-key model call", () => {
    expect(realTag(run(["sign-in", "llm-brokered-call"]))).toBe("Real: sign-in, Privilege AI gateway");
  });
});
