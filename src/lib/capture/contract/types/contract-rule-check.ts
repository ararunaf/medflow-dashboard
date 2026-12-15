/**
 * Verificação executável de uma cláusula de contrato.
 *
 * A IA, ao estudar o contrato, devolve para cada regra COMO a auditoria pode
 * conferi-la na guia; o revisor aprova a regra junto com essa verificação.
 * Tudo o que não cabe numa verificação automática vira "manual": a guia só
 * recebe o selo OK depois que uma pessoa confirmar aquela cláusula nela.
 */
import type { TissGuideType } from "../../parser/types/tiss-guide-type";

export const CONTRACT_RULE_CHECK_KINDS = [
  "required_fields",
  "submission_deadline",
  "requires_authorization",
  "excluded_procedures",
  "max_procedure_value",
  "manual",
] as const;

export type ContractRuleCheckKind = (typeof CONTRACT_RULE_CHECK_KINDS)[number];

type CheckScope = {
  /** Tipos de guia a que a cláusula se aplica; ausente = todas. */
  guideTypes?: Exclude<TissGuideType, "unknown">[];
  /** Parte da cláusula que a máquina não confere (ex.: assinaturas) — exige confirmação humana. */
  humanCheckNote?: string;
};

export type ContractRuleCheck = CheckScope &
  (
    | { kind: "required_fields"; fields: string[] }
    | { kind: "submission_deadline"; days: number; businessDays: boolean }
    /** procedureCodes vazio = qualquer procedimento da guia exige senha. */
    | { kind: "requires_authorization"; procedureCodes: string[] }
    | { kind: "excluded_procedures"; procedureCodes: string[] }
    | { kind: "max_procedure_value"; procedureCode: string; maxValue: number }
    | { kind: "manual" }
  );

export const CONTRACT_RULE_CHECK_OUTCOMES = [
  "conforme",
  "nao_conforme",
  "verificacao_humana",
  "nao_aplicavel",
] as const;

export type ContractRuleCheckOutcome = (typeof CONTRACT_RULE_CHECK_OUTCOMES)[number];

/** Resultado da verificação de UMA cláusula numa guia — persistido no relatório contratual. */
export type ContractRuleCheckResult = {
  ruleId: string;
  description: string;
  clause: string;
  citationExcerpt: string;
  checkKind: ContractRuleCheckKind;
  outcome: ContractRuleCheckOutcome;
  /** Explicação curta do que foi conferido (ou do que falta conferir). */
  detail: string;
  /** Achado gerado quando não conforme (mesma chave ruleId:field usada pelo portão de aprovação). */
  findingKey?: string;
  field?: string;
  /** Cláusula do contrato padrão (modelo), não do contrato real da operadora. */
  standardTemplate?: boolean;
};
