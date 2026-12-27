"use server";

/**
 * Driver app actions. Each one re-checks the driver's session and that the order is his:
 * server actions are public endpoints.
 */
import { and, desc, eq, gte, notInArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { driverPushSubscriptions, drivers, ORDER_STATUSES, orders, orderStatusHistory, type OrderStatus } from "@/db/schema";
import { DRIVER_COOKIE, driverCookieOptions, hashDriverCode, signDriverSession } from "@/lib/driver-session";
import { MAX_SEQUENCE } from "@/lib/driver-order";
import { parsePostponeDay } from "@/lib/postpone";
import { changeOrderStatus } from "@/server/order-core";
import { clientIp, hit } from "@/server/rate-limit";
import { driverLabel, forgetSequencePlace, requireDriver, saveDriverSequence } from "@/server/driver";
import { pushToDriver } from "@/server/push";

export type DriverLoginState = { error?: string };

export async function driverLogin(_prev: DriverLoginState, form: FormData): Promise<DriverLoginState> {
  const code = String(form.get("code") ?? "").slice(0, 40);
  // A code is about 40 bits: a few wrong tries per hour from one connection is all it gets.
  const { allowed } = await hit(db, { key: `driver-login:${clientIp(await headers())}`, max: 8, windowMs: 60 * 60 * 1000 });
  if (!allowed) return { error: "جرّبت برشا مرّات. استنّى ساعة وعاود، ولا اطلب كود جديد من المتجر." };
  if (code.replace(/[^0-9a-z]/gi, "").length !== 8) return { error: "الكود فيه 8 حروف وأرقام، كيما K7P2-9XQM." };
  const [driver] = await db
    .select({ id: drivers.id, active: drivers.active, version: drivers.sessionVersion })
    .from(drivers)
    .where(eq(drivers.accessCodeHash, hashDriverCode(code)))
    .limit(1);
  if (!driver || !driver.active) return { error: "الكود موش صحيح. ثبّت فيه ولا اطلب كود جديد من المتجر." };
  const store = await cookies();
  store.set(DRIVER_COOKIE, await signDriverSession(driver.id, driver.version), driverCookieOptions);
  redirect("/driver");
}

export async function driverLogout() {
  const store = await cookies();
  store.delete(DRIVER_COOKIE);
  redirect("/driver/login");
}

export type MarkState = { error?: string };

/** One of the five marks on an order still with the driver ("postponed" comes with its day). */
export async function markOrder(_prev: MarkState, form: FormData): Promise<MarkState> {
  const driver = await requireDriver();
  const orderId = Number(form.get("orderId"));
  const mark = String(form.get("mark"));
  if (!Number.isInteger(orderId) || orderId <= 0 || !["onWay", "delivered", "noAnswer", "postponed", "cancelled"].includes(mark)) return { error: "صار مشكل، عاود جرّب." };
  const [order] = await db
    .select({ id: orders.id, status: orders.status })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.driverId, driver.id), notInArray(orders.status, ["delivered", "cancelled"])))
    .limit(1);
  if (!order) return { error: "الطلب هذا ما عادش عندك. حدّث الصفحة." };

  if (mark === "postponed") {
    const until = parsePostponeDay(form.get("until"));
    if (!until) return { error: "اختار النهار اللي تأجّل ليه (من اليوم لـ 3 شهر)." };
    if (order.status !== "postponed") {
      const result = await changeOrderStatus(db, order.id, "postponed", { id: null, name: driverLabel(driver.name) });
      if (!result.ok) return { error: result.message };
    }
    await db.update(orders).set({ postponedUntil: until, updatedAt: new Date() }).where(eq(orders.id, order.id));
    await forgetSequencePlace(order.id);
  } else if (mark === "onWay") {
    // He called the customer and is heading there: the order is out for delivery.
    await db.update(orders).set({ onWayAt: new Date(), updatedAt: new Date() }).where(eq(orders.id, order.id));
    if (order.status !== "shipped") {
      const result = await changeOrderStatus(db, order.id, "shipped", { id: null, name: driverLabel(driver.name) });
      if (!result.ok) return { error: result.message };
    }
  } else if (mark === "noAnswer") {
    await db
      .update(orders)
      .set({ noAnswerCount: sql`${orders.noAnswerCount} + 1`, noAnswerAt: new Date(), updatedAt: new Date() })
      .where(eq(orders.id, order.id));
  } else {
    const result = await changeOrderStatus(db, order.id, mark as "delivered" | "cancelled", { id: null, name: driverLabel(driver.name) });
    if (!result.ok) return { error: result.message };
  }
  revalidatePath("/driver");
  revalidatePath("/admin", "layout");
  revalidatePath("/(store)/[lang]", "layout");
  return {};
}

/** Saves the order he arranged his deliveries in (ids of his own open orders; anything else is ignored). */
export async function saveOrderSequence(ids: unknown): Promise<{ ok: boolean }> {
  const driver = await requireDriver();
  if (!Array.isArray(ids) || ids.length > MAX_SEQUENCE || !ids.every((id) => Number.isInteger(id) && id > 0)) return { ok: false };
  await saveDriverSequence(driver.id, ids as number[]);
  return { ok: true };
}

/** Takes back a "delivered" or "cancelled" the driver tapped by mistake (his own, in the last day). */
export async function undoMark(form: FormData) {
  const driver = await requireDriver();
  const orderId = Number(form.get("orderId"));
  if (!Number.isInteger(orderId) || orderId <= 0) return;
  const [order] = await db.select({ id: orders.id, status: orders.status, driverId: orders.driverId }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order || order.driverId !== driver.id) return;
  const [last] = await db
    .select({ fromStatus: orderStatusHistory.fromStatus, toStatus: orderStatusHistory.toStatus, adminName: orderStatusHistory.adminName })
    .from(orderStatusHistory)
    .where(and(eq(orderStatusHistory.orderId, order.id), gte(orderStatusHistory.createdAt, new Date(Date.now() - 24 * 3_600_000))))
    .orderBy(desc(orderStatusHistory.id))
    .limit(1);
  const back = last?.fromStatus as OrderStatus | null | undefined;
  if (!last || last.adminName !== driverLabel(driver.name) || last.toStatus !== order.status || !back || !ORDER_STATUSES.includes(back)) return;
  await changeOrderStatus(db, order.id, back, { id: null, name: driverLabel(driver.name) });
  revalidatePath("/driver");
  revalidatePath("/admin", "layout");
  revalidatePath("/(store)/[lang]", "layout");
}

/**
 * Saves this phone's notification subscription (Web Push) for the signed-in driver, so new orders
 * given to him show as notifications. Only the push service's address and keys are kept.
 */
export async function savePushSubscription(input: unknown): Promise<{ ok: boolean }> {
  const driver = await requireDriver();
  const sub = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof sub.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub.keys?.auth === "string" ? sub.keys.auth : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return { ok: false };
  await db
    .insert(driverPushSubscriptions)
    .values({ driverId: driver.id, endpoint, p256dh, auth })
    .onConflictDoUpdate({ target: driverPushSubscriptions.endpoint, set: { driverId: driver.id, p256dh, auth } });
  return { ok: true };
}

/** Forgets this phone's subscription (notifications turned off in the app). */
export async function removePushSubscription(endpoint: unknown): Promise<void> {
  const driver = await requireDriver();
  if (typeof endpoint !== "string") return;
  await db.delete(driverPushSubscriptions).where(and(eq(driverPushSubscriptions.driverId, driver.id), eq(driverPushSubscriptions.endpoint, endpoint)));
}

/** A test notification to the driver's own phones, from the button next to "notifications on". */
export async function testPush(): Promise<{ sent: number }> {
  const driver = await requireDriver();
  const { allowed } = await hit(db, { key: `driver-push-test:${driver.id}`, max: 10, windowMs: 60 * 60 * 1000 });
  if (!allowed) return { sent: 0 };
  const sent = await pushToDriver(driver.id, { title: "تجربة التنبيهات", body: "التنبيهات خدّامة: كي يتزادلك طلب يجيك إشعار كيما هذا.", url: "/driver", tag: "test" });
  return { sent };
}
