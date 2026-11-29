import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ScreenShell } from '../components/ui/ScreenShell';
import './CommissionWorkspacePage.css';
import { IconButton } from '../components/ui/IconButton';
import { OptionsMenu } from '../components/ui/OptionsMenu';
import { useDialogAccessibility } from '../components/ui/useDialogAccessibility';
import { ReportSubmissionDialog, type ReportSubmissionTarget } from '../components/ReportSubmissionDialog';
import { ArtTile } from '../components/ui/ArtTile';
import { ProgressBar } from '../components/ui/ProgressBar';
import { RevisionRequests } from '../components/commission/RevisionRequests';
import { FinalDeliverySection } from '../components/commission/FinalDeliverySection';
import { Icon } from '../assets/icons';
import { ORDERS } from '../data/mockData';
import { useMockToast } from '../components/ui/MockToast';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { getPublicProfile, initialsFor, type PublicProfile } from '../lib/supabaseData';
import { acceptDirectCommissionQuote, cancelCommission, completeCommission, createCommissionProgress, getCommissionById, getCommissionDueAt, isCommissionOverdue, listCommissionProgress, listRevisionRequests, startCommission, type CommissionLink, type CommissionProgressUpdate, type RevisionRequest } from '../lib/supabaseRevisions';
import { listArtistReviews, submitArtistReview, updateArtistReview, type ArtistReview, type SubmittedArtistReview } from '../lib/supabaseReviews';
import { approveCommissionDeliverable, createCommissionDeliverableSignedUrl, listCommissionDeliverables, uploadCommissionDeliverable, type CommissionDeliverable } from '../lib/supabaseDeliverables';
import { approveCommissionMilestone, createDefaultCommissionMilestones, listCommissionMilestones, startCommissionMilestone, submitCommissionMilestone, type CommissionMilestone } from '../lib/supabaseMilestones';
import { ProtectedArtworkDisplay } from '../components/ui/ProtectedArtworkDisplay';
import {
  getCommissionPayment,
  listCommissionEscrowAllocations,
  simulateCommissionPaymentDemoSuccess,
  simulateCommissionPaymentRefund,
  type CommissionEscrowAllocation,
  type CommissionPayment,
} from '../lib/supabasePayments';
import { supabaseConfigurationStatus } from '../lib/supabase';
import { formatDateOnly } from '../lib/commissionDeadline';
import { getCommissionCompletionBlocker } from '../lib/commissionWorkflow';
import {
  getInProgressCommissionNextAction,
  isCommissionDeliverableImagePath,
  shouldCollapsePaidPaymentPanel,
} from '../lib/commissionWorkspacePresentation';

const STATUS_DOT_STYLE = {
  approved: { background: 'var(--ag-success)' },
  'in-progress': { background: 'var(--ag-accent)', boxShadow: '0 0 0 4px rgba(232,178,61,0.25)' },
  pending: { background: 'var(--ag-surface-3)', border: '2px solid var(--ag-border)' },
} as const;

const COMMISSION_STATUS_LABELS: Record<CommissionLink['status'], string> = {
  REQUESTED: 'Requested',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  IN_PROGRESS: 'In Progress',
  REVISION_REQUESTED: 'Revision Requested',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

function formatCommissionDate(value: string | null | undefined): string | null {
  return value
    ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    : null;
}

function formatDemoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function formatDemoAmount(amount: number, currency: string): string {
  const formatted = amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'PHP' ? `₱${formatted}` : `${currency} ${formatted}`;
}

function getDemoPaymentFailureDiagnostics(
  error: unknown,
  operation: string,
): { category: string; code?: string } {
  const record = typeof error === 'object' && error !== null
    ? error as { code?: unknown; message?: unknown }
    : null;
  const code = typeof record?.code === 'string' && /^(?:[A-Z0-9]{5}|PGRST\d{3})$/.test(record.code)
    ? record.code
    : undefined;
  const message = typeof record?.message === 'string'
    ? record.message
    : error instanceof Error ? error.message : '';
  const normalizedMessage = message.toUpperCase();
  let category = 'backend-or-response-rejection';
  if (normalizedMessage.includes('SUPABASE IS NOT CONFIGURED')) category = 'supabase-client-not-configured';
  else if (normalizedMessage.includes('DEMO_PAYMENTS_DISABLED')) category = 'demo-payments-disabled';
  else if (normalizedMessage.includes('COMMISSION_PRICE_UNAVAILABLE')) category = 'commission-price-unavailable';
  else if (
    normalizedMessage.includes('NOT AUTHENTICATED')
    || normalizedMessage.includes('ONLY CLIENT ACCOUNTS')
  ) category = 'authorization-rejected';
  else if (normalizedMessage.includes('PAYMENT NOT FOUND')) category = 'payment-record-not-found';
  else if (
    normalizedMessage.includes('ONLY ACCEPTED COMMISSIONS')
    || normalizedMessage.includes('COMMISSION_CANCELLED')
  ) category = 'commission-ineligible';
  else if (normalizedMessage.includes('PROVIDER')) category = 'provider-payment-rejected';
  else if (normalizedMessage.includes('PAYMENT DOES NOT MATCH')) category = 'payment-record-mismatch';
  else if (normalizedMessage.includes('PENDING')) category = 'payment-state-conflict';
  else if (normalizedMessage.includes('PAYMENT INFORMATION WAS NOT RETURNED')) category = 'returned-payment-validation-failed';
  else if (code === '42501') category = 'permission-denied';
  else if (
    code?.startsWith('PGRST')
    || /failed to fetch|network error|timed? out/i.test(message)
  ) category = 'supabase-rpc-request-failed';
  else if (operation === 'payment-creation') category = 'payment-creation-rejected';
  else if (operation === 'demo-payment-rpc') category = 'demo-payment-rejected';
  else if (operation.includes('validation')) category = 'returned-payment-validation-failed';

  return { category, ...(code ? { code } : {}) };
}

function sanitizeDemoPaymentErrorMessage(message: string): string {
  return message
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted-url]')
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:eyJ[A-Za-z0-9_-]{10,}\.){2}[A-Za-z0-9_-]+\b/g, '[redacted-token]')
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/gi, '[redacted-key]')
    .replace(/\b(password|token|key|secret|authorization|amount|payment[_ -]?amount|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|publishable[_ -]?key|provider[_ -]?reference|transaction[_ -]?reference|payment[_ -]?reference)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[redacted-id]')
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, '[redacted-email]')
    .replace(/(?:[$€£₱]|PHP\s*)\s*\d+(?:\.\d{1,2})?/gi, '[redacted-amount]')
    .replace(/\b\d+(?:\.\d+)?\b/g, '[redacted-number]');
}

function getDemoPaymentErrorCopy(category: string): string {
  switch (category) {
    case 'supabase-client-not-configured':
      return 'Escrow is unavailable because the account is not connected. No balance was changed.';
    case 'supabase-rpc-request-failed':
      return 'The Escrow update could not be completed. Refresh the balance and try again.';
    case 'payment-creation-rejected':
      return 'The Escrow record could not be created. Refresh the balance and try again.';
    case 'demo-payment-rejected':
      return 'Escrow funding could not be recorded. No balance was changed.';
    case 'returned-payment-validation-failed':
      return 'The Escrow update could not be verified. Refresh the balance and try again.';
    case 'demo-payments-disabled':
      return 'Escrow funding is currently unavailable. No balance was changed.';
    case 'commission-price-unavailable':
      return 'Escrow funding is unavailable because the agreed amount is incomplete.';
    case 'authorization-rejected':
    case 'permission-denied':
      return 'This account could not update Escrow. Refresh the page and try again.';
    case 'payment-record-not-found':
      return 'The pending Escrow record could not be found. Refresh the balance and try again.';
    case 'commission-ineligible':
      return 'This commission is not currently eligible for Escrow funding.';
    case 'provider-payment-rejected':
      return 'This payment record cannot be used to fund Escrow.';
    case 'payment-record-mismatch':
      return 'The payment details no longer match this commission. Refresh before trying again.';
    case 'payment-state-conflict':
      return 'The payment has changed and cannot be confirmed. Refresh the payment status.';
    default:
      return 'The Escrow update was not saved. Refresh the balance and try again.';
  }
}

function canEditArtistReview(review: Pick<SubmittedArtistReview, 'created_at' | 'edited_at'>, now = Date.now()): boolean {
  const createdAt = Date.parse(review.created_at);
  return review.edited_at === null
    && Number.isFinite(createdAt)
    && createdAt <= now
    && now <= createdAt + 7 * 24 * 60 * 60 * 1000;
}

function hasCommissionPaymentPrice(commission: CommissionLink): boolean {
  return commission.amount !== null
    && commission.amount !== undefined
    && Number.isFinite(commission.amount)
    && commission.amount > 0
    && /^[A-Z]{3}$/.test(commission.currency ?? '');
}

export function CommissionWorkspacePage() {
  const { orderId } = useParams<{ orderId: string }>();
  const activeOrderId = useRef(orderId);
  activeOrderId.current = orderId;
  const navigate = useNavigate();
  const { toast, showToast } = useMockToast();
  const { user } = useAuth();
  const { startConversation } = useChat();
  const [reportTarget, setReportTarget] = useState<ReportSubmissionTarget | null>(null);
  const [briefExpanded, setBriefExpanded] = useState(false);

  // A route param that matches one of the hardcoded demo Orders always
  // renders the existing mock workspace below, unchanged. Anything else
  // is treated as a real public.commissions id (see the real-commission
  // branch further down).
  const mockOrder = ORDERS.find((o) => o.id === orderId);

  const [realCommission, setRealCommission] = useState<CommissionLink | null>(null);
  const [realCounterparty, setRealCounterparty] = useState<PublicProfile | null>(null);
  const [realLoading, setRealLoading] = useState(true);
  const [realError, setRealError] = useState(false);
  const [commissionStatusRefresh, setCommissionStatusRefresh] = useState<'idle' | 'refreshing' | 'updated' | 'error'>('idle');
  const commissionStatusRefreshInFlight = useRef(false);
  const nextActionTitleRef = useRef<HTMLHeadingElement | null>(null);
  const [commissionPayment, setCommissionPayment] = useState<CommissionPayment | null>(null);
  const [escrowAllocations, setEscrowAllocations] = useState<CommissionEscrowAllocation[]>([]);
  const [escrowAllocationsLoading, setEscrowAllocationsLoading] = useState(false);
  const [escrowAllocationsError, setEscrowAllocationsError] = useState<string | undefined>();
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentStatusCommissionId, setPaymentStatusCommissionId] = useState<string | null>(null);
  const [paymentActionLoading, setPaymentActionLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | undefined>();
  const paymentActionInFlight = useRef(false);
  const [progressUpdates, setProgressUpdates] = useState<CommissionProgressUpdate[]>([]);
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState<string | undefined>();
  const [startingCommission, setStartingCommission] = useState(false);
  const [postingProgress, setPostingProgress] = useState(false);
  const [progressPercent, setProgressPercent] = useState('0');
  const [progressNote, setProgressNote] = useState('');
  const [deliverables, setDeliverables] = useState<CommissionDeliverable[]>([]);
  const [deliverableUrls, setDeliverableUrls] = useState<Record<string, string>>({});
  const [deliverablesLoading, setDeliverablesLoading] = useState(false);
  const [deliverablesError, setDeliverablesError] = useState<string | undefined>();
  const [uploadingDeliverable, setUploadingDeliverable] = useState(false);
  const [deliverableTitle, setDeliverableTitle] = useState('');
  const [deliverableDescription, setDeliverableDescription] = useState('');
  const [activeArtworkId, setActiveArtworkId] = useState<string | null>(null);
  const [reviewDeliverableId, setReviewDeliverableId] = useState<string | undefined>();
  const [revisionSectionVisible, setRevisionSectionVisible] = useState(false);
  const [approvingDeliverableId, setApprovingDeliverableId] = useState<string | null>(null);
  const [milestones, setMilestones] = useState<CommissionMilestone[]>([]);
  const [milestonesLoading, setMilestonesLoading] = useState(false);
  const [milestonesError, setMilestonesError] = useState<string | undefined>();
  const [milestoneActionId, setMilestoneActionId] = useState<string | null>(null);
  const [milestoneNoteId, setMilestoneNoteId] = useState<string | null>(null);
  const [milestoneNote, setMilestoneNote] = useState('');
  const [cancellingCommission, setCancellingCommission] = useState(false);
  const [cancellationDialogOpen, setCancellationDialogOpen] = useState(false);
  const [cancellationReason, setCancellationReason] = useState('');
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState<string | undefined>();
  const [demoPaymentConfirmOpen, setDemoPaymentConfirmOpen] = useState(false);
  const [demoPaymentDialogStep, setDemoPaymentDialogStep] = useState<'confirm' | 'processing' | 'receipt'>('confirm');
  const [demoPaymentDialogCommissionId, setDemoPaymentDialogCommissionId] = useState<string | null>(null);
  const [revisionRequests, setRevisionRequests] = useState<RevisionRequest[]>([]);
  const [revisionRequestsLoading, setRevisionRequestsLoading] = useState(false);
  const [revisionRequestsError, setRevisionRequestsError] = useState<string | undefined>();
  const [revisionRefreshKey, setRevisionRefreshKey] = useState(0);
  const [completionLoading, setCompletionLoading] = useState(false);
  const [completionDialogOpen, setCompletionDialogOpen] = useState(false);
  const [completionError, setCompletionError] = useState<string | undefined>();
  const [finalDeliveryAcceptance, setFinalDeliveryAcceptance] = useState<{
    commissionId: string;
    loaded: boolean;
    accepted: boolean;
  } | null>(null);
  const [acceptingQuote, setAcceptingQuote] = useState(false);
  const [reviewCheckState, setReviewCheckState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [reviewCheckRetry, setReviewCheckRetry] = useState(0);
  const [commissionReview, setCommissionReview] = useState<ArtistReview | SubmittedArtistReview | null>(null);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [reviewEditing, setReviewEditing] = useState(false);
  const [reviewRating, setReviewRating] = useState<number | null>(null);
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewSubmitError, setReviewSubmitError] = useState<string | undefined>();
  const completionDialogAccessibility = useDialogAccessibility({
    isOpen: completionDialogOpen,
    onClose: () => {
      if (!completionLoading) setCompletionDialogOpen(false);
    },
    canClose: !completionLoading,
    fallbackFocusRef: nextActionTitleRef,
  });
  const reviewDialogAccessibility = useDialogAccessibility({
    isOpen: reviewDialogOpen,
    onClose: () => closeReviewDialog(),
    canClose: !reviewSubmitting,
    fallbackFocusRef: nextActionTitleRef,
  });
  const cancellationDialogAccessibility = useDialogAccessibility({
    isOpen: cancellationDialogOpen,
    onClose: () => {
      if (!cancellingCommission) setCancellationDialogOpen(false);
    },
    canClose: !cancellingCommission,
    fallbackFocusRef: nextActionTitleRef,
  });
  const demoPaymentDialogAccessibility = useDialogAccessibility({
    isOpen: demoPaymentConfirmOpen && demoPaymentDialogCommissionId === realCommission?.id,
    onClose: () => closeDemoPaymentDialog(),
    canClose: !paymentActionLoading,
    fallbackFocusRef: nextActionTitleRef,
  });
  const refundDialogAccessibility = useDialogAccessibility({
    isOpen: refundDialogOpen,
    onClose: () => {
      if (!refundSubmitting) setRefundDialogOpen(false);
    },
    canClose: !refundSubmitting,
    fallbackFocusRef: nextActionTitleRef,
  });
  const milestoneInitializationInFlight = useRef(new Set<string>());
  const handleRevisionCountChange = useCallback((count: number) => {
    if (count > 0) setRevisionSectionVisible(true);
  }, []);
  const handleFinalDeliveryAcceptanceStatusChange = useCallback((
    commissionId: string,
    loaded: boolean,
    accepted: boolean,
  ) => {
    setFinalDeliveryAcceptance({ commissionId, loaded, accepted });
  }, []);
  const currentCommissionId = realCommission?.id;
  const refreshCommissionStatus = useCallback(async () => {
    if (!currentCommissionId || mockOrder || commissionStatusRefreshInFlight.current) return;
    const requestedCommissionId = currentCommissionId;
    commissionStatusRefreshInFlight.current = true;
    setCommissionStatusRefresh('refreshing');
    try {
      const refreshed = await getCommissionById(requestedCommissionId);
      if (activeOrderId.current !== requestedCommissionId) return;
      if (!refreshed) {
        setCommissionStatusRefresh('error');
        return;
      }
      setRealCommission((current) => {
        if (!current || current.id !== requestedCommissionId) return current;
        const currentFields = Object.keys(current) as Array<keyof CommissionLink>;
        const unchanged = currentFields.length === Object.keys(refreshed).length
          && currentFields.every((key) => current[key] === refreshed[key]);
        return unchanged ? current : refreshed;
      });
      setCommissionStatusRefresh('updated');
    } catch {
      if (activeOrderId.current === requestedCommissionId) setCommissionStatusRefresh('error');
    } finally {
      commissionStatusRefreshInFlight.current = false;
      if (activeOrderId.current !== requestedCommissionId) setCommissionStatusRefresh('idle');
    }
  }, [currentCommissionId, mockOrder]);
  useEffect(() => {
    if (mockOrder || !currentCommissionId) return;
    const handleFocus = () => { void refreshCommissionStatus(); };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshCommissionStatus();
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentCommissionId, mockOrder, refreshCommissionStatus]);
  useEffect(() => {
    if (commissionStatusRefresh !== 'updated') return;
    const timeout = window.setTimeout(() => setCommissionStatusRefresh('idle'), 1800);
    return () => window.clearTimeout(timeout);
  }, [commissionStatusRefresh]);
  const deliverableFileRef = useRef<HTMLInputElement>(null);
  const isClientViewer = Boolean(realCommission && user && realCommission.client_id === user.id);
  const visibleDeliverables = useMemo(
    () => deliverables.filter((item) => !isClientViewer || ['SUBMITTED', 'APPROVED'].includes(item.status)),
    [deliverables, isClientViewer],
  );
  const imageDeliverables = useMemo(
    () => visibleDeliverables.filter((item) => isCommissionDeliverableImagePath(item.protected_storage_path)),
    [visibleDeliverables],
  );
  const activeArtworkIndex = imageDeliverables.findIndex((item) => item.id === activeArtworkId);
  const activeArtwork = activeArtworkIndex >= 0 ? imageDeliverables[activeArtworkIndex] : null;
  const activeArtworkUrl = activeArtwork ? deliverableUrls[activeArtwork.id] : undefined;
  const artworkDialogAccessibility = useDialogAccessibility({
    isOpen: Boolean(activeArtwork && activeArtworkUrl),
    onClose: () => setActiveArtworkId(null),
    fallbackFocusRef: nextActionTitleRef,
  });

  useEffect(() => {
    if (activeArtworkId && activeArtworkIndex < 0) setActiveArtworkId(null);
  }, [activeArtworkId, activeArtworkIndex]);

  useEffect(() => {
    if (!activeArtwork || !activeArtworkUrl) return;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' && activeArtworkIndex < imageDeliverables.length - 1) {
        setActiveArtworkId(imageDeliverables[activeArtworkIndex + 1].id);
      } else if (event.key === 'ArrowLeft' && activeArtworkIndex > 0) {
        setActiveArtworkId(imageDeliverables[activeArtworkIndex - 1].id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeArtwork, activeArtworkIndex, activeArtworkUrl, imageDeliverables]);

  useEffect(() => {
    if (mockOrder || !orderId || !user) {
      setRealLoading(false);
      return;
    }
    let active = true;
    setRealLoading(true);
    setRealError(false);
    getCommissionById(orderId)
      .then(async (found) => {
        if (!active) return;
        if (!found) {
          setRealError(true);
          return;
        }
        setRealCommission(found);
        const otherId = found.client_id === user.id ? found.artist_id : found.client_id;
        const profile = await getPublicProfile(otherId);
        if (active) setRealCounterparty(profile);
      })
      .catch(() => {
        if (active) setRealError(true);
      })
      .finally(() => {
        if (active) setRealLoading(false);
      });
    return () => {
      active = false;
    };
  }, [orderId, mockOrder, user]);

  useEffect(() => {
    if (mockOrder || !realCommission || !user) {
      setCommissionPayment(null);
      setEscrowAllocations([]);
      setEscrowAllocationsError(undefined);
      setPaymentError(undefined);
      setPaymentLoading(false);
      setEscrowAllocationsLoading(false);
      return;
    }

    let active = true;
    setCommissionPayment(null);
    setEscrowAllocations([]);
    setEscrowAllocationsError(undefined);
    setPaymentStatusCommissionId(null);
    setPaymentLoading(true);
    setPaymentError(undefined);
    void getCommissionPayment(realCommission.id)
      .then((payment) => {
        if (active) {
          setCommissionPayment(payment);
          setPaymentStatusCommissionId(realCommission.id);
        }
      })
      .catch(() => {
        if (active) setPaymentError('Could not load payment status. Please try again.');
      })
      .finally(() => {
        if (active) setPaymentLoading(false);
      });
    return () => { active = false; };
  }, [mockOrder, realCommission?.id, user?.id]);

  useEffect(() => {
    if (mockOrder || !realCommission || !commissionPayment || !['PAID', 'REFUNDED'].includes(commissionPayment.status)) {
      setEscrowAllocations([]);
      setEscrowAllocationsError(undefined);
      setEscrowAllocationsLoading(false);
      return;
    }

    let active = true;
    setEscrowAllocationsLoading(true);
    setEscrowAllocationsError(undefined);
    void listCommissionEscrowAllocations(realCommission.id)
      .then((rows) => {
        if (active) setEscrowAllocations(rows);
      })
      .catch(() => {
        if (active) setEscrowAllocationsError('Could not load the Escrow breakdown.');
      })
      .finally(() => {
        if (active) setEscrowAllocationsLoading(false);
      });
    return () => { active = false; };
  }, [mockOrder, realCommission?.id, commissionPayment?.id, commissionPayment?.status, commissionPayment?.refunded_at]);

  useEffect(() => {
    setDemoPaymentConfirmOpen(false);
    setDemoPaymentDialogStep('confirm');
    setDemoPaymentDialogCommissionId(null);
    setRefundDialogOpen(false);
    setRefundError(undefined);
    setPaymentError(undefined);
  }, [orderId]);

  useEffect(() => {
    if (mockOrder || !realCommission || realCommission.status !== 'COMPLETED' || user?.role !== 'client' || user.id !== realCommission.client_id) {
      setReviewCheckState('idle');
      setCommissionReview(null);
      return;
    }

    let active = true;
    setReviewCheckState('loading');
    setCommissionReview(null);
    void listArtistReviews(realCommission.artist_id)
      .then((reviews) => {
        if (!active) return;
        setCommissionReview(reviews.find((review) => review.commission_id === realCommission.id) ?? null);
        setReviewCheckState('ready');
      })
      .catch(() => {
        if (active) setReviewCheckState('error');
      });
    return () => {
      active = false;
    };
  }, [mockOrder, realCommission, user?.id, user?.role, reviewCheckRetry]);

  useEffect(() => {
    if (!realCommission || !['IN_PROGRESS', 'REVISION_REQUESTED', 'ACCEPTED', 'COMPLETED'].includes(realCommission.status)) {
      setProgressUpdates([]);
      setProgressError(undefined);
      setProgressLoading(false);
      return;
    }
    let active = true;
    setProgressLoading(true);
    setProgressError(undefined);
    void listCommissionProgress(realCommission.id)
      .then((updates) => {
        if (active) setProgressUpdates(updates);
      })
      .catch((error) => {
        if (active) setProgressError(error instanceof Error ? error.message : 'Could not load commission progress.');
      })
      .finally(() => {
        if (active) setProgressLoading(false);
      });
    return () => {
      active = false;
    };
  }, [realCommission]);

  useEffect(() => {
    if (!realCommission || !['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status)) {
      setMilestones([]);
      setMilestonesError(undefined);
      setMilestonesLoading(false);
      return;
    }
    let active = true;
    setMilestonesLoading(true);
    setMilestonesError(undefined);
    void listCommissionMilestones(realCommission.id)
      .then(async (rows) => {
        if (!active) return;
        if (rows.length === 0 && user?.id === realCommission.artist_id && realCommission.status === 'IN_PROGRESS') {
          if (milestoneInitializationInFlight.current.has(realCommission.id)) return;
          milestoneInitializationInFlight.current.add(realCommission.id);
          try {
            const created = await createDefaultCommissionMilestones(realCommission.id);
            if (active) setMilestones(created);
          } finally {
            milestoneInitializationInFlight.current.delete(realCommission.id);
          }
        } else if (active) {
          setMilestones(rows);
        }
      })
      .catch((error) => {
        if (active) setMilestonesError(error instanceof Error ? error.message : 'Could not load milestones.');
      })
      .finally(() => {
        if (active) setMilestonesLoading(false);
      });
    return () => { active = false; };
  }, [realCommission, user]);

  useEffect(() => {
    if (!realCommission || !['IN_PROGRESS', 'REVISION_REQUESTED', 'ACCEPTED', 'COMPLETED'].includes(realCommission.status)) {
      setDeliverables([]);
      setDeliverableUrls({});
      setDeliverablesError(undefined);
      setDeliverablesLoading(false);
      return;
    }
    let active = true;
    setDeliverablesLoading(true);
    setDeliverablesError(undefined);
    void listCommissionDeliverables(realCommission.id)
      .then(async (rows) => {
        if (!active) return;
        setDeliverables(rows);
        const entries = await Promise.all(rows.filter((row) => row.status === 'SUBMITTED' || row.status === 'APPROVED').map(async (row) => {
          try {
            return [row.id, await createCommissionDeliverableSignedUrl(realCommission.id, row)] as const;
          } catch {
            return null;
          }
        }));
        if (active) setDeliverableUrls(Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null)));
      })
      .catch((error) => {
        if (active) setDeliverablesError(error instanceof Error ? error.message : 'Could not load deliverables.');
      })
      .finally(() => {
        if (active) setDeliverablesLoading(false);
      });
    return () => { active = false; };
  }, [realCommission]);

  useEffect(() => {
    if (!realCommission || !['IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status)) {
      setRevisionRequests([]);
      setRevisionRequestsError(undefined);
      setRevisionRequestsLoading(false);
      return;
    }
    let active = true;
    setRevisionRequestsLoading(true);
    setRevisionRequestsError(undefined);
    void listRevisionRequests(realCommission.id)
      .then((rows) => { if (active) setRevisionRequests(rows); })
      .catch((error) => {
        if (active) setRevisionRequestsError(error instanceof Error ? error.message : 'Could not load revision requests.');
      })
      .finally(() => { if (active) setRevisionRequestsLoading(false); });
    return () => { active = false; };
  }, [realCommission, revisionRefreshKey]);

  const handleStartCommission = async () => {
    if (!realCommission || !user || user.id !== realCommission.artist_id || startingCommission) return;
    if (
      realCommission.service_id !== null
      || realCommission.public_post_id !== null
      || realCommission.quote_status === 'ACCEPTED'
    ) {
      const paymentIsKnown = paymentStatusCommissionId === realCommission.id && !paymentLoading && !paymentError;
      const matchingPaymentIsPaid = paymentIsKnown
        && commissionPayment?.commission_id === realCommission.id
        && commissionPayment.payer_id === realCommission.client_id
        && commissionPayment.payee_id === realCommission.artist_id
        && commissionPayment.amount === realCommission.amount
        && commissionPayment.currency === realCommission.currency
        && commissionPayment.status === 'PAID'
        && (
          Boolean(commissionPayment.provider_verified_at)
          || (
            Boolean(commissionPayment.demo_paid_at)
            && commissionPayment.provider === 'DEMO_SIMULATION'
            && !commissionPayment.provider_verified_at
          )
        );
      if (!hasCommissionPaymentPrice(realCommission) || !matchingPaymentIsPaid) return;
    }
    setStartingCommission(true);
    try {
      const updated = await startCommission(realCommission.id);
      setRealCommission(updated);
      showToast('Commission started');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      showToast(message.includes('PAYMENT_REQUIRED_BEFORE_START') || message.includes('PAYMENT_PROVIDER_VERIFICATION_REQUIRED')
        ? 'Payment required before starting this commission.'
        : message.includes('COMMISSION_PRICE_UNAVAILABLE')
          ? 'Commission price unavailable. Contact support.'
          : message || 'Could not start this commission.');
    } finally {
      setStartingCommission(false);
    }
  };

  const handleStartMilestone = async (milestoneId: string) => {
    if (!realCommission || !user || user.id !== realCommission.artist_id || milestoneActionId) return;
    setMilestoneActionId(milestoneId);
    try {
      const updated = await startCommissionMilestone(milestoneId);
      setMilestones((current) => current.map((milestone) => milestone.id === updated.id ? updated : milestone));
      showToast('Milestone started');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not start this milestone.');
    } finally {
      setMilestoneActionId(null);
    }
  };

  const openCancellationDialog = () => {
    if (!realCommission || !user || cancellingCommission) return;
    const allowedForClient = ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status);
    const allowedForArtist = ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status);
    const allowed = realCommission.client_id === user.id ? allowedForClient : realCommission.artist_id === user.id ? allowedForArtist : false;
    if (!allowed) return;
    if (window.matchMedia('(min-width: 1024px)').matches) {
      if (!window.confirm('Cancel this commission? This cannot be undone.')) return;
      const reason = window.prompt('Why are you cancelling this commission?')?.trim() ?? '';
      if (!reason) {
        showToast('A cancellation reason is required.');
        return;
      }
      void handleCancelCommission(reason);
      return;
    }
    cancellationDialogAccessibility.rememberTrigger();
    setCancellationReason('');
    setCancellationDialogOpen(true);
  };

  const handleCancelCommission = async (providedReason?: string) => {
    if (!realCommission || !user || cancellingCommission) return;
    const reason = (providedReason ?? cancellationReason).trim();
    if (!reason) {
      showToast('A cancellation reason is required.');
      return;
    }
    setCancellingCommission(true);
    try {
      const updated = await cancelCommission(realCommission.id, reason);
      setRealCommission(updated);
      setCancellationDialogOpen(false);
      setCancellationReason('');
      showToast('Commission cancelled');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not cancel this commission.');
    } finally {
      setCancellingCommission(false);
    }
  };

  const handleSubmitMilestone = async (milestoneId: string) => {
    if (!realCommission || !user || user.id !== realCommission.artist_id || milestoneActionId) return;
    setMilestoneActionId(milestoneId);
    try {
      const updated = await submitCommissionMilestone(milestoneId, milestoneNote.trim());
      setMilestones((current) => current.map((milestone) => milestone.id === updated.id ? updated : milestone));
      setMilestoneNoteId(null);
      setMilestoneNote('');
      showToast('Milestone submitted');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not submit this milestone.');
    } finally {
      setMilestoneActionId(null);
    }
  };

  const handleApproveMilestone = async (milestoneId: string) => {
    if (!realCommission || !user || user.id !== realCommission.client_id || milestoneActionId) return;
    if (!window.confirm('Approve this milestone?')) return;
    setMilestoneActionId(milestoneId);
    try {
      const releaseAmount = escrowAllocations.find((allocation) => allocation.milestone_id === milestoneId)?.amount ?? 0;
      const updated = await approveCommissionMilestone(milestoneId);
      setMilestones((current) => current.map((milestone) => milestone.id === updated.id ? updated : milestone));
      try {
        setEscrowAllocations(await listCommissionEscrowAllocations(realCommission.id));
        setEscrowAllocationsError(undefined);
      } catch {
        setEscrowAllocationsError('The stage was approved, but the latest Escrow balance could not be refreshed.');
      }
      showToast(
        releaseAmount > 0
          ? `${updated.name} approved · ${formatDemoAmount(releaseAmount, realCommission.currency ?? 'PHP')} released to Artist.`
          : 'Milestone approved.',
      );
    } catch (error) {
      if (import.meta.env.DEV) {
        const milestone = milestones.find((item) => item.id === milestoneId);
        console.error('ArtGuard: approval context', {
          milestoneId,
          commissionId: realCommission.id,
          currentUserId: user.id,
          currentRole: user.role,
          milestoneStatus: milestone?.status,
          commissionStatus: realCommission.status,
          errorMessage: error instanceof Error ? error.message : String(error),
          errorCode: typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined,
        });
      }
      showToast(error instanceof Error ? error.message : 'Could not approve this milestone.');
    } finally {
      setMilestoneActionId(null);
    }
  };

  const handleCompleteCommission = async () => {
    if (!realCommission || completionLoading) return;
    setCompletionLoading(true);
    setCompletionError(undefined);
    try {
      const result = await completeCommission(realCommission.id);
      setRealCommission((current) => current ? { ...current, status: result.status, completed_at: result.completed_at, completed_by: user?.id ?? current.completed_by } : current);
      setCompletionDialogOpen(false);
      showToast('Commission completed');
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      const friendlyMessage = message.includes('at least one approved deliverable')
        ? 'No approved final deliverable yet.'
        : message.includes('active deliverables')
          ? 'One or more deliverables are still awaiting review.'
          : message.includes('milestone')
        ? 'All milestones must be approved before completion.'
        : message.includes('deliverable')
          ? 'All deliverables must be approved before completion.'
          : message.includes('revision')
            ? 'Resolve all revision requests before completion.'
            : message.includes('final delivery')
              ? 'Accept the current Final Delivery before completing.'
            : 'Could not complete this commission.';
      setCompletionError(friendlyMessage);
      showToast(friendlyMessage);
    } finally {
      setCompletionLoading(false);
    }
  };

  const closeReviewDialog = () => {
    if (reviewSubmitting) return;
    setReviewDialogOpen(false);
    setReviewEditing(false);
    setReviewRating(null);
    setReviewText('');
    setReviewSubmitError(undefined);
  };

  const handleSubmitArtistReview = async () => {
    if (
      !realCommission
      || orderId !== realCommission.id
      || !user
      || user.role !== 'client'
      || user.id !== realCommission.client_id
      || realCommission.status !== 'COMPLETED'
      || reviewCheckState !== 'ready'
      || (reviewEditing ? !commissionReview || !canEditArtistReview(commissionReview) : commissionReview !== null)
      || reviewRating === null
      || !reviewText.trim()
      || reviewSubmitting
    ) return;

    setReviewSubmitting(true);
    setReviewSubmitError(undefined);
    try {
      if (reviewEditing && commissionReview) {
        const reviewId = 'review_id' in commissionReview ? commissionReview.review_id : commissionReview.id;
        const updatedReview = await updateArtistReview(reviewId, reviewRating, reviewText.trim());
        setCommissionReview((current) => current
          ? { ...current, rating: updatedReview.rating, review_text: updatedReview.review_text, edited_at: updatedReview.edited_at }
          : updatedReview);
      } else {
        const submittedReview = await submitArtistReview(realCommission.id, reviewRating, reviewText.trim());
        setCommissionReview(submittedReview);
      }
      setReviewDialogOpen(false);
      setReviewEditing(false);
      setReviewText('');
      setReviewRating(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setReviewSubmitError(!reviewEditing
        ? 'Could not submit review. Please try again.'
        : message.includes('REVIEW_EDIT_WINDOW_EXPIRED')
          ? 'The 7-day edit window has expired.'
          : message.includes('REVIEW_ALREADY_EDITED')
            ? 'This review has already been edited.'
            : message.includes('REVIEW_NOT_AUTHORIZED')
              ? 'Only the original Client can edit this review.'
              : message.includes('INVALID_REVIEW')
                ? 'Enter a rating from 1 to 5 and nonblank review text.'
                : 'Could not save this review. Please try again.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const refreshPaymentStatus = async () => {
    if (!realCommission || paymentLoading) return;
    setCommissionPayment(null);
    setPaymentStatusCommissionId(null);
    setPaymentLoading(true);
    setPaymentError(undefined);
    try {
      const payment = await getCommissionPayment(realCommission.id);
      setCommissionPayment(payment);
      setPaymentStatusCommissionId(realCommission.id);
    } catch {
      setPaymentError('Could not load payment status. Please try again.');
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleAcceptDirectQuote = async () => {
    if (
      !realCommission
      || !user
      || user.role !== 'client'
      || user.id !== realCommission.client_id
      || realCommission.status !== 'REQUESTED'
      || realCommission.quote_status !== 'PENDING_CLIENT'
      || acceptingQuote
    ) return;
    setAcceptingQuote(true);
    try {
      const updated = await acceptDirectCommissionQuote(realCommission.id);
      setRealCommission(updated);
      showToast('Quote accepted. The Client can now fund Escrow.');
      void refreshPaymentStatus();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      showToast(message.includes('No valid artist quote')
        ? 'This quote is no longer available. Refresh the commission.'
        : 'Could not accept this quote. Refresh and try again.');
    } finally {
      setAcceptingQuote(false);
    }
  };

  const openDemoPaymentConfirmation = () => {
    if (
      !realCommission
      || orderId !== realCommission.id
      || !user
      || user.role !== 'client'
      || realCommission.client_id !== user.id
      || realCommission.status !== 'ACCEPTED'
      || !hasCommissionPaymentPrice(realCommission)
      || paymentActionInFlight.current
    ) return;

    demoPaymentDialogAccessibility.rememberTrigger();
    setPaymentError(undefined);
    setDemoPaymentDialogStep('confirm');
    setDemoPaymentDialogCommissionId(realCommission.id);
    setDemoPaymentConfirmOpen(true);
  };

  const closeDemoPaymentDialog = () => {
    if (paymentActionInFlight.current) return;
    setDemoPaymentConfirmOpen(false);
    setDemoPaymentDialogStep('confirm');
    setDemoPaymentDialogCommissionId(null);
    setPaymentError(undefined);
  };

  const handleConfirmDemoPayment = async () => {
    if (
      !realCommission
      || !user
      || orderId !== realCommission.id
      || !demoPaymentConfirmOpen
      || demoPaymentDialogCommissionId !== realCommission.id
      || demoPaymentDialogStep !== 'confirm'
      || user.role !== 'client'
      || realCommission.client_id !== user.id
      || realCommission.status !== 'ACCEPTED'
      || !hasCommissionPaymentPrice(realCommission)
      || paymentActionInFlight.current
    ) return;

    const requestedCommissionId = realCommission.id;
    let failureStage = 'demo-payment-rpc';
    paymentActionInFlight.current = true;
    setPaymentActionLoading(true);
    setDemoPaymentDialogStep('processing');
    setPaymentError(undefined);
    try {
      const simulatedPayment = await simulateCommissionPaymentDemoSuccess(realCommission.id);
      if (activeOrderId.current !== requestedCommissionId) return;
      failureStage = 'returned-payment-validation';
      if (
        simulatedPayment.commission_id !== realCommission.id
        || simulatedPayment.payer_id !== user.id
        || simulatedPayment.payee_id !== realCommission.artist_id
        || simulatedPayment.amount !== realCommission.amount
        || simulatedPayment.currency !== realCommission.currency
        || simulatedPayment.status !== 'PAID'
        || simulatedPayment.provider !== 'DEMO_SIMULATION'
        || !simulatedPayment.demo_paid_at
        || simulatedPayment.provider_reference !== null
        || simulatedPayment.provider_verified_at
      ) {
        throw new Error('The Escrow funding record could not be verified.');
      }
      const [allocations, stageRows] = await Promise.all([
        listCommissionEscrowAllocations(requestedCommissionId),
        listCommissionMilestones(requestedCommissionId),
      ]);
      if (activeOrderId.current !== requestedCommissionId) return;
      setCommissionPayment(simulatedPayment);
      setEscrowAllocations(allocations);
      setEscrowAllocationsError(undefined);
      setMilestones(stageRows);
      setPaymentStatusCommissionId(requestedCommissionId);
      setDemoPaymentDialogStep('receipt');
      setDemoPaymentConfirmOpen(false);
      setDemoPaymentDialogCommissionId(null);
      showToast('Escrow funded. Each work stage now has an allocated amount.');
    } catch (error) {
      if (activeOrderId.current !== requestedCommissionId) return;
      const diagnostics = getDemoPaymentFailureDiagnostics(error, failureStage);
      if (import.meta.env.DEV) {
        const errorRecord = typeof error === 'object' && error !== null
          ? error as { message?: unknown }
          : null;
        const originalMessage = typeof errorRecord?.message === 'string'
          ? errorRecord.message
          : error instanceof Error ? error.message : '';
        console.error('ArtGuard: demo payment failed', {
          operation: failureStage,
          ...diagnostics,
          message: sanitizeDemoPaymentErrorMessage(originalMessage),
          supabase: supabaseConfigurationStatus,
        });
      }
      setDemoPaymentDialogStep('confirm');
      setPaymentError(getDemoPaymentErrorCopy(diagnostics.category));
    } finally {
      paymentActionInFlight.current = false;
      setPaymentActionLoading(false);
    }
  };

  const handleRefundPayment = async () => {
    if (
      !realCommission
      || orderId !== realCommission.id
      || !user
      || user.role !== 'client'
      || realCommission.status !== 'CANCELLED'
      || !commissionPayment
      || commissionPayment.commission_id !== realCommission.id
      || commissionPayment.payer_id !== user.id
      || commissionPayment.payee_id !== realCommission.artist_id
      || commissionPayment.amount !== realCommission.amount
      || commissionPayment.currency !== realCommission.currency
      || commissionPayment.status !== 'PAID'
      || commissionPayment.provider !== 'DEMO_SIMULATION'
      || !commissionPayment.demo_paid_at
      || commissionPayment.provider_reference !== null
      || commissionPayment.provider_verified_at
      || paymentActionInFlight.current
    ) return;

    const heldAmountBeforeReturn = Number(escrowAllocations
      .filter((allocation) => allocation.status === 'HELD')
      .reduce((sum, allocation) => sum + allocation.amount, 0)
      .toFixed(2));
    if (heldAmountBeforeReturn <= 0) return;

    const requestedCommissionId = realCommission.id;
    paymentActionInFlight.current = true;
    setRefundSubmitting(true);
    setRefundError(undefined);
    try {
      const refundedPayment = await simulateCommissionPaymentRefund(commissionPayment.id);
      if (activeOrderId.current !== requestedCommissionId) return;
      if (
        refundedPayment.id !== commissionPayment.id
        || refundedPayment.commission_id !== requestedCommissionId
        || refundedPayment.payer_id !== user.id
        || refundedPayment.payee_id !== realCommission.artist_id
        || refundedPayment.amount !== commissionPayment.amount
        || refundedPayment.currency !== commissionPayment.currency
        || refundedPayment.status !== 'REFUNDED'
        || refundedPayment.provider !== 'DEMO_SIMULATION'
        || !refundedPayment.demo_paid_at
        || refundedPayment.provider_reference !== null
        || refundedPayment.provider_verified_at
        || Number(refundedPayment.refunded_amount) !== heldAmountBeforeReturn
        || !refundedPayment.refunded_at
      ) {
        throw new Error('The returned Escrow amount could not be verified.');
      }
      setCommissionPayment(refundedPayment);
      try {
        setEscrowAllocations(await listCommissionEscrowAllocations(requestedCommissionId));
        setEscrowAllocationsError(undefined);
      } catch {
        setEscrowAllocationsError('The return was recorded, but the latest Escrow breakdown could not be refreshed.');
      }
      setRefundDialogOpen(false);
      showToast('The remaining held balance has been returned to the Client.');
    } catch (error) {
      if (activeOrderId.current !== requestedCommissionId) return;
      const message = error instanceof Error ? error.message : '';
      const friendlyMessage = message.includes('Only cancelled commissions')
        ? 'This commission must be cancelled before its payment can be refunded.'
        : message.includes('Only paid')
          ? 'Only a paid payment can be refunded.'
          : message.includes('Provider-verified payments')
            ? 'This payment cannot be returned through the Escrow workflow.'
            : message.includes('DEMO_PAYMENTS_DISABLED')
              ? 'Escrow return is unavailable. No balance was changed.'
              : message.includes('does not match')
                ? 'This payment does not match the commission.'
                : 'Could not refund this payment. Please try again.';
      setRefundError(friendlyMessage);
    } finally {
      paymentActionInFlight.current = false;
      setRefundSubmitting(false);
    }
  };

  const handlePostProgress = async (event: FormEvent) => {
    event.preventDefault();
    if (!realCommission || postingProgress) return;
    const percent = Number(progressPercent);
    const note = progressNote.trim();
    if (!Number.isInteger(percent) || percent < 0 || percent > 100 || !note) {
      showToast('Enter progress from 0 to 100 and a note.');
      return;
    }
    setPostingProgress(true);
    try {
      const update = await createCommissionProgress(realCommission.id, percent, note);
      setProgressUpdates((current) => [update, ...current]);
      setProgressNote('');
      showToast('Progress update posted');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not post progress.');
    } finally {
      setPostingProgress(false);
    }
  };

  const handleDeliverableSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !realCommission || !user || user.id !== realCommission.artist_id) return;
    setUploadingDeliverable(true);
    try {
      const title = deliverableTitle.trim() || file.name.replace(/\.[^/.]+$/, '').trim() || 'Commission deliverable';
      const submitted = await uploadCommissionDeliverable(user.id, realCommission.id, title, deliverableDescription.trim(), file);
      setDeliverables((current) => [submitted, ...current]);
      setRevisionRefreshKey((current) => current + 1);
      await refreshCommissionStatus();
      setDeliverableTitle('');
      setDeliverableDescription('');
      if (submitted.protected_storage_path) {
        try {
          const url = await createCommissionDeliverableSignedUrl(realCommission.id, submitted);
          setDeliverableUrls((current) => ({ ...current, [submitted.id]: url }));
        } catch {
          setDeliverablesError('The deliverable was submitted, but its preview could not be loaded.');
        }
      }
      showToast('Deliverable submitted');
    } catch (error) {
      try {
        const refreshedDeliverables = await listCommissionDeliverables(realCommission.id);
        setDeliverables(refreshedDeliverables);
      } catch {
        setDeliverablesError('The upload failed and deliverable status could not be refreshed.');
      }
      showToast(error instanceof Error ? error.message : 'Could not submit deliverable.');
    } finally {
      setUploadingDeliverable(false);
    }
  };

  const handleApproveDeliverable = async (deliverableId: string) => {
    if (!realCommission || !user || user.id !== realCommission.client_id || approvingDeliverableId) return;
    if (!window.confirm('Approve this deliverable?')) return;
    setApprovingDeliverableId(deliverableId);
    try {
      const approved = await approveCommissionDeliverable(deliverableId);
      setDeliverables((current) => current.map((item) => item.id === approved.id ? approved : item));
      setRevisionRequests((current) => current.map((revision) => revision.response_deliverable_id === approved.id
        ? { ...revision, status: 'RESOLVED' }
        : revision));
      setRevisionRefreshKey((current) => current + 1);
      showToast('Deliverable Approved');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not approve deliverable.');
    } finally {
      setApprovingDeliverableId(null);
    }
  };

  const handleMessageCounterparty = async () => {
    if (!realCommission) return;
    const counterpartyId = realCommission.client_id === user?.id ? realCommission.artist_id : realCommission.client_id;
    const conversationId = await startConversation(counterpartyId);
    if (conversationId) navigate(`/chat/${conversationId}`);
    else showToast('Could not start the conversation. Please try again.');
  };

  const handleCopyCommissionReference = async () => {
    if (!realCommission) return;
    try {
      await navigator.clipboard.writeText(realCommission.order_ref);
      showToast('Commission ID copied');
    } catch {
      showToast('Could not copy the commission ID.');
    }
  };

  if (!mockOrder) {
    if (realLoading) {
      return (
        <ScreenShell
          contentClassName="commission-workspace-content"
          header={
            <div className="px-hd commission-workspace-header">
              <IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" />
            </div>
          }
        >
          <div className="card t-sm c-mid" style={{ textAlign: 'center', padding: 24 }}>
            Loading commission…
          </div>
        </ScreenShell>
      );
    }

    if (realError || !realCommission || !user) {
      return (
        <ScreenShell
          contentClassName="commission-workspace-content"
          header={
            <div className="px-hd commission-workspace-header">
              <IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" />
            </div>
          }
        >
          <div className="card t-sm c-mid" style={{ textAlign: 'center', padding: 24 }}>
            This commission couldn&apos;t be found, or your account isn&apos;t one of its two real parties.
          </div>
        </ScreenShell>
      );
    }

    const isClient = realCommission.client_id === user.id;
    const isArtist = realCommission.artist_id === user.id;
    const canManagePayment = isClient && user.role === 'client';
    const escrowFundedAmount = Number(escrowAllocations.reduce((sum, allocation) => sum + allocation.amount, 0).toFixed(2));
    const escrowHeldAmount = Number(escrowAllocations
      .filter((allocation) => allocation.status === 'HELD')
      .reduce((sum, allocation) => sum + allocation.amount, 0)
      .toFixed(2));
    const escrowReleasedAmount = Number(escrowAllocations
      .filter((allocation) => allocation.status === 'RELEASED')
      .reduce((sum, allocation) => sum + allocation.amount, 0)
      .toFixed(2));
    const escrowReturnedAmount = Number(escrowAllocations
      .filter((allocation) => allocation.status === 'REFUNDED')
      .reduce((sum, allocation) => sum + allocation.amount, 0)
      .toFixed(2));
    const escrowAllocationTotalMatches = Boolean(commissionPayment)
      && escrowAllocations.length > 0
      && Math.abs(escrowFundedAmount - commissionPayment!.amount) < 0.005;
    const canRefundPayment = canManagePayment
      && orderId === realCommission.id
      && realCommission.status === 'CANCELLED'
      && paymentStatusCommissionId === realCommission.id
      && !paymentLoading
      && !escrowAllocationsLoading
      && escrowHeldAmount > 0
      && escrowAllocationTotalMatches
      && Boolean(commissionPayment)
      && commissionPayment?.commission_id === realCommission.id
      && commissionPayment?.payer_id === user.id
      && commissionPayment?.payee_id === realCommission.artist_id
      && commissionPayment?.status === 'PAID'
      && commissionPayment?.provider === 'DEMO_SIMULATION'
      && Boolean(commissionPayment?.demo_paid_at)
      && commissionPayment?.provider_reference === null
      && !commissionPayment?.provider_verified_at
      && commissionPayment?.amount === realCommission.amount
      && commissionPayment?.currency === realCommission.currency;
    const paymentAvailable = hasCommissionPaymentPrice(realCommission);
    const isPublicPostCommission = realCommission.public_post_id !== null;
    const requiresPaidPaymentBeforeStart = realCommission.service_id !== null
      || isPublicPostCommission
      || realCommission.quote_status === 'ACCEPTED';
    const paymentStatusKnown = paymentStatusCommissionId === realCommission.id && !paymentLoading && !paymentError;
    const canStartDemoPayment = canManagePayment
      && orderId === realCommission.id
      && realCommission.status === 'ACCEPTED'
      && paymentAvailable
      && paymentStatusKnown
      && (
        !commissionPayment
        || commissionPayment.status === 'FAILED'
        || (
          commissionPayment.status === 'PENDING'
          && commissionPayment.provider === null
          && commissionPayment.provider_reference === null
          && !commissionPayment.provider_verified_at
          && !commissionPayment.demo_paid_at
        )
      );
    const matchingPaymentIsPaid = paymentStatusKnown
      && commissionPayment?.commission_id === realCommission.id
      && commissionPayment.payer_id === realCommission.client_id
      && commissionPayment.payee_id === realCommission.artist_id
      && commissionPayment.amount === realCommission.amount
      && commissionPayment.currency === realCommission.currency
      && commissionPayment.status === 'PAID'
      && Boolean(commissionPayment.demo_paid_at)
      && commissionPayment.provider === 'DEMO_SIMULATION'
      && !commissionPayment.provider_verified_at
      && escrowAllocationTotalMatches;
    const matchingEscrowFundingRecorded = paymentStatusKnown
      && commissionPayment?.commission_id === realCommission.id
      && commissionPayment.payer_id === realCommission.client_id
      && commissionPayment.payee_id === realCommission.artist_id
      && commissionPayment.status === 'PAID'
      && Boolean(commissionPayment.demo_paid_at)
      && commissionPayment.provider === 'DEMO_SIMULATION'
      && commissionPayment.provider_reference === null
      && !commissionPayment.provider_verified_at
      && escrowAllocationTotalMatches;
    const collapsePaidPaymentPanel = shouldCollapsePaidPaymentPanel({
      matchingPaymentIsPaid,
      canRefundPayment,
      paymentStatus: commissionPayment?.status ?? null,
    });
    const showPaymentPanel = commissionPayment !== null
      && ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED', 'CANCELLED'].includes(realCommission.status);
    const paymentAmountMatchesCommission = realCommission.amount !== null
      && realCommission.amount !== undefined
      && commissionPayment?.amount === realCommission.amount
      && commissionPayment.currency === realCommission.currency;
    const escrowFundingReceipt = demoPaymentDialogStep === 'receipt'
      && matchingEscrowFundingRecorded
      && paymentAmountMatchesCommission
      && commissionPayment
      ? commissionPayment
      : null;
    const showEscrowFundingDialog = demoPaymentConfirmOpen
      && demoPaymentDialogCommissionId === realCommission.id
      && orderId === realCommission.id
      && canManagePayment
      && (demoPaymentDialogStep === 'receipt'
        ? Boolean(escrowFundingReceipt)
        : canStartDemoPayment || Boolean(paymentError));
    const paymentCardStatus = commissionPayment?.status === 'PENDING'
      ? { label: isClient ? 'Funding required' : 'Waiting for Client to fund Escrow', tone: 'c-warning' }
      : commissionPayment?.status === 'PAID'
        ? escrowAllocationsError
          ? { label: 'Escrow balance unavailable', tone: 'c-warning' }
          : escrowHeldAmount > 0 && escrowReleasedAmount > 0
            ? { label: 'Partially released', tone: 'c-warning' }
            : escrowHeldAmount > 0
              ? { label: 'Held in Escrow', tone: 'c-warning' }
              : escrowReleasedAmount > 0
                ? { label: 'Fully released to Artist', tone: 'c-success' }
                : { label: 'Escrow balance settled', tone: 'c-low' }
        : commissionPayment?.status === 'FAILED'
          ? { label: 'Funding failed', tone: 'c-danger' }
          : commissionPayment?.status === 'VOIDED'
            ? { label: 'Cancelled', tone: 'c-mid' }
            : commissionPayment?.status === 'REFUNDED'
              ? { label: escrowReleasedAmount > 0 ? 'Remaining balance returned' : 'Returned to Client', tone: 'c-success' }
              : realCommission.status === 'ACCEPTED' && paymentAvailable
                ? { label: isClient ? 'Funding required' : 'Waiting for Client to fund Escrow', tone: 'c-warning' }
                : !paymentAvailable
                  ? { label: 'Price not agreed', tone: 'c-low' }
                  : { label: 'Escrow status unavailable', tone: 'c-low' };
      const isReviewEligibleClient = isClient && user.role === 'client';
    const reviewEditEligible = isReviewEligibleClient
      && realCommission.status === 'COMPLETED'
      && reviewCheckState === 'ready'
      && commissionReview !== null
      && canEditArtistReview(commissionReview);
    const dueAt = getCommissionDueAt(realCommission);
    const now = new Date();
    const isActiveDeadlineStatus = realCommission.status === 'IN_PROGRESS' || realCommission.status === 'REVISION_REQUESTED';
    const deadlineOverdue = isActiveDeadlineStatus && isCommissionOverdue(realCommission, now);
    const dueAtMilliseconds = dueAt ? Date.parse(dueAt) : Number.NaN;
    const remainingMilliseconds = dueAtMilliseconds - now.getTime();
    const remainingDays = remainingMilliseconds > 0 ? Math.ceil(remainingMilliseconds / 86_400_000) : 0;
    const overdueWholeDays = deadlineOverdue ? Math.floor((now.getTime() - dueAtMilliseconds) / 86_400_000) : 0;
    const completionBlocker = getCommissionCompletionBlocker({
      commissionStatus: realCommission.status,
      deliverables,
      deliverablesLoading,
      deliverablesError,
      milestones,
      milestonesLoading,
      milestonesError,
      revisions: revisionRequests,
      revisionsLoading: revisionRequestsLoading,
      revisionsError: revisionRequestsError,
    });
    const finalDeliveryRequired = realCommission.final_delivery_required === true;
    const finalDeliveryAcceptanceForCommission = finalDeliveryAcceptance?.commissionId === realCommission.id
      ? finalDeliveryAcceptance
      : null;
    const finalDeliveryAccepted = !finalDeliveryRequired
      || Boolean(finalDeliveryAcceptanceForCommission?.loaded && finalDeliveryAcceptanceForCommission.accepted);
    const completionReady = completionBlocker === null && finalDeliveryAccepted;
    const currentMilestoneIndex = milestones.findIndex((milestone) => milestone.status === 'IN_PROGRESS');
    const activeMilestoneIndex = currentMilestoneIndex >= 0
      ? currentMilestoneIndex
      : milestones.findIndex((milestone) => milestone.status === 'SUBMITTED');
    const nextMilestoneIndex = activeMilestoneIndex >= 0
      ? activeMilestoneIndex
      : milestones.findIndex((milestone) => milestone.status === 'PENDING');
    const activeMilestone = activeMilestoneIndex >= 0 ? milestones[activeMilestoneIndex] : null;
    const submittedMilestone = milestones.find((milestone) => milestone.status === 'SUBMITTED') ?? null;
    const isQuoteAwaitingArtist = realCommission.status === 'REQUESTED' && realCommission.quote_status === 'AWAITING_ARTIST';
    const isQuoteAwaitingClient = realCommission.status === 'REQUESTED' && realCommission.quote_status === 'PENDING_CLIENT';
    const hasBudgetGuide = realCommission.client_budget !== null
      && realCommission.client_budget !== undefined
      && Boolean(realCommission.client_budget_currency);
    const hasProposedQuote = realCommission.proposed_amount !== null
      && realCommission.proposed_amount !== undefined
      && Boolean(realCommission.proposed_currency);
    const showAgreedPrice = realCommission.amount !== null
      && realCommission.amount !== undefined
      && Boolean(realCommission.currency)
      && !isQuoteAwaitingArtist
      && !isQuoteAwaitingClient;
    const showBudgetGuide = realCommission.status === 'REQUESTED'
      && realCommission.quote_status !== 'ACCEPTED'
      && hasBudgetGuide;
    const showProposedQuote = isQuoteAwaitingClient && hasProposedQuote;
    const showEstimatedHours = realCommission.estimated_working_hours !== null
      && realCommission.estimated_working_hours !== undefined
      && (isQuoteAwaitingClient || ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status));
    const showDeadlineWithoutFallback = realCommission.status === 'REQUESTED'
      || realCommission.status === 'CANCELLED'
      || realCommission.status === 'REJECTED';
    const showDeadlineSummary = isQuoteAwaitingClient
      || Boolean(formatDateOnly(realCommission.target_deadline))
      || ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status);
    const canCancelCommission = (
      isClient && ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status)
    ) || (
      isArtist && ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status)
    );
    const startableMilestone = isArtist && realCommission.status === 'IN_PROGRESS'
      ? milestones.find((milestone, index) => milestone.status === 'PENDING'
        && milestones.slice(0, index).every((previous) => previous.status === 'SUBMITTED' || previous.status === 'APPROVED')) ?? null
      : null;
    const submittedDeliverableExists = deliverables.some((deliverable) => deliverable.status === 'SUBMITTED');
    const submittedMilestoneExists = milestones.some((milestone) => milestone.status === 'SUBMITTED');
    const activeRevisionExists = revisionRequests.some((revision) => ['OPEN', 'IN_PROGRESS', 'SUBMITTED'].includes(revision.status));
    const historyEvents: Array<{ label: string; timestamp: string | null }> = [];
    const addHistoryEvent = (label: string, value: string | null | undefined, includeWithoutTimestamp = false) => {
      const timestamp = formatDemoTimestamp(value);
      if (timestamp || includeWithoutTimestamp) historyEvents.push({ label, timestamp });
    };
    addHistoryEvent('Request submitted', realCommission.requested_at);
    if ((realCommission.quote_status === 'PENDING_CLIENT' || realCommission.quote_status === 'ACCEPTED') && hasProposedQuote) {
      addHistoryEvent('Quote proposed', null, true);
    }
    if (realCommission.quote_status === 'ACCEPTED') {
      addHistoryEvent('Quote accepted', realCommission.quote_accepted_at ?? realCommission.accepted_at, true);
    } else {
      addHistoryEvent(
        'Commission accepted',
        realCommission.accepted_at,
        ['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status),
      );
    }
    if (matchingPaymentIsPaid) {
      addHistoryEvent(
        commissionPayment?.demo_paid_at ? 'Escrow funded' : 'Payment confirmed',
        commissionPayment?.demo_paid_at ?? commissionPayment?.paid_at,
        true,
      );
    }
    addHistoryEvent(
      'Work started',
      realCommission.started_at,
      ['IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status),
    );
    if (realCommission.status === 'COMPLETED' || realCommission.completed_at) {
      addHistoryEvent('Work completed', realCommission.completed_at, realCommission.status === 'COMPLETED');
    } else if (realCommission.status === 'CANCELLED' || realCommission.cancelled_at) {
      addHistoryEvent('Commission cancelled', realCommission.cancelled_at, realCommission.status === 'CANCELLED');
    } else if (realCommission.status === 'REJECTED' || realCommission.rejected_at) {
      addHistoryEvent('Request rejected', realCommission.rejected_at, realCommission.status === 'REJECTED');
    }

    let nextStepTitle = 'Commission status';
    let nextStepDescription = 'Review the commission details below.';
    if (realCommission.status === 'REQUESTED') {
      if (isQuoteAwaitingArtist) {
        nextStepTitle = 'Awaiting Artist Quote';
        nextStepDescription = isArtist
          ? 'Review the brief and prepare a quote for the Client.'
          : 'The Artist is preparing a quote. You can message them if you have questions.';
      } else if (isQuoteAwaitingClient) {
        nextStepTitle = isClient ? 'Review Artist Quote' : 'Waiting for Client to Review Quote';
        nextStepDescription = isClient
          ? 'Compare the proposed price and estimated work with your budget guide, then accept the quote if it works for you.'
          : 'Your quote is ready. The Client needs to review and accept it before work can begin.';
      } else {
        nextStepTitle = 'Awaiting Artist Response';
        nextStepDescription = 'The commission request is waiting for the Artist to respond.';
      }
    } else if (realCommission.status === 'ACCEPTED') {
      nextStepTitle = isArtist
        ? requiresPaidPaymentBeforeStart && !matchingPaymentIsPaid ? 'Waiting for Client to Fund Escrow' : 'Ready to Start Work'
        : requiresPaidPaymentBeforeStart && !matchingPaymentIsPaid ? 'Fund Escrow' : 'Waiting for Artist to Start';
      nextStepDescription = isClient
        ? requiresPaidPaymentBeforeStart && !matchingPaymentIsPaid
          ? 'Fund the agreed amount to secure the commission. The amount will be released as you approve each work stage.'
          : 'Your Artist will start work when they are ready.'
        : requiresPaidPaymentBeforeStart && !matchingPaymentIsPaid
          ? 'The Client needs to fund Escrow before you can start. Each approved milestone releases its allocated amount to you.'
          : 'Start work when you are ready to begin the commission.';
    } else if (realCommission.status === 'IN_PROGRESS') {
      const nextAction = getInProgressCommissionNextAction({
        isArtist,
        isClient,
        completionReady,
        submittedDeliverableExists,
        activeMilestone: activeMilestone ? { name: activeMilestone.name, status: activeMilestone.status } : null,
        submittedMilestone: submittedMilestone ? { name: submittedMilestone.name } : null,
        startableMilestone: startableMilestone ? { name: startableMilestone.name } : null,
      });
      nextStepTitle = nextAction.title;
      nextStepDescription = nextAction.description;
    } else if (realCommission.status === 'REVISION_REQUESTED') {
      if (completionReady && isClient) {
        nextStepTitle = 'All Required Work Approved — Ready to Complete';
        nextStepDescription = 'All deliverables, milestones, and revisions are clear. You can close the commission.';
      } else {
        nextStepTitle = isArtist ? 'Respond to the requested changes' : 'Waiting for revised artwork';
        nextStepDescription = isArtist
          ? 'Review the revision request and upload the revised artwork as a new deliverable.'
          : 'The Artist is preparing revised artwork. You can review it when it is submitted.';
      }
    } else if (realCommission.status === 'COMPLETED') {
      nextStepTitle = 'Review finished work';
      nextStepDescription = 'Deliverables and transaction history remain available.';
    } else if (realCommission.status === 'CANCELLED') {
      nextStepTitle = 'Cancellation details';
      nextStepDescription = 'No further work is expected.';
    } else if (realCommission.status === 'REJECTED') {
      nextStepTitle = 'Request details';
      nextStepDescription = 'This request is no longer active.';
    }

    const overviewContent = (
      <section className="workspace-overview" aria-label="People and agreement">
        <div className="row gap-10 workspace-counterparty">
          <div
            className="avatar avatar-sm"
            style={realCounterparty?.avatar_data_url ? { backgroundImage: `url(${realCounterparty.avatar_data_url})`, backgroundSize: 'cover' } : {}}
          >
            {!realCounterparty?.avatar_data_url && initialsFor(realCounterparty?.name ?? '?')}
          </div>
          <div style={{ textAlign: 'left', minWidth: 0 }}>
            <div className="t-sm fw-700">{realCounterparty?.name ?? 'Unknown'}</div>
            <div className="t-xs c-low">{isClient ? 'Artist' : 'Client'} · {isClient ? 'Your artist' : 'Your client'}</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm workspace-message-button" onClick={() => void handleMessageCounterparty()}>
            <Icon name="chat" style={{ width: 14, height: 14 }} />
            Message {isClient ? 'Artist' : 'Client'}
          </button>
        </div>
        {realCommission.service_name_snapshot && (
          <div className="workspace-service-meta">
            <span>Service · {realCommission.service_name_snapshot}</span>
            {realCommission.turnaround_days_snapshot !== null && realCommission.turnaround_days_snapshot !== undefined && (
              <span>Typical turnaround · {realCommission.turnaround_days_snapshot} days</span>
            )}
          </div>
        )}
        {(showAgreedPrice || showBudgetGuide || showProposedQuote || showEstimatedHours || showDeadlineSummary || realCommission.status === 'COMPLETED') && (
          <div className="workspace-summary-metrics">
            {showAgreedPrice && (
              <div className="workspace-summary-metric workspace-summary-metric-primary">
                <div className="workspace-agreed-price-label">
                  <span>Agreed Price</span>
                  {collapsePaidPaymentPanel && (
                    <span
                      className={`badge ${escrowHeldAmount > 0 ? 'badge-warning' : 'badge-success'} workspace-paid-badge`}
                      role="status"
                    >
                      {escrowHeldAmount > 0 ? 'In Escrow' : 'Released'}
                    </span>
                  )}
                </div>
                <strong>{formatDemoAmount(realCommission.amount!, realCommission.currency!)}</strong>
              </div>
            )}
            {showBudgetGuide && (
              <div className="workspace-summary-metric">
                <span>{isQuoteAwaitingClient ? 'Client Budget · Guide' : 'Client Budget'}</span>
                <strong>{formatDemoAmount(realCommission.client_budget!, realCommission.client_budget_currency!)}</strong>
              </div>
            )}
            {showProposedQuote && (
              <div className="workspace-summary-metric">
                <span>Proposed Price</span>
                <strong>
                  {formatDemoAmount(realCommission.proposed_amount!, realCommission.proposed_currency!)}
                  {' '}<span className="workspace-currency-code">{realCommission.proposed_currency}</span>
                </strong>
              </div>
            )}
            {showEstimatedHours && (
              <div className="workspace-summary-metric">
                <span>Estimated Work</span>
                <strong>{realCommission.estimated_working_hours} {realCommission.estimated_working_hours === 1 ? 'hour' : 'hours'}</strong>
              </div>
            )}
            {showDeadlineSummary && (
              <div className="workspace-summary-metric">
                <span>Target Deadline</span>
                <strong>
                  {formatDateOnly(realCommission.target_deadline)
                    ?? (showDeadlineWithoutFallback && !isQuoteAwaitingClient ? null : 'No deadline set')}
                </strong>
                {formatDateOnly(realCommission.target_deadline) && isActiveDeadlineStatus && (deadlineOverdue ? (
                  <small className="c-danger">
                    {overdueWholeDays > 0 ? `Overdue by ${overdueWholeDays} day${overdueWholeDays === 1 ? '' : 's'}` : 'Overdue by less than 1 day'}
                  </small>
                ) : remainingMilliseconds === 0 ? (
                  <small className="c-warning">Due now</small>
                ) : (
                  <small>{remainingDays} day{remainingDays === 1 ? '' : 's'} remaining</small>
                ))}
              </div>
            )}
            {realCommission.status === 'COMPLETED' && (
              <div className="workspace-summary-metric">
                <span>Completed</span>
                <strong>{formatCommissionDate(realCommission.completed_at) ?? 'Date not recorded'}</strong>
              </div>
            )}
          </div>
        )}
        {(isQuoteAwaitingClient || (realCommission.status === 'ACCEPTED' && requiresPaidPaymentBeforeStart)) && (
          <p className="workspace-quote-payment-note">
            {isQuoteAwaitingClient
              ? 'Accepting the quote does not fund the commission. After acceptance, the Client can fund Escrow and the agreed amount will be split across the work stages.'
              : 'The agreed amount is held in Escrow and released to the Artist in equal portions after each Client-approved milestone.'}
          </p>
        )}
      </section>
    );

    return (
      <ScreenShell
        contentClassName="commission-workspace-content"
        header={
          <div className="px-hd row-between commission-workspace-header workspace-editorial-header">
            <div className="row gap-10 workspace-header-main">
              <IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" />
              <div className="workspace-header-title">
                <div className="workspace-header-heading">
                  <h1>{realCommission.title}</h1>
                  <span className={`badge ${realCommission.status === 'REQUESTED' || realCommission.status === 'REVISION_REQUESTED' ? 'badge-warning' : realCommission.status === 'REJECTED' || realCommission.status === 'CANCELLED' ? 'badge-danger' : realCommission.status === 'COMPLETED' ? 'badge-success' : 'badge-accent'}`}>
                    {COMMISSION_STATUS_LABELS[realCommission.status]}
                  </span>
                </div>
                <div className="workspace-reference">
                  <span>{realCommission.order_ref}</span>
                  <button type="button" className="workspace-copy-button" onClick={() => void handleCopyCommissionReference()} aria-label="Copy commission ID">
                    Copy
                  </button>
                </div>
              </div>
            </div>
            {user && (
              <OptionsMenu
                ariaLabel="Commission options"
                items={[
                  ...(canCancelCommission ? [{
                    label: cancellingCommission ? 'Cancelling…' : 'Cancel Commission',
                    danger: true,
                    onClick: () => {
                      if (!cancellingCommission) openCancellationDialog();
                    },
                  }] : []),
                  {
                    label: 'Report commission issue',
                    onClick: () => setReportTarget({
                      type: 'COMMISSION',
                      id: realCommission.id,
                      label: realCommission.order_ref,
                    }),
                  },
                ]}
              />
            )}
          </div>
        }
      >
        <div className="workspace-layout">
        <div className="workspace-main-stack">
        <section className="workspace-next-action" aria-labelledby="workspace-next-action-title">
          <div className="workspace-next-action-copy">
            <div
              className={`workspace-status-freshness is-${commissionStatusRefresh}`}
              role={commissionStatusRefresh === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              {commissionStatusRefresh === 'refreshing'
                ? 'Refreshing commission status…'
                : commissionStatusRefresh === 'updated'
                  ? 'Commission status updated.'
                  : commissionStatusRefresh === 'error'
                    ? 'Commission status could not be refreshed.'
                    : ''}
            </div>
            <h2 id="workspace-next-action-title" ref={nextActionTitleRef} tabIndex={-1}>{nextStepTitle}</h2>
            <p>{nextStepDescription}</p>
            {realCommission.status === 'CANCELLED' && (
              <div className="workspace-terminal-reason">
                <strong>Cancellation reason</strong>
                <span>{realCommission.cancellation_reason || 'No reason was provided.'}</span>
                {realCommission.cancelled_by && <small>Cancelled by {realCommission.cancelled_by === realCommission.client_id ? 'Client' : 'Artist'}</small>}
              </div>
            )}
            {realCommission.status === 'REJECTED' && (
              <div className="workspace-terminal-reason">
                <strong>Rejection reason</strong>
                <span>{realCommission.rejection_reason || 'No reason was provided.'}</span>
              </div>
            )}
          </div>
          <div className="workspace-next-action-controls">
            {isArtist && isQuoteAwaitingArtist && (
              <button type="button" className="btn btn-primary" onClick={() => navigate('/home')}>
                Go to dashboard to submit quote
              </button>
            )}
            {isClient && isQuoteAwaitingClient && (
              <>
                <div className="t-xs c-low workspace-action-note">
                  This proposed price is separate from your budget guide. Estimated working hours are not a delivery-date guarantee.
                </div>
                <button type="button" className="btn btn-primary" disabled={acceptingQuote} onClick={() => void handleAcceptDirectQuote()}>
                  {acceptingQuote ? 'Accepting…' : 'Accept Quote'}
                </button>
              </>
            )}
            {realCommission.status === 'ACCEPTED' && isClient && canStartDemoPayment && (
              <button
                type="button"
                className="btn btn-primary workspace-payment-pay-button"
                onClick={openDemoPaymentConfirmation}
                disabled={paymentActionLoading}
              >
                Fund Escrow · {formatDemoAmount(realCommission.amount!, realCommission.currency!)}
              </button>
            )}
            {realCommission.status === 'ACCEPTED' && isArtist && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleStartCommission()}
                  disabled={startingCommission || (requiresPaidPaymentBeforeStart && !matchingPaymentIsPaid)}
                >
                  {startingCommission ? 'Starting…' : 'Start Commission'}
                </button>
              </>
            )}
            {isClient && ['IN_PROGRESS', 'REVISION_REQUESTED'].includes(realCommission.status) && (
              <>
                {completionReady ? (
                  <button
                    type="button"
                    className="btn btn-primary commission-complete-button"
                    onClick={(event) => {
                      completionDialogAccessibility.rememberTrigger(event.currentTarget);
                      setCompletionDialogOpen(true);
                    }}
                    disabled={completionLoading}
                  >
                    Complete Commission
                  </button>
                  ) : null}
                {completionError && <div className="t-xs c-danger" role="alert">{completionError}</div>}
                {revisionRequestsError && (
                  <div className="t-xs c-danger" role="alert">
                    Revision status could not be verified. {revisionRequestsError}
                    <button type="button" className="link-sm" onClick={() => setRevisionRefreshKey((current) => current + 1)}>Retry</button>
                  </div>
                )}
              </>
            )}
            {isClient && realCommission.status === 'IN_PROGRESS' && !completionReady && submittedDeliverableExists && (
              <a className="btn btn-primary" href="#commission-deliverables">Review submitted artwork</a>
            )}
            {isClient && realCommission.status === 'IN_PROGRESS' && !completionReady && !submittedDeliverableExists && submittedMilestoneExists && (
              <a className="btn btn-primary" href="#workspace-milestones">Review submitted stage</a>
            )}
            {isArtist && realCommission.status === 'IN_PROGRESS' && startableMilestone && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleStartMilestone(startableMilestone.id)}
                disabled={milestoneActionId !== null}
              >
                {milestoneActionId === startableMilestone.id ? 'Starting…' : `Start ${startableMilestone.name}`}
              </button>
            )}
            {isArtist && realCommission.status === 'IN_PROGRESS' && !startableMilestone && activeMilestone?.status === 'IN_PROGRESS' && (
              <a className="btn btn-primary" href="#workspace-current-milestone">Go to current stage</a>
            )}
            {isArtist && realCommission.status === 'IN_PROGRESS' && !startableMilestone && !activeMilestone && (
              <a className="btn btn-primary" href="#commission-deliverables">Go to Deliverables</a>
            )}
            {realCommission.status === 'REVISION_REQUESTED' && !completionReady && (
              <a className="btn btn-primary" href={isArtist ? '#commission-deliverables' : '#commission-revisions'}>
                {isArtist ? 'Go to Deliverables' : 'Review revision request'}
              </a>
            )}
            {realCommission.status === 'COMPLETED' && isReviewEligibleClient && reviewCheckState === 'loading' && (
              <div className="t-xs c-low" role="status">Checking review status…</div>
            )}
            {realCommission.status === 'COMPLETED' && isReviewEligibleClient && reviewCheckState === 'error' && (
              <div>
                <div className="t-xs c-danger" role="alert">Could not check review status.</div>
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => setReviewCheckRetry((retry) => retry + 1)}>Try again</button>
              </div>
            )}
            {realCommission.status === 'COMPLETED' && isReviewEligibleClient && reviewCheckState === 'ready' && commissionReview && (
              <div className="workspace-review-summary">
                <div className="t-sm fw-700 c-success">Review Submitted</div>
                {commissionReview.edited_at && <div className="t-xs c-low" style={{ marginTop: 4 }}>Edited</div>}
                <div className="row gap-8" aria-label={`Rating: ${commissionReview.rating} out of 5`} style={{ marginTop: 6 }}>
                  {[1, 2, 3, 4, 5].map((rating) => (
                    <Icon key={rating} name="star" style={{ width: 14, height: 14, stroke: 'none', fill: rating <= commissionReview.rating ? 'var(--ag-amber)' : 'var(--ag-border)' }} />
                  ))}
                </div>
                <div className="t-sm c-mid" style={{ marginTop: 6, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{commissionReview.review_text}</div>
                {reviewEditEligible && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: 10 }}
                    onClick={(event) => {
                      reviewDialogAccessibility.rememberTrigger(event.currentTarget);
                      setReviewEditing(true);
                      setReviewRating(commissionReview.rating);
                      setReviewText(commissionReview.review_text);
                      setReviewSubmitError(undefined);
                      setReviewDialogOpen(true);
                    }}
                  >
                    Edit Review
                  </button>
                )}
              </div>
            )}
            {realCommission.status === 'COMPLETED' && isReviewEligibleClient && reviewCheckState === 'ready' && !commissionReview && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={(event) => {
                  reviewDialogAccessibility.rememberTrigger(event.currentTarget);
                  setReviewDialogOpen(true);
                }}
              >
                Leave a Review
              </button>
            )}
          </div>
        </section>

        <main className="workspace-main-column">
        <section className="workspace-brief" aria-labelledby="workspace-brief-title">
          <h2 id="workspace-brief-title">Requirements / Brief</h2>
          <div className={`workspace-brief-description${!briefExpanded && (realCommission.description?.length ?? 0) > 500 ? ' is-collapsed' : ''}`}>
            {realCommission.description || 'No requirements provided yet.'}
          </div>
          {(realCommission.description?.length ?? 0) > 500 && (
            <button type="button" className="btn btn-ghost btn-sm workspace-show-more" onClick={() => setBriefExpanded((expanded) => !expanded)}>
              Show {briefExpanded ? 'Less' : 'More'}
            </button>
          )}
        </section>

        {(realCommission.status === 'ACCEPTED'
          || realCommission.status === 'IN_PROGRESS'
          || realCommission.status === 'REVISION_REQUESTED'
          || realCommission.status === 'COMPLETED') && (
          <section id="workspace-milestones" className="card workspace-milestone-card ag-liquid-glass-soft" style={{ marginBottom: 16 }}>
            <div className="workspace-section-heading">
              <h2>Work Stages</h2>
              <p>{escrowAllocations.length > 0
                ? 'Each Client-approved stage releases its allocated amount from Escrow to the Artist.'
                : 'Track each agreed stage here. Escrow amounts appear after the Client funds the commission.'}</p>
            </div>
            {realCommission.status === 'REVISION_REQUESTED' && (
              <p className="t-xs c-warning" style={{ margin: '0 0 12px', lineHeight: 1.5 }}>
                {isArtist
                  ? 'Next: start the revision, then upload the revised file in Deliverables.'
                  : 'Next: wait for the artist to upload revised work, then review it in Deliverables.'}
              </p>
            )}
            {milestonesLoading && <div className="t-xs c-low" role="status">Loading milestones...</div>}
            {!milestonesLoading && milestonesError && <div className="t-xs c-danger" role="alert">Could not load milestones.</div>}
            {!milestonesLoading && !milestonesError && milestones.length === 0 && <div className="t-xs c-low">No work stages are available yet.</div>}
            {!milestonesLoading && !milestonesError && milestones.length > 0 && (
              <div className="workspace-milestone-list" style={{ position: 'relative', paddingLeft: 4 }}>
                <div className="workspace-milestone-track" style={{ position: 'absolute', left: 13, top: 8, bottom: 8, width: 2, background: 'var(--ag-border-soft)' }} />
                <div className="workspace-milestone-items" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {milestones.map((milestone, index) => {
                    const statusKey: keyof typeof STATUS_DOT_STYLE = milestone.status === 'APPROVED'
                      ? 'approved'
                      : milestone.status === 'PENDING'
                        ? 'pending'
                        : 'in-progress';
                    const milestoneDate = milestone.approved_at ?? milestone.submitted_at ?? milestone.started_at;
                    const escrowAllocation = escrowAllocations.find((allocation) => allocation.milestone_id === milestone.id);
                    const canStart = isArtist
                      && realCommission.status === 'IN_PROGRESS'
                      && milestone.status === 'PENDING'
                      && milestones.slice(0, index).every((previous) => previous.status === 'SUBMITTED' || previous.status === 'APPROVED');
                    return (
                      <div
                        id={index === activeMilestoneIndex ? 'workspace-current-milestone' : undefined}
                        className="row gap-12 workspace-milestone-item"
                        key={milestone.id}
                        style={{ position: 'relative' }}
                      >
                        <div className="workspace-milestone-dot" data-status={milestone.status} style={{ width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, position: 'relative', ...STATUS_DOT_STYLE[statusKey] }}>
                          {milestone.status === 'APPROVED' && <Icon name="check-circle" style={{ width: 14, height: 14, stroke: '#08110c' }} />}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="row-between gap-10">
                            <span className={`t-sm fw-700${milestone.status === 'PENDING' ? ' c-low' : ''}`}>{milestone.sort_order}. {milestone.name}</span>
                            <span className="t-xs c-low workspace-milestone-status">
                              {milestone.status === 'SUBMITTED'
                                ? 'Awaiting review'
                                : milestone.status === 'APPROVED'
                                  ? 'Approved'
                                  : milestone.status === 'IN_PROGRESS'
                                    ? 'In progress'
                                    : index === nextMilestoneIndex ? 'Next' : 'Upcoming'}
                            </span>
                          </div>
                          {(milestone.note || milestoneDate) && <div className="t-xs c-low" style={{ marginTop: 3 }}>{milestone.note}{milestone.note && milestoneDate ? ' · ' : ''}{milestoneDate ? new Date(milestoneDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</div>}
                          {escrowAllocation && (
                            <div className="workspace-milestone-escrow">
                              <strong>{formatDemoAmount(escrowAllocation.amount, realCommission.currency ?? 'PHP')}</strong>
                              <span>{escrowAllocation.status === 'RELEASED'
                                ? 'Released to Artist'
                                : escrowAllocation.status === 'REFUNDED'
                                  ? 'Returned to Client'
                                  : 'Held in Escrow'}</span>
                            </div>
                          )}
                          {canStart && milestone.id !== startableMilestone?.id && (
                            <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void handleStartMilestone(milestone.id)} disabled={milestoneActionId !== null}>
                              {milestoneActionId === milestone.id ? 'Starting…' : 'Start'}
                            </button>
                          )}
                          {isArtist && realCommission.status === 'IN_PROGRESS' && milestone.status === 'IN_PROGRESS' && (
                            <div style={{ marginTop: 8 }}>
                              <textarea
                                className="textarea-field"
                                rows={2}
                                value={milestoneNoteId === milestone.id ? milestoneNote : ''}
                                onChange={(event) => { setMilestoneNoteId(milestone.id); setMilestoneNote(event.target.value); }}
                                placeholder="Optional milestone note"
                                aria-label={`Note for ${milestone.name}`}
                                style={{ marginBottom: 8 }}
                              />
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleSubmitMilestone(milestone.id)} disabled={milestoneActionId !== null}>
                                {milestoneActionId === milestone.id ? 'Submitting…' : 'Submit Milestone'}
                              </button>
                            </div>
                          )}
                          {isArtist && realCommission.status !== 'COMPLETED' && milestone.status === 'SUBMITTED' && <div className="t-xs c-low" style={{ marginTop: 8 }}>Awaiting client approval</div>}
                          {isClient && realCommission.status !== 'COMPLETED' && milestone.status === 'SUBMITTED' && (
                            <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void handleApproveMilestone(milestone.id)} disabled={milestoneActionId !== null}>
                              {milestoneActionId === milestone.id ? 'Approving…' : 'Approve'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {(realCommission.status === 'IN_PROGRESS'
          || realCommission.status === 'REVISION_REQUESTED'
          || realCommission.status === 'COMPLETED') && (
          <section id="commission-deliverables" className="card workspace-deliverables" style={{ marginBottom: 16 }}>
            <div className="row-between workspace-section-heading">
              <div>
                <h2>Work-in-Progress &amp; Milestone Attachments</h2>
                <p>Original requirements are above. Submitted artwork and its review state appear here.</p>
              </div>
              {isArtist && (realCommission.status === 'IN_PROGRESS' || realCommission.status === 'REVISION_REQUESTED') && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => deliverableFileRef.current?.click()} disabled={uploadingDeliverable}>
                  {uploadingDeliverable ? 'Processing…' : 'Upload Artwork'}
                </button>
              )}
            </div>
            <input ref={deliverableFileRef} type="file" accept="image/png,image/jpeg" style={{ display: 'none' }} onChange={(event) => void handleDeliverableSelected(event)} />
            {isArtist && (realCommission.status === 'IN_PROGRESS' || realCommission.status === 'REVISION_REQUESTED') && (
              <details className="workspace-deliverable-metadata">
                <summary>Add a title or note (optional)</summary>
                <div>
                  <label className="field-label" htmlFor="deliverable-title">Title (optional)</label>
                  <input id="deliverable-title" className="input-field" value={deliverableTitle} onChange={(event) => setDeliverableTitle(event.target.value)} placeholder="Final character render" style={{ marginBottom: 8 }} />
                  <label className="field-label" htmlFor="deliverable-description">Description (optional)</label>
                  <textarea id="deliverable-description" className="textarea-field" rows={2} value={deliverableDescription} onChange={(event) => setDeliverableDescription(event.target.value)} placeholder="Describe this submission." style={{ marginBottom: 8 }} />
                </div>
              </details>
            )}
            {deliverablesLoading && <div className="t-xs c-low" role="status">Loading deliverables…</div>}
            {!deliverablesLoading && deliverablesError && <div className="t-xs c-danger" role="alert">{deliverablesError}</div>}
            {!deliverablesLoading && !deliverablesError && visibleDeliverables.length === 0 && <div className="t-xs c-low">No deliverables submitted yet.</div>}
            {!deliverablesLoading && !deliverablesError && visibleDeliverables.length > 0 && (
              <div className="workspace-deliverable-gallery">
                {visibleDeliverables.map((deliverable) => {
                  const signedUrl = deliverableUrls[deliverable.id];
                  const isImage = isCommissionDeliverableImagePath(deliverable.protected_storage_path);
                  return (
                    <article key={deliverable.id} className="workspace-deliverable-item">
                      {isImage && (
                        signedUrl ? (
                          <button
                            type="button"
                            className="workspace-deliverable-preview-button"
                            onClick={(event) => {
                              artworkDialogAccessibility.rememberTrigger(event.currentTarget);
                              setActiveArtworkId(deliverable.id);
                            }}
                            aria-label={`Open ${deliverable.title} full preview`}
                          >
                            <ProtectedArtworkDisplay
                              className="workspace-deliverable-thumbnail"
                              src={signedUrl}
                              alt={`${deliverable.title} artwork thumbnail`}
                              fitMode="contain"
                            />
                          </button>
                        ) : (
                          <div className="workspace-deliverable-preview-unavailable" role="img" aria-label={`${deliverable.title} preview unavailable`}>
                            Preview unavailable
                          </div>
                        )
                      )}
                      {!isImage && deliverable.protected_storage_path && (
                        signedUrl ? (
                          <a
                            className="workspace-deliverable-file-tile"
                            href={signedUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <span className="workspace-deliverable-file-icon" aria-hidden="true">FILE</span>
                            <span>Open attachment</span>
                          </a>
                        ) : (
                          <div className="workspace-deliverable-preview-unavailable">
                            Attachment unavailable
                          </div>
                        )
                      )}
                      <div className="workspace-deliverable-details">
                        <div className="row-between">
                          <span className="t-sm fw-700 workspace-deliverable-title">{deliverable.title}</span>
                          <span className={`badge ${deliverable.status === 'SUBMITTED' || deliverable.status === 'APPROVED' ? 'badge-success' : deliverable.status === 'FAILED' ? 'badge-danger' : 'badge-warning'}`}>{deliverable.status}</span>
                        </div>
                        {deliverable.description && <div className="t-xs c-mid workspace-deliverable-description">{deliverable.description}</div>}
                        {deliverable.submitted_at && <div className="t-xs c-low workspace-deliverable-submitted">Submitted {new Date(deliverable.submitted_at).toLocaleString()}</div>}
                        {deliverable.status === 'FAILED' && (
                          <div className="t-xs c-danger workspace-deliverable-failure">
                            This upload failed. Upload a new file to retry; failed attempts do not block completion.
                          </div>
                        )}
                        {isClient && realCommission.status !== 'COMPLETED' && deliverable.status === 'SUBMITTED' && (
                          <div className="row gap-10 workspace-deliverable-actions">
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setReviewDeliverableId(deliverable.id); setRevisionSectionVisible(true); }}>Request Revision</button>
                            <button type="button" className="btn btn-primary btn-sm" disabled={approvingDeliverableId === deliverable.id} onClick={() => void handleApproveDeliverable(deliverable.id)}>
                              {approvingDeliverableId === deliverable.id ? 'Approving…' : 'Approve Deliverable'}
                            </button>
                          </div>
                        )}
                        {deliverable.status === 'APPROVED' && <div className="t-xs c-success workspace-deliverable-approved">Deliverable Approved</div>}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {finalDeliveryRequired && ['IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status) && (
          <FinalDeliverySection
            commissionId={realCommission.id}
            commissionStatus={realCommission.status}
            finalDeliveryRequired={realCommission.final_delivery_required}
            artistId={realCommission.artist_id}
            clientId={realCommission.client_id}
            viewerId={user.id}
            viewerRole={user.role}
            milestones={milestones}
            milestonesLoading={milestonesLoading}
            onAcceptanceStatusChange={handleFinalDeliveryAcceptanceStatusChange}
            onNotice={showToast}
          />
        )}

        {['ACCEPTED', 'IN_PROGRESS', 'REVISION_REQUESTED', 'COMPLETED'].includes(realCommission.status) && (
          <div
            id="commission-revisions"
            hidden={!revisionSectionVisible
              && !activeRevisionExists
              && !revisionRequestsLoading
              && !revisionRequestsError
              && realCommission.status !== 'REVISION_REQUESTED'
              && realCommission.status !== 'COMPLETED'}
          >
            <RevisionRequests
              commissionId={realCommission.id}
              orderTitle={realCommission.title}
              deliverableId={reviewDeliverableId}
              refreshKey={revisionRefreshKey}
              onCommissionChanged={refreshCommissionStatus}
              readOnly={realCommission.status === 'COMPLETED'}
              collapseResolved
              onRevisionCountChange={handleRevisionCountChange}
            />
          </div>
        )}

        </main>
        <div className="workspace-mobile-overview">{overviewContent}</div>
        </div>
        <div className="workspace-sidebar-stack">
        <aside className="workspace-sidebar-primary" aria-label="Transaction summary">
          <div className="workspace-desktop-overview">{overviewContent}</div>

          {showPaymentPanel && (
            <section
              className="card workspace-payment-card workspace-commission-payment-card ag-liquid-glass-soft"
              aria-label="Commission payment"
            >
              <div className="row-between workspace-payment-card-header">
                <span className="section-title">Escrow Balance</span>
                <span className="badge badge-warning workspace-payment-chip">ESCROW</span>
              </div>
              <div className={`workspace-payment-status ${paymentLoading || escrowAllocationsLoading ? 'c-low' : paymentCardStatus.tone}`} role="status">
                {paymentLoading || escrowAllocationsLoading ? 'Loading Escrow balance…' : paymentCardStatus.label}
              </div>
              {escrowAllocationsError && <div className="t-xs c-danger" role="alert">{escrowAllocationsError}</div>}
              {escrowAllocations.length > 0 && (
                <>
                  <div className="workspace-escrow-balance-grid">
                    <div><span>Total funded</span><strong>{formatDemoAmount(escrowFundedAmount, commissionPayment.currency)}</strong></div>
                    <div><span>Held</span><strong>{formatDemoAmount(escrowHeldAmount, commissionPayment.currency)}</strong></div>
                    <div><span>Released to Artist</span><strong>{formatDemoAmount(escrowReleasedAmount, commissionPayment.currency)}</strong></div>
                    <div><span>Returned to Client</span><strong>{formatDemoAmount(escrowReturnedAmount, commissionPayment.currency)}</strong></div>
                  </div>
                  <ul className="workspace-escrow-allocation-list">
                    {escrowAllocations.map((allocation) => (
                      <li key={allocation.id}>
                        <span>{allocation.sort_order}. {allocation.milestone_name}</span>
                        <strong>{formatDemoAmount(allocation.amount, commissionPayment.currency)}</strong>
                        <small>{allocation.status === 'RELEASED'
                          ? 'Released'
                          : allocation.status === 'REFUNDED'
                            ? 'Returned'
                            : 'Held'}</small>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {commissionPayment.status === 'REFUNDED' && commissionPayment.refunded_amount !== null && (
                <div className="workspace-payment-refund">
                  {formatDemoAmount(commissionPayment.refunded_amount, commissionPayment.currency)}
                  {commissionPayment.refunded_at && ` · ${formatCommissionDate(commissionPayment.refunded_at)}`}
                </div>
              )}
              {paymentError && <div className="t-xs c-danger" role="alert">{paymentError}</div>}
              {!paymentLoading && canRefundPayment && (
                <div className="workspace-payment-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={(event) => {
                      refundDialogAccessibility.rememberTrigger(event.currentTarget);
                      setRefundError(undefined);
                      setRefundDialogOpen(true);
                    }}
                    disabled={refundSubmitting || paymentActionLoading}
                  >
                    Return held balance to Client
                  </button>
                </div>
              )}
              <p className="workspace-payment-disclosure">
                The amount is held until the Client approves each work stage. Each approved stage releases its allocated amount to the Artist.
              </p>
            </section>
          )}
        </aside>
        <aside className="workspace-sidebar-secondary" aria-label="Additional transaction details">
        {(realCommission.status === 'IN_PROGRESS' || realCommission.status === 'REVISION_REQUESTED' || realCommission.status === 'COMPLETED') && (
          <section className="card workspace-progress-card" style={{ marginBottom: 16 }}>
            <div className="workspace-section-heading">
              <h2>Progress Updates</h2>
              <p>Informational updates do not replace formal milestone or deliverable approval.</p>
            </div>
            {progressUpdates[0] && (
              <div className="workspace-latest-progress">
                <strong>{progressUpdates[0].progress_percent}% complete</strong>
                <p>{progressUpdates[0].note}</p>
                <time>{new Date(progressUpdates[0].created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </div>
            )}
            {progressLoading && <div className="t-xs c-low" role="status">Loading progress…</div>}
            {!progressLoading && progressError && <div className="t-xs c-danger" role="alert">{progressError}</div>}
            {!progressLoading && !progressError && progressUpdates.length === 0 && <div className="t-sm c-low">No progress updates yet.</div>}
            {!progressLoading && !progressError && progressUpdates.length > 1 && (
              <details className="workspace-progress-history-disclosure">
                <summary>Earlier updates ({progressUpdates.length - 1})</summary>
                <div className="workspace-progress-history">
                  {progressUpdates.slice(1).map((update) => (
                    <article key={update.id}>
                      <div className="row-between gap-10">
                        <strong>{update.progress_percent}%</strong>
                        <time>{new Date(update.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                      </div>
                      <p>{update.note}</p>
                    </article>
                  ))}
                </div>
              </details>
            )}
            {isArtist && realCommission.status === 'IN_PROGRESS' && (
              <details className="workspace-progress-form-disclosure">
                <summary>Post an informational update</summary>
                <form onSubmit={(event) => void handlePostProgress(event)} className="workspace-progress-form">
                  <label className="field-label" htmlFor="progress-percent">Progress</label>
                  <input id="progress-percent" className="input-field" type="number" min="0" max="100" step="1" value={progressPercent} onChange={(event) => setProgressPercent(event.target.value)} />
                  <label className="field-label" htmlFor="progress-note">Update</label>
                  <textarea id="progress-note" className="textarea-field" rows={3} value={progressNote} onChange={(event) => setProgressNote(event.target.value)} placeholder="Describe the latest work update." />
                  <button type="submit" className="btn btn-secondary" disabled={postingProgress}>{postingProgress ? 'Posting…' : 'Post Progress Update'}</button>
                </form>
              </details>
            )}
          </section>
        )}

        <details className="workspace-history">
          <summary>Transaction History <span>{historyEvents.length} event{historyEvents.length === 1 ? '' : 's'}</span></summary>
          <ol className="workspace-history-list">
            {historyEvents.map((event, index) => (
              <li key={`${event.label}-${index}`}>
                <span className="workspace-history-marker" aria-hidden="true" />
                <div>
                  <strong>{event.label}</strong>
                  <time>{event.timestamp ?? 'Date not recorded'}</time>
                </div>
              </li>
            ))}
          </ol>
        </details>
          </aside>
          </div>
          </div>
          {activeArtwork && activeArtworkUrl && (
            <div
              className="workspace-artwork-viewer-backdrop"
              role="presentation"
              onClick={() => setActiveArtworkId(null)}
            >
              <section
                className="workspace-artwork-viewer"
                role="dialog"
                aria-modal="true"
                aria-labelledby="workspace-artwork-viewer-title"
                ref={artworkDialogAccessibility.dialogRef}
                tabIndex={-1}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="workspace-artwork-viewer-header">
                  <button type="button" className="btn btn-ghost btn-sm" autoFocus onClick={() => setActiveArtworkId(null)}>
                    Back to gallery
                  </button>
                  <h2 id="workspace-artwork-viewer-title">{activeArtwork.title}</h2>
                  <button type="button" className="btn btn-ghost btn-sm" aria-label="Close artwork preview" onClick={() => setActiveArtworkId(null)}>
                    Close
                  </button>
                </div>
                <ProtectedArtworkDisplay
                  className="workspace-artwork-viewer-image"
                  src={activeArtworkUrl}
                  alt={`${activeArtwork.title} full artwork preview`}
                  fitMode="contain"
                />
                <div className="workspace-artwork-viewer-navigation">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveArtworkId(imageDeliverables[activeArtworkIndex - 1].id)}
                    disabled={activeArtworkIndex <= 0}
                  >
                    Previous
                  </button>
                  <span aria-live="polite">{activeArtworkIndex + 1} of {imageDeliverables.length}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setActiveArtworkId(imageDeliverables[activeArtworkIndex + 1].id)}
                    disabled={activeArtworkIndex >= imageDeliverables.length - 1}
                  >
                    Next
                  </button>
                </div>
              </section>
            </div>
          )}
        {completionDialogOpen && (
          <div className="account-dialog-backdrop" role="presentation" onClick={() => !completionLoading && setCompletionDialogOpen(false)}>
            <section
              className="account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="complete-commission-title"
              ref={completionDialogAccessibility.dialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="account-dialog-icon"><Icon name="check-circle" /></div>
              <h2 id="complete-commission-title">Complete Commission?</h2>
              <p>This will close the commission. You will still be able to view its history.</p>
              <div className="account-dialog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCompletionDialogOpen(false)} disabled={completionLoading}>Keep Working</button>
                <button type="button" className="btn btn-secondary btn-sm account-danger-button" onClick={() => void handleCompleteCommission()} disabled={completionLoading}>
                  {completionLoading ? 'Completing…' : 'Complete Commission'}
                </button>
              </div>
            </section>
          </div>
        )}
        {reviewDialogOpen && isReviewEligibleClient && realCommission.status === 'COMPLETED' && reviewCheckState === 'ready' && (reviewEditing ? commissionReview !== null : !commissionReview) && (
          <div className="account-dialog-backdrop" role="presentation" onClick={closeReviewDialog}>
            <section
              className="account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="artist-review-title"
              ref={reviewDialogAccessibility.dialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="account-dialog-icon"><Icon name="star" /></div>
              <h2 id="artist-review-title">{reviewEditing ? 'Edit Review' : 'Leave a Review'}</h2>
              <label className="field-label" id="artist-review-rating-label">Rating</label>
              <div className="row gap-8" role="group" aria-labelledby="artist-review-rating-label" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
                {[1, 2, 3, 4, 5].map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-label={`${rating} ${rating === 1 ? 'star' : 'stars'}`}
                    aria-pressed={reviewRating === rating}
                    onClick={() => setReviewRating(rating)}
                    style={{ minWidth: 42, background: reviewRating === rating ? 'var(--ag-accent)' : undefined }}
                  >
                    <Icon name="star" style={{ width: 14, height: 14, stroke: 'none', fill: 'currentColor' }} />
                    {rating}
                  </button>
                ))}
              </div>
              <label className="field-label" htmlFor="artist-review-text">Review</label>
              <textarea
                id="artist-review-text"
                className="textarea-field"
                rows={4}
                value={reviewText}
                onChange={(event) => setReviewText(event.target.value)}
                placeholder={reviewEditing ? undefined : 'Share your experience with this commission...'}
                maxLength={2000}
                autoFocus
              />
              {reviewSubmitError && <div className="t-xs c-danger" role="alert" style={{ marginTop: 8 }}>{reviewSubmitError}</div>}
              <div className="account-dialog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeReviewDialog} disabled={reviewSubmitting}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleSubmitArtistReview()}
                  disabled={reviewSubmitting || reviewRating === null || !reviewText.trim()}
                >
                  {reviewSubmitting ? (reviewEditing ? 'Saving…' : 'Submitting…') : (reviewEditing ? 'Save Changes' : 'Submit Review')}
                </button>
              </div>
            </section>
          </div>
        )}
        {cancellationDialogOpen && (
          <div className="account-dialog-backdrop" role="presentation" onClick={() => !cancellingCommission && setCancellationDialogOpen(false)}>
            <section
              className="account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="cancel-commission-title"
              ref={cancellationDialogAccessibility.dialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="account-dialog-icon">
                <Icon name="alert" />
              </div>
              <h2 id="cancel-commission-title">Cancel Commission?</h2>
              <p>This action cannot be undone.</p>
              <label className="field-label" htmlFor="cancellation-reason">Why are you cancelling this commission?</label>
              <textarea
                id="cancellation-reason"
                className="textarea-field"
                value={cancellationReason}
                onChange={(event) => setCancellationReason(event.target.value)}
                placeholder="Enter a reason"
                rows={4}
                autoFocus
              />
              <div className="account-dialog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCancellationDialogOpen(false)} disabled={cancellingCommission}>Keep Commission</button>
                <button type="button" className="btn btn-secondary btn-sm account-danger-button" onClick={() => void handleCancelCommission()} disabled={cancellingCommission || !cancellationReason.trim()}>
                  {cancellingCommission ? 'Cancelling…' : 'Cancel Commission'}
                </button>
              </div>
            </section>
          </div>
        )}
        {showEscrowFundingDialog && (
          <div className="account-dialog-backdrop" role="presentation" onClick={closeDemoPaymentDialog}>
            <section
              className="account-dialog workspace-demo-payment-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="demo-payment-title"
              ref={demoPaymentDialogAccessibility.dialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              {demoPaymentDialogStep === 'receipt' && escrowFundingReceipt ? (
                <>
                  <div className="workspace-demo-payment-result-icon" aria-hidden="true">
                    <Icon name="check-circle" />
                  </div>
                  <div className="row-between workspace-demo-payment-dialog-heading">
                    <h2 id="demo-payment-title">Escrow funded</h2>
                  </div>
                  <div className="workspace-demo-payment-receipt">
                    <div className="workspace-demo-payment-receipt-amount">
                      <span className="t-xs c-low">Amount</span>
                      <strong>{formatDemoAmount(escrowFundingReceipt.amount, escrowFundingReceipt.currency)}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Commission</span>
                      <strong>{realCommission.title}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Artist</span>
                      <strong>{realCounterparty?.name ?? 'Artist'}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Payment method</span>
                      <strong>Escrow</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Transaction reference</span>
                      <strong className="mono">AG-{escrowFundingReceipt.id.toUpperCase()}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Date and time</span>
                      <strong>{formatDemoTimestamp(escrowFundingReceipt.demo_paid_at ?? escrowFundingReceipt.paid_at) ?? 'Unavailable'}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Payment status</span>
                      <strong className="c-warning">Held for milestone approval</strong>
                    </div>
                  </div>
                  <div className="account-dialog-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={closeDemoPaymentDialog}>Done</button>
                  </div>
                </>
              ) : demoPaymentDialogStep === 'processing' ? (
                <div className="workspace-demo-payment-processing" role="status" aria-live="polite">
                  <span className="workspace-demo-payment-spinner" aria-hidden="true" />
                  <h2 id="demo-payment-title">Funding Escrow</h2>
                  <p>Allocating the agreed amount to the saved work stages…</p>
                </div>
              ) : (
                <>
                  <div className="row-between workspace-demo-payment-dialog-heading">
                    <h2 id="demo-payment-title">Fund Escrow</h2>
                  </div>
                  <div className="workspace-demo-payment-receipt">
                    <div className="workspace-demo-payment-receipt-amount">
                      <span className="t-xs c-low">Amount to fund</span>
                      <strong>{formatDemoAmount(realCommission.amount!, realCommission.currency!)}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Commission</span>
                      <strong>{realCommission.title}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Artist</span>
                      <strong>{realCounterparty?.name ?? 'Artist'}</strong>
                    </div>
                    <div className="workspace-demo-payment-detail">
                      <span>Payment method</span>
                      <strong>Escrow</strong>
                    </div>
                  </div>
                  <div className="workspace-demo-payment-disclaimer">The total will be split across the saved work stages. Each portion is released after the Client approves that stage.</div>
                  {paymentError && <div className="t-xs c-danger" role="alert" style={{ marginTop: 10 }}>{paymentError}</div>}
                  <div className="account-dialog-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={closeDemoPaymentDialog} disabled={paymentActionLoading}>Cancel</button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleConfirmDemoPayment()} disabled={paymentActionLoading}>
                      Fund Escrow
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
        {refundDialogOpen && canRefundPayment && commissionPayment && (
          <div className="account-dialog-backdrop" role="presentation" onClick={() => !refundSubmitting && setRefundDialogOpen(false)}>
            <section
              className="account-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="refund-payment-title"
              ref={refundDialogAccessibility.dialogRef}
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="account-dialog-icon"><Icon name="alert" /></div>
              <h2 id="refund-payment-title">Return remaining Escrow?</h2>
              <p>Only the amount still held will be returned to the Client. Amounts already released for approved work remain released.</p>
              <div className="t-sm fw-700" style={{ marginBottom: 8, overflowWrap: 'anywhere' }}>
                {commissionPayment.currency} {escrowHeldAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="t-xs c-low"></div>
              {refundError && <div className="t-xs c-danger" role="alert" style={{ marginTop: 10 }}>{refundError}</div>}
              <div className="account-dialog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRefundDialogOpen(false)} disabled={refundSubmitting}>Keep Payment</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleRefundPayment()} disabled={refundSubmitting || paymentActionLoading}>
                  {refundSubmitting ? 'Refunding…' : 'Confirm Refund'}
                </button>
              </div>
            </section>
          </div>
        )}
        <ReportSubmissionDialog target={reportTarget} onClose={() => setReportTarget(null)} />
        {toast}
      </ScreenShell>
    );
  }

  const order = mockOrder;
  const releasedPercent = Math.round((order.escrow.released / order.escrow.total) * 100);

  return (
    <ScreenShell
      contentClassName="commission-workspace-content commission-workspace-demo"
      header={
        <div className="px-hd row-between commission-workspace-header">
          <div className="row gap-10">
            <IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" />
            <div>
              <div className="t-md fw-700">Order #{order.id}</div>
              <div className="t-xs c-low">{order.startedLabel}</div>
            </div>
          </div>
          <OptionsMenu
            ariaLabel="More options"
            items={[
              { label: 'Message client', onClick: () => navigate('/chat') },
              {
                label: 'Report an issue',
                onClick: () => setReportTarget({
                  type: 'COMMISSION',
                  id: order.id,
                  label: order.id,
                  demoOnly: true,
                }),
              },
            ]}
          />
        </div>
      }
    >
      <div className="workspace-demo-layout">
        <aside className="workspace-demo-sidebar" aria-label="Order details">
      <button
        type="button"
        className="tap-card row-between card workspace-summary-card workspace-counterparty ag-liquid-glass-soft"
        style={{ marginBottom: 16, padding: '12px 16px' }}
        onClick={() => navigate('/chat')}
      >
        <div className="row gap-10">
          <div className="avatar avatar-sm">{order.clientInitials}</div>
          <div style={{ textAlign: 'left' }}>
            <div className="t-sm fw-700">{order.clientName}</div>
            <div className="t-xs c-low">Client</div>
          </div>
        </div>
        <span className="icon-btn" style={{ width: 32, height: 32 }}>
          <Icon name="chat" style={{ width: 15, height: 15 }} />
        </span>
      </button>

      <div className="section-title workspace-milestone-heading" style={{ marginBottom: 16 }}>
        Milestone Progress
      </div>
      <div className="workspace-milestone-list" style={{ position: 'relative', paddingLeft: 4, marginBottom: 22 }}>
        <div
          className="workspace-milestone-track"
          style={{
            position: 'absolute',
            left: 13,
            top: 8,
            bottom: 8,
            width: 2,
            background: 'var(--ag-border-soft)',
          }}
        />
        <div
          className="workspace-milestone-progress-track"
          style={{
            position: 'absolute',
            left: 13,
            top: 8,
            height: `${order.progress}%`,
            width: 2,
            background: 'var(--ag-grad-accent)',
          }}
        />
        <div className="workspace-milestone-items" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {order.milestones.map((m) => (
            <div className="row gap-12 workspace-milestone-item" key={m.name}>
              <div
                className="workspace-milestone-dot"
                data-status={m.status}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  zIndex: 1,
                  ...STATUS_DOT_STYLE[m.status],
                }}
              >
                {m.status === 'approved' && <Icon name="check-circle" style={{ width: 14, height: 14, stroke: '#08110c' }} />}
                {m.status === 'in-progress' && (
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--ag-ink)' }} />
                )}
              </div>
              <div>
                <div className={`t-sm fw-700${m.status === 'pending' ? ' c-low' : ''}`}>{m.name}</div>
                <div className={`t-xs${m.status === 'in-progress' ? ' c-accent' : ' c-low'}`}>{m.note}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card workspace-payment-card ag-liquid-glass-soft" style={{ marginBottom: 16 }}>
        <div className="row-between" style={{ marginBottom: 10 }}>
          <span className="section-title">Escrow Balance</span>
          <span className="badge badge-warning">ESCROW</span>
        </div>
        <div className="row-between" style={{ marginBottom: 8 }}>
          <span className="t-xs c-low">Total funded</span>
          <span className="mono fw-700">₱{order.escrow.total.toFixed(2)}</span>
        </div>
        <div style={{ marginBottom: 8 }}>
          <ProgressBar percent={releasedPercent} color="var(--ag-success)" />
        </div>
        <div className="row-between">
          <span className="t-xs c-low">Released to Artist ₱{order.escrow.released.toFixed(2)}</span>
          <span className="t-xs c-low">Held ₱{order.escrow.held.toFixed(2)}</span>
        </div>
        <hr className="soft" />
        <p className="t-xs c-low">The held balance is released as the Client approves each completed work stage.</p>
      </div>

        </aside>
        <main className="workspace-demo-main">
      <div className="row-between" style={{ marginBottom: 10 }}>
        <span className="section-title">Client Requirements</span>
      </div>
      <div className="chip-row" style={{ marginBottom: 12 }}>
        {order.requirementTiles.map((variant, i) => (
          <ArtTile key={i} variant={variant} size={56} locked={false} />
        ))}
      </div>
      <p className="t-xs c-mid" style={{ lineHeight: 1.6, marginBottom: 20 }}>
        &ldquo;{order.requirementsText}&rdquo;
      </p>

      <RevisionRequests orderRef={order.id} orderTitle={order.title} />

      <button
        type="button"
        className="btn btn-secondary"
        style={{ marginBottom: 14 }}
        onClick={() => showToast('Milestone artwork uploaded (mock) — shielding applied')}
      >
        <Icon name="upload" style={{ width: 16, height: 16 }} />
        Upload Milestone Artwork
      </button>
        </main>
      </div>
      <ReportSubmissionDialog target={reportTarget} onClose={() => setReportTarget(null)} demoOnly />
      {toast}
    </ScreenShell>
  );
}
