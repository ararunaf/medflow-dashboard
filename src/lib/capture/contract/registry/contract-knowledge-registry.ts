/**
 * ContractKnowledgeRegistry — registro versionado de regras contratuais.
 * MEDICFLOW-CONTRACT-INTELLIGENCE-01
 */
import type {
  ContractKnowledgeRegistry,
  ContractRegistryVersion,
  ContractRule,
} from "../types/contract-rule";
import { DEFAULT_CONTRACT_REGISTRY, DEFAULT_CONTRACT_RULES } from "./default-contract-rules";

export class ContractKnowledgeRegistryStore {
  private registry: ContractKnowledgeRegistry;

  constructor(registry: ContractKnowledgeRegistry = DEFAULT_CONTRACT_REGISTRY) {
    this.registry = registry;
  }

  getRegistry(): ContractKnowledgeRegistry {
    return this.registry;
  }

  getAllRules(): ContractRule[] {
    return [...DEFAULT_CONTRACT_RULES];
  }

  getRulesForOperator(operatorAns: string | null, tenantId?: string): ContractRule[] {
    if (!operatorAns) {
      return this.getGenericRules();
    }

    const normalized = operatorAns.replace(/\D/g, "").padStart(6, "0").slice(-6);
    const now = new Date();

    const activeVersions = this.registry.versions.filter((v) => {
      if (v.operator !== normalized && v.operator !== "*") return false;
      if (tenantId && v.tenantId && v.tenantId !== tenantId) return false;
      const from = new Date(v.effectiveFrom);
      if (from > now) return false;
      if (v.effectiveTo) {
        const to = new Date(v.effectiveTo);
        if (to < now) return false;
      }
      return true;
    });

    if (activeVersions.length === 0) {
      return this.getGenericRules();
    }

    const rules: ContractRule[] = [];
    for (const version of activeVersions) {
      rules.push(...version.rules);
    }

    return rules.length > 0 ? rules : this.getGenericRules();
  }

  getGenericRules(): ContractRule[] {
    return DEFAULT_CONTRACT_RULES.filter((r) => r.operator === "*");
  }

  getActiveContractVersion(operatorAns: string, tenantId?: string): ContractRegistryVersion | null {
    const normalized = operatorAns.replace(/\D/g, "").padStart(6, "0").slice(-6);
    const now = new Date();

    const versions = this.registry.versions
      .filter((v) => {
        if (v.operator !== normalized) return false;
        if (tenantId && v.tenantId && v.tenantId !== tenantId) return false;
        const from = new Date(v.effectiveFrom);
        if (from > now) return false;
        if (v.effectiveTo) {
          const to = new Date(v.effectiveTo);
          if (to < now) return false;
        }
        return true;
      })
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));

    return versions[0] ?? null;
  }

  registerTenantVersion(version: ContractRegistryVersion): void {
    this.registry = {
      ...this.registry,
      updatedAt: new Date().toISOString(),
      versions: [...this.registry.versions, version],
    };
  }

  /**
   * Impressão digital das regras de contrato aprovadas (ai_approved) que
   * valem para a operadora no tenant. Muda quando uma regra é aprovada,
   * editada ou sai — é assim que uma guia auditada com o conjunto antigo
   * aparece como "reauditar" em vez de manter um OK velho.
   */
  getApprovedRuleSetFingerprint(operatorAns: string | null, tenantId?: string): string {
    if (!operatorAns) return "none";
    const rules = this.getRulesForOperator(operatorAns, tenantId).filter(
      (r) => r.origin === "ai_approved",
    );
    return fingerprintContractRules(rules);
  }

  /**
   * Troca de uma vez todas as versões vindas da fonte externa (Supabase):
   * as carregadas antes e que não vieram agora SAEM do registro — uma
   * releitura periódica reflete aprovações novas sem reiniciar o servidor.
   */
  replaceExternalVersions(versions: readonly ContractRegistryVersion[]): void {
    const key = (v: ContractRegistryVersion) =>
      `${v.operator}::${v.contract}::${v.version}::${v.tenantId ?? ""}`;
    const previous = this.externalKeys;
    const kept = this.registry.versions.filter((v) => !previous.has(key(v)));
    this.externalKeys = new Set(versions.map(key));
    this.registry = {
      ...this.registry,
      updatedAt: new Date().toISOString(),
      versions: [...kept, ...versions],
    };
  }

  private externalKeys = new Set<string>();

  /**
   * Substitui (upsert por operator+contract+version) as versões carregadas de
   * uma fonte externa (ex.: Supabase, ver src/lib/server/contract-rules-backend.ts).
   * Idempotente — chamar de novo com os mesmos dados não duplica versões.
   * Versões registradas via registerTenantVersion() (override de tenant) não
   * são afetadas — só as que colidem na chave (operator, contract, version).
   */
  loadVersions(versions: readonly ContractRegistryVersion[]): void {
    const key = (v: ContractRegistryVersion) => `${v.operator}::${v.contract}::${v.version}`;
    const incoming = new Map(versions.map((v) => [key(v), v]));
    const kept = this.registry.versions.filter((v) => !incoming.has(key(v)));
    this.registry = {
      ...this.registry,
      updatedAt: new Date().toISOString(),
      versions: [...kept, ...versions],
    };
  }
}

/** FNV-1a 32 bits — estável entre servidores, suficiente para detectar mudança. */
export function fingerprintContractRules(rules: readonly ContractRule[]): string {
  if (rules.length === 0) return "none";
  const canonical = rules
    .map((r) => `${r.ruleId}|${r.description}|${JSON.stringify(r.check ?? null)}|${r.guideType}`)
    .sort()
    .join("\n");
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${rules.length}-${hash.toString(16).padStart(8, "0")}`;
}

type ContractRulesRefresher = (options?: { force?: boolean }) => Promise<unknown>;
let rulesRefresher: ContractRulesRefresher | null = null;

/**
 * O servidor registra aqui quem relê as regras do Supabase
 * (src/lib/server/contract-rules-backend.ts). O motor contratual chama
 * refreshContractRules() antes de auditar — sem importar código de servidor.
 */
export function setContractRulesRefresher(fn: ContractRulesRefresher | null): void {
  rulesRefresher = fn;
}

export async function refreshContractRules(options?: { force?: boolean }): Promise<void> {
  if (!rulesRefresher) return;
  await rulesRefresher(options);
}

let defaultStore: ContractKnowledgeRegistryStore | null = null;

export function getDefaultContractRegistry(): ContractKnowledgeRegistryStore {
  if (!defaultStore) defaultStore = new ContractKnowledgeRegistryStore();
  return defaultStore;
}

export {
  DEFAULT_CONTRACT_REGISTRY,
  DEFAULT_CONTRACT_RULES,
  CONTRACT_RULE_COUNT,
} from "./default-contract-rules";
