import { SignIn } from "@clerk/nextjs";
import { headers } from "next/headers";
import { appDelNavegador, plataformaMovil } from "@/lib/navegador-app";
import AvisoNavegadorApp, { appearanceSinGoogle } from "@/components/auth/aviso-navegador-app";

export default async function IniciarSesionPage({ searchParams }: { searchParams: Promise<{ enapp?: string }> }) {
  // ?enapp=1 solo en local, para ver cómo queda sin abrir Instagram.
  const prueba = process.env.NODE_ENV === "development" && (await searchParams).enapp ? "Instagram" : null;
  const ua = (await headers()).get("user-agent");
  const app = prueba ?? appDelNavegador(ua);
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-6 px-4 py-16">
      {app && <AvisoNavegadorApp app={app} plataforma={plataformaMovil(ua)} modo="entrar" />}
      <SignIn
        path="/iniciar-sesion"
        signUpUrl="/crear-cuenta"
        fallbackRedirectUrl="/"
        appearance={app ? appearanceSinGoogle : undefined}
      />
    </div>
  );
}
