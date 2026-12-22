import type { Metadata } from "next";
import { Mail, Phone } from "lucide-react";
import Link from "@/components/ui/smart-link";
import { FacebookIcon, InstagramIcon, WhatsAppIcon } from "@/components/brand/social-icons";
import { pageAlternates, pageLocale, type LangParams } from "@/i18n/server";
import { formatTunisianPhone, instagramHandle, normalizeTunisianPhone, whatsappLink } from "@/lib/tunisia";
import { getSettings } from "@/server/settings";

export async function generateMetadata({ params }: LangParams): Promise<Metadata> {
  const { locale, t } = await pageLocale(params);
  return { title: t.contact.title, description: t.meta.contact, alternates: pageAlternates(locale, "/contact") };
}

export default async function ContactPage({ params }: LangParams) {
  const { t, href } = await pageLocale(params);
  const s = await getSettings();
  const channels = [
    s.phone && { icon: Phone, label: t.contact.phone, value: s.phone, href: `tel:${s.phone.replace(/\s/g, "")}`, ltr: true },
    s.email && { icon: Mail, label: t.contact.email, value: s.email, href: `mailto:${s.email}`, ltr: true },
    s.instagram && { icon: InstagramIcon, label: t.contact.instagram, value: instagramHandle(s.instagram), href: s.instagram, ltr: true, external: true },
    s.facebook && { icon: FacebookIcon, label: t.contact.facebook, value: "Mishkat", href: s.facebook, ltr: true, external: true },
  ].filter(Boolean) as { icon: React.ComponentType<{ className?: string }>; label: string; value: string; href: string; ltr?: boolean; external?: boolean }[];

  return (
    <div className="container-page py-10 md:py-16">
      <div className="max-w-2xl">
        <h1 className="text-4xl md:text-5xl">{t.contact.title}</h1>
        <p className="mt-3 text-lg text-paper/80">{t.contact.lead}</p>
      </div>

      <div className="mt-10 grid gap-10 md:grid-cols-[1fr_1.2fr]">
        {s.whatsapp ? (
          <div className="on-dark flex flex-col justify-between gap-8 rounded-3xl border border-paper/10 bg-ink-soft p-8 text-paper">
            <div>
              <WhatsAppIcon className="size-10 text-gold" />
              <p className="mt-5 font-display text-3xl text-gold">{t.contact.whatsapp}</p>
              <p className="mt-2 text-paper/75">{t.contact.whatsappLead}</p>
            </div>
            <a
              href={whatsappLink(s.whatsapp, t.contact.whatsappMessage)}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-14 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-gold px-6 text-lg font-semibold text-ink hover:bg-gold-light"
            >
              <WhatsAppIcon className="size-5" />
              <span dir="ltr" className="tabular">
                {/* The WhatsApp number itself (not the phone number, which may differ). */}
                {normalizeTunisianPhone(s.whatsapp) ? `+216 ${formatTunisianPhone(normalizeTunisianPhone(s.whatsapp)!)}` : s.whatsapp}
              </span>
            </a>
          </div>
        ) : null}

        <ul className="grid gap-2">
          {channels.map((c) => (
            <li key={c.label}>
              <a
                href={c.href}
                {...(c.external ? { target: "_blank", rel: "noopener" } : {})}
                className="flex min-h-20 items-center gap-4 rounded-[var(--radius-md)] bg-mist px-5 py-4 transition-colors hover:bg-line/60 hover:[&_.value]:underline"
              >
                <c.icon aria-hidden className="size-6 shrink-0 text-gold-deep" />
                <span className="flex-1">
                  <span className="block text-sm text-muted">{c.label}</span>
                  <span dir={c.ltr ? "ltr" : undefined} className="value block break-all text-lg font-semibold">
                    {c.value}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-12 text-muted">
        {t.contact.moreLead}{" "}
        <Link href={href("/faq")} className="font-semibold text-gold-light underline underline-offset-4">
          {t.nav.faq}
        </Link>{" "}
        {t.contact.moreAnd}
        {t.contact.moreAnd.length > 1 ? " " : ""}
        <Link href={href("/policies/delivery")} className="font-semibold text-gold-light underline underline-offset-4">
          {t.policies.delivery}
        </Link>
        .
      </p>
    </div>
  );
}
