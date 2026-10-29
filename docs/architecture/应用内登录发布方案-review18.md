# 应用内登录（短信 / 密码 / 找回密码）发布方案：creation-review-18

2026-10-29。父版本：线上 creation-review-17（API `sha256:c01444a9…`，运行目录 `creation-review17-20261029-v1`）。
用户已批准方案 A（登录服务扩展）、APP 一页登录（预览 D）、构建工具下载；阿里云签名与运营商报备、验证码模板、发短信专用 RAM AccessKey 已由用户完成（密钥不经聊天、不进仓库）。

## 已完成的源码（均已提交，测试见各提交）

| 部分 | 提交 |
|---|---|
| 登录服务扩展：短信第一因素（仅短信网关客户端可用） | b69048eee |
| 网关：发码 / 短信登录（首登经同意注册）/ 找回密码；账号服务（admin API） | 9eba202e2 |
| API 挂载 `/api/mobile-auth`（默认关闭；无真实客户端地址或数据表时拒绝启动） | 34aec6eb4 |
| APP 契约（JSON、错误码、短信绑定本机随机值） | 882485eb6 |
| APP 一页登录界面 | 5935b2f0c |

## 发布内容（一个切换完成）

1. **API 镜像**：只覆盖相对 a43d184f 改动的 server 文件（镜像内校验同前几次）。管理网页不变。
2. **入口代理（edge）**：现在把每个请求的 `X-Forwarded-For` 写成 `127.0.0.1`。改为写入真实客户端地址；API 设 `TRUST_PROXY_HOPS=1`。否则所有用户共用一个按地址的限流额度，应用内登录也会拒绝启动。
3. **API 运行配置**：`MOBILE_NATIVE_AUTH_CONFIG_PATH=/run/mobile-native-auth/config.json`，宿主机目录 `/etc/ido-mobile-native-auth/<版本>/` 只读挂载（同支付宝公开配置的做法）。启动校验器为它增加一个分支：核对挂载形态，但不复制、不读取密钥内容。
4. **服务器上的配置文件**：发布前由用户执行一条准备命令生成（root 权限，0400，属主为 API 容器用户 1000）。命令在服务器上随机生成网关和账号服务两个客户端的密钥、限流密钥、短信摘要密钥，并在终端里提示用户输入阿里云 AccessKey ID 和 Secret（不回显、不记日志）。签名名称、模板 CODE、协议版本与地址不是密钥，写在发布包里。
5. **应用数据库**：安装 `mobile_auth` 独立 schema（`ops/mobile-candidate/mobile-phone-auth.sql`、`mobile-native-login-quota.sql`），与 viewing-history 相同：先加密备份并在隔离容器验证恢复，再执行；不改主迁移链（schemaHead 仍为 0138）。
6. **登录服务**：
   - 插件 `ido-native-auth.jar`：由提交源码在一次性 Maven 容器里构建，产物的摘要固定在发布包里；只读挂载到 `/opt/keycloak/providers/`。登录服务以非 optimized 模式启动，重启时会自动加载。
   - 消费者 realm 配置：用户资料允许管理员维护手机号属性（`unmanagedAttributePolicy=ADMIN_EDIT`），邮箱和姓名改为选填；密码规则改为 8–64 位，含字母和数字；新建网关客户端（`ido.native.gateway`、`ido.native.sms-gateway`）和账号服务客户端（service account，只给 manage-users 权限），两者的密钥取自服务器配置文件；APP 客户端加 `ido.native.redirect-uri=fcztcx://oauth/callback`、`ido.native.flow`、`ido.native.sms-flow`；按线上实际的浏览器流程复制出两条原生流程（只替换密码步骤和一次性验证码步骤）；realm 属性 `ido.native.enabled=true`。
   - 执行方式（2026-10-29 改定）：不再用临时管理员。插件自带启动时的 realm 配置（`NativeRealmSetup`，提交 f79dd9f91）：登录服务启动、数据库迁移完成后，读取两个只读挂载的文件——发布包里的公开配置 `setup.json`（realm、客户端名、回调地址、密码规则、开关）和服务器上的 `secrets.json`（两个客户端密钥）——在一个事务里完成上述全部修改，最后才设置 `ido.native.enabled`。任何一步失败整体回滚，不阻塞启动，应用内登录保持关闭；再次启动不做任何改动。已在 PostgreSQL 版 Keycloak 26.7.0 上验证（scripts/verify-keycloak-native-setup.mjs，4/4）。
   - 插件 jar 从提交 f79dd9f91 构建，摘要固定在发布包里（与 API 镜像的源码提交 8568ee8ad 不同，各自独立核对）。
   - 执行前仍先对登录服务数据库加密备份并演练恢复。
7. **顺序**：关闭入口 → 两个数据库备份并演练恢复 → 安装 mobile_auth 表 → 停服务 → 启动新版本（登录服务启动时自行完成 realm 配置）→ 只读核对 realm 配置 + 探测 `/api/mobile-auth/availability` → 开放入口。失败时恢复旧运行目录；realm 和数据表的改动保留，旧版本照常可用（旧 APP 仍走浏览器登录）。

## 回滚

- 服务：切换失败自动恢复旧运行目录。
- realm：用发布包里的回滚脚本（同一维护工具）把 `ido.native.enabled` 设为 false，客户端和流程保留，不删除账号。
- 数据表：保留（只含过期短信挑战和限流记录）。禁止用恢复整库的方式回退。

## 不在本次范围

安装包构建（单独批准）；商家敏感操作改用短信验证（第二步，另做）；本机号码一键登录。

## 进度（2026-10-29）

- 镜像已构建：API `sha256:40a802071a0d06eb5d541aa4d2cef1010d2cfe731f81a3ff616a67bb392016ad`（用户截图，切换预检会再次核对），源码 8568ee8ad。
- 阿里云：签名 `深圳市丰创智拓科技`，模板 `SMS_339107724`（变量 `code`，仅数字）；运营商报备中。AccessKey 已由用户创建，未经聊天传递。
- 待做：切换工具（API 环境与挂载、登录服务挂载与环境、入口代理一行、启动校验器分支、mobile_auth 安装、准备命令、测试与本地演练）。
