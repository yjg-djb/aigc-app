# 独立管理账号接入

本流程适用于独立 `ido-store`、`ido-platform` 身份目录。旧 `mobile-candidate-admin-identity.ts` 是历史本地验收夹具：它在 APP realm 增加管理员，**不适用于这里的独立后台部署**。

## 准备公开配置

复制 `management-public-input.example.json` 到忽略的临时目录，填入已经确认的 HTTPS 身份服务基址、管理网站 origin 和现有 APP issuer。文件只接受公开配置，不放密码、令牌或数据库地址。

```powershell
node scripts/prepare-management-identity.mjs --prepare .tmp/management-public-input.json .tmp/management-identity-package
node scripts/prepare-management-identity.mjs --probe .tmp/management-public-input.json
```

输出目录必须不存在。生成器产出两个可导入 realm、API/Web 的独立身份变量及 `review.json`；它不创建用户、不连接数据库、不导入远程目录、不启用功能。探测只 GET 两个公开 discovery，失败退出码为 1；即使通过也不代表真实登录验收完成。

生成的 realm 使用 HTTPS、PKCE S256、最低 ACR 2 和默认 OTP 绑定；关闭自助注册、密码直授、隐式流和服务账号。audience 使用 `included.custom.audience`，不依赖另建一个虚构 API 客户端。移除本地 SMTP，密码找回在各目录邮件服务验收后另行开启。生成配置不修改现有 APP issuer/client。

## 服务端部署接线

1. 核对管理站点的精确 HTTPS origin、APP API 基址及 CORS；Web 另需真实 `VITE_API_BASE_URL`。生成器只负责身份变量，不能作为完整环境文件替换现有服务环境。
2. 核对入口代理允许两个**精确** realm 的 OIDC 路径及公共登录资源，继续禁止 Keycloak admin/master/health/metrics 对外暴露。旧候选代理只允许 APP realm，不能原样复用；公开 discovery 404 不能单独证明数据库中没有 realm。
3. 导入时仅新增两个目录；如果同名目录已存在，先读取并核对，不覆盖，不复用 APP 用户身份。配置各目录的实际用户、首次密码设置和 MFA。本文及配置生成器均不创建真实登录凭证。
4. 在已验证备份与恢复路径后，显式应用当前 APP 服务的完整 `0001–0123` 迁移链。`0120` 依赖现有 Python durable task 表。当前 `0121` 服务不能直接作为 `0123` 数据库的回退版本，旧 host 的完整账本检查会拒绝。
5. 部署包含 management companion 接线的服务，保留当前设计师/试穿/worker/签名服务配置。核对 `review.json` 的两项管理开关与 `APP_SCHEMA_VERSION=0123_management_account_domains`，它们须作为一次经核对的激活步骤。
6. 使用独立 platform realm 的真实 subject 运行 `scripts/provision-platform-bootstrap.ts`，先审阅输出，再在核对的目标数据库上显式 `--apply`。账号创建于 IdP，岗位、店铺绑定和停用记录在业务数据库；不允许用 APP 用户 UUID 冒充。
7. 真实 HTTPS 登录后验证三套令牌互相拒绝、平台角色、店铺绑定、停用生效；之后重跑 APP 封禁/额度/审核回读等业务链路和已安装 APP 的真机验证。

不能以 `5187` 只读 fixture 预览、公开 discovery 通过或本地临时 Keycloak 测试代替线上验收。当前 APP 的显式升级命令与本地备份恢复证据见 [0121→0123 升级演练](../../../docs/parallel/2026-09-13/ADMIN-database-upgrade-rehearsal.md)；它不远程导入身份目录，也没有自动部署或停止线上写入。

## 本地真实登录验证

已有固定 Keycloak 26.7.0 镜像时执行：

```powershell
$env:MANAGEMENT_KEYCLOAK_TEST='local-disposable-only'
node node_modules/vitest/vitest.mjs run tests/integration/management-keycloak.test.ts
```

仅启动带随机所有权标签、回环随机端口的临时 Keycloak；不拉镜像、不启动管理 bootstrap 账号。三个目录只含合成用户，导入文件只写随机密码的加盐哈希，密码/OTP/令牌不写入日志。测试完成核对标签后只删除本次容器和临时文件。使用临时 H2 和 HTTP 回环，因此不证明远程 PostgreSQL、TLS 代理、浏览器/真机或生产运维已经通过。

验证管理目录动态码绑定、再次登录最低 ACR 2、错误/缺失 OTP 拒绝、错误 PKCE 拒绝；使用三套实际签名令牌进行 6 个跨体系拒绝检查，并验证错误 client 刷新、密码直授和跨体系回调被拒绝。动态码成功使用后等待下一时间窗，不关闭 IdP 的防重放保护。
