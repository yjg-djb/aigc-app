# fcztcx.com 网站访问修复（2026-10-17）

## 当前结论

备案网站域名是 `fcztcx.com`。排查时主域名没有可用 A 记录，`www.fcztcx.com` 无解析；阿里云后台历史记录处于暂停状态，且指向旧服务器。修复前服务器 `47.115.73.81` 的主域名 HTTP 命中 nginx 默认页，HTTPS 证书不覆盖主域名。

现有官网 `https://staging.fcztcx.com/ido/` 已确认返回 200。本修复直接复用该站的已发布静态文件，为 `fcztcx.com` 和 `www.fcztcx.com` 新增独立 nginx 站点及 HTTPS。

**已恢复：2026-10-17 18:05（北京时间）公网复核通过。** 用户新增两条 DNS 记录并在 Workbench 执行本脚本；主域名及 www 的 HTTP/HTTPS 均到达真实官网，TLS 主机名验证通过，首页 SHA 与原发布版本一致。全部 12 个首页同域链接/资源返回 200，staging 原有五个入口检查正常。证书到期时间为 2027-01-15 09:05:30 UTC。Certbot 执行输出确认已设置自动续期任务，专属 reload 钩子已安装。详见 observed-live.json。以下执行步骤保留作运维记录，本次不需重跑。

## 执行

1. 阿里云 DNS 的 `fcztcx.com` 中新增两条 A 记录：`@ → 47.115.73.81`、`www → 47.115.73.81`。线路默认，TTL 默认。原有暂停记录、staging、邮件记录保持原状。
2. 上传 `repair-fcztcx.sh` 到服务器 `/home/ecs-user/`。
3. 在 Workbench 终端执行：

```bash
printf '%s  %s\n' '73e502db6f57cee38a4d533b594002f45bf0642acb3fb2008dcc4bbf3026fac4' "$HOME/repair-fcztcx.sh" | sha256sum -c - && sudo -n bash "$HOME/repair-fcztcx.sh" apply
```

`HTTPS_READY` 表示服务器本地两域名的证书校验、首页内容及 staging 回归检查通过，仍须从公网检查。`HTTP_READY_HTTPS_PENDING`（退出码 20）表示 HTTP 已配置，但 DNS 或证书尚未满足要求；按错误说明处理后执行同一命令继续。`STOP` 表示前置条件或启用失败，保留输出供排查，不跳过校验。

## 变更范围与恢复

- 新建 `/etc/nginx/sites-available/fcztcx-official` 及同名启用链接，不修改 staging、default、全局配置或 API。
- 官网目录固定为 `/srv/ido-website/releases/ido-20261017-6adbab9adf980a9e/site`，启用前核对首页 SHA-256。
- ACME webroot：`/var/lib/letsencrypt/fcztcx-official`；证书名：`fcztcx-official`。仅复用服务器已有生产 ACME 账户，不自动注册新账户，不输出私钥。
- 专属续期钩子为 `/etc/letsencrypt/renewal-hooks/deploy/50-fcztcx-official-nginx-reload`，仅在此证书续期时校验并 reload nginx；应核实服务器现有 Certbot 续期定时任务正常。
- 启用失败会恢复该独立站点的前一配置并检查 reload 结果。证书签发失败保留 HTTP。若出现 `ROLLBACK_FILE_FAILED` 或 `ROLLBACK_RELOAD_FAILED`，保留错误现场，不继续 reload。
- 如需整体撤销，先确认同名站点仍是本脚本生成内容，再移除其启用链接，执行 `nginx -t` 后 reload。DNS 只撤销本次新增两条记录。不要删除现有 staging/default 配置或证书。

## 验证证据

已通过 Bash 语法检查、独立只读审查和 11 项离线控制流程模拟（包括拒绝冲突、首次安装、DNS 等待与重跑、证书失败、HTTPS 成功及失败回滚）。模拟使用桩替代 nginx、HTTP、DNS 和 ACME，不代表现网部署成功。

部署后需验证 `http://fcztcx.com/`、`https://fcztcx.com/`、`http://www.fcztcx.com/`、`https://www.fcztcx.com/` 及页面资源，并确认原 staging 官网页面、管理入口、认证和 API 仍正常。

仓库分支 `claude/mainline-unification`，操作前基线 `5bcd86676fda1242b3746d48eaed82709fc5e3c7`，已建立恢复分支 `codex/checkpoint-icp-website-20261017-5bcd8667`。本次只交付本目录文件，不包含工作区既有微信支付改动。
