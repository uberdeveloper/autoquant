/** Typed view of workspace.json (scripts/web_snapshot.py). Same
 * degrade-to-empty contract as the landing loader. Imported only by the
 * lazily-loaded workspace screens, so the landing does not ship it (#39). */
import generated from "./workspace.json";

export interface Article { slug: string | null; title: string | null; source: string | null; url: string | null; posted: string | null; stage: string | null; blurb: string; triageScore: number | null; }
export interface TriageRow { slug: string | null; title: string | null; url: string | null; claim: string; assetClass: string | null; score: number | null; redFlags: string[]; missing: string[]; reason: string; }
export interface SpecSummary { slug: string; title: string | null; claim: string | null; universe: string[]; bar: string | null; signal: string | null; entry: string | null; exit: string | null; direction: string | null; status: string | null; hasCode: boolean; raw: string; rawTruncated?: boolean; }
export interface RunRow { slug: string | null; lane: "article" | "external"; status: string | null; netSharpe: number | null; beatsNull: boolean | null; date: string; runAt?: string; repo?: string; artifactPath?: string; artifactKey?: string; flags: string[]; error: string | null; }
export interface Report { metrics: { label: string; strategy: string; benchmark: string }[]; text: string; }
export interface FailedRow { slug: string; error: string; }
export interface CatalogEntry { id: string; title: string | null; provider: string; tags: string[]; frequency: string | null; coverageStart: string | null; license: string | null; notes: string | null; fallback: string | null; }
export interface Workspace {
  articles: Article[]; triage: TriageRow[]; specs: SpecSummary[];
  runs: RunRow[]; reports: Record<string, Report>; failed: FailedRow[];
  catalog: CatalogEntry[]; catalogCount: number;
}

const empty: Workspace = {
  articles: [], triage: [], specs: [], runs: [], reports: {},
  failed: [], catalog: [], catalogCount: 0,
};

/** Full timestamps order same-day runs; later appended rows win timestamp ties.
 * Older snapshots only carry a date, so retain that as a fallback. */
export function newestRuns(runs: RunRow[]): RunRow[] {
  const timestamp = (run: RunRow) => Date.parse(run.runAt || run.date) || 0;
  return [...runs].reverse().sort((a, b) => timestamp(b) - timestamp(a));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function nullableFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function reportsBySlug(value: unknown): Record<string, Report> {
  if (!isObject(value)) return {};
  const out: Record<string, Report> = {};
  for (const [slug, entry] of Object.entries(value)) {
    if (!isObject(entry) || !Array.isArray(entry.metrics)) continue;
    const metrics = entry.metrics
      .filter(isObject)
      .filter(
        (m) =>
          typeof m.label === "string" &&
          typeof m.strategy === "string" &&
          typeof m.benchmark === "string",
      )
      .map((m) => ({
        label: m.label as string,
        strategy: m.strategy as string,
        benchmark: m.benchmark as string,
      }));
    out[slug] = {
      text: str(entry.text),
      metrics,
    };
  }
  return out;
}

export function loadWorkspace(raw: unknown): Workspace {
  if (!isObject(raw)) return empty;
  const specs: SpecSummary[] = (Array.isArray(raw.specs) ? raw.specs : [])
    .filter((s): s is Record<string, unknown> => isObject(s) && typeof s.slug === "string" && s.slug.length > 0)
    .map((s) => ({
      slug: s.slug as string,
      title: nullableStr(s.title),
      claim: nullableStr(s.claim),
      universe: Array.isArray(s.universe)
        ? s.universe.filter((u): u is string => typeof u === "string")
        : typeof s.universe === "string" && s.universe
          ? [s.universe]
          : [],
      bar: nullableStr(s.bar),
      signal: nullableStr(s.signal),
      entry: nullableStr(s.entry),
      exit: nullableStr(s.exit),
      direction: nullableStr(s.direction),
      status: nullableStr(s.status),
      hasCode: s.hasCode === true,
      raw: str(s.raw),
      rawTruncated: typeof s.rawTruncated === "boolean" ? s.rawTruncated : undefined,
    }));
  const articles: Article[] = (Array.isArray(raw.articles) ? raw.articles : [])
    .filter(isObject)
    .map((a) => ({
      slug: nullableStr(a.slug),
      title: nullableStr(a.title),
      source: nullableStr(a.source),
      url: nullableStr(a.url),
      posted: nullableStr(a.posted),
      stage: nullableStr(a.stage),
      blurb: str(a.blurb),
      triageScore: nullableFiniteNumber(a.triageScore),
    }));
  const triage: TriageRow[] = (Array.isArray(raw.triage) ? raw.triage : [])
    .filter(isObject)
    .map((t) => ({
      slug: nullableStr(t.slug),
      title: nullableStr(t.title),
      url: nullableStr(t.url),
      claim: str(t.claim),
      assetClass: nullableStr(t.assetClass),
      score: nullableFiniteNumber(t.score),
      redFlags: stringList(t.redFlags),
      missing: stringList(t.missing),
      reason: str(t.reason),
    }));
  const runs: RunRow[] = (Array.isArray(raw.runs) ? raw.runs : [])
    .filter(isObject)
    .map((r) => ({
      slug: nullableStr(r.slug),
      lane: r.lane === "external" ? "external" : "article",
      status: nullableStr(r.status),
      netSharpe: nullableFiniteNumber(r.netSharpe),
      beatsNull: typeof r.beatsNull === "boolean" ? r.beatsNull : null,
      date: str(r.date),
      runAt: typeof r.runAt === "string" ? r.runAt : undefined,
      repo: typeof r.repo === "string" ? r.repo : undefined,
      artifactPath: typeof r.artifactPath === "string" ? r.artifactPath : undefined,
      artifactKey: typeof r.artifactKey === "string" ? r.artifactKey : undefined,
      flags: stringList(r.flags),
      error: nullableStr(r.error),
    }));
  const failed: FailedRow[] = (Array.isArray(raw.failed) ? raw.failed : [])
    .filter(isObject)
    .map((f) => ({
      slug: str(f.slug),
      error: str(f.error),
    }));
  const catalog: CatalogEntry[] = (Array.isArray(raw.catalog) ? raw.catalog : [])
    .filter(isObject)
    .map((c) => ({
      id: str(c.id),
      title: nullableStr(c.title),
      provider: str(c.provider),
      tags: stringList(c.tags),
      frequency: nullableStr(c.frequency),
      coverageStart: nullableStr(c.coverageStart),
      license: nullableStr(c.license),
      notes: nullableStr(c.notes),
      fallback: nullableStr(c.fallback),
    }));
  return {
    articles,
    triage,
    specs,
    runs,
    reports: reportsBySlug(raw.reports),
    failed,
    catalog,
    catalogCount: typeof raw.catalogCount === "number" && Number.isFinite(raw.catalogCount) ? raw.catalogCount : 0,
  };
}

export const workspace: Workspace = loadWorkspace(generated);
