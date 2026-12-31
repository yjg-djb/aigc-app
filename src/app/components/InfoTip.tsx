import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface InfoTipProps {
  text?: string;
  children?: ReactNode;
  label?: string;
  align?: "left" | "right";
  className?: string;
}

/**
 * Clickable `?` help popover used across the Store Console to tuck explanatory
 * copy out of dense forms. Toggles on click and closes on outside click or Esc.
 */
export function InfoTip({ text, children, label, align = "left", className = "" }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const content = children ?? text;
  if (!content) return null;

  const ariaLabel = label
    ? label.endsWith("说明")
      ? `查看${label}`
      : `查看${label}说明`
    : "查看说明";

  return (
    <span ref={containerRef} className={`relative inline-flex items-center align-middle ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(current => !current);
        }}
        className={`inline-flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border text-[11px] font-bold leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
          open
            ? "border-slate-900 bg-slate-900 text-white"
            : "border-slate-300 bg-slate-50 text-slate-500 hover:border-slate-900 hover:bg-slate-900 hover:text-white"
        }`}
      >
        ?
      </button>
      {open && (
        <span
          id={popoverId}
          role="tooltip"
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
          }}
          className={`absolute top-full z-50 mt-1.5 w-max max-w-[280px] whitespace-normal rounded-lg bg-slate-900 px-3 py-2 text-left text-xs font-normal leading-5 text-slate-50 shadow-lg ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {content}
        </span>
      )}
    </span>
  );
}
