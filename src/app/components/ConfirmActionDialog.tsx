import { AlertTriangle, Loader2 } from "lucide-react";

import { useDialogAccessibility } from "../hooks/useDialogAccessibility";

type ConfirmActionDialogProps = {
  busy?: boolean;
  cancelLabel?: string;
  confirmLabel: string;
  description: string;
  open: boolean;
  title: string;
  tone?: "danger" | "warning";
  onClose: () => void;
  onConfirm: () => void;
};

export function ConfirmActionDialog({
  busy = false,
  cancelLabel = "取消",
  confirmLabel,
  description,
  open,
  title,
  tone = "warning",
  onClose,
  onConfirm,
}: ConfirmActionDialogProps) {
  const dialogRef = useDialogAccessibility<HTMLDivElement>(
    open,
    () => {
      if (!busy) onClose();
    },
  );

  if (!open) return null;

  const confirmTone = tone === "danger"
    ? "bg-rose-600 shadow-[0_10px_24px_rgba(225,29,72,0.2)]"
    : "bg-slate-950 shadow-[0_10px_24px_rgba(15,23,42,0.18)]";

  return (
    <div
      ref={dialogRef}
      data-dialog-layer
      className="absolute inset-0 z-[90] flex items-center justify-center bg-slate-950/28 px-5 backdrop-blur-[2px]"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        disabled={busy}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-action-title"
        aria-describedby="confirm-action-description"
        className="relative w-full max-w-sm rounded-[24px] bg-white p-5 shadow-[0_22px_70px_rgba(15,23,42,0.24)] ring-1 ring-white/70"
      >
        <div className="flex items-start gap-3">
          <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[14px] ${
            tone === "danger" ? "bg-rose-50 text-rose-600" : "bg-amber-50 text-amber-700"
          }`}>
            <AlertTriangle size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="confirm-action-title" className="text-[16px] font-extrabold text-slate-950">
              {title}
            </h2>
            <p id="confirm-action-description" className="mt-1.5 text-[11px] font-semibold leading-5 text-slate-500">
              {description}
            </p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-11 rounded-[14px] bg-slate-100 px-3 text-[11px] font-extrabold text-slate-700 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-[14px] px-3 text-[11px] font-extrabold text-white disabled:cursor-wait disabled:opacity-60 ${confirmTone}`}
          >
            {busy && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
            {busy ? "正在处理" : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
