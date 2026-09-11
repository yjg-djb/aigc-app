# 支付宝独立登录登记：现场检查与本机恢复演练

2026-09-11。本轮恢复了固定主机公钥校验下的 SSH 连接，完成服务器只读检查与本机合成数据演练。**没有停止、重启或修改测试服务器，Release 登录客户端仍未登记。本文不是停服操作手册或维护批准。**

## 现场结论

- 精确测试 host `ido-staging-app-01` 已通过既有 SSH 身份和固定服务器公钥连接；不需要用户继续修改 SSH 安全组或公钥来源。
- 20:10–20:14 CST 只读结果：当前六个部署角色运行中、独立签名服务 active，supervisor ready、pending=null，当前公开 manifest 与 `0119_display_try_on_candidate` 一致。部署进度 opened revision53 与 supervisor 状态 revision973 是两个不同计数。
- 精确候选 realm 存在，`ido-alipay-spike-release` 及 development client 均不存在。未发现 master 账号、候选 realm 服务账号或直接管理角色映射；用户也没有已知管理员入口。数量检查不等同于穷尽全部有效授权或管理代理，因此不能声称已取得管理权限。
- 协作任务确认没有安排新的手机验收或环境切换；这不证明用户当前没有操作，也不构成现场互斥锁。
- 已核对现行 systemd 的统一启动与恢复入口。不能单独停止 identity 容器，否则会与监督器冲突；完整维护应明确对共享 API、AI/Agent、登录及相关 worker 的影响。

## 同版 Keycloak 本机演练

脚本：`ops/mobile-candidate/rehearse-alipay-keycloak-local.py`。无参数仅预览；显式 `--run-local-synthetic` 才在本机 Windows Docker 中创建随机命名并带所有权标签的临时容器和网络。数据库不发布端口，Keycloak 仅绑定 `127.0.0.1`；使用合成 realm/用户，不读取服务器备份、商户密钥或 EAS 凭据。

演练使用与现场相同的 Keycloak 26.7.0 / PostgreSQL 16 镜像 ID，验证：

1. 已有 master realm 且没有管理员时，停止本机 Keycloak 后执行官方 `bootstrap-admin service`。
2. 临时口令通过原始 UTF-8 stdin 注入进程环境，不进入 Docker Config.Env、命令参数或输出；Windows 文本管道会转换换行，不能将文本模式直接用于此秘密通道。
3. 重启后通过管理 API 创建唯一、默认禁用的 Release client，再启用并读回；原有合成用户 ID 和主 client 关键字段摘要保持一致。
4. 完整公开导出通过现有精确配置校验；没有删除未知属性后伪装通过。
5. 立即删除临时管理 client，确认服务账号移除、无法获取新令牌，已有管理令牌请求返回401。该401是本次实测，不推断所有部署都会即时失效。
6. 按精确所有权标签删除本次容器和网络，清理结果为全部成功。

见 [同版演练回执](keycloak-local-rehearsal-review.json)。该演练使用隔离数据库的 trust 认证；它没有演练服务器的加密凭据注入、完整 supervisor 停启、备份恢复、业务排空或真机登录。演练秒数不能用作线上停机时间承诺。

演练发现 Keycloak 为没有 backchannel URL 的新 client 自动增加两个退出属性；已逐项对照该版 [官方默认实现](https://github.com/keycloak/keycloak/blob/26.7.0/services/src/main/java/org/keycloak/protocol/oidc/OIDCLoginProtocolFactory.java#L545)，校验器仅接受精确默认值。8项登记回归、相关 ESLint 和两个移动端守卫脚本通过；未新增 SDK 或改变默认禁用的注册草案。

## 公开服务预检的源码版本

旧工作区预检仍使用只支持0093/0102的兼容表，对当前0119返回 `SCHEMA_NOT_VERIFIED`。该结果保留为旧检查输入不兼容，不能说原命令通过。

随后从已审核共享提交 `05582f80e0e60cde09dc7d303db281baa1ea48f1` 提取 readiness repository、types、runtime compatibility、API error 四个原始 Git blob，复用相同支付预检逻辑，仅调整本机模块导入地址。没有修改验证规则或自动接受服务器最新 schema。20:38 CST API health、ready、匿名账户401、Discovery/JWKS均通过，见 [公开预检回执](staging-public-readiness-20260911.json) 和 [检查源码摘要](staging-public-readiness-source.json)。完整本机检查输入位于 `.tmp/alipay-preflight-shared-05582f80/`。

支付/退款通用配置布尔值为 true 只证明服务端报告配置状态，不证明具体支付宝路由、商户权限、签名器交易链路或实际支付。`clientRegistrationVerified`、`alipayRuntimeVerified`、`paymentAuthorized`、`productionEligible` 均保持 false。

## 服务器执行前仍需补齐

- 当前 supervisor 下的可执行维护包、实际互斥与受理排空控制，以及尚未停服就失败时恢复原入口状态的分支。
- 服务器内受限身份库备份与隔离恢复验证、现有加密秘密通道的受控管理注入；不回灌旧 AI/业务数据库。
- 同版完整停止/恢复演练及据此确定的影响时间、实际执行人与异常接管人。
- 用户对该具体维护窗口的批准；之后才通过受控管理 API 增加精确 client，并立即撤销临时管理权限。
- 实际 realm 的浏览器流程、scope、签名与 API 账号映射核验；生成最终 Release 源码输入并取得那一次 IPA 构建许可，随后真机验收。

当前本机实验成功不能替代这些执行条件，不下发裸 `docker stop` 或 `bootstrap-admin` 命令，也不要求用户先停服务器等待准备。
