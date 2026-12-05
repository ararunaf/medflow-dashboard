/**
 * ContractIntelligenceEngine — orquestra resolução + enriquecimento de findings.
 * MEDICFLOW-CONTRACT-INTELLIGENCE-01
 */
import type { AuditFinding } from "../../audit/types/audit-finding";
import type { StructuredGuide } from "../../parser/types/structured-guide";
import {
  ContractKnowledgeEngine,
  CONTRACT_ENGINE_VERSION,
  getDefaultContractKnowledgeEngine,
  type ContractKnowledgeEngineOptions,
} from "./contract-knowledge-engine";
import {
  computeAverageDenialRisk,
  computeTotalFinancialImpact,
  countEnriched,
  enrichFindings,
} from "./finding-enricher";
import type { ContractIntelligenceReport } from "../types/contract-intelligence-report";
import { evaluateContractRuleChecks } from "./contract-field-checks";
import { getDefaultContractRegistry } from "../registry/contract-knowledge-registry";
import {
  CONTRACT_RULE_CHECK_OUTCOMES,
  type ContractRuleCheckResult,
} from "../types/contract-rule-check";
import type { ContractRuleCheckCounts } from "../types/contract-intelligence-report";

export function countRuleChecks(
  results: readonly ContractRuleCheckResult[],
): ContractRuleCheckCounts {
  const counts = Object.fromEntries(
    CONTRACT_RULE_CHECK_OUTCOMES.map((o) => [o, 0]),
  ) as ContractRuleCheckCounts;
  for (const r of results) counts[r.outcome] += 1;
  return counts;
}

export type ContractIntelligenceOptions = ContractKnowledgeEngineOptions & {
  sessionId?: string;
};

export type ContractIntelligenceResult = {
  report: ContractIntelligenceReport;
};

export class ContractIntelligenceEngine {
  private readonly knowledgeEngine: ContractKnowledgeEngine;

  constructor(knowledgeEngine?: ContractKnowledgeEngine) {
    this.knowledgeEngine = knowledgeEngine ?? getDefaultContractKnowledgeEngine();
  }

  enrich(
    guide: StructuredGuide,
    findings: AuditFinding[],
    options: ContractIntelligenceOptions = {},
  ): ContractIntelligenceResult {
    const context = this.knowledgeEngine.buildContext(guide, options);
    // Achados das cláusulas aprovadas que a auditoria genérica não cobre
    // (prazo, campo obrigatório específico da operadora) — campo a campo.
    const { findings: contractFindings, results: ruleChecks } = evaluateContractRuleChecks(
      guide,
      context.applicableRules,
      findings,
    );
    const ruleSetFingerprint = getDefaultContractRegistry().getApprovedRuleSetFingerprint(
      context.operator.ansCode,
      options.tenantId,
    );
    const enrichedFindings = enrichFindings([...findings, ...contractFindings], context);

    const report: ContractIntelligenceReport = {
      version: "contract_intelligence_v1",
      sessionId: options.sessionId,
      guideType: guide.guideType,
      enrichedAt: new Date().toISOString(),
      engineVersion: CONTRACT_ENGINE_VERSION,
      context,
      appliedRules: context.applicableRules,
      findings: enrichedFindings,
      ruleChecks,
      ruleSetFingerprint,
      operatorAnsCode: context.operator.ansCode,
      summary: {
        totalFindings: findings.length + contractFindings.length,
        contractFindingsCount: contractFindings.length,
        enrichedCount: countEnriched(enrichedFindings),
        appliedRulesCount: context.applicableRules.length,
        totalEstimatedFinancialImpactCents: computeTotalFinancialImpact(enrichedFindings),
        averageDenialRisk: computeAverageDenialRisk(enrichedFindings),
        operatorResolved: context.operator.resolved,
        contractResolved: context.contract.resolved,
        ruleCheckCounts: countRuleChecks(ruleChecks),
      },
    };

    return { report };
  }
}

let defaultEngine: ContractIntelligenceEngine | null = null;

export function getDefaultContractIntelligenceEngine(): ContractIntelligenceEngine {
  if (!defaultEngine) defaultEngine = new ContractIntelligenceEngine();
  return defaultEngine;
}

export function enrichAuditFindings(
  guide: StructuredGuide,
  findings: AuditFinding[],
  options?: ContractIntelligenceOptions,
): ContractIntelligenceResult {
  return getDefaultContractIntelligenceEngine().enrich(guide, findings, options);
}
