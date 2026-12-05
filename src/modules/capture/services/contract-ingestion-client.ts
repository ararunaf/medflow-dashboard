/**
 * Cliente — ingestão de contrato de operadora pela tela de Contratos.
 */
import {
  indexOperatorContractFn,
  prepareOperatorContractUploadFn,
  studyOperatorContractFn,
} from "@/lib/capture/api/contract-ingestion-server";
import type { ContractRuleCategory } from "@/lib/capture/contract/types/contract-rule-proposal";
import type { MutationResult } from "@/lib/operations/api";
import { unwrap } from "@/lib/queries/result";
import { getBrowserSupabase } from "@/lib/supabase/browser";
import { sha256Hex } from "../utils/file-format";

export const CONTRACT_CATEGORY_LABELS: Record<ContractRuleCategory, string> = {
  cobertura: "Cobertura",
  preco: "Preço",
  pre_autorizacao: "Pré-autorização",
  prazo: "Prazos",
  campo_obrigatorio: "Campos obrigatórios",
};

export type ContractIngestionStep =
  | { kind: "uploading" }
  | { kind: "indexing" }
  | { kind: "studying"; contractId: string; chunksRead: number; chunksTotal: number }
  | {
      kind: "done";
      contractId: string;
      proposals: number;
      chunksRead: number;
      chunksTotal: number;
      /** Lote que falhou e não foi lido — "Continuar o estudo" retoma daqui. */
      stoppedAt: number | null;
    }
  | { kind: "already_indexed"; contractId: string };

type Prepared =
  | { alreadyIndexed: true; contractId: string }
  | { alreadyIndexed: false; contractId: string; storagePath: string; token: string };

export async function ingestOperatorContract(
  input: { file: File; operatorCode: string; operatorName: string; contractLabel: string },
  onStep: (step: ContractIngestionStep) => void,
): Promise<void> {
  onStep({ kind: "uploading" });
  const checksumSha256 = await sha256Hex(input.file);
  const prepared = unwrap<Prepared>(
    (await prepareOperatorContractUploadFn({
      data: { byteLength: input.file.size, mimeType: input.file.type, checksumSha256 },
    })) as MutationResult<Prepared>,
  );
  if (prepared.alreadyIndexed) {
    onStep({ kind: "already_indexed", contractId: prepared.contractId });
    return;
  }

  const { error } = await getBrowserSupabase()
    .storage.from("clinical-documents")
    .uploadToSignedUrl(prepared.storagePath, prepared.token, input.file, {
      contentType: "application/pdf",
    });
  if (error) throw new Error(`Falha ao enviar o PDF: ${error.message}`);

  onStep({ kind: "indexing" });
  unwrap(
    (await indexOperatorContractFn({
      data: {
        contractId: prepared.contractId,
        checksumSha256,
        operatorCode: input.operatorCode,
        operatorName: input.operatorName,
        contractLabel: input.contractLabel,
      },
    })) as MutationResult<unknown>,
  );

  await studyOperatorContract(prepared.contractId, onStep);
}

type StudyBatch = {
  chunksTotal: number;
  chunksRead: number;
  nextOffset: number | null;
  proposalsAdded: number;
};

/**
 * A IA lê o contrato inteiro, lote por lote de cláusulas. Um lote que falha
 * é tentado de novo uma vez; se falhar de novo, o estudo para ali e a tela
 * oferece "Continuar o estudo" (from = onde parou).
 */
export async function studyOperatorContract(
  contractId: string,
  onStep: (step: ContractIngestionStep) => void,
  from = 0,
): Promise<void> {
  let offset: number | null = from;
  let proposals = 0;
  let chunksRead = from;
  let chunksTotal = 0;
  onStep({ kind: "studying", contractId, chunksRead, chunksTotal });
  while (offset != null) {
    let batch: StudyBatch | null = null;
    for (let attempt = 0; attempt < 2 && !batch; attempt += 1) {
      try {
        batch = unwrap<StudyBatch>(
          (await studyOperatorContractFn({
            data: { contractId, offset },
          })) as MutationResult<StudyBatch>,
        );
      } catch (err) {
        if (attempt === 1) {
          onStep({
            kind: "done",
            contractId,
            proposals,
            chunksRead,
            chunksTotal,
            stoppedAt: offset,
          });
          throw err;
        }
      }
    }
    if (!batch) break;
    proposals += batch.proposalsAdded;
    chunksRead = batch.chunksRead;
    chunksTotal = batch.chunksTotal;
    offset = batch.nextOffset;
    onStep({ kind: "studying", contractId, chunksRead, chunksTotal });
  }
  onStep({ kind: "done", contractId, proposals, chunksRead, chunksTotal, stoppedAt: null });
}
