"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { trackMetaEvent } from "@/lib/meta-pixel-events";

export default function RegistrationTracker() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (searchParams.get("perfil") === "completo") {
      trackMetaEvent("CompleteRegistration");
      const resto = new URLSearchParams(searchParams);
      resto.delete("perfil");
      const query = resto.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return null;
}
