import { useMemo } from "react";
import { workspace } from "../../content/workspace";
import { useDocumentTitle } from "../../lib/useDocumentTitle";
import { useQueryState } from "../../lib/useQueryState";
import { exportToCsv, exportToJson } from "../../lib/export";
import CliSnippet from "../../components/CliSnippet";

export default function CatalogScreen() {
  useDocumentTitle("Data Catalog");
  const [q, setQ] = useQueryState("q", "");
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return workspace.catalog;
    return workspace.catalog.filter((c) =>
      `${c.id} ${c.title ?? ""} ${c.tags.join(" ")}`
        .toLowerCase()
        .includes(needle),
    );
  }, [q]);

  return (
    <div>
      <h1 className="text-4xl font-light">Data Catalog</h1>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search series, tags…"
          aria-label="Search catalog"
          className="w-72 border border-line bg-bg px-3 py-2 font-mono text-sm text-ink placeholder:text-dim/60"
        />
        <span className="ml-auto flex items-center gap-3">
          <span className="font-mono text-xs text-dim">
            {rows.length} / {workspace.catalogCount} SERIES
          </span>
          <button
            disabled={rows.length === 0}
            onClick={() =>
              exportToCsv("autoquant-catalog",
                ["ID", "Title", "Provider", "Frequency", "Coverage Start",
                 "Fallback", "License", "Tags"],
                rows.map(c => [c.id, c.title, c.provider, c.frequency,
                               c.coverageStart, c.fallback, c.license,
                               c.tags.join(" ")]))}
            className="border border-line px-3 py-2 font-mono text-[11px] tracking-widest text-dim transition-colors hover:text-ink disabled:opacity-40"
          >
            Export CSV
          </button>
          <button
            disabled={rows.length === 0}
            onClick={() => exportToJson("autoquant-catalog", rows)}
            className="border border-line px-3 py-2 font-mono text-[11px] tracking-widest text-dim transition-colors hover:text-ink disabled:opacity-40"
          >
            Export JSON
          </button>
        </span>
      </div>

      {rows.length === 0 ? (
        workspace.catalog.length === 0 ? (
          <div className="mt-16">
            <CliSnippet
              command="uv run python catalog.py fetch DGS10 && uv run python scripts/web_snapshot.py"
              description="Catalog is empty — regenerate the snapshot from catalog.json."
            />
          </div>
        ) : (
          <p className="mt-16 border border-dashed border-line p-12 text-center text-dim">
            No series match your search.
          </p>
        )
      ) : (
        <ol className="mt-8 border-t border-line">
          {rows.map((c) => (
            <li key={c.id} className="border-b border-line py-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="font-mono text-sm text-ink">{c.id}</span>
                <span className="flex items-center gap-2">
                  <span className="border border-line px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-dim">
                    {c.provider}
                  </span>
                  {c.frequency && (
                    <span className="font-mono text-[11px] text-dim">{c.frequency}</span>
                  )}
                </span>
              </div>
              {c.title && <p className="mt-1 text-sm">{c.title}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {c.coverageStart && (
                  <span className="font-mono text-[11px] text-dim">
                    from {c.coverageStart}
                  </span>
                )}
                {c.fallback && (
                  <span className="border border-line px-2 py-0.5 font-mono text-[10px] text-dim">
                    fallback: {c.fallback}
                  </span>
                )}
                {c.tags.map((t, ti) => (
                  <span key={`${t}-${ti}`} className="border border-line px-2 py-0.5 font-mono text-[10px] text-dim">
                    #{t}
                  </span>
                ))}
              </div>
              {c.notes && <p className="mt-2 max-w-3xl text-xs text-dim">{c.notes}</p>}
              {c.license && (
                <p className="mt-1 font-mono text-[10px] text-dim/70">{c.license}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
