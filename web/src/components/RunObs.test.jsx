// Rule 27 on this lab's page: the shared panel inside the run result. The panel's `source` is the mode of what ran (a Real-mode use case can stay Mock).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { RunResult, RUN_OBS_STREAMS } from "./RunPanel";
import { setJsonView } from "./JsonPane.jsx";
import { errorRecord, mockRecord, realRecord } from "../run-observability/fixtures";
import { guidedBody, mockInRealBody, realBody, runBody } from "../testFixtures";

beforeEach(() => { setJsonView("form"); });
afterEach(cleanup);

const show = (run) => render(<RunResult run={run} />);

describe("the run observability panel in the run result", () => {
  it("shows the panel for a Mock run, labelled Mock, with the lab's own streams note", () => {
    show({ ...runBody("MA1").run, runObservability: mockRecord });
    const panel = screen.getByRole("region", { name: /What each layer logged/i });
    expect(within(panel).getByTestId("ro-table")).toBeTruthy();
    expect(within(panel).getByTestId("ro-basis").textContent).toMatch(/simulat/i);
    expect(RUN_OBS_STREAMS.length).toBe(2);
    expect(within(panel).getByTestId("ro-streams").textContent).toMatch(/lab container's stdout/);
    expect(screen.queryByTestId("ro-mismatch")).toBeNull();
  });

  it("shows a Real run's record as Real", () => {
    show({ ...realBody("MA2").run, runObservability: realRecord });
    expect(screen.getByTestId("ro-table")).toBeTruthy();
    expect(screen.queryByTestId("ro-mismatch")).toBeNull();
    expect(screen.queryByTestId("ro-no-source")).toBeNull();
  });

  it("a Real-mode use case that stays Mock is labelled Mock (the run's own mode), and a Real record on it is refused on screen, not shown under the wrong label", () => {
    show({ ...mockInRealBody("MA3").run, runObservability: mockRecord });
    expect(screen.queryByTestId("ro-mismatch")).toBeNull();
    cleanup();
    show({ ...mockInRealBody("MA3").run, runObservability: realRecord });
    expect(screen.getByTestId("ro-mismatch")).toBeTruthy();
    expect(screen.queryByTestId("ro-table")).toBeNull();
  });

  it("an answer that failed to build its record shows the error, not a blank or a guess; the rest of the run still shows", () => {
    show({ ...runBody("MA1").run, runObservability: errorRecord });
    expect(screen.getByTestId("ro-error").textContent).toMatch(/could not start|could not be built|collector/i);
    expect(screen.getByTestId("result")).toBeTruthy();
  });

  it("a run from an older server with no record shows no panel at all (never an empty state that claims 'Run the demo')", () => {
    show(runBody("MA1").run);
    expect(screen.queryByRole("region", { name: /What each layer logged/i })).toBeNull();
    expect(screen.queryByTestId("ro-empty")).toBeNull();
  });

  it("a guided run still shows the panel (every layer not logged)", () => {
    const rec = { ...mockRecord, rows: mockRecord.rows.filter((r) => r.origin === "not-logged"), coverage: Object.fromEntries(Object.keys(mockRecord.coverage).map((k) => [k, "not-logged"])), reasons: Object.fromEntries(Object.keys(mockRecord.coverage).map((k) => [k, "A guided page: the lab ran nothing."])), summary: { allowed: 0, refused: 0, blocked: 0, info: 0, unverified: 0 } };
    show({ ...guidedBody("MA9").run, runObservability: rec });
    expect(screen.getByRole("region", { name: /What each layer logged/i })).toBeTruthy();
  });
});
