import { cn } from "@/lib/site";

/**
 * A price before the discount: one thin red bar across it at a slant, so the old number stays readable
 * (a straight line-through sits on the digits and hides them).
 */
export function OldPrice({ children, label, className }: { children: React.ReactNode; label: string; className?: string }) {
  return (
    <span className={cn("relative inline-block whitespace-nowrap px-0.5 font-medium tabular", className)}>
      <span className="sr-only">{label} </span>
      {children}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 -rotate-[14deg] rounded-full bg-[#e5484d]" />
    </span>
  );
}
