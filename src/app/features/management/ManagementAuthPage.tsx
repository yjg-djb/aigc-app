import { useEffect, useRef, useState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { useNavigate } from "react-router";
import { isIdentityConfigured, signIn } from "../../services/identity";
import { PhoneRegistrationForm } from "../auth/PhoneRegistrationForm";
import "./management-auth.css";

/** One form surface: switching modes never switches identity domains. */
export function ManagementAuthPage({ domain, registering = false }: { domain: "store" | "platform"; registering?: boolean }) {
  const navigate = useNavigate();
  const [phone, setPhone] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const title = useRef<HTMLHeadingElement>(null), previousMode = useRef(registering);
  const accountInput = useRef<HTMLInputElement>(null);
  const internal = domain === "platform";
  useEffect(() => {
    if (previousMode.current !== registering) { title.current?.focus(); setError(""); previousMode.current = registering; }
  }, [registering]);
  const login = async () => {
    if (busy || !isIdentityConfigured) return;
    if (!phone.trim()) { setError(internal ? "请输入内部管理账号。" : "请输入手机号或已有账号。"); accountInput.current?.focus(); return; }
    setBusy(true); setError("");
    try { await signIn(phone); }
    catch (e) { setError(e instanceof Error ? e.message : "登录未完成，请重试。"); }
    finally { setBusy(false); }
  };
  return <main className={`management-auth ${internal ? "management-auth--internal" : ""}`}>
    <header className="management-auth__brand"><span className="management-auth__wordmark">IDO</span><span className="management-auth__brand-label">{internal ? "内部管理" : "商家中心"}</span></header>
    <div className="management-auth__layout">
      {!internal && <aside className="management-auth__intro" aria-label="商家入驻说明">
        <span className="management-auth__eyebrow">Make Ideas Real</span>
        <h2>享你所想。<br /><span>让好设计，成为好生意。</span></h2>
        <p>从入驻到经营，<br />在 IDO 管理你的商品、订单与店铺。</p>
        <ol className="management-auth__journey"><li><span>1</span><div>注册账号<small>使用手机号创建店铺管理账号</small></div></li><li><span>2</span><div>提交入驻<small>填写店铺资料，等待资质审核</small></div></li><li><span>3</span><div>开始经营<small>授权开通后，管理本店商品和订单</small></div></li></ol>
      </aside>}
      <section className="management-auth__panel" aria-label={internal ? "平台管理登录" : "店铺账号"}>
        <div className="management-auth__logo"><img src="/brand/ido-mobile-app-icon.png" alt="IDO APP Logo" width={76} height={76} draggable={false} /></div>
        <h1 ref={title} tabIndex={-1}>{internal ? "平台管理登录" : registering ? "注册店铺账号" : "登录店铺账号"}</h1>
        <p className="management-auth__subtitle">{internal ? "仅限已授权的内部工作人员。" : registering ? "验证手机号，开启店铺入驻。" : "欢迎回来，继续打理你的店铺。"}</p>
        {registering && !internal ? <PhoneRegistrationForm domain="store" embedded initialPhone={phone} onBack={value => { if (value !== undefined) setPhone(value); navigate("/manage/store"); }} /> : <>
          <form className="management-auth__form" onSubmit={e => { e.preventDefault(); void login(); }} noValidate>
            <label htmlFor="management-login-account">{internal ? "内部管理账号" : "手机号或已有账号"}</label>
            <input ref={accountInput} id="management-login-account" value={phone} onChange={e => { setPhone(e.target.value); setError(""); }} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? "management-login-error" : "management-login-hint"} placeholder={internal ? "请输入管理账号" : "请输入手机号或已有账号"} />
            <div className="management-auth__feedback">{error ? <p id="management-login-error" role="alert" className="management-auth__error">{error}</p> : <p id="management-login-hint" className="management-auth__hint">{internal ? "继续后验证密码及动态验证码。" : "继续后，在安全登录页验证密码。"}</p>}</div>
            {!isIdentityConfigured && <p role="status" className="management-auth__notice">登录服务暂未开放，请稍后再来。</p>}
            <button className="management-auth__primary" disabled={busy || !isIdentityConfigured} aria-busy={busy}>{busy ? "正在前往登录…" : "继续登录"}<ArrowRight size={18} aria-hidden="true" /></button>
          </form>
          {!internal && <p className="management-auth__switch">还没有店铺账号？<button type="button" disabled={busy} onClick={() => navigate("/manage/store/register")}>立即注册</button></p>}
        </>}
        <p className="management-auth__footnote"><LockKeyhole size={13} aria-hidden="true" />{internal ? "账号及权限由内部管理员分配。" : "店铺账号与 APP 用户账号独立。"}</p>
      </section>
    </div>
    <footer className="management-auth__footer">IDO · {internal ? "内部工作台" : "商家中心"}</footer>
  </main>;
}
