import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ContractRuleProposalView,
  OperatorContractSummary,
} from "@/lib/capture/contract/review/contract-rule-review-service";
import {
  approveAllPendingContractRules,
  fetchContractRuleProposals,
  fetchOperatorContractsForReview,
  submitContractRuleReview,
} from "@/modules/capture/services/contract-rule-review-client";
import { requestGuideContractReaudit } from "@/modules/capture/services/review-client";
import { GO_CAPTURES_KEY } from "./useGoData";

export const GO_CONTRACTS_KEY = ["medicflow-go", "contracts"] as const;

export function useGoContracts() {
  return useQuery<OperatorContractSummary[]>({
    queryKey: GO_CONTRACTS_KEY,
    queryFn: fetchOperatorContractsForReview,
    staleTime: 15_000,
  });
}

export function useGoContractProposals(contractId: string) {
  const queryClient = useQueryClient();
  const key = useMemo(() => [...GO_CONTRACTS_KEY, "proposals", contractId] as const, [contractId]);
  const query = useQuery<ContractRuleProposalView[]>({
    queryKey: key,
    queryFn: () => fetchContractRuleProposals(contractId),
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: GO_CONTRACTS_KEY });
    void queryClient.invalidateQueries({ queryKey: GO_CAPTURES_KEY });
  }, [queryClient]);

  const decide = useCallback(
    async (proposalId: string, decision: "approved" | "rejected") => {
      setBusyId(proposalId);
      setError(null);
      try {
        const result = await submitContractRuleReview({ proposalId, decision });
        queryClient.setQueryData<ContractRuleProposalView[]>(key, (prev) =>
          prev?.map((p) => (p.id === result.proposal.id ? result.proposal : p)),
        );
        invalidate();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyId(null);
      }
    },
    [key, invalidate, queryClient],
  );

  const approveAll = useCallback(async () => {
    setBusyId("*");
    setError(null);
    try {
      const r = await approveAllPendingContractRules(contractId);
      if (r.failed > 0) setError(`${r.failed} regra(s) não foram aprovadas — tente de novo.`);
      await query.refetch();
      invalidate();
      return r;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusyId(null);
    }
  }, [contractId, invalidate, query]);

  return { ...query, busyId, actionError: error, decide, approveAll };
}

/**
 * Reaudita, uma a uma, as guias cujo selo ficou desatualizado depois de uma
 * mudança de regra (ou que estavam sem contrato). Sem OCR de novo.
 */
export function useReauditGuides() {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(
    null,
  );
  const run = useCallback(
    async (sessionIds: string[]) => {
      let failed = 0;
      setProgress({ done: 0, total: sessionIds.length, failed });
      for (const [i, id] of sessionIds.entries()) {
        try {
          await requestGuideContractReaudit(id);
        } catch {
          failed += 1;
        }
        setProgress({ done: i + 1, total: sessionIds.length, failed });
      }
      await queryClient.invalidateQueries({ queryKey: GO_CAPTURES_KEY });
    },
    [queryClient],
  );
  return { progress, run, running: progress != null && progress.done < progress.total };
}
