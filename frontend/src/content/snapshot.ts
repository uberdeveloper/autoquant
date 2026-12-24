/** Typed view of scripts/web_snapshot.py's landing snapshot. The loader
 * never throws: a missing or malformed snapshot degrades to a valid empty
 * one so the landing always renders (empty states, never fake content).
 * Workspace data lives in workspace.json and is imported lazily by the
 * workspace screens (#39). */

export interface Counts { articles: number; triaged: number; specs: number; backtests: number; external: number; }
export interface Stage { index: string; name: string; description: string; artifact: string; doc: string; count?: number | null; }
export interface ChainStage { kind: "article" | "spec" | "code" | "report"; title: string; body: string; repoPath: string; }
export interface Chain { slug: string; title: string; stages: ChainStage[]; }
export interface ArchiveRow { slug: string; source: string; lane: "article" | "external"; status: string | null; netSharpe: number | null; beatsNull: boolean | null; date: string; runAt?: string; }
export interface Headline { slug: string; metrics: { label: string; strategy: string; benchmark: string }[]; }
export interface CatalogInfo { series: number; providers: string[]; }
export interface Snapshot { generatedAt: string; counts: Counts; stages: Stage[]; chains: Chain[]; archive: ArchiveRow[]; headline: Headline | null; catalog: CatalogInfo; }

export const emptySnapshot = (): Snapshot => ({
  generatedAt: "",
  counts: { articles: 0, triaged: 0, specs: 0, backtests: 0, external: 0 },
  stages: [],
  chains: [],
  archive: [],
  headline: null,
  catalog: { series: 0, providers: [] },
});

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nullableFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const CHAIN_KINDS = new Set<ChainStage["kind"]>(["article", "spec", "code", "report"]);

function validStages(value: unknown): Stage[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((s) => ({
    index: str(s.index),
    name: str(s.name),
    description: str(s.description),
    artifact: str(s.artifact),
    doc: str(s.doc),
    count: nullableFiniteNumber(s.count),
  }));
}

function validChainStages(value: unknown): ChainStage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isObject)
    .filter((st): st is Record<string, unknown> & { kind: ChainStage["kind"] } =>
      typeof st.kind === "string" && CHAIN_KINDS.has(st.kind as ChainStage["kind"]))
    .map((st) => ({
      kind: st.kind,
      title: str(st.title),
      body: str(st.body),
      repoPath: str(st.repoPath),
    }));
}

function validChains(value: unknown): Chain[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((c) => ({
    slug: str(c.slug),
    title: str(c.title),
    stages: validChainStages(c.stages),
  }));
}

function validArchive(value: unknown): ArchiveRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((r) => ({
    slug: str(r.slug),
    source: str(r.source),
    lane: r.lane === "external" ? "external" : "article",
    status: nullableStr(r.status),
    netSharpe: nullableFiniteNumber(r.netSharpe),
    beatsNull: typeof r.beatsNull === "boolean" ? r.beatsNull : null,
    date: str(r.date),
    runAt: typeof r.runAt === "string" ? r.runAt : undefined,
  }));
}

function validHeadline(value: unknown): Headline | null {
  if (!isObject(value) || typeof value.slug !== "string" || !Array.isArray(value.metrics)) {
    return null;
  }
  const metrics = value.metrics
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
  return { slug: value.slug, metrics };
}

export function loadSnapshot(raw: unknown): Snapshot {
  if (!isObject(raw)) return emptySnapshot();
  const base = emptySnapshot();
  const rawCounts = isObject(raw.counts) ? raw.counts : {};
  const rawCatalog = isObject(raw.catalog) ? raw.catalog : {};
  return {
    generatedAt: str(raw.generatedAt),
    counts: {
      articles: finiteNumber(rawCounts.articles, base.counts.articles),
      triaged: finiteNumber(rawCounts.triaged, base.counts.triaged),
      specs: finiteNumber(rawCounts.specs, base.counts.specs),
      backtests: finiteNumber(rawCounts.backtests, base.counts.backtests),
      external: finiteNumber(rawCounts.external, base.counts.external),
    },
    stages: validStages(raw.stages),
    chains: validChains(raw.chains),
    archive: validArchive(raw.archive),
    headline: validHeadline(raw.headline),
    catalog: {
      series: finiteNumber(rawCatalog.series, 0),
      providers: Array.isArray(rawCatalog.providers)
        ? rawCatalog.providers.filter((p): p is string => typeof p === "string")
        : [],
    },
  };
}

/** Vite static import of the generated JSON. Run scripts/web_snapshot.py first. */
import generated from "./snapshot.json";
export const snapshot: Snapshot = loadSnapshot(generated);
