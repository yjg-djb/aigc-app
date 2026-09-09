# 候选环境登录主题更新

适用目标：`ido-staging-app-01`，执行 ID `34bcd68236c945dcaa6c181b1d505867`。
此包从已经交付的 device delivery v3 公共封存包派生。2026-09-09，V2 已由用户执行成功，服务器回执 `login-theme-active-loopback-verified`。北京时间 13:04 公网确认新主题、固定 CSS/PNG、健康检查、内容流和市场均正常返回。真机登录与返回流程尚待用户验收；无需重复执行启用命令。

## 更新范围

- 新版公开目录：`/srv/ido-mobile-candidate-v1/login-theme-20260909-v2`。已安装的 V1 目录保留作派生输入。
- 6 个主题文件分别作为只读单文件挂载到 identity 容器。每个文件都在公开 manifest 和 runtime template 中固定字节数及 SHA-256。
- 改变 identity 默认主题配置、公开文件挂载路径及设计 PNG 的公开读取上限。V2 另修复 edge 的响应限制：只有指定主题 PNG 的无查询 GET/HEAD 可以返回其固定 1,447,803 字节；GET 必须核对 SHA256、MIME 和编码，其余响应及请求仍限制 1 MiB。私有启动帧仍是 32 KiB；凭据读取、封存/解封、TLS、supervisor、journal、业务启动代码保持原字节。
- `KC_SPI_THEME__DEFAULT=ido-consumer` 提供未指定主题时的默认值，无需更改 realm 数据。现有 realm、用户、密码、client grants、回调地址、账户内容和两个数据库卷保留。
- 原版 `/srv/ido-mobile-candidate-v1/runtime`、release、manifest 和 Nginx 文件不覆盖。systemd 仅增加两个可移除的固定 drop-in。
- **候选的 5 个容器受同一 supervisor 管理，需要一次完整候选服务停启。** 不能单独手工重建 identity。准备目录不停止服务。

## 构建与本地检查

```powershell
python ops/mobile-login-theme/scripts/build-candidate-repair.py
python ops/mobile-login-theme/scripts/build-candidate-update-v2.py
python ops/mobile-login-theme/scripts/test-candidate-update.py
python ops/mobile-login-theme/scripts/test-edge-response.py
node ops/mobile-login-theme/scripts/verify-theme.mjs --verify
```

已上传的 v1 ZIP 保持原封存字节，SHA256为 `d5a06f2882abbc4a3cea96c8109c0cf4f27c313743b4ca2ad7eb5c5d72bab182`。不要用当前源码重新生成并覆盖这个归档。
V2 产物为 `.tmp/login-theme-20260909/candidate-update-v2/05-install-and-activate-v2.txt`。它从已固定的 V1 公开文件和 r2 安装器派生新的独立目录；旧文件不覆盖。清单 SHA256 为 `6e43a7eb2fd99713e3acacb7bdd2312eafa5458a9a50ee56eb81fcf85c474985`，安装器 SHA256 为 `4668957d81fce6b9b8b0c24ba2504e1f74cdb3760c04f49406c1cdd217eaa27f`。

## 上传和执行

这台服务器已完成 V1 公开安装及 r2 安装器验证，**无需再次上传文件**。以 `ecs-user` 登录 Workbench 终端，复制 `05-install-and-activate-v2.txt` 的全部内容执行。它先检查目标、V1/r2 字节及目录/文件身份，只旁写独立 V2 目录，完整预检成功才启用。外层超时为 3600 秒，覆盖启动和自动恢复过程。V2 文件就绪后的独立启用命令为：

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v2/install-login-theme.py --activate
```

此命令会核验现有 public manifest、每个旧 runtime/release 文件、原 systemd unit、已有 drop-in 和加密凭据**元数据**。
旧 runtime 清理确认后，持有原 journal 的唯一 owner lock，只迁移模板 pin 和 revision，保持两个卷身份不变。
新版仍使用原 `LoadCredentialEncrypted` 和原 provider；安装器不读取口令、TLS 私钥或宿主密钥，不重新创建账号、不导入目录数据。
任何未确认的残留容器、网络、pending journal 或陌生 drop-in 都停止流程。

成功末行应为 `login-theme-active-loopback-verified`：验证 systemd 启动、原 issuer、真实 OIDC 登录表单、CSS 和图片字节；不登录账户。
这只证明本机经过 HTTPS / Nginx 的登录入口，仍需从外网及真机验收，不能当作真机通过。

可以重复只读检查：

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v2/install-login-theme.py --check
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v2/install-login-theme.py --verify
```

## 回滚与中断恢复

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v2/install-login-theme.py --rollback
```

回滚先停止受管候选、确认 journal 已清空容器/网络，再反向迁移模板 pin，移除两个**内容完全匹配**的主题 drop-in，重启原 runtime。
公开主题目录留存；没有数据库卷删除、账号重置、旧 manifest 改写或 Nginx 回滚。
启动/登录主题检查失败会尝试此回滚。如果 journal 清理未确认，输出 `login-theme-update-needs-recovery` 并停在可检查状态，不强制删除资源。
进程或主机中断后用上述 `--rollback` 恢复，不重跑早期的 `--credentials` 或 `--start-and-seed`。

## 真机验收

由未登录状态进入收藏、购物车、我的等受保护功能 → 自动打开登录页 → 现有内部账号密码登录 → 返回原功能。
同时检查错误密码、取消、键盘遮挡、显示/隐藏密码、退出后重新登录。
未配置的短信、Apple、微信入口不伪造成功，内部用户名不会伪装成手机号。

## 兼容性限制

仅支持清单所绑定的已部署 v3。若服务器 runtime 或 systemd unit 已被其它发布修改，预检会拒绝，需要重新基于实际封存版本制作包。
不包含新的业务镜像、数据库迁移、目录数据导入或手机源文件。
目标机 V2 启用及公网新主题检查已通过；真机安装、真实账号登录与原页面返回尚未验证。

## 2026-09-09 启动流程修复

v1把启用与回滚的底层命令错误统一折叠为`UPDATE_COMMAND_FAILED`，未保留失败步骤。远端诊断确认两个unit正常停止、原模板pin、无pending、无容器和网络残留、两个数据库卷保留；直接启动原service成功。不能从已丢失的stderr断言当时唯一底层错误。

审查发现`daemon-reload`后无条件批量`reset-failed`与systemd 255对已回收unit的处理不兼容。r2先重新读取两个固定unit的状态，只对真实失败或限流状态执行重置，正常停止的unit直接进入启动；未知错误仍拒绝。激活与自动恢复分别保留固定阶段、错误类别与退出码，不输出子进程任意stdout/stderr。

23项测试通过，包括停止后的unit重新加载、真实失败重置、未知错误拒绝、双重失败诊断和r2恢复入口。修复命令已验证原字节变换、新SHA、语法以及目标不匹配时在文件/服务操作前退出。这些本地测试不等于目标机启用或真机通过。

## 2026-09-09 公开登录图片响应修复

r2 远端回执明确停在 `activation-login-verification`、`UPDATE_LOGIN_HTTP_FAILED`；自动回滚阶段为 `complete`，数据库卷与凭据保留。旧错误没有给出具体资源，不能据此声称 PNG 是当时唯一失败请求。

审查确认设计 PNG 为 1,447,803 字节，而封存 edge 的响应上限为 1,048,576 字节。本地实际 HTTPS→HTTP 链路复现旧图片 502；V2 返回 200 且逐字节哈希相同。4 项测试通过，包含 15 项真实代理用例，覆盖图片 GET/HEAD、浏览器压缩协商、错误哈希/MIME/编码、重定向、查询/其它主题/API、请求与其它响应上限。

V2 的 26 个 payload 长度/摘要、所有 release 挂载、安装器清单固定值、生成命令逐字节重构均通过。journal 迁移只在原始模板 `c8f662596ac8791107aea8ecca7a0608ea7bb30af5b3eec84de292621839fed6` 与 V2 模板 `8a3e8e2687f90d6b36af3fac625ad1c32e15ac43f72ed5708e9a453175bb09a9` 之间，前进和回退均保留卷身份；不使用中间 V1 pin 作为旧基线。独立审查及目标机启用已通过。

后续 HTTP 失败将分别输出 discovery、form、CSS、PNG 阶段与 HTTP 状态码，便于确定实际失败请求，不输出凭据或任意子进程日志。

## V2 公网交付回执

2026-09-09 13:04:38–42（Asia/Shanghai），只读公网检查确认原 issuer、authorization endpoint、S256 和真实未登录表单匹配，主题标识为 `ido-consumer`。CSS 4,793 字节和 PNG 1,447,803 字节均 HTTP200，SHA256 分别为 `2788459528d93a5d194202201d4499ff2cd853d2b8f4510db262cfa1ce922574`、`0d6abd2dedba0fe2af86d1f502ab4fed8c063832fb22dec7e594484a552615d8`，与封存 V2 manifest 完全匹配。主站、候选 ready/feed/market、衣橱静态素材均 HTTP200。

脱敏回执为 `.tmp/login-theme-20260909/public-v2-probe.json`，未保存动态授权查询、cookie、登录 HTML，未提交表单或登录账号。浏览器视觉核验通道超时，不能将资源检查等同于实际浏览器或真机布局验收。

继承的 `patternfly.min.css` 在无压缩请求下仍返回502（更新前已有）。13:08 额外两次请求分别使用浏览器 `Accept-Encoding: gzip, deflate, br` 与 `gzip`，均 HTTP200，gzip 传输 143,148 字节，内存解压为 1,569,443 字节且 SHA256 同为 `60d06da3e8d411c4263558546527ddf294b821fbad5dc777f3c338b47d3cb744`。自定义登录页依赖其基础布局，标准浏览器压缩请求可完整取得该文件；不因此放宽其它响应限制。回执 `.tmp/login-theme-20260909/patternfly-negotiation.json`，不作为真机视觉证据。
