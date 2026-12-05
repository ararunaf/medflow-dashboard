/**
 * Server-only binder — hidrata o registro de regras contratuais por operadora
 * com dados reais do Supabase (MEDICFLOW-CONTRACT-INTELLIGENCE-01-DATA).
 *
 * Usa service role. Não é Port. Não altera o motor de auditoria/contrato.
 * Arquivo sob `src/lib/server/` — bloqueado no client via importProtection.
 *
 * Sem isto (ou sem Supabase configurado), o registro segue com o seed
 * hardcoded em default-contract-rules.ts — mesmo comportamento de hoje.
 *
 * F2-S4: além de tiss_contract_rules (curadoria manual), também hidrata a
 * partir de contract_rule_versions — regras propostas pelo Contract
 * Knowledge Agent (F2-S2) e aprovadas por humano no portão de revisão
 * (F2-S3). É assim que uma regra aprovada passa a valer de verdade na
 * auditoria de guias reais — fecha o loop PDF → chunks → proposta → revisão
 * → regra viva. Relida a cada minuto (e na hora, após uma aprovação nesta
 * instância), sem precisar de novo deploy.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "@/lib/server/supabase-admin";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import {
  getDefaultContractRegistry,
  setContractRulesRefresher,
} from "@/lib/capture/contract/registry/contract-knowledge-registry";
import {
  groupApprovedIntoVersions,
  type ApprovedContractRuleVersionRow,
} from "@/lib/capture/contract/registry/approved-contract-rule-mapper";
import type {
  ContractRegistryVersion,
  ContractRule,
} from "@/lib/capture/contract/types/contract-rule";

type ContractRuleRow = {
  rule_id: string;
  registry_version: string;
  effective_from: string;
  effective_to: string | null;
  tenant_id: string | null;
  operator: string;
  contract: string;
  guide_type: string;
  procedure_type: string;
  priority: number;
  description: string;
  justification: string;
  legal_reference: string;
  business_reference: string;
  severity: string;
  audit_rule_ids: string[] | null;
  audit_fields: string[] | null;
  audit_categories: string[] | null;
  estimated_financial_impact_cents: number | null;
  base_denial_risk: number | null;
};

function rowToRule(row: ContractRuleRow): ContractRule {
  return {
    ruleId: row.rule_id,
    operator: row.operator,
    contract: row.contract,
    guideType: row.guide_type as ContractRule["guideType"],
    procedureType: row.procedure_type,
    priority: row.priority,
    description: row.description,
    justification: row.justification,
    legalReference: row.legal_reference,
    businessReference: row.business_reference,
    severity: row.severity as ContractRule["severity"],
    auditRuleIds: row.audit_rule_ids ?? undefined,
    auditFields: row.audit_fields ?? undefined,
    auditCategories: row.audit_categories ?? undefined,
    estimatedFinancialImpactCents: row.estimated_financial_impact_cents ?? undefined,
    baseDenialRisk: row.base_denial_risk ?? undefined,
  };
}

function groupIntoVersions(rows: readonly ContractRuleRow[]): ContractRegistryVersion[] {
  const groups = new Map<string, { meta: ContractRuleRow; rules: ContractRule[] }>();
  for (const row of rows) {
    const key = `${row.operator}::${row.contract}::${row.registry_version}::${row.tenant_id ?? ""}`;
    const group = groups.get(key);
    if (group) {
      group.rules.push(rowToRule(row));
    } else {
      groups.set(key, { meta: row, rules: [rowToRule(row)] });
    }
  }
  return Array.from(groups.values()).map(({ meta, rules }) => ({
    version: meta.registry_version,
    effectiveFrom: meta.effective_from,
    effectiveTo: meta.effective_to ?? undefined,
    tenantId: meta.tenant_id ?? undefined,
    operator: meta.operator,
    contract: meta.contract,
    rules,
  }));
}

/** Releitura periódica: uma regra aprovada vale em até 1 min em todas as instâncias. */
export const CONTRACT_RULES_REFRESH_MS = 60_000;

type HydrateResult = { versionsLoaded: number; rulesLoaded: number } | null;

let lastLoadedAt = 0;
let lastResult: HydrateResult = null;
let inflight: Promise<HydrateResult> | null = null;

async function loadContractRules(): Promise<HydrateResult> {
  const cfg = getSupabasePublicConfig();
  const admin = getAdminSupabase() as SupabaseClient | null;
  if (!cfg || !admin) return null;

  const { data, error } = await admin
    .from("tiss_contract_rules")
    .select(
      "rule_id, registry_version, effective_from, effective_to, tenant_id, operator, contract, guide_type, procedure_type, priority, description, justification, legal_reference, business_reference, severity, audit_rule_ids, audit_fields, audit_categories, estimated_financial_impact_cents, base_denial_risk",
    )
    .eq("status", "active");
  if (error) {
    throw new Error(`CONTRACT-DATA: falha ao ler tiss_contract_rules (${error.message}).`);
  }
  const rows = (data ?? []) as ContractRuleRow[];

  // "*": inclui check_spec quando a coluna existir, sem quebrar antes da migration.
  const approved = await admin.from("contract_rule_versions").select("*");
  if (approved.error) {
    throw new Error(
      `CONTRACT-DATA: falha ao ler contract_rule_versions (${approved.error.message}).`,
    );
  }
  const approvedRows = (approved.data ?? []) as Array<
    ApprovedContractRuleVersionRow & { proposal_id?: string | null }
  >;

  // A verificação aprovada junto com a regra fica na proposta de origem
  // (contract_rule_proposals.metadata.check) — a versão aponta para ela.
  const proposalIds = [
    ...new Set(approvedRows.map((r) => r.proposal_id).filter((id): id is string => !!id)),
  ];
  const checkByProposal = new Map<string, unknown>();
  for (let i = 0; i < proposalIds.length; i += 200) {
    const { data: proposals, error: proposalsErr } = await admin
      .from("contract_rule_proposals")
      .select("id, metadata")
      .in("id", proposalIds.slice(i, i + 200));
    if (proposalsErr) {
      throw new Error(`CONTRACT-DATA: falha ao ler verificações (${proposalsErr.message}).`);
    }
    for (const p of proposals ?? []) {
      const check = (p.metadata as Record<string, unknown> | null)?.check;
      if (check && typeof check === "object") checkByProposal.set(p.id, check);
    }
  }
  for (const row of approvedRows) {
    if (row.check_spec == null && row.proposal_id) {
      row.check_spec = checkByProposal.get(row.proposal_id) ?? null;
    }
  }

  const versions = [...groupIntoVersions(rows), ...groupApprovedIntoVersions(approvedRows)];
  getDefaultContractRegistry().replaceExternalVersions(versions);
  return { versionsLoaded: versions.length, rulesLoaded: rows.length + approvedRows.length };
}

/**
 * Relê as regras do Supabase se a última leitura passou de 1 min (ou se
 * `force`). Idempotente e sem leituras paralelas. Retorna `null` (sem
 * lançar) se o Supabase não estiver configurado.
 */
export function refreshServerContractRules(
  options: { force?: boolean } = {},
): Promise<HydrateResult> {
  const fresh = lastLoadedAt > 0 && Date.now() - lastLoadedAt < CONTRACT_RULES_REFRESH_MS;
  if (fresh && !options.force) return Promise.resolve(lastResult);
  if (!inflight) {
    inflight = loadContractRules()
      .then((result) => {
        lastLoadedAt = Date.now();
        lastResult = result;
        return result;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Boot do servidor: registra a releitura no motor contratual e faz a primeira carga. */
export function bindServerContractRulesStore(): Promise<HydrateResult> {
  setContractRulesRefresher(refreshServerContractRules);
  return refreshServerContractRules();
}
