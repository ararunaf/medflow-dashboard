import { useQuery } from "@tanstack/react-query";
import { getGoOverviewFn } from "@/lib/mobile/go-overview-server";
import type { GoOverview } from "@/lib/mobile/go-overview";
import { unwrap } from "@/lib/queries/result";
import { fetchProcessingCenter } from "@/modules/capture/services/processing-client";

export const GO_OVERVIEW_KEY = ["medicflow-go", "overview"] as const;
export const GO_CAPTURES_KEY = ["medicflow-go", "captures"] as const;

/** Guias de faturamento, lotes, retornos e previsão (sempre do servidor, sem cache local persistente). */
export function useGoOverview() {
  return useQuery({
    queryKey: GO_OVERVIEW_KEY,
    queryFn: async () => unwrap<GoOverview>(await getGoOverviewFn()),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** Guias fotografadas e onde estão no pipeline (OCR → leitura → auditoria → revisão). */
export function useGoCaptures() {
  return useQuery({
    queryKey: GO_CAPTURES_KEY,
    queryFn: () => fetchProcessingCenter({ limit: 200 }),
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    // Enquanto houver guia em processamento, atualiza sozinho.
    refetchInterval: (query) => {
      const counts = query.state.data?.queueCounts;
      if (!counts) return false;
      const inFlight = counts.ocr_pendente + counts.parser + counts.auditoria;
      return inFlight > 0 ? 10_000 : false;
    },
  });
}
