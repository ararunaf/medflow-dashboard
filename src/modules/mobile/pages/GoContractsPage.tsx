/**
 * MedicFlow Go — contratos de operadora: enviar o PDF pelo celular, a IA
 * estuda o contrato inteiro (cláusula por cláusula) e propõe as regras com a
 * verificação que a auditoria fará em cada guia. Nenhuma regra vale antes de
 * uma pessoa aprovar (tela de revisão).
 */
import { useState } from "react";
import { Link, useRouteContext } from "@tanstack/react-router";
import { BookOpenCheck, ChevronRight, FileUp, Loader2, RefreshCw } from "lucide-react";
import { can } from "@/lib/auth/rbac";
import type { OperatorContractSummary } from "@/lib/capture/contract/review/contract-rule-review-service";
import {
  ingestOperatorContract,
  studyOperatorContract,
  type ContractIngestionStep,
} from "@/modules/capture/services/contract-ingestion-client";
import { GoCard, GoError, GoLoading, GoSectionTitle } from "../components/GoUi";
import { useGoContracts, useReauditGuides } from "../hooks/useGoContracts";
import { useGoCaptures } from "../hooks/useGoData";

const MAX_BYTES = 25 * 1024 * 1024;
const INPUT =
  "w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base outline-none focus:ring-2 focus:ring-primary/40";

function StudyProgress({ step }: { step: ContractIngestionStep }) {
  if (step.kind === "uploading") return <ProgressLine label="Enviando o PDF…" />;
  if (step.kind === "indexing")
    return <ProgressLine label="Lendo o PDF e separando as cláusulas…" />;
  if (step.kind === "studying") {
    const pct = step.chunksTotal ? Math.round((step.chunksRead / step.chunksTotal) * 100) : 0;
    return (
      <div className="space-y-1.5">
        <ProgressLine
          label={
            step.chunksTotal
              ? `A IA está estudando o contrato: ${step.chunksRead} de ${step.chunksTotal} cláusulas`
              : "A IA está começando a estudar o contrato…"
          }
        />
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-muted-foreground">
          Pode levar alguns minutos. Mantenha esta tela aberta.
        </p>
      </div>
    );
  }
  return null;
}

function ProgressLine({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm">
      <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
      {label}
    </p>
  );
}

function UploadCard({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [operatorCode, setOperatorCode] = useState("");
  const [operatorName, setOperatorName] = useState("");
  const [contractLabel, setContractLabel] = useState("");
  const [step, setStep] = useState<ContractIngestionStep | null>(null);
  const [error, setError] = useState<string | null>(null);

  const running =
    step?.kind === "uploading" || step?.kind === "indexing" || step?.kind === "studying";
  const fileError =
    file && file.type !== "application/pdf"
      ? "Envie o contrato em PDF."
      : file && file.size > MAX_BYTES
        ? "O PDF passa de 25 MB."
        : null;
  const canSubmit =
    !!file && !fileError && /^\d{6}$/.test(operatorCode) && contractLabel.trim() && !running;

  async function submit() {
    if (!file) return;
    setError(null);
    try {
      await ingestOperatorContract(
        {
          file,
          operatorCode,
          operatorName: operatorName.trim(),
          contractLabel: contractLabel.trim(),
        },
        setStep,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      onDone();
    }
  }

  return (
    <GoCard className="space-y-3">
      <h2 className="flex items-center gap-2 font-semibold">
        <FileUp className="h-5 w-5 text-primary" aria-hidden />
        Enviar contrato de operadora
      </h2>
      <p className="text-xs text-muted-foreground">
        A IA lê o contrato inteiro, cláusula por cláusula, e propõe cada regra citando o trecho de
        onde a tirou e como a auditoria vai conferi-la na guia. As regras só valem depois que você
        aprová-las.
      </p>

      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">
          PDF do contrato (texto selecionável, até 25 MB)
        </span>
        <input
          type="file"
          accept="application/pdf"
          disabled={running}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary"
        />
        {fileError ? (
          <span className="mt-1 block text-xs text-destructive">{fileError}</span>
        ) : null}
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">
          Registro ANS da operadora (6 dígitos)
        </span>
        <input
          className={INPUT}
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          value={operatorCode}
          disabled={running}
          onChange={(e) => setOperatorCode(e.target.value.replace(/\D/g, ""))}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">
          Nome da operadora (opcional)
        </span>
        <input
          className={INPUT}
          maxLength={160}
          value={operatorName}
          disabled={running}
          onChange={(e) => setOperatorName(e.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">
          Identificação do contrato
        </span>
        <input
          className={INPUT}
          maxLength={120}
          placeholder="Ex.: UNIMED-2026"
          value={contractLabel}
          disabled={running}
          onChange={(e) => setContractLabel(e.target.value)}
        />
      </label>

      <button
        type="button"
        disabled={!canSubmit}
        onClick={() => void submit()}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {running ? "Processando…" : "Enviar e estudar o contrato"}
      </button>

      <div aria-live="polite" className="space-y-2">
        {step && running ? <StudyProgress step={step} /> : null}
        {step?.kind === "already_indexed" ? (
          <p className="text-sm">
            Este PDF já tinha sido enviado.{" "}
            <Link
              to="/m/contrato/$contractId"
              params={{ contractId: step.contractId }}
              className="font-medium text-primary"
            >
              Abrir as regras
            </Link>
          </p>
        ) : null}
        {step?.kind === "done" ? (
          <p className="text-sm">
            A IA leu {step.chunksRead} de {step.chunksTotal} cláusulas e propôs {step.proposals}{" "}
            regra(s).{" "}
            <Link
              to="/m/contrato/$contractId"
              params={{ contractId: step.contractId }}
              className="font-medium text-primary"
            >
              Revisar agora
            </Link>
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
    </GoCard>
  );
}

function ContractCard({
  contract,
  canStudy,
  onChanged,
}: {
  contract: OperatorContractSummary;
  canStudy: boolean;
  onChanged: () => void;
}) {
  const [step, setStep] = useState<ContractIngestionStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const study = contract.study;
  const studying = step?.kind === "studying";
  const complete = study != null && study.completedAt != null;
  const resumeFrom = study && !complete ? study.chunksRead : 0;

  async function runStudy() {
    setError(null);
    try {
      await studyOperatorContract(contract.id, setStep, resumeFrom);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      onChanged();
    }
  }

  return (
    <GoCard className="space-y-2">
      <Link
        to="/m/contrato/$contractId"
        params={{ contractId: contract.id }}
        className="flex items-start gap-3"
      >
        <BookOpenCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">
            {contract.operatorName || `Operadora ${contract.operatorCode}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {contract.contractLabel} · ANS {contract.operatorCode}
          </p>
          <p className="mt-1 text-xs">
            <strong className="text-emerald-700 dark:text-emerald-400">
              {contract.approvedRules} regra(s) valendo
            </strong>
            {contract.pendingProposals ? (
              <span className="text-amber-700 dark:text-amber-400">
                {" "}
                · {contract.pendingProposals} aguardando sua revisão
              </span>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {contract.status !== "indexed"
              ? `PDF: ${contract.status === "failed" ? "falhou na leitura" : "em processamento"}`
              : complete
                ? `IA leu o contrato inteiro (${study.chunksTotal} cláusulas)`
                : study
                  ? `Estudo incompleto: ${study.chunksRead} de ${study.chunksTotal} cláusulas`
                  : "Estudado só por amostragem (versão anterior) — estude o contrato inteiro"}
          </p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
      {canStudy && contract.status === "indexed" && !complete ? (
        <button
          type="button"
          disabled={studying}
          onClick={() => void runStudy()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-sm font-medium disabled:opacity-60"
        >
          {studying ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden />
          )}
          {study ? "Continuar o estudo" : "Estudar o contrato inteiro"}
        </button>
      ) : null}
      {step && studying ? <StudyProgress step={step} /> : null}
      {step?.kind === "done" && !studying ? (
        <p className="text-xs text-muted-foreground">
          Estudo concluído: {step.proposals} regra(s) nova(s) para revisar.
        </p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </GoCard>
  );
}

export function GoContractsPage() {
  const { auth } = useRouteContext({ from: "__root__" });
  const role = auth.profile?.role ?? null;
  const canRead = can(role, "financial_closing:read");
  const canIngest = can(role, "tiss:write");
  const contracts = useGoContracts();
  const captures = useGoCaptures();
  const reaudit = useReauditGuides();

  if (!canRead) {
    return (
      <GoCard className="text-sm text-muted-foreground">
        Seu perfil não tem acesso aos contratos de operadora. Fale com o faturamento.
      </GoCard>
    );
  }

  const AUDITED_QUEUES = new Set(["correcao", "aguardando_revisao", "aprovadas", "reprovadas"]);
  // Regras mudaram depois da auditoria, ou guia auditada antes da conferência cláusula a cláusula.
  const staleGuides = (captures.data?.items ?? [])
    .filter(
      (g) => g.conformity === "reauditar" || (g.conformity == null && AUDITED_QUEUES.has(g.queue)),
    )
    .map((g) => g.sessionId);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Contratos</h1>
        <p className="text-sm text-muted-foreground">
          As regras do contrato que a auditoria confere em cada guia antes do selo OK.
        </p>
      </div>

      {staleGuides.length > 0 || reaudit.progress ? (
        <GoCard className="space-y-2 border-sky-500/40 bg-sky-500/5">
          <p className="text-sm font-medium">
            {reaudit.running
              ? `Reauditando guias: ${reaudit.progress?.done} de ${reaudit.progress?.total}…`
              : staleGuides.length > 0
                ? `${staleGuides.length} guia(s) ainda não conferida(s) com as regras atuais do contrato.`
                : `Guias reauditadas${reaudit.progress?.failed ? ` (${reaudit.progress.failed} falharam)` : ""}.`}
          </p>
          {staleGuides.length > 0 && !reaudit.running ? (
            <button
              type="button"
              onClick={() => void reaudit.run(staleGuides)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Reauditar com as regras atuais
            </button>
          ) : null}
        </GoCard>
      ) : null}

      {canIngest ? <UploadCard onDone={() => void contracts.refetch()} /> : null}

      <GoSectionTitle>Contratos enviados</GoSectionTitle>
      {contracts.isLoading ? <GoLoading label="Carregando contratos…" /> : null}
      {contracts.error ? (
        <GoError
          message={
            contracts.error instanceof Error ? contracts.error.message : String(contracts.error)
          }
          onRetry={() => void contracts.refetch()}
        />
      ) : null}
      {contracts.data?.length === 0 ? (
        <GoCard className="text-sm text-muted-foreground">
          Nenhum contrato enviado ainda. Sem contrato, nenhuma guia recebe o selo OK.
        </GoCard>
      ) : null}
      {contracts.data?.map((c) => (
        <ContractCard
          key={c.id}
          contract={c}
          canStudy={canIngest}
          onChanged={() => void contracts.refetch()}
        />
      ))}
    </div>
  );
}
