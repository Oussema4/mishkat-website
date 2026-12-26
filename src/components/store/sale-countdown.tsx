"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/client";
import { timeLeft } from "@/lib/sale";

/**
 * Big countdown to the end of the sale, under the price. The page is pre-built, so the numbers start
 * as dashes (same size, nothing moves) and the visitor's browser fills them in. Gone when time is up.
 * In the Sabili box's blue with yellow glass tiles, so it stands out from the gold of the rest of the page.
 */
export function SaleCountdown({ endsAt }: { endsAt: number }) {
  const { t } = useI18n();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const left = now === null ? null : timeLeft(endsAt, now);
  if (now !== null && !left) return null;

  const units = [
    { label: t.product.saleDays, value: left?.days },
    { label: t.product.saleHours, value: left?.hours },
    { label: t.product.saleMinutes, value: left?.minutes },
    { label: t.product.saleSeconds, value: left?.seconds },
  ];

  return (
    <div role="timer" aria-labelledby="sale-ends" className="mt-5 rounded-[var(--radius-lg)] sale-pane px-3 py-4 text-center sm:px-5">
      <p id="sale-ends" className="text-xl font-bold text-white md:text-2xl">
        {t.product.saleEndsIn}
      </p>
      <div className="mt-3 grid grid-cols-4 gap-2 sm:gap-3">
        {units.map(({ label, value }) => (
          <div key={label} className="rounded-[var(--radius-md)] sale-tile px-1 pt-2.5 pb-2 text-ink">
            <span className="block text-4xl leading-none font-bold tabular md:text-5xl">{value === undefined ? "--" : String(value).padStart(2, "0")}</span>
            <span className="mt-1.5 block text-sm leading-tight font-semibold">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
