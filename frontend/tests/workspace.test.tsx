import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import Feed from "../src/ws/screens/Feed";
import Triage from "../src/ws/screens/Triage";
import Leaderboard from "../src/ws/screens/Leaderboard";
import Backtests, { BacktestDetail } from "../src/ws/screens/Backtests";
import Overview from "../src/ws/screens/Overview";
import CatalogScreen from "../src/ws/screens/CatalogScreen";
import { loadWorkspace } from "../src/content/workspace";
import type { RunRow } from "../src/content/workspace";
import { snapshot } from "../src/content/snapshot";

const exportSpy = vi.hoisted(() => ({ csv: vi.fn(), json: vi.fn() }));
vi.mock("../src/lib/export", () => ({
  exportToCsv: exportSpy.csv,
  exportToJson: exportSpy.json,
}));

const W = vi.hoisted(() => ({
  articles: [
    { slug: "a1", title: "Alpha article", source: "S1", url: "https://x",
      posted: "2026-01-01", stage: "fetched", blurb: "b", triageScore: 5 },
    { slug: "a2", title: "Other piece", source: "S2", url: "https://y",
      posted: "2026-02-01", stage: "discovered", blurb: "b2", triageScore: null },
  ],
  triage: [
    { slug: "a1", title: "Alpha article", url: "https://x", claim: "claim c",
      assetClass: "equity", score: 5, redFlags: ["lookahead"], missing: [],
      reason: "r" },
    { slug: "a2", title: "Other piece", url: "https://y", claim: "weak",
      assetClass: null, score: 2, redFlags: [], missing: ["data"], reason: "" },
  ],
  specs: [{ slug: "s1", title: "S1", claim: null, universe: ["SPY"], bar: "1d",
    signal: "close > sma200", entry: "cross", exit: "cross", direction: "long_only",
    status: "PENDING", hasCode: true, raw: "meta:\n  slug: s1" }],
  runs: Array<RunRow>(
    { slug: "s1", lane: "article", status: "PENDING", netSharpe: 1.5,
      beatsNull: true, date: "2026-02-01", runAt: "2026-02-01T09:00:00Z", flags: ["WEAK: x"], error: null },
    { slug: "nb1", lane: "external", status: "error", netSharpe: null,
      beatsNull: null, date: "2026-03-01", runAt: "2026-03-01T09:00:00Z", flags: [], error: "boom" },
    { slug: "negative", lane: "article", status: "FAILED", netSharpe: -0.04,
      beatsNull: false, date: "2026-02-01", runAt: "2026-02-01T10:00:00Z", flags: [], error: null },
  ),
  reports: { s1: { metrics: [{ label: "Sharpe", strategy: "1.50", benchmark: "0.4" }],
                   text: "full report body" } },
  failed: [{ slug: "f1", error: "exit 1" }],
  catalog: [{ id: "yahoo:SPY", title: "S&P", provider: "yahoo", tags: ["etf"],
    frequency: "daily", coverageStart: "1993-01-29", license: null,
    notes: null, fallback: null }],
  catalogCount: 1,
}));

const originalRuns = [...W.runs];
afterEach(() => W.runs.splice(0, W.runs.length, ...originalRuns));

vi.mock("../src/content/workspace", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/content/workspace")>();
  return { ...orig, workspace: W };
});

function SearchProbe() {
  return <output aria-label="search">{useLocation().search}</output>;
}

describe("URL writes (#40)", () => {
  it("writes the Feed search, stage and source to the URL, and removes defaults", async () => {
    render(<MemoryRouter><Feed /><SearchProbe /></MemoryRouter>);
    await userEvent.type(screen.getByLabelText("Search articles"), "alpha");
    expect(screen.getByLabelText("search")).toHaveTextContent("?q=alpha");
    await userEvent.selectOptions(screen.getByLabelText("Source filter"), "S1");
    expect(screen.getByLabelText("search")).toHaveTextContent("source=S1");
    await userEvent.clear(screen.getByLabelText("Search articles"));
    expect(screen.getByLabelText("search")).not.toHaveTextContent("q=");
  });

  it("writes the Triage minimum score to the URL and removes it at the default", async () => {
    render(<MemoryRouter><Triage /><SearchProbe /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Minimum triage score"), { target: { value: "3" } });
    expect(screen.getByLabelText("search")).toHaveTextContent("?minScore=3");
    fireEvent.change(screen.getByLabelText("Minimum triage score"), { target: { value: "0" } });
    expect(screen.getByLabelText("search").textContent).toBe("");
  });

  it("writes the Catalog search to the URL and removes it when cleared", async () => {
    render(<MemoryRouter><CatalogScreen /><SearchProbe /></MemoryRouter>);
    const search = screen.getByRole("textbox", { name: "Search catalog" });
    await userEvent.type(search, "spy");
    expect(screen.getByLabelText("search")).toHaveTextContent("?q=spy");
    await userEvent.clear(search);
    expect(screen.getByLabelText("search")).not.toHaveTextContent("q=");
  });
});

describe("Feed", () => {
  it("searches by title", async () => {
    render(<MemoryRouter><Feed /></MemoryRouter>);
    expect(screen.getByText("Alpha article")).toBeInTheDocument();
    expect(screen.getByText("triage 5/5")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Search articles"), "alpha");
    expect(screen.queryByText("Other piece")).not.toBeInTheDocument();
    expect(screen.getByText("Alpha article")).toBeInTheDocument();
  });

  it("initializes the source filter from the URL (#40)", () => {
    render(
      <MemoryRouter initialEntries={["/?source=S1"]}>
        <Feed />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Source filter")).toHaveValue("S1");
    expect(screen.getByText("Alpha article")).toBeInTheDocument();
    expect(screen.queryByText("Other piece")).not.toBeInTheDocument();
  });

  it("shows a runnable command when the pipeline has no articles (#41)", () => {
    const articles = W.articles.splice(0);
    try {
      render(<MemoryRouter><Feed /></MemoryRouter>);
      expect(screen.getByText(/No articles yet/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Copy command/ })).toBeInTheDocument();
    } finally {
      W.articles.push(...articles);
    }
  });
});

describe("Triage", () => {
  it("initializes the minimum score from the URL (#40)", () => {
    render(
      <MemoryRouter initialEntries={["/?minScore=5"]}>
        <Triage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Minimum triage score")).toHaveValue("5");
    expect(screen.getAllByText(/\/5/).length).toBe(1);
  });

  it("clamps an out-of-range minimum score from the URL (#40)", () => {
    render(
      <MemoryRouter initialEntries={["/?minScore=99"]}>
        <Triage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Minimum triage score")).toHaveValue("5");
    expect(screen.getByText("MIN SCORE 5")).toBeInTheDocument();
  });
  it("filters by minimum score", () => {
    render(<MemoryRouter><Triage /></MemoryRouter>);
    expect(screen.getByLabelText("Minimum triage score")).toHaveAttribute("max", "5");
    expect(screen.getAllByText(/\/5/).length).toBe(2);
    fireEvent.change(screen.getByLabelText("Minimum triage score"), {
      target: { value: "5" },
    });
    expect(screen.getAllByText(/\/5/).length).toBe(1);
    expect(screen.getByText("Alpha article")).toBeInTheDocument();
    expect(screen.queryByText("Other piece")).not.toBeInTheDocument();
  });
  it("distinguishes an empty filter from an empty pipeline", () => {
    const scores = W.triage.map((row) => row.score);
    W.triage.forEach((row) => { row.score = 2; });
    try {
      render(<MemoryRouter><Triage /></MemoryRouter>);
      fireEvent.change(screen.getByLabelText("Minimum triage score"), { target: { value: "5" } });
      expect(screen.getByText(/No ideas match/)).toBeInTheDocument();
      expect(screen.queryByText(/Nothing triaged yet/)).not.toBeInTheDocument();
    } finally {
      W.triage.forEach((row, index) => { row.score = scores[index]; });
    }
  });
});

describe("Leaderboard", () => {
  const slugs = () => screen.getAllByRole("row").slice(1).map(
    (row) => within(row).getAllByRole("cell")[1].textContent);
  it("keeps missing measurements last in both directions", async () => {
    render(<MemoryRouter><Leaderboard /></MemoryRouter>);
    expect(slugs()).toEqual(["s1", "negative", "nb1"]);
    await userEvent.click(screen.getByRole("button", { name: "Sort by Net Sharpe" }));
    expect(slugs()).toEqual(["negative", "s1", "nb1"]);
    await userEvent.click(screen.getByRole("button", { name: "Sort by Beats null" }));
    expect(slugs().at(-1)).toBe("nb1");
    await userEvent.click(screen.getByRole("button", { name: "Sort by Beats null" }));
    expect(slugs().at(-1)).toBe("nb1");
  });
  it("renders both lanes and sorts", async () => {
    render(<MemoryRouter><Leaderboard /></MemoryRouter>);
    expect(screen.getByText("s1")).toBeInTheDocument();
    expect(screen.getByText("nb1")).toBeInTheDocument();
    const sortBtns = screen.getAllByRole("button", { name: /sort by/i });
    await userEvent.click(sortBtns.find((b) => b.getAttribute("aria-label") === "Sort by Strategy")!);
    expect(screen.getAllByText(/^(s1|nb1)$/)[0].textContent).toBe("nb1");
  });

  it("exports the rows in the active sort order (#42)", async () => {
    exportSpy.csv.mockClear();
    render(<MemoryRouter><Leaderboard /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const [, headers, rows] = exportSpy.csv.mock.calls[0];
    expect(headers).toEqual(["Slug", "Status", "Lane", "Net Sharpe",
                             "Beats Null", "Run Date"]);
    expect(rows.map((row: unknown[]) => row[0]))
      .toEqual(["s1", "negative", "nb1"]);
  });
});

describe("BacktestDetail", () => {
  it("shows the latest article run with the latest report", () => {
    W.runs.push({ ...W.runs[0], date: "2026-04-01", runAt: "2026-04-01T12:00:00Z",
      status: "FAILED", flags: ["NEW WARNING"] });
    // A newer external artifact with the same name must not replace the article run.
    W.runs.push({ ...W.runs[1], slug: "s1", date: "2026-05-01", runAt: "2026-05-01T00:00:00Z" });
    render(<BacktestDetail slug="s1" />);
    expect(screen.getByText(/article lane · 2026-04-01/)).toBeInTheDocument();
    expect(screen.getByText(/NEW WARNING/)).toBeInTheDocument();
    expect(screen.queryByText(/WEAK: x/)).not.toBeInTheDocument();
    expect(screen.getByText(/Latest report/)).toBeInTheDocument();
  });
  it("renders parsed metrics and report text", () => {
    render(<BacktestDetail slug="s1" />);
    expect(screen.getByText("1.50")).toBeInTheDocument();
    expect(screen.getByText(/full report body/)).toBeInTheDocument();
  });
  it("shows a friendly miss for unknown slugs", () => {
    render(<BacktestDetail slug="nope" />);
    expect(screen.getByText(/No backtest run found/)).toBeInTheDocument();
  });
});

describe("run ordering", () => {
  it("orders same-day runs by full timestamps", () => {
    render(<MemoryRouter><Backtests /></MemoryRouter>);
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveTextContent("negative");
    expect(links[0]).toHaveAccessibleName(/latest report/i);
    expect(links[1]).toHaveTextContent("s1");
  });
  it("orders overview runs by full timestamps too", () => {
    render(<MemoryRouter><Overview /></MemoryRouter>);
    const items = within(screen.getAllByRole("list")[1]).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent("negative");
  });
});

describe("Overview stage counts", () => {
  it("shows artifact counts and leaves unknown counts unspecified", () => {
    const stages = snapshot.stages;
    snapshot.stages = stages.map((stage, index) => ({
      ...stage, count: index === 1 ? null : index === 4 ? 3 : index === 6 ? 2 : 0,
    }));
    try {
      render(<MemoryRouter><Overview /></MemoryRouter>);
      const pipeline = within(screen.getAllByRole("list")[0]);
      expect(pipeline.getByText("— — data/pages/")).toBeInTheDocument();
      expect(pipeline.getByText("3 — strategies/")).toBeInTheDocument();
      expect(pipeline.getByText("2 — reports/")).toBeInTheDocument();
    } finally {
      snapshot.stages = stages;
    }
  });
});

describe("loadWorkspace", () => {
  it("degrades to empty on garbage", () => {
    expect(loadWorkspace(null).articles).toEqual([]);
    expect(loadWorkspace(42).runs).toEqual([]);
  });
});

describe("Catalog", () => {
  it("distinguishes a search with no matches and restores results on clear", async () => {
    render(<MemoryRouter><CatalogScreen /></MemoryRouter>);
    const search = screen.getByRole("textbox", { name: "Search catalog" });
    await userEvent.type(search, "no-such-series");
    expect(screen.getByText("No series match your search.")).toBeInTheDocument();
    expect(screen.queryByText(/regenerate the snapshot/)).not.toBeInTheDocument();
    await userEvent.clear(search);
    expect(screen.getByText("yahoo:SPY")).toBeInTheDocument();
  });

  it("initializes the search from the URL (#40)", () => {
    render(<MemoryRouter initialEntries={["/workspace/catalog?q=fred"]}><CatalogScreen /></MemoryRouter>);
    expect(screen.getByRole("textbox", { name: "Search catalog" })).toHaveValue("fred");
  });

  it("keeps the missing-artifact guidance for a genuinely empty catalog", () => {
    const catalog = W.catalog.splice(0);
    try {
      render(<MemoryRouter><CatalogScreen /></MemoryRouter>);
      expect(screen.getByText(/Catalog is empty/)).toBeInTheDocument();
    } finally {
      W.catalog.push(...catalog);
    }
  });

  it("exports coverage, fallback, and license columns (#42)", async () => {
    exportSpy.csv.mockClear();
    render(<MemoryRouter><CatalogScreen /></MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const [, headers, rows] = exportSpy.csv.mock.calls[0];
    expect(headers).toEqual(["ID", "Title", "Provider", "Frequency",
                             "Coverage Start", "Fallback", "License", "Tags"]);
    expect(rows[0]).toEqual(["yahoo:SPY", "S&P", "yahoo", "daily",
                             "1993-01-29", null, null, "etf"]);
  });
});
