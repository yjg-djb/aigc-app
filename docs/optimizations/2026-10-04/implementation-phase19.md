# IDO 4.2：第十九批——模板和内容分页的生命周期隔离

日期：2026-10-04。本批继续 B04，优先修复警告审查中发现的真实请求归属问题：模板切换筛选／账号后保留的回调，以及内容流切走又切回相同分类时的旧分页，都不能作用于新列表。另将交易控制器的失效计数改为当前 effect 捕获的值，并补充真实 hook 生命周期回归；这是保持现有语义的表达调整，不宣称发现了交易串号事故。

APP 的 JSX、组件呈现、布局、样式和图片资产均未改。没有新增全局状态系统、修改网络客户端、支付 SDK 或发布配置；未升级依赖、构建安装包、部署或执行真实交易。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 基线：`4ad84c11459ed436d41e903679df74a1f3a7cd5d`。
- 检查点：`checkpoint/uiux-42-phase19-20261004`。
- 源码及回归提交：`29a0022d3be63578db6b23603a0db9572938f4f0`。
- 保留原有三个 `__pycache__` 目录；没有通过删除缓存、改编译配置或关闭检查来完成本批。

## 模板列表

旧 `more` 回调捕获旧筛选读取函数和 cursor，却在调用时读取共享的当前 owner，使旧模式结果可能被新列表接受。另在页面不活跃时，effect 提前返回，换号后的 hook 仍可能返回此前账号的模板列表。

此次把列表结果和操作绑定到当前参数及已提交的访问生命周期；旧分页、重试、打乱顺序和迟到的失败／finally 都不能操作新列表。不活跃或换号时不返回旧账号来源的数据；未提交的 Suspense 渲染不能关闭当前已提交列表。保持搜索 debounce、分页去重、服务端来源和原 UI 接口。

## 内容流

旧 scope 使用分类、账号等字段拼接的字符串。在 `recommend → following → recommend` 或账号 `A → B → A` 后，字符串可以与此前相同，旧分页／旧操作回调便可能重新通过检查。原实现的 6 项红回归覆盖相同 cursor 的旧分页、旧 finally、新访问中的旧权威数据回调和旧 readiness 后继续请求等问题。

此次用参数 owner 和每次 effect 激活的独立生命周期标识区分访问，复用已有 typed request gate 取消离开后的读取。首屏、分页、重试及权威数据接纳都检查已提交的归属；每个分页拥有独立请求标识，finally 只能释放自己。新状态按归属派生 loading，不在渲染中修改 ref，也不借助延时 setState 或关闭 lint 规避警告。保留服务端权威 revision 检查、返回定位最多 5 页／100 条上限和错误重试。

## 交易控制器

原 cleanup 的 `lifetime.current++` 是有意让旧访问失效，不是应直接删除的操作。现在捕获 setup 时的 epoch，cleanup 将该访问标记失效，不再读取可能变化的 ref。保留权威回读、核验后接纳、未知结果同键重试、换号及卸载限制。

测试验证 StrictMode 重放、账号切换再切回、卸载、旧请求 finally 不得解除新请求的锁，以及回执后权威回读失败不得提前成功。没有修改结算 controller 或改变支付事实来源。

## 验证

- 完整移动端 DOM 回归：59 个文件、595 项通过；Node 会话契约 39 项通过，去重合计 **634 项**。新增模板 12、内容流 22、交易 8，共 **42 项**，已包含在 595 项中；定向重跑不重复计数。
- 完整 Web app／node／server TypeScript、移动端 TypeScript，以及三个新增测试的独立 strict／noUncheckedIndexedAccess 检查通过。
- 全量 lint 扫描 2,227 个文件，**0 错误、102 警告**，较上一批 105 条减少 3 条；源码范围与规则未缩减，新增 3 个测试文件纳入检查。
- 移动端架构门禁、staging binding 离线检查和 `git diff --check` 通过。原有 App 与 mobileOidcAdapter 文件职责阈值提示保留。
- 模板原始基线 7 失败／2 通过；StrictMode 旧回调与 Suspense 重连问题分别复现后修复。内容流原始 6 个失败是此前工具结果的显式记录，原始 stdout 当时未保存；文件以 `recorded_result` 标注，不能视为原始日志。交易新增 8 项在修改前后均通过，验证的是行为保持。

完整回归实际日志见 [mobile-regression.txt](phase19-evidence/mobile-regression.txt)，会话契约见 [commerce-session-contracts.txt](phase19-evidence/commerce-session-contracts.txt)；汇总见 [validation-results.json](phase19-evidence/validation-results.json)，警告差异见 [lint-results.json](phase19-evidence/lint-results.json)，修改边界见 [change-scope.json](phase19-evidence/change-scope.json)。证据文件校验值见 [SHA256SUMS.txt](phase19-evidence/SHA256SUMS.txt)。测试使用本地合成数据，复现结果不表示已观测到生产环境串号事件。

本机 React/DOM 的原生边界替身只用于控制逻辑回归，不是 iOS/Android 真机、安装包或发布验收。沿用上一批 Doctor 20/21、6 包补丁版本兼容提示及历史 HTTP 封存输入缺失的限制；本批依赖未改，没有重跑在线 Doctor 或构建。

## 下一批与回退

继续检查 B04 的非可视状态所有权，下一批优先验证创作草稿的并发操作／返回恢复，以及作品列表在换号后是否仍遵守“显式读取”。本批静态审查发现了值得回归的路径，尚未动态确认或修改，不能把它们算作已修复。其余警告按职责审查，不为清零盲目改组件或关闭规则。

B04、真实支付退款、部署和真机验收仍未全部关闭，F03/F04/F05/F07 的其他条件沿用主计划。消费者 APP UI 和每次安装包构建继续遵守具体授权边界。

源码回退使用审查后的 `git revert 29a0022d3be63578db6b23603a0db9572938f4f0`。本批没有数据库结构、线上状态或依赖变更需要回滚。验证证据及摘要见 `phase19-evidence/`。
