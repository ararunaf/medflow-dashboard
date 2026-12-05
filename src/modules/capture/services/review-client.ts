/**
 * Cliente — Workspace de Revisão.
 */
import {
  getReviewWorkspaceFn,
  reauditGuideContractFn,
  setContractRuleConfirmationFn,
  setReviewApprovalFn,
} from "@/lib/capture/api/review-server";
import type { GuideConformity } from "@/lib/capture/review/conformity";
import type { ReviewApprovalStatus } from "@/lib/capture/review";
import type { ReviewWorkspaceSnapshot } from "@/lib/capture/review/review-workspace-store";
import type { MutationResult, QueryResult } from "@/lib/operations/api";
import { unwrap } from "@/lib/queries/result";

export async function fetchReviewWorkspace(sessionId: string): Promise<ReviewWorkspaceSnapshot> {
  const res = (await getReviewWorkspaceFn({
    data: { sessionId },
  })) as QueryResult<ReviewWorkspaceSnapshot>;
  return unwrap<ReviewWorkspaceSnapshot>(res);
}

type ApprovalResult = {
  review: ReviewWorkspaceSnapshot["review"];
  sessionStatus: string;
};

export async function submitReviewApproval(input: {
  sessionId: string;
  status: ReviewApprovalStatus;
  note?: string;
}): Promise<ApprovalResult> {
  const res = (await setReviewApprovalFn({ data: input })) as MutationResult<ApprovalResult>;
  return unwrap<ApprovalResult>(res);
}

export async function submitContractRuleConfirmation(input: {
  sessionId: string;
  ruleId: string;
  confirmed: boolean;
  note?: string;
}): Promise<GuideConformity> {
  const res = (await setContractRuleConfirmationFn({
    data: input,
  })) as MutationResult<GuideConformity>;
  return unwrap<GuideConformity>(res);
}

export async function requestGuideContractReaudit(sessionId: string): Promise<GuideConformity> {
  const res = (await reauditGuideContractFn({
    data: { sessionId },
  })) as MutationResult<GuideConformity>;
  return unwrap<GuideConformity>(res);
}
