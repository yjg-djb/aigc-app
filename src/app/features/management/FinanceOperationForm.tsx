import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/httpClient";
export interface FinanceField { name: string; label: string; type?: "text" | "number" | "datetime-local" | "textarea"; value?: string; required?: boolean }
interface FinancialIntent { signature: string; key: string }
interface Confirmation { body: Record<string, unknown>; signature: string; values: { label: string; value: string }[] }
export function FinanceOperationForm({ title, path, fields, payload, onSaved }: { title: string; path: string; fields: FinanceField[]; payload: (values: FormData) => Record<string, unknown>; onSaved: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null), [intent, setIntent] = useState<FinancialIntent | null>(null);
  const intentRef = useRef<FinancialIntent | null>(null), inFlight = useRef(false), confirmButton = useRef<HTMLButtonElement>(null), submitButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirmation) confirmButton.current?.focus(); }, [confirmation]);
  const review = (values: FormData) => {
    if (inFlight.current) return;
    setError("");
    try {
      const body = payload(values), signature = JSON.stringify([path, body]);
      if (intentRef.current && intentRef.current.signature !== signature) throw new Error("上一笔操作的结果尚未核实。请使用原内容重试，或先刷新列表核实结果，再发起新操作。");
      setConfirmation({ body, signature, values: fields.map(field => { const value = String(values.get(field.name) ?? ""); return { label: field.label, value: value.length > 200 ? `已填写 ${value.length} 个字符，请返回表单核对完整内容` : value || "未填写" }; }) });
    } catch (e) { setError(e instanceof Error ? e.message : "请检查填写内容"); }
  };
  const submit = async () => {
    if (!confirmation || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const key = intentRef.current?.signature === confirmation.signature ? intentRef.current.key : crypto.randomUUID();
      const nextIntent = { signature: confirmation.signature, key }; intentRef.current = nextIntent; setIntent(nextIntent);
      await apiRequest(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...confirmation.body, idempotency_key: key }) });
      intentRef.current = null; setIntent(null); setConfirmation(null); onSaved();
    } catch (e) {
      const status = e && typeof e === "object" && "status" in e ? e.status : null;
      const message = e instanceof Error ? e.message : "操作失败";
      setError(status === 403 ? `当前账号无权执行此操作，请联系平台管理员核对财务权限和双重验证。${message}` : message);
    } finally { inFlight.current = false; setBusy(false); }
  };
  return <form onSubmit={event => { event.preventDefault(); review(new FormData(event.currentTarget)); }} className="my-4 rounded-xl border bg-white p-5">
    <h3 className="font-bold">{title}</h3>
    {error && <p role="alert" className="my-3 text-rose-700">{error}</p>}
    {intent && error && <p className="my-3 break-all text-sm text-slate-600">操作编号：{intent.key}。结果未核实前，请保持原内容重试，或刷新列表核实状态；不要重复发起另一笔操作。</p>}
    <fieldset disabled={busy || confirmation !== null} className="mt-4 space-y-4">
      {fields.map(field => <label key={field.name} className="block text-sm">{field.label}{field.type === "textarea" ? <textarea name={field.name} required={field.required !== false} defaultValue={field.value} className="mt-2 min-h-28 w-full rounded-lg border p-3" /> : <input name={field.name} type={field.type || "text"} required={field.required !== false} defaultValue={field.value} step={field.type === "number" ? "0.01" : undefined} className="mt-2 min-h-11 w-full min-w-0 rounded-lg border px-3" />}</label>)}
      <button ref={submitButton} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white disabled:opacity-40">{title}</button>
    </fieldset>
    {confirmation && <section aria-label="确认财务操作" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
      <h4 className="font-semibold">请核对后确认：{title}</h4>
      <p className="mt-2 text-sm">确认后会提交财务记录。请核对对象、金额与凭证；登记打款凭证不会自动向银行发起转账。</p>
      <dl className="my-3 space-y-2 text-sm">{confirmation.values.map(item => <div key={item.label}><dt className="font-medium">{item.label}</dt><dd className="whitespace-pre-wrap break-words">{item.value}</dd></div>)}</dl>
      <div className="flex flex-wrap gap-3"><button ref={confirmButton} type="button" disabled={busy} onClick={() => void submit()} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white disabled:opacity-40">{busy ? "正在提交…" : "确认提交"}</button><button type="button" disabled={busy} onClick={() => { setConfirmation(null); queueMicrotask(() => submitButton.current?.focus()); }} className="min-h-11 rounded-lg border bg-white px-4 disabled:opacity-40">返回修改</button></div>
    </section>}
  </form>;
}
