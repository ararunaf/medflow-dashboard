-- Fecha duas lacunas rastreadas no roadmap desde 03/09/2026.
--
-- 1) RLS de `hospitals` e `professionals` era FOR ALL para qualquer membro
--    do tenant (policy original de 20250512000000_init_enterprise.sql):
--    um profissional comum conseguia, direto pela API do Supabase com o
--    próprio token, criar/editar/apagar hospitais e cadastros de colegas
--    (CRM, especialidade, grupo de trabalho). O app nunca fez isso pela
--    tela — só gestor escreve nessas tabelas (work-groups.ts) — mas o
--    banco deixava. Passa a valer o mesmo padrão de professional_hospitals
--    e work_groups: leitura para o tenant, escrita só para gestor
--    (super_admin, tenant_admin, coordinator via is_operational_manager()).
--    service_role (worker, seeds, scripts) ignora RLS e não é afetado.
--
-- 2) `ON DELETE SET NULL` em FK COMPOSTA sem lista de colunas zera TODAS as
--    colunas da FK, inclusive `tenant_id` (NOT NULL). Resultado: apagar o
--    registro pai com filhos vinculados falha com "null value in column
--    tenant_id". Mesmo bug corrigido para work_groups em
--    20260903150000_fix_work_group_fk_set_null.sql; aqui corrigimos as 6
--    FKs restantes com o padrão (Postgres 15+: SET NULL (coluna)).
--    Cada FK só é recriada se existir — nada é criado onde não havia.

-- ---------------------------------------------------------------------------
-- 1) RLS de menor privilégio em hospitals / professionals
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS hospitals_tenant_isolation ON public.hospitals;
DROP POLICY IF EXISTS hospitals_select_tenant ON public.hospitals;
DROP POLICY IF EXISTS hospitals_write_manager ON public.hospitals;

CREATE POLICY hospitals_select_tenant
  ON public.hospitals FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT public.current_tenant_ids()));

CREATE POLICY hospitals_write_manager
  ON public.hospitals FOR ALL TO authenticated
  USING (tenant_id IN (SELECT public.current_tenant_ids()) AND public.is_operational_manager())
  WITH CHECK (tenant_id IN (SELECT public.current_tenant_ids()) AND public.is_operational_manager());

DROP POLICY IF EXISTS professionals_tenant_isolation ON public.professionals;
DROP POLICY IF EXISTS professionals_select_tenant ON public.professionals;
DROP POLICY IF EXISTS professionals_write_manager ON public.professionals;

CREATE POLICY professionals_select_tenant
  ON public.professionals FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT public.current_tenant_ids()));

CREATE POLICY professionals_write_manager
  ON public.professionals FOR ALL TO authenticated
  USING (tenant_id IN (SELECT public.current_tenant_ids()) AND public.is_operational_manager())
  WITH CHECK (tenant_id IN (SELECT public.current_tenant_ids()) AND public.is_operational_manager());

-- ---------------------------------------------------------------------------
-- 2) FKs compostas: SET NULL só na coluna de referência, nunca em tenant_id
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT *
    FROM (VALUES
      ('tiss_guides',          'tiss_guides_tenant_contract_fk',      'insurance_contract_id', 'insurance_contracts'),
      ('tiss_guides',          'tiss_guides_tenant_batch_fk',         'batch_id',              'tiss_batches'),
      ('tiss_guides',          'tiss_guides_tenant_hospital_fk',      'hospital_id',           'hospitals'),
      ('medical_production',   'medical_production_tenant_batch_fk',  'batch_id',              'tiss_batches'),
      ('capture_fields',       'capture_fields_page_fk',              'page_id',               'capture_pages'),
      ('capture_corrections',  'capture_corrections_field_fk',        'field_id',              'capture_fields')
    ) AS t(child_table, constraint_name, ref_column, parent_table)
  LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_class r ON r.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
      WHERE n.nspname = 'public'
        AND r.relname = fk.child_table
        AND c.conname = fk.constraint_name
    ) THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', fk.child_table, fk.constraint_name);
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (tenant_id, %I) '
        'REFERENCES public.%I (tenant_id, id) ON DELETE SET NULL (%I)',
        fk.child_table, fk.constraint_name, fk.ref_column, fk.parent_table, fk.ref_column
      );
    END IF;
  END LOOP;
END
$$;
