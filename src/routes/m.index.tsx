import { createFileRoute } from "@tanstack/react-router";
import { GoHomePage } from "@/modules/mobile/pages/GoHomePage";

export const Route = createFileRoute("/m/")({
  component: GoHomePage,
});
