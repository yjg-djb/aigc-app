import { useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled]):not([tabindex='-1'])",
  "[href]",
  "input:not([disabled]):not([tabindex='-1'])",
  "select:not([disabled]):not([tabindex='-1'])",
  "textarea:not([disabled]):not([tabindex='-1'])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

type RestorableElementState = {
  element: HTMLElement;
  ariaHidden: string | null;
  inert: boolean;
};

function isolateBackground(layer: HTMLElement) {
  const changed: RestorableElementState[] = [];
  const shell = layer.closest<HTMLElement>(".app-soft-ui-shell");
  let branch: HTMLElement = layer;

  while (branch.parentElement) {
    const parent = branch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
      changed.push({
        element:sibling,
        ariaHidden:sibling.getAttribute("aria-hidden"),
        inert:sibling.inert,
      });
      sibling.setAttribute("aria-hidden", "true");
      sibling.inert = true;
    }
    if (parent === shell) break;
    branch = parent;
  }

  return () => {
    for (const state of changed) {
      if (state.ariaHidden === null) state.element.removeAttribute("aria-hidden");
      else state.element.setAttribute("aria-hidden", state.ariaHidden);
      state.element.inert = state.inert;
    }
  };
}

export function useDialogAccessibility<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
) {
  const layerRef = useRef<T>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const layer = layerRef.current;
    if (!layer) return undefined;

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const restoreBackground = isolateBackground(layer);
    const focusable = () => Array.from(layer.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    focusable()[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        layer.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      restoreBackground();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  return layerRef;
}
