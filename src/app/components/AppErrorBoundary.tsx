import { Component, type ReactNode } from "react";

import { recordClientError } from "../services/telemetry";

type AppErrorBoundaryState = {
  failed:boolean;
};

export class AppErrorBoundary extends Component<
  { children:ReactNode },
  AppErrorBoundaryState
> {
  state:AppErrorBoundaryState = { failed:false };

  static getDerivedStateFromError():AppErrorBoundaryState {
    return { failed:true };
  }

  componentDidCatch() {
    recordClientError("frontend_error");
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F7F8FB] px-6" role="alert">
        <section className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center shadow-sm ring-1 ring-slate-100">
          <p className="text-[20px] font-black tracking-[0.16em] text-slate-950">IDO</p>
          <p className="mt-1 text-[9px] font-bold tracking-widest text-indigo-500">享你所想</p>
          <h1 className="mt-5 text-[16px] font-black text-slate-950">应用需要重新载入</h1>
          <p className="mt-2 text-[12px] font-medium leading-5 text-slate-500">
            当前页面没有提交新的操作。重新载入后会从已保存的数据恢复。
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 min-h-11 w-full rounded-full bg-slate-950 px-4 text-[12px] font-extrabold text-white transition active:scale-[0.98]"
          >
            重新载入应用
          </button>
          <p className="mt-3 text-[9px] leading-4 text-slate-400">
            诊断只记录错误类别和页面区域，不记录账号内容或设计素材。
          </p>
        </section>
      </main>
    );
  }
}
