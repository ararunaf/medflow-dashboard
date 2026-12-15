#!/usr/bin/env -S npx tsx
/**
 * SCP-INT-01 — emite o token da API /api/v1 para um tenant (SysClinicallPro).
 *
 * Grava só o hash SHA-256 em integration_api_tokens e imprime o token UMA
 * vez — ele vai para organization_integration_secrets no SysClinicallPro
 * (nunca para o git). Requer VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
 * (.env.local ou ambiente).
 *
 * Uso:
 *   npx tsx scripts/integrations/issue-scp-token.ts \
 *     --tenant-id <tenants.id> \
 *     --acting-profile-id <profiles.id do gestor do tenant> \
 *     --external-org-id <organizations.id no SysClinicallPro> \
 *     --name "SysClinicallPro COOPEGO-CE"
 *   --revoke-previous   revoga os tokens ativos anteriores do mesmo tenant
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  const path = join(root, ".env.local");
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !env[m[1]!]) env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return env;
}

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? (process.argv[i + 1] ?? null) : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main(): Promise<void> {
  const tenantId = arg("tenant-id");
  const actingProfileId = arg("acting-profile-id");
  const externalOrgId = arg("external-org-id");
  const name = arg("name") ?? "SysClinicallPro";
  if (!tenantId || !UUID_RE.test(tenantId) || !actingProfileId || !UUID_RE.test(actingProfileId)) {
    console.error("Informe --tenant-id e --acting-profile-id (UUIDs).");
    process.exit(1);
  }
  const env = loadEnv();
  const url = env.VITE_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórias.");
    process.exit(1);
  }
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: profile, error: pErr } = await db
    .from("profiles")
    .select("id, role, tenant_id")
    .eq("id", actingProfileId)
    .maybeSingle();
  if (pErr || !profile) throw new Error(`Perfil ${actingProfileId} não encontrado.`);
  if (
    (profile as { tenant_id?: string }).tenant_id &&
    (profile as { tenant_id: string }).tenant_id !== tenantId
  ) {
    throw new Error("O perfil não pertence a este tenant.");
  }

  if (process.argv.includes("--revoke-previous")) {
    await db
      .from("integration_api_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("tenant_id", tenantId)
      .is("revoked_at", null);
  }

  const token = `mfk_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(token, "utf8").digest("hex");
  const { error } = await db.from("integration_api_tokens").insert({
    tenant_id: tenantId,
    name,
    source_system: "sysclinicallpro",
    external_organization_id: externalOrgId,
    token_hash: hash,
    acting_profile_id: actingProfileId,
  });
  if (error) throw error;

  console.log("Token emitido (guarde agora — não será mostrado de novo):");
  console.log(token);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
