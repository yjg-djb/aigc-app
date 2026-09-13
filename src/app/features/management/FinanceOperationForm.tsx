import { useState } from "react";
import { apiRequest } from "../../services/httpClient";
export interface FinanceField { name: string; label: string; type?: "text" | "number" | "datetime-local" | "textarea"; value?: string; required?: boolean }
export function FinanceOperationForm({ title, path, fields, payload, onSaved }: { title: string; path: string; fields: FinanceField[]; payload: (values: FormData) => Record<string, unknown>; onSaved: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [intent, setIntent] = useState<{ signature: string; key: string } | null>(null);
  const submit = async (values: FormData) => {
    setBusy(true); setError("");
    try { const body = payload(values), signature = JSON.stringify([path, body]), key = intent?.signature === signature ? intent.key : crypto.randomUUID(); setIntent({ signature, key }); await apiRequest(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ ...body, idempotency_key: key }) }); setIntent(null); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "操作失败"); } finally { setBusy(false); }
  };
  return <form onSubmit={event => { event.preventDefault(); void submit(new FormData(event.currentTarget)); }} className="my-4 rounded-xl border bg-white p-5"><h3 className="font-bold">{title}</h3>{error && <p role="alert" className="my-3 text-rose-700">{error}</p>}<fieldset disabled={busy} className="mt-4 space-y-4">{fields.map(field => <label key={field.name} className="block text-sm">{field.label}{field.type === "textarea" ? <textarea name={field.name} required={field.required !== false} defaultValue={field.value} className="mt-2 min-h-28 w-full rounded-lg border p-3" /> : <input name={field.name} type={field.type || "text"} required={field.required !== false} defaultValue={field.value} step={field.type === "number" ? "0.01" : undefined} className="mt-2 min-h-11 w-full min-w-0 rounded-lg border px-3" />}</label>)}<button className="min-h-11 rounded-lg bg-slate-900 px-4 text-white disabled:opacity-40">{busy ? "正在提交…" : title}</button></fieldset></form>;
}
