"use client";

import { ArrowRight, Printer } from "lucide-react";
import Link from "@/components/ui/smart-link";
import { useEffect } from "react";

/** Screen-only bar above the label; the print dialog opens once the logo and fonts are ready. */
export function PrintBar({ orderId }: { orderId: number }) {
  useEffect(() => {
    // "?auto=0": show the label without opening the print dialog (to look at it first).
    if (new URLSearchParams(window.location.search).get("auto") === "0") return;
    let cancelled = false;
    const images = Array.from(document.images).map((img) => (img.complete ? Promise.resolve() : new Promise((r) => img.addEventListener("load", r, { once: true }))));
    void Promise.all([document.fonts.ready, ...images]).then(() => {
      if (!cancelled) setTimeout(() => window.print(), 150);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="no-print mx-auto mt-4 flex w-[100mm] max-w-full items-center justify-between gap-2">
      <Link href={`/admin/orders/${orderId}`} className="inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-md)] px-3 text-sm font-medium text-ink hover:bg-paper">
        <ArrowRight aria-hidden className="size-4" />
        رجوع للطلب
      </Link>
      <button
        type="button"
        onClick={() => window.print()}
        className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] bg-ink px-5 font-bold text-paper"
      >
        <Printer aria-hidden className="size-4" />
        اطبع
      </button>
    </div>
  );
}
