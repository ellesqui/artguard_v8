import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ScreenShell } from '../components/ui/ScreenShell';
import { BottomNav } from '../components/ui/BottomNav';
import { IconButton } from '../components/ui/IconButton';
import { ProfileAvatar } from '../components/ui/ProfileAvatar';
import { ProfileTagsCard, ProfileUpgradeCard } from '../components/ProfileSidebarCards';
import { Icon } from '../assets/icons';
import {
  CommissionPostForm,
  commissionPostDraftFromPost,
  EMPTY_COMMISSION_POST_DRAFT,
  validateCommissionPostDraft,
  type CommissionPostDraft,
} from '../components/CommissionPostForm';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { CLIENT_COMMISSION_REQUESTS } from '../data/mockData';
import type { CommissionRequest } from '../data/mockData';
import { useMockToast } from '../components/ui/MockToast';
import { getPublicProfile, usernameFromEmail } from '../lib/supabaseData';
import { isSupabaseConfigured } from '../lib/supabase';
import { validateCoverPhotoFile } from '../lib/profileCoverPhoto';
import {
  createProfileCoverSignedUrl,
  deleteProfileCoverObject,
  uploadProfileCoverObject,
} from '../lib/supabaseProfileCovers';
import { getUtcDateInputValue, validateOptionalTargetDeadline } from '../lib/commissionDeadline';
import './MarketplacePage.css';
import './ProfileCover.css';
import './ClientProfilePage.css';
import { listMyCommissions, type MyCommission } from '../lib/supabaseRevisions';
import {
  createCommissionPostApplication,
  createCommissionPostComment,
  createCommissionPost,
  deleteCommissionPost,
  listCommissionPostComments,
  listCommissionPostEngagementSummaries,
  listPostApplicationsForOwner,
  listMyCommissionPosts,
  rejectCommissionPostApplication,
  selectCommissionPostApplicant,
  type CommissionPostComment,
  type CommissionPostEngagementSummary,
  type OwnerCommissionPostApplication,
  updateCommissionPost,
  listOpenCommissionPosts,
  type CommissionPost,
  type CommissionPostStatus,
} from '../lib/supabaseCommissionPosts';

const PUBLIC_POST_STATUS: Record<Exclude<CommissionPostStatus, 'CANCELLED'>, { label: string; badge: string }> = {
  OPEN: { label: 'OPEN', badge: 'badge-success' },
  CLOSED: { label: 'CLOSED', badge: 'badge-accent' },
  SELECTED: { label: 'SELECTED', badge: 'badge-warning' },
};

function formatBudgetRange(post: CommissionPost): string | null {
  const format = (amount: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount);
  if (post.budget_min === null && post.budget_max === null) return null;
  if (post.budget_min !== null && post.budget_max !== null) {
    return `${format(post.budget_min)} – ${format(post.budget_max)}${post.currency ? ` ${post.currency}` : ''}`;
  }
  if (post.budget_min !== null) {
    return `From ${format(post.budget_min)}${post.currency ? ` ${post.currency}` : ''}`;
  }
  if (post.budget_max !== null) {
    return `Up to ${format(post.budget_max)}${post.currency ? ` ${post.currency}` : ''}`;
  }
  return null;
}

function formatPostedDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleDateString();
}

const STATUS_LABEL: Record<CommissionRequest['status'], { label: string; badge: string }> = {
  open: { label: 'Open', badge: 'badge-success' },
  'in-review': { label: 'In review', badge: 'badge-warning' },
  booked: { label: 'Booked', badge: 'badge-accent' },
};

const COMMISSION_STATUS_BADGE: Record<MyCommission['status'], string> = {
  REQUESTED: 'badge-warning',
  ACCEPTED: 'badge-accent',
  REJECTED: 'badge-danger',
  IN_PROGRESS: 'badge-warning',
  REVISION_REQUESTED: 'badge-warning',
  COMPLETED: 'badge-success',
  CANCELLED: 'badge-danger',
};

function formatCommissionAmount(commission: MyCommission): string | null {
  if (commission.amount === null) return null;
  const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(commission.amount);
  return `${amount}${commission.currency ? ` ${commission.currency}` : ''}`;
}

export function ClientProfilePage() {
  const { clientId } = useParams<{ clientId?: string }>();
  const navigate = useNavigate();
  const { user, updateProfileCoverImagePath } = useAuth();
  const { startConversation } = useChat();
  const { toast, showToast } = useMockToast();
  const isRealClient = !clientId && isSupabaseConfigured && user?.role === 'client';
  const [viewedClient, setViewedClient] = useState<Awaited<ReturnType<typeof getPublicProfile>>>(null);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const [coverDraft, setCoverDraft] = useState<{ file: File; previewUrl: string }>();
  const [savedCoverUrl, setSavedCoverUrl] = useState<string>();
  const [coverSaving, setCoverSaving] = useState(false);
  const [coverError, setCoverError] = useState<string>();
  const [coverLoadError, setCoverLoadError] = useState<string>();
  const [loadedCoverUrl, setLoadedCoverUrl] = useState<string>();
  const [viewedClientPosts, setViewedClientPosts] = useState<CommissionPost[]>([]);
  const [viewedClientPostEngagement, setViewedClientPostEngagement] = useState<Record<string, CommissionPostEngagementSummary>>({});
  const [viewedClientPostEngagementError, setViewedClientPostEngagementError] = useState(false);
  const [viewedClientLoading, setViewedClientLoading] = useState(Boolean(clientId));
  const [viewedClientError, setViewedClientError] = useState<string>();
  const [publicMessagePending, setPublicMessagePending] = useState(false);
  const [commentsForViewedClientPost, setCommentsForViewedClientPost] = useState<CommissionPost | null>(null);
  const [viewedClientPostComments, setViewedClientPostComments] = useState<CommissionPostComment[]>([]);
  const [viewedClientPostCommentsLoading, setViewedClientPostCommentsLoading] = useState(false);
  const [viewedClientPostCommentsError, setViewedClientPostCommentsError] = useState<string | null>(null);
  const [viewedClientPostCommentDraft, setViewedClientPostCommentDraft] = useState('');
  const [viewedClientPostCommentSaving, setViewedClientPostCommentSaving] = useState(false);
  const [requestingViewedClientPost, setRequestingViewedClientPost] = useState<CommissionPost | null>(null);
  const [viewedClientPostApplicationMessage, setViewedClientPostApplicationMessage] = useState('');
  const [viewedClientPostApplicationError, setViewedClientPostApplicationError] = useState<string | null>(null);
  const [viewedClientPostApplicationSaving, setViewedClientPostApplicationSaving] = useState(false);
  const coverImagePath = clientId
    ? viewedClient?.cover_image_path
    : isRealClient
      ? user?.coverImagePath
      : undefined;
  const canChangeCover = isSupabaseConfigured
    && user?.role === 'client'
    && (clientId ? viewedClient?.id === user.id : isRealClient);
  const coverUrl = (canChangeCover ? coverDraft?.previewUrl : undefined) ?? savedCoverUrl ?? null;

  useEffect(() => {
    if (!coverDraft) return;
    return () => URL.revokeObjectURL(coverDraft.previewUrl);
  }, [coverDraft]);

  useEffect(() => {
    if (!coverImagePath || !isSupabaseConfigured) {
      setSavedCoverUrl(undefined);
      setCoverLoadError(undefined);
      return;
    }

    let active = true;
    setSavedCoverUrl(undefined);
    setCoverLoadError(undefined);
    void createProfileCoverSignedUrl(coverImagePath)
      .then((url) => {
        if (active) {
          setSavedCoverUrl(url);
          setCoverLoadError(undefined);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error('ArtGuard: client cover photo could not be loaded.', error);
        setCoverLoadError('Cover photo could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, [coverImagePath]);

  const [requests, setRequests] = useState<CommissionRequest[]>(CLIENT_COMMISSION_REQUESTS);
  const [composing, setComposing] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [realTab, setRealTab] = useState<'direct' | 'public'>('direct');
  const [publicPosts, setPublicPosts] = useState<CommissionPost[]>([]);
  const [directRequests, setDirectRequests] = useState<MyCommission[]>([]);
  const [allDirectRequestsOpen, setAllDirectRequestsOpen] = useState(false);
  const deletedPublicPostIdsRef = useRef<{ ownerId: string | null; ids: Set<string> }>({
    ownerId: null,
    ids: new Set(),
  });
  const [publicPostsLoading, setPublicPostsLoading] = useState(true);
  const [directRequestsLoading, setDirectRequestsLoading] = useState(true);
  const [publicPostsLoadError, setPublicPostsLoadError] = useState(false);
  const [publicPostsEngagementError, setPublicPostsEngagementError] = useState(false);
  const [directRequestsLoadError, setDirectRequestsLoadError] = useState(false);
  const [publicPostForm, setPublicPostForm] = useState<CommissionPostDraft>(EMPTY_COMMISSION_POST_DRAFT);
  const [publicPostFormOpen, setPublicPostFormOpen] = useState(false);
  const [editingPublicPostId, setEditingPublicPostId] = useState<string | null>(null);
  const [publicPostFormError, setPublicPostFormError] = useState<string | null>(null);
  const [savingPublicPost, setSavingPublicPost] = useState(false);
  const [publicPostEngagement, setPublicPostEngagement] = useState<Record<string, CommissionPostEngagementSummary>>({});
  const [openPublicPostMenuId, setOpenPublicPostMenuId] = useState<string | null>(null);
  const [selectedPublicPost, setSelectedPublicPost] = useState<CommissionPost | null>(null);
  const [profilePostApplications, setProfilePostApplications] = useState<OwnerCommissionPostApplication[]>([]);
  const [selectingProfileApplication, setSelectingProfileApplication] = useState<OwnerCommissionPostApplication | null>(null);
  const [profileSelectionAmount, setProfileSelectionAmount] = useState('');
  const [profileSelectionCurrency, setProfileSelectionCurrency] = useState('');
  const [profileSelectionDeadline, setProfileSelectionDeadline] = useState('');
  const [profileSelectionError, setProfileSelectionError] = useState<string | null>(null);
  const [profileSelectionLoading, setProfileSelectionLoading] = useState(false);
  const [rejectingProfileApplicationId, setRejectingProfileApplicationId] = useState<string | null>(null);
  const [profilePostComments, setProfilePostComments] = useState<CommissionPostComment[]>([]);
  const [profilePostDetailsLoading, setProfilePostDetailsLoading] = useState(false);
  const [profilePostDetailsError, setProfilePostDetailsError] = useState<string | null>(null);
  const [deletingPublicPostId, setDeletingPublicPostId] = useState<string | null>(null);
  const [pendingPublicPostDelete, setPendingPublicPostDelete] = useState<CommissionPost | null>(null);
  const [publicPostDeleteError, setPublicPostDeleteError] = useState<string | null>(null);
  const profilePostDeleteInFlight = useRef(false);

  useEffect(() => {
    if (!clientId || !isSupabaseConfigured) {
      setViewedClient(null);
      setViewedClientPosts([]);
      setViewedClientPostEngagement({});
      setViewedClientPostEngagementError(false);
      setViewedClientLoading(false);
      setViewedClientError(undefined);
      return;
    }
    let active = true;
    setViewedClient(null);
    setViewedClientPosts([]);
    setViewedClientPostEngagement({});
    setViewedClientPostEngagementError(false);
    setViewedClientLoading(true);
    setViewedClientError(undefined);
    void Promise.all([getPublicProfile(clientId, true), listOpenCommissionPosts()])
      .then(async ([profile, posts]) => {
        if (!active) return;
        if (!profile || profile.role !== 'client') {
          setViewedClientError('Client profile not found.');
          return;
        }
        setViewedClient(profile);
        const profilePosts = posts.filter((post) => post.owner_id === profile.id && post.owner_role === 'client');
        setViewedClientPosts(profilePosts);
        try {
          const summaries = await listCommissionPostEngagementSummaries(profilePosts.map((post) => post.id));
          if (active) {
            setViewedClientPostEngagement(Object.fromEntries(
              summaries.map((summary) => [summary.commission_post_id, summary]),
            ));
            setViewedClientPostEngagementError(profilePosts.some((post) =>
              !summaries.some((summary) => summary.commission_post_id === post.id),
            ));
          }
        } catch {
          if (active) setViewedClientPostEngagementError(true);
        }
      })
      .catch((error: unknown) => {
        if (active) setViewedClientError(error instanceof Error ? error.message : 'Could not load this client profile.');
      })
      .finally(() => {
        if (active) setViewedClientLoading(false);
      });
    return () => { active = false; };
  }, [clientId]);

  const handleCoverPhotoSelection = (file?: File) => {
    if (!file) return;
    setCoverError(undefined);
    try {
      validateCoverPhotoFile(file);
      setCoverDraft({ file, previewUrl: URL.createObjectURL(file) });
      setLoadedCoverUrl(undefined);
    } catch (error) {
      setCoverError(error instanceof Error ? error.message : 'Could not preview that cover photo.');
    }
  };

  const saveCoverPhoto = async () => {
    if (!coverDraft || !user || !canChangeCover || coverSaving) return;
    setCoverSaving(true);
    setCoverError(undefined);
    let uploadedPath: string | undefined;
    let profileUpdated = false;
    const previousPath = coverImagePath ?? user.coverImagePath;
    try {
      uploadedPath = await uploadProfileCoverObject(user.id, coverDraft.file);
      const result = await updateProfileCoverImagePath(uploadedPath);
      if (!result.success) {
        throw new Error(result.error ?? 'Could not save your cover photo.');
      }
      profileUpdated = true;
      setViewedClient((current) => current?.id === user.id
        ? { ...current, cover_image_path: uploadedPath }
        : current);
      const signedUrl = await createProfileCoverSignedUrl(uploadedPath);
      setSavedCoverUrl(signedUrl);
      setLoadedCoverUrl(undefined);
      setCoverDraft(undefined);
      if (previousPath && previousPath !== uploadedPath) {
        try {
          await deleteProfileCoverObject(previousPath, user.id);
          showToast('Cover photo updated');
        } catch (cleanupError) {
          console.error('ArtGuard: previous client cover could not be removed.', cleanupError);
          showToast('Cover updated, but the previous image could not be removed.');
        }
      } else {
        showToast('Cover photo updated');
      }
    } catch (error) {
      if (uploadedPath && !profileUpdated) {
        try {
          await deleteProfileCoverObject(uploadedPath, user.id);
        } catch (cleanupError) {
          console.error('ArtGuard: unsaved client cover could not be removed.', cleanupError);
        }
      }
      setCoverError(error instanceof Error ? error.message : 'Could not save your cover photo.');
    } finally {
      setCoverSaving(false);
    }
  };

  const coverBanner = (
    <div className={`profile-cover-banner${clientId ? ' profile-cover-banner--with-toolbar' : ''}`} aria-label="Client cover photo">
      {clientId && (
        <div className="px-hd row-between profile-page-toolbar">
          <IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" />
          <span className="h-title profile-title-font">Client Profile</span>
          <span style={{ width: 38 }} />
        </div>
      )}
      {coverUrl && (
        <img
          key={coverUrl}
          className={`profile-cover-image${loadedCoverUrl === coverUrl ? ' is-loaded' : ''}`}
          src={coverUrl}
          alt=""
          onLoad={() => {
            setLoadedCoverUrl(coverUrl);
            setCoverLoadError(undefined);
          }}
          onError={() => setCoverLoadError('Cover photo could not be loaded.')}
        />
      )}
      {coverLoadError && <div className="profile-cover-load-error" role="status">{coverLoadError}</div>}
      {canChangeCover && (
        <>
          <input
            ref={coverFileInputRef}
            className="profile-cover-file-input"
            type="file"
            accept="image/png,image/jpeg"
            aria-label="Select cover photo"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              handleCoverPhotoSelection(file);
            }}
          />
          <div className="profile-cover-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm profile-cover-change-button"
              onClick={() => coverFileInputRef.current?.click()}
              aria-label={coverDraft ? 'Choose another cover photo' : 'Change cover photo'}
              title={coverDraft ? 'Choose another cover photo' : 'Change cover photo'}
            >
              <Icon name="image" />
            </button>
            {coverDraft && (
              <>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveCoverPhoto()} disabled={coverSaving}>
                  {coverSaving ? 'Saving…' : 'Save Cover'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setCoverDraft(undefined); setCoverError(undefined); }}
                  disabled={coverSaving}
                >
                  Cancel
                </button>
              </>
            )}
          </div>
          {coverError && <div className="profile-cover-error" role="alert">{coverError}</div>}
        </>
      )}
    </div>
  );

  const initials = (user?.name || 'C').slice(0, 1).toUpperCase();
  const visiblePublicPosts = publicPosts.filter(
    (post): post is CommissionPost & { status: Exclude<CommissionPostStatus, 'CANCELLED' | 'SELECTED'> } =>
      post.status !== 'CANCELLED'
      && post.status !== 'SELECTED'
      && !deletedPublicPostIdsRef.current.ids.has(post.id),
  );

  const messageViewedClient = async () => {
    if (!viewedClient || viewedClient.id === user?.id || publicMessagePending) return;
    setPublicMessagePending(true);
    try {
      const conversationId = await startConversation(viewedClient.id);
      if (conversationId) navigate(`/chat/${conversationId}`);
      else showToast('Could not start the conversation. Please try again.');
    } finally {
      setPublicMessagePending(false);
    }
  };

  const openViewedClientPostComments = async (post: CommissionPost) => {
    setCommentsForViewedClientPost(post);
    setViewedClientPostComments([]);
    setViewedClientPostCommentsError(null);
    setViewedClientPostCommentDraft('');
    setViewedClientPostCommentsLoading(true);
    try {
      setViewedClientPostComments(await listCommissionPostComments(post.id));
    } catch (error) {
      setViewedClientPostCommentsError(error instanceof Error ? error.message : 'Could not load comments.');
    } finally {
      setViewedClientPostCommentsLoading(false);
    }
  };

  const submitViewedClientPostComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!commentsForViewedClientPost || !viewedClientPostCommentDraft.trim() || viewedClientPostCommentSaving) return;
    setViewedClientPostCommentSaving(true);
    setViewedClientPostCommentsError(null);
    try {
      const comment = await createCommissionPostComment(
        commentsForViewedClientPost.id,
        viewedClientPostCommentDraft.trim(),
      );
      setViewedClientPostComments((current) => [...current, comment]);
      setViewedClientPostCommentDraft('');
      setViewedClientPostEngagement((current) => {
        const summary = current[commentsForViewedClientPost.id];
        return summary ? {
          ...current,
          [commentsForViewedClientPost.id]: { ...summary, comment_count: summary.comment_count + 1 },
        } : current;
      });
    } catch (error) {
      setViewedClientPostCommentsError(error instanceof Error ? error.message : 'Could not add your comment.');
    } finally {
      setViewedClientPostCommentSaving(false);
    }
  };

  const submitViewedClientPostApplication = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const post = requestingViewedClientPost;
    const message = viewedClientPostApplicationMessage.trim();
    if (!post || !user || user.role !== 'artist' || post.owner_role !== 'client'
      || post.owner_id === user.id || post.status !== 'OPEN' || !message || viewedClientPostApplicationSaving) return;
    setViewedClientPostApplicationSaving(true);
    setViewedClientPostApplicationError(null);
    try {
      await createCommissionPostApplication(post.id, message);
      setViewedClientPostEngagement((current) => {
        const summary = current[post.id];
        return summary ? {
          ...current,
          [post.id]: { ...summary, application_count: summary.application_count + 1 },
        } : current;
      });
      setRequestingViewedClientPost(null);
      setViewedClientPostApplicationMessage('');
      showToast('Request sent to the Client');
    } catch (error) {
      setViewedClientPostApplicationError(error instanceof Error ? error.message : 'Could not send this request.');
    } finally {
      setViewedClientPostApplicationSaving(false);
    }
  };

  useEffect(() => {
    let active = true;
    setPublicPosts([]);
    setPublicPostEngagement({});
    setPublicPostsEngagementError(false);
    setSelectedPublicPost(null);
    setProfilePostApplications([]);
    setProfilePostComments([]);
    setDirectRequests([]);
    setDirectRequestsLoadError(false);
    if (!isRealClient || !user?.id) {
      setPublicPostsLoading(false);
      return () => { active = false; };
    }
    if (deletedPublicPostIdsRef.current.ownerId !== user.id) {
      deletedPublicPostIdsRef.current = { ownerId: user.id, ids: new Set() };
    }

    setPublicPostsLoading(true);
    setPublicPostsLoadError(false);
    void listMyCommissionPosts()
      .then(async (posts) => {
        const visiblePosts = posts.filter((post) =>
          post.status !== 'CANCELLED'
          && post.status !== 'SELECTED'
          && !deletedPublicPostIdsRef.current.ids.has(post.id),
        );
        if (active) setPublicPosts(visiblePosts);
        try {
          const summaries = await listCommissionPostEngagementSummaries(visiblePosts.map((post) => post.id));
          const summariesById = new Map(summaries.map((summary) => [summary.commission_post_id, summary]));
          if (visiblePosts.some((post) => !summariesById.has(post.id))) {
            throw new Error('Engagement summaries were not returned for every visible post.');
          }
          if (active) setPublicPostEngagement(Object.fromEntries(summaries.map((summary) => [summary.commission_post_id, summary])));
        } catch {
          if (active) setPublicPostsEngagementError(true);
        }
      })
      .catch(() => {
        if (active) setPublicPostsLoadError(true);
      })
      .finally(() => {
        if (active) setPublicPostsLoading(false);
      });

    setDirectRequestsLoading(true);
    setDirectRequestsLoadError(false);
    setDirectRequests([]);
    void listMyCommissions(user.id)
      .then((commissions) => {
        if (active) {
          setDirectRequests(
            commissions
              .filter((commission) => commission.isClient)
              .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)),
          );
        }
      })
      .catch(() => {
        if (active) setDirectRequestsLoadError(true);
      })
      .finally(() => {
        if (active) setDirectRequestsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isRealClient, user?.id]);

  useEffect(() => {
    if (!openPublicPostMenuId) return;
    const closeMenu = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.commission-post-menu-wrap')) {
        setOpenPublicPostMenuId(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenPublicPostMenuId(null);
    };
    document.addEventListener('mousedown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openPublicPostMenuId]);

  const resetPublicPostForm = () => {
    setPublicPostForm(EMPTY_COMMISSION_POST_DRAFT);
    setPublicPostFormOpen(false);
    setEditingPublicPostId(null);
    setPublicPostFormError(null);
  };

  const handlePublicPostSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPublicPostFormError(null);
    const validated = validateCommissionPostDraft(publicPostForm);
    if (typeof validated === 'string') {
      setPublicPostFormError(validated);
      return;
    }

    setSavingPublicPost(true);
    try {
      if (editingPublicPostId) {
        const updated = await updateCommissionPost(editingPublicPostId, validated);
        setPublicPosts((current) => current.map((post) => post.id === updated.id ? updated : post));
        setSelectedPublicPost((current) => current?.id === updated.id ? updated : current);
        showToast('Public request updated');
      } else {
        const created = await createCommissionPost(validated);
        setPublicPosts((current) => [created, ...current]);
        setPublicPostEngagement((current) => ({
          ...current,
          [created.id]: { commission_post_id: created.id, comment_count: 0, application_count: 0 },
        }));
        showToast('Public request posted');
      }
      resetPublicPostForm();
    } catch (error) {
      setPublicPostFormError(error instanceof Error ? error.message : 'Could not save this public request.');
    } finally {
      setSavingPublicPost(false);
    }
  };

  const openPublicPostDetails = async (post: CommissionPost) => {
    setSelectedPublicPost(post);
    setProfilePostApplications([]);
    setProfilePostComments([]);
    setSelectingProfileApplication(null);
    setProfileSelectionError(null);
    setProfilePostDetailsError(null);
    setProfilePostDetailsLoading(true);
    try {
      const [applications, comments] = await Promise.all([
        listPostApplicationsForOwner(post.id),
        listCommissionPostComments(post.id),
      ]);
      setProfilePostApplications(applications);
      setProfilePostComments(comments);
    } catch (error) {
      setProfilePostDetailsError(error instanceof Error ? error.message : 'Could not load this request’s details.');
    } finally {
      setProfilePostDetailsLoading(false);
    }
  };

  const handleRejectProfileApplication = async (application: OwnerCommissionPostApplication) => {
    if (!selectedPublicPost || selectedPublicPost.status !== 'OPEN'
      || application.status !== 'PENDING' || rejectingProfileApplicationId) return;
    setRejectingProfileApplicationId(application.id);
    setProfilePostDetailsError(null);
    try {
      const rejected = await rejectCommissionPostApplication(application.id);
      setProfilePostApplications((current) => current.map((item) => item.id === rejected.id
        ? { ...item, status: rejected.status, updated_at: rejected.updated_at }
        : item));
    } catch {
      setProfilePostDetailsError('Could not reject this request. Please try again.');
    } finally {
      setRejectingProfileApplicationId(null);
    }
  };

  const handleAcceptProfileApplication = async () => {
    const post = selectedPublicPost;
    const application = selectingProfileApplication;
    if (!post || post.status !== 'OPEN' || !application || application.status !== 'PENDING' || profileSelectionLoading) return;
    const amount = Number(profileSelectionAmount);
    const currency = profileSelectionCurrency.trim().toUpperCase();
    const deadlineError = validateOptionalTargetDeadline(profileSelectionDeadline);
    if (deadlineError) {
      setProfileSelectionError(deadlineError);
      return;
    }
    if (!profileSelectionAmount.trim() || !Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) / 100 !== amount) {
      setProfileSelectionError('Enter a final agreed amount greater than zero with no more than two decimal places.');
      return;
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      setProfileSelectionError('Currency must be exactly three uppercase letters.');
      return;
    }
    if (post.currency && currency !== post.currency) {
      setProfileSelectionError(`Currency must match the post currency (${post.currency}).`);
      return;
    }
    if (post.budget_min !== null && amount < post.budget_min) {
      setProfileSelectionError(`Final agreed amount must be at least ${post.budget_min}.`);
      return;
    }
    if (post.budget_max !== null && amount > post.budget_max) {
      setProfileSelectionError(`Final agreed amount cannot exceed ${post.budget_max}.`);
      return;
    }

    setProfileSelectionLoading(true);
    setProfileSelectionError(null);
    try {
      await selectCommissionPostApplicant(post.id, application.id, amount, currency, profileSelectionDeadline || null);
      const selected = { ...post, status: 'SELECTED' as const };
      setPublicPosts((current) => current.map((item) => item.id === post.id ? selected : item));
      setSelectedPublicPost(null);
      setProfilePostApplications((current) => current.map((item) => ({
        ...item,
        status: item.id === application.id ? 'SELECTED' : item.status === 'PENDING' ? 'REJECTED' : item.status,
      })));
      setSelectingProfileApplication(null);
      showToast('Artist selected. Commission request created.');
    } catch (error) {
      const message = error instanceof Error ? error.message.toUpperCase() : '';
      setProfileSelectionError(message.includes('TARGET_DEADLINE_IN_PAST')
        ? 'Target deadline cannot be in the past.'
        : 'Could not accept this request. Refresh the post and try again.');
    } finally {
      setProfileSelectionLoading(false);
    }
  };

  const handleDeletePublicPost = async () => {
    const post = pendingPublicPostDelete;
    if (!post || !user || post.owner_id !== user.id || post.owner_role !== user.role
      || post.status !== 'OPEN' || profilePostDeleteInFlight.current) return;
    profilePostDeleteInFlight.current = true;
    setDeletingPublicPostId(post.id);
    setPublicPostDeleteError(null);
    try {
      await deleteCommissionPost(post.id);
      if (deletedPublicPostIdsRef.current.ownerId !== user.id) {
        deletedPublicPostIdsRef.current = { ownerId: user.id, ids: new Set() };
      }
      deletedPublicPostIdsRef.current.ids.add(post.id);
      setPublicPosts((current) => current.filter((item) =>
        item.id !== post.id && !deletedPublicPostIdsRef.current.ids.has(item.id),
      ));
      setPublicPostEngagement((current) => {
        const next = { ...current };
        delete next[post.id];
        return next;
      });
      setOpenPublicPostMenuId(null);
      setPendingPublicPostDelete(null);
      setSelectedPublicPost((current) => current?.id === post.id ? null : current);
      if (selectedPublicPost?.id === post.id) {
        setProfilePostApplications([]);
        setProfilePostComments([]);
        setSelectingProfileApplication(null);
        setProfileSelectionError(null);
        setProfilePostDetailsError(null);
        setProfilePostDetailsLoading(false);
      }
      showToast('Public request deleted');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      setPublicPostDeleteError(message.includes('POST_HAS_COMMISSION')
        ? 'This request cannot be deleted because a commission was created from it.'
        : message.includes('POST_NOT_OPEN')
          ? 'This request can no longer be deleted because it is no longer open.'
        : 'Could not delete this request. Please try again.');
    } finally {
      profilePostDeleteInFlight.current = false;
      setDeletingPublicPostId(null);
    }
  };

  const handlePost = (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const entry: CommissionRequest = {
      id: `req-${Date.now()}`,
      title: newTitle.trim(),
      description: newDescription.trim() || 'No additional details provided.',
      budgetLabel: 'Budget TBD',
      status: 'open',
      createdLabel: 'Posted just now',
    };
    setRequests((prev) => [entry, ...prev]);
    setNewTitle('');
    setNewDescription('');
    setComposing(false);
    showToast('Commission request posted (mock)');
  };

  if (clientId) {
    if (viewedClientLoading) {
      return (
        <ScreenShell header={<div className="px-hd"><IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" /></div>}>
          <div className="card t-sm c-mid" style={{ textAlign: 'center', padding: 24 }}>Loading client profile…</div>
        </ScreenShell>
      );
    }
    if (!viewedClient || viewedClientError) {
      return (
        <ScreenShell header={<div className="px-hd"><IconButton icon="chevron-l" onClick={() => navigate(-1)} ariaLabel="Back" /></div>}>
          <div className="card t-sm c-mid" style={{ textAlign: 'center', padding: 24 }} role="status">
            {viewedClientError || 'Client profile not found.'}
          </div>
        </ScreenShell>
      );
    }
    const viewedClientInitials = viewedClient.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
    const viewedClientIsOwner = viewedClient.id === user?.id;
    return (
      <ScreenShell
        contentClassName="client-profile-content"
        padContent={false}
      >
        <div className="client-profile-hero">
          {coverBanner}
          <section className="client-profile-identity-card profile-self-header" aria-label="Client profile">
            <div className="client-profile-identity-body">
              <div className="client-profile-identity">
                <ProfileAvatar
                  className="avatar avatar-xl client-profile-avatar"
                  imageUrl={viewedClient.avatar_data_url}
                  initials={viewedClientInitials}
                  style={{ background: 'var(--ag-grad-accent)' }}
                />
                <div className="client-profile-identity-copy">
                  <div className="client-profile-name">{viewedClient.name}</div>
                  <div className="profile-username-row client-profile-handle">
                    <span className="profile-username">@{viewedClient.username}</span>
                    <span className="profile-role-badge">Client</span>
                  </div>
                </div>
                {(viewedClient.bio || viewedClientIsOwner) && (
                  <div className="client-profile-details">
                    {viewedClient.bio && <p className="client-profile-bio">{viewedClient.bio}</p>}
                    {viewedClientIsOwner && (
                      <button type="button" className="btn btn-ghost btn-sm client-profile-edit-button" onClick={() => navigate('/profile/edit')}>
                        Edit Profile
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className="client-profile-body">
        {!!viewedClient.interests?.length && (
          <div style={{ marginBottom: 20 }}>
            <div className="section-title" style={{ marginBottom: 9 }}>Interests</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
              {viewedClient.interests.map((interest) => <span className="chip" key={interest}>{interest}</span>)}
            </div>
          </div>
        )}

        {viewedClient.id !== user?.id && (
          <button type="button" className="btn btn-primary" style={{ width: '100%', marginBottom: 18 }} onClick={() => void messageViewedClient()} disabled={publicMessagePending}>
            Message @{viewedClient.username}
          </button>
        )}

        <section aria-labelledby="client-public-requests-heading">
          <div className="section-title" id="client-public-requests-heading" style={{ marginBottom: 10 }}>Public Commission Posts</div>
          {viewedClientPostEngagementError && (
            <div className="t-xs c-low commission-engagement-unavailable" role="status">
              Some post counts are temporarily unavailable.
            </div>
          )}
          {viewedClientPosts.length === 0 ? (
            <div className="card t-sm c-mid">No public commission posts yet.</div>
          ) : (
            <div className="commission-post-feed">
              {viewedClientPosts.map((post) => (
                <article className="commission-post-card ag-liquid-glass-soft" key={post.id}>
                  <div className="commission-post-card-header">
                    <div className="commission-post-author">
                      <ProfileAvatar
                        className="avatar avatar-md commission-post-avatar"
                        imageUrl={viewedClient.avatar_data_url}
                        initials={viewedClientInitials}
                      />
                      <div className="commission-post-author-copy">
                        <div className="t-sm fw-700 commission-post-author-name">{viewedClient.name}</div>
                        <div className="t-xs c-low">@{viewedClient.username} · Client</div>
                      </div>
                    </div>
                    <span className="badge badge-success">OPEN</span>
                  </div>
                  <h2 className="commission-post-title">{post.title}</h2>
                  <p className="commission-post-description">{post.description}</p>
                  <div className="commission-post-budget">{formatBudgetRange(post) ?? 'Budget not specified'}</div>
                  <div className="commission-post-engagement" aria-label="Post engagement">
                    <button
                      type="button"
                      className="commission-post-comment-count"
                      aria-label={`Comments for ${post.title}: ${viewedClientPostEngagement[post.id]?.comment_count ?? 'count unavailable'}`}
                      onClick={() => void openViewedClientPostComments(post)}
                    >
                      <Icon name="chat" />{viewedClientPostEngagement[post.id]?.comment_count ?? '—'}
                    </button>
                    {user?.role === 'artist' && post.owner_id !== user.id && post.status === 'OPEN' && (
                      <button
                        type="button"
                        className="commission-post-comment-count"
                        aria-label={`Request ${post.title}`}
                        title="Request this commission"
                        onClick={() => {
                          setRequestingViewedClientPost(post);
                          setViewedClientPostApplicationMessage('');
                          setViewedClientPostApplicationError(null);
                        }}
                      >
                        <Icon name="send" />
                      </button>
                    )}
                  </div>
                  <div className="commission-post-meta">
                    <span className="t-xs c-low">Posted {formatPostedDate(post.created_at)}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        {commentsForViewedClientPost && (
          <div
            className="account-dialog-backdrop public-request-backdrop"
            role="presentation"
            onClick={() => { if (!viewedClientPostCommentSaving) setCommentsForViewedClientPost(null); }}
          >
            <section
              className="account-dialog commission-comments-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="viewed-client-post-comments-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="row-between" style={{ marginBottom: 14, gap: 12 }}>
                <h2 id="viewed-client-post-comments-title" className="t-sm fw-700">Comments</h2>
                <button
                  type="button"
                  className="icon-btn commission-post-dialog-close"
                  aria-label="Close comments"
                  onClick={() => setCommentsForViewedClientPost(null)}
                >
                  <Icon name="x" />
                </button>
              </div>
              {viewedClientPostCommentsLoading ? (
                <div className="card t-sm c-mid" role="status">Loading comments...</div>
              ) : viewedClientPostCommentsError ? (
                <div className="field-error" role="alert">{viewedClientPostCommentsError}</div>
              ) : viewedClientPostComments.length === 0 ? (
                <div className="card t-sm c-mid commission-applicants-state">No comments yet.</div>
              ) : (
                <div className="commission-applicants-list">
                  {viewedClientPostComments.map((comment) => (
                    <article className="commission-applicant-card" key={comment.id}>
                      <div className="t-sm fw-700">{comment.author_name}</div>
                      <p className="commission-applicant-message">{comment.body}</p>
                    </article>
                  ))}
                </div>
              )}
              {viewedClientPostCommentsError && <div className="field-error" role="alert">{viewedClientPostCommentsError}</div>}
              {user && (
                <form onSubmit={(event) => void submitViewedClientPostComment(event)} className="commission-comment-form">
                  <label className="field-label" htmlFor="viewed-client-post-comment">Add a comment</label>
                  <textarea
                    id="viewed-client-post-comment"
                    className="textarea-field"
                    rows={3}
                    value={viewedClientPostCommentDraft}
                    onChange={(event) => setViewedClientPostCommentDraft(event.target.value)}
                    maxLength={2000}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={viewedClientPostCommentSaving || !viewedClientPostCommentDraft.trim()}
                  >
                    {viewedClientPostCommentSaving ? 'Posting…' : 'Post Comment'}
                  </button>
                </form>
              )}
            </section>
          </div>
        )}
        {requestingViewedClientPost && (
          <div
            className="account-dialog-backdrop public-request-backdrop"
            role="presentation"
            onClick={() => { if (!viewedClientPostApplicationSaving) setRequestingViewedClientPost(null); }}
          >
            <section
              className="account-dialog public-request-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="viewed-client-post-request-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="row-between" style={{ marginBottom: 12 }}>
                <h2 id="viewed-client-post-request-title" className="t-sm fw-700">Request Commission</h2>
                <button
                  type="button"
                  className="icon-btn commission-post-dialog-close"
                  aria-label="Close request"
                  onClick={() => setRequestingViewedClientPost(null)}
                >
                  <Icon name="x" />
                </button>
              </div>
              <div className="t-sm fw-700">{requestingViewedClientPost.title}</div>
              <p className="commission-post-description">{requestingViewedClientPost.description}</p>
              <form onSubmit={(event) => void submitViewedClientPostApplication(event)}>
                <label className="field-label" htmlFor="viewed-client-post-application-message">Message</label>
                <textarea
                  id="viewed-client-post-application-message"
                  className="textarea-field"
                  rows={4}
                  value={viewedClientPostApplicationMessage}
                  onChange={(event) => setViewedClientPostApplicationMessage(event.target.value)}
                  maxLength={2000}
                  required
                />
                {viewedClientPostApplicationError && <div className="field-error" role="alert">{viewedClientPostApplicationError}</div>}
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={viewedClientPostApplicationSaving || !viewedClientPostApplicationMessage.trim()}
                >
                  {viewedClientPostApplicationSaving ? 'Sending…' : 'Send Request'}
                </button>
              </form>
            </section>
          </div>
        )}
        {toast}
        </div>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell
      header={
        <div className="px-hd row-between profile-page-toolbar">
          <span className="h-title">My Profile</span>
          <IconButton icon="dots" onClick={() => navigate('/profile/settings')} ariaLabel="Settings" />
        </div>
      }
      contentClassName="client-profile-content"
      padContent={false}
      footer={<BottomNav active="profile" />}
    >
      <div className="client-profile-hero">
        {coverBanner}
        <section className="client-profile-identity-card" aria-label="Client profile">
          <div className="client-profile-identity-body">
            <div className="client-profile-identity">
              <ProfileAvatar
                className="avatar avatar-xl client-profile-avatar"
                imageUrl={user?.avatarDataUrl}
                initials={initials}
                style={{ background: 'var(--ag-grad-accent)' }}
              />
              <div className="client-profile-identity-copy">
                <div className="client-profile-name">{user?.name || 'Client'}</div>
                <div className="profile-username-row client-profile-handle">
                  <span className="profile-username">@{usernameFromEmail(user?.email)}</span>
                  <span className="profile-role-badge">Client</span>
                </div>
              </div>
              <div className="client-profile-details">
                {user?.bio && <p className="client-profile-bio">{user.bio}</p>}
                <button type="button" className="btn btn-ghost btn-sm client-profile-edit-button" onClick={() => navigate('/profile/edit')}>
                  Edit Profile
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="client-profile-body">
      <div className="client-profile-columns">
      <main className="client-profile-main">
      {isRealClient ? (
        <>
          <div className="client-profile-request-heading">
            <span className="section-title">My Commission Requests</span>
            <div className="client-profile-request-header-actions">
              {realTab === 'direct' && directRequests.length > 3 && (
                <button
                  type="button"
                  className="link-sm tap-card client-profile-see-all"
                  onClick={() => setAllDirectRequestsOpen(true)}
                >
                  See All
                </button>
              )}
              {realTab === 'public' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm client-profile-new-request"
                  onClick={() => {
                    if (editingPublicPostId) {
                      resetPublicPostForm();
                      return;
                    }
                    setEditingPublicPostId(null);
                    setPublicPostForm(EMPTY_COMMISSION_POST_DRAFT);
                    setPublicPostFormError(null);
                    setPublicPostFormOpen((open) => !open);
                  }}
                >
                  {publicPostFormOpen ? 'Cancel' : 'NEW POST'}
                </button>
              )}
            </div>
          </div>
          <div className="row gap-10 client-profile-request-tabs" role="tablist" aria-label="Commission request types" style={{ marginBottom: 14 }}>
            <button type="button" className={`btn btn-sm ${realTab === 'direct' ? 'btn-primary' : 'btn-ghost'}`} role="tab" aria-selected={realTab === 'direct'} onClick={() => { setRealTab('direct'); resetPublicPostForm(); }}>
              Direct Requests
            </button>
            <button type="button" className={`btn btn-sm ${realTab === 'public' ? 'btn-primary' : 'btn-ghost'}`} role="tab" aria-selected={realTab === 'public'} onClick={() => setRealTab('public')}>
              Public Posts
            </button>
          </div>

          {realTab === 'direct' ? (
            directRequestsLoading ? (
              <div className="card t-sm c-mid" role="status">Loading direct requests...</div>
            ) : directRequestsLoadError ? (
              <div className="card t-sm c-mid" role="alert">Could not load your direct commission requests.</div>
            ) : directRequests.length === 0 ? (
              <div className="card t-sm c-mid">No direct commission requests yet.</div>
            ) : (
              <div className="stack-grid client-profile-direct-request-preview">
                {directRequests.slice(0, 3).map((commission) => (
                  <article className="card client-profile-direct-request-card ag-liquid-glass-soft" key={commission.id}>
                    <div className="client-profile-direct-request-heading">
                      <span className="t-sm fw-700 client-profile-direct-request-title">{commission.title}</span>
                      <span className={`badge ${COMMISSION_STATUS_BADGE[commission.status]}`}>{commission.status.replaceAll('_', ' ')}</span>
                    </div>
                    {commission.description && <p className="t-xs c-mid client-profile-direct-request-description">{commission.description}</p>}
                    <div className="client-profile-direct-request-meta">
                      <span className="t-xs c-low">With {commission.counterparty?.name ?? 'Artist profile unavailable'}</span>
                      <span className="t-xs c-low">{formatPostedDate(commission.created_at)}</span>
                    </div>
                    {formatCommissionAmount(commission) && (
                      <div className="t-xs fw-600 client-profile-direct-request-amount">{formatCommissionAmount(commission)}</div>
                    )}
                  </article>
                ))}
              </div>
            )
          ) : (
            <>
              {publicPostFormOpen && (
                <CommissionPostForm
                  form={publicPostForm}
                  heading={editingPublicPostId ? 'Edit Public Request' : 'New Public Request'}
                  submitLabel={editingPublicPostId ? 'Save Changes' : 'Post Request'}
                  error={publicPostFormError}
                  saving={savingPublicPost}
                  onChange={(field, value) => setPublicPostForm((current) => ({ ...current, [field]: value }))}
                  onSubmit={(event) => void handlePublicPostSubmit(event)}
                  onCancel={resetPublicPostForm}
                />
              )}

              {publicPostsLoading ? (
                <div className="card t-sm c-mid" role="status">Loading public requests...</div>
              ) : publicPostsLoadError ? (
                <div className="card t-sm c-mid" role="alert">Could not load your public commission requests.</div>
              ) : visiblePublicPosts.length === 0 ? (
                <div className="card t-sm c-mid client-profile-public-post-empty">
                  No public commission requests yet.
                </div>
              ) : (
                <>
                  {publicPostsEngagementError && (
                    <div className="t-xs c-low commission-engagement-unavailable" role="status">
                      Engagement counts are temporarily unavailable.
                    </div>
                  )}
                  <div className="stack-grid">
                    {visiblePublicPosts.map((post) => {
                      const engagement = publicPostEngagement[post.id];
                      const isPostOwner = Boolean(user && post.owner_id === user.id && post.owner_role === user.role);
                      return (
                        <article className="commission-post-card ag-liquid-glass-soft" key={post.id}>
                          <div className="commission-post-card-header">
                            <div className="commission-post-author">
                              <ProfileAvatar
                                className="avatar avatar-md commission-post-avatar"
                                imageUrl={user?.avatarDataUrl}
                                initials={initials}
                              />
                              <div className="commission-post-author-copy">
                                <div className="t-sm fw-700 commission-post-author-name">{user?.name || 'Client'}</div>
                                <div className="t-xs c-low">@{usernameFromEmail(user?.email)} · Client · {formatPostedDate(post.created_at)}</div>
                              </div>
                            </div>
                            {isPostOwner && post.status === 'OPEN' && (
                              <div className="commission-post-menu-wrap">
                                <IconButton
                                  icon="dots"
                                  ariaLabel={`Options for ${post.title}`}
                                  onClick={() => setOpenPublicPostMenuId((current) => current === post.id ? null : post.id)}
                                />
                                {openPublicPostMenuId === post.id && (
                                  <div className="card commission-post-menu" role="menu">
                                    <button
                                      type="button"
                                      className="commission-post-menu-item"
                                      role="menuitem"
                                      onClick={() => {
                                        setEditingPublicPostId(post.id);
                                        setPublicPostForm(commissionPostDraftFromPost(post));
                                        setPublicPostFormError(null);
                                        setPublicPostFormOpen(true);
                                        setOpenPublicPostMenuId(null);
                                      }}
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="commission-post-menu-item c-danger"
                                      role="menuitem"
                                      onClick={() => {
                                        setPendingPublicPostDelete(post);
                                        setPublicPostDeleteError(null);
                                        setOpenPublicPostMenuId(null);
                                      }}
                                    >
                                      Delete
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                            {post.status !== 'OPEN' && (
                              <span className={`badge ${PUBLIC_POST_STATUS[post.status].badge}`}>{PUBLIC_POST_STATUS[post.status].label}</span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="client-profile-public-post-title"
                            onClick={() => void openPublicPostDetails(post)}
                          >
                            {post.title}
                          </button>
                          <p className="commission-post-description">{post.description}</p>
                          <div className="commission-post-budget">{formatBudgetRange(post) ?? 'Budget not specified'}</div>
                          <div className="commission-post-engagement" aria-label="Post engagement">
                            <button
                              type="button"
                              className="commission-post-comment-count"
                              aria-label={`Comments for ${post.title}: ${engagement ? engagement.comment_count : 'count unavailable'}`}
                              onClick={() => void openPublicPostDetails(post)}
                            >
                              <Icon name="chat" />{engagement ? engagement.comment_count : '—'}
                            </button>
                            <button
                              type="button"
                              className="commission-post-comment-count"
                              aria-label={`View requests for ${post.title}${engagement ? `: ${engagement.application_count} requests` : ''}`}
                              title="View requests"
                              onClick={() => void openPublicPostDetails(post)}
                            >
                              <Icon name="user" />
                              {engagement && engagement.application_count > 0 ? engagement.application_count : ''}
                            </button>
                          </div>
                          <div className="commission-post-meta">
                            <span className="badge badge-accent">{PUBLIC_POST_STATUS[post.status].label}</span>
                            <span className="t-xs c-low">Posted {formatPostedDate(post.created_at)}</span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="row-between" style={{ marginBottom: 12 }}>
            <span className="section-title">My Commission Requests</span>
            <div className="client-profile-request-header-actions">
              {requests.length > 3 && (
                <button
                  type="button"
                  className="link-sm tap-card client-profile-see-all"
                  onClick={() => setAllDirectRequestsOpen(true)}
                >
                  See All
                </button>
              )}
              <button
                type="button"
                className="link-sm tap-card"
                style={{ width: 'auto' }}
                onClick={() => setComposing((c) => !c)}
              >
                {composing ? 'Cancel' : '+ New Request'}
              </button>
            </div>
          </div>

          {composing && (
            <form onSubmit={handlePost} className="card" style={{ marginBottom: 14 }}>
              <label className="field-label" htmlFor="req-title">
                Title
              </label>
              <div className="input-field" style={{ marginBottom: 12 }}>
                <Icon name="plus" style={{ width: 15, height: 15, stroke: 'var(--ag-text-low)' }} />
                <input
                  id="req-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Fantasy OC full body"
                />
              </div>
              <label className="field-label" htmlFor="req-desc">
                Details
              </label>
              <textarea
                id="req-desc"
                className="textarea-field"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Style, references, deadline…"
                rows={3}
                style={{ marginBottom: 14 }}
              />
              <button type="submit" className="btn btn-primary">
                Post Request
              </button>
            </form>
          )}

          <div className="stack-grid client-profile-direct-request-preview">
            {requests.slice(0, 3).map((req) => (
              <div className="card" key={req.id}>
                <div className="client-profile-direct-request-heading">
                  <span className="t-sm fw-700 client-profile-direct-request-title">{req.title}</span>
                  <span className={`badge ${STATUS_LABEL[req.status].badge}`}>{STATUS_LABEL[req.status].label}</span>
                </div>
                <p className="t-xs c-mid" style={{ lineHeight: 1.5, marginBottom: 8 }}>
                  {req.description}
                </p>
                <div className="client-profile-direct-request-meta">
                  <span className="t-xs c-low mono">{req.budgetLabel}</span>
                  <span className="t-xs c-low">{req.createdLabel}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      </main>
      <aside className="client-profile-sidebar" aria-label="Profile information">
        <ProfileTagsCard
          title="Interests"
          tags={user?.interests ?? []}
          emptyMessage="No interests have been added yet."
        />
        <ProfileUpgradeCard isPro={Boolean(user?.isPro)} onClick={() => navigate('/profile/premium')} />
      </aside>
      </div>
      {isRealClient && selectedPublicPost && (
        <div
          className="account-dialog-backdrop public-request-backdrop"
          role="presentation"
          onClick={() => { if (!profilePostDetailsLoading) setSelectedPublicPost(null); }}
        >
          <section
            className="account-dialog public-request-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="client-profile-public-post-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="row-between client-profile-public-post-dialog-heading">
              <div>
                <div className="t-xs c-low">Public commission request</div>
                {selectedPublicPost.status !== 'CANCELLED' && (
                  <span className={`badge ${PUBLIC_POST_STATUS[selectedPublicPost.status].badge}`}>
                    {PUBLIC_POST_STATUS[selectedPublicPost.status].label}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="icon-btn commission-post-dialog-close"
                aria-label="Close request"
                title="Close request"
                onClick={() => setSelectedPublicPost(null)}
              >
                <Icon name="x" style={{ width: 15, height: 15 }} />
              </button>
            </div>
            <h2 id="client-profile-public-post-title" className="commission-post-title">{selectedPublicPost.title}</h2>
            <p className="commission-post-description">{selectedPublicPost.description}</p>
            <div className="commission-post-budget">{formatBudgetRange(selectedPublicPost) ?? 'Budget not specified'}</div>
            <div className="commission-post-meta">
              <span className="t-xs c-low">Posted {formatPostedDate(selectedPublicPost.created_at)}</span>
              <span className="t-xs c-low">
                {publicPostEngagement[selectedPublicPost.id]?.comment_count ?? profilePostComments.length} comments
              </span>
              <span className="t-xs c-low">
                {publicPostEngagement[selectedPublicPost.id]?.application_count ?? profilePostApplications.length} requests
              </span>
            </div>
            {profilePostDetailsLoading ? (
              <div className="card t-sm c-mid" role="status">Loading comments and requests…</div>
            ) : profilePostDetailsError ? (
              <div className="field-error" role="alert">{profilePostDetailsError}</div>
            ) : (
              <>
                <section className="commission-post-requests" aria-labelledby="client-profile-requests-title">
                  <div className="row-between commission-post-requests-heading">
                    <h3 id="client-profile-requests-title" className="t-sm fw-700">Requests</h3>
                    <span className="t-xs c-low">{profilePostApplications.length} total</span>
                  </div>
                  {profilePostApplications.length === 0 ? (
                    <div className="card t-sm c-mid commission-applicants-state">0 requests</div>
                  ) : (
                    <div className="commission-applicants-list">
                      {profilePostApplications.map((application) => (
                        <article className="commission-applicant-card" key={application.id}>
                          <div className="commission-post-author">
                            <ProfileAvatar
                              className="avatar avatar-md commission-post-avatar"
                              imageUrl={application.applicant_avatar_data_url}
                              initials={application.applicant_name.slice(0, 1).toUpperCase()}
                            />
                            <div className="commission-post-author-copy">
                              <div className="t-sm fw-700 commission-post-author-name">{application.applicant_name}</div>
                              <div className="t-xs c-low">@{application.applicant_username} · Artist</div>
                            </div>
                            <span className="badge badge-accent">{application.status}</span>
                          </div>
                          <p className="commission-applicant-message">{application.message}</p>
                          <div className="t-xs c-low">Applied {new Date(application.created_at).toLocaleString()}</div>
                          {application.status === 'PENDING' && selectedPublicPost.status === 'OPEN' && (
                            <div className="commission-applicant-actions">
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/market/artist/${application.applicant_id}`)}>
                                View Profile
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                disabled={rejectingProfileApplicationId !== null || profileSelectionLoading}
                                onClick={() => void handleRejectProfileApplication(application)}
                              >
                                {rejectingProfileApplicationId === application.id ? 'Rejecting…' : 'Reject'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={rejectingProfileApplicationId !== null || profileSelectionLoading}
                                onClick={() => {
                                  setSelectingProfileApplication(application);
                                  setProfileSelectionAmount('');
                                  setProfileSelectionCurrency(selectedPublicPost.currency ?? '');
                                  setProfileSelectionDeadline('');
                                  setProfileSelectionError(null);
                                }}
                              >
                                Accept
                              </button>
                            </div>
                          )}
                          {selectingProfileApplication?.id === application.id && selectedPublicPost.status === 'OPEN' && (
                            <div className="commission-selection-confirmation">
                              <div className="t-sm fw-700">Confirm final terms</div>
                              <label className="field-label" htmlFor="profile-selection-amount">Agreed amount</label>
                              <input
                                id="profile-selection-amount"
                                className="input-field"
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={profileSelectionAmount}
                                onChange={(event) => setProfileSelectionAmount(event.target.value)}
                                disabled={profileSelectionLoading}
                              />
                              <label className="field-label" htmlFor="profile-selection-currency">Currency</label>
                              <input
                                id="profile-selection-currency"
                                className="input-field"
                                maxLength={3}
                                value={profileSelectionCurrency}
                                onChange={(event) => setProfileSelectionCurrency(event.target.value.toUpperCase())}
                                disabled={profileSelectionLoading || Boolean(selectedPublicPost.currency)}
                              />
                              <label className="field-label" htmlFor="profile-selection-deadline">Target Deadline (Optional)</label>
                              <input
                                id="profile-selection-deadline"
                                className="input-field"
                                type="date"
                                min={getUtcDateInputValue()}
                                value={profileSelectionDeadline}
                                onChange={(event) => setProfileSelectionDeadline(event.target.value)}
                                disabled={profileSelectionLoading}
                              />
                              {profileSelectionError && <div className="field-error" role="alert">{profileSelectionError}</div>}
                              <div className="commission-selection-actions">
                                <button type="button" className="btn btn-ghost btn-sm" disabled={profileSelectionLoading} onClick={() => setSelectingProfileApplication(null)}>
                                  Cancel
                                </button>
                                <button type="button" className="btn btn-primary btn-sm" disabled={profileSelectionLoading} onClick={() => void handleAcceptProfileApplication()}>
                                  {profileSelectionLoading ? 'Accepting…' : 'Confirm Accept'}
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                <section className="commission-post-requests" aria-labelledby="client-profile-comments-title">
                  <div className="row-between commission-post-requests-heading">
                    <h3 id="client-profile-comments-title" className="t-sm fw-700">Comments</h3>
                    <span className="t-xs c-low">{profilePostComments.length}</span>
                  </div>
                  {profilePostComments.length === 0 ? (
                    <div className="card t-sm c-mid commission-applicants-state">No comments yet.</div>
                  ) : (
                    <div className="commission-applicants-list">
                      {profilePostComments.map((comment) => (
                        <article className="commission-comment-card" key={comment.id}>
                          <div className="commission-comment-author">
                            <ProfileAvatar
                              className="avatar avatar-sm commission-post-avatar"
                              imageUrl={comment.author_avatar_data_url}
                              initials={comment.author_name.slice(0, 1).toUpperCase()}
                            />
                            <div className="commission-comment-author-copy">
                              <div className="t-sm fw-700">{comment.author_name}</div>
                              <div className="t-xs c-low">{comment.author_username ? `@${comment.author_username} · ` : ''}{new Date(comment.created_at).toLocaleString()}</div>
                            </div>
                          </div>
                          <p className="commission-comment-body">{comment.body}</p>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </section>
        </div>
      )}
      {allDirectRequestsOpen && (
        <div
          className="account-dialog-backdrop client-profile-direct-requests-backdrop"
          role="presentation"
          onClick={() => setAllDirectRequestsOpen(false)}
        >
          <section
            className="account-dialog client-profile-direct-requests-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="client-profile-direct-requests-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="client-profile-direct-requests-dialog-header">
              <h2 id="client-profile-direct-requests-title" className="section-title">All Direct Commission Requests</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close all commission requests"
                title="Close"
                onClick={() => setAllDirectRequestsOpen(false)}
              >
                <Icon name="x" style={{ width: 16, height: 16 }} />
              </button>
            </div>
            <div className="client-profile-direct-requests-list">
              {isRealClient ? directRequests.map((commission) => (
                <article className="card client-profile-direct-request-card ag-liquid-glass-soft" key={commission.id}>
                  <div className="client-profile-direct-request-heading">
                    <span className="t-sm fw-700 client-profile-direct-request-title">{commission.title}</span>
                    <span className={`badge ${COMMISSION_STATUS_BADGE[commission.status]}`}>{commission.status.replaceAll('_', ' ')}</span>
                  </div>
                  {commission.description && <p className="t-xs c-mid client-profile-direct-request-description">{commission.description}</p>}
                  <div className="client-profile-direct-request-meta">
                    <span className="t-xs c-low">With {commission.counterparty?.name ?? 'Artist profile unavailable'}</span>
                    <span className="t-xs c-low">{formatPostedDate(commission.created_at)}</span>
                  </div>
                  {formatCommissionAmount(commission) && (
                    <div className="t-xs fw-600 client-profile-direct-request-amount">{formatCommissionAmount(commission)}</div>
                  )}
                </article>
              )) : requests.map((request) => (
                <article className="card client-profile-direct-request-card ag-liquid-glass-soft" key={request.id}>
                  <div className="client-profile-direct-request-heading">
                    <span className="t-sm fw-700 client-profile-direct-request-title">{request.title}</span>
                    <span className={`badge ${STATUS_LABEL[request.status].badge}`}>{STATUS_LABEL[request.status].label}</span>
                  </div>
                  <p className="t-xs c-mid client-profile-direct-request-description">{request.description}</p>
                  <div className="client-profile-direct-request-meta">
                    <span className="t-xs c-low mono">{request.budgetLabel}</span>
                    <span className="t-xs c-low">{request.createdLabel}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
      {isRealClient && pendingPublicPostDelete && (
        <div
          className="account-dialog-backdrop commission-post-delete-backdrop"
          role="presentation"
          onClick={() => { if (!deletingPublicPostId) setPendingPublicPostDelete(null); }}
        >
          <section
            className="account-dialog commission-post-delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="client-profile-delete-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="client-profile-delete-title" className="t-sm fw-700">Delete this commission post?</h2>
            <p className="t-sm c-mid">The post, its requests, and comments will be permanently removed.</p>
            {publicPostDeleteError && <div className="field-error" role="alert">{publicPostDeleteError}</div>}
            <div className="commission-post-delete-actions">
              <button type="button" className="btn btn-ghost btn-sm" disabled={deletingPublicPostId !== null} onClick={() => setPendingPublicPostDelete(null)}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm" disabled={deletingPublicPostId !== null} onClick={() => void handleDeletePublicPost()}>
                {deletingPublicPostId ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </section>
        </div>
      )}
      {toast}
      </div>
    </ScreenShell>
  );
}
