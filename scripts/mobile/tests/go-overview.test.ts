/**
 * MedicFlow Go — painel: etapas das guias, aptas para envio, previsão a receber
 * e informações de envio/retorno sem afirmar mais do que o sistema sabe.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildGoOverview,
  maskPatientName,
  type GoBatchInput,
  type GoGuideInput,
} from "../../../src/lib/mobile/go-overview.ts";

let seq = 0;
function guide(overrides: Partial<GoGuideInput> = {}): GoGuideInput {
  seq += 1;
  return {
    id: `g${seq}`,
    guide_number: seq,
    guide_type: "consulta",
    status: "approved",
    total_value: 100,
    batch_id: null,
    capture_session_id: null,
    attendance_date: "2026-11-10",
    insurance_provider_id: "p1",
    patient_name: "Maria da Silva Souza",
    created_at: `2026-11-1${seq % 10}T10:00:00Z`,
    ...overrides,
  };
}

function batch(overrides: Partial<GoBatchInput> = {}): GoBatchInput {
  return {
    id: "b1",
    batch_number: "L-001",
    competence: "2026-11-01",
    total_guides: 1,
    total_value: 100,
    status: "open",
    generated_at: null,
    closed_at: null,
    created_at: "2026-11-20T10:00:00Z",
    ...overrides,
  };
}

const base = { exports: [], returns: [], denials: [], providers: [{ id: "p1", name: "Unimed" }] };

describe("buildGoOverview — etapas e aptas para envio", () => {
  it("aprovada sem lote ou em lote aberto é apta; rascunho fica fora da previsão", () => {
    const o = buildGoOverview({
      ...base,
      batches: [batch()],
      guides: [
        guide({ total_value: 150 }),
        guide({ total_value: 50, batch_id: "b1" }),
        guide({ status: "draft", total_value: 999 }),
        guide({ status: "pending_review", total_value: 1 }),
      ],
    });
    assert.equal(o.readyToSend.count, 2);
    assert.equal(o.readyToSend.value, 200);
    assert.equal(o.counts.em_preparacao, 2);
    assert.equal(o.forecast.grossValue, 200);
    assert.equal(o.forecast.netValue, 200);
    assert.equal(o.forecast.potentialInPreparation, 1000);
  });

  it("lote fechado sem XML, XML gerado e retorno recebido são etapas distintas", () => {
    const o = buildGoOverview({
      ...base,
      batches: [
        batch({ id: "closed", status: "closed" }),
        batch({ id: "exp", status: "exported", generated_at: "2026-11-21T00:00:00Z" }),
        batch({ id: "ret", status: "exported" }),
      ],
      exports: [{ batch_id: "exp", created_at: "2026-11-21T00:00:00Z", byte_length: 2048, checksum_sha256: "abcdef0123456789" }],
      returns: [{ id: "r1", batch_id: "ret", return_reference: "PROT-9", status: "received", processed_at: null, created_at: "2026-11-25T00:00:00Z" }],
      guides: [
        guide({ status: "billed", batch_id: "closed" }),
        guide({ status: "billed", batch_id: "exp" }),
        guide({ status: "billed", batch_id: "ret" }),
      ],
    });
    assert.equal(o.counts.aguardando_xml, 1);
    assert.equal(o.counts.enviada, 1);
    assert.equal(o.counts.retorno_recebido, 1);
    assert.equal(o.readyToSend.count, 0);
    const exp = o.batches.find((b) => b.id === "exp")!;
    assert.equal(exp.lastExport?.checksumShort, "abcdef012345");
    assert.match(exp.deliveryNote, /portal da operadora/);
    assert.match(o.batches.find((b) => b.id === "closed")!.deliveryNote, /nada foi enviado/);
    assert.match(o.batches.find((b) => b.id === "ret")!.deliveryNote, /PROT-9/);
  });

  it("nunca afirma envio eletrônico ativo", () => {
    const o = buildGoOverview({ ...base, batches: [], guides: [] });
    assert.equal(o.electronicSubmission.enabled, false);
    assert.match(o.electronicSubmission.note, /ainda não está ativo/);
  });
});

describe("buildGoOverview — glosas na previsão", () => {
  it("desconta glosa não revertida, ignora revertida e limita ao valor da guia", () => {
    const g1 = guide({ status: "billed", batch_id: "b1", total_value: 300 });
    const g2 = guide({ status: "billed", batch_id: "b1", total_value: 100 });
    const o = buildGoOverview({
      ...base,
      batches: [batch({ status: "processed", total_value: 400 })],
      guides: [g1, g2],
      denials: [
        { guide_id: g1.id, denied_value: 80, status: "appealed", denial_reason_code: "1801", denial_reason_description: "Senha inválida" },
        { guide_id: g1.id, denied_value: 50, status: "reversed", denial_reason_code: "1702", denial_reason_description: "Revertida" },
        { guide_id: g2.id, denied_value: 500, status: "accepted", denial_reason_code: "2001", denial_reason_description: "Total" },
      ],
    });
    assert.equal(o.forecast.grossValue, 400);
    assert.equal(o.forecast.deniedValue, 180);
    assert.equal(o.forecast.netValue, 220);
    const s1 = o.guides.find((g) => g.id === g1.id)!;
    assert.equal(s1.expectedValue, 220);
    assert.deepEqual(s1.denialReasons, ["1801 — Senha inválida"]);
    assert.equal(o.guides.find((g) => g.id === g2.id)!.stage, "glosada");
    assert.equal(o.batches[0]!.deniedValue, 180);
  });

  it("guia com status denied sem lançamento de glosa é descontada inteira", () => {
    const o = buildGoOverview({
      ...base,
      batches: [batch({ status: "processed" })],
      guides: [guide({ status: "denied", batch_id: "b1", total_value: 120 })],
    });
    assert.equal(o.forecast.deniedValue, 120);
    assert.equal(o.forecast.netValue, 0);
  });
});

describe("maskPatientName", () => {
  it("mostra primeiro nome e iniciais, sem partículas", () => {
    assert.equal(maskPatientName("MARIA DA SILVA SOUZA"), "Maria S. S.");
    assert.equal(maskPatientName("  joão  "), "João");
    assert.equal(maskPatientName(""), "Paciente");
  });
});
