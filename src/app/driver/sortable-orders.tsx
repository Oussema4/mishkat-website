"use client";

import { ChevronsUpDown, CircleAlert } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { arrange, moveItem } from "@/lib/driver-order";
import { saveOrderSequence } from "./actions";
import { OrderCard, type DriverOrder } from "./order-card";

/** How far the finger moves before the cards fold: a simple tap on the handle does nothing. */
const START_DISTANCE = 6;
/** Near the top or bottom of the screen (px), the list scrolls by itself while dragging. */
const EDGE = 100;
/** The space between two folded cards (the list's gap). */
const GAP = 8;

type Drag = {
  pointer: number;
  id: number;
  /** Where the finger is on the screen, and where it was when it touched the handle. */
  y: number;
  startY: number;
  /** Set once the cards are folded: their centres on the page, the one that moves and its target. */
  rows?: { el: HTMLElement; center: number }[];
  from: number;
  to: number;
  frame: number;
};

/**
 * The driver's open orders, which he arranges by finger: he holds a card by its handle, every card
 * folds to a line so the whole round fits the screen, and he drops it where he wants it. The order
 * is saved to his account. Postponed cards stay at the bottom and don't move.
 */
export function SortableOrders({
  orders,
  sortable,
  preview,
  dayBounds,
}: {
  orders: DriverOrder[];
  /** False while searching: the handles are hidden. */
  sortable: boolean;
  preview: boolean;
  dayBounds: { min: string; max: string };
}) {
  // His latest arrangement on this screen, shown at once while it is being saved.
  const [sequence, setSequence] = useState<number[] | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const drag = useRef<Drag | null>(null);
  /** After a drop: the card to bring back under the finger once the cards are open again. */
  const dropped = useRef<{ id: number; y: number } | null>(null);
  const saves = useRef(0);

  const shown = sequence ? arrange(orders, sequence) : orders;
  const movable = shown.filter((o) => !o.waiting);
  const canSort = sortable && movable.length > 1;

  const row = (id: number) => list.current?.querySelector<HTMLElement>(`[data-order="${id}"]`) ?? null;

  const save = async (next: number[]) => {
    const before = sequence;
    const turn = ++saves.current;
    setFailed(false);
    setSequence(next);
    const ok = await saveOrderSequence(next).then(
      (r) => r.ok,
      () => false,
    );
    // Only the latest move counts: an older answer must not undo a newer one.
    if (!ok && turn === saves.current) {
      setSequence(before);
      setFailed(true);
    }
  };

  /** Moves the held card with the finger, opens a gap where it would land, scrolls near the edges. */
  const follow = useCallback(function step() {
    const d = drag.current;
    if (!d?.rows) return;
    const { rows, from, y } = d;
    const first = rows[0].center - window.scrollY;
    const last = rows[rows.length - 1].center - window.scrollY;
    if (y < EDGE && first < EDGE) window.scrollBy({ top: -Math.ceil((EDGE - y) / 6), behavior: "instant" });
    else if (y > window.innerHeight - EDGE && last > window.innerHeight - EDGE) {
      window.scrollBy({ top: Math.ceil((y - window.innerHeight + EDGE) / 6), behavior: "instant" });
    }
    const center = y + window.scrollY;
    let to = from;
    rows.forEach((r, i) => {
      if (Math.abs(r.center - center) < Math.abs(rows[to].center - center)) to = i;
    });
    d.to = to;
    const size = rows[from].el.offsetHeight + GAP;
    rows.forEach(({ el }, i) => {
      const shift = i === from ? center - rows[from].center : i > from && i <= to ? -size : i < from && i >= to ? size : 0;
      el.style.transform = shift ? `translateY(${shift}px)` : "";
    });
    d.frame = requestAnimationFrame(step);
  }, []);

  // The cards have just folded: put the held one back under the finger, then follow it.
  // Or they have just opened again: keep the dropped one where the finger left it.
  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul) return;
    const d = drag.current;
    if (dragged !== null && d) {
      const middle = (el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        return box.top + box.height / 2 + window.scrollY;
      };
      // Room to scroll, so the line can always reach the finger even when the page got short.
      ul.style.paddingBottom = `${window.innerHeight}px`;
      const held = row(d.id);
      if (!held) return;
      ul.style.paddingTop = `${Math.max(0, d.y - middle(held))}px`;
      window.scrollTo({ top: middle(held) - d.y, behavior: "instant" });
      d.rows = movable.flatMap((o) => {
        const el = row(o.id);
        return el ? [{ el, center: middle(el) }] : [];
      });
      d.from = d.to = d.rows.findIndex((r) => r.el === held);
      d.rows.forEach((r) => {
        r.el.style.transition = r.el === held ? "none" : "transform 160ms ease";
      });
      d.frame = requestAnimationFrame(follow);
    } else if (dropped.current) {
      const { id, y } = dropped.current;
      dropped.current = null;
      ul.style.paddingTop = ul.style.paddingBottom = "";
      const handle = row(id)?.querySelector("[data-handle]")?.getBoundingClientRect();
      if (handle) window.scrollBy({ top: handle.top + handle.height / 2 - y, behavior: "instant" });
    }
    // Runs when a drag starts or ends only; the list doesn't change in between.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragged, follow]);

  useEffect(
    () => () => {
      if (drag.current) cancelAnimationFrame(drag.current.frame);
    },
    [],
  );

  const end = (e: PointerEvent, keep: boolean) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    if (!d.rows) return;
    cancelAnimationFrame(d.frame);
    d.rows.forEach(({ el }) => {
      el.style.transition = el.style.transform = "";
    });
    dropped.current = { id: d.id, y: d.y };
    setDragged(null);
    if (keep && d.to !== d.from)
      void save(
        moveItem(
          movable.map((o) => o.id),
          d.from,
          d.to,
        ),
      );
  };

  const handleFor = (order: DriverOrder) => ({
    "aria-label": `رتّب طلب ${order.name}: شدّ وطلّع ولا هبّط`,
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (preview || drag.current || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { pointer: e.pointerId, id: order.id, y: e.clientY, startY: e.clientY, from: 0, to: 0, frame: 0 };
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const d = drag.current;
      if (!d || d.pointer !== e.pointerId) return;
      d.y = e.clientY;
      if (!d.rows && Math.abs(d.y - d.startY) >= START_DISTANCE) {
        navigator.vibrate?.(15);
        setDragged(d.id);
      }
    },
    onPointerUp: (e: PointerEvent) => end(e, true),
    onPointerCancel: (e: PointerEvent) => end(e, false),
    onClick: () => {
      if (preview) window.alert("هذا عرض برك: الترتيب يعملو الموزّع من تليفونو.");
    },
    onKeyDown: (e: KeyboardEvent) => {
      const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!step || preview) return;
      e.preventDefault();
      const ids = movable.map((o) => o.id);
      const from = ids.indexOf(order.id);
      if (ids[from + step] !== undefined) void save(moveItem(ids, from, from + step));
    },
  });

  return (
    <>
      {canSort ? (
        <p className="mt-4 flex items-center gap-2 text-sm text-muted">
          <ChevronsUpDown aria-hidden className="size-4 shrink-0" />
          شدّ الطلب من العلامة هاذي بصبعك، وطلّعو ولا هبّطو باش ترتّبهم.
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="mt-2 flex items-center gap-2 text-sm text-danger">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          الترتيب ما تسجّلش. ثبّت في الأنترنت وعاود.
        </p>
      ) : null}
      <ul ref={list} className={`flex flex-col [overflow-anchor:none] ${canSort ? "mt-2" : "mt-4"} ${dragged === null ? "gap-4" : "gap-2 select-none"}`}>
        {shown.map((o) => (
          <OrderCard key={o.id} order={o} preview={preview} dayBounds={dayBounds} handle={canSort && !o.waiting ? handleFor(o) : undefined} folded={dragged !== null} held={dragged === o.id} />
        ))}
      </ul>
    </>
  );
}
