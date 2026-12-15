-- SCP-INT-01 — API /v1 para o SysClinicallPro (contrato docs/integrations/MEDICFLOW_CONTRACT.md do SCP).
--
-- 1. integration_api_tokens: token por tenant (só o hash SHA-256 fica no banco).
--    Sem policies: só o service role (rotas /api/v1/*) lê/escreve.
-- 2. capture_pipeline_jobs.mode aceita 'structured' (guia que já chega com os
--    campos preenchidos: pula OCR/parser e vai direto à auditoria).
-- 3. Idempotência do envio: uma sessão api_ingest por (tenant, correlation_id).

CREATE TABLE IF NOT EXISTS public.integration_api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  source_system text NOT NULL DEFAULT 'sysclinicallpro',
  external_organization_id text,
  token_hash text NOT NULL,
  -- Perfil (gestor do tenant) em nome de quem as sessões de captura são criadas.
  acting_profile_id uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT integration_api_tokens_hash_chk CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT integration_api_tokens_source_chk CHECK (source_system IN ('sysclinicallpro'))
);

CREATE UNIQUE INDEX IF NOT EXISTS integration_api_tokens_hash_uidx
  ON public.integration_api_tokens (token_hash);
CREATE INDEX IF NOT EXISTS integration_api_tokens_tenant_idx
  ON public.integration_api_tokens (tenant_id);

ALTER TABLE public.integration_api_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_api_tokens FROM anon, authenticated;

ALTER TABLE public.capture_pipeline_jobs
  DROP CONSTRAINT IF EXISTS capture_pipeline_jobs_mode_chk;
ALTER TABLE public.capture_pipeline_jobs
  ADD CONSTRAINT capture_pipeline_jobs_mode_chk CHECK (mode IN ('full', 'retry-upload', 'structured'));

CREATE UNIQUE INDEX IF NOT EXISTS capture_sessions_api_ingest_correlation_uidx
  ON public.capture_sessions (tenant_id, correlation_id)
  WHERE channel = 'api_ingest' AND correlation_id IS NOT NULL AND deleted_at IS NULL;
