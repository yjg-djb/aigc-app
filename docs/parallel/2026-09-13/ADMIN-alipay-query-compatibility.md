# 支付宝原测试单核对与响应格式兼容

用户要求继续后台联调，并用大白话解释每步意义。本步先核清遗留支付，再准备含自动过期规则的新 API 候选。

## 真实核查结果

「IDO｜后续功能开发」提供了已有本地验收记录的位置，没有代执行服务器操作。将其中订单号 SHA-256、金额、币种与 staging 唯一 pending 支付的关联订单比对，匹配成功；本机与聊天不输出订单号、用户信息或签名请求。

该验收记录为 2026-09-12 19:16 打开真实支付宝收银台、19:17 返回，用户明确要求不实际付款。现有订单为 cancelled / unpaid，支付记录仍 pending，查单任务 dead_letter。

本次进行了三次单次、只读的 `alipay.trade.query`，均使用现有 API 容器的公开配置和隔离签名服务；没有创建支付、收款、退款、重放支付动作或写数据库：

1. 原程序仍报 `ALIPAY_ORDER_QUERY_UNCONFIRMED`。
2. 仅增加脱敏 HTTP 诊断后发现：HTTP 200、目标 URL 正确、无重定向，但 Content-Type 为 `text/html`，被原来只接受 `application/json` 的规则拒绝。
3. 在短生命周期的独立 Node 进程中使用经过测试的兼容处理，未替换线上文件。收到的 JSON 原始字节通过支付宝 RSA2 验签，订单引用匹配，`code=40004`、`sub_code=ACQ.TRADE_NOT_EXIST`，没有 trade_status。

第三次响应原文 SHA-256：`c243255e9495778707b497241127647c1f464583baaffe901300671a257b992b`。
本次经过绝对路径转换的受检 transport 源码 SHA-256：`bd3bdc247b9be56d664b8499be38afca9b900f19cd217e5db02c07957a2dd1a3`。

结论：证据绑定的原测试单当前查询返回“交易不存在”；此前持续查单失败至少存在确定的 HTTP 格式兼容问题。没有把“交易不存在”伪造为 `TRADE_CLOSED`、付款失败或退款成功，也没有清除支付审计记录。原有通用查询仍将非成功业务码保留为 unconfirmed；后续若要收尾该支付，需要明确的、经过过期边界验证的审计流程，不能简单 UPDATE 消掉 pending。

## 修复范围

`server/integrations/alipay-order-query-http.ts` 现在允许该固定支付宝网关以 `application/json` 或 `text/html` 标记 UTF-8 响应。所有后续检查仍保留：固定 HTTPS 目标、禁止跳转、5 秒以内的请求超时、64 KiB 上限、UTF-8 完整性、严格 JSON 结构/重复键拒绝、原字节 RSA2 验签、商户/订单引用/金额及状态验证。

真实 HTML 错误页不会执行或展示，也不会被当成交易结果。无签名 JSON 和篡改后的 JSON 同样拒绝。该变更不升级 SDK，不改变收款/退款方法、支付金额或手机客户端。

技术对照：[支付宝官方 Node SDK](https://github.com/alipay/alipay-sdk-nodejs-all/blob/master/src/alipay.ts) 的 v2 实现按文本读取 HTTP 响应，解析 JSON 并提供响应验签；本次具体兼容原因以实际服务器诊断为依据，并保留本项目更严格的强制验签。

## 验证与部署边界

- 支付宝查询 HTTP / 协议共 113 项测试通过，其中新增 6 项覆盖不同 text/html UTF-8 标记、HTML 错误页、无签名以及篡改响应。
- 服务端 TypeScript、变更文件 ESLint、核查脚本语法、409 模块架构门禁通过。
- 独立短进程的真实查询验证通过响应验签；没有在 API 进程上热修改，也没有重启受管服务。
- `ops/management/inspect-original-payment.mjs` 是脱敏检查程序；主机调用方必须先匹配固定镜像、运行基线及历史订单证据，并在同一部署互斥锁内执行。它没有数据库写入能力。

新 API 候选需同时包含本修复和上一提交的订单过期任务。此前 `18d9` 上传镜像、以及中间 `8e9c` 本地镜像均不包含此项格式修复，不应拿来替代最终候选。

平台后台尚未切换上线，两个管理 realm、`ido-platform-admin` 仍未创建。双库在线备份恢复演练不替代正式切换的静默与最终备份。支付终态审计收尾、受管切换执行器、真实账号激活和 APP 联调验收仍待完成。

## 已完成的新候选与上传记录

源码固定为 `a510a52c08cd51b2e69dc367523cf200d86aea96`。API 镜像已构建，并在 network=none、read-only、cap-drop=ALL 容器中逐文件复核 429 个源码文件与升级计划。镜像为 `sha256:addae3c782c690b80f7a1cb4468e750e58733593f9a966bfa588803ce1e19563`，源码清单 SHA-256 为 `5b12ff80ad5345bfc49022410f599f7695e258ebb031ae88edb442a09c0b4579`。

本机文件位于 `.tmp/management-check/`：

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| management-api-a510a52.tar.gz | 83,542,762 | `19dac10c7badd4320b08b0b365ed420c5f999ccc926de311941fdd060daeabf8` |
| management-public-candidate-a510a52.zip | 3,462,746 | `e0a7be3c507bf65c498fd9cabf06d57546e942d1d33a964f1259a0a492f9e2b3` |

另有配套 `management-delivery-a510a52.json`。运行清单 SHA-256 为 `0357b5433321ffbfcfe75f61fcec56c12f5fe84d2c0251f4466035703417d9ab`，安装器 SHA-256 为 `d9340858931dbbd9a3efe20a56f532ef283dab93ec1cfb67c0998275ac9273fc`。新包 89 项，80 个运行清单文件；`FIRST_PLATFORM_ACCOUNT.json` 与前次上传包逐字节相同，没有重新生成用户 subject，也没有加入密码。

目标：`ecs-user@47.115.73.81:/home/ecs-user/ido-management-candidate-20260913-a510a52/`。独立目录和用途标记已创建，但随后 SCP 上传被自动审批拒绝，理由为约 87 MB 内部镜像、候选包与部署元数据缺少对本次具体载荷、IP 和目录的明确发送授权。

当时未更换通道或间接绕过。已经准备 `verify-staged-upload-a510a52.py`，用于上传后核查服务器文件哈希、ZIP 路径、运行清单及首个账号的无凭据边界。本机完整校验回执为 `candidate-a510a52-local-receipt.json`。

### 用户授权后上传完成

用户随后明确回复“允许”，批准上文列明的 a510a52 三个文件、IP 与目标目录。2026-09-13 22:43:10（北京时间）完成原 SCP 操作及服务器只读核验：

- 上传前重新核对本机三个文件，合计 87,006,293 字节；目标为本次创建的 ecs-user 0700 独立目录，只有用途标记，没有覆盖既有候选文件。
- 三个文件的字节数与 SHA-256 全部匹配。部署清单 SHA-256 为 `ef8f85f7d46c366db4bbba7f7d4ebfe3255eb9e17fb5e12a743055bbf5578e45`。
- ZIP 的 89 项条目及 80 个运行清单文件全部核验，路径无越界/符号链接，运行清单及安装器哈希与本机一致。
- `ido-platform-admin` 计划仍为独立平台 realm 的未创建身份，包内不含密码；本次没有加载镜像、解压、迁移、创建账号或切换服务。

上传审批阻断已解除，本次文件已完整到达服务器。原始验收回执：`.tmp/management-check/upload-verified-receipt-a510a52.json`。部署状态仍为 `deploymentReady=false`，不能将上传完成解释为管理后台上线。
