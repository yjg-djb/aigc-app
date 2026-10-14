import { Component, type ReactNode } from "react";

/** Contains a page's render failure so the console header and navigation stay usable. */
export class ManagementPageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <section role="alert" className="rounded-lg bg-rose-50 p-6 text-rose-800">
      <h2 className="text-base font-bold">此页面暂时无法显示</h2>
      <p className="mt-2 text-sm leading-6">页面数据格式异常或加载中断。左侧菜单仍可使用；重试不会重复提交任何操作。</p>
      <button type="button" className="mt-4 min-h-11 rounded-lg border border-rose-200 bg-white px-4 text-sm font-semibold" onClick={() => this.setState({ failed: false })}>重新加载此页面</button>
    </section>;
  }
}
