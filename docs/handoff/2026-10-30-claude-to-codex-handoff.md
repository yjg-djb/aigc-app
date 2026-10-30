# Claude → Codex 交接：店铺免验证码登录（已上线）与 APP 内登录服务端（review18 已上线）

日期：2026-10-30。分支 `claude/mainline-unification`。仓库 `C:\Users\pp\Documents\Codex\ido-claude-full-20261013`。
所有命令由用户在服务器上执行；我们只准备包与命令。回复用户用中文。

## 必须遵守（用户规则，AGENTS.md 同步）

- 安装包（IPA/APK/EAS）每次构建都要用户单独批准；当前**没有**构建授权。
- APP UI 改动先给预览、经用户同意（APP 一页登录已按预览 D 获批并已实现，见下）。
- 不提交、不覆盖 Codex 自己未提交的微信支付改动（`server/bootstrap.mjs` 工作区里的 wechat 部分、`server/api/contracts.ts`、`wechatpay*` 等）。提交时只 `git add` 明确的文件；`bootstrap.mjs` 的提交版本 = HEAD + 应用内登录 14 行（见 34aec6eb4 的做法：对 HEAD 副本做同样编辑，用 `git update-index --cacheinfo` 只暂存它）。微信支付暂不启用。
- 密钥（阿里云 AccessKey、客户端密钥）绝不进聊天、仓库、日志。服务器配置由用户在终端输入。
- 不用破坏性 git（add -A、reset、clean、restore）。
- 指纹/摘要不要从截图抄（曾因多抄一位导致镜像构建会被拒）；以导出工具输出或本地复原的运行目录为准。
- 交付文件给用户时用可点击的 markdown 链接。iOS 安装给 EAS 构建页链接，不给裸 .ipa。

## 一、已上线：review17 店铺免一次性验证码

- 店铺后台：手机号 + 密码登录；平台后台仍要验证码。店铺“同意售后 / 确认退货验收”要求 10 分钟内输入过密码（`STORE_RECENT_AUTH_REQUIRED`）。
- 上线记录 `ops/creation-review17-release-20261029/observed-switch-live.json`（提交 d5dbe5ab0）。尚未由用户实测：登录不再要验证码、10 分钟提示。
- 第二步（以后）：把“重新输入密码”换成短信验证码，需要表结构变更。

## 二、APP 内登录（review18）

### 已完成（均已提交、测试）

| 部分 | 位置 | 提交 |
|---|---|---|
| 登录服务插件：短信第一因素、启动时自动配置 realm（`NativeRealmSetup`） | `server/identity/keycloak-native/` | b69048eee, f79dd9f91, e5ddfc596（可复现构建） |
| 网关：发码 / 短信登录（首登经同意自动注册）/ 密码登录 / 短信找回密码 | `server/auth/mobileNativeGateway.ts`, `server/integrations/keycloak-native-accounts.ts` | 9eba202e2, 882485eb6 |
| API 挂载 `/api/mobile-auth`（默认关闭） | `server/candidates/mobile-native-auth-runtime.ts`, `server/bootstrap.mjs` +14 行 | 34aec6eb4 |
| APP 一页登录（验证码/密码切换、协议勾选、忘记密码、“其他方式登录”走浏览器） | `apps/mobile/src/features/account/NativeSignInForm.tsx`, `useNativeSignInForm.ts`, `platform/auth/nativeSignIn.ts`, `SignInPanel.tsx` | 5935b2f0c |
| 发布工具 review18 | `ops/creation-review18-release-20261029/` | 8568ee8ad（镜像）…9e7a61092（切换 v2） |
| 发布方案 | `docs/architecture/应用内登录发布方案-review18.md` | |

测试：插件单测 8；真实 Keycloak 26.7.0 两个端到端脚本 `scripts/verify-keycloak-native.mjs`（30/30）与 `scripts/verify-keycloak-native-setup.mjs`（PostgreSQL 版，5/5，含切换回读 SQL）；网关单测 10；PostgreSQL 集成 3；APP 测试 1411；`test_switch.py` 44（容器）；`test_nginx_real_ip.py` 3；`test_native_auth_config.py` 2；切换包演练 REHEARSAL_OK。
构建插件：`python ops/creation-review18-release-20261029/build-plugin.py <commit>`（Docker `maven:3.9-eclipse-temurin-21`，卷 `ido-maven-cache`，输出 `.claude-tmp/plugin-<commit>.json/.jar`；当前 `.claude-tmp/plugin-current.*` = e5ddfc596 → sha256 3c59332a…）。

### 服务器上已完成（用户 2026-10-30 执行）

1. 镜像已构建：API `sha256:40a802071a0d06eb5d541aa4d2cef1010d2cfe731f81a3ff616a67bb392016ad`（回执已提交）。
2. 00a nginx：`/etc/nginx/ido-mobile-candidate/nginx-candidate.locations.34bcd…logs-v4.conf` 已加 `proxy_set_header X-Real-IP $remote_addr;`，备份在 `/var/backups/ido-nginx-real-ip/20261030T095250-…`。
3. 00b 配置：`/etc/ido-mobile-native-auth/20261029-v1/api.json`、`identity.json`（1000:1000，0400）已生成；阿里云签名 `深圳市丰创智拓科技`、模板 `SMS_339107724`（运营商报备中）。
4. 预检通过（v1）。
5. **切换 v1 失败但已安全恢复**：`NATIVE_AUTH_SCHEMA_UNCONFIRMED`。原因：`native.py` 把 psql 的 bytes 输出和 str 比较。旧服务已恢复、入口已开放。安装 SQL 是单事务，`mobile_auth` 要么不存在、要么完整；v2 预检会按精确目录核对后跳过安装。

6. **切换 v2 也安全恢复**：`NATIVE_AUTH_ROUTE_NOT_LIVE`。表已核对存在、新版本已启动、realm 回读通过；但在开放入口前探测 `/api/mobile-auth/availability`，而入口关闭时 edge 只放行 `/api/health*`，得到 503。已改为开放后探测（与其它新路由探测一致，失败会关入口并恢复旧版）。

7. **切换 v3 在第一道检查就停止，什么都没改**：`MAINLINE_AI_RETENTION_ALREADY_INSTALLED`。v2 装了本版的定时清理单元，失败恢复时按设计“停用但保留”，挡住了重试。已改为：只有当遗留单元与本版某次早先尝试写入的内容完全一致、处于停用状态、且那次尝试有 failure.json + recovered-old.json 时，才记录并替换这两个单元文件；其它情况仍拒绝。

### 切换 v4：已上线（2026-10-30）

`creation-review18-service-live`，记录见 `ops/creation-review18-release-20261029/observed-switch-live.json`。公开探测：availability 200（sms:true），错误请求 400，未知路径 404。

### （历史）切换 v4 包

包：`deliverables/creation-review18-release-20261029-switch-v4/`（控制提交 017b855d1，归档 4c02c8b1…，运行清单 707d7615… 不变，暂存目录复用）。00a/00b 不需要重做。
用户步骤：上传 `creation-review18-switch-20261029-v4.py.gz` → 01 预检 → 02 截图 → 03 切换 → 04 截图。
注意：之后若再有失败重试，先想清楚上一次尝试留下了什么（操作目录、定时单元、暂存目录、mobile_auth、realm 设置），再改版本号重试。
切换顺序：关入口 → 两库加密备份并隔离恢复演练 → 安装 `mobile_auth`（已存在则核对目录）→ 停服 → 启动新版本（Keycloak 启动时加载插件并自动配置 realm）→ `native.verify`：从登录库回读 realm → 开放 → `native.route_health`：探测 `/api/mobile-auth/availability`（失败则关入口、恢复旧版）。失败自动恢复旧服务；数据表和 realm 设置保留，旧版无影响。
上线后：按 review17 的做法写 `observed-switch-live.json`（公开探测：`GET https://staging.fcztcx.com/mobile-candidate/app-api/api/mobile-auth/availability` 应为 `{"password":true,"sms":true,"policy":{...}}`）。

### 在打 APP 安装包之前必须完成

1. **协议与隐私政策**（见用户交接包 `C:\Users\pp\Documents\Codex\2026-07-08\new-chat\work\app-ui-opt\deliverables\ido-user-agreement-20261029\IDO造物用户协议与Claude接入说明.zip`）：
   - 用户协议是**审阅稿**，发布前需用户确定生效日期、版本并移除编辑提示；目标地址 `https://www.fcztcx.com/terms.html`（现 404）。官网发布工具在 `ops/ido-website-20261017/`。
   - `https://www.fcztcx.com/privacy.html` 只是**官网**隐私说明，不能作为 APP 隐私政策。需要独立的 APP 隐私政策页面（交接包未起草），并核对真实数据处理。
   - 当前服务器配置里的协议链接和版本（`native-auth-config.py` 的 `POLICY`：version `2026-10-29`、terms.html、privacy.html）与 `native.py` 的 `POLICY` 需随正式版本一起更新：做法是新版本号 + 新配置目录（如 `20261031-v1`）+ 小版本切换（derive-runtime 的 `SECRETS` 路径和 native/config 常量）。同意版本应映射到明确的“用户协议 + APP 隐私政策”版本组合；服务端已记录到账号属性 `ido_terms_version`、`ido_terms_accepted_at`。
   - 交接包还列出需核对的合同承诺（AI 标识、定制确认、未成年人、注销投诉等），属于业务核对，不是这次登录接入的范围。
2. 短信运营商报备完成后，用测试手机号真实走一遍：发码、首登注册、找回密码、密码登录（只在获准后）。
3. 构建前跑 `node scripts/check-mobile-checkout-readiness.mjs` 等既有构建前检查；打包须用户单独批准。

### 已知限制 / 后续

- `mobile_auth` 过期挑战和限流记录目前没有定期清理（量小）；后续可加入 retention 的 prune。
- 每号码 1 次/分、5 次/时、10 次/天；每网络 30 次/时；全局 500 条/时。
- 登录服务插件实现了 Keycloak 内部 SPI（启动日志有 KC-SERVICES0047 警告），升级 Keycloak 时须重编译并重跑两个端到端脚本。
- 消费者账号以手机号为用户名；没绑定手机号的老账号仍可用“其他方式登录”（浏览器）。
- 没有真机验证。
