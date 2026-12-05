/**
 * MedicFlow Go — Envios e retornos: onde cada lote está entre o MedicFlow e a
 * operadora. Mostra só o que o sistema registrou de fato (fechamento, XML
 * gerado com hash, retornos lançados); não presume transmissão nem recebimento.
 */
import { CheckCircle2, Circle, FileCode2, Info } from "lucide-react";
import type { GoBatchSummary } from "@/lib/mobile/go-overview";
import { useGoOverview } from "../hooks/useGoData";
import { GoCard, GoError, GoLoading, GoSectionTitle } from "../components/GoUi";
import { formatBRL, formatBytes, formatCompetence, formatDateTime } from "../utils/format";

export function GoSubmissionsPage() {
  const overview = useGoOverview();

  if (overview.isLoading) return <GoLoading label="Carregando lotes…" />;
  if (overview.error)
    return (
      <GoError
        message={`Não foi possível carregar os envios: ${(overview.error as Error).message}`}
        onRetry={() => void overview.refetch()}
      />
    );
  const data = overview.data;
  if (!data) return null;

  const awaitingReturn = data.batches.filter(
    (b) => b.status === "exported" && b.returns.length === 0,
  );

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Envios e retornos</h1>

      <div className="flex items-start gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 text-xs text-sky-900 dark:text-sky-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{data.electronicSubmission.note}</span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <GoCard className="p-3">
          <p className="text-[11px] text-muted-foreground">Aguardando retorno</p>
          <p className="text-2xl font-bold tabular-nums">{awaitingReturn.length}</p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {formatBRL(awaitingReturn.reduce((s, b) => s + b.totalValue, 0))}
          </p>
        </GoCard>
        <GoCard className="p-3">
          <p className="text-[11px] text-muted-foreground">Glosado (não revertido)</p>
          <p className="text-2xl font-bold tabular-nums text-destructive">
            {formatBRL(data.forecast.deniedValue)}
          </p>
          <p className="text-xs text-muted-foreground">{data.counts.glosada} guia(s) glosada(s)</p>
        </GoCard>
      </div>

      <GoSectionTitle>Lotes</GoSectionTitle>
      {data.batches.length === 0 ? (
        <GoCard className="text-sm text-muted-foreground">
          Nenhum lote criado ainda. Os lotes são montados em Faturamento › Lotes, no painel
          completo, a partir das guias aptas para envio.
        </GoCard>
      ) : (
        <ul className="space-y-3">
          {data.batches.map((b) => (
            <li key={b.id}>
              <BatchCard batch={b} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BatchCard({ batch }: { batch: GoBatchSummary }) {
  const steps = [
    { label: "Lote fechado", done: batch.status !== "open", at: batch.closedAt },
    {
      label: "XML TISS gerado",
      done: batch.status === "exported" || batch.status === "processed" || !!batch.lastExport,
      at: batch.lastExport?.at ?? batch.xmlGeneratedAt,
    },
    {
      label: "Retorno da operadora",
      done: batch.returns.length > 0 || batch.status === "processed",
      at: batch.returns[0]?.receivedAt ?? null,
    },
  ];
  return (
    <GoCard>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Lote {batch.batchNumber}</p>
          <p className="text-xs text-muted-foreground">
            Competência {formatCompetence(batch.competence)} · {batch.totalGuides} guia(s)
          </p>
        </div>
        <div className="text-right">
          <p className="text-sm font-bold tabular-nums">{formatBRL(batch.totalValue)}</p>
          {batch.deniedValue > 0 ? (
            <p className="text-[11px] tabular-nums text-destructive">
              glosa − {formatBRL(batch.deniedValue)}
            </p>
          ) : null}
        </div>
      </div>

      <ol className="mt-3 space-y-1.5">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-xs">
            {s.done ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
            ) : (
              <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />
            )}
            <span className={`flex-1 ${s.done ? "" : "text-muted-foreground"}`}>{s.label}</span>
            {s.done && s.at ? (
              <span className="text-muted-foreground">{formatDateTime(s.at)}</span>
            ) : null}
          </li>
        ))}
      </ol>

      <p className="mt-3 rounded-lg bg-muted/60 p-2 text-xs">{batch.deliveryNote}</p>

      {batch.lastExport ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <FileCode2 className="h-3.5 w-3.5" aria-hidden />
          XML {formatBytes(batch.lastExport.byteLength)} · SHA-256 {batch.lastExport.checksumShort}…
        </p>
      ) : null}

      {batch.returns.length > 0 ? (
        <div className="mt-3 border-t border-border pt-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Retornos registrados
          </p>
          <ul className="mt-1 space-y-1 text-xs">
            {batch.returns.map((r) => (
              <li key={`${r.reference}-${r.receivedAt}`} className="flex justify-between gap-2">
                <span className="truncate">
                  {r.reference} · <strong>{r.statusLabel}</strong>
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {formatDateTime(r.processedAt ?? r.receivedAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </GoCard>
  );
}
