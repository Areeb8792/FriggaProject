import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ImpactResult,
  ReportDetail,
  ReportListResponseData,
  ReportSummary,
} from '../../../shared/types';
import {
  createReport,
  deleteReport,
  getReportById,
  getReportImpact,
  isAbortError,
  listReports,
  reanalyzeReport,
} from '../api/reports';
import { fetchServiceStatus, type ServiceStatusSnapshot } from '../api/status';
import { describeApiError } from '../utils/formatting';
import type { GraphFilterMode, GraphLayoutMode } from '../utils/graphTransform';
import { validateGitHubRepositoryInput } from '../utils/repoValidation';

export type WorkspaceTab =
  | 'overview'
  | 'dependencies'
  | 'impact'
  | 'cycles'
  | 'diagnostics'
  | 'reports';

export type MobilePane = 'workspace' | 'explorer' | 'inspector';

export interface WorkspaceErrorNotice {
  title: string;
  message: string;
  code?: string;
}

function pickInitialFile(detail: ReportDetail): string | null {
  const nodes = detail.analysis.nodes;
  if (nodes.length === 0) return null;
  if (detail.source === 'sample' && nodes.some((node) => node.path === 'pricing.ts')) {
    return 'pricing.ts';
  }
  const mostImported = [...nodes].sort((a, b) => {
    const inA = detail.analysis.edges.filter((edge) => edge.to === a.path).length;
    const inB = detail.analysis.edges.filter((edge) => edge.to === b.path).length;
    return inB - inA || a.path.localeCompare(b.path);
  })[0];
  return mostImported?.path ?? nodes[0].path;
}

export function useRepoLensWorkspace() {
  const [statusSnapshot, setStatusSnapshot] = useState<ServiceStatusSnapshot | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(true);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('impact');
  const [mobilePane, setMobilePane] = useState<MobilePane>('workspace');

  const [repoInput, setRepoInput] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<WorkspaceErrorNotice | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analyzingLabel, setAnalyzingLabel] = useState<string | null>(null);

  const [report, setReport] = useState<ReportDetail | null>(null);
  const [reportWarnings, setReportWarnings] = useState<string[]>([]);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileSearch, setFileSearch] = useState<string>('');

  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [isLoadingImpact, setIsLoadingImpact] = useState<boolean>(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [highlightedImpactFile, setHighlightedImpactFile] = useState<string | null>(null);

  const [selectedCycleIndex, setSelectedCycleIndex] = useState<number | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [graphFilterMode, setGraphFilterMode] = useState<GraphFilterMode>('all');
  const [graphLayoutMode, setGraphLayoutMode] = useState<GraphLayoutMode>('atlas');
  const [showAllEdgeLabels, setShowAllEdgeLabels] = useState<boolean>(false);

  const [reportsData, setReportsData] = useState<ReportListResponseData | null>(null);
  const [isLoadingReports, setIsLoadingReports] = useState<boolean>(false);
  const [reportsError, setReportsError] = useState<WorkspaceErrorNotice | null>(null);
  const [mutatingReportId, setMutatingReportId] = useState<string | null>(null);

  const analyzeAbortRef = useRef<AbortController | null>(null);
  const analyzeSeqRef = useRef<number>(0);

  const impactAbortRef = useRef<AbortController | null>(null);
  const impactSeqRef = useRef<number>(0);

  const historyAbortRef = useRef<AbortController | null>(null);
  const historySeqRef = useRef<number>(0);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setIsCheckingStatus(true);
    try {
      const next = await fetchServiceStatus(signal);
      if (!signal?.aborted) {
        setStatusSnapshot(next);
      }
    } catch (error) {
      if (isAbortError(error)) return;
    } finally {
      if (!signal?.aborted) {
        setIsCheckingStatus(false);
      }
    }
  }, []);

  const refreshHistory = useCallback(async (page = 1) => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const reqSeq = ++historySeqRef.current;

    setIsLoadingReports(true);
    setReportsError(null);
    try {
      const data = await listReports(page, 12, controller.signal);
      if (reqSeq !== historySeqRef.current || controller.signal.aborted) return;
      setReportsData(data);
    } catch (error) {
      if (isAbortError(error) || reqSeq !== historySeqRef.current) return;
      setReportsError(describeApiError(error));
    } finally {
      if (reqSeq === historySeqRef.current && !controller.signal.aborted) {
        setIsLoadingReports(false);
      }
    }
  }, []);

  useEffect(() => {
    const statusController = new AbortController();
    void loadStatus(statusController.signal);
    void refreshHistory(1);
    return () => {
      statusController.abort();
      analyzeAbortRef.current?.abort();
      impactAbortRef.current?.abort();
      historyAbortRef.current?.abort();
    };
  }, [loadStatus, refreshHistory]);

  const applyLoadedReport = useCallback(
    (nextReport: ReportDetail, warnings: string[], preferredTab?: WorkspaceTab) => {
      // Cancel stale impact fetch from previous report immediately.
      impactAbortRef.current?.abort();
      impactSeqRef.current += 1;

      setReport(nextReport);
      setReportWarnings(warnings);
      setAnalysisError(null);
      setValidationError(null);
      setSelectedCycleIndex(null);
      setSelectedEdgeId(null);
      setHighlightedImpactFile(null);
      setImpact(null);
      setImpactError(null);
      setGraphFilterMode('all');
      setShowAllEdgeLabels(false);

      const initialFile = pickInitialFile(nextReport);
      setSelectedFile(initialFile);
      if (preferredTab) {
        setActiveTab(preferredTab);
      } else if (activeTab === 'reports') {
        setActiveTab('impact');
      }
    },
    [activeTab],
  );

  // Fetch file impact from backend whenever active report or selected file changes.
  useEffect(() => {
    if (!report || !selectedFile) {
      impactAbortRef.current?.abort();
      setImpact(null);
      setImpactError(null);
      setIsLoadingImpact(false);
      return;
    }

    if (!report.saved && report.source !== 'sample') {
      impactAbortRef.current?.abort();
      setImpact(null);
      setIsLoadingImpact(false);
      setImpactError('Impact queries require persisted GitHub reports or the built-in sample.');
      return;
    }

    impactAbortRef.current?.abort();
    const controller = new AbortController();
    impactAbortRef.current = controller;
    const reqSeq = ++impactSeqRef.current;

    setIsLoadingImpact(true);
    setImpactError(null);

    void getReportImpact(report.id, selectedFile, controller.signal)
      .then((response) => {
        if (reqSeq !== impactSeqRef.current || controller.signal.aborted) return;
        setImpact(response.data.impact);
      })
      .catch((error) => {
        if (isAbortError(error) || reqSeq !== impactSeqRef.current) return;
        setImpact(null);
        setImpactError(describeApiError(error).message);
      })
      .finally(() => {
        if (reqSeq === impactSeqRef.current && !controller.signal.aborted) {
          setIsLoadingImpact(false);
        }
      });

    return () => controller.abort();
  }, [report, selectedFile]);

  const cancelOngoingAnalysis = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeSeqRef.current += 1;
    setIsAnalyzing(false);
    setAnalyzingLabel(null);
  }, []);

  const runSampleAnalysis = useCallback(async () => {
    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    const reqSeq = ++analyzeSeqRef.current;

    setValidationError(null);
    setAnalysisError(null);
    setIsAnalyzing(true);
    setAnalyzingLabel('Built-in 7-file sample');

    try {
      const { detail, warnings } = await createReport({ source: 'sample' }, controller.signal);
      if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;
      applyLoadedReport(detail, warnings);
      if (detail.saved) {
        void refreshHistory(1);
      }
    } catch (error) {
      if (isAbortError(error) || reqSeq !== analyzeSeqRef.current) return;
      setAnalysisError(describeApiError(error));
    } finally {
      if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
        setIsAnalyzing(false);
        setAnalyzingLabel(null);
      }
    }
  }, [applyLoadedReport, refreshHistory]);

  const runGitHubAnalysis = useCallback(
    async (rawInput?: string) => {
      const targetUrl = (rawInput ?? repoInput).trim();
      const validation = validateGitHubRepositoryInput(targetUrl);
      if (!validation.valid) {
        setValidationError(validation.message);
        return;
      }

      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const reqSeq = ++analyzeSeqRef.current;

      setValidationError(null);
      setAnalysisError(null);
      setIsAnalyzing(true);
      setAnalyzingLabel(validation.normalizedLabel);

      try {
        const { detail, warnings } = await createReport(
          { source: 'github', repositoryUrl: targetUrl },
          controller.signal,
        );
        if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;
        applyLoadedReport(detail, warnings);
        if (detail.saved) {
          void refreshHistory(1);
        }
      } catch (error) {
        if (isAbortError(error) || reqSeq !== analyzeSeqRef.current) return;
        setAnalysisError(describeApiError(error));
      } finally {
        if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setAnalyzingLabel(null);
        }
      }
    },
    [applyLoadedReport, refreshHistory, repoInput],
  );

  const openSavedReport = useCallback(
    async (reportId: string) => {
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const reqSeq = ++analyzeSeqRef.current;

      setAnalysisError(null);
      setValidationError(null);
      setIsAnalyzing(true);
      setAnalyzingLabel('Saved report');

      try {
        const { detail, warnings } = await getReportById(reportId, controller.signal);
        if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;
        applyLoadedReport(detail, warnings, 'impact');
        setMobilePane('workspace');
      } catch (error) {
        if (isAbortError(error) || reqSeq !== analyzeSeqRef.current) return;
        setAnalysisError(describeApiError(error));
      } finally {
        if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setAnalyzingLabel(null);
        }
      }
    },
    [applyLoadedReport],
  );

  const handleDeleteReport = useCallback(
    async (summary: ReportSummary) => {
      setMutatingReportId(summary.id);
      setReportsError(null);
      try {
        await deleteReport(summary.id);
        await refreshHistory(reportsData?.page ?? 1);
        if (report?.id === summary.id) {
          impactAbortRef.current?.abort();
          impactSeqRef.current += 1;
          setReport(null);
          setReportWarnings([]);
          setSelectedFile(null);
          setImpact(null);
          setImpactError(null);
          setHighlightedImpactFile(null);
          setSelectedEdgeId(null);
          setSelectedCycleIndex(null);
        }
      } catch (error) {
        if (!isAbortError(error)) {
          setReportsError(describeApiError(error));
        }
      } finally {
        setMutatingReportId(null);
      }
    },
    [refreshHistory, report?.id, reportsData?.page],
  );

  const handleReanalyzeReport = useCallback(
    async (reportId: string) => {
      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      const reqSeq = ++analyzeSeqRef.current;

      setMutatingReportId(reportId);
      setAnalysisError(null);
      setIsAnalyzing(true);
      setAnalyzingLabel('Reanalyzing latest commit');

      try {
        const { detail, warnings } = await reanalyzeReport(reportId, controller.signal);
        if (reqSeq !== analyzeSeqRef.current || controller.signal.aborted) return;
        applyLoadedReport(detail, warnings, 'impact');
        if (detail.saved) {
          void refreshHistory(1);
        }
      } catch (error) {
        if (!isAbortError(error) && reqSeq === analyzeSeqRef.current) {
          setAnalysisError(describeApiError(error));
        }
      } finally {
        setMutatingReportId(null);
        if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setAnalyzingLabel(null);
        }
      }
    },
    [applyLoadedReport, refreshHistory],
  );

  const selectFile = useCallback((filePath: string | null) => {
    setSelectedFile(filePath);
    setHighlightedImpactFile(null);
    setSelectedEdgeId(null);
  }, []);

  const cycleNodeSet = useMemo(() => {
    const set = new Set<string>();
    if (!report) return set;
    for (const cycle of report.analysis.cycles) {
      for (const node of cycle.nodes) set.add(node);
    }
    return set;
  }, [report]);

  const diagnosticCounts = useMemo(() => {
    if (!report) return 0;
    const a = report.analysis;
    return (
      a.unresolvedImports.length +
      a.ambiguousImports.length +
      a.resolutionWarnings.length +
      a.unsupportedForms.length +
      a.parseFailures.length +
      a.rootEscapeImports.length +
      a.aliasImports.length +
      a.unsupportedSchemeImports.length
    );
  }, [report]);

  return {
    statusSnapshot,
    isCheckingStatus,
    loadStatus,
    activeTab,
    setActiveTab,
    mobilePane,
    setMobilePane,
    repoInput,
    setRepoInput,
    validationError,
    setValidationError,
    analysisError,
    setAnalysisError,
    isAnalyzing,
    analyzingLabel,
    cancelOngoingAnalysis,
    report,
    reportWarnings,
    selectedFile,
    selectFile,
    fileSearch,
    setFileSearch,
    impact,
    isLoadingImpact,
    impactError,
    highlightedImpactFile,
    setHighlightedImpactFile,
    selectedCycleIndex,
    setSelectedCycleIndex,
    selectedEdgeId,
    setSelectedEdgeId,
    graphFilterMode,
    setGraphFilterMode,
    graphLayoutMode,
    setGraphLayoutMode,
    showAllEdgeLabels,
    setShowAllEdgeLabels,
    reportsData,
    isLoadingReports,
    reportsError,
    mutatingReportId,
    refreshHistory,
    runSampleAnalysis,
    runGitHubAnalysis,
    openSavedReport,
    handleDeleteReport,
    handleReanalyzeReport,
    cycleNodeSet,
    diagnosticCounts,
  };
}
