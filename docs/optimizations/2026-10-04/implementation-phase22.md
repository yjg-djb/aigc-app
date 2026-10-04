# IDO 4.2：第二十二批——主创作入口的会话、操作与图片归属

日期：2026-10-04。本批转回主创作入口实际调用的 `useDesignerSession`、`useAgentWorkspace` 和 `useCanvasImage → usePrivatePreview`。修复代码已在本地完成验证；没有发布到用户手机或线上服务。

## 基线与边界

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 基线：`b3a1d165247ec07f20a2f3da4b14a2f34f6103cd`。
- 检查点：`checkpoint/uiux-42-phase22-20261004`。
- 源码与回归提交：`3481d4fed941bd3f26750b85ffdf313dd9b0e062`。

已核对 AGENTS 和四份移动端治理文件。修改三个非可视 hook、新增三个回归文件，并修正一个既有商品内容测试文件的异步图片等待，共七个文件；保留 APP JSX、组件呈现、布局、样式、素材、共享 controller、workspace／registry、typed client、依赖及原生配置。未构建安装包、部署或执行真实生成、删除、交易；原有未跟踪缓存保留。

## 主入口的实际范围

`CreateScreen.tsx:104` 调用设计会话，`:105` 用会话的项目／任务／版本调用 Agent 工作区，`:110` 和 `:115` 分别读取当前和保留设计图；`useCanvasImage` 委托私有图 hook。共享工作区和图片逻辑也用于 Studio 及既有作品展示。

父组件会在换号、显式模板／草稿切换及导航失焦时按 key 重挂画布。因此同 hook 的账号 A→B→A 等用例属于额外的边界防御，不能全部描述为手机上的实际导航方式。但旧异步初始化在卸载后完成、后台再回前台、同画布任务版本更新，以及 registry 重用同一草稿 controller 都实际可达；父 key 无法代替这些操作的归属检查。

## 设计会话与草稿

原 `refresh` 在等待 `initialize` 后仍使用旧渲染的 active 值，离场后能重新激活旧 controller；直接返回的 controller 方法也会在同一草稿再次激活后接受旧页面事件。现在局部 ownership 订阅适配器在 layout 阶段为已提交的可见页面同步发布独立 owner，回调捕获该次 owner，等待初始化和服务端刷新后重新检查。文字／属性编辑立即可用；activate、submit、refresh 仍受网络 enabled 和页面可见状态限制。初始化失败仍通过原 persistence.error 呈现，当前页面可以重试。

离开时先关闭旧页面的操作权限，仍执行原 `flush` 和 `suspend`；没有取消账号所属的草稿持久化。450 毫秒保存延迟、未发送输入、原幂等键与待确认发送保护保持。旧 authority GET 完成不能覆盖新访问，也不能越过 cleanup 再次 flush。

设计会话基线 20 项中 17 失败／3 通过。第一修复曾错误地让本地编辑等待初始化，完整回归中的原有画布／键盘 4 项用例发现输入被丢；现已通过同步发布本地编辑 owner 修正，原有失败测试未改。最终新增 23 项，与既有画布 9、键盘 2、controller 34 和草稿 6 项的定向检查共 74 项通过；另外核对了 enabled=false 时合法编辑仍按原 450 毫秒延迟保存。测试使用真实 hook／workspace／controller，网络 client 与 storage 为严格类型的本地替身。

## Agent 工作区

原操作执行时读取共享最新 lease，旧确认／取消能转到新任务，旧生成会混用旧渲染信息和新 client；同一 lease 内，旧 idle 页面的清空／打开草稿／刷新还会影响后来的未知提交。现在回调绑定已提交 observation、具体 lease 和事件版本，状态转换即时使旧事件失效。运行中的操作继续按自己 lease 完成原命令，不被自身中间状态更新打断。

轮询改为捕获已提交的回调，取消 render 阶段的 readLatest ref 写入。旧分页、finally、未提交 Suspense 和失焦回调被隔离；隐藏后重新连接时不暴露已关闭 client。不存在错误时 dismissError 不产生状态更新，保持原轮询时间。未知命令、原内容与幂等键仍跨焦点保留，自动恢复只读取；明确重试仍使用原键，后来一次拒绝不能推翻先前未知提交。

基线 8 项全部失败；最终新增 25 项通过。最终业务源码相关集成单次 118 项通过（当时 24 新＋94 既有），随后新增首次连接失败后重试用例并检查最终 25 项；统一移动回归按最终文件去重。复核中发现的 Suspense 关闭 client 和无错误时推迟轮询两项也有补丁前失败记录。

## 图片加载与事件

原异步图片读取已能丢弃旧响应，但 `retry` 和 `onImageError` 没有相同的归属保护。旧回调能清空新 owner／新作品的图片，或在同 URI 续期后撤销新的授权帧。现在每次 effect 有独立的局部请求 scope；回调既匹配当前 scope，又匹配具体快照。图片到达时先更新 scope 的内部快照，再通知 React，覆盖“新图已收到但尚未提交渲染”的队列竞争。

手动重试保留仍有效的图及其原始 expiresAt，不延长授权；新 effect 接管事件，旧重试不能反复重启请求。初次图片仍在读取时，保存动作触发的 retry 现在等待已有请求，不再取消并重复读取；此行为有单独回归，不伪造图片加载或保存成功。正常当前图片错误、显式重试、续期、授权拒绝、短暂网络断开和到期清图规则继续验证。

最初 10 项基线中 9 失败／1 通过；复核追加的 2 项“续期响应先到、旧事件紧随”在第一补丁仍失败，现已修复。最终新增 13 项加既有续期 13 项，共 26 项通过。中间补丁直接修改 scope 字段触发过 2 条 immutability 错误，已改为 effect 内闭包管理可变请求状态；没有关闭规则，最终目标 lint 为 0 错误／0 警告。

## 验证及证据

- 完整移动端回归：**66 文件、744 项通过**；相关 typed client 契约 **53 项通过**，去重共 **797 项**。新增 **61 项**（设计会话 23、工作区 25、图片 13），均包含于 744 项，不重复累计定向测试。
- 完整 Web app／node／server 和移动端 TypeScript 通过；三个新测试各自的 strict／noUncheckedIndexedAccess 检查通过。
- 全量 lint：**2,234 文件、0 错误／102 警告**。与上一批逐文件／规则／级别数量一致；三个 hook 和三个新测试均无诊断，既有商品内容测试保留原来两条 effect 依赖警告（包含于 102 项）。没有放宽规则或缩减范围。
- `check:mobile-guardrails` 的两项底层脚本均通过（架构和 staging binding），保留 App／mobileOidcAdapter 的既有规模提示；使用已安装 Node 24.19.0 直接执行同一脚本，不安装或升级依赖。
- 最终 diff 检查和独立只读复核通过。

完整输出见 [移动回归](phase22-evidence/mobile-regression.txt)、[客户端契约](phase22-evidence/client-contracts.txt)、[设计会话红基线](phase22-evidence/designer-session-before.txt)、[工作区红基线](phase22-evidence/workspace-baseline.txt)、[图片红基线](phase22-evidence/private-preview-before.txt)。

执行命令、退出码、增量红绿记录和证据边界见 [validation-results.json](phase22-evidence/validation-results.json)；[lint](phase22-evidence/lint-results.json)、[调用关系](phase22-evidence/creation-hook-references.txt)、[文件范围](phase22-evidence/change-scope.json)与 [SHA256](phase22-evidence/SHA256SUMS.txt)分别记录。中间新增 lint 诊断保留在证据中，最终均已修复；既有警告保留；成功静态检查的空输出只按实际执行退出码记载。

第二次完整回归中，744 项有 743 项通过，唯一失败来自既有关联商品图片断言：商品按钮和价格已提交，但 RemoteImage 等待 onLayout 的尺寸更新后才挂载 Image。原用例单独运行 16 项通过；结合失败 DOM 和真实源码确认是断言等待对象不充分。现在两处相关断言显式等待图片出现，仍严格核对 src、金额与跳转对象，没有改生产图片组件、固定睡眠或放宽断言。同时修正该旧测试的两处严格索引类型：`getAllByRole` 若为空本就抛错，首项可明确非空，不改变断言行为。最终完整回归重新验证。

DOM 和合成网络测试仅证明本地行为，不代表匹配安装包的真机或线上验收。本批未重跑 Doctor，沿用第十八批 20/21、6 包补丁兼容提示及历史 HTTP 封存输入缺失限制；真实设备与完整发布门禁仍未关闭。

## 下一批与回退

下一批继续核对实际“确认创作 → 商品详情 → 我的作品”的调用链，优先检查保存回执、实时金额、详情与列表返回刷新的本地可复现问题。F03 服务生效、F04/F05 真实样本、F07 实际交易和售后仍按主计划独立验收；本地测试不代替部署或设备结果。

源码回退使用审查后的 `git revert 3481d4fed941bd3f26750b85ffdf313dd9b0e062`。本批没有数据库、线上数据或依赖变更需要回滚。APP UI 与每次安装包构建仍分别需要具体允许。
