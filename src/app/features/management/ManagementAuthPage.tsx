import { managementLogo } from "./managementLogo";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, LockKeyhole } from "lucide-react";
import { useLocation, useNavigate } from "react-router";
import { isIdentityConfigured, signIn } from "../../services/identity";
import { PhoneRegistrationForm } from "../auth/PhoneRegistrationForm";
import { claimManagementLogin, shouldAutoStartManagementLogin } from "../../services/managementLoginTransition";
import "./management-auth.css";

/** One form surface: switching modes never switches identity domains. */
export function ManagementAuthPage({ domain, registering = false }: { domain: "store" | "platform"; registering?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [autoRedirecting, setAutoRedirecting] = useState(false);
  const [error, setError] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const previousMode = useRef(registering);
  const inFlight = useRef(false);
  const internal = domain === "platform";

  useEffect(() => {
    if (previousMode.current !== registering) {
      title.current?.focus();
      setError("");
      previousMode.current = registering;
    }
  }, [registering]);

  const login = useCallback(async (isAuto = false) => {
    if (inFlight.current || !isIdentityConfigured) return;
    inFlight.current = true;
    if (isAuto) setAutoRedirecting(true);
    setBusy(true);
    setError("");
    try {
      await signIn();
    } catch (e) {
      setAutoRedirecting(false);
      setError(e instanceof Error ? e.message : "登录未完成，请重试。");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const signedOut = new URLSearchParams(location.search).has("signed-out");

  useEffect(() => {
    if (registering || !isIdentityConfigured || signedOut) return;
    // Allow a synchronous route change/unmount to cancel the automatic handoff
    // before claiming it. An explicit retry still happens directly on click.
    let active = true;
    void Promise.resolve().then(() => {
      if (active && !registering && isIdentityConfigured && claimManagementLogin(domain, location.search)) {
        void login(true);
      }
    });
    return () => { active = false; };
  }, [domain, registering, signedOut, location.search, login]);

  const canAutoStart = !registering && !signedOut && isIdentityConfigured && shouldAutoStartManagementLogin(domain, location.search);
  const showZeroFlashTransition = !error && !registering && !signedOut && isIdentityConfigured && (canAutoStart || autoRedirecting);

  if (showZeroFlashTransition) {
    return (
      <main className={`management-auth management-auth--transition ${internal ? "management-auth--internal" : ""}`}>
        <section className="management-auth__transition-card" aria-label={internal ? "平台管理登录跳转" : "商家中心登录跳转"}>
          <div className="management-auth__logo">
            <img src="/brand/ido-mobile-app-icon.png" alt="具象 Logo" srcSet={managementLogo} width={68} height={68} draggable={false} />
          </div>
          <h1 ref={title} tabIndex={-1} className="management-auth__transition-title">具象 · 正在安全验证登录…</h1>
          <p role="status" className="management-auth__transition-status">
            <Loader2 size={15} className="management-auth__spinner" aria-hidden="true" />
            <span>即将进入安全认证页</span>
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className={`management-auth ${internal ? "management-auth--internal" : ""}`}>
      <header className="management-auth__brand">
        <span className="management-auth__wordmark">具象</span>
        <span className="management-auth__brand-label">{internal ? "内部管理" : "商家中心"}</span>
      </header>
      <div className="management-auth__layout">
        <section className="management-auth__panel" aria-label={internal ? "平台管理登录" : "店铺账号"}>
          <div className="management-auth__logo">
            <img src="/brand/ido-mobile-app-icon.png" alt="具象 Logo" srcSet={managementLogo} width={68} height={68} draggable={false} />
          </div>
          <h1 ref={title} tabIndex={-1}>
            {internal ? "具象 · 内部管理" : registering ? "注册店铺账号" : "具象 · 商家中心"}
          </h1>
          <p className="management-auth__subtitle">
            {internal ? "仅限已授权的内部工作人员。" : registering ? "验证手机号，开启店铺入驻。" : "登录你的店铺管理后台。"}
          </p>
          {registering && !internal ? (
            <PhoneRegistrationForm domain="store" embedded onBack={() => navigate("/manage/store?signed-out=1")} />
          ) : (
            <>
              <form className="management-auth__form" onSubmit={e => { e.preventDefault(); void login(false); }}>
                <div className="management-auth__feedback">
                  {error ? (
                    <p id="management-login-error" role="alert" className="management-auth__error">{error}</p>
                  ) : (
                    <p role="status" className="management-auth__hint">
                      {busy
                        ? "正在打开登录页，请稍候…"
                        : new URLSearchParams(location.search).has("signed-out")
                          ? "你已退出登录，可以重新登录。"
                          : "使用手机号或邮箱和密码登录。"}
                    </p>
                  )}
                </div>
                {!isIdentityConfigured && (
                  <p role="status" className="management-auth__notice">登录服务暂未开放，请稍后再来。</p>
                )}
                <button
                  className="management-auth__primary"
                  disabled={busy || !isIdentityConfigured}
                  aria-busy={busy}
                >
                  {busy ? "正在前往登录…" : "继续登录"}
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
              </form>
              {!internal && (
                <p className="management-auth__switch">
                  还没有店铺账号？
                  <button type="button" disabled={busy} onClick={() => navigate("/manage/store/register")}>
                    立即注册
                  </button>
                </p>
              )}
            </>
          )}
          <p className="management-auth__footnote">
            <LockKeyhole size={13} aria-hidden="true" />
            {internal ? "账号及权限由内部管理员分配。" : "店铺账号与 APP 用户账号独立。"}
          </p>
        </section>
      </div>
      <footer className="management-auth__footer">具象 · {internal ? "内部工作台" : "商家中心"}</footer>
    </main>
  );
}
