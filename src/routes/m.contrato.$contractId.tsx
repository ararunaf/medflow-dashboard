import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import { GoContractReviewPage } from "@/modules/mobile/pages/GoContractReviewPage";

export const Route = createFileRoute("/m/contrato/$contractId")({
  head: () => ({ meta: [{ title: `Regras do contrato — ${GO_BRANDING.name}` }] }),
  component: GoContractReviewRoute,
});

function GoContractReviewRoute() {
  const { contractId } = Route.useParams();
  return <GoContractReviewPage key={contractId} contractId={contractId} />;
}
