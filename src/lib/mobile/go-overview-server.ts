/**
 * MedicFlow Go — server function do painel de faturamento no celular.
 * Somente leitura; mesma RBAC do faturamento (tiss:read) e mesmo tenant.
 *
 * Toda a leitura fica DENTRO do handler (nada exportado além da server fn):
 * assim o bundle do cliente não arrasta os serviços TISS — o barrel deles
 * inclui o validador XSD em WASM, que não compila para o navegador.
 */
import { createServerFn } from "@tanstack/react-start";
import { assertCan } from "@/lib/auth/rbac";
import { mapPostgresError } from "@/lib/domain/operations/errors";
import { runQuery, type QueryResult } from "@/lib/server/fn-helpers";
import { listTissBatches } from "@/lib/services/tiss/batch-service";
import { listTissDenials } from "@/lib/services/tiss/denial-service";
import { listTissGuides } from "@/lib/services/tiss/guide-service";
import { listInsuranceProviders } from "@/lib/services/tiss/insurance-service";
import { listTissReturns } from "@/lib/services/tiss/return-processing-service";
import { buildGoOverview, type GoOverview } from "./go-overview";

export const getGoOverviewFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<QueryResult<GoOverview>> =>
    runQuery(async (ctx) => {
      assertCan(ctx.role, "tiss:read");
      const exportsQuery = ctx.client
        .from("tiss_batch_exports")
        .select("batch_id, created_at, byte_length, checksum_sha256")
        .eq("tenant_id", ctx.tenantId)
        .order("created_at", { ascending: false })
        .limit(500)
        .then(({ data, error }) => {
          if (error) throw mapPostgresError(error);
          return data ?? [];
        });
      const [guides, batches, exports, returns, denials, providers] = await Promise.all([
        listTissGuides(ctx),
        listTissBatches(ctx),
        exportsQuery,
        listTissReturns(ctx),
        listTissDenials(ctx),
        listInsuranceProviders(ctx),
      ]);
      return buildGoOverview({ guides, batches, exports, returns, denials, providers });
    }),
);
