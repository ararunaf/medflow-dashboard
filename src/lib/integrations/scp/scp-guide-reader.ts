/**
 * SCP-INT-01 — leitura das guias enviadas pelo SysClinicallPro (sessões
 * api_ingest do tenant) com parecer de auditoria e situação de faturamento.
 */
import type { JsonObject } from "@/lib/database.types";
import type { ServiceCtx } from "@/lib/services/operations/types";
import { loadAuditReport } from "@/lib/capture/audit/infrastructure/audit-storage";
import { loadFieldAuditReport } from "@/lib/capture/audit/infrastructure/field-audit-storage";
import { loadContractIntelligenceReport } from "@/lib/capture/contract/infrastructure/contract-intelligence-storage";
import { presentScpGuide, type PresenterInput } from "./scp-guide-presenter";

type SessionRow = { id: string; status: string; created_at: string; metadata: JsonObject };

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

async function billingFor(
  ctx: ServiceCtx,
  sessionId: string,
): Promise<Pick<PresenterInput, "tissGuide" | "batch">> {
  const { data: guide } = await ctx.client
    .from("tiss_guides")
    .select("id, guide_number, status, total_value, batch_id")
    .eq("tenant_id", ctx.tenantId)
    .eq("capture_session_id", sessionId)
    .maybeSingle();
  if (!guide) return { tissGuide: null, batch: null };
  const g = guide as NonNullable<PresenterInput["tissGuide"]>;
  if (!g.batch_id) return { tissGuide: g, batch: null };
  const { data: batch } = await ctx.client
    .from("tiss_batches")
    .select("id, batch_number, status, generated_at")
    .eq("tenant_id", ctx.tenantId)
    .eq("id", g.batch_id)
    .maybeSingle();
  return { tissGuide: g, batch: (batch as PresenterInput["batch"]) ?? null };
}

export async function readScpGuide(ctx: ServiceCtx, sessionId: string): Promise<JsonObject | null> {
  const { data, error } = await ctx.client
    .from("capture_sessions")
    .select("id, status, created_at, metadata")
    .eq("tenant_id", ctx.tenantId)
    .eq("id", sessionId)
    .eq("channel", "api_ingest")
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const session = data as SessionRow;

  const [audit, contract, fieldAudit, billing] = await Promise.all([
    safe(loadAuditReport(ctx, sessionId)),
    safe(loadContractIntelligenceReport(ctx, sessionId)),
    safe(loadFieldAuditReport(ctx, sessionId)),
    billingFor(ctx, sessionId),
  ]);

  return presentScpGuide({ session, audit, contract, fieldAudit, ...billing });
}

export type ScpGuideListFilter = {
  professionalCrm?: string | null;
  status?: string | null;
  from?: string | null;
  to?: string | null;
};

/** Lista resumida (sem relatórios completos): status + nota da auditoria. */
export async function listScpGuides(
  ctx: ServiceCtx,
  filter: ScpGuideListFilter,
): Promise<JsonObject[]> {
  let q = ctx.client
    .from("capture_sessions")
    .select("id, status, created_at, metadata")
    .eq("tenant_id", ctx.tenantId)
    .eq("channel", "api_ingest")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(200);
  if (filter.from) q = q.gte("created_at", `${filter.from}T00:00:00Z`);
  if (filter.to) q = q.lte("created_at", `${filter.to}T23:59:59Z`);
  if (filter.professionalCrm) {
    q = q.eq("metadata->integration->professional->>crm", filter.professionalCrm);
  }
  const { data, error } = await q;
  if (error) throw error;

  const out: JsonObject[] = [];
  for (const s of (data ?? []) as SessionRow[]) {
    const billing = await billingFor(ctx, s.id);
    const presented = presentScpGuide({
      session: s,
      audit: null,
      contract: null,
      fieldAudit: null,
      ...billing,
    });
    const preview = (s.metadata.auditPreview ?? null) as JsonObject | null;
    presented.audit = preview
      ? {
          score: preview.score ?? null,
          approved: preview.approved ?? null,
          blocking: preview.blocking ?? null,
          counts: {
            critical: preview.criticalCount ?? 0,
            high: preview.highCount ?? 0,
            medium: preview.mediumCount ?? 0,
          },
        }
      : null;
    if (filter.status && presented.status !== filter.status) continue;
    out.push(presented);
  }
  return out;
}
