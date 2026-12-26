import { tunisDay } from "@/lib/stats";

/** From this many days (Tunis calendar) an order still "new" counts as old in the dashboard's list. */
export const OLD_AFTER_DAYS = 3;

/** Calendar days between an order's day and today, Tunis time: 0 today, 1 yesterday. */
export function daysOld(createdAt: Date, now = new Date()) {
  return Math.max(0, Math.round((Date.parse(tunisDay(now)) - Date.parse(tunisDay(createdAt))) / 86_400_000));
}

/** Still waiting for its confirmation call after OLD_AFTER_DAYS: it stays in the list, set apart from the fresh ones. */
export function isOldNew(order: { status: string; createdAt: Date }, now = new Date()) {
  return order.status === "new" && daysOld(order.createdAt, now) >= OLD_AFTER_DAYS;
}

/** "عندو 4 أيام", "عندو 12 يوم" */
export function ageLabel(days: number) {
  return `عندو ${days} ${days <= 10 ? "أيام" : "يوم"}`;
}
