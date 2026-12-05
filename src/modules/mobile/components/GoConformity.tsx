/**
 * Selo OK da guia no MedicFlow Go: o selo, o aviso do que falta para ele e a
 * conferência cláusula a cláusula do contrato da operadora.
 */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  BadgeCheck,
  CheckCircle2,
  CircleSlash,
  FileText,
  HelpCircle,
  Loader2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  CONFORMITY_LABELS,
  type ConformityRuleCheck,
  type ConformityVerdict,
  type GuideConformity,
} from "@/lib/capture/review/conformity";
import { GoCard } from "./GoUi";

const SEAL_STYLES: Record<ConformityVerdict, string> = {
  ok: "bg-emerald-600 text-white",
  pendente: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  nao_conforme: "bg-destructive/15 text-destructive",
  reauditar: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  sem_contrato: "bg-muted text-muted-foreground",
  em_analise: "bg-muted text-muted-foreground",
};

/** Selo compacto (listas). */
export function ConformitySeal({ verdict }: { verdict: ConformityVerdict | null }) {
  if (!verdict) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${SEAL_STYLES[verdict]}`}
      title={
        verdict === "ok"
          ? "Todos os campos e todas as cláusulas do contrato conferidos"
          : CONFORMITY_LABELS[verdict]
      }
    >
      {verdict === "ok" ? <BadgeCheck className="h-3.5 w-3.5" aria-hidden /> : null}
      {CONFORMITY_LABELS[verdict]}
    </span>
  );
}

/** Selo grande no topo da guia, com o motivo e a ação que destrava. */
export function ConformityBanner({
  conformity,
  busy,
  onReaudit,
  onOpenContract,
}: {
  conformity: GuideConformity;
  busy: boolean;
  onReaudit: () => void;
  onOpenContract: () => void;
}) {
  const { verdict, counts } = conformity;
  if (verdict === "ok") {
    return (
      <GoCard className="border-emerald-600/40 bg-emerald-500/10">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
            <BadgeCheck className="h-7 w-7" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-lg font-bold leading-tight text-emerald-800 dark:text-emerald-300">
              OK — guia conforme
            </p>
            <p className="text-xs text-emerald-900/80 dark:text-emerald-200/80">
              Todos os campos sem pendência e {counts.rules} cláusula(s) do contrato conferida(s)
              {counts.rulesHumanConfirmed
                ? `, ${counts.rulesHumanConfirmed} por conferência humana`
                : ""}
              .
            </p>
          </div>
        </div>
      </GoCard>
    );
  }

  return (
    <GoCard className="space-y-2">
      <div className="flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${SEAL_STYLES[verdict]}`}
        >
          {verdict === "nao_conforme" ? (
            <ShieldAlert className="h-5 w-5" aria-hidden />
          ) : verdict === "reauditar" ? (
            <RefreshCw className="h-5 w-5" aria-hidden />
          ) : (
            <HelpCircle className="h-5 w-5" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Sem selo OK · {CONFORMITY_LABELS[verdict]}</p>
          <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
            {conformity.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      </div>
      {verdict === "reauditar" ? (
        <button
          type="button"
          disabled={busy}
          onClick={onReaudit}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden />
          )}
          Reauditar com o contrato atual
        </button>
      ) : null}
      {verdict === "pendente" || verdict === "nao_conforme" ? (
        <button
          type="button"
          onClick={onOpenContract}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm font-medium"
        >
          Ver cláusulas do contrato
        </button>
      ) : null}
      {verdict === "sem_contrato" ? (
        <Link
          to="/m/contratos"
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-sm font-medium"
        >
          <FileText className="h-4 w-4" aria-hidden />
          Enviar o contrato da operadora
        </Link>
      ) : null}
    </GoCard>
  );
}

const OUTCOME_ORDER = {
  nao_conforme: 0,
  verificacao_humana: 1,
  conforme: 2,
  nao_aplicavel: 3,
} as const;

function outcomeOf(r: ConformityRuleCheck): {
  label: string;
  tone: string;
  Icon: typeof CheckCircle2;
} {
  if (r.outcome === "nao_conforme" && !r.resolvedByCorrection) {
    return { label: "Não atendida", tone: "text-destructive", Icon: XCircle };
  }
  if (r.outcome === "nao_conforme") {
    return {
      label: "Corrigida",
      tone: "text-emerald-700 dark:text-emerald-400",
      Icon: CheckCircle2,
    };
  }
  if (r.outcome === "verificacao_humana") {
    return r.confirmation
      ? {
          label: "Conferida por pessoa",
          tone: "text-emerald-700 dark:text-emerald-400",
          Icon: CheckCircle2,
        }
      : { label: "Conferir na guia", tone: "text-amber-700 dark:text-amber-400", Icon: HelpCircle };
  }
  if (r.outcome === "conforme") {
    return {
      label: "Atendida",
      tone: "text-emerald-700 dark:text-emerald-400",
      Icon: CheckCircle2,
    };
  }
  return { label: "Não se aplica", tone: "text-muted-foreground", Icon: CircleSlash };
}

/** Aba "Contrato" da guia: cada cláusula aprovada e o resultado nesta guia. */
export function ContractChecksPanel({
  conformity,
  busy,
  canConfirm,
  onConfirm,
}: {
  conformity: GuideConformity;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (ruleId: string, confirmed: boolean) => void;
}) {
  const checks = [...conformity.ruleChecks].sort(
    (a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome],
  );
  const c = conformity.counts;

  if (checks.length === 0) {
    return (
      <GoCard className="text-sm text-muted-foreground">
        {conformity.reasons[0] ?? "Nenhuma cláusula de contrato conferida nesta guia."}
      </GoCard>
    );
  }

  return (
    <div className="space-y-3">
      <GoCard className="grid grid-cols-3 gap-2 text-center text-xs">
        <div>
          <p className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {c.rulesConformes + c.rulesHumanConfirmed}
          </p>
          atendidas
        </div>
        <div>
          <p className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {c.rulesHumanPending}
          </p>
          a conferir
        </div>
        <div>
          <p className="text-lg font-bold tabular-nums text-destructive">{c.rulesNaoConformes}</p>
          não atendidas
        </div>
      </GoCard>
      {checks.map((r) => (
        <RuleCheckCard
          key={r.ruleId}
          check={r}
          busy={busy}
          canConfirm={canConfirm}
          onConfirm={onConfirm}
        />
      ))}
      <p className="px-1 text-xs text-muted-foreground">
        A IA estudou o contrato e propôs como conferir cada cláusula; a regra só vale depois de
        aprovada por uma pessoa. O que a foto não permite conferir sozinho fica para você confirmar
        aqui.
      </p>
    </div>
  );
}

function RuleCheckCard({
  check,
  busy,
  canConfirm,
  onConfirm,
}: {
  check: ConformityRuleCheck;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (ruleId: string, confirmed: boolean) => void;
}) {
  const [showClause, setShowClause] = useState(false);
  const [ack, setAck] = useState(false);
  const { label, tone, Icon } = outcomeOf(check);
  const needsHuman = check.outcome === "verificacao_humana";

  return (
    <GoCard className={check.outcome === "nao_aplicavel" ? "opacity-70" : ""}>
      <p className={`flex items-center gap-1.5 text-xs font-semibold ${tone}`}>
        <Icon className="h-4 w-4" aria-hidden />
        {label}
      </p>
      <p className="mt-1 text-sm font-medium">{check.description}</p>
      <p className="mt-1 text-xs text-muted-foreground">{check.detail}</p>
      <button
        type="button"
        onClick={() => setShowClause((v) => !v)}
        className="mt-2 text-xs font-medium text-primary"
      >
        {showClause ? "Ocultar cláusula" : `Ver cláusula · ${check.clause}`}
      </button>
      {showClause ? (
        <blockquote className="mt-1 border-l-2 border-border pl-2 text-xs italic text-muted-foreground">
          “{check.citationExcerpt}”
        </blockquote>
      ) : null}

      {needsHuman && canConfirm ? (
        check.confirmation ? (
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
            <span>Conferida em {new Date(check.confirmation.at).toLocaleString("pt-BR")}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm(check.ruleId, false)}
              className="font-medium text-primary disabled:opacity-50"
            >
              Desfazer
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-2 border-t border-border pt-2">
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              Conferi na guia (e nos anexos) e ela atende a esta cláusula.
            </label>
            <button
              type="button"
              disabled={!ack || busy}
              onClick={() => onConfirm(check.ruleId, true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              Confirmar cláusula
            </button>
          </div>
        )
      ) : null}
    </GoCard>
  );
}
