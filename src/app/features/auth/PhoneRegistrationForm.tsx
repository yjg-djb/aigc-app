import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRegistrationController, registrationCopy as copy, type RegistrationField } from "../../../../clients/phone-registration/controller.ts";
import type { PhoneRegistrationAdapter, PublicRegistrationDomain } from "../../../../clients/phone-registration/contract.ts";
import { createWebPhoneRegistration } from "../../services/phoneRegistration";

export function PhoneRegistrationForm({ domain, onBack, adapter, embedded = false, initialPhone = "" }: { domain: PublicRegistrationDomain; onBack: (phone?: string) => void; adapter?: PhoneRegistrationAdapter; embedded?: boolean; initialPhone?: string }) {
  const seedPhone = useRef(initialPhone);
  const controller = useMemo(() => createRegistrationController(adapter ?? createWebPhoneRegistration(domain)), [adapter, domain]);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const [visible, setVisible] = useState(false), [clock, setClock] = useState(Date.now);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    controller.set("phone", seedPhone.current);
    void controller.load();
    const hidden = () => { if (document.hidden) { controller.pause(); setVisible(false); } };
    document.addEventListener("visibilitychange", hidden);
    return () => { controller.pause(); document.removeEventListener("visibilitychange", hidden); };
  }, [controller]);
  useEffect(() => { if (state.error) alert.current?.focus(); }, [state.error]);
  useEffect(() => { if (!state.challenge) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, [state.challenge]);
  const available = state.availability?.available === true;
  const disabled = !available || state.busy || state.done;
  const resend = Math.max(0, Math.ceil(((state.challenge?.resend ?? 0) - clock) / 1000));
  const button = "min-h-12 rounded-xl px-4 py-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50";
  const input = (field: RegistrationField, label: string) => <div key={field} className="space-y-2">
    <label htmlFor={`register-${field}`} className="block text-sm font-medium">{label}</label>
    <input id={`register-${field}`} name={field} value={state[field]} disabled={disabled} onChange={event => controller.set(field, event.target.value)}
      type={field === "phone" ? "tel" : field === "code" ? "text" : visible ? "text" : "password"} inputMode={field === "phone" || field === "code" ? "numeric" : "text"}
      autoComplete={field === "phone" ? "tel-national" : field === "code" ? "one-time-code" : "new-password"} maxLength={field === "phone" ? 16 : field === "code" ? 6 : 128}
      aria-invalid={Boolean(state.fields[field])} aria-describedby={state.fields[field] ? `register-${field}-error` : field === "password" ? "register-password-hint" : undefined}
      className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-950 outline-blue-600 disabled:bg-slate-100" />
    {field === "password" && <p id="register-password-hint" className="text-sm text-slate-600">{copy.passwordHint}</p>}
    {state.fields[field] && <p id={`register-${field}-error`} className="text-sm text-red-700">{state.fields[field]}</p>}
  </div>;
  return <section className={`${embedded ? "registration-form--embedded" : "mx-auto max-w-lg rounded-2xl bg-white p-6 sm:p-8"} w-full space-y-5 text-slate-950`} aria-label={domain === "store" ? copy.storeTitle : copy.consumerTitle}>
    {!embedded && <><h1 className="text-2xl font-bold">{domain === "store" ? copy.storeTitle : copy.consumerTitle}</h1>
    <p className="text-sm leading-6 text-slate-600">{domain === "store" ? copy.storeHint : copy.consumerHint}</p></>}
    {state.done ? <p role="status" className="rounded-xl bg-emerald-50 p-4 leading-7 text-emerald-900">{domain === "store" ? copy.storeDone : copy.consumerDone}</p> : <>
      {!available && <div className="rounded-xl bg-slate-100 p-4"><p role="status" className="leading-6">{state.availability === null && state.busy ? copy.loading : copy.unavailable}</p><button className={button} disabled={state.busy} onClick={() => void controller.load()}>{copy.retry}</button></div>}
      {state.error && <p ref={alert} tabIndex={-1} role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{state.error}</p>}
      {available && <form className="space-y-4" noValidate onSubmit={event => { event.preventDefault(); void controller.submit(); }}>
        {input("phone", copy.phone)}
        <div className="registration-code-row">{input("code", copy.code)}<button type="button" disabled={disabled || resend > 0} className={`${button} border border-slate-300`} onClick={() => void controller.send()}>{state.busy ? copy.busy : resend > 0 ? `${resend} 秒后可重新获取` : copy.send}</button></div>
        {state.challenge && <p role="status" className="text-sm text-slate-600">{clock >= state.challenge.expires ? "验证码已过期，请重新获取。" : "验证码已发送，5 分钟内有效。"}</p>}
        {input("password", copy.password)}{input("confirmation", copy.confirmation)}
        <button type="button" className={button} disabled={disabled} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? copy.hide : copy.show}</button>
        <label className="flex min-h-12 items-center gap-3 text-sm"><input type="checkbox" checked={state.consent} disabled={disabled} onChange={event => controller.consent(event.target.checked)} className="h-5 w-5 shrink-0" />{copy.consent}</label>
        {state.availability?.available && <p className="flex flex-wrap gap-4 text-sm"><a className="py-2 underline" href={state.availability.policy.termsUrl} target="_blank" rel="noopener noreferrer">{copy.terms}</a><a className="py-2 underline" href={state.availability.policy.privacyUrl} target="_blank" rel="noopener noreferrer">{copy.privacy}</a></p>}
        <button type="submit" disabled={disabled} className={`${button} w-full bg-slate-900 text-white`}>{state.busy ? copy.busy : copy.submit}</button>
      </form>}
    </>}
    <button type="button" className={`${button} w-full ${state.done ? "bg-slate-900 text-white" : "text-slate-700 underline"}`} onClick={() => onBack(state.phone)}>{state.done ? copy.signIn : copy.back}</button>
  </section>;
}
