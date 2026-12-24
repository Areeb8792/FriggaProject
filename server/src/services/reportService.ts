import type {
  DatabaseStatus,
  ReportDetail,
  ReportImpactResponseData,
  ReportListResponseData,
  ReportSummary,
} from '../../../shared/types.js';
import type { GitHubConfig, ReportRetentionConfig } from '../config.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  MAX_REPORT_DOCUMENT_BYTES,
  ReportModel,
  type ReportDocumentAttrs,
} from '../models/Report.js';
import {
  ENGINE_VERSION,
  runImpactAnalysis,
  runSampleAnalysis,
  runStaticAnalysis,
} from './analysisService.js';
import type { createGitHubService } from './githubService.js';

export interface StoredReportRecord extends ReportDocumentAttrs {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReportStore {
  saveReport(
    attrs: ReportDocumentAttrs,
    maxReportsPerSession: number,
  ): Promise<StoredReportRecord>;
  listReports(
    sessionHash: string,
    page: number,
    limit: number,
    now: Date,
  ): Promise<{ items: StoredReportRecord[]; total: number }>;
  findReportById(id: string, sessionHash: string, now: Date): Promise<StoredReportRecord | null>;
  deleteReportById(id: string, sessionHash: string, now: Date): Promise<boolean>;
}

function toStoredRecord(doc: {
  _id: { toString(): string };
  sessionHash: string;
  source: ReportDocumentAttrs['source'];
  repository: ReportDocumentAttrs['repository'];
  analysis: ReportDocumentAttrs['analysis'];
  coverage: ReportDocumentAttrs['coverage'];
  engineVersion: string;
  analyzedAt: Date;
  analysisDurationMs: number;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}): StoredReportRecord {
  return {
    id: doc._id.toString(),
    sessionHash: doc.sessionHash,
    source: doc.source,
    repository: doc.repository,
    analysis: doc.analysis,
    coverage: doc.coverage,
    engineVersion: doc.engineVersion,
    analyzedAt: doc.analyzedAt,
    analysisDurationMs: doc.analysisDurationMs,
    expiresAt: doc.expiresAt,
    createdAt: doc.createdAt ?? doc.analyzedAt,
    updatedAt: doc.updatedAt ?? doc.analyzedAt,
  };
}

export function createMongooseReportStore(): ReportStore {
  return {
    async saveReport(attrs, maxReportsPerSession) {
      const serializedBytes = Buffer.byteLength(JSON.stringify(attrs), 'utf8');
      if (serializedBytes > MAX_REPORT_DOCUMENT_BYTES) {
        throw new HttpError(
          413,
          'REPORT_TOO_LARGE',
          'Generated analysis report exceeds the storage size limit.',
        );
      }

      const created = await ReportModel.create(attrs);

      // Keep session history bounded deterministically even before TTL cleanup runs.
      const overflow = await ReportModel.find({ sessionHash: attrs.sessionHash })
        .sort({ createdAt: -1, _id: -1 })
        .skip(maxReportsPerSession)
        .select({ _id: 1 })
        .lean();

      if (overflow.length > 0) {
        await ReportModel.deleteMany({
          _id: { $in: overflow.map((doc) => doc._id) },
          sessionHash: attrs.sessionHash,
        });
      }

      return toStoredRecord(created);
    },

    async listReports(sessionHash, page, limit, now) {
      const filter = {
        sessionHash,
        expiresAt: { $gt: now },
      };

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ReportModel.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(limit)
          .select({
            _id: 1,
            sessionHash: 1,
            source: 1,
            'repository.owner': 1,
            'repository.name': 1,
            'repository.fullName': 1,
            'repository.url': 1,
            'repository.defaultBranch': 1,
            'repository.commitSha': 1,
            'repository.primaryLanguage': 1,
            'repository.isPrivate': 1,
            'repository.description': 1,
            'analysis.stats': 1,
            coverage: 1,
            engineVersion: 1,
            analyzedAt: 1,
            analysisDurationMs: 1,
            expiresAt: 1,
            createdAt: 1,
            updatedAt: 1,
          })
          .lean(),
        ReportModel.countDocuments(filter),
      ]);

      return {
        items: docs.map((doc) => toStoredRecord(doc as unknown as Parameters<typeof toStoredRecord>[0])),
        total,
      };
    },

    async findReportById(id, sessionHash, now) {
      const doc = await ReportModel.findOne({
        _id: id,
        sessionHash,
        expiresAt: { $gt: now },
      }).lean();

      if (!doc) {
        return null;
      }
      return toStoredRecord(doc as unknown as Parameters<typeof toStoredRecord>[0]);
    },

    async deleteReportById(id, sessionHash, now) {
      const result = await ReportModel.deleteOne({
        _id: id,
        sessionHash,
        expiresAt: { $gt: now },
      });
      return (result.deletedCount ?? 0) > 0;
    },
  };
}

function mapRecordToDetail(record: StoredReportRecord, saved: boolean): ReportDetail {
  return {
    id: record.id,
    source: record.source,
    saved,
    repository: record.repository,
    analysis: record.analysis,
    coverage: record.coverage,
    engineVersion: record.engineVersion,
    analyzedAt: record.analyzedAt.toISOString(),
    analysisDurationMs: record.analysisDurationMs,
    expiresAt: record.expiresAt.toISOString(),
  };
}

function mapRecordToSummary(record: StoredReportRecord): ReportSummary {
  return {
    id: record.id,
    source: record.source,
    repositoryName: record.repository.name,
    repositoryFullName: record.repository.fullName,
    commitSha: record.repository.commitSha,
    analyzedAt: record.analyzedAt.toISOString(),
    fileCount: record.analysis.stats.fileCount,
    edgeCount: record.analysis.stats.edgeCount,
    cycleCount: record.analysis.stats.cycleCount,
    coverageComplete: record.coverage.complete,
    analyzedFiles: record.coverage.analyzedFiles,
    supportedSourceFiles: record.coverage.supportedSourceFiles,
    analysisDurationMs: record.analysisDurationMs,
  };
}

export interface ReportServiceDependencies {
  store: ReportStore;
  githubService: ReturnType<typeof createGitHubService>;
  githubConfig: GitHubConfig;
  retentionConfig: ReportRetentionConfig;
  getDatabaseStatus: () => DatabaseStatus;
  now?: () => Date;
}

export function createReportService(deps: ReportServiceDependencies) {
  const now = deps.now ?? (() => new Date());

  function isDatabaseReady(): boolean {
    return deps.getDatabaseStatus().state === 'connected';
  }

  function requireDatabaseReady(): void {
    if (!isDatabaseReady()) {
      throw new HttpError(
        503,
        'DATABASE_UNAVAILABLE',
        'MongoDB is currently unavailable. Saved report history cannot be accessed.',
      );
    }
  }

  function buildExpiryDate(baseTime: Date, isAuthenticated = false): Date {
    const ttlDays = isAuthenticated
      ? deps.retentionConfig.accountReportTtlDays
      : deps.retentionConfig.reportTtlDays;
    return new Date(baseTime.getTime() + ttlDays * 24 * 60 * 60 * 1000);
  }

  async function persistOrReturnTransient(
    attrs: ReportDocumentAttrs,
    baseWarnings: string[],
  ): Promise<{ detail: ReportDetail; saved: boolean; warnings: string[] }> {
    const warnings = [...baseWarnings];

    if (!isDatabaseReady()) {
      warnings.push(
        'MongoDB is unavailable; returning a transient analysis result that was not saved.',
      );
      return {
        saved: false,
        warnings,
        detail: {
          id: attrs.source === 'sample' ? 'sample-transient' : 'github-transient',
          source: attrs.source,
          saved: false,
          repository: attrs.repository,
          analysis: attrs.analysis,
          coverage: attrs.coverage,
          engineVersion: attrs.engineVersion,
          analyzedAt: attrs.analyzedAt.toISOString(),
          analysisDurationMs: attrs.analysisDurationMs,
          expiresAt: null,
        },
      };
    }

    try {
      const savedRecord = await deps.store.saveReport(
        attrs,
        deps.retentionConfig.maxReportsPerSession,
      );
      return {
        saved: true,
        warnings,
        detail: mapRecordToDetail(savedRecord, true),
      };
    } catch (error) {
      if (error instanceof HttpError) {
        throw error;
      }
      warnings.push(
        'Database persistence failed; returning a transient analysis result that was not saved.',
      );
      return {
        saved: false,
        warnings,
        detail: {
          id: attrs.source === 'sample' ? 'sample-transient' : 'github-transient',
          source: attrs.source,
          saved: false,
          repository: attrs.repository,
          analysis: attrs.analysis,
          coverage: attrs.coverage,
          engineVersion: attrs.engineVersion,
          analyzedAt: attrs.analyzedAt.toISOString(),
          analysisDurationMs: attrs.analysisDurationMs,
          expiresAt: null,
        },
      };
    }
  }

  async function createReport(
    sessionHash: string,
    input: { source: 'sample' } | { source: 'github'; repositoryUrl: string },
    options: { isAuthenticated?: boolean } = {},
  ): Promise<{ detail: ReportDetail; saved: boolean; warnings: string[] }> {
    const analyzedAt = now();
    const expiresAt = buildExpiryDate(analyzedAt, Boolean(options.isAuthenticated));

    if (input.source === 'sample') {
      const sample = runSampleAnalysis();
      return persistOrReturnTransient(
        {
          sessionHash,
          source: 'sample',
          repository: sample.repository,
          analysis: sample.analysis,
          coverage: sample.coverage,
          engineVersion: ENGINE_VERSION,
          analyzedAt,
          analysisDurationMs: sample.durationMs,
          expiresAt,
        },
        [],
      );
    }

    const fetched = await deps.githubService.fetchRepositoryForAnalysis(
      input.repositoryUrl,
      deps.githubConfig,
    );
    const snapshot = runStaticAnalysis(fetched.files);
    const warnings = [...fetched.warnings];
    if (snapshot.analysis.truncated) {
      warnings.push(...snapshot.analysis.truncationReasons);
    }

    return persistOrReturnTransient(
      {
        sessionHash,
        source: 'github',
        repository: fetched.repository,
        analysis: snapshot.analysis,
        coverage: fetched.coverage,
        engineVersion: ENGINE_VERSION,
        analyzedAt,
        analysisDurationMs: snapshot.durationMs,
        expiresAt,
      },
      warnings,
    );
  }

  async function listReports(
    sessionHash: string,
    page: number,
    limit: number,
  ): Promise<ReportListResponseData> {
    requireDatabaseReady();
    const { items, total } = await deps.store.listReports(sessionHash, page, limit, now());
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return {
      items: items.map(mapRecordToSummary),
      page,
      limit,
      total,
      totalPages,
    };
  }

  async function getReportById(sessionHash: string, reportId: string): Promise<ReportDetail> {
    requireDatabaseReady();
    const record = await deps.store.findReportById(reportId, sessionHash, now());
    if (!record) {
      throw new HttpError(
        404,
        'REPORT_NOT_FOUND',
        'Report not found, expired, or inaccessible for this session.',
      );
    }
    return mapRecordToDetail(record, true);
  }

  async function getReportImpact(
    sessionHash: string,
    reportId: string,
    filePath: string,
  ): Promise<{ data: ReportImpactResponseData; warnings: string[] }> {
    if (reportId === 'sample' || reportId === 'sample-transient') {
      const sample = runSampleAnalysis();
      const impact = runImpactAnalysis(sample.analysis, filePath);
      return {
        data: {
          reportId,
          source: 'sample',
          saved: false,
          impact,
        },
        warnings:
          reportId === 'sample-transient' && !isDatabaseReady()
            ? ['Computed from built-in sample because MongoDB is unavailable.']
            : [],
      };
    }

    requireDatabaseReady();
    const record = await deps.store.findReportById(reportId, sessionHash, now());
    if (!record) {
      throw new HttpError(
        404,
        'REPORT_NOT_FOUND',
        'Report not found, expired, or inaccessible for this session.',
      );
    }

    const impact = runImpactAnalysis(record.analysis, filePath);
    return {
      data: {
        reportId: record.id,
        source: record.source,
        saved: true,
        impact,
      },
      warnings: [],
    };
  }

  async function deleteReport(sessionHash: string, reportId: string): Promise<void> {
    requireDatabaseReady();
    const deleted = await deps.store.deleteReportById(reportId, sessionHash, now());
    if (!deleted) {
      throw new HttpError(
        404,
        'REPORT_NOT_FOUND',
        'Report not found, expired, or inaccessible for this session.',
      );
    }
  }

  async function reanalyzeReport(
    sessionHash: string,
    reportId: string,
    options: { isAuthenticated?: boolean } = {},
  ): Promise<{ detail: ReportDetail; saved: boolean; warnings: string[] }> {
    requireDatabaseReady();
    const existing = await deps.store.findReportById(reportId, sessionHash, now());
    if (!existing) {
      throw new HttpError(
        404,
        'REPORT_NOT_FOUND',
        'Report not found, expired, or inaccessible for this session.',
      );
    }
    if (existing.source !== 'github') {
      throw new HttpError(
        400,
        'CANNOT_REANALYZE_SAMPLE',
        'Only saved GitHub repository reports can be reanalyzed.',
      );
    }

    return createReport(
      sessionHash,
      {
        source: 'github',
        repositoryUrl: existing.repository.url,
      },
      options,
    );
  }

  return {
    createReport,
    listReports,
    getReportById,
    getReportImpact,
    deleteReport,
    reanalyzeReport,
  };
}
