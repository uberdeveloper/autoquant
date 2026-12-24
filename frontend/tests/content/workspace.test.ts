import { loadWorkspace, newestRuns, type RunRow } from "../../src/content/workspace";

describe("loadWorkspace", () => {
  it.each([null, undefined, "invalid", 42])("handles invalid root %s", (raw) => {
    expect(loadWorkspace(raw).specs).toEqual([]);
  });

  it("tolerates a null spec without losing valid neighboring specs", () => {
    const workspace = loadWorkspace({ specs: [null, false, 42, "invalid", [], {},
      { slug: "valid", universe: ["SPY"] }] });
    expect(workspace.specs).toContainEqual(expect.objectContaining({ slug: "valid", universe: ["SPY"] }));
    expect(workspace.specs).not.toContain(null);
    expect(workspace.specs).toHaveLength(1);
  });

  it("preserves compatibility with scalar universes", () => {
    expect(loadWorkspace({ specs: [{ slug: "a", universe: "SPY" }] }).specs[0].universe)
      .toEqual(["SPY"]);
  });
});

describe("newestRuns", () => {
  const run = (slug: string, runAt?: string): RunRow => ({
    slug, runAt, date: "2026-10-28", lane: "article", status: "ok",
    netSharpe: null, beatsNull: null, flags: [], error: null,
  });

  it("compares timezone offsets and resolves equal instants by append order", () => {
    const runs = [run("first", "2026-10-28T10:00:00Z"),
      run("later", "2026-10-28T15:30:00+05:30"), run("older")];
    expect(newestRuns(runs).map((r) => r.slug)).toEqual(["later", "first", "older"]);
    expect(runs.map((r) => r.slug)).toEqual(["first", "later", "older"]);
  });
});

describe("loadWorkspace element validation (B2)", () => {
  it("drops triage rows that are not objects and defaults missing list fields", () => {
    const ws = loadWorkspace({ triage: [null, 42, { slug: "a", score: 3 }] });
    expect(ws.triage).toHaveLength(1);
    expect(ws.triage[0]).toMatchObject({ slug: "a", redFlags: [], missing: [] });
  });

  it("defaults catalog tags to an empty array", () => {
    const ws = loadWorkspace({ catalog: [{ id: "c1" }, null] });
    expect(ws.catalog).toHaveLength(1);
    expect(ws.catalog[0].tags).toEqual([]);
  });

  it("drops reports without a metrics array", () => {
    const ws = loadWorkspace({ reports: { bad: { text: "x" }, good: { text: "y", metrics: [] } } });
    expect(Object.keys(ws.reports)).toEqual(["good"]);
  });

  it("handles array roots and validates specs, runs, failed, articles, and reports", () => {
    expect(loadWorkspace([]).articles).toEqual([]);
    const ws = loadWorkspace({
      articles: [null, "bad", { slug: "a1", stage: 123, posted: true }],
      failed: [null, 42, { slug: "f1", error: "boom" }],
      specs: [
        { slug: "s1", raw: 123, rawTruncated: "true", status: 99, universe: ["SPY", 99] },
        { slug: "s2", raw: "body", rawTruncated: true, universe: "QQQ" },
        { slug: "s3", raw: "body", rawTruncated: false },
        { slug: "s4", raw: "truncated…" },
      ],
      runs: [
        null,
        { slug: "r1", status: 123, netSharpe: Number.NaN, flags: ["a", 1, null] },
        { slug: "r2", netSharpe: 1.25, flags: "not-an-array" },
      ],
      reports: {
        ok: { text: 123, metrics: [null, { label: "L", strategy: "S", benchmark: "B" }, { label: 1 }] },
      },
      catalogCount: "bad",
    });
    expect(ws.articles).toHaveLength(1);
    expect(ws.articles[0]).toMatchObject({ slug: "a1", stage: null, posted: null });
    expect(ws.failed).toHaveLength(1);
    expect(ws.specs[0]).toMatchObject({ slug: "s1", raw: "", rawTruncated: undefined, status: null, universe: ["SPY"] });
    expect(ws.specs[1]).toMatchObject({ slug: "s2", raw: "body", rawTruncated: true, universe: ["QQQ"] });
    expect(ws.specs[2]).toMatchObject({ slug: "s3", raw: "body", rawTruncated: false });
    expect(ws.specs[3]).toMatchObject({ slug: "s4", raw: "truncated…", rawTruncated: undefined });
    expect(ws.runs).toHaveLength(2);
    expect(ws.runs[0]).toMatchObject({ slug: "r1", status: null, netSharpe: null, flags: ["a"] });
    expect(ws.runs[1]).toMatchObject({ slug: "r2", netSharpe: 1.25, flags: [] });
    expect(ws.reports.ok).toEqual({
      text: "",
      metrics: [{ label: "L", strategy: "S", benchmark: "B" }],
    });
    expect(ws.catalogCount).toBe(0);
  });
});
