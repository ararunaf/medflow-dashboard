/**
 * Relatório de Inteligência Contratual — persistido como contract_intelligence_report.json.
 * MEDICFLOW-CONTRACT-INTELLIGENCE-01
 */
import type { TissGuideType } from "../../parser/types/tiss-guide-type";
import type { ContractResolutionContext } from "./contract-context";
import type { ContractRule } from "./contract-rule";
import type { EnrichedAuditFinding } from "./enriched-finding";
import type { ContractRuleCheckOutcome, ContractRuleCheckResult } from "./contract-rule-check";

export type ContractRuleCheckCounts = Record<ContractRuleCheckOutcome, number>;

export type ContractIntelligenceSummary = {
  totalFindings: number;
  /** Achados gerados por verificação de cláusula aprovada (source="contract"). */
  contractFindingsCount?: number;
  enrichedCount: number;
  appliedRulesCount: number;
  totalEstimatedFinancialImpactCents: number;
  averageDenialRisk: number;
  operatorResolved: boolean;
  contractResolved: boolean;
  /** Cláusulas do contrato conferidas nesta guia, por resultado. */
  ruleCheckCounts?: ContractRuleCheckCounts;
};

export type ContractIntelligenceReport = {
  version: "contract_intelligence_v1";
  sessionId?: string;
  guideType: TissGuideType;
  enrichedAt: string;
  engineVersion: string;
  context: ContractResolutionContext;
  appliedRules: ContractRule[];
  findings: EnrichedAuditFinding[];
  summary: ContractIntelligenceSummary;
  /** Resultado de cada cláusula aprovada do contrato da operadora (ausente em relatórios antigos). */
  ruleChecks?: ContractRuleCheckResult[];
  /** Conjunto de regras usado — se mudar, a guia precisa ser reauditada. */
  ruleSetFingerprint?: string;
  operatorAnsCode?: string | null;
};

export type ContractIntelligenceSummaryMeta = {
  status: "pending" | "completed" | "failed";
  enrichedCount?: number;
  appliedRulesCount?: number;
  totalEstimatedFinancialImpactCents?: number;
  averageDenialRisk?: number;
  operatorResolved?: boolean;
  contractResolved?: boolean;
  storagePath?: string;
  enrichmentDurationMs?: number;
  ruleCheckCounts?: ContractRuleCheckCounts;
  ruleSetFingerprint?: string;
  operatorAnsCode?: string | null;
  error?: string;
};
