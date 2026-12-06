import { eq } from "drizzle-orm";
import Image from "next/image";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { drivers, orderItems, orders } from "@/db/schema";
import { BRAND_IMAGES } from "@/lib/brand-images";
import { formatTND } from "@/lib/money";
import { tunisDay } from "@/lib/stats";
import { formatTunisianPhone } from "@/lib/tunisia";
import { requireAdmin } from "@/server/auth";
import { getSettings } from "@/server/settings";
import { PrintBar } from "./print-bar";

export const metadata = { title: "بون ليفريزون" };

/**
 * The order's delivery note (bon de livraison, not an invoice) on a 10 × 15 cm thermal label (the usual size of shipping-label printers): who it goes
 * to, what is in it, and the amount to collect, big. Pure black on white (thermal printers have no
 * grey) and thick strokes so it stays sharp at 203 dpi. Opens the print dialog by itself.
 */
export default async function PrintOrderPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [[order], items, settings] = await Promise.all([
    db.select().from(orders).where(eq(orders.id, id)).limit(1),
    db.select().from(orderItems).where(eq(orderItems.orderId, id)),
    getSettings(),
  ]);
  if (!order) notFound();
  const [driver] = order.driverId ? await db.select({ name: drivers.name }).from(drivers).where(eq(drivers.id, order.driverId)).limit(1) : [];

  const logo = BRAND_IMAGES["mishkat-ink"];
  const [y, m, d] = tunisDay(order.createdAt).split("-");
  const name = `${order.firstName} ${order.lastName}`.trim();
  const place = [order.city, order.governorate].filter(Boolean).join("، ");
  const site = "mishkattn.com";

  return (
    <>
      <style>{`
        @page { size: 100mm 150mm; margin: 0; }
        html, body { background: #e9e6df; }
        @media print {
          html, body { background: #fff; }
          .no-print { display: none !important; }
          .label { margin: 0 !important; box-shadow: none !important; }
        }
        .label * { color: #000; }
      `}</style>
      <PrintBar orderId={order.id} />

      <article
        className="label mx-auto my-6 flex h-[150mm] w-[100mm] flex-col overflow-hidden bg-white px-[5mm] pt-[4.5mm] pb-[4mm] text-black shadow-[0_8px_30px_rgb(0_0_0/0.15)] print:my-0"
        style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}
      >
        {/* Brand and order number */}
        <header className="flex items-start justify-between gap-3 border-b-[0.9mm] border-black pb-[2.5mm]">
          <div>
            <Image src={logo.src} alt="مشكاة" width={logo.width} height={logo.height} priority className="h-[10mm] w-auto" />
            <p className="mt-[1.2mm] text-[8.5pt] font-semibold">ألعاب تعليمية إسلامية</p>
          </div>
          <div className="text-end" dir="ltr">
            <p className="text-[7.5pt] font-bold tracking-[0.12em]">BON DE LIVRAISON</p>
            <p className="text-[13pt] leading-tight font-bold tabular">{order.reference}</p>
            <p className="text-[9pt] font-semibold tabular">{`${d}/${m}/${y}`}</p>
          </div>
        </header>

        {/* Customer */}
        <section className="mt-[3mm] rounded-[2mm] border-[0.6mm] border-black px-[3.5mm] py-[2.5mm]">
          <p className="text-[8.5pt] font-semibold">إلى الحريف</p>
          <p className="text-[15pt] leading-snug font-bold">{name}</p>
          <p className="text-[19pt] leading-tight font-bold tabular" dir="ltr" style={{ textAlign: "right" }}>
            {formatTunisianPhone(order.phone)}
          </p>
          <p className="mt-[1mm] text-[11pt] leading-snug font-bold">{place}</p>
          <p className="text-[10.5pt] leading-snug font-medium">{order.address}</p>
        </section>

        {order.note ? (
          <p className="mt-[2mm] border-s-[1mm] border-black ps-[2mm] text-[9pt] leading-snug font-medium">
            <span className="font-bold">ملاحظة: </span>
            {order.note}
          </p>
        ) : null}

        {/* What is in the parcel */}
        <table className="mt-[3mm] w-full border-collapse text-[10pt]">
          <thead>
            <tr className="border-b-[0.6mm] border-black text-[8.5pt]">
              <th className="pb-[1mm] text-start font-semibold">المنتوج</th>
              <th className="pb-[1mm] text-center font-semibold">الكمية</th>
              <th className="pb-[1mm] text-end font-semibold">السوم</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b-[0.3mm] border-black">
                <td className="py-[1.6mm] font-bold">{i.productName}</td>
                <td className="py-[1.6mm] text-center text-[12pt] font-bold tabular">× {i.quantity}</td>
                <td className="py-[1.6mm] text-end font-bold whitespace-nowrap tabular">{formatTND(i.lineTotal)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2} className="pt-[1.6mm] font-medium">
                التوصيل
              </td>
              <td className="pt-[1.6mm] text-end font-bold whitespace-nowrap tabular">{order.deliveryFee > 0 ? formatTND(order.deliveryFee) : "بلاش"}</td>
            </tr>
          </tbody>
        </table>

        {driver ? (
          <p className="mt-[2mm] text-[9.5pt] font-semibold">
            يوصّلها: <span className="font-bold">{driver.name}</span>
          </p>
        ) : null}
        {order.maystroTracking ? (
          <p className="mt-[2mm] text-[9pt] font-semibold" dir="ltr" style={{ textAlign: "right" }}>
            Maystro · <span className="font-bold tabular">{order.maystroTracking}</span>
          </p>
        ) : null}

        {/* The amount the courier collects: what matters most at the door */}
        <section className="mt-auto rounded-[2mm] bg-black px-[4mm] py-[3mm]" style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11pt] leading-tight font-bold !text-white">المبلغ للخلاص</p>
              <p className="text-[8pt] font-medium !text-white">الدفع عند الاستلام</p>
            </div>
            <p className="text-[22pt] leading-none font-bold whitespace-nowrap !text-white tabular">{formatTND(order.total)}</p>
          </div>
        </section>

        <footer className="mt-[2.5mm] flex items-center justify-between text-[8.5pt] font-semibold">
          <span>شكرًا على ثقتكم</span>
          <span dir="ltr" className="tabular">
            {site} · {settings.phone}
          </span>
        </footer>
      </article>
    </>
  );
}
