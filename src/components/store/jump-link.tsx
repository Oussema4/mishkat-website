"use client";

import type { ComponentProps } from "react";

/**
 * A link to a section of the same page (href="#id") that glides there instead of jumping
 * (instantly for visitors who ask for less motion). Without JavaScript it is a plain anchor.
 */
export function JumpLink({ href, onClick, ...props }: ComponentProps<"a"> & { href: `#${string}` }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e);
        const target = document.getElementById(href.slice(1));
        if (!target || e.defaultPrevented) return;
        e.preventDefault();
        const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
        history.replaceState(null, "", href);
      }}
      {...props}
    />
  );
}
