import type { Metadata } from "next";
import ContactSection from "@/components/landing/contact-section";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";

export const metadata: Metadata = {
  title: "Contacto | UNIQUE",
  description: "Escríbenos: dudas, soporte o si tienes un gimnasio y quieres ser parte de UNIQUE.",
  alternates: { canonical: "/contacto" },
};

/** Contacto en su propia página: salió del inicio para dejarlo corto. */
export default async function ContactoPage() {
  const dict = getDictionary(await getLocale());
  return <ContactSection t={dict.home.contact} />;
}
