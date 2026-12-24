import type { AuthSessionResponse, ReportDetail } from '../../../../shared/types';
import type { ServiceStatusSnapshot } from '../../api/status';

interface StatusBarProps {
  statusSnapshot: ServiceStatusSnapshot | null;
  authSession: AuthSessionResponse | null;
  report: ReportDetail | null;
  isAnalyzing: boolean;
  analyzingLabel: string | null;
}

export function StatusBar({
  statusSnapshot,
  authSession,
  report,
  isAnalyzing,
  analyzingLabel,
}: StatusBarProps) {
  const apiState = !statusSnapshot
    ? 'API CHECKING'
    : statusSnapshot.health && !statusSnapshot.error
      ? 'API ONLINE'
      : 'API OFFLINE';

  const dbState = !statusSnapshot
    ? 'DB CHECKING'
    : statusSnapshot.ready?.status === 'ready'
      ? 'DB CONNECTED'
      : statusSnapshot.ready
        ? `DB ${statusSnapshot.ready.database.state.toUpperCase()}`
        : 'DB OFFLINE';

  const parseStatus = isAnalyzing
    ? `ANALYZING ${analyzingLabel ? analyzingLabel.toUpperCase() : 'REPOSITORY'}`
    : report
      ? report.analysis.parseFailures.length > 0
        ? `STATIC IMPORT EVIDENCE · ${report.analysis.parseFailures.length} PARSE ${report.analysis.parseFailures.length === 1 ? 'ERROR' : 'ERRORS'}`
        : 'STATIC IMPORT EVIDENCE'
      : 'STATIC AST ENGINE READY';

  const coverageStatus = !report
    ? 'NO REPOSITORY LOADED'
    : report.coverage.complete
      ? 'COMPLETE COVERAGE'
      : `PARTIAL COVERAGE · ${report.coverage.analyzedFiles}/${report.coverage.supportedSourceFiles} FILES`;

  const identityLabel = !authSession
    ? 'SESSION CHECKING'
    : authSession.authenticated && authSession.user
      ? `@${authSession.user.login.toUpperCase()}`
      : authSession.status === 'unavailable'
        ? 'AUTH OFFLINE'
        : 'GUEST SESSION';

  return (
    <footer className="statusbar mono" aria-label="Workspace telemetry bar">
      <span>{parseStatus}</span>
      <span>
        {apiState} · {dbState} · {identityLabel}
      </span>
      <span>
        {report ? `${report.repository.fullName} · ` : ''}
        {coverageStatus}
      </span>
    </footer>
  );
}
