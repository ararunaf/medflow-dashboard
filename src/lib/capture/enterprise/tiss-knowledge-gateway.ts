/**
 * Capture TISS Knowledge Gateway — TISS-CONV-01 / EPC-24A.
 *
 * Fluxo oficial exclusivo:
 *   Capture → resolveCaptureEnterpriseRuntime() [= getEnterpriseRuntime()]
 *     → TISSRuntimePort → TISSCatalogPort → RulePackEnginePort → Base Rule Packs
 *
 * Elimina dual-path: sem TUSS_CATALOG paralelo, sem store direto,
 * sem if/switch de operadora/versão/tenant.
 */
import { BASE_PROCEDURE_AUTHORIZATION_PACK_CODE } from "@/lib/enterprise/rule-pack-engine";
import { getEnterpriseTissCatalogHydrationSummary } from "@/lib/enterprise/tiss-catalog/store";
import { resolveCaptureEnterpriseRuntime } from "./resolve-enterprise-runtime";

export type CaptureTissKnowledgeSnapshot = {
  procedureCodes: ReadonlySet<string>;
  authorizationRequiredCodes: ReadonlySet<string>;
  guideTypeCodes: ReadonlySet<string>;
  diagnosisCodes: ReadonlySet<string>;
  versionCode: string;
  versionLabel: string;
  hydratedAt: string;
  source: {
    viaEnterpriseRuntime: true;
    viaTISSRuntimePort: true;
    viaTISSCatalogPort: true;
    viaRulePackEnginePort: true;
  };
};

const DEFAULT_VERSION_CODE = "tiss-4.01.00";

let snapshot: CaptureTissKnowledgeSnapshot | null = null;
/**
 * Carga do catálogo (TUSS oficial do Supabase) vista quando o snapshot foi
 * montado. O catálogo real hidrata em segundo plano no boot; um snapshot
 * montado antes disso tem só o seed (~12 códigos) e acusaria "TUSS não
 * encontrado" para quase tudo — então é refeito quando a carga real chega.
 */
let snapshotCatalogHydratedAt: string | null = null;

function currentCatalogHydratedAt(): string | null {
  return getEnterpriseTissCatalogHydrationSummary()?.hydratedAt ?? null;
}
let hydratePromise: Promise<CaptureTissKnowledgeSnapshot> | null = null;
let hydratePromiseCatalogAt: string | null = null;

function normalizeTussCode(code: string): string {
  return code.replace(/\D/g, "").padStart(8, "0");
}

function buildAuthCodesFromPackFindings(
  findings: ReadonlyArray<{
    matched?: boolean;
    attributes?: Readonly<Record<string, string | number | boolean | null>>;
    catalogCodesResolved?: readonly string[];
  }>,
): Set<string> {
  const codes = new Set<string>();
  for (const finding of findings) {
    if (!finding.matched) continue;
    if (finding.attributes?.requiresAuthorization !== true) continue;
    for (const code of finding.catalogCodesResolved ?? []) {
      if (/^\d+$/.test(code)) {
        codes.add(normalizeTussCode(code));
      }
    }
  }
  return codes;
}

async function hydrateFromEnterprise(): Promise<CaptureTissKnowledgeSnapshot> {
  const runtime = resolveCaptureEnterpriseRuntime();
  const tissRuntime = runtime.getTISSRuntimePort();
  const catalog = runtime.getTISSCatalogPort();
  const rulePackEngine = runtime.getRulePackEnginePort();

  // Aquecimento da cadeia oficial (Runtime → TISS Runtime → Ports).
  const runtimeHealth = await tissRuntime.health();
  if (!runtimeHealth.ok) {
    throw new Error(
      `TISS-CONV-01: TISSRuntimePort unhealthy — Capture não pode carregar conhecimento TISS (${runtimeHealth.message ?? "unknown"}).`,
    );
  }

  const [proceduresResult, guideTypesResult, versionResult, authPackResult, diagnosisResult] =
    await Promise.all([
      catalog.listProcedureTypes({ tag: "tuss-procedure", status: "active" }),
      catalog.listGuideTypes({ status: "active" }),
      catalog.getVersion({ code: DEFAULT_VERSION_CODE }),
      rulePackEngine.executePack({ code: BASE_PROCEDURE_AUTHORIZATION_PACK_CODE }),
      catalog.listVocabulary({ category: "diagnostico", status: "active" }),
    ]);

  if (!proceduresResult.ok) {
    throw new Error(
      `TISS-CONV-01: TISSCatalogPort.listProcedureTypes falhou (${proceduresResult.message ?? proceduresResult.code}).`,
    );
  }
  if (!guideTypesResult.ok) {
    throw new Error(
      `TISS-CONV-01: TISSCatalogPort.listGuideTypes falhou (${guideTypesResult.message ?? guideTypesResult.code}).`,
    );
  }
  if (!authPackResult.ok) {
    throw new Error(
      `TISS-CONV-01: RulePackEnginePort.executePack falhou (${authPackResult.message ?? authPackResult.code}).`,
    );
  }
  if (!diagnosisResult.ok) {
    throw new Error(
      `TISS-02-DATA: TISSCatalogPort.listVocabulary(diagnostico) falhou (${diagnosisResult.message ?? diagnosisResult.code}).`,
    );
  }

  const procedureCodes = new Set<string>();
  for (const entry of proceduresResult.entries ?? []) {
    if (/^\d+$/.test(entry.code)) {
      procedureCodes.add(normalizeTussCode(entry.code));
    }
  }

  const guideTypeCodes = new Set<string>();
  for (const entry of guideTypesResult.entries ?? []) {
    guideTypeCodes.add(entry.code);
  }

  const diagnosisCodes = new Set<string>();
  for (const entry of diagnosisResult.entries ?? []) {
    diagnosisCodes.add(entry.code.toUpperCase());
  }

  const versionCode = versionResult.entry?.code ?? DEFAULT_VERSION_CODE;
  const versionLabel =
    versionResult.entry?.versionLabel ??
    versionResult.entry?.name?.replace(/^TISS\s+/i, "") ??
    "4.01.00";

  const authorizationRequiredCodes = buildAuthCodesFromPackFindings(
    authPackResult.result?.findings ?? [],
  );

  // Fallback estrutural: atributos do Catalog (ainda via Port), se o pack não marcar.
  if (authorizationRequiredCodes.size === 0) {
    for (const entry of proceduresResult.entries ?? []) {
      if (entry.customAttributes?.requiresAuthorization === true && /^\d+$/.test(entry.code)) {
        authorizationRequiredCodes.add(normalizeTussCode(entry.code));
      }
    }
  }

  const next: CaptureTissKnowledgeSnapshot = {
    procedureCodes,
    authorizationRequiredCodes,
    guideTypeCodes,
    diagnosisCodes,
    versionCode,
    versionLabel: versionLabel.startsWith("TISS") ? versionLabel : `TISS ${versionLabel}`,
    hydratedAt: new Date().toISOString(),
    source: {
      viaEnterpriseRuntime: true,
      viaTISSRuntimePort: true,
      viaTISSCatalogPort: true,
      viaRulePackEnginePort: true,
    },
  };

  snapshot = next;
  snapshotCatalogHydratedAt = currentCatalogHydratedAt();
  return next;
}

/**
 * Hidrata o snapshot de conhecimento TISS exclusivamente via Enterprise Foundation.
 * Idempotente e seguro para chamadas concorrentes.
 */
export async function hydrateCaptureTissKnowledgeFromEnterprise(): Promise<CaptureTissKnowledgeSnapshot> {
  const catalogAt = currentCatalogHydratedAt();
  if (snapshot && snapshotCatalogHydratedAt === catalogAt) return snapshot;
  // Promise em voo de uma carga anterior do catálogo não serve: refaz.
  if (!hydratePromise || hydratePromiseCatalogAt !== catalogAt) {
    hydratePromiseCatalogAt = catalogAt;
    hydratePromise = hydrateFromEnterprise().catch((error) => {
      hydratePromise = null;
      throw error;
    });
  }
  return hydratePromise;
}

/** Garante hidratação — alias semântico para serviços Capture. */
export async function ensureCaptureTissKnowledge(): Promise<CaptureTissKnowledgeSnapshot> {
  return hydrateCaptureTissKnowledgeFromEnterprise();
}

export function isCaptureTissKnowledgeReady(): boolean {
  return snapshot != null;
}

export function getCaptureTissKnowledgeSnapshot(): CaptureTissKnowledgeSnapshot {
  if (!snapshot) {
    throw new Error(
      "TISS-CONV-01: conhecimento TISS não hidratado. Chame ensureCaptureTissKnowledge() antes do uso síncrono.",
    );
  }
  return snapshot;
}

/** Testes — limpa snapshot (ex.: após resetEnterpriseRuntimeForTests). */
export function resetCaptureTissKnowledgeForTests(): void {
  snapshot = null;
  snapshotCatalogHydratedAt = null;
  hydratePromiseCatalogAt = null;
  hydratePromise = null;
}

export function isTussInCatalogFromEnterprise(code: string): boolean {
  const normalized = normalizeTussCode(code);
  return getCaptureTissKnowledgeSnapshot().procedureCodes.has(normalized);
}

export function tussRequiresAuthorizationFromEnterprise(code: string): boolean {
  const normalized = normalizeTussCode(code);
  return getCaptureTissKnowledgeSnapshot().authorizationRequiredCodes.has(normalized);
}

/**
 * `code` já normalizado no formato normalizeCid (ex.: "J06.9").
 *
 * Se a tabela CID-10 ainda não foi hidratada (Supabase não configurado, ou
 * boot ainda em andamento — ver bindServerTissCatalogStore), retorna `true`
 * (não afirma "fora do catálogo" sem ter a tabela de referência carregada).
 * Evita transformar ausência de dado em falso positivo em massa.
 */
export function isCidInCatalogFromEnterprise(code: string): boolean {
  const snapshot = getCaptureTissKnowledgeSnapshot();
  if (snapshot.diagnosisCodes.size === 0) return true;
  return snapshot.diagnosisCodes.has(code.toUpperCase());
}

export function getEnterpriseTissVersionLabel(): string {
  return getCaptureTissKnowledgeSnapshot().versionLabel;
}

export function isCatalogGuideTypeKnown(catalogGuideTypeCode: string): boolean {
  return getCaptureTissKnowledgeSnapshot().guideTypeCodes.has(catalogGuideTypeCode);
}

/** Converte guide type do produto (`guia_consulta`) para código canônico (`guia-consulta`). */
export function toCatalogGuideTypeCode(captureGuideType: string): string {
  return captureGuideType.replace(/_/g, "-");
}

/** Converte código canônico (`guia-consulta`) para guide type do produto (`guia_consulta`). */
export function toCaptureGuideTypeCode(catalogGuideTypeCode: string): string {
  return catalogGuideTypeCode.replace(/-/g, "_");
}
