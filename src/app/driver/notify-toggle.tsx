"use client";

import { Bell, BellOff, BellRing, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { removePushSubscription, savePushSubscription, testPush } from "./actions";

type State = "loading" | "unsupported" | "denied" | "off" | "on" | "working";

/** The server's public key (base64url) as the bytes PushManager.subscribe wants. */
function keyBytes(base64url: string) {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

async function driverRegistration() {
  return (await navigator.serviceWorker.getRegistration("/driver")) ?? (await navigator.serviceWorker.register("/driver-sw.js", { scope: "/driver" }));
}

/**
 * Order notifications on this phone: a button to turn them on (Android asks once), then a short
 * "on" line with a test button. The phone's subscription is saved for the signed-in driver only.
 */
export function NotifyToggle({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("loading");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
    if (Notification.permission === "denied") return setState("denied");
    driverRegistration()
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (sub && Notification.permission === "granted") {
          // Saved again on each visit: keeps it tied to this driver even if the server forgot it.
          void savePushSubscription(sub.toJSON());
          setState("on");
        } else setState("off");
      })
      .catch(() => setState("off"));
  }, []);

  const enable = async () => {
    setState("working");
    setNote("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setState(permission === "denied" ? "denied" : "off");
      const reg = await driverRegistration();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const saved = await savePushSubscription(sub.toJSON());
      setState(saved.ok ? "on" : "off");
      if (!saved.ok) setNote("ما تسجّلتش، عاود جرّب.");
    } catch {
      setState("off");
      setNote("ما نجمتش نفعّل التنبيهات في التليفون هذا.");
    }
  };

  const disable = async () => {
    setState("working");
    try {
      const sub = await (await driverRegistration()).pushManager.getSubscription();
      if (sub) {
        await removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
    } finally {
      setState("off");
    }
  };

  const test = async () => {
    setNote("");
    const { sent } = await testPush();
    setNote(sent > 0 ? "تبعث: لازم يجيك إشعار توّا." : "ما تبعثش، سكّر التنبيهات وعاود فعّلها.");
  };

  if (state === "loading" || state === "unsupported") return null;

  if (state === "on") {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-md)] bg-paper px-4 py-2.5 text-sm shadow-[var(--shadow-soft)]">
        <BellRing aria-hidden className="size-4 text-success" />
        <span className="font-medium">التنبيهات خدّامة</span>
        <button type="button" onClick={test} className="min-h-9 font-medium underline underline-offset-4">
          جرّب
        </button>
        <button type="button" onClick={disable} className="min-h-9 text-muted underline underline-offset-4">
          حبّسها
        </button>
        {note ? <span className="w-full text-muted">{note}</span> : null}
      </div>
    );
  }

  if (state === "denied") {
    return (
      <p className="mt-4 flex items-start gap-2 rounded-[var(--radius-md)] bg-paper px-4 py-3 text-sm shadow-[var(--shadow-soft)]">
        <BellOff aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
        <span>
          التنبيهات مسكّرة في التليفون. باش تحلّها:{" "}
          <bdi dir="ltr" className="font-medium">
            Paramètres › Applications › موزّع مشكاة › Notifications
          </bdi>
        </span>
      </p>
    );
  }

  return (
    <div className="mt-4 rounded-[var(--radius-md)] border-2 border-gold bg-paper p-4 shadow-[var(--shadow-soft)]">
      <p className="flex items-center gap-2 font-bold">
        <Bell aria-hidden className="size-5 text-gold-deep" />
        فعّل التنبيهات
      </p>
      <p className="mt-1 text-sm text-muted">كي يتزادلك طلب في الليستة، يجيك إشعار في التليفون.</p>
      <button
        type="button"
        onClick={enable}
        disabled={state === "working"}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-md)] bg-ink px-5 font-bold text-paper disabled:opacity-50"
      >
        {state === "working" ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : null}
        فعّل
      </button>
      {note ? <p className="mt-2 text-sm text-danger">{note}</p> : null}
    </div>
  );
}
