# 6.3-A：文字引导失败关闭与迁移接收记录

2026-09-06，北京时间。本批为独立本地代码交付，不代表真实 AI、主 App 新包或发布验收完成。当前总计划是[P3：AI与支付首发并行](./IDO消费者移动端-6.3整体开发计划-AI与支付首发并行-2026-09-06.md)，覆盖旧P1/P2首发后再做AI/支付的排期。

## 本次行为与合同

此前 `createProviderAiEngine({allowDemo:false,...})` 在缺少文字模型密钥时仍返回 `mode=demo` 的成功引导，服务层随后把它保存为已完成命令。本批改为**503 `AI_GUIDE_NOT_CONFIGURED`**；图片模型是否已配置不会影响文字模型的判定。空串、空白和缺失文字配置均失败，不执行 fetch 或 DNS。

只有明确 `allowDemo===true` 才允许确定性演示引导。adapter通过只读 `guideDemoAllowed` 显式提供此能力；服务层在新结果、完成回执重放和本人精确GET三处统一校验。缺省未声明能力的替换引擎也不能输出demo成功。离开演示环境后，历史demo命令返回**503 `AI_GUIDE_DEMO_DISABLED`**，保留其原始完成记录，不删除或改写历史证据；明确演示环境仍可读取自己的演示记录。

未配置的新命令使用已有服务端命令账本记录 `failed / providerInvoked=false / result=null` 和安全机器错误码，provider/model标记`unconfigured`。同一账户原键重试或GET保持已有 **409 `AI_GUIDE_PREVIOUSLY_FAILED`**；后来补齐配置也不自动复活旧键或再调用Provider。原键换内容仍是幂等冲突，另一账户不能读取此结果。配置好的Provider返回失败或坏JSON仍显式失败，即使允许演示也不做降级。

HTTP成功形状、原有caller-owned key、账号归属、回执校验及客户端权威重读不变；没有新路由、第二套状态或数据库迁移。API保持b80、schema保持0093。本批不把服务端账户作用域谎称新增了会话绑定能力，现有客户端会话与外层实时流量门禁原样保留。

## 文件与来源分离

- `server/engines/provider-ai-engine.ts`：未配置拒绝、显式demo能力和准确运行时元数据。
- `server/context/ai-generation.ts`：typed engine增加可选能力声明，缺省拒绝demo。
- `server/orchestration/ai-generation-service.ts`：新结果／重放／GET统一运行环境校验。
- `tests/unit/provider-ai-engine.test.ts`：既有演示测试改为显式授权演示；配置错误断言保留。
- `tests/unit/ai-guide-unconfigured.test.ts`：新增9条，覆盖空白配置、独立图片配置、演示隔离、Provider失败、原键终态、换号、后来配置恢复及历史结果。
- P3总计划与本记录为本批独立文档。

以上业务文件不在迁移的50文件清单内；不依赖CB03对bootstrap、数据库连接或rehearsal工具的新修改。只提交这7份独立成果，CB03代码及旧计划保持未提交身份。完整工作区验证包含已迁移WIP，但不因此将其验收或提交。

## 新目录实际验证

所有下列结果均在1ba3新目录重跑，使用现有Node **24.19.0**、Vitest **4.1.10**和既有已安装编译/检查工具。新目录未安装/升级依赖：本地package目录链接只读复用来源工具，缓存目录属于新工作区；沙箱最初拒绝读取已安装Vitest，取得工具执行授权后成功。没有更改package/lock，也没有读取私有env配置。

| 检查 | 实际结果 |
| --- | --- |
| 修复前回归 | 新增首轮7条中5失败/2通过，复现关闭demo仍返回成功；保留失败记录，不称初始已通过 |
| 最终聚焦Provider/guide/service/route/operations | **5文件 / 70通过**，其中新增失败边界9条；Provider响应均为合成内存输入，无真实调用 |
| 全量Vitest最终 | **206文件通过 / 16数据库文件跳过；1649通过 / 175显式跳过** |
| 根TS / 移动TS | `tsc -b`及移动`tsc --noEmit`均退出0 |
| ESLint | 0错误 / 38既有warning；未关闭检查 |
| 移动合同 / App API合同 | **136/136、4/4** |
| 架构 / runtime lock / mobile guardrails / config | 128模块、40精确包及两项移动检查均通过，执行package脚本对应的现有Node入口 |
| 本地生产构建 / bundle / media | 均通过；入口JS324.45KiB/gzip98.59，首屏JS566.31/gzip172.38，CSS172.99/gzip26.14；海报0.41MiB，公共媒体24.79MiB |

全量Vitest第一次默认发现把 `.tmp/handoff-6.3-receive/verified-files` 中归档的测试副本也纳入运行，出现12个副本导入失败（这些副本不是完整工程）；报告为210文件通过/12失败/16跳过，1986通过/201跳过。随后仅通过命令行 `--exclude '.tmp/**'` 排除迁移临时副本，正式测试断言、Vitest配置和门槛未变，得到上表完整最终结果。原失败日志 ` .tmp/verification-6.3-A/unit.log` 和最终 `unit-final.log` 均保留。

本批未改PG repository/schema/事务，新增逻辑属于adapter和服务结果投影，用生产服务＋内存仓库验证；**没有重跑真实PG**，175跳过不计本批通过。历史PG175通过仅作为原交接记录。未修改渲染UI，未重跑浏览器/真机；旧Playwright或auth Spike证据均未冒充当前主App或本批设备证据。

## 迁移及剩余边界

恢复前确认新隔离worktree HEAD精确为 `2b1d485a017188d5a55ed4c5a4c38ab310495b6a`、工作区干净，固定引用 `codex/mobile-p0-p1-hardening-20260826` 仍为 `f2d139f9b1025b45a65155de16e1e4520dcefc0f`。源只读为a31e，不是另一个任务09988b5d…。

归档SHA256 `fb090ceaa665daeca7cd2ae227190987e8ef540afa22ad6e49e61cda82acae88`匹配。严格验证50成员精确等于manifest、普通相对文件、无链接/绝对路径/父跳转；在新目录唯一临时目录解出并核对每个字节数/SHA256后才恢复。恢复准确18 modified/32 untracked。业务批次后再次核对源和目标所有50份仍与manifest完全一致，固定引用未变；源与归档全部保留。

CB03仍incomplete，`RECOVERY_RPO_RTO_NOT_ACCEPTED`未接受，`nextBatchAllowed/deploymentReady/stagingExecutionAuthorized=false`保持原样。新独立代码批次不关闭这些gate。

`AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false`和真实支付/退款/媒体/分享举报/推送/Internal Release关闭边界不变。没有native/Expo/SDK registry、android/ios、EAS、部署、现有云环境/身份/域名/远端DB、商店备案提交或购买/兑换。最早Expo只读复核仍为9/8 18:09，北京时间；新主App/新二进制还需授权及真实设备复验。

下一步按P3推进AI controller→typed repository→任务恢复/本人结果纵向流程，并行准备支付typed adapter与渠道协议合同；真实接通依次补私有结果生命周期、审核/标识、商户/Provider与当前双平台证据，不以本批失败修复宣称AI或支付已完成。
