import { Minus, Plus } from "lucide-react";

export function CartQuantityControl({
  label,
  quantity,
  max = 99,
  disabled = false,
  onChange,
}: {
  label: string;
  quantity: number;
  max?: number;
  disabled?: boolean;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="flex h-11 items-center overflow-hidden rounded-[11px] bg-slate-100 ring-1 ring-slate-200">
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        disabled={disabled || quantity <= 1}
        aria-label={`减少数量：${label}`}
        className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:cursor-not-allowed disabled:text-slate-300"
      >
        <Minus size={12} strokeWidth={2.5} />
      </button>
      <span className="min-w-7 text-center text-[12px] font-extrabold tabular-nums text-slate-900" aria-label={`${label} 数量 ${quantity}`}>
        {quantity}
      </span>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        disabled={disabled || quantity >= max}
        aria-label={`增加数量：${label}`}
        className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:cursor-not-allowed disabled:text-slate-300"
      >
        <Plus size={12} strokeWidth={2.5} />
      </button>
    </div>
  );
}
