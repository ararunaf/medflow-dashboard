/**
 * SCP-INT-01 — autenticação da API /api/v1 (SysClinicallPro → MedicFlow).
 *
 * Não usa sessão/cookie: o SysClinicallPro (edge medicflow-proxy) manda
 *   Authorization: Bearer <token do tenant>
 *   X-MedicFlow-Tenant: <tenants.id>
 * O token é guardado só como hash SHA-256 em integration_api_tokens.
 * Um token que não pertence ao tenant informado é recusado (401).
 *
 * As operações rodam com o cliente service role, escopadas ao tenant do
 * token e em nome do `acting_profile_id` (gestor do tenant) — o mesmo
 * padrão do worker do pipeline (buildJobServiceCtx).
 */
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getAdminSupabase } from "@/lib/server/supabase-admin";
import type { ServiceCtx } from "@/lib/services/operations/types";

export type ScpApiAuth = {
  ctx: ServiceCtx;
  tokenId: string;
  tenantId: string;
  tenantName: string | null;
  externalOrganizationId: string | null;
};

export type ScpApiAuthFailure = { status: 401 | 500; error: string; code: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hashApiToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Gera um token novo (mostrado uma única vez) e o hash a gravar. */
export function generateApiToken(): { token: string; hash: string } {
  const token = `mfk_${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashApiToken(token) };
}

export function scpApiError(status: number, error: string, code: string): Response {
  return Response.json({ error, code }, { status });
}

export async function authenticateScpRequest(
  request: Request,
  clientOverride?: SupabaseClient<Database> | null,
): Promise<ScpApiAuth | ScpApiAuthFailure> {
  const client = clientOverride === undefined ? getAdminSupabase() : clientOverride;
  if (!client) {
    return {
      status: 500,
      error: "SUPABASE_SERVICE_ROLE_KEY não configurada.",
      code: "server_misconfigured",
    };
  }

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.match(/^Bearer\s+(\S{20,200})$/i)?.[1];
  const tenantHeader = request.headers.get("x-medicflow-tenant")?.trim() ?? "";
  if (!token || !UUID_RE.test(tenantHeader)) {
    return { status: 401, error: "Credenciais ausentes ou inválidas.", code: "unauthenticated" };
  }

  // Tabela nova (migration 20261215120000) — ainda fora dos tipos gerados.
  const { data: row, error } = await (client as unknown as SupabaseClient)
    .from("integration_api_tokens")
    .select("id, tenant_id, acting_profile_id, external_organization_id, revoked_at")
    .eq("token_hash", hashApiToken(token))
    .maybeSingle();
  if (error) return { status: 500, error: "Falha ao validar credenciais.", code: "internal_error" };

  const tokenRow = row as {
    id: string;
    tenant_id: string;
    acting_profile_id: string;
    external_organization_id: string | null;
    revoked_at: string | null;
  } | null;
  if (!tokenRow || tokenRow.revoked_at || tokenRow.tenant_id !== tenantHeader) {
    return { status: 401, error: "Token inválido para este tenant.", code: "unauthenticated" };
  }

  const { data: profile } = await client
    .from("profiles")
    .select("id, role")
    .eq("id", tokenRow.acting_profile_id)
    .maybeSingle();
  if (!profile) {
    return {
      status: 500,
      error: "Perfil da integração não encontrado.",
      code: "server_misconfigured",
    };
  }

  const { data: tenant } = await client
    .from("tenants")
    .select("id, name")
    .eq("id", tokenRow.tenant_id)
    .maybeSingle();

  // last_used_at: best-effort, nunca bloqueia a requisição.
  void (client as unknown as SupabaseClient)
    .from("integration_api_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", tokenRow.id)
    .then(
      () => undefined,
      () => undefined,
    );

  return {
    ctx: {
      client,
      tenantId: tokenRow.tenant_id,
      role: profile.role,
      userId: profile.id,
      actorProfileId: profile.id,
      professionalId: null,
    },
    tokenId: tokenRow.id,
    tenantId: tokenRow.tenant_id,
    tenantName: (tenant as { name?: string } | null)?.name ?? null,
    externalOrganizationId: tokenRow.external_organization_id,
  };
}

export function isAuthFailure(a: ScpApiAuth | ScpApiAuthFailure): a is ScpApiAuthFailure {
  return "status" in a;
}
