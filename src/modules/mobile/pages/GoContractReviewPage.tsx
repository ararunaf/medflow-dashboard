/**
 * MedicFlow Go — revisão das regras que a IA extraiu de um contrato.
 * Cada regra mostra a cláusula literal e COMO a auditoria vai conferi-la na
 * guia. Aprovada, passa a valer nas auditorias em até 1 minuto.
 */
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, Loader2, ScanSearch, X } from "lucide-react";
import type { ContractRuleProposalView } from "@/lib/capture/contract/review/contract-rule-review-service";
import { CONTRACT_CATEGORY_LABELS } from "@/modules/capture/services/contract-ingestion-client";
import { GoCard, GoError, GoLoading, GoSectionTitle } from "../components/GoUi";
import { useGoContractProposals, useGoContracts } from "../hooks/useGoContracts";

const STATUS_LABEL: Record<string, string> = {
  approved: "Aprovada",
  edited: "Aprovada (editada)",
  rejected: "Rejeitada",
};

function ProposalCard({
  p,
  busy,
  onDecide,
}: {
  p: ContractRuleProposalView;
  busy: boolean;
  onDecide?: (decision: "approved" | "rejected") => void;
}) {
  const [showClause, setShowClause] = useState(false);
  const manual = p.check.kind === "manual";
  return (
    <GoCard className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
          {CONTRACT_CATEGORY_LABELS[p.category] ?? p.category}
        </span>
        <span className="text-muted-foreground">
          confiança {Math.round(p.confidence <= 1 ? p.confidence * 100 : p.confidence)}%
        </span>
      </div>
      <p className="text-sm font-medium">{p.editedDescription ?? p.description}</p>
      <div
        className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs ${
          manual
            ? "bg-amber-500/10 text-amber-900 dark:text-amber-200"
            : "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
        }`}
      >
        <ScanSearch className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          <strong>{manual ? "Conferência humana: " : "A auditoria confere: "}</strong>
          {p.checkDescription}
        </span>
      </div>
      <button
        type="button"
        onClick={() => setShowClause((v) => !v)}
        className="text-xs font-medium text-primary"
      >
        {showClause
          ? "Ocultar cláusula"
          : `Ver cláusula${p.citationHeading ? ` · ${p.citationHeading}` : ""}`}
      </button>
      {showClause ? (
        <blockquote className="border-l-2 border-border pl-2 text-xs italic text-muted-foreground">
          “{p.citationExcerpt}”
        </blockquote>
      ) : null}
      {onDecide ? (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecide("rejected")}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background py-2 text-sm font-medium disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden />
            Rejeitar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecide("approved")}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-primary py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Check className="h-4 w-4" aria-hidden />
            )}
            Aprovar
          </button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{STATUS_LABEL[p.status] ?? p.status}</p>
      )}
    </GoCard>
  );
}

export function GoContractReviewPage({ contractId }: { contractId: string }) {
  const contracts = useGoContracts();
  const proposals = useGoContractProposals(contractId);
  const [ack, setAck] = useState(false);
  const [bulkDone, setBulkDone] = useState<number | null>(null);
  const contract = contracts.data?.find((c) => c.id === contractId) ?? null;

  const { pending, decided } = useMemo(() => {
    const list = proposals.data ?? [];
    return {
      pending: list.filter((p) => p.status === "pending"),
      decided: list.filter((p) => p.status !== "pending"),
    };
  }, [proposals.data]);
  const approvedCount = decided.filter((p) => p.status !== "rejected").length;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Link to="/m/contratos" className="rounded-md p-1.5 hover:bg-accent" aria-label="Voltar">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">
            {contract?.operatorName ||
              (contract ? `Operadora ${contract.operatorCode}` : "Contrato")}
          </h1>
          {contract ? (
            <p className="text-xs text-muted-foreground">
              {contract.contractLabel} · ANS {contract.operatorCode}
            </p>
          ) : null}
        </div>
      </div>

      <GoCard className="text-xs text-muted-foreground">
        Aprovada, a regra vale para as próximas auditorias em até 1 minuto. Guias já auditadas desta
        operadora aparecem como <strong>Reauditar</strong> até serem conferidas de novo.
        {approvedCount > 0 ? ` ${approvedCount} regra(s) valendo.` : ""}
      </GoCard>

      {proposals.error ? (
        <GoError
          message={
            proposals.error instanceof Error ? proposals.error.message : String(proposals.error)
          }
          onRetry={() => void proposals.refetch()}
        />
      ) : null}
      {proposals.error == null && proposals.isLoading ? (
        <GoLoading label="Carregando regras…" />
      ) : null}
      {proposals.actionError ? <GoError message={proposals.actionError} /> : null}

      <GoSectionTitle>Aguardando revisão ({pending.length})</GoSectionTitle>
      {pending.length === 0 && !proposals.isLoading ? (
        <GoCard className="text-sm text-muted-foreground">
          {bulkDone != null
            ? `${bulkDone} regra(s) aprovada(s). Nada mais pendente.`
            : "Nenhuma regra pendente."}
        </GoCard>
      ) : null}
      {pending.map((p) => (
        <ProposalCard
          key={p.id}
          p={p}
          busy={proposals.busyId === p.id || proposals.busyId === "*"}
          onDecide={(decision) => void proposals.decide(p.id, decision)}
        />
      ))}

      {pending.length > 1 ? (
        <GoCard className="space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              className="mt-0.5 h-4 w-4"
            />
            Li as {pending.length} regras acima, conferi as cláusulas e quero aprovar todas.
          </label>
          <button
            type="button"
            disabled={!ack || proposals.busyId != null}
            onClick={async () => {
              const r = await proposals.approveAll();
              if (r) setBulkDone(r.approved);
              setAck(false);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {proposals.busyId === "*" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : null}
            Aprovar as {pending.length} pendentes
          </button>
        </GoCard>
      ) : null}

      {decided.length > 0 ? (
        <>
          <GoSectionTitle>Já revisadas ({decided.length})</GoSectionTitle>
          {decided.map((p) => (
            <ProposalCard key={p.id} p={p} busy={false} />
          ))}
        </>
      ) : null}
    </div>
  );
}
