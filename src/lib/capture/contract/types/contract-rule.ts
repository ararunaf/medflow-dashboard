/**
 * Modelo ContractRule — Motor de Inteligência Contratual.
 * MEDICFLOW-CONTRACT-INTELLIGENCE-01
 */
import type { TissGuideType } from "../../parser/types/tiss-guide-type";
import type { AuditSeverity } from "../../audit/types/audit-rule";
import type { ContractRuleCheck } from "./contract-rule-check";

export type ContractRule = {
  ruleId: string;
  operator: string;
  contract: string;
  guideType: TissGuideType | "*";
  procedureType: string | "*";
  priority: number;
  description: string;
  justification: string;
  legalReference: string;
  businessReference: string;
  severity: AuditSeverity;
  /** Regras de auditoria preventiva associadas (ex.: OPR-001, PRC-001) */
  auditRuleIds?: string[];
  /** Campos de auditoria associados */
  auditFields?: string[];
  /** Categorias de auditoria associadas */
  auditCategories?: string[];
  /** Impacto financeiro estimado em centavos (opcional) */
  estimatedFinancialImpactCents?: number;
  /** Risco base de glosa 0–100 */
  baseDenialRisk?: number;
  /**
   * Origem da regra. "ai_approved" = proposta do Contract Knowledge Agent
   * aprovada por humano (contract_rule_versions); "standard_template" = contrato
   * padrão (modelo) usado enquanto a operadora não tem contrato real cadastrado;
   * ausente = curadoria manual.
   */
  origin?: "ai_approved" | "standard_template";
  /** Trecho literal da cláusula (só regras ai_approved) — base das verificações por campo. */
  citationExcerpt?: string;
  /** Como a auditoria confere esta cláusula na guia (só regras ai_approved). */
  check?: ContractRuleCheck;
};

export type ContractRegistryVersion = {
  version: string;
  effectiveFrom: string;
  effectiveTo?: string;
  tenantId?: string;
  operator: string;
  contract: string;
  rules: ContractRule[];
};

export type ContractKnowledgeRegistry = {
  registryVersion: string;
  updatedAt: string;
  versions: ContractRegistryVersion[];
};
