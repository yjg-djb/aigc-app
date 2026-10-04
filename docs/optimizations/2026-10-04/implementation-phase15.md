# IDO 4.2：第十五批——商家／平台售后队列操作确认

日期：2026-10-04。继续 F07，修复售后队列重复提交、未知结果覆盖原意图、旧详情误确认以及换号后的旧回调问题。商家和平台管理页面属于用户已授权范围；消费者 APP UI、原生页面、依赖和 SDK 配置未改。未构建安装包、部署、发布 OTA 或处理真实退款。

## 基线与提交

- 工作树：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；分支：`codex/mobile-ux-3-20260919`。
- 修改前基线：`16b91702ba59cca5087e764e9816ecb047646477`。
- 检查点：`checkpoint/uiux-42-phase15-20261004`，指向上述基线。
- 源码及测试提交：`562d899d23774d884e462162950140ef2df09e4e`，22 个文件。
- 无 schema 或依赖变更；三个原有 `__pycache__` 目录保留。旧消费者 API 与库存补偿写入流程未改。

## 已完成

1. 队列动作先 GET 当前详情，展示具体售后单、版本、申请与核准金额，再填写处理说明提交。取消自动代填“已核对证据”和自动核准全部申请金额；平台批准要求明确金额，换货发出要求物流公司与运单号。保留当前后台风格，增加明确反馈、字段标签、错误聚焦和重试入口。
2. 提交前再次读取详情。身份、售后归属、版本、状态、申请原因或金额变化时停止本次写入，要求按最新记录确认。同步锁覆盖同帧双击、分页请求和操作；未知结果期间不能修改原表单、切换动作或翻页。
3. 新增 `GET /api/{merchant|admin}/after-sales/:id/action-receipts/:key`。服务端使用现有幂等表、售后事件及退款命令读取最小证明，绑定当前账号、角色、售后单和原操作编号，不暴露买家信息、完整事件或支付资料。普通操作必须同时存在对应事件；退款操作还必须匹配持久化命令，且每次读取重新核验当前财务管理权限。店铺停用后旧证明也不可继续读取。该接口不创建退款或推进售后状态，无新增 schema。
4. 客户端按服务端规范化规则计算原操作 SHA256，与独立读取的证明核对后，再 GET 同一售后详情。版本必须推进且不早于回执／证明；同版本状态或核准金额冲突被拒绝。后续状态可以继续推进，但必须存在本次准确操作的持久化证明。
5. 丢失响应、超时或回执不明时保留原编号和内容，显式重试仍使用同键同内容。已有有效回执时，恢复仅 GET 证明和详情，不重复 POST。首次明确拒绝才释放该意图，曾经未知的操作不会因后来拒绝被当成从未执行。退款任务受理文案与渠道到账结果区分。
6. 凭据绑定页面连接，使用既有单一 HTTP 客户端，10 秒请求上限，`no-store`，401 不自动恢复重放。退出、换号、身份重验和角色 A→B→A 均使旧连接失效。分页同步锁与已读取版本记录防止旧列表覆盖新状态；同版本但状态、金额或更新时间冲突也不能覆盖。

未决意图只保存在本页内存，离开或身份更新后不会自动重放；重新进入须先读原售后单。本批仅覆盖售后队列及其身份外壳，库存补偿申请／复核的恢复和权限绑定继续下一批。表单要求填写依据不等于新增证据附件查看或上传，相关媒体能力仍另行推进。

## 验证

**14 个文件、170 项相关测试通过，无失败或跳过。重复运行不累计。**

- 单元及页面回归：13 个文件、163 项。包含新客户端 17 项、控制器 44 项、实际页面 11 项、操作证明 7 项，以及既有路由、退款调度／财务权限、核准金额、消费者权威、售后结算、管理权限和分配入口回归。
- 本机 PostgreSQL：1 个文件、7 项。独立随机测试库验证真实受理→平台批准后的旧操作证明、账号／角色／请求隔离、不完整事件拒绝、真实持久化退款命令及财务撤权、治理停店后的拒读。实际客户端解码、SHA256、回执／证明／GET 校验直接连接这些真实返回值，旧详情被拒绝。未调用支付提供方；临时库已清理，容器恢复原停止状态。见[测试输出](phase15-evidence/postgres-tests.txt)。
- 控制器首轮回归检出申请原因未纳入提交前核对、已读取详情被旧列表覆盖及同版本状态／金额冲突，修复后 44 项全部通过，没有放松断言。
- 全部修改文件 ESLint 通过，0 警告；客户端、控制器、身份连接、实际页面测试和后端的严格定向 TypeScript 通过。
- 全量 Web 类型诊断：**基线 53，当前 52，新增 0，减少 1**。减少项来自补全退款调度测试的 repository 夹具必需方法。曾发现新页面测试误用查询参数，修正后再做完整基线对照，见[结果](phase15-evidence/typecheck-baseline-comparison.json)。仍有 52 项既有债务，B04 和完整发布门禁未关闭。
- 架构检查 519 个服务端模块通过；移动端 guardrails、staging binding、`git diff --check` 通过。原有移动文件 526／513 行职责提示保留。
- 浏览器使用真实管理页面、控制器与 typed HTTP 客户端，身份和 API 为本机合成替身。桌面 1280×950、窄屏 390×844、窄屏 200% 字体无横向溢出，人工检查截图；平台明确核准金额、商家丢失回执／同键重试、旧 GET 拒绝、仅 GET 恢复和手动刷新通过。共 3 次合成 POST，0 非预期浏览器错误；没有访问真实 API。本批未做 axe 或真机验收。
- 复用已安装 Playwright／Chromium 与 Node，无工具安装或系统代理变更。浏览器和临时预览服务已关闭。

浏览器证据：[结果](phase15-evidence/browser-results.json)、[平台金额表单](phase15-evidence/aftersales-platform-desktop.png)、[商家断网恢复](phase15-evidence/aftersales-merchant-retry.png)、[已确认详情](phase15-evidence/aftersales-merchant-confirmed.png)、[200% 字体](phase15-evidence/aftersales-text200.png)。所有截图为合成资料，摘要见 [SHA256 清单](phase15-evidence/SHA256SUMS.txt)。

主要测试命令（现有直接 Node 入口，未升级 pnpm）：

```powershell
node node_modules/vitest/vitest.mjs run --project ordinary tests/unit/after-sales-operations-client.test.ts tests/unit/after-sales-operations-controller.test.ts tests/unit/after-sales-operations-page.test.tsx tests/unit/after-sales-action-receipt.test.ts tests/unit/after-sales-routes.test.ts tests/unit/refund-command-scheduler.test.ts tests/unit/refund-finance-authorization.test.ts tests/unit/refund-allocation-entry.test.tsx tests/unit/after-sales-web-api.test.ts tests/unit/after-sale-approved-amount.test.ts tests/unit/after-sales-consumer-authority.test.ts tests/unit/after-sales-settlement.test.ts tests/unit/management-operations-authorization.test.ts --reporter=dot
# 仅绑定 loopback 测试数据库；套件创建并销毁独立随机库。
node node_modules/vitest/vitest.mjs run --project ordinary tests/integration/after-sales-action-receipt-postgres.test.ts --hookTimeout=90000 --reporter=dot
node scripts/check-architecture.mjs
node scripts/check-mobile-guardrails.mjs
node scripts/check-mobile-staging-build-binding.mjs
git diff --check
```

## 后续与回退

下一批继续 **F07 库存补偿申请／复核的未决恢复与权限隔离**：保留原操作内容和编号，核对准确回读，防止更换账号或详情后旧回调生效。本批没有把整套库存补偿流程标为完成。

新客户端须与本次操作证明接口匹配部署；旧服务没有该接口时，操作将停留在待核对并明确报错，不会假装已确认。本轮未部署、未构建安装包、未执行真实退款。真实管理身份、渠道限额交易、物流与设备验收，以及第十二批 schema 的受控安装仍待分别完成。

回退使用审查后的 `git revert 562d899d23774d884e462162950140ef2df09e4e`。该提交没有数据库结构变更，不能通过 Git 撤销真实售后／退款事实；不要删除既有幂等或审计记录。本轮没有线上状态需要回滚。
