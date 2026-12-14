import { createFileRoute } from "@tanstack/react-router";
import { ForgotPasswordScreen } from "@/components/auth/forgot-password-screen";
import { brandPageTitle } from "@/lib/assets";

export const Route = createFileRoute("/login_/esqueci-senha")({
  head: () => ({
    meta: [
      { title: brandPageTitle("Recuperar senha") },
      { name: "description", content: "Solicite a redefinição da sua senha no MedicFlow-AI." },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  return <ForgotPasswordScreen variant="panel" />;
}
