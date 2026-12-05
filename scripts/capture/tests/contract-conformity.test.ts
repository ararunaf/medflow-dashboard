/**
 * Selo OK do MedicFlow Go: estudo do contrato → verificação por cláusula →
 * veredito de conformidade da guia.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeContractRuleCheck,
  deriveContractRuleCheck,
  describeContractRuleCheck,
} from "../../../src/lib/capture/contract/engine/contract-rule-check-spec.ts";
import { evaluateContractRuleChecks } from "../../../src/lib/capture/contract/engine/contract-field-checks.ts";
import { parseContractStudyResponse } from "../../../src/lib/capture/contract/engine/contract-knowledge-agent.ts";
import {
  ContractKnowledgeRegistryStore,
  fingerprintContractRules,
} from "../../../src/lib/capture/contract/registry/contract-knowledge-registry.ts";
import { evaluateGuideConformity, effectiveConformityVerdict, toConformitySummary } from "../../../src/lib/capture/review/conformity.ts";
import { collectBlockingFindings, evaluateApprovalGate } from "../../../src/lib/capture/review/approval-gate.ts";
import type { ContractRule } from "../../../src/lib/capture/contract/types/contract-rule.ts";
import type { ContractRuleCheck } from "../../../src/lib/capture/contract/types/contract-rule-check.ts";
import type { StructuredGuide } from "../../../src/lib/capture/parser/types/structured-guide.ts";
import type { AuditFinding } from "../../../src/lib/capture/audit/types/audit-finding.ts";

const AUT = "7.2. Os exames de ressonância magnética (código 41101014) e tomografia (código 41001010) exigem senha de autorização prévia da OPERADORA.";
const EXC = "8.1. Não estão cobertos por este contrato os procedimentos 31303293 e 31309054.";
const VAL = "Anexo I — Consulta em consultório (10101012): R$ 150,00 (cento e cinquenta reais).";
const PRAZO = "5.1. As guias deverão ser apresentadas à OPERADORA em até 30 (trinta) dias corridos contados da data do atendimento.";
const OBR = "6.1. São de preenchimento obrigatório: número da carteirinha, CID-10 e assinatura do beneficiário.";

function rule(id: string, check: ContractRuleCheck, citation: string, description = "regra"): ContractRule {
  return {
    ruleId: id, operator: "398765", contract: "VITALIS-2026", guideType: "*", procedureType: "*",
    priority: 50, description, justification: "j", legalReference: "", businessReference: `VITALIS-2026 — ${id}`,
    severity: "medio", origin: "ai_approved", citationExcerpt: citation, check,
  };
}

function field(code: string, value: string | null) {
  return { code, label: code, group: "paciente", value, rawValue: value, confidence: 90, position: null, ocrOrigin: null, status: value ? "found" : "missing", normalized: true };
}

function guide(
  guideType: StructuredGuide["guideType"],
  values: Record<string, string | null>,
  lines: Array<{ code: string; value?: string | null }> = [],
): StructuredGuide {
  const fields: Record<string, unknown> = {};
  for (const [code, value] of Object.entries(values)) fields[code] = field(code, value);
  const procedures = lines.map((l, i) => ({
    lineNumber: i + 1,
    confidence: 90,
    fields: {
      procedure_code: field("procedure_code", l.code),
      ...(l.value !== undefined ? { total_value: field("total_value", l.value) } : {}),
    },
  }));
  return { guideType, fields, procedures } as unknown as StructuredGuide;
}

const NOW = new Date(2026, 9, 5);

describe("sanitizeContractRuleCheck — a IA não inventa parâmetro", () => {
  it("prazo cujo número não está na cláusula vira conferência humana", () => {
    assert.equal(sanitizeContractRuleCheck({ kind: "submission_deadline", days: 45 }, PRAZO).kind, "manual");
    assert.deepEqual(sanitizeContractRuleCheck({ kind: "submission_deadline", days: 30 }, PRAZO), {
      kind: "submission_deadline", days: 30, businessDays: false,
    });
  });
  it("código TUSS fora da cláusula é descartado; nenhum válido = manual", () => {
    const c = sanitizeContractRuleCheck({ kind: "requires_authorization", procedureCodes: ["41101014", "99999999"] }, AUT);
    assert.deepEqual(c, { kind: "requires_authorization", procedureCodes: ["41101014"] });
    assert.equal(sanitizeContractRuleCheck({ kind: "requires_authorization", procedureCodes: ["99999999"] }, AUT).kind, "manual");
  });
  it("valor tem de estar escrito na cláusula", () => {
    assert.deepEqual(sanitizeContractRuleCheck({ kind: "max_procedure_value", procedureCode: "10101012", maxValue: 150 }, VAL), {
      kind: "max_procedure_value", procedureCode: "10101012", maxValue: 150,
    });
    assert.equal(sanitizeContractRuleCheck({ kind: "max_procedure_value", procedureCode: "10101012", maxValue: 180 }, VAL).kind, "manual");
  });
  it("campos obrigatórios: só os que a foto permite conferir; assinatura vira conferência humana", () => {
    const c = sanitizeContractRuleCheck(
      { kind: "required_fields", fields: ["beneficiary_card_number", "cid_code", "beneficiary_signature", "inventado"] },
      OBR,
    );
    assert.equal(c.kind, "required_fields");
    assert.deepEqual((c as { fields: string[] }).fields, ["beneficiary_card_number", "cid_code"]);
    assert.match(c.humanCheckNote ?? "", /Assinatura do beneficiário/);
  });
  it("tipo desconhecido vira manual", () => {
    assert.equal(sanitizeContractRuleCheck({ kind: "hack" }, PRAZO).kind, "manual");
    assert.equal(sanitizeContractRuleCheck(null, PRAZO).kind, "manual");
  });
});

describe("deriveContractRuleCheck — regras aprovadas antes da verificação", () => {
  it("prazo, autorização com códigos e cobertura (manual)", () => {
    assert.equal(deriveContractRuleCheck("prazo", "x", PRAZO).kind, "submission_deadline");
    assert.deepEqual(deriveContractRuleCheck("pre_autorizacao", "x", AUT), {
      kind: "requires_authorization", procedureCodes: ["41101014", "41001010"],
    });
    assert.equal(deriveContractRuleCheck("cobertura", "x", EXC).kind, "manual");
  });
  it("descreve em português o que será conferido", () => {
    assert.match(describeContractRuleCheck({ kind: "submission_deadline", days: 30, businessDays: false }), /prazo de 30 dias/);
  });
});

describe("evaluateContractRuleChecks — todas as cláusulas", () => {
  const aut = rule("aut-1", { kind: "requires_authorization", procedureCodes: ["41101014"] }, AUT);
  const exc = rule("exc-1", { kind: "excluded_procedures", procedureCodes: ["31303293"] }, EXC);
  const val = rule("val-1", { kind: "max_procedure_value", procedureCode: "10101012", maxValue: 150 }, VAL);
  const man = rule("man-1", { kind: "manual", humanCheckNote: "Conferir relatório médico anexo." }, "9.1. Anexar relatório.");

  it("exame que exige senha, sem senha → não conforme, crítico e bloqueante", () => {
    const { results, findings } = evaluateContractRuleChecks(
      guide("guia_sadt", { authorization_password: null }, [{ code: "41101014" }]), [aut], [], NOW,
    );
    assert.equal(results[0]!.outcome, "nao_conforme");
    assert.equal(findings[0]!.field, "authorization_password");
    assert.equal(findings[0]!.blocking, true);
    assert.equal(results[0]!.findingKey, `${findings[0]!.ruleId}:authorization_password`);
  });
  it("com senha → conforme; procedimento que não exige → não se aplica", () => {
    assert.equal(evaluateContractRuleChecks(guide("guia_sadt", { authorization_password: "123" }, [{ code: "41101014" }]), [aut], [], NOW).results[0]!.outcome, "conforme");
    assert.equal(evaluateContractRuleChecks(guide("guia_sadt", {}, [{ code: "40301010" }]), [aut], [], NOW).results[0]!.outcome, "nao_aplicavel");
  });
  it("procedimento sem cobertura → não conforme", () => {
    const r = evaluateContractRuleChecks(guide("guia_sadt", {}, [{ code: "31303293" }]), [exc], [], NOW);
    assert.equal(r.results[0]!.outcome, "nao_conforme");
    assert.equal(r.findings[0]!.severity, "critico");
  });
  it("valor acima do contratado → não conforme; dentro → conforme; sem valor → humano", () => {
    assert.equal(evaluateContractRuleChecks(guide("guia_consulta", { procedure_code: "10101012", total_value: "180.00" }), [val], [], NOW).results[0]!.outcome, "nao_conforme");
    assert.equal(evaluateContractRuleChecks(guide("guia_consulta", { procedure_code: "10101012", total_value: "150.00" }), [val], [], NOW).results[0]!.outcome, "conforme");
    assert.equal(evaluateContractRuleChecks(guide("guia_sadt", {}, [{ code: "10101012", value: null }]), [val], [], NOW).results[0]!.outcome, "verificacao_humana");
  });
  it("cláusula manual pede conferência humana", () => {
    const r = evaluateContractRuleChecks(guide("guia_sadt", {}), [man], [], NOW);
    assert.equal(r.results[0]!.outcome, "verificacao_humana");
    assert.deepEqual(r.findings, []);
  });
  it("cláusula conforme com parte não verificável (assinatura) → conferência humana", () => {
    const obr = rule("obr-1", { kind: "required_fields", fields: ["cid_code"], humanCheckNote: "Assinatura do beneficiário." }, OBR);
    const r = evaluateContractRuleChecks(guide("guia_consulta", { cid_code: "J06.9" }), [obr], [], NOW);
    assert.equal(r.results[0]!.outcome, "verificacao_humana");
    assert.match(r.results[0]!.detail, /Assinatura/);
  });
  it("cláusula só de SP/SADT não se aplica à consulta", () => {
    const sadt = rule("sadt-1", { kind: "required_fields", fields: ["clinical_indication"], guideTypes: ["guia_sadt"] }, "6.2. Nas guias SP/SADT é obrigatório informar a indicação clínica.");
    assert.equal(evaluateContractRuleChecks(guide("guia_consulta", {}), [sadt], [], NOW).results[0]!.outcome, "nao_aplicavel");
  });
});

describe("parseContractStudyResponse — estudo completo", () => {
  const chunks = [{ id: "c1", heading: "CLÁUSULA 7", content: AUT }];
  it("parâmetro fora do trecho citado (mesmo que esteja no contrato) vira conferência humana", () => {
    const raw = JSON.stringify({ rules: [{ category: "pre_autorizacao", description: "RM exige senha", justification: "j", citationHeading: null, citationExcerpt: "exigem senha de autorização prévia da OPERADORA", confidence: 90, check: { kind: "requires_authorization", procedureCodes: ["41101014"] } }] });
    assert.equal(parseContractStudyResponse(raw, chunks, "gpt-test")[0]!.check!.kind, "manual");
  });
  it("aceita regra com citação literal e categoria válida; saneia a verificação", () => {
    const raw = JSON.stringify({
      rules: [
        { category: "pre_autorizacao", description: "RM exige senha", justification: "j", citationHeading: null, citationExcerpt: "ressonância magnética (código 41101014) e tomografia (código 41001010) exigem senha de autorização prévia", confidence: 90, check: { kind: "requires_authorization", procedureCodes: ["41101014", "12345678"] } },
        { category: "pre_autorizacao", description: "inventada", justification: "j", citationHeading: null, citationExcerpt: "texto que não existe no contrato", confidence: 90, check: { kind: "manual" } },
        { category: "outra", description: "x", justification: "j", citationExcerpt: "exigem senha", confidence: 90 },
      ],
    });
    const out = parseContractStudyResponse(raw, chunks, "gpt-test");
    assert.equal(out.length, 1);
    assert.deepEqual(out[0]!.check, { kind: "requires_authorization", procedureCodes: ["41101014"] });
    assert.equal(out[0]!.citationHeading, "CLÁUSULA 7");
  });
});

describe("registro — releitura e impressão digital", () => {
  it("impressão digital muda quando a verificação da regra muda", () => {
    const a = rule("r1", { kind: "submission_deadline", days: 30, businessDays: false }, PRAZO);
    const b = { ...a, check: { kind: "manual" } as ContractRuleCheck };
    assert.notEqual(fingerprintContractRules([a]), fingerprintContractRules([b]));
    assert.equal(fingerprintContractRules([]), "none");
  });
  it("replaceExternalVersions remove o que saiu da fonte", () => {
    const store = new ContractKnowledgeRegistryStore({ registryVersion: "t", updatedAt: "", versions: [] });
    const version = (rules: ContractRule[]) => ({ version: "ai-approved-V", effectiveFrom: "2026-01-01", tenantId: "t", operator: "398765", contract: "V", rules });
    store.replaceExternalVersions([version([rule("r1", { kind: "manual" }, "x"), rule("r2", { kind: "manual" }, "y")])]);
    const before = store.getApprovedRuleSetFingerprint("398765", "t");
    store.replaceExternalVersions([version([rule("r1", { kind: "manual" }, "x")])]);
    assert.notEqual(store.getApprovedRuleSetFingerprint("398765", "t"), before);
    assert.equal(store.getRulesForOperator("398765", "t").filter((r) => r.origin === "ai_approved").length, 1);
  });
});

describe("evaluateGuideConformity — selo OK", () => {
  const finding = (over: Partial<AuditFinding> = {}): AuditFinding => ({
    ruleId: "PAC-001", category: "paciente", field: "beneficiary_card_number", severity: "alto", status: "open",
    message: "Carteirinha ausente", detectedValue: null, expectedValue: null, confidence: 90, suggestedCorrection: "", blocking: false, ...over,
  });
  const check = (outcome: "conforme" | "nao_conforme" | "verificacao_humana" | "nao_aplicavel", over = {}) => ({
    ruleId: `r-${outcome}`, description: "d", clause: "c", citationExcerpt: "x", checkKind: "manual" as const, outcome, detail: "", ...over,
  });
  const base = (over: Partial<Parameters<typeof evaluateGuideConformity>[0]> = {}) =>
    evaluateGuideConformity({
      auditDone: true,
      contractDone: true,
      auditFindings: [],
      contractReport: {
        findings: [], ruleChecks: [check("conforme"), check("nao_aplicavel")], ruleSetFingerprint: "2-abc",
        operatorAnsCode: "398765", context: { operator: { ansCode: "398765", name: null, resolved: true } } as never,
      },
      corrections: [],
      ruleConfirmations: {},
      currentRuleSetFingerprint: "2-abc",
      now: NOW,
      ...over,
    });

  it("campos sem pendência e cláusulas conformes → OK", () => {
    const c = base();
    assert.equal(c.verdict, "ok");
    assert.deepEqual(c.reasons, []);
  });
  it("qualquer pendência em aberto num campo (mesmo não bloqueante) tira o OK", () => {
    assert.equal(base({ auditFindings: [finding()] }).verdict, "nao_conforme");
  });
  it("correção aceita resolve a pendência", () => {
    const c = base({
      auditFindings: [finding()],
      corrections: [{ proposalId: "p", findingId: "f", ruleId: "PAC-001", field: "beneficiary_card_number", currentValue: null, suggestedValue: "1", confidence: 90, justification: "", source: "TISS", status: "accepted", blocking: false, severity: "alto" }],
    });
    assert.equal(c.verdict, "ok");
    assert.equal(c.counts.resolvedFindings, 1);
  });
  it("cláusula que precisa de conferência humana → pendente até alguém confirmar", () => {
    const report = { findings: [], ruleChecks: [check("verificacao_humana")], ruleSetFingerprint: "1-x", operatorAnsCode: "398765", context: undefined as never };
    assert.equal(base({ contractReport: report, currentRuleSetFingerprint: "1-x" }).verdict, "pendente");
    const ok = base({ contractReport: report, currentRuleSetFingerprint: "1-x", ruleConfirmations: { "r-verificacao_humana": { at: "2026-10-05", actorProfileId: "u" } } });
    assert.equal(ok.verdict, "ok");
    assert.equal(ok.counts.rulesHumanConfirmed, 1);
  });
  it("cláusula não conforme sem correção → não conforme", () => {
    const report = { findings: [], ruleChecks: [check("nao_conforme", { field: "authorization_password" })], ruleSetFingerprint: "1-x", operatorAnsCode: "398765", context: undefined as never };
    const auditFindings = [finding({ ruleId: "AUT-001", field: "authorization_password", blocking: true })];
    assert.equal(base({ contractReport: report, currentRuleSetFingerprint: "1-x", auditFindings }).verdict, "nao_conforme");
  });
  it("regras mudaram depois da auditoria → reauditar (OK velho não vale)", () => {
    const c = base({ currentRuleSetFingerprint: "3-novo" });
    assert.equal(c.verdict, "reauditar");
    assert.equal(effectiveConformityVerdict(toConformitySummary(base()), "3-novo"), "reauditar");
    assert.equal(effectiveConformityVerdict(toConformitySummary(base()), "2-abc"), "ok");
  });
  it("sem regra de contrato aprovada para a operadora → sem contrato (nunca OK)", () => {
    const c = base({ contractReport: { findings: [], ruleChecks: [], ruleSetFingerprint: "none", operatorAnsCode: "398765", context: undefined as never }, currentRuleSetFingerprint: "none" });
    assert.equal(c.verdict, "sem_contrato");
  });
  it("relatório antigo, sem conferência por cláusula, com contrato vigente → reauditar", () => {
    const c = base({ contractReport: { findings: [], operatorAnsCode: "398765", context: undefined as never } as never });
    assert.equal(c.verdict, "reauditar");
  });
  it("auditoria em andamento → em análise", () => {
    assert.equal(base({ contractDone: false }).verdict, "em_analise");
  });
});

describe("portão de aprovação com o selo", () => {
  it("guia sem OK exige justificativa para aprovar (aprovação com ressalva)", () => {
    const pendente = { verdict: "pendente" as const, label: "Conferir cláusulas", reasons: ["1 cláusula precisa de conferência humana nesta guia."] };
    const blocking = collectBlockingFindings({ findings: [] }, { findings: [] }, pendente);
    assert.equal(blocking.length, 1);
    assert.equal(blocking[0]!.source, "conformidade");
    assert.equal(evaluateApprovalGate("aprovada", blocking, undefined).allowed, false);
    assert.equal(evaluateApprovalGate("aprovada", blocking, "Conferido por telefone com a operadora.").allowed, true);
  });
  it("guia OK aprova sem justificativa", () => {
    const ok = { verdict: "ok" as const, label: "OK", reasons: [] };
    assert.deepEqual(collectBlockingFindings({ findings: [] }, { findings: [] }, ok), []);
  });
});
