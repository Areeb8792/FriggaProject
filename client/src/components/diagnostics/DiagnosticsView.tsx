import { AlertTriangle, Info, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AnalysisResult, CoverageMetadata } from '../../../../shared/types';

type DiagnosticCategoryFilter =
  | 'issues'
  | 'unresolved'
  | 'ambiguous'
  | 'shadowed'
  | 'unsupported'
  | 'parse'
  | 'boundary'
  | 'external';

interface DiagnosticRow {
  id: string;
  category: Exclude<DiagnosticCategoryFilter, 'issues'>;
  badge: string;
  file: string;
  line: number;
  column: number;
  target: string;
  message: string;
}

interface DiagnosticsViewProps {
  analysis: AnalysisResult;
  coverage: CoverageMetadata;
  onSelectFile: (filePath: string) => void;
}

export function DiagnosticsView({ analysis, coverage, onSelectFile }: DiagnosticsViewProps) {
  const [category, setCategory] = useState<DiagnosticCategoryFilter>('issues');
  const [search, setSearch] = useState<string>('');

  const rows: DiagnosticRow[] = useMemo(() => {
    const items: DiagnosticRow[] = [];

    analysis.unresolvedImports.forEach((issue, idx) => {
      items.push({
        id: `unresolved:${idx}:${issue.from}:${issue.line}`,
        category: 'unresolved',
        badge: 'Unresolved',
        file: issue.from,
        line: issue.line,
        column: issue.column,
        target: issue.specifier,
        message: issue.message,
      });
    });

    analysis.ambiguousImports.forEach((issue, idx) => {
      items.push({
        id: `ambiguous:${idx}:${issue.from}:${issue.line}`,
        category: 'ambiguous',
        badge: 'Ambiguous',
        file: issue.from,
        line: issue.line,
        column: issue.column,
        target: issue.specifier,
        message: issue.message,
      });
    });

    analysis.resolutionWarnings.forEach((warn, idx) => {
      items.push({
        id: `shadowed:${idx}:${warn.from}:${warn.line}`,
        category: 'shadowed',
        badge: 'Shadowed',
        file: warn.from,
        line: warn.line,
        column: warn.column,
        target: `${warn.specifier} -> ${warn.resolvedTo}`,
        message: warn.message,
      });
    });

    analysis.unsupportedForms.forEach((form, idx) => {
      items.push({
        id: `unsupported:${idx}:${form.from}:${form.line}`,
        category: 'unsupported',
        badge: form.kind,
        file: form.from,
        line: form.line,
        column: form.column,
        target: form.text,
        message: form.message,
      });
    });

    analysis.parseFailures.forEach((failure, idx) => {
      items.push({
        id: `parse:${idx}:${failure.path}:${failure.line}`,
        category: 'parse',
        badge: `TS${failure.code}`,
        file: failure.path,
        line: failure.line,
        column: failure.column,
        target: failure.path,
        message: failure.message,
      });
    });

    [
      ...analysis.rootEscapeImports,
      ...analysis.aliasImports,
      ...analysis.unsupportedSchemeImports,
    ].forEach((issue, idx) => {
      items.push({
        id: `boundary:${idx}:${issue.from}:${issue.line}`,
        category: 'boundary',
        badge: issue.category,
        file: issue.from,
        line: issue.line,
        column: issue.column,
        target: issue.specifier,
        message: issue.message,
      });
    });

    analysis.externalImports.forEach((issue, idx) => {
      items.push({
        id: `external:${idx}:${issue.from}:${issue.line}`,
        category: 'external',
        badge: 'External package',
        file: issue.from,
        line: issue.line,
        column: issue.column,
        target: issue.specifier,
        message: issue.message,
      });
    });

    return items;
  }, [analysis]);

  const counts = useMemo(() => {
    const issueRows = rows.filter((row) => row.category !== 'external');
    return {
      issues: issueRows.length,
      unresolved: analysis.unresolvedImports.length,
      ambiguous: analysis.ambiguousImports.length,
      shadowed: analysis.resolutionWarnings.length,
      unsupported: analysis.unsupportedForms.length,
      parse: analysis.parseFailures.length,
      boundary:
        analysis.rootEscapeImports.length +
        analysis.aliasImports.length +
        analysis.unsupportedSchemeImports.length,
      external: analysis.externalImports.length,
    };
  }, [analysis, rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (category === 'issues' && row.category === 'external') return false;
      if (category !== 'issues' && row.category !== category) return false;
      if (!q) return true;
      return (
        row.file.toLowerCase().includes(q) ||
        row.target.toLowerCase().includes(q) ||
        row.message.toLowerCase().includes(q) ||
        row.badge.toLowerCase().includes(q)
      );
    });
  }, [rows, category, search]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      {(analysis.truncated || !coverage.complete) && (
        <div className="banner banner--warn">
          <div className="banner-content">
            <AlertTriangle size={15} aria-hidden="true" />
            <div>
              {!coverage.complete && (
                <div>
                  {coverage.partialReason ?? 'Repository coverage is partial.'} Unresolved imports may
                  reference files outside the {coverage.analyzedFiles}-file analyzed subset.
                </div>
              )}
              {analysis.truncationReasons.map((reason) => (
                <div key={reason}>{reason}</div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="subcard">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.6rem',
            flexWrap: 'wrap',
            marginBottom: '0.65rem',
          }}
        >
          <div className="segmented" role="group" aria-label="Diagnostic categories">
            {(
              [
                ['issues', `Issues (${counts.issues})`],
                ['unresolved', `Unresolved (${counts.unresolved})`],
                ['ambiguous', `Ambiguous (${counts.ambiguous})`],
                ['shadowed', `Shadowed (${counts.shadowed})`],
                ['unsupported', `Unsupported (${counts.unsupported})`],
                ['parse', `Parse (${counts.parse})`],
                ['boundary', `Alias / Escape (${counts.boundary})`],
                ['external', `External (${counts.external})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`segmented-btn ${category === key ? 'segmented-btn--active' : ''}`}
                onClick={() => setCategory(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="search-box" style={{ minWidth: '220px' }}>
            <Search className="search-box-icon" size={13} aria-hidden="true" />
            <input
              type="search"
              className="search-input"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search diagnostics..."
              aria-label="Search diagnostics"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            No items in this category{search.trim() ? ` matching "${search}"` : ''}.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kind</th>
                  <th>Source File</th>
                  <th>Location</th>
                  <th>Target / Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span
                        className={`pill ${
                          item.category === 'parse'
                            ? 'pill--error'
                            : item.category === 'external'
                              ? ''
                              : 'pill--warn'
                        }`}
                      >
                        {item.badge}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => onSelectFile(item.file)}
                      >
                        <span className="mono">{item.file}</span>
                      </button>
                    </td>
                    <td className="mono">
                      L{item.line}:C{item.column}
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: '0.77rem', fontWeight: 600 }}>
                        {item.target}
                      </div>
                      <div className="muted" style={{ fontSize: '0.75rem' }}>
                        {item.message}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <section className="subcard" aria-labelledby="scope-limitations-heading">
        <h3 id="scope-limitations-heading" className="subcard-title">
          <span>
            <Info size={14} style={{ marginRight: '0.35rem' }} aria-hidden="true" />
            Analysis Scope &amp; Known Limitations
          </span>
        </h3>
        <ul className="list-clean muted" style={{ fontSize: '0.8rem' }}>
          <li>
            <strong>Path-only module resolution:</strong> Probing follows exact path, ESM
            <code>.js → .ts/.tsx</code> fallback, extensionless <code>.ts/.tsx/.js/.jsx</code>, and
            <code>/index.*</code> rules without executing bundler configs.
          </li>
          <li>
            <strong>No <code>package.json</code> <code>main</code> / <code>exports</code> or full <code>tsconfig</code> aliases:</strong> Directory imports probe <code>index.*</code> even if a local <code>package.json</code> specifies a custom <code>main</code> entrypoint (verified on <code>pricing/package.json</code>), and alias prefixes like <code>@/</code> or <code>~/</code> are reported separately.
          </li>
          <li>
            <strong>Dynamic &amp; CommonJS forms:</strong> Runtime <code>import(...)</code>,{' '}
            <code>require(...)</code>, <code>import = require(...)</code>, and <code>export =</code>{' '}
            are surfaced in diagnostics rather than guessed statically.
          </li>
          <li>
            <strong>Bounded GitHub snapshots:</strong> Unauthenticated/server ingestion caps at 30
            source files per repository and pins every file to the same default-branch commit SHA.
          </li>
        </ul>
      </section>
    </div>
  );
}
