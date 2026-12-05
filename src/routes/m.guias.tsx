import { createFileRoute } from "@tanstack/react-router";
import { GO_BRANDING } from "@/lib/assets";
import {
  GO_GUIDE_FILTERS,
  GoGuidesPage,
  type GoGuideFilter,
} from "@/modules/mobile/pages/GoGuidesPage";

export const Route = createFileRoute("/m/guias")({
  validateSearch: (search: Record<string, unknown>): { filtro: GoGuideFilter } => ({
    filtro:
      typeof search.filtro === "string" &&
      (GO_GUIDE_FILTERS as readonly string[]).includes(search.filtro)
        ? (search.filtro as GoGuideFilter)
        : "todas",
  }),
  head: () => ({ meta: [{ title: `Guias — ${GO_BRANDING.name}` }] }),
  component: GoGuidesRoute,
});

function GoGuidesRoute() {
  const { filtro } = Route.useSearch();
  return <GoGuidesPage filter={filtro} />;
}
