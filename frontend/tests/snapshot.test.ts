import { loadSnapshot, emptySnapshot } from "../src/content/snapshot";

describe("loadSnapshot", () => {
  it("falls back to a valid empty snapshot when the file is missing", () => {
    const snap = loadSnapshot(undefined);
    expect(snap).toEqual(emptySnapshot());
    expect(snap.counts.articles).toBe(0);
    expect(snap.stages).toHaveLength(0);
  });

  it("accepts a parsed object with the contract shape", () => {
    const raw = { ...emptySnapshot(), generatedAt: "2026-10-20T00:00:00+00:00" };
    const snap = loadSnapshot(raw);
    expect(snap.generatedAt).toBe("2026-10-20T00:00:00+00:00");
  });

  it("coerces missing sub-objects on a partial snapshot", () => {
    const snap = loadSnapshot({ generatedAt: "x", counts: { articles: 3 } });
    expect(snap.counts).toEqual({
      articles: 3, triaged: 0, specs: 0, backtests: 0, external: 0,
    });
    expect(snap.catalog).toEqual({ series: 0, providers: [] });
  });

  it.each([null, undefined, "str", 123, true, []])(
    "returns empty snapshot for non-object root %s",
    (raw) => {
      expect(loadSnapshot(raw)).toEqual(emptySnapshot());
    },
  );

  it("validates generatedAt, counts, array entries, and headline shape", () => {
    const snap = loadSnapshot({
      generatedAt: 999,
      counts: { articles: "bad", triaged: Number.NaN, specs: 2 },
      stages: [null, "bad", { index: 1, name: "Ingest", description: 42, artifact: null, doc: false }],
      chains: [
        null,
        42,
        { slug: "c1", title: "C1" },
        { slug: "c2", title: "C2", stages: [null, { kind: "bad" }, { kind: "article", title: "T", body: "B", repoPath: "p" }] },
      ],
      archive: [null, [], { slug: "r1", source: "s", lane: "article", status: 999, netSharpe: Number.POSITIVE_INFINITY, beatsNull: null, date: "2026-01-01" }],
      headline: { slug: "r1", metrics: [null, { label: "Sharpe", strategy: 123, benchmark: "0" }, { label: "CAGR", strategy: "10%", benchmark: "5%" }] },
      catalog: { series: "nope", providers: ["fred", 123, null] },
    });
    expect(snap.generatedAt).toBe("");
    expect(snap.counts).toEqual({ articles: 0, triaged: 0, specs: 2, backtests: 0, external: 0 });
    expect(snap.stages).toEqual([{ index: "", name: "Ingest", description: "", artifact: "", doc: "", count: null }]);
    expect(snap.chains).toEqual([
      { slug: "c1", title: "C1", stages: [] },
      { slug: "c2", title: "C2", stages: [{ kind: "article", title: "T", body: "B", repoPath: "p" }] },
    ]);
    expect(snap.archive).toHaveLength(1);
    expect(snap.archive[0].status).toBeNull();
    expect(snap.archive[0].netSharpe).toBeNull();
    expect(snap.headline).toEqual({ slug: "r1", metrics: [{ label: "CAGR", strategy: "10%", benchmark: "5%" }] });
    expect(snap.catalog).toEqual({ series: 0, providers: ["fred"] });
  });
});
