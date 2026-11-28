export type ContentReportTargetType = 'PROFILE' | 'ARTWORK' | 'COMMISSION_POST' | 'COMMISSION';
export type ContentReportCategory = 'SPAM' | 'HARASSMENT' | 'SCAM' | 'INAPPROPRIATE' | 'COPYRIGHT' | 'OTHER';
export type ContentReportStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';
export type ContentReportReviewAction = 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';

export interface SubmitContentReportParameters {
  p_target_type: ContentReportTargetType;
  p_target_id: string;
  p_category: ContentReportCategory;
  p_details: string | null;
}

export interface ContentReportSubmissionReceipt {
  id: string;
  status: ContentReportStatus;
  created_at: string;
}

export function buildSubmitContentReportParameters(
  targetType: ContentReportTargetType,
  targetId: string,
  category: ContentReportCategory,
  details?: string,
): SubmitContentReportParameters {
  return {
    p_target_type: targetType,
    p_target_id: targetId,
    p_category: category,
    p_details: details ?? null,
  };
}

function isContentReportStatus(value: unknown): value is ContentReportStatus {
  return value === 'OPEN' || value === 'IN_REVIEW' || value === 'RESOLVED' || value === 'DISMISSED';
}

export function isContentReportSubmissionReceipt(value: unknown): value is ContentReportSubmissionReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!('id' in value) || typeof value.id !== 'string' || !value.id.trim()) return false;
  if (!('status' in value) || !isContentReportStatus(value.status)) return false;
  return 'created_at' in value
    && typeof value.created_at === 'string'
    && Boolean(value.created_at.trim());
}
