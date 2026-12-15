/**
 * SCP-INT-01 — objeto de guia devolvido ao SysClinicallPro (GET /api/v1/guides[/:id]).
 *
 * Campos do contrato v1 (id, guide_type, status, attendance_date, insurance,
 * professional, total_value, processing_stage, denial_reason, external_ref,
 * created_at) + `audit` (parecer campo a campo + regras contratuais) e
 * `billing` (guia TISS e lote, quando a cooperativa já faturou).
 *
 * Módulo puro: recebe os relatórios já carregados.
 */
import type { JsonObject } from "@/lib/database.types";
import type { AuditReport } from "@/lib/capture/audit/types/audit-report";
import type { FieldAuditReport } from "@/lib/capture/audit/types/field-audit-report";
import type { ContractIntelligenceReport } from "@/lib/capture/contract/types/contract-intelligence-report";

export type ScpGuideStatus =
  | "received"
  | "processing"
  | "pending_review"
  | "needs_correction"
  | "approved"
  | "denied"
  | "billed"
  | "failed";

export type ScpProcessingStage =
  "queued" | "audit" | "contract" | "review" | "billing" | "batch" | "exported" | "failed";

export type PresenterInput = {
  session: {
    id: string;
    status: string;
    created_at: string;
    metadata: JsonObject;
  };
  audit: AuditReport | null;
  contract: ContractIntelligenceReport | null;
  fieldAudit: FieldAuditReport | null;
  tissGuide: {
    id: string;
    guide_number: number;
    status: string;
    total_value: number;
    batch_id: string | null;
  } | null;
  batch: { id: string; batch_number: string; status: string; generated_at: string | null } | null;
};

function obj(v: unknown): JsonObject | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : null;
}

function stageStatus(m: JsonObject, key: string): string | null {
  const s = obj(m[key]);
  return typeof s?.status === "string" ? s.status : null;
}

const GUIDE_TYPE_OUT: Record<string, string> = {
  guia_consulta: "consulta",
  guia_sadt: "sadt",
  guia_honorario: "honorario_individual",
};

export function deriveScpStatus(input: PresenterInput): {
  status: ScpGuideStatus;
  stage: ScpProcessingStage;
  denialReason: string | null;
} {
  const m = input.session.metadata;
  const review = obj(m.review);
  const approval = typeof review?.approvalStatus === "string" ? review.approvalStatus : null;

  if (input.tissGuide) {
    if (input.batch && (input.batch.status === "exported" || input.batch.status === "processed")) {
      return {
        status: input.tissGuide.status === "denied" ? "denied" : "billed",
        stage: "exported",
        denialReason: null,
      };
    }
    if (input.batch) return { status: "approved", stage: "batch", denialReason: null };
    const s = input.tissGuide.status;
    if (s === "denied") return { status: "denied", stage: "billing", denialReason: null };
    if (s === "billed") return { status: "billed", stage: "billing", denialReason: null };
    return { status: "approved", stage: "billing", denialReason: null };
  }

  if (approval === "aprovada") return { status: "approved", stage: "review", denialReason: null };
  if (approval === "reprovada") {
    const reason =
      typeof review?.decisionNote === "string"
        ? review.decisionNote
        : "Reprovada na auditoria da cooperativa.";
    return { status: "denied", stage: "review", denialReason: reason };
  }
  if (approval === "aguardando_correcoes")
    return { status: "needs_correction", stage: "review", denialReason: null };

  if (m.capturePhase === "failed" || stageStatus(m, "audit") === "failed") {
    return { status: "failed", stage: "failed", denialReason: null };
  }
  if (stageStatus(m, "audit") === "completed") {
    const contractDone = stageStatus(m, "contractIntelligence");
    if (contractDone === "completed" || contractDone === "failed") {
      return { status: "pending_review", stage: "review", denialReason: null };
    }
    return { status: "processing", stage: "contract", denialReason: null };
  }
  if (stageStatus(m, "parser") === "completed")
    return { status: "processing", stage: "audit", denialReason: null };
  return { status: "received", stage: "queued", denialReason: null };
}

export function presentScpGuide(input: PresenterInput): JsonObject {
  const m = input.session.metadata;
  const integ = obj(m.integration) ?? {};
  const prof = obj(integ.professional) ?? {};
  const ins = obj(integ.insurance) ?? {};
  const { status, stage, denialReason } = deriveScpStatus(input);

  const audit = input.audit;
  const contractFindings = (input.contract?.findings ?? []).filter(
    (e) => e.finding.source === "contract",
  );
  const findings = [
    ...(audit?.findings ?? []).map((f) => ({
      source: "auditoria",
      rule_id: f.ruleId,
      field: f.field,
      severity: f.severity,
      blocking: f.blocking,
      message: f.message,
      suggestion: f.suggestedCorrection,
      detected_value: f.detectedValue,
      expected_value: f.expectedValue,
    })),
    ...contractFindings.map((e) => ({
      source: "contrato",
      rule_id: e.finding.ruleId,
      field: e.finding.field,
      severity: e.finding.severity,
      blocking: e.finding.blocking,
      message: e.finding.message,
      suggestion: e.finding.suggestedCorrection,
      detected_value: e.finding.detectedValue,
      expected_value: e.finding.expectedValue,
    })),
  ];

  const contractChecks = (input.contract?.ruleChecks ?? []).map((c) => ({
    rule_id: c.ruleId,
    clause: c.clause,
    description: c.description,
    outcome: c.outcome,
    detail: c.detail,
    field: c.field ?? null,
    standard_template: c.standardTemplate === true,
  }));
  const ctxContract = input.contract?.context?.contract ?? null;
  const usesStandard = (input.contract?.appliedRules ?? []).some(
    (r) => r.origin === "standard_template",
  );

  const opinions = (input.fieldAudit?.opinions ?? []).map((o) => ({
    field: o.field,
    verdict: o.verdict,
    explanation: o.explanation,
    contract_citation: o.contractCitation,
    denial_probability: o.denialProbability,
  }));

  return {
    id: input.session.id,
    guide_type:
      GUIDE_TYPE_OUT[audit?.guideType ?? ""] ??
      (typeof integ.guideType === "string" ? integ.guideType : null),
    status,
    attendance_date: typeof integ.attendanceDate === "string" ? integ.attendanceDate : null,
    insurance: {
      name: (ins.name as string | null) ?? null,
      ans_code: (ins.ans_code as string | null) ?? null,
    },
    professional: {
      name: (prof.name as string | null) ?? null,
      crm: (prof.crm as string | null) ?? null,
    },
    total_value: input.tissGuide?.total_value ?? null,
    processing_stage: stage,
    denial_reason: denialReason,
    external_ref: typeof integ.externalRef === "string" ? integ.externalRef : null,
    created_at: input.session.created_at,
    audit: audit
      ? {
          score: audit.score.overall,
          approved: audit.score.approved,
          blocking: audit.score.blocking,
          counts: {
            critical: audit.summary.criticalCount,
            high: audit.summary.highCount,
            medium: audit.summary.mediumCount,
            low: audit.summary.lowCount,
          },
          operator_rules_applied: input.contract
            ? (input.contract.ruleChecks?.length ?? input.contract.appliedRules.length)
            : null,
          findings,
          contract: input.contract
            ? {
                id: ctxContract?.contractId ?? null,
                name: ctxContract?.contractName ?? null,
                version: ctxContract?.registryVersion ?? null,
                // true = auditado pelo contrato padrão (modelo), não pelo contrato real.
                standard_template: usesStandard,
                real_contract: ctxContract?.resolved === true && !usesStandard,
              }
            : null,
          contract_checks: contractChecks,
          field_opinions: opinions,
          audited_at: audit.auditedAt,
        }
      : null,
    billing: input.tissGuide
      ? {
          guide_id: input.tissGuide.id,
          guide_number: input.tissGuide.guide_number,
          guide_status: input.tissGuide.status,
          batch: input.batch
            ? {
                id: input.batch.id,
                number: input.batch.batch_number,
                status: input.batch.status,
                xml_generated_at: input.batch.generated_at,
              }
            : null,
        }
      : null,
  };
}
