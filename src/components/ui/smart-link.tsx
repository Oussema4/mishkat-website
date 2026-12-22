"use client";

import NextLink from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * next/link that loads the next page only once the visitor reaches for the link (pointer over it,
 * finger on it, keyboard focus) instead of as soon as the link is on screen. A store page shows about
 * ten links and each one cost up to two requests per visit: a third of the site's requests on Vercel's
 * monthly quota went to pages nobody opened.
 */
export default function SmartLink({ onPointerEnter, onTouchStart, onFocus, ...props }: Omit<ComponentProps<typeof NextLink>, "prefetch">) {
  const [wanted, setWanted] = useState(false);
  return (
    <NextLink
      {...props}
      prefetch={wanted ? null : false}
      onPointerEnter={(e) => {
        setWanted(true);
        onPointerEnter?.(e);
      }}
      onTouchStart={(e) => {
        setWanted(true);
        onTouchStart?.(e);
      }}
      onFocus={(e) => {
        setWanted(true);
        onFocus?.(e);
      }}
    />
  );
}
