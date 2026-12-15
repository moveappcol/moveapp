import { SignUp } from "@clerk/nextjs";
import { headers } from "next/headers";
import { appDelNavegador, plataformaMovil } from "@/lib/navegador-app";
import AvisoNavegadorApp, { appearanceSinGoogle } from "@/components/auth/aviso-navegador-app";

export default async function CrearCuentaPage({ searchParams }: { searchParams: Promise<{ enapp?: string }> }) {
  // ?enapp=1 solo en local, para ver cómo queda sin abrir Instagram.
  const prueba = process.env.NODE_ENV === "development" && (await searchParams).enapp ? "Instagram" : null;
  const ua = (await headers()).get("user-agent");
  const app = prueba ?? appDelNavegador(ua);
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-6 px-4 py-16">
      {app && <AvisoNavegadorApp app={app} plataforma={plataformaMovil(ua)} modo="crear" />}
      <div className="w-full max-w-sm rounded-2xl border border-move-green/10 bg-move-green/[0.03] p-4">
        <p className="font-heading text-sm font-semibold text-move-green">
          Requisitos de la contraseña
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-4 font-body text-xs text-move-green/70">
          <li>Mínimo 8 caracteres.</li>
          <li>No puede ser una contraseña común ni haber aparecido en una filtración de seguridad conocida.</li>
          <li>Se recomienda combinar letras, números y símbolos, y evitar palabras comunes.</li>
        </ul>
      </div>

      <SignUp
        path="/crear-cuenta"
        signInUrl="/iniciar-sesion"
        fallbackRedirectUrl="/completar-perfil"
        appearance={app ? appearanceSinGoogle : undefined}
      />
    </div>
  );
}
