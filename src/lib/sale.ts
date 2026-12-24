/** End of Sabili's current sale: 27 December 2026, 23:59 in Tunisia (UTC+1 all year). */
export const SALE_ENDS_AT = Date.parse("2026-12-27T23:59:00+01:00");

/** What is left until `end`, cut into days, hours, minutes and seconds; null once it has passed. */
export function timeLeft(end: number, now: number) {
  const total = Math.ceil((end - now) / 1000);
  if (total <= 0) return null;
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor(total / 3600) % 24,
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60,
  };
}
