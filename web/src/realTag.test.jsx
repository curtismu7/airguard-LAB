import { describe, expect, it } from "vitest";
import { realTag } from "./chat";

const run = (kinds) => ({ kind: "real", hops: kinds.map((kind, i) => ({ n: i + 1, kind, source: "real" })) });
describe("a Real run is tagged by what its steps did", () => {
  it("names the token exchange and the Agent Gateway only when the run used them", () => {
    expect(realTag(run(["sign-in", "token-exchange", "gateway-check"]))).toMatch(/token exchange, Agent Gateway/);
    const llm = realTag(run(["sign-in", "llm-call", "llm-call"]));
    expect(llm).toBe("Real: sign-in, Privilege AI gateway");
    expect(realTag(run(["sign-in", "personal-agent-lookup"]))).toBe("Real: sign-in, live services");
  });
});
