/**
 * MedicFlow Go — Início: o que importa em uma tela.
 * Guias aptas para envio, previsão a receber (com a conta aberta), o que
 * está sendo lido/auditado agora e o que espera a ação da pessoa.
 */
import { Link } from "@tanstack/react-router";
import { Camera, ChevronRight, Info } from "lucide-react";
import { useGoCaptures, useGoOverview } from "../hooks/useGoData";
import { GoCard, GoError, GoLoading, GoSectionTitle } from "../components/GoUi";
import { formatBRL, formatDateTime } from "../utils/format";

export function GoHomePage() {
  const overview = useGoOverview();
  const captures = useGoCaptures();

  const q = captures.data?.queueCounts;
  const reading = q ? q.ocr_pendente + q.parser + q.auditoria : 0;
  const needsAction = q ? q.correcao + q.aguardando_revisao : 0;
  const capturedApprovedIds = new Set(
    (captures.data?.items ?? []).filter((i) => i.queue === "aprovadas").map((i) => i.sessionId),
  );
  const billedCaptureIds = new Set(
    (overview.data?.guides ?? []).map((g) => g.captureSessionId).filter(Boolean) as string[],
  );
  const approvedWithoutBilling = [...capturedApprovedIds].filter(
    (id) => !billedCaptureIds.has(id),
  ).length;
  const items = captures.data?.items ?? [];
  const sealedOk = items.filter((i) => i.conformity === "ok").length;
  const withoutSeal = items.filter(
    (i) => i.conformity != null && i.conformity !== "ok" && i.conformity !== "em_analise",
  ).length;

  return (
    <div className="space-y-4">
      <Link
        to="/m/capturar"
        className="flex items-center gap-4 rounded-2xl bg-primary p-4 text-primary-foreground shadow-md active:opacity-90"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-foreground/15">
          <Camera className="h-6 w-6" aria-hidden />
        </span>
        <span className="flex-1">
          <span className="block text-base font-semibold">Fotografar guia</span>
          <span className="block text-xs opacity-80">
            Câmera guiada confere foco, luz e enquadramento antes de enviar
          </span>
        </span>
        <ChevronRight className="h-5 w-5 opacity-80" aria-hidden />
      </Link>

      {overview.isLoading ? <GoLoading label="Calculando valores…" /> : null}
      {overview.error ? (
        <GoError
          message={`Não foi possível carregar o faturamento: ${(overview.error as Error).message}`}
          onRetry={() => void overview.refetch()}
        />
      ) : null}

      {overview.data ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Link to="/m/guias" search={{ filtro: "aptas" }} className="block">
              <GoCard className="h-full">
                <p className="text-xs font-medium text-muted-foreground">Aptas para envio</p>
                <p className="mt-1 text-3xl font-bold tabular-nums">
                  {overview.data.readyToSend.count}
                </p>
                <p className="text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatBRL(overview.data.readyToSend.value)}
                </p>
              </GoCard>
            </Link>
            <Link to="/m/envios" className="block">
              <GoCard className="h-full">
                <p className="text-xs font-medium text-muted-foreground">Previsão a receber</p>
                <p className="mt-1 text-xl font-bold tabular-nums">
                  {formatBRL(overview.data.forecast.netValue)}
                </p>
                <p className="text-[11px] text-muted-foreground">já descontadas as glosas</p>
              </GoCard>
            </Link>
          </div>

          <GoCard>
            <h2 className="text-sm font-semibold">Como a previsão é calculada</h2>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row label="Aptas para envio" value={overview.data.forecast.breakdown.aptas} />
              <Row
                label="Em lote fechado (falta XML)"
                value={overview.data.forecast.breakdown.aguardandoXml}
              />
              <Row
                label="XML gerado, aguardando retorno"
                value={overview.data.forecast.breakdown.enviadas}
              />
              <Row
                label="Com retorno da operadora"
                value={overview.data.forecast.breakdown.retornoRecebido}
              />
              <div className="flex justify-between border-t border-border pt-1.5">
                <dt className="text-muted-foreground">Glosas identificadas</dt>
                <dd className="font-medium tabular-nums text-destructive">
                  − {formatBRL(overview.data.forecast.deniedValue)}
                </dd>
              </div>
              <div className="flex justify-between border-t border-border pt-1.5 font-semibold">
                <dt>Previsão a receber</dt>
                <dd className="tabular-nums">{formatBRL(overview.data.forecast.netValue)}</dd>
              </div>
            </dl>
            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                Só entram guias de faturamento já criadas, pelo valor registrado nelas. Rascunhos e
                guias em revisão ({formatBRL(overview.data.forecast.potentialInPreparation)}) ficam
                fora até serem aprovados. Recurso de glosa só volta a contar quando revertido.
              </span>
            </p>
          </GoCard>
        </>
      ) : null}

      <GoSectionTitle>Guias fotografadas</GoSectionTitle>
      {captures.error ? (
        <GoError
          message={(captures.error as Error).message}
          onRetry={() => void captures.refetch()}
        />
      ) : null}
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Em leitura" value={captures.isLoading ? "…" : reading} to="analise" />
        <Stat
          label="Precisam de você"
          value={captures.isLoading ? "…" : needsAction}
          to="pendencias"
          highlight={needsAction > 0}
        />
        <Stat
          label="Aprovadas sem faturar"
          value={captures.isLoading || overview.isLoading ? "…" : approvedWithoutBilling}
          to="aprovadas"
          highlight={approvedWithoutBilling > 0}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stat
          label="Com selo OK (campos e contrato conferidos)"
          value={captures.isLoading ? "…" : sealedOk}
          to="ok"
        />
        <Stat
          label="Sem selo OK (ver o que falta)"
          value={captures.isLoading ? "…" : withoutSeal}
          to="conferir"
          highlight={withoutSeal > 0}
        />
      </div>
      {approvedWithoutBilling > 0 ? (
        <p className="text-xs text-muted-foreground">
          Guia aprovada só vira dinheiro depois de enviada para o faturamento — abra a guia e use
          “Enviar para o faturamento”.
        </p>
      ) : null}

      {overview.data ? (
        <p className="pt-2 text-center text-[11px] text-muted-foreground">
          Atualizado em {formatDateTime(overview.data.generatedAt)}
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{formatBRL(value)}</dd>
    </div>
  );
}

function Stat({
  label,
  value,
  to,
  highlight = false,
}: {
  label: string;
  value: number | string;
  to: "analise" | "pendencias" | "aprovadas" | "ok" | "conferir";
  highlight?: boolean;
}) {
  return (
    <Link to="/m/guias" search={{ filtro: to }} className="block">
      <GoCard className={`h-full p-3 ${highlight ? "border-amber-500/50" : ""}`}>
        <p className="text-2xl font-bold tabular-nums">{value}</p>
        <p className="text-[11px] leading-tight text-muted-foreground">{label}</p>
      </GoCard>
    </Link>
  );
}
