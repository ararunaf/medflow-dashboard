/**
 * Server functions — Workspace de Revisão (MEDICFLOW-REVIEW-WORKSPACE-01).
 * EPC-24D: execução/leitura exclusivamente via Enterprise Runtime gateways.
 */
import { createServerFn } from "@tanstack/react-start";
import {
  optionalString,
  requireObject,
  requireString,
  runMutation,
  runQuery,
} from "@/lib/server/fn-helpers";
import {
  getReviewWorkspaceSnapshotViaEnterprise,
  setReviewApprovalViaEnterprise,
} from "../enterprise/process-review-via-enterprise";
import type { ReviewApprovalStatus } from "../review/types";
import {
  reauditGuideContract,
  setContractRuleConfirmation,
} from "../review/review-workspace-store";

function parseSessionId(raw: unknown): { sessionId: string } {
  return {
    sessionId: requireString(
      typeof raw === "object" && raw && "sessionId" in raw
        ? (raw as Record<string, unknown>).sessionId
        : raw,
      "sessionId",
    ),
  };
}

function parseApprovalInput(raw: unknown) {
  const obj = requireObject(raw);
  const status = requireString(obj.status, "status") as ReviewApprovalStatus;
  return {
    sessionId: requireString(obj.sessionId, "sessionId"),
    status,
    note: optionalString(obj.note, "note"),
  };
}

export const getReviewWorkspaceFn = createServerFn({ method: "GET" })
  .inputValidator(parseSessionId)
  .handler(async ({ data }) => {
    return runQuery((ctx) => getReviewWorkspaceSnapshotViaEnterprise(ctx, data.sessionId));
  });

export const setReviewApprovalFn = createServerFn({ method: "POST" })
  .inputValidator(parseApprovalInput)
  .handler(async ({ data }) => {
    return runMutation((ctx) => setReviewApprovalViaEnterprise(ctx, data));
  });

/** Conferência humana de uma cláusula de contrato nesta guia (selo OK). */
export const setContractRuleConfirmationFn = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => {
    const obj = requireObject(raw);
    return {
      sessionId: requireString(obj.sessionId, "sessionId"),
      ruleId: requireString(obj.ruleId, "ruleId"),
      confirmed: obj.confirmed !== false,
      note: optionalString(obj.note, "note"),
    };
  })
  .handler(async ({ data }) => {
    return runMutation((ctx) => setContractRuleConfirmation(ctx, data));
  });

/** Refaz a conferência do contrato com as regras aprovadas de agora. */
export const reauditGuideContractFn = createServerFn({ method: "POST" })
  .inputValidator(parseSessionId)
  .handler(async ({ data }) => {
    return runMutation((ctx) => reauditGuideContract(ctx, data.sessionId));
  });
