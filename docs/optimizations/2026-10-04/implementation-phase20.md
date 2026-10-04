# IDO 4.2：第二十批——创作草稿恢复与作品列表读取归属

日期：2026-10-04。本批继续上一批确认的两个非可视 hook 审查方向：创作草稿并发操作与返回恢复，以及作品列表的显式读取意图隔离。以下为本地实施与验证结果。

## 基线与范围

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 基线：`86e0ea96fa3013f7000706a447142e695cf0d1bd`。
- 检查点：`checkpoint/uiux-42-phase20-20261004`。
- 源码与回归提交：`ab31dcc1799643389cadc966a1df3da6c666bfaa`。

APP UI 布局、组件呈现、样式和资产保持原样。保持既有 typed client、服务端权威状态及幂等策略，不新增状态库或升级 SDK。未构建安装包、部署或执行真实交易／付费生成。原有三个 `__pycache__` 目录继续保留。

## 创作草稿

原 hook 每次调用都把返回的 Promise 写入 `pending`，包括被 controller 判定为 `blocked` 的第二次操作。快速切走／返回时，恢复可能只等到第二次操作，真实操作仍未释放 busy，导致权威查询被阻止；若等待期间有新的有效操作接替，原实现也会直接退出恢复。

现在由当前账号／编辑器 scope 跟踪实际接纳的操作；重复操作返回原有 `blocked` 结果，不覆盖正在进行的请求。恢复等待会继续跟随同一 scope 的最新操作，检查焦点、账号和存活状态后才读取服务端。已知会话读取详情，未确认创建按原幂等键查询；不自动重放 POST。再次离开、换号、卸载及旧回调都不能操作新 scope。

原始 17 项测试中 10 失败／7 通过；修复后加上有效旧 controller 在同账号重新挂载后的回调隔离用例，共 18 项通过。创建、打开已有草稿、保存说明、焦点／前后台快速返回、再次中断恢复、保留原键显式重试均有覆盖。

## 作品列表

原 `requested` ref 跨账号／编辑器 scope 保留，且 `refresh` 先设置标记再验证当前 scope，导致旧账号或不可用页面的回调可能开启以后新 scope 的自动读取。

现在显式读取标记保存在当前已提交 scope 的闭包内，先验证当前账号及页面活跃状态才设置。换号、disabled 传入 null、重新启用均需该 scope 自己主动读取；同一 scope 已主动读取后的返回刷新保持不变。共享 controller、分页替换当前页、失败保留原页、20 条页长和 10 页上限未改。

跨 A→B→A、旧回调、null 后恢复、隐藏状态和无效 binding 共 5 项失败均复现后转绿；最终 16 项 hook 测试通过，包括分页迟到、旧 finally、卸载、权威响应校验及未提交的 Suspense 账号切换。

## 验证与限制

- 完整移动端 DOM 回归：**61 文件、629 项通过**；相关 Node 契约 **91 项通过**，去重合计 **720 项**。新增草稿 18＋列表 16＝**34 项**，包含于 629 项中；定向重跑不重复计数。
- 完整 Web app／node／server、移动端 TypeScript，以及两个新测试的独立 strict／noUncheckedIndexedAccess 检查通过。
- 全量 lint：**2,229 文件、0 错误、102 警告**。按文件／规则／严重性核对，既有警告数量与归属无增减；两个 hook 的原 set-state-in-effect 提示保留，没有关闭规则。
- `check:mobile-guardrails` 对应的架构检查和 staging binding 离线检查均通过，既有 App／mobileOidcAdapter 规模提示保留；源码提交前 diff 检查通过。
- 双人只读复核无新增阻断。StrictMode 测试验证初始未绑定回调及挂载不写入；有效旧 scope 由另行捕获真实 controller 的换号／卸载／重新挂载用例验证。Suspense 证据限定为未提交 transition，不扩大为同步 hide/reveal 验收。

实际输出见 [完整移动回归](phase20-evidence/mobile-regression.txt)、[相关契约](phase20-evidence/ai-design-contracts.txt)、[草稿原始红基线](phase20-evidence/ai-design-draft-before.txt)、[列表修正后的红基线](phase20-evidence/ai-design-list-before-corrected.txt)。列表首次尝试曾有测试 props 错误，修正后在原源码重跑的 5 个失败才作为本批完整红证据。

汇总与精确命令见 [validation-results.json](phase20-evidence/validation-results.json)，诊断见 [lint-results.json](phase20-evidence/lint-results.json)，改动范围见 [change-scope.json](phase20-evidence/change-scope.json)，证据摘要见 [SHA256SUMS.txt](phase20-evidence/SHA256SUMS.txt)。

测试使用本地 React DOM 和原生边界替身、合成账号及响应，不代表真机或线上业务验收。本批依赖未变，沿用第十八批 Doctor 20/21 与 6 包补丁兼容提示；历史 HTTP 封存输入缺失和未完成的发布门禁仍保留。

## 后续与回退

下一批优先核对 AI 任务只读恢复及私有成果操作回调的账号／对象绑定，先用本地测试复现具体问题再改代码。本批对这些邻近 hook 只做静态阅读，不能当作已确认或已修复的问题，也没有执行真实生成或删除。

B04 仍有 102 条警告及原生／设备门禁。F03 已接通的创作确认购买与本人作品入口、F07 的部署与真实交易、F04/F05 的真实样本和真机验收继续按主计划分别推进。消费者 APP UI、真实发布和每次安装包构建的具体授权边界不变。

源码回退使用审查后的 `git revert ab31dcc1799643389cadc966a1df3da6c666bfaa`。本批无数据库结构、线上状态或依赖变更需要回滚。源码提交与本地测试通过不代表服务已部署或手机上的安装包已更新。
