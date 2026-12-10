import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/httpClient";

export interface FinanceField {
  name: string;
  label: string;
  type?: "text" | "number" | "datetime-local" | "textarea";
  value?: string;
  required?: boolean;
  placeholder?: string;
  options?: readonly { value: string; label: string }[];
}

interface FinancialIntent {
  signature: string;
  key: string;
}

interface Confirmation {
  body: Record<string, unknown>;
  signature: string;
  values: { label: string; value: string }[];
}

export function FinanceOperationForm({
  title,
  path,
  fields,
  payload,
  onSaved,
  onCancel,
  warning = "确认后会提交财务记录。请核对对象、金额与凭证；登记打款凭证不会自动向银行发起转账。",
}: {
  title: string;
  path: string;
  fields: FinanceField[];
  payload: (values: FormData) => Record<string, unknown>;
  onSaved: () => void;
  onCancel?: () => void;
  warning?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [intent, setIntent] = useState<FinancialIntent | null>(null);
  const intentRef = useRef<FinancialIntent | null>(null);
  const inFlight = useRef(false);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmation) confirmButton.current?.focus();
  }, [confirmation]);

  const review = (values: FormData) => {
    if (inFlight.current) return;
    setError("");
    try {
      const body = payload(values);
      const signature = JSON.stringify([path, body]);
      if (intentRef.current && intentRef.current.signature !== signature) {
        throw new Error("上一笔操作的结果尚未核实。请使用原内容重试，或先刷新列表核实结果，再发起新操作。");
      }
      setConfirmation({
        body,
        signature,
        values: fields.map(field => {
          const value = String(values.get(field.name) ?? "");
          return {
            label: field.label,
            value: value.length > 200 ? `已填写 ${value.length} 个字符，请返回表单核对完整内容` : value || "未填写",
          };
        }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "请检查填写内容");
    }
  };

  const submit = async () => {
    if (!confirmation || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const key = intentRef.current?.signature === confirmation.signature ? intentRef.current.key : crypto.randomUUID();
      const nextIntent = { signature: confirmation.signature, key };
      intentRef.current = nextIntent;
      setIntent(nextIntent);
      await apiRequest(path, {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify({ ...confirmation.body, idempotency_key: key }),
      });
      intentRef.current = null;
      setIntent(null);
      setConfirmation(null);
      onSaved();
    } catch (e) {
      const status = e && typeof e === "object" && "status" in e ? e.status : null;
      const message = e instanceof Error ? e.message : "操作失败";
      if (status === 404 || status === 503) {
        intentRef.current = null;
        setIntent(null);
        setError("当前受限运营控制台仅开放财务只读核对，结算批次与调账写入需在隔离财务核算通道执行。");
      } else {
        setError(status === 403 ? `当前账号无权执行此操作，请联系平台管理员核对财务权限和双重验证。${message}` : message);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        review(new FormData(event.currentTarget));
      }}
      className="my-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {onCancel && !busy && !intent && (
          <button type="button" onClick={onCancel} className="h-8 rounded-md px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            取消
          </button>
        )}
      </div>
      {error && <p role="alert" className="my-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>}
      {intent && error && (
        <p className="my-3 break-all rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          操作编号：{intent.key}。结果未核实前，请保持原内容重试，或刷新列表核实状态；不要重复发起另一笔操作。
        </p>
      )}
      <fieldset disabled={busy || confirmation !== null} className="mt-4 space-y-3.5">
        {fields.map(field => {
          const listId = field.options && field.options.length > 0 ? `finance-list-${field.name}` : undefined;
          return (
            <label key={field.name} className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
              {field.label}
              {field.type === "textarea" ? (
                <textarea
                  name={field.name}
                  required={field.required !== false}
                  defaultValue={field.value}
                  placeholder={field.placeholder}
                  className="min-h-24 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm font-normal text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                />
              ) : (
                <>
                  <input
                    name={field.name}
                    type={field.type || "text"}
                    list={listId}
                    required={field.required !== false}
                    defaultValue={field.value}
                    placeholder={field.placeholder}
                    step={field.type === "number" ? "0.01" : undefined}
                    className="h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-normal text-slate-900 outline-none focus:border-slate-500 focus:bg-white"
                  />
                  {listId && field.options && (
                    <datalist id={listId}>
                      {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </datalist>
                  )}
                </>
              )}
            </label>
          );
        })}
        <div className="flex flex-wrap gap-2.5 pt-1">
          <button ref={submitButton} className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40">
            {title}
          </button>
          {onCancel && !intent && (
            <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 hover:bg-slate-50">
              取消
            </button>
          )}
        </div>
      </fieldset>
      {confirmation && (
        <section aria-label="确认财务操作" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h4 className="text-sm font-bold text-amber-950">请核对后确认：{title}</h4>
          <p className="mt-1.5 text-xs leading-5 text-amber-900">{warning}</p>
          <dl className="my-3 space-y-2 rounded-lg bg-white/80 p-3 text-xs">
            {confirmation.values.map(item => (
              <div key={item.label} className="grid gap-1 sm:grid-cols-[180px_minmax(0,1fr)]">
                <dt className="font-semibold text-slate-600">{item.label}</dt>
                <dd className="whitespace-pre-wrap break-words text-slate-900">{item.value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2.5">
            <button ref={confirmButton} type="button" disabled={busy} onClick={() => void submit()} className="h-9 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40">
              {busy ? "正在提交…" : "确认提交"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmation(null);
                queueMicrotask(() => submitButton.current?.focus());
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              返回修改
            </button>
          </div>
        </section>
      )}
    </form>
  );
}

