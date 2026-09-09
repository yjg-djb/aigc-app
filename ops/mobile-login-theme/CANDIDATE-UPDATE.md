# 候选环境登录主题更新

适用目标：`ido-staging-app-01`，执行 ID `34bcd68236c945dcaa6c181b1d505867`。
此包从已经交付的 device delivery v3 公共封存包派生。2026-09-09公开文件已安装，首次启用失败；原服务已手动启动并经公网确认恢复。继续启用须使用下述 r2 修复命令，不重复执行 v1 的启用/恢复命令。

## 更新范围

- 新版公开目录：`/srv/ido-mobile-candidate-v1/login-theme-20260909-v1`。
- 6 个主题文件分别作为只读单文件挂载到 identity 容器。每个文件都在公开 manifest 和 runtime template 中固定字节数及 SHA-256。
- 只改变 identity 的默认主题配置、公开文件挂载路径和为设计 PNG 所需的公开读取上限。私有启动帧仍是 32 KiB；凭据读取、封存/解封、TLS、supervisor、journal、业务启动代码保持原字节。
- `KC_SPI_THEME__DEFAULT=ido-consumer` 提供未指定主题时的默认值，无需更改 realm 数据。现有 realm、用户、密码、client grants、回调地址、账户内容和两个数据库卷保留。
- 原版 `/srv/ido-mobile-candidate-v1/runtime`、release、manifest 和 Nginx 文件不覆盖。systemd 仅增加两个可移除的固定 drop-in。
- **候选的 5 个容器受同一 supervisor 管理，需要一次完整候选服务停启。** 不能单独手工重建 identity。准备目录不停止服务。

## 构建与本地检查

```powershell
python ops/mobile-login-theme/scripts/build-candidate-repair.py
python ops/mobile-login-theme/scripts/test-candidate-update.py
node ops/mobile-login-theme/scripts/verify-theme.mjs --verify
```

已上传的 v1 ZIP 保持原封存字节，SHA256为 `d5a06f2882abbc4a3cea96c8109c0cf4f27c313743b4ca2ad7eb5c5d72bab182`。不要用当前源码重新生成并覆盖这个归档。
修复产物为 `.tmp/login-theme-20260909/candidate-update/04-fix-and-activate-r2.txt`，从原归档安装器和修复源码产生；核验原文件后只写入 `install-login-theme-r2.py`，不替换 v1 文件或 runtime/theme payload。

## 上传和执行

在 Workbench 文件管理中上传 ZIP 到：

```text
/home/ecs-user/ido-login-theme-upload-20260909-v1/
```

先运行随产物生成的 `01-verify-and-install.txt`（以 ecs-user 登录的终端）。
它固定核验整个 ZIP、只允许清单内普通文件，解包到独立目录，执行只读预检和公开文件安装。
输出 `login-theme-public-runtime-installed` 表示公开文件已就绪，服务还没有变化。

已完成公开安装的这台服务器，直接复制 `04-fix-and-activate-r2.txt` 的全部内容执行，无需再次上传ZIP。它校验原安装器与manifest，生成并校验r2安装器，先预检再启用。r2安装器就绪后的独立启用命令为：

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v1/install-login-theme-r2.py --activate
```

此命令会核验现有 public manifest、每个旧 runtime/release 文件、原 systemd unit、已有 drop-in 和加密凭据**元数据**。
旧 runtime 清理确认后，持有原 journal 的唯一 owner lock，只迁移模板 pin 和 revision，保持两个卷身份不变。
新版仍使用原 `LoadCredentialEncrypted` 和原 provider；安装器不读取口令、TLS 私钥或宿主密钥，不重新创建账号、不导入目录数据。
任何未确认的残留容器、网络、pending journal 或陌生 drop-in 都停止流程。

成功末行应为 `login-theme-active-loopback-verified`：验证 systemd 启动、原 issuer、真实 OIDC 登录表单、CSS 和图片字节；不登录账户。
这只证明本机经过 HTTPS / Nginx 的登录入口，仍需从外网及真机验收，不能当作真机通过。

可以重复只读检查：

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v1/install-login-theme-r2.py --check
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v1/install-login-theme-r2.py --verify
```

## 回滚与中断恢复

```bash
sudo -n /usr/bin/python3 -I -B /srv/ido-mobile-candidate-v1/login-theme-20260909-v1/install-login-theme-r2.py --rollback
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
不包含新的业务镜像、数据库迁移、媒体目录修复或手机源文件。
目标机原runtime停止/再启动已确认，候选登录、健康、内容流、市场均恢复HTTP200；r2新主题启用与真机验收尚待执行。

## 2026-09-09 启动流程修复

v1把启用与回滚的底层命令错误统一折叠为`UPDATE_COMMAND_FAILED`，未保留失败步骤。远端诊断确认两个unit正常停止、原模板pin、无pending、无容器和网络残留、两个数据库卷保留；直接启动原service成功。不能从已丢失的stderr断言当时唯一底层错误。

审查发现`daemon-reload`后无条件批量`reset-failed`与systemd 255对已回收unit的处理不兼容。r2先重新读取两个固定unit的状态，只对真实失败或限流状态执行重置，正常停止的unit直接进入启动；未知错误仍拒绝。激活与自动恢复分别保留固定阶段、错误类别与退出码，不输出子进程任意stdout/stderr。

23项测试通过，包括停止后的unit重新加载、真实失败重置、未知错误拒绝、双重失败诊断和r2恢复入口。修复命令已验证原字节变换、新SHA、语法以及目标不匹配时在文件/服务操作前退出。这些本地测试不等于目标机启用或真机通过。
