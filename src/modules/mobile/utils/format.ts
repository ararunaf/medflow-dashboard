const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatBRL(value: number | null | undefined): string {
  return BRL.format(Number(value ?? 0));
}

/** "2026-11-10" ou ISO completo → "10/11/2026". */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "2026-11-01" → "nov/2026". */
export function formatCompetence(value: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(value);
  if (!m) return value;
  const months = [
    "jan",
    "fev",
    "mar",
    "abr",
    "mai",
    "jun",
    "jul",
    "ago",
    "set",
    "out",
    "nov",
    "dez",
  ];
  return `${months[Number(m[2]) - 1] ?? m[2]}/${m[1]}`;
}

export const GUIDE_TYPE_LABELS: Record<string, string> = {
  consulta: "Consulta",
  sadt: "SP/SADT",
  sp_sadt: "SP/SADT",
  honorario_individual: "Honorário individual",
  honorario: "Honorário",
  internacao: "Internação",
  resumo_internacao: "Resumo de internação",
  odontologia: "Odontologia",
};

/** Aceita o tipo do faturamento ("sadt") e o da captura ("guia_sadt"). */
export function guideTypeLabel(
  type: string | null | undefined,
  fallback = "Tipo não identificado",
): string {
  if (!type) return fallback;
  const key = type.replace(/^guia_/, "");
  return GUIDE_TYPE_LABELS[key] ?? GUIDE_TYPE_LABELS[type] ?? key.replace(/_/g, " ");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
