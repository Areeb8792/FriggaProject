import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';
import type {
  AnalysisResult,
  CoverageMetadata,
  ReportSource,
  RepositoryMetadata,
} from '../../../shared/types.js';

export const MAX_REPORT_DOCUMENT_BYTES = 4 * 1024 * 1024;

export interface ReportDocumentAttrs {
  sessionHash: string;
  source: ReportSource;
  repository: RepositoryMetadata;
  analysis: AnalysisResult;
  coverage: CoverageMetadata;
  engineVersion: string;
  analyzedAt: Date;
  analysisDurationMs: number;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export type ReportDocument = HydratedDocument<ReportDocumentAttrs>;

const repositorySchema = new Schema<RepositoryMetadata>(
  {
    owner: { type: String, required: true },
    name: { type: String, required: true },
    fullName: { type: String, required: true },
    url: { type: String, required: true },
    defaultBranch: { type: String, required: true },
    commitSha: { type: String, required: true },
    primaryLanguage: { type: String, default: null },
    isPrivate: { type: Boolean, required: true, default: false },
    description: { type: String, default: null },
  },
  { _id: false },
);

const coverageSchema = new Schema<CoverageMetadata>(
  {
    complete: { type: Boolean, required: true },
    totalTreeEntries: { type: Number, required: true },
    supportedSourceFiles: { type: Number, required: true },
    analyzedFiles: { type: Number, required: true },
    skippedFiles: { type: Number, required: true },
    skippedByReason: {
      excludedPath: { type: Number, required: true },
      unsupportedExtension: { type: Number, required: true },
      oversizedFile: { type: Number, required: true },
      totalBytesBudget: { type: Number, required: true },
      fileCountLimit: { type: Number, required: true },
      nonBlobOrSymlink: { type: Number, required: true },
    },
    treeTruncated: { type: Boolean, required: true },
    limitReached: { type: [String], required: true, default: [] },
    partialReason: { type: String },
    rateLimitRemaining: { type: Number },
    rateLimitLimit: { type: Number },
    rateLimitResetAt: { type: String },
  },
  { _id: false },
);

const reportSchema = new Schema<ReportDocumentAttrs>(
  {
    sessionHash: { type: String, required: true },
    source: { type: String, enum: ['sample', 'github'], required: true },
    repository: { type: repositorySchema, required: true },
    analysis: { type: Schema.Types.Mixed, required: true },
    coverage: { type: coverageSchema, required: true },
    engineVersion: { type: String, required: true },
    analyzedAt: { type: Date, required: true },
    analysisDurationMs: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    collection: 'reports',
  },
);

reportSchema.index({ sessionHash: 1, createdAt: -1 });
reportSchema.index({
  'repository.owner': 1,
  'repository.name': 1,
  'repository.commitSha': 1,
});
reportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ReportModel: Model<ReportDocumentAttrs> =
  (mongoose.models.Report as Model<ReportDocumentAttrs> | undefined) ??
  mongoose.model<ReportDocumentAttrs>('Report', reportSchema);
