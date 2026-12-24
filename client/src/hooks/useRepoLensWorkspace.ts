import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuthSessionResponse,
  ImpactResult,
  ReportDetail,
  ReportListResponseData,
  ReportSummary,
} from '../../../shared/types';
import {
  consumeAuthCallbackOutcome,
  fetchAuthSession,
  logoutAuthSession,
} from '../api/auth';
import {
  ApiClientError,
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

export interface WorkspaceAuthNotice {
  tone: 'ok' | 'warn' | 'error';
  title: string;
  message: string;
  showSignIn?: boolean;
  showSignOutToGuest?: boolean;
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

  const [authSession, setAuthSession] = useState<AuthSessionResponse | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [isRedirectingToGitHub, setIsRedirectingToGitHub] = useState<boolean>(false);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);
  const [authNotice, setAuthNotice] = useState<WorkspaceAuthNotice | null>(null);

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

  const authAbortRef = useRef<AbortController | null>(null);
  const authSeqRef = useRef<number>(0);
  const tabSyncIdRef = useRef<string>(Math.random().toString(36).slice(2));

  const broadcastAuthSync = useCallback((reason: 'login' | 'logout') => {
    const payload = JSON.stringify({
      id: tabSyncIdRef.current,
      reason,
      at: Date.now(),
    });
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window && typeof window.BroadcastChannel === 'function') {
      try {
        const channel = new window.BroadcastChannel('repolens-auth');
        channel.postMessage(payload);
        channel.close();
      } catch {
        // Ignore browser environments without transferable BroadcastChannel.
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('repolens:auth-sync', payload);
      } catch {
        // Ignore private-browsing storage quota issues.
      }
    }
  }, []);

  const resetWorkspaceForIdentitySwitch = useCallback(() => {
    analyzeAbortRef.current?.abort();
    analyzeSeqRef.current += 1;
    impactAbortRef.current?.abort();
    impactSeqRef.current += 1;
    historyAbortRef.current?.abort();
    historySeqRef.current += 1;

    setIsAnalyzing(false);
    setAnalyzingLabel(null);
    setValidationError(null);
    setAnalysisError(null);
    setReport(null);
    setReportWarnings([]);
    setSelectedFile(null);
    setFileSearch('');
    setImpact(null);
    setIsLoadingImpact(false);
    setImpactError(null);
    setHighlightedImpactFile(null);
    setSelectedCycleIndex(null);
    setSelectedEdgeId(null);
    setReportsData(null);
    setReportsError(null);
    setMutatingReportId(null);
  }, []);

  const loadAuthSession = useCallback(
    async (signal?: AbortSignal, notifySignedIn = false): Promise<AuthSessionResponse | null> => {
      authAbortRef.current?.abort();
      const controller = new AbortController();
      authAbortRef.current = controller;
      const combinedSignal = signal
        ? AbortSignal.any([signal, controller.signal])
        : controller.signal;
      const reqSeq = ++authSeqRef.current;

      setIsCheckingAuth(true);
      try {
        const next = await fetchAuthSession(combinedSignal);
        if (reqSeq !== authSeqRef.current || combinedSignal.aborted) {
          return null;
        }
        setAuthSession(next);
        if (notifySignedIn) {
          if (next.authenticated && next.user) {
            setAuthNotice({
              tone: 'ok',
              title: 'GitHub account connected',
              message: `Signed in as @${next.user.login}. Your saved reports are now isolated to this GitHub account (${next.retention.accountReportTtlDays}-day retention).`,
            });
            broadcastAuthSync('login');
          } else if (next.status === 'unavailable') {
            setAuthNotice({
              tone: 'warn',
              title: 'Session verification unavailable',
              message:
                'Sign-in completed, but session storage is temporarily offline. Retry when MongoDB reconnects.',
              showSignOutToGuest: true,
            });
          } else {
            setAuthNotice({
              tone: 'warn',
              title: 'Sign-in could not be confirmed',
              message:
                'No active account session was found after redirect. Continuing in guest mode.',
            });
          }
        }
        return next;
      } catch (error) {
        if (isAbortError(error) || reqSeq !== authSeqRef.current || combinedSignal.aborted) {
          return null;
        }
        return null;
      } finally {
        if (reqSeq === authSeqRef.current && !combinedSignal.aborted) {
          setIsCheckingAuth(false);
        }
      }
    },
    [broadcastAuthSync],
  );

  const handleAuthApiError = useCallback(
    (error: unknown) => {
      if (!(error instanceof ApiClientError)) {
        return;
      }
      if (error.code === 'SESSION_EXPIRED') {
        void loadAuthSession();
        setReportsData(null);
        setAuthNotice({
          tone: 'warn',
          title: 'GitHub session expired',
          message: error.message,
          showSignIn: true,
        });
      } else if (error.code === 'ACCOUNT_UNAVAILABLE') {
        void loadAuthSession();
        setAuthNotice({
          tone: 'warn',
          title: 'Account verification unavailable',
          message: error.message,
          showSignOutToGuest: true,
        });
      }
    },
    [loadAuthSession],
  );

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
      handleAuthApiError(error);
      setReportsError(describeApiError(error));
    } finally {
      if (reqSeq === historySeqRef.current && !controller.signal.aborted) {
        setIsLoadingReports(false);
      }
    }
  }, [handleAuthApiError]);

  const startGitHubSignIn = useCallback(() => {
    setIsRedirectingToGitHub(true);
    setAuthNotice({
      tone: 'ok',
      title: 'Redirecting to GitHub',
      message: 'Opening GitHub OAuth authorization. Guest reports remain separate in this browser.',
    });
  }, []);

  const signOut = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    resetWorkspaceForIdentitySwitch();
    try {
      await logoutAuthSession();
      await loadAuthSession();
      await refreshHistory(1);
      broadcastAuthSync('logout');
      setAuthNotice({
        tone: 'ok',
        title: 'Signed out',
        message:
          'Switched back to guest mode. Browser-scoped guest history remains separate from your GitHub account.',
      });
    } catch (error) {
      if (!isAbortError(error)) {
        setAuthNotice({
          tone: 'error',
          title: 'Sign-out failed',
          message: describeApiError(error).message,
        });
      }
    } finally {
      setIsLoggingOut(false);
    }
  }, [broadcastAuthSync, isLoggingOut, loadAuthSession, refreshHistory, resetWorkspaceForIdentitySwitch]);

  useEffect(() => {
    const statusController = new AbortController();
    const callbackOutcome = consumeAuthCallbackOutcome();

    if (callbackOutcome === 'cancelled') {
      setAuthNotice({
        tone: 'warn',
        title: 'GitHub sign-in cancelled',
        message: 'Authorization was cancelled on GitHub. Continuing in guest mode.',
      });
    } else if (callbackOutcome === 'expired') {
      setAuthNotice({
        tone: 'warn',
        title: 'Sign-in request expired',
        message: 'Your GitHub authorization state expired before completion. Please try again.',
        showSignIn: true,
      });
    } else if (callbackOutcome === 'failed') {
      setAuthNotice({
        tone: 'error',
        title: 'GitHub sign-in failed',
        message: 'GitHub sign-in could not be verified. Guest mode remains fully available.',
      });
    } else if (callbackOutcome === 'unavailable') {
      setAuthNotice({
        tone: 'warn',
        title: 'GitHub sign-in unavailable',
        message:
          'Authentication or database storage was unavailable during callback. Guest mode remains available.',
      });
    }

    void loadAuthSession(statusController.signal, callbackOutcome === 'success');
    void loadStatus(statusController.signal);
    void refreshHistory(1);

    const handleCrossTabSync = (rawPayload: string | null) => {
      if (!rawPayload) return;
      try {
        const parsed = JSON.parse(rawPayload) as { id?: string; reason?: string };
        if (parsed.id === tabSyncIdRef.current) return;
        resetWorkspaceForIdentitySwitch();
        void loadAuthSession();
        void refreshHistory(1);
        setAuthNotice({
          tone: 'warn',
          title: parsed.reason === 'logout' ? 'Signed out in another tab' : 'Signed in via another tab',
          message:
            parsed.reason === 'logout'
              ? 'Active session returned to guest mode in this tab.'
              : 'Synced active GitHub account identity in this tab.',
        });
      } catch {
        // Ignore malformed storage events.
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window && typeof window.BroadcastChannel === 'function') {
      try {
        channel = new window.BroadcastChannel('repolens-auth');
        channel.onmessage = (event) => {
          handleCrossTabSync(typeof event.data === 'string' ? event.data : null);
        };
      } catch {
        channel = null;
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'repolens:auth-sync') {
        handleCrossTabSync(event.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('storage', handleStorage);
      channel?.close();
      statusController.abort();
      authAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
      impactAbortRef.current?.abort();
      historyAbortRef.current?.abort();
    };
  }, [loadAuthSession, loadStatus, refreshHistory, resetWorkspaceForIdentitySwitch]);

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
        handleAuthApiError(error);
        setImpact(null);
        setImpactError(describeApiError(error).message);
      })
      .finally(() => {
        if (reqSeq === impactSeqRef.current && !controller.signal.aborted) {
          setIsLoadingImpact(false);
        }
      });

    return () => controller.abort();
  }, [handleAuthApiError, report, selectedFile]);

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
      handleAuthApiError(error);
      setAnalysisError(describeApiError(error));
    } finally {
      if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
        setIsAnalyzing(false);
        setAnalyzingLabel(null);
      }
    }
  }, [applyLoadedReport, handleAuthApiError, refreshHistory]);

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
        handleAuthApiError(error);
        setAnalysisError(describeApiError(error));
      } finally {
        if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setAnalyzingLabel(null);
        }
      }
    },
    [applyLoadedReport, handleAuthApiError, refreshHistory, repoInput],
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
        handleAuthApiError(error);
        setAnalysisError(describeApiError(error));
      } finally {
        if (reqSeq === analyzeSeqRef.current && !controller.signal.aborted) {
          setIsAnalyzing(false);
          setAnalyzingLabel(null);
        }
      }
    },
    [applyLoadedReport, handleAuthApiError],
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
          handleAuthApiError(error);
          setReportsError(describeApiError(error));
        }
      } finally {
        setMutatingReportId(null);
      }
    },
    [handleAuthApiError, refreshHistory, report?.id, reportsData?.page],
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
          handleAuthApiError(error);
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
    [applyLoadedReport, handleAuthApiError, refreshHistory],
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
    authSession,
    isCheckingAuth,
    isRedirectingToGitHub,
    isLoggingOut,
    authNotice,
    setAuthNotice,
    loadAuthSession,
    startGitHubSignIn,
    signOut,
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
