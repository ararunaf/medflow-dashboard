/**
 * Server-only binder — hidrata o TISSCatalogStore compartilhado com dados reais
 * de TUSS/CID-10 vindos do Supabase (TISS-02-DATA).
 *
 * Usa service role. Não é Port. Não altera Enterprise Runtime nem TISSCatalogPort.
 * Arquivo sob `src/lib/server/` — bloqueado no client via importProtection.
 *
 * Escopo: TUSS + CID-10 (fontes públicas ANS/DATASUS). CBHPM fica fora até a
 * cooperativa definir a fonte licenciada (é propriedade da AMB, não é pública).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "@/lib/server/supabase-admin";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import {
  applyRealCid10Codes,
  applyRealTissProcedures,
  markEnterpriseTissCatalogHydrated,
  type RealCid10Row,
  type RealTissProcedureRow,
} from "@/lib/enterprise/tiss-catalog/store";

type TussProcedureRow = {
  tuss_code: string;
  name: string;
  group_code: string | null;
  category: string | null;
  requires_authorization: boolean;
};

type Cid10Row = {
  cid_code: string;
  description: string;
  chapter: string | null;
};

/**
 * O PostgREST devolve no máximo `max_rows` (1000) linhas por leitura: sem
 * paginar, o catálogo ficava só com os 1000 primeiros códigos e todo CID/TUSS
 * depois deles (ex.: Z34.0, 40304361) saía como "não encontrado no catálogo".
 * Lê em páginas ordenadas pela PK até a página vir incompleta.
 */
export const CATALOG_PAGE_SIZE = 1000;

export async function fetchAllActiveRows<T>(
  client: SupabaseClient,
  table: string,
  columns: string,
  orderBy: string,
  pageSize: number = CATALOG_PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq("status", "active")
      .order(orderBy, { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) {
      throw new Error(`TISS-02-DATA: falha ao ler ${table} (${error.message}).`);
    }
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function fetchTussProcedures(client: SupabaseClient): Promise<RealTissProcedureRow[]> {
  const data = await fetchAllActiveRows<TussProcedureRow>(
    client,
    "tiss_tuss_procedures",
    "tuss_code, name, group_code, category, requires_authorization",
    "tuss_code",
  );
  return data.map((row) => ({
    code: row.tuss_code,
    name: row.name,
    groupCode: row.group_code ?? undefined,
    category: row.category ?? undefined,
    requiresAuthorization: row.requires_authorization,
  }));
}

async function fetchCid10Codes(client: SupabaseClient): Promise<RealCid10Row[]> {
  const data = await fetchAllActiveRows<Cid10Row>(
    client,
    "tiss_cid10_codes",
    "cid_code, description, chapter",
    "cid_code",
  );
  return data.map((row) => ({
    code: row.cid_code,
    description: row.description,
    chapter: row.chapter ?? undefined,
  }));
}

type CatalogLoadResult = { proceduresLoaded: number; cid10CodesLoaded: number } | null;

/** Intervalo da recarga automática: CID/TUSS alterados no banco entram sem redeploy. */
export const CATALOG_REFRESH_TTL_MS = 10 * 60 * 1000;
/** Depois de uma recarga que falhou, espera isto antes de tentar de novo. */
export const CATALOG_RETRY_AFTER_MS = 60 * 1000;

/**
 * Cache com recarga em segundo plano (stale-while-revalidate):
 * - 1ª chamada: espera a carga (sem catálogo a auditoria daria falso "não encontrado");
 *   se falhar, lança e a próxima chamada tenta de novo.
 * - depois: devolve o último resultado na hora; passado o TTL, dispara UMA
 *   recarga em segundo plano. Se a recarga falhar, mantém o catálogo atual e
 *   tenta de novo após CATALOG_RETRY_AFTER_MS.
 * Exportado para teste (relógio e carga injetáveis).
 */
export function createCatalogRefresher(options: {
  load: () => Promise<CatalogLoadResult>;
  ttlMs?: number;
  retryAfterMs?: number;
  now?: () => number;
  onRefreshError?: (error: unknown) => void;
}): () => Promise<CatalogLoadResult> {
  const ttlMs = options.ttlMs ?? CATALOG_REFRESH_TTL_MS;
  const retryAfterMs = options.retryAfterMs ?? CATALOG_RETRY_AFTER_MS;
  const now = options.now ?? Date.now;
  let initial: Promise<CatalogLoadResult> | null = null;
  let current: CatalogLoadResult = null;
  let loaded = false;
  let nextRefreshAt = 0;
  let refreshing = false;

  return () => {
    if (!loaded) {
      if (!initial) {
        initial = options
          .load()
          .then((result) => {
            current = result;
            loaded = true;
            nextRefreshAt = now() + ttlMs;
            return result;
          })
          .catch((error) => {
            initial = null;
            throw error;
          });
      }
      return initial;
    }
    if (!refreshing && now() >= nextRefreshAt) {
      refreshing = true;
      void options
        .load()
        .then((result) => {
          current = result;
          nextRefreshAt = now() + ttlMs;
        })
        .catch((error) => {
          nextRefreshAt = now() + retryAfterMs;
          options.onRefreshError?.(error);
        })
        .finally(() => {
          refreshing = false;
        });
    }
    return Promise.resolve(current);
  };
}

async function loadCatalogFromSupabase(): Promise<CatalogLoadResult> {
  const cfg = getSupabasePublicConfig();
  const admin = getAdminSupabase() as SupabaseClient | null;
  if (!cfg || !admin) return null;

  const [procedures, cid10Codes] = await Promise.all([
    fetchTussProcedures(admin),
    fetchCid10Codes(admin),
  ]);

  const proceduresLoaded = applyRealTissProcedures(procedures);
  const cid10CodesLoaded = applyRealCid10Codes(cid10Codes);
  // hydratedAt novo → o snapshot da captura é reconstruído (tiss-knowledge-gateway).
  markEnterpriseTissCatalogHydrated({
    proceduresLoaded,
    cid10CodesLoaded,
    hydratedAt: new Date().toISOString(),
    source: "supabase:tiss_tuss_procedures+tiss_cid10_codes",
  });

  return { proceduresLoaded, cid10CodesLoaded };
}

const refreshCatalog = createCatalogRefresher({
  load: loadCatalogFromSupabase,
  onRefreshError: (error) =>
    console.error("[tiss-catalog] recarga automática falhou — mantido o catálogo atual.", error),
});

/**
 * Hidrata o store compartilhado a partir do Supabase e o recarrega sozinho a
 * cada CATALOG_REFRESH_TTL_MS (10 min). Chamadas concorrentes reutilizam a
 * mesma carga. Retorna `null` (sem lançar) se o Supabase não estiver
 * configurado — nesse caso o store fica no seed mínimo de sempre.
 *
 * Limite: código removido/inativado no banco continua no store até o próximo
 * cold start (a recarga só acrescenta/atualiza).
 */
export function bindServerTissCatalogStore(): Promise<CatalogLoadResult> {
  return refreshCatalog();
}
