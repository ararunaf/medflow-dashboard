/**
 * Lembra que a pessoa usa o MedicFlow Go neste aparelho, para o login (que
 * hoje sempre vai para "/") devolvê-la ao app mobile e não ao painel completo.
 * Guarda só um sinalizador — nenhum dado de paciente ou sessão.
 */
const KEY = "medicflow:go-app";

export function rememberGoApp(): void {
  try {
    window.localStorage.setItem(KEY, "1");
  } catch {
    /* modo privado/sem storage: segue sem lembrar */
  }
}

export function forgetGoApp(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* idem */
  }
}

/** Após o login: abrir o app mobile? Só se ele foi usado aqui E o app está instalado/tela estreita. */
export function shouldResumeGoApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.localStorage.getItem(KEY) !== "1") return false;
  } catch {
    return false;
  }
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const narrow = window.matchMedia?.("(max-width: 767px)").matches ?? false;
  return standalone || narrow;
}
