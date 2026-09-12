# 支付宝与共享测试环境交接

2026-09-12 17:24（北京时间）：维护已完成，可继续客户端联调。此交接不代表真机付款已验收。

## 当前服务与检查结果

- `ido-staging-app-01` / `47.115.73.81`，原独占部署编号 `34bcd68236c945dcaa6c181b1d505867`。
- 公网 API：`https://staging.fcztcx.com/mobile-candidate/app-api`；健康和就绪均 200，Alipay `configured=true`、`workerReady=true`。
- API/Agent/身份服务/两个数据库/边缘服务共六个角色 ready；部署记录 revision 149，监督器记录 revision 1334，入口开放。
- `ido-alipay-spike-release` 登录授权页 200；缺失 PKCE 返回正确回调上的 `invalid_request`，错误回调返回 400；未登录账户接口 401。
- 原身份持久数据保留，临时管理员已撤销，新旧管理令牌拒绝；本次无真实用户登录、无付款、无模型生成、无新 IPA 构建。

## 构建任务的接入参数

- Bundle ID：`com.fcztcx.spike.alipay.release`。
- OIDC client：`ido-alipay-spike-release`。
- Issuer：`https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867`。
- 回调：`ido-alipay-spike-release://oauth/callback`；公共授权码客户端，必须 PKCE S256，audience `ido-app-api`。
- 支付宝 APPID：`2021006197615874`。私钥保留在服务端独立签名服务，不能放入安装包或构建配置。
- 下一阶段仍需真机核对登录、支付调起、回跳、服务端支付通知/查询和最终订单状态。真实付款须针对具体测试订单确认，不用客户端回跳冒充到账成功。

## AI / 运维任务必须使用的新运行绑定

| 项目 | 值 |
|---|---|
| 当前目录 | `/srv/ido-mobile-candidate-v1/alipay-ai-review-20260912-v1` |
| 清单 SHA256 | `02bca2304040546906373e6e9dbe0e276a06017934975ebc1580c7b0cd1a04b5` |
| deploy.py SHA256 | `30c01bf077d4d2bf4f0c693aacde6d75b2f9cce9884554b747ffba88c4cf3343` |
| 运行模板 SHA256 | `ab9acba7d4d9a40a8c8911dac3ccc6a8d3ec8dc2bf872039560ef4fc4f9645f0` |
| 数据库版本 | `0119_display_try_on_candidate`，未迁移 |
| 源代码版本 | `d8a7f8118552913513b1ddb9043ed67d14c65fc0`，镜像未更换 |
| 恢复包目录 | `/srv/ido-mobile-candidate-v1/review-recovery-20260912-v2` |
| 恢复包 SHA256 | `55590ac13674a1a2ee3c99defdabb6aa643de6eb200fb664e95eef67792fda2f` |

旧 try-on 控制器或 identity 维护包固定绑定旧模板，不能直接再次 apply/recover/rollback。新的 `reviewAcceptanceRenewal.stage=opened`、`runtimeRestored=true`、`identityMaintenanceRecovered=true` 是本次恢复完成记录；原历史字段没有覆盖。后续切换须沿用原部署锁并识别完整的新后继清单，保持原审计链。

## 审核与额度有效期

- 固定图片 `ai-digital-model-v1.png`，SHA256 `079c8876216e8e504ca8630082655f565ff44ccf033b45357a0b7e4648136847`。
- 用户明确授权外发到阿里云 Green 及其临时 OSS；仅新增 1 次审核，allow，18 次上限中累计已用 5 次。
- 新固定探针 `9fb67ced-e0f5-49c9-bdb9-9cdd78c04bbf`；验收 ID `ad55f6671b6a88bc2646533185037baab1804bab69c021ca786ffed43f689348`。
- **有效至 2026-09-13 17:17:31（北京时间）**。没有自动续费/续验；不得改旧时间戳或清空审核预算。后续需要实现有明确额度和授权的续验策略。
- 原 AI 生成额度、到期配置保持不变；公开运行配置中的 designer allowance 到期为 `2026-09-12T00:00:00Z`。因此 API 健康不能证明 AI 生成额度仍有效，AI 负责任务须先核对再安排全流程生成体验。

证据：本目录 `server-maintenance-result.json`、`server-public-login-verification.json`；公网完整复查在工作区 `outputs/alipay-isolated-signing-20260910/ai-recovery-public-verification.json`。本交接不含密钥、令牌、用户密码或原始身份数据。
