/**
 * Shared API and domain contracts used by server, client, and analysis modules.
 */

export type DatabaseConnectionState =
  | 'disconnected'
  | 'connected'
  | 'connecting'
  | 'disconnecting';

export interface DatabaseStatus {
  state: DatabaseConnectionState;
  readyState: number;
  configured: boolean;
  message: string;
}

export interface HealthResponse {
  ok: true;
  service: 'repolens';
  status: 'alive';
  timestamp: string;
  uptimeSeconds: number;
}

export interface ReadyResponse {
  ok: boolean;
  service: 'repolens';
  status: 'ready' | 'unavailable';
  timestamp: string;
  database: DatabaseStatus;
  note: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
}

export interface ApiErrorResponse {
  ok: false;
  success: false;
  error: ApiErrorBody;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  warnings: string[];
}

export interface WorkspaceProjectSummary {
  id: string;
  name: string;
  kind: 'sample' | 'repository';
  description: string;
  status: 'pending-milestone' | 'ready';
}

/**
 * Static dependency analysis contracts (Milestone 2).
 * Every claim is derived from static syntax parsing, never code execution.
 */

export interface SourceFileInput {
  /** Repository-relative path (normalized to POSIX format during analysis). */
  path: string;
  /** Raw UTF-8 source text; never executed. */
  content: string;
}

export type SupportedLanguage = 'typescript' | 'tsx' | 'javascript' | 'jsx' | 'unknown';

export interface AnalyzedFileNode {
  /** Normalized repository-relative POSIX path, e.g. "src/app.ts". */
  path: string;
  language: SupportedLanguage;
  hasParseError: boolean;
}

export interface ImportLocation {
  /** 1-based line number of the original import or export statement. */
  line: number;
  /** 1-based column number of the original import or export statement. */
  column: number;
  /** Original module specifier as written in source code. */
  specifier: string;
}

export type DependencyEvidenceKind = 'static-import' | 're-export';

export interface ImportEvidence extends ImportLocation {
  kind: DependencyEvidenceKind;
  /** True when the syntax is purely type-only (e.g. `import type`, `export type`). */
  typeOnly: boolean;
}

export interface StaticDependencyEdge {
  /** Importer file path (normalized POSIX). */
  from: string;
  /** Imported file path (normalized POSIX). */
  to: string;
  /** First sorted evidence site for quick display. */
  location: ImportLocation;
  /** Primary kind (static-import if any site is a static import, otherwise re-export). */
  evidence: DependencyEvidenceKind;
  /** True only if every evidence site between `from` and `to` is type-only. */
  typeOnly: boolean;
  /** All de-duplicated evidence sites between `from` and `to`, deterministically sorted. */
  sites: ImportEvidence[];
}

export type ResolutionCategory =
  | 'resolved'
  | 'external'
  | 'unsupported-scheme'
  | 'alias'
  | 'ambiguous'
  | 'unresolved'
  | 'root-escape';

export interface ReferenceIssue {
  from: string;
  category: Exclude<ResolutionCategory, 'resolved'>;
  specifier: string;
  line: number;
  column: number;
  kind: DependencyEvidenceKind;
  typeOnly: boolean;
  message: string;
  candidates?: string[];
}

export interface ResolutionWarning {
  from: string;
  specifier: string;
  line: number;
  column: number;
  resolvedTo: string;
  shadowedCandidates: string[];
  message: string;
}

export type UnsupportedFormKind =
  | 'dynamic-import'
  | 'commonjs-require'
  | 'import-equals-require'
  | 'export-assignment';

export interface UnsupportedFormDiagnostic {
  from: string;
  kind: UnsupportedFormKind;
  line: number;
  column: number;
  text: string;
  message: string;
}

export interface ParseDiagnostic {
  path: string;
  code: number;
  line: number;
  column: number;
  message: string;
}

export interface DirectedCycleStep {
  from: string;
  to: string;
  line: number;
  column: number;
  specifier: string;
  typeOnly: boolean;
}

export interface DirectedCycle {
  /** Closed contiguous directed walk where nodes[0] === nodes[nodes.length - 1]. */
  nodes: string[];
  /** Number of edges in the cycle (nodes.length - 1). */
  length: number;
  isSelfLoop: boolean;
  steps: DirectedCycleStep[];
}

export interface AnalysisLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxEdges: number;
  maxCycles: number;
  maxCycleLength: number;
  maxCycleSteps: number;
  maxImpactVisited: number;
  maxImpactDepth: number;
}

export interface AnalysisStats {
  fileCount: number;
  edgeCount: number;
  cycleCount: number;
  externalCount: number;
  unsupportedSchemeCount: number;
  unresolvedCount: number;
  aliasCount: number;
  ambiguousCount: number;
  rootEscapeCount: number;
  unsupportedCount: number;
  parseFailureCount: number;
}

export interface AnalysisResult {
  nodes: AnalyzedFileNode[];
  edges: StaticDependencyEdge[];
  externalImports: ReferenceIssue[];
  unsupportedSchemeImports: ReferenceIssue[];
  unresolvedImports: ReferenceIssue[];
  aliasImports: ReferenceIssue[];
  ambiguousImports: ReferenceIssue[];
  rootEscapeImports: ReferenceIssue[];
  resolutionWarnings: ResolutionWarning[];
  unsupportedForms: UnsupportedFormDiagnostic[];
  parseFailures: ParseDiagnostic[];
  cycles: DirectedCycle[];
  truncated: boolean;
  truncationReasons: string[];
  stats: AnalysisStats;
}

export interface ImpactPathStep {
  from: string;
  to: string;
  line: number;
  column: number;
  specifier: string;
  typeOnly: boolean;
}

export interface AffectedFile {
  path: string;
  /** Shortest reverse-import hop distance from the target file (1 = direct). */
  distance: number;
  /** Shortest explanation path in import direction: [affectedFile, ..., targetFile]. */
  pathInImportDirection: string[];
  /** Edge evidence along pathInImportDirection. */
  steps: ImpactPathStep[];
}

export interface ImpactResult {
  target: string;
  direct: AffectedFile[];
  indirect: AffectedFile[];
  directPaths: string[];
  indirectPaths: string[];
  excludedSelf: true;
  truncated: boolean;
  truncationReason?: string;
  note: string;
}

/**
 * Report ingestion, persistence, and API contracts (Phase 3).
 */

export type ReportSource = 'sample' | 'github';

export interface RepositoryMetadata {
  owner: string;
  name: string;
  fullName: string;
  url: string;
  defaultBranch: string;
  commitSha: string;
  primaryLanguage: string | null;
  isPrivate: false;
  description: string | null;
}

export interface SkippedFileCounts {
  excludedPath: number;
  unsupportedExtension: number;
  oversizedFile: number;
  totalBytesBudget: number;
  fileCountLimit: number;
  nonBlobOrSymlink: number;
}

export interface CoverageMetadata {
  complete: boolean;
  totalTreeEntries: number;
  supportedSourceFiles: number;
  analyzedFiles: number;
  skippedFiles: number;
  skippedByReason: SkippedFileCounts;
  treeTruncated: boolean;
  limitReached: string[];
  partialReason?: string;
  rateLimitRemaining?: number;
  rateLimitLimit?: number;
  rateLimitResetAt?: string;
}

export interface ReportDetail {
  id: string;
  source: ReportSource;
  saved: boolean;
  repository: RepositoryMetadata;
  analysis: AnalysisResult;
  coverage: CoverageMetadata;
  engineVersion: string;
  analyzedAt: string;
  analysisDurationMs: number;
  expiresAt: string | null;
}

export interface ReportSummary {
  id: string;
  source: ReportSource;
  repositoryName: string;
  repositoryFullName: string;
  commitSha: string;
  analyzedAt: string;
  fileCount: number;
  edgeCount: number;
  cycleCount: number;
  coverageComplete: boolean;
  analyzedFiles: number;
  supportedSourceFiles: number;
  analysisDurationMs: number;
}

export interface ReportListResponseData {
  items: ReportSummary[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ReportImpactResponseData {
  reportId: string;
  source: ReportSource;
  saved: boolean;
  impact: ImpactResult;
}

/**
 * GitHub OAuth session & account contracts (Phase 7).
 */

export type AuthSessionStatus =
  | 'disabled'
  | 'guest'
  | 'authenticated'
  | 'expired'
  | 'unavailable';

export interface AuthUserSummary {
  githubId: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  profileUrl: string;
}

export interface AuthRetentionInfo {
  guestReportTtlDays: number;
  accountReportTtlDays: number;
  maxReportsPerSession: number;
}

export interface AuthSessionResponse {
  enabled: boolean;
  authenticated: boolean;
  status: AuthSessionStatus;
  login: string | null;
  user: AuthUserSummary | null;
  savedReportCount: number | null;
  sessionExpiresAt: string | null;
  retention: AuthRetentionInfo;
}
