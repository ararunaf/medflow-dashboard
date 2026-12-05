/**
 * Mapeia contract_rule_versions (F2-S3 — regra aprovada por humano) para o
 * shape ContractRule/ContractRegistryVersion que o motor de auditoria já
 * consome. Lógica pura — sem Supabase — para poder ser testada diretamente;
 * a leitura real fica em src/lib/server/contract-rules-backend.ts (server-only).
 */
import type { ContractRegistryVersion, ContractRule } from "../types/contract-rule";
import {
  deriveContractRuleCheck,
  fieldsMentionedIn,
  sanitizeContractRuleCheck,
} from "../engine/contract-rule-check-spec";

export { fieldsMentionedIn };

/** Mesma normalização usada em ContractKnowledgeRegistryStore.getRulesForOperator(). */
export function normalizeOperatorCode(operator: string): string {
  return operator.replace(/\D/g, "").padStart(6, "0").slice(-6);
}

export type ApprovedContractRuleVersionRow = {
  rule_id: string;
  tenant_id: string;
  operator_code: string;
  contract_label: string;
  category: string;
  description: string;
  justification: string;
  citation_heading: string | null;
  citation_excerpt: string;
  guide_type: string;
  procedure_type: string;
  severity: string;
  approved_at: string;
  /** Verificação aprovada junto com a regra (null = regra anterior à verificação estruturada). */
  check_spec?: unknown;
};

/**
 * Regras aprovadas via revisão humana entram no MESMO registro vivo que as
 * regras curadas manualmente em tiss_contract_rules — só que com prioridade
 * mais baixa e sem legalReference inventada: a extração via LLM não
 * identifica RN/Lei da ANS, só a cláusula literal do contrato
 * (businessReference).
 */
export const AI_APPROVED_RULE_PRIORITY = 50;

/** Campos fixos por categoria — a cláusula dessas categorias sempre recai sobre o mesmo campo. */
const FIXED_FIELDS_BY_CATEGORY: Record<string, string[]> = {
  pre_autorizacao: ["authorization_password"],
  prazo: ["attendance_date"],
  preco: ["procedure_code", "total_value"],
  cobertura: ["procedure_code"],
};

/**
 * Campos de auditoria (AuditFinding.field) sobre os quais a regra aprovada
 * incide — associação campo a campo, nunca por categoria inteira. Lê a
 * citação literal e a descrição aprovada. Regra sem campo identificável
 * fica sem auditFields: aparece em appliedRules, mas não enriquece finding.
 */
export function resolveApprovedRuleAuditFields(
  category: string,
  description: string,
  citationExcerpt: string,
): string[] {
  const fixed = FIXED_FIELDS_BY_CATEGORY[category];
  if (fixed) return [...fixed];
  if (category !== "campo_obrigatorio") return [];
  return fieldsMentionedIn(`${citationExcerpt} , ${description}`);
}

export function rowToApprovedRule(row: ApprovedContractRuleVersionRow): ContractRule {
  const auditFields = resolveApprovedRuleAuditFields(
    row.category,
    row.description,
    row.citation_excerpt,
  );
  const check =
    row.check_spec && typeof row.check_spec === "object"
      ? sanitizeContractRuleCheck(row.check_spec, row.citation_excerpt)
      : deriveContractRuleCheck(row.category, row.description, row.citation_excerpt);
  return {
    origin: "ai_approved",
    citationExcerpt: row.citation_excerpt,
    check,
    ...(auditFields.length ? { auditFields } : {}),
    ruleId: row.rule_id,
    operator: normalizeOperatorCode(row.operator_code),
    contract: row.contract_label,
    guideType: row.guide_type as ContractRule["guideType"],
    procedureType: row.procedure_type,
    priority: AI_APPROVED_RULE_PRIORITY,
    description: row.description,
    justification: row.justification,
    legalReference:
      "Extração automática do contrato — sem referência legal (RN/Lei ANS) identificada.",
    businessReference: row.citation_heading
      ? `${row.contract_label} — ${row.citation_heading}`
      : row.contract_label,
    severity: row.severity as ContractRule["severity"],
  };
}

export function groupApprovedIntoVersions(
  rows: readonly ApprovedContractRuleVersionRow[],
): ContractRegistryVersion[] {
  const groups = new Map<string, { meta: ApprovedContractRuleVersionRow; rules: ContractRule[] }>();
  for (const row of rows) {
    const key = `${row.tenant_id}::${row.operator_code}::${row.contract_label}`;
    const group = groups.get(key);
    if (group) {
      group.rules.push(rowToApprovedRule(row));
    } else {
      groups.set(key, { meta: row, rules: [rowToApprovedRule(row)] });
    }
  }
  return Array.from(groups.values()).map(({ meta, rules }) => ({
    version: `ai-approved-${meta.contract_label}`,
    effectiveFrom: meta.approved_at.slice(0, 10),
    tenantId: meta.tenant_id,
    operator: normalizeOperatorCode(meta.operator_code),
    contract: meta.contract_label,
    rules,
  }));
}
