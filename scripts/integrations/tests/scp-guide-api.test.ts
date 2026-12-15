#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-explicit-any -- dublês de teste do cliente Supabase */
/**
 * Testes — SCP-INT-01 (API /api/v1 para o SysClinicallPro).
 * Roda o motor REAL de auditoria preventiva sobre guias montadas a partir
 * do formato do SysClinicallPro.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseScpGuideSubmission,
  type ScpGuideSubmission,
} from "../../../src/lib/integrations/scp/scp-guide-submission.ts";
import { buildStructuredGuideFromScp } from "../../../src/lib/integrations/scp/structured-guide-builder.ts";
import {
  deriveScpStatus,
  presentScpGuide,
} from "../../../src/lib/integrations/scp/scp-guide-presenter.ts";
import {
  authenticateScpRequest,
  hashApiToken,
  generateApiToken,
  isAuthFailure,
} from "../../../src/lib/integrations/scp/scp-api-auth.ts";
import { isAllowedAttachmentUrl } from "../../../src/lib/integrations/scp/scp-guide-ingest-service.ts";
import { PreventiveAuditEngine } from "../../../src/lib/capture/audit/index.ts";
import { ContractIntelligenceEngine } from "../../../src/lib/capture/contract/engine/contract-intelligence-engine.ts";
import { ContractKnowledgeEngine } from "../../../src/lib/capture/contract/engine/contract-knowledge-engine.ts";
import { ContractKnowledgeRegistryStore } from "../../../src/lib/capture/contract/registry/contract-knowledge-registry.ts";
import { STANDARD_CONTRACT_ID } from "../../../src/lib/capture/contract/registry/default-contract-rules.ts";
import { evaluateGuideConformity } from "../../../src/lib/capture/review/conformity.ts";
import {
  ensureCaptureTissKnowledge,
  isTussInCatalogFromEnterprise,
  resetCaptureTissKnowledgeForTests,
} from "../../../src/lib/capture/enterprise/tiss-knowledge-gateway.ts";
import {
  applyRealTissProcedures,
  markEnterpriseTissCatalogHydrated,
} from "../../../src/lib/enterprise/tiss-catalog/store/enterprise-tiss-catalog-store.ts";

const CONSULTA = {
  guide_type: "consulta",
  attendance_date: "2026-12-09",
  insurance: { ans_code: "326305", name: "Unimed Fortaleza" },
  patient: {
    name: "Joana Pereira Lima",
    card_number: "0 027 412345678 001",
    cns: "898001234567891",
    cpf: null,
  },
  professional: {
    crm: "8821",
    crm_uf: "ce",
    name: "Paulo Mendes",
    specialty: "Ginecologia",
    cbo: "225250",
  },
  procedures: [
    {
      tuss_code: "10101012",
      quantity: 1,
      description: "Consulta em consultório",
      table: "22",
      unit_value: 210,
    },
  ],
  attachments: [],
  external_ref: "scp-guide-1",
  notes: null,
  submitted_by: { user_id: "u1", source: "sysclinicallpro" },
  tiss: {
    guide_number_provider: "000456789",
    guide_number_operator: "554433221",
    authorization_password: "A7731",
    consultation_type: "1",
    cid: "Z34.0",
    contracted: { name: "Clínica Exemplo", cnpj: "11.222.333/0001-81", cnes: "1234567" },
  },
};

function parsed(body: unknown): ScpGuideSubmission {
  const r = parseScpGuideSubmission(body);
  assert.equal(r.ok, true, r.ok ? "" : r.error);
  return (r as { value: ScpGuideSubmission }).value;
}

describe("validação do envio", () => {
  it("aceita guia completa e normaliza tipos", () => {
    const s = parsed(CONSULTA);
    assert.equal(s.professional.crm_uf, "CE");
    assert.equal(s.procedures[0]!.unit_value, 210);
    assert.equal(s.tiss?.guide_number_operator, "554433221");
  });
  it("recusa sem procedimentos nem anexo, tipo inválido e data inválida", () => {
    assert.equal(parseScpGuideSubmission({ ...CONSULTA, procedures: [] }).ok, false);
    assert.equal(parseScpGuideSubmission({ ...CONSULTA, guide_type: "odonto" }).ok, false);
    assert.equal(parseScpGuideSubmission({ ...CONSULTA, attendance_date: "09/12/2026" }).ok, false);
  });
  it("sem CRM → professional_not_found (422)", () => {
    const r = parseScpGuideSubmission({ ...CONSULTA, professional: { name: "X" } });
    assert.equal(r.ok, false);
    assert.equal((r as { code: string }).code, "professional_not_found");
  });
  it("anexo só https", () => {
    const s = parsed({
      ...CONSULTA,
      procedures: [],
      attachments: [
        { file_name: "g.jpg", url: "http://x/y" },
        { file_name: "g.jpg", url: "https://abc.supabase.co/storage/v1/object/sign/b/p?token=1" },
      ],
    });
    assert.equal(s.attachments.length, 1);
  });
});

describe("guia estruturada a partir do SCP", () => {
  const guide = buildStructuredGuideFromScp(parsed(CONSULTA), { sessionId: "s1" });

  it("mesmo tipo e campos do template da guia de consulta", () => {
    assert.equal(guide.guideType, "guia_consulta");
    assert.equal(guide.classification.method, "structured_ingest");
    assert.equal(guide.fields.operator_ans_code!.value, "326305");
    assert.equal(guide.fields.beneficiary_card_number!.value, "0027412345678001");
    assert.equal(guide.fields.beneficiary_cns!.status, "found");
    assert.equal(guide.fields.executing_crm!.value, "CE-008821");
    assert.equal(guide.fields.attendance_date!.value, "2026-12-09");
    assert.equal(guide.fields.procedure_code!.value, "10101012");
    assert.equal(guide.fields.total_value!.value, "210.00");
    assert.equal(guide.fields.guide_number!.value, "000456789");
  });
  it("procedimentos viram linhas com código, data e valor", () => {
    assert.equal(guide.procedures.length, 1);
    assert.equal(guide.procedures[0]!.fields.procedure_code!.value, "10101012");
    assert.equal(guide.procedures[0]!.fields.execution_date!.value, "2026-12-09");
    assert.equal(guide.procedures[0]!.fields.total_value!.value, "210.00");
  });
  it("não inventa: campo não enviado fica missing", () => {
    const g = buildStructuredGuideFromScp(
      parsed({ ...CONSULTA, tiss: null, patient: { name: "Joana Pereira Lima" } }),
    );
    assert.equal(g.fields.beneficiary_card_number!.status, "missing");
    assert.equal(g.fields.authorization_password?.status ?? "missing", "missing");
    assert.equal(g.fields.provider_cnpj!.status, "missing");
  });
  it("valor em formato inválido fica partial com o bruto", () => {
    const g = buildStructuredGuideFromScp(
      parsed({ ...CONSULTA, insurance: { ans_code: "32630", name: "X" } }),
    );
    assert.equal(g.fields.operator_ans_code!.status, "partial");
    assert.equal(g.fields.operator_ans_code!.value, "32630");
  });
  it("SP/SADT usa o template SADT e o solicitante só se enviado", () => {
    const g = buildStructuredGuideFromScp(parsed({ ...CONSULTA, guide_type: "sadt" }));
    assert.equal(g.guideType, "guia_sadt");
    assert.equal(g.fields.requesting_crm!.status, "missing");
    const g2 = buildStructuredGuideFromScp(
      parsed({
        ...CONSULTA,
        guide_type: "sadt",
        tiss: { ...CONSULTA.tiss, requesting: { name: "Ana Souza", crm: "1234", crm_uf: "CE" } },
      }),
    );
    assert.equal(g2.fields.requesting_crm!.value, "CE-001234");
  });
});

describe("auditoria real (motor preventivo do MedicFlow)", () => {
  const engine = new PreventiveAuditEngine();

  it("guia completa: sem achado bloqueante", async () => {
    const { report } = await engine.auditAsync(buildStructuredGuideFromScp(parsed(CONSULTA)));
    assert.equal(
      report.score.blocking,
      false,
      JSON.stringify(report.findings.filter((f) => f.blocking).map((f) => f.ruleId)),
    );
  });

  it("guia com falhas: aponta os campos certos", async () => {
    const bad = parsed({
      ...CONSULTA,
      patient: { name: "Joana Pereira Lima", card_number: null, cns: "123" },
      insurance: { ans_code: "32630", name: "Unimed Fortaleza" },
      procedures: [
        { tuss_code: "", quantity: 1 },
        { tuss_code: "1010101299", quantity: 1 },
      ],
    });
    const { report } = await engine.auditAsync(buildStructuredGuideFromScp(bad));
    const fields = new Set(report.findings.map((f) => f.field));
    assert.ok(report.findings.length > 0);
    assert.ok(fields.has("beneficiary_card_number"), [...fields].join(","));
    assert.ok(fields.has("operator_ans_code"), [...fields].join(","));
    const good = (await engine.auditAsync(buildStructuredGuideFromScp(parsed(CONSULTA)))).report;
    assert.ok(report.score.overall < good.score.overall);
  });
});

describe("situação devolvida ao SCP", () => {
  const base = { id: "s1", status: "PARSING", created_at: "2026-12-15T10:00:00Z" };
  const st = (metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    deriveScpStatus({
      session: { ...base, metadata } as never,
      audit: null,
      contract: null,
      fieldAudit: null,
      tissGuide: null,
      batch: null,
      ...extra,
    });

  it("fila → auditoria → contrato → revisão", () => {
    assert.equal(st({}).status, "received");
    assert.equal(st({ parser: { status: "completed" } }).stage, "audit");
    assert.equal(
      st({ parser: { status: "completed" }, audit: { status: "completed" } }).stage,
      "contract",
    );
    assert.equal(
      st({ audit: { status: "completed" }, contractIntelligence: { status: "completed" } }).status,
      "pending_review",
    );
  });
  it("decisão da cooperativa e faturamento", () => {
    assert.equal(
      st({ review: { approvalStatus: "aguardando_correcoes" } }).status,
      "needs_correction",
    );
    assert.equal(st({ review: { approvalStatus: "reprovada" } }).status, "denied");
    assert.equal(st({ review: { approvalStatus: "aprovada" } }).status, "approved");
    const guide = { id: "g", guide_number: 7, status: "draft", total_value: 210, batch_id: "b" };
    assert.equal(
      st(
        {},
        {
          tissGuide: guide,
          batch: { id: "b", batch_number: "L1", status: "open", generated_at: null },
        },
      ).stage,
      "batch",
    );
    const exported = st(
      {},
      {
        tissGuide: guide,
        batch: { id: "b", batch_number: "L1", status: "exported", generated_at: "x" },
      },
    );
    assert.deepEqual([exported.status, exported.stage], ["billed", "exported"]);
  });
  it("falha no pipeline aparece como failed", () => {
    assert.equal(st({ capturePhase: "failed" }).status, "failed");
  });
  it("objeto do contrato com achados e cláusulas", async () => {
    const g = buildStructuredGuideFromScp(
      parsed({ ...CONSULTA, patient: { name: "Joana Pereira Lima" } }),
    );
    const { report } = await new PreventiveAuditEngine().auditAsync(g);
    const out: any = presentScpGuide({
      session: {
        ...base,
        metadata: {
          integration: {
            guideType: "consulta",
            attendanceDate: "2026-12-09",
            externalRef: "scp-guide-1",
            insurance: { name: "Unimed", ans_code: "326305" },
            professional: { name: "Paulo", crm: "8821" },
          },
          audit: { status: "completed" },
        },
      } as never,
      audit: report,
      contract: null,
      fieldAudit: null,
      tissGuide: null,
      batch: null,
    }) as Record<string, any>;
    assert.equal(out.guide_type, "consulta");
    assert.equal(out.external_ref, "scp-guide-1");
    assert.ok(
      out.audit.findings.some(
        (f: any) => f.field === "beneficiary_card_number" && f.source === "auditoria",
      ),
    );
    assert.equal(out.billing, null);
  });
});

describe("autenticação da API", () => {
  const { token, hash } = generateApiToken();
  const TENANT = "11111111-2222-3333-4444-555555555555";

  function fakeClient(row: Record<string, unknown> | null) {
    const chain = (result: unknown) => {
      const c: any = {
        select: () => c,
        eq: () => c,
        is: () => c,
        update: () => c,
        maybeSingle: async () => result,
        then: (ok: any) => Promise.resolve({ data: null, error: null }).then(ok),
      };
      return c;
    };
    return {
      from: (table: string) => {
        if (table === "integration_api_tokens") return chain({ data: row, error: null });
        if (table === "profiles") return chain({ data: { id: "p1", role: "admin" }, error: null });
        return chain({ data: { id: TENANT, name: "COOPEGO-CE" }, error: null });
      },
    } as any;
  }
  const req = (headers: Record<string, string>) =>
    new Request("https://x/api/v1/health", { headers });

  it("hash estável e token com prefixo", () => {
    assert.match(token, /^mfk_/);
    assert.equal(hashApiToken(token), hash);
  });
  it("aceita token do tenant certo", async () => {
    const row = {
      id: "t1",
      tenant_id: TENANT,
      acting_profile_id: "p1",
      external_organization_id: "org",
      revoked_at: null,
    };
    const a = await authenticateScpRequest(
      req({ authorization: `Bearer ${token}`, "x-medicflow-tenant": TENANT }),
      fakeClient(row),
    );
    assert.equal(isAuthFailure(a), false);
    assert.equal((a as any).ctx.tenantId, TENANT);
    assert.equal((a as any).tenantName, "COOPEGO-CE");
  });
  it("recusa token de outro tenant, revogado ou ausente", async () => {
    const other = {
      id: "t1",
      tenant_id: "99999999-2222-3333-4444-555555555555",
      acting_profile_id: "p1",
      external_organization_id: null,
      revoked_at: null,
    };
    const revoked = {
      id: "t1",
      tenant_id: TENANT,
      acting_profile_id: "p1",
      external_organization_id: null,
      revoked_at: "2026-01-01",
    };
    for (const row of [other, revoked, null]) {
      const a = await authenticateScpRequest(
        req({ authorization: `Bearer ${token}`, "x-medicflow-tenant": TENANT }),
        fakeClient(row),
      );
      assert.equal(isAuthFailure(a) && a.status, 401);
    }
    const noHeader = await authenticateScpRequest(
      req({ authorization: `Bearer ${token}` }),
      fakeClient(null),
    );
    assert.equal(isAuthFailure(noHeader) && noHeader.status, 401);
  });
});

describe("anexos: só URL assinada do Storage do Supabase", () => {
  it("bloqueia outros hosts e caminhos", () => {
    assert.equal(
      isAllowedAttachmentUrl("https://abc.supabase.co/storage/v1/object/sign/guias/x.jpg?token=1"),
      true,
    );
    assert.equal(isAllowedAttachmentUrl("https://evil.com/storage/v1/object/sign/x"), false);
    assert.equal(isAllowedAttachmentUrl("https://abc.supabase.co/rest/v1/profiles"), false);
    assert.equal(isAllowedAttachmentUrl("http://abc.supabase.co/storage/v1/object/sign/x"), false);
    assert.equal(isAllowedAttachmentUrl("https://169.254.169.254/latest"), false);
  });
});

describe("contrato padrão (modelo Bradesco Saúde) nas guias do SCP", () => {
  const today = new Date().toISOString().slice(0, 10);
  const sadt = (over: Record<string, unknown> = {}) =>
    buildStructuredGuideFromScp(
      parsed({
        ...CONSULTA,
        guide_type: "sadt",
        attendance_date: today,
        insurance: { ans_code: "005711", name: "BRADESCO SAÚDE" },
        tiss: { ...CONSULTA.tiss, cid: null, authorization_password: null, ...over },
      }),
    );

  it("sem contrato real: aplica o modelo e aponta CID e senha sem bloquear", async () => {
    const guide = sadt();
    const { report: audit } = await new PreventiveAuditEngine().auditAsync(guide);
    const { report } = new ContractIntelligenceEngine().enrich(guide, audit.findings, {
      applyStandardContract: true,
    });
    assert.equal(report.context.contract.contractId, STANDARD_CONTRACT_ID);
    assert.equal(report.context.contract.resolved, false);
    const pad = (report.ruleChecks ?? []).filter((r) => r.ruleId.startsWith("CTR-PAD-"));
    assert.equal(pad.length, 4);
    assert.ok(pad.every((r) => r.standardTemplate === true));
    const byId = Object.fromEntries(pad.map((r) => [r.ruleId, r.outcome]));
    assert.equal(byId["CTR-PAD-001"], "conforme");
    assert.equal(byId["CTR-PAD-002"], "conforme");
    assert.equal(byId["CTR-PAD-004"], "nao_conforme");
    const contractFindings = report.findings
      .map((e) => e.finding)
      .filter((f) => f.source === "contract");
    // A auditoria genérica já pode ter apontado o campo; os que o modelo acrescenta não bloqueiam.
    assert.ok(contractFindings.every((f) => f.blocking === false));
    assert.ok(contractFindings.every((f) => f.message.includes("Contrato padrão")));
  });

  it("guia com CID e senha: modelo conforme", async () => {
    const guide = sadt({ cid: "Z34.0", authorization_password: "A7731" });
    const { report: audit } = await new PreventiveAuditEngine().auditAsync(guide);
    const { report } = new ContractIntelligenceEngine().enrich(guide, audit.findings, {
      applyStandardContract: true,
    });
    const pad = (report.ruleChecks ?? []).filter((r) => r.ruleId.startsWith("CTR-PAD-"));
    assert.ok(
      pad.every((r) => r.outcome === "conforme"),
      JSON.stringify(pad),
    );
  });

  it("sem a opção (guias de outros clientes): modelo não entra", async () => {
    const guide = sadt();
    const { report: audit } = await new PreventiveAuditEngine().auditAsync(guide);
    const { report } = new ContractIntelligenceEngine().enrich(guide, audit.findings);
    assert.ok(!(report.ruleChecks ?? []).some((r) => r.ruleId.startsWith("CTR-PAD-")));
  });

  it("contrato real aprovado para a operadora: modelo sai", () => {
    const registry = new ContractKnowledgeRegistryStore();
    registry.registerTenantVersion({
      version: "real-1",
      effectiveFrom: "2026-01-01",
      operator: "005711",
      contract: "BRADESCO-REAL",
      rules: [
        {
          ruleId: "AI-REAL-1",
          operator: "005711",
          contract: "BRADESCO-REAL",
          guideType: "*",
          procedureType: "*",
          priority: 100,
          description: "Prazo de 60 dias",
          justification: "",
          legalReference: "",
          businessReference: "Contrato Bradesco — cl. 9",
          severity: "alto",
          origin: "ai_approved",
          check: { kind: "submission_deadline", days: 60, businessDays: false },
        },
      ],
    });
    const engine = new ContractKnowledgeEngine(registry);
    const ctx = engine.buildContext(sadt(), { applyStandardContract: true });
    assert.ok(ctx.applicableRules.some((r) => r.ruleId === "AI-REAL-1"));
    assert.ok(!ctx.applicableRules.some((r) => r.origin === "standard_template"));
  });

  it("conformidade: só o modelo não vira OK — segue 'sem contrato'", async () => {
    const guide = sadt({ cid: "Z34.0", authorization_password: "A7731" });
    const { report: audit } = await new PreventiveAuditEngine().auditAsync(guide);
    const { report } = new ContractIntelligenceEngine().enrich(guide, audit.findings, {
      applyStandardContract: true,
    });
    const c = evaluateGuideConformity({
      auditDone: true,
      contractDone: true,
      auditFindings: audit.findings,
      contractReport: report,
      corrections: null,
      ruleConfirmations: {},
      currentRuleSetFingerprint: report.ruleSetFingerprint ?? null,
    });
    assert.equal(c.verdict, "sem_contrato");
  });

  it("presenter avisa que a auditoria usou o contrato padrão", async () => {
    const guide = sadt();
    const { report: audit } = await new PreventiveAuditEngine().auditAsync(guide);
    const { report } = new ContractIntelligenceEngine().enrich(guide, audit.findings, {
      applyStandardContract: true,
    });
    const out: any = presentScpGuide({
      session: {
        id: "s1",
        status: "audited",
        created_at: "2026-12-15T00:00:00Z",
        metadata: { integration: { source: "sysclinicallpro" } },
      } as any,
      audit,
      contract: report,
      fieldAudit: null,
      tissGuide: null,
      batch: null,
    } as any);
    assert.equal(out.audit?.contract?.standard_template, true);
    assert.equal(out.audit?.contract?.real_contract, false);
    assert.ok(out.audit?.contract_checks.some((c: any) => c.standard_template));
  });
});

describe("catálogo TUSS: snapshot refeito quando a carga real chega", () => {
  it("código fora do seed passa a ser encontrado depois da hidratação real", async () => {
    // Mesmo store que o runtime já usa (o servidor hidrata este singleton no boot).
    resetCaptureTissKnowledgeForTests();
    await ensureCaptureTissKnowledge();
    assert.equal(isTussInCatalogFromEnterprise("40304361"), false);

    applyRealTissProcedures([{ code: "40304361", name: "Hemograma com contagem de plaquetas" }]);
    markEnterpriseTissCatalogHydrated({
      proceduresLoaded: 1,
      cid10CodesLoaded: 0,
      hydratedAt: new Date().toISOString(),
      source: "test",
    });
    await ensureCaptureTissKnowledge();
    assert.equal(isTussInCatalogFromEnterprise("40304361"), true);
    resetCaptureTissKnowledgeForTests();
  });
});
