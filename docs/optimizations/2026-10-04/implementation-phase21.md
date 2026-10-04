# IDO 4.2：第二十一批——AI 辅助逻辑的任务与私有成果归属

日期：2026-10-04。本批承接上一批的 AI 任务恢复和私有成果操作审查。两处辅助逻辑尚未接入主创作入口：生产源码中 `useAiTaskRecovery` 只有定义，`useAiPrivateResult` 由 `AiPrivateResultPanel` 使用，但未找到该面板的主入口调用。当前 `CreateScreen` 使用 `useDesignerSession`、`useAgentWorkspace` 和 `useCanvasImage`。本批只修辅助代码的已复现问题，不代表当前手机创作页面已经更新。

## 基线与边界

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 基线：`a63b119391d4b382c390ef7a5f60a79309866cb4`。
- 检查点：`checkpoint/uiux-42-phase21-20261004`。
- 源码与回归提交：`00862d67eadf259a27337bb1dbaf157d8563adca`。

已完整读取移动端 ADR、强制规约、policy 和 SDK registry。APP UI、组件呈现、布局、样式、媒体资产、共享 controller、typed client 和依赖配置均未改。未启用新入口，未构建安装包、部署或执行真实生成／删除／交易；原有缓存目录保留。

## 任务恢复

原回调执行时读取共享 handle，旧账号／旧任务的 `openTask`、`resume`、`pause`、`clear` 能作用于后来创建的控制器；单个 operation 引用也可能被被阻止的刷新覆盖，快速返回时漏掉真正请求的结算。现在回调捕获准确的已提交 handle，换任务、clear、换号和卸载均使旧 handle 失效，未提交的隐藏／换号渲染没有操作权限。

每个 handle 用自己的待完成 Promise 集合跟踪观察，不额外限制 controller 的 busy 规则。手动刷新仍可中断轮询等待或旧的轮询 GET。自动恢复等待拥有每次 effect 独立的 token；手动暂停会取消它，手动恢复执行结束（settled／paused）时，只结束调用时捕获的等待，不能误杀后来访问的等待。被阻止的刷新不取消必要恢复。

独立复核曾发现集合等待在手动恢复结束后额外开启一轮轮询，实测期望 9 次 GET、实际 16 次；补充 token 处理后通过，保留 6 次轮询上限。扩展原始基线 25 项中 18 失败／7 通过；最终 27 项新测试通过，全程仅 GET，不开放提交／取消／重试写入。

## 私有成果

所有操作绑定具体账号、generationId 和已提交控制器。旧 load、删除确认／取消／执行、图片错误回调不能转向后来打开的对象；尤其旧删除回调不能借用新对象的确认状态发出 DELETE。图片错误还必须匹配当次 ready 快照，因此同一对象重新加载后，旧 Image 错误不会清除新预览。回调同时检查创建它的渲染是否可见，以及当前页面和原生前台状态。

采用组件局部 `useSyncExternalStore` 适配既有 controller 订阅，读取缓存快照。useMemo 只创建未连接的局部适配器，layout effect 每次建立新的 controller／scope；清理先使 scope 失效，再取消订阅、请求和定时器。没有新增全局状态系统或在渲染期间启动控制器、请求和监听。

保留隐藏清除图片、返回后手动加载、服务端有效期／本地最长 60 秒清图、先确认后删除，以及结果未知时只允许显式重试、204 回执才确认撤销等规则。原始 6 个失败和复核追加的隐藏渲染用例均修复；最终 27 项新测试通过。

## 验证与范围

- 完整移动端 DOM 回归：**63 文件、683 项通过**；相关 Node 契约 **100 项通过**，去重合计 **783 项**。新增任务 27＋私有成果 27＝**54 项**，均包含于 683 项；两次定向测试重复包含的 12 项焦点测试不重复累计。
- 完整 Web app／node／server、移动端 TypeScript，以及两个新测试的独立 strict／noUncheckedIndexedAccess 检查通过。
- 全量 lint：**2,231 文件、0 错误、102 警告**，既有诊断归属与数量无增减；两个修改 hook 与新测试的目标检查均为 0 错误／0 警告。
- 移动端架构门禁和 staging binding 离线检查通过；既有 App／mobileOidcAdapter 文件规模提示保留。源码提交前 diff 检查通过，独立只读复核无新增阻断。
- 证据纠正：私有 hook 中间版本新增过一条 set-state-in-effect 警告，曾被误称为既有；原源码 stdin 检查证实基线为 0 后已更正，改为订阅表达并验证最终为 0。任务作者的部分无输出类型／lint 检查未实际生成 raw 文件，现仅记真实工具退出码，不把预期路径当作日志。

实际输出见 [完整移动回归](phase21-evidence/mobile-regression.txt)、[相关契约](phase21-evidence/ai-task-private-contracts.txt)、[任务红基线](phase21-evidence/ai-task-recovery-before-expanded.txt)、[私有成果红基线](phase21-evidence/ai-private-result-before.txt)。原始中间诊断及复核红测均保留，来源和计数详见 [validation-results.json](phase21-evidence/validation-results.json)。

调用关系见 [creation-hook-references.txt](phase21-evidence/creation-hook-references.txt)，lint 结果见 [lint-results.json](phase21-evidence/lint-results.json)，文件边界见 [change-scope.json](phase21-evidence/change-scope.json)，校验值见 [SHA256SUMS.txt](phase21-evidence/SHA256SUMS.txt)。

本地 React DOM、原生边界替身和合成 HTTP／图片数据用于控制逻辑回归，不代表真机、线上或发布验收。真实 iOS／Android 与发布门禁仍未关闭；本批未修改依赖或重跑 Doctor，沿用第十八批 20/21、6 包补丁兼容提示，以及历史 HTTP 封存输入缺失的限制。

## 下一批与回退

下一批转回主创作入口实际使用的 `useDesignerSession`／`useAgentWorkspace`／`useCanvasImage`，优先验证初始化等待期间离开页面、切换作品和快速返回的请求归属。当前仅核对调用关系及静态代码，不把待验证路径写成已确认问题。

F03 的确认购买与本人作品入口、F07 的部署及真实交易、F04/F05 的真实样本和设备验收继续按主计划分别推进；APP UI 和每次安装包构建仍须具体允许。

源码回退使用审查后的 `git revert 00862d67eadf259a27337bb1dbaf157d8563adca`。本批无数据库、线上数据或依赖变更需要回滚。
