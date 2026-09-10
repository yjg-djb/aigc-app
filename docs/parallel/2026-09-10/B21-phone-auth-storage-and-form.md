# B21：手机号登录存储、网络及表单验证

基于本任务 `ad5cc53b` 继续，仍在 `627b` 独立工作树。未改 App.tsx、商品、创作或 AI 业务。整合时须保留 UI 任务 `fb382afd` 的 creationReference、CreateScreen initialTemplate 和商品详情 onCustomize 回调。

## 本轮新增

- PostgreSQL 短信挑战 store 与未执行的独立迁移：每号码 60 秒/1 次、小时/5 次、日/10 次，每来源小时/30 次的滑动窗口；固定排序事务锁防死锁，行锁保护成功消费和失败计数；额度键采用 HMAC，不保存网络来源原文。
- 固定身份域 HTTP transport：POST form、禁止跳转和 cookies、无自动重试、取消与超时覆盖响应体、禁止缓存与原始错误外泄。
- 手机号验证码/密码表单：可用性由 typed adapter 显式提供，密码管理器/粘贴、验证码自动填充、隐藏/显示密码、忙态、倒计时、换号使旧挑战失效、提交/后台清除敏感输入。
- 将全部未接通客户端代码移至 `apps/mobile/spikes/first-party-phone-auth`，修正能力卡误将整个正式 auth 目录视为新认证实现的问题。未批准模块不进入生产路径。

## 检查

- 安装根目录及移动端已有冻结锁文件依赖，使用 pnpm 11.9.0、ignore-scripts；未更改 lockfile、package.json 或原生依赖。
- 4 个登录/导航 DOM 测试文件 33/33 通过。
- 5 个认证/短信 Node 测试文件 46/46 通过。
- 移动端全量 TypeScript、spike TypeScript、新增 PostgreSQL store 定向 strict 检查通过。
- `pnpm check:mobile-guardrails` 及候选离线 binding 检查通过。上轮依赖缺失问题已解决。
- 隔离 PGlite 0.5.8 SQL 验证通过：建表、分钟/小时/每日/网络来源限额、单次消费、次数耗尽、过期。它是内存中的 PostgreSQL 兼容运行时，不是多 worker 原生 PostgreSQL 锁验收。

SQL 可复现命令（测试依赖仅在忽略的临时目录，不加入应用）：

```powershell
New-Item -ItemType Directory -Force .tmp/sms-sql-check
Set-Content .tmp/sms-sql-check/package.json '{"private":true,"type":"module"}'
pnpm --dir .tmp/sms-sql-check add @electric-sql/pglite@0.5.8 --ignore-workspace --ignore-scripts
node scripts/verify-mobile-sms-sql.mjs
```

## 尚未完成

Keycloak 真实密码认证扩展、手机号唯一绑定、真实供应商、正式登录入口接线、长期会话配置启用和真机验收仍未完成。不存在已实现却仅待部署的完整登录服务；不能向用户说只开短信就全部可用。

Keycloak 官方 [26.7 发布记录](https://www.keycloak.org/2026/07/keycloak-2670-released) 和上游 [API 认证重构讨论](https://github.com/keycloak/keycloak/discussions/36924) 未为本仓库提供现成接口。缺少的服务端工作包括复用认证流、所有 MFA/required actions、授权码发行与 session 绑定，不能用单独 password isValid 调用代替。

表单目前只有 DOM 行为测试，没有原生视觉/键盘证据。SQL 还需隔离 PostgreSQL 多连接并发、角色权限和清理任务验证。当前机器未找到 Java/Maven 或运行的 Docker；未尝试远端开发部署。

没有构建 APK、EAS 上传、身份服务部署、真实短信发送或真实账号登录。后续从已记录的身份服务缺口继续，不重复询问是否需要应用内登录。
