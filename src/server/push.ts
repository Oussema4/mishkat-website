import "server-only";
import { eq, inArray } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/db";
import { driverPushSubscriptions, orderItems, orders } from "@/db/schema";
import { formatTND } from "@/lib/money";

/*
 * Order notifications on the delivery person's phone (Web Push). The keys come from the Vercel
 * variables VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT; without them nothing is sent and
 * the driver app does not offer notifications. A failure is only logged: the order is saved and
 * shows in his list anyway.
 */

export function pushPublicKey(): string | null {
  const key = process.env.VAPID_PUBLIC_KEY;
  return key && process.env.VAPID_PRIVATE_KEY ? key : null;
}

let configured = false;
function configure() {
  if (configured) return true;
  const publicKey = pushPublicKey();
  if (!publicKey) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://www.mishkattn.com", publicKey, process.env.VAPID_PRIVATE_KEY!);
  configured = true;
  return true;
}

export type PushMessage = { title: string; body: string; url: string; tag?: string };

/** Sends one message to every phone of this driver; phones the push service no longer knows are forgotten. */
export async function pushToDriver(driverId: number, message: PushMessage) {
  if (!configure()) return 0;
  const subs = await db.select().from(driverPushSubscriptions).where(eq(driverPushSubscriptions.driverId, driverId));
  const gone: number[] = [];
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(message), {
          TTL: 24 * 60 * 60,
          urgency: "high",
        });
        sent++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(s.id);
        else console.error("Driver push failed", status ?? err);
      }
    }),
  );
  if (gone.length) await db.delete(driverPushSubscriptions).where(inArray(driverPushSubscriptions.id, gone));
  return sent;
}

/** "طلب جديد: Name · Governorate · 67 د.ت (سبيلي × 1)" for an order just given to this driver. */
export async function notifyDriverOfOrder(driverId: number, orderId: number) {
  try {
    const [order] = await db
      .select({ firstName: orders.firstName, lastName: orders.lastName, governorate: orders.governorate, total: orders.total })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!order) return;
    const items = await db.select({ name: orderItems.productName, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, orderId));
    const who = `${order.firstName} ${order.lastName}`.trim();
    await pushToDriver(driverId, {
      title: "طلب جديد في الليستة متاعك",
      body: `${who} · ${order.governorate} · ${formatTND(order.total)}\n${items.map((i) => `${i.name} × ${i.quantity}`).join("، ")}`,
      url: "/driver",
      tag: `order-${orderId}`,
    });
  } catch (err) {
    console.error("Driver order notification failed", err);
  }
}
