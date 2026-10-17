# IDO造物独立官网：单文件安装说明

本地交付已准备；尚未连接服务器或部署。服务器命令由用户执行。交付只包含独立官网的 7 个静态文件，不包含仓库未提交的微信后端代码、凭据或测试安装包。

目标地址是 `https://staging.fcztcx.com/ido/`。安装器只在当前 HTTPS server 内、唯一 `location / {` 行前插入一条独立 include，既有根网站、API 和支付 location 的原始字节保持不变。

## 已固定的现场与内容

- 主机：`ido-staging-app-01`。
- 站点普通文件：`/etc/nginx/sites-available/ido-staging`；启用链接：`/etc/nginx/sites-enabled/ido-staging`，指向前述绝对路径。
- 用户于 2026-10-17 回传站点 SHA-256：`480fee13ed2071a31e8bc5ef364bd656fa740a93d19a885f69bbab15cdc388a1`。
- 发布 ID：`ido-20261017-3619793ac6c475c6`。
- 内容归档：226384 字节，SHA-256 `c7f33c17c4d7ab0294da39e9a769f3be84424bc13ed5f4abda1fceb1f5c09a24`。
- manifest SHA-256：`8462e4fbb1ce9d076b3383294b407240b1c404f4df389fe54fc70befb075bb60`。

这些值已写入 `plan.json`，连同部署引擎和归档嵌入单文件安装器。`delivery-receipt-v3.json` 记录最终安装器摘要。`build-single-installer.py` 接受明确的归档目录和输出目录，保留原脚本与固定 plan 可审查。

目标仓库布局的复现命令：

```sh
python3 -I -B ops/ido-website-20261017/build-single-installer.py --release-dir ops/ido-website-20261017/release --output-dir deliverables/ido-website-20261017
```

## 用户操作

只需上传 `install-ido-website-20261017-v3.py`，放在当前服务器登录用户的主目录，使用交付时附上的一条“SHA-256 校验通过后执行安装”命令。无需再填写联系/备案信息、补截图或单独运行预检。

命令形式如下，`<交付文件SHA256>` 由交付回执给出，不能使用内容归档的摘要。需要已有 root 会话，或在最后的 `python3` 前使用 `sudo`：

```sh
printf '%s  %s\n' '<交付文件SHA256>' "$HOME/install-ido-website-20261017-v3.py" | sha256sum -c - && python3 -I -B "$HOME/install-ido-website-20261017-v3.py" install
```

安装器自动完成预检、备份、安装、nginx 测试、reload、内容验证和必要恢复。输出 JSON 回执后回传结果；`local-tls-verified` 表示服务器本机 TLS 验证通过，外部浏览器再检查最终 URL。

回滚使用同一个已校验文件，把命令最后的 `install` 改为 `rollback`。恢复原站点精确字节和 uid/gid/mode，校验后 reload；保留本次静态目录与回执，不递归删除文件。当前站点若已被其他管理员改写，安装器拒绝覆盖。

## 安装器实际执行

1. 校验内嵌代码、plan、归档摘要、Linux root 和主机名。上传资料只写入独立 root0700 子目录，不写既有网站目录。
2. 校验当前站点 SHA 和启用链接。从现场 `nginx -T` 枚举有效配置，仅在内存解析，不输出或保存全配置。记录各配置文件 SHA，展开目标 HTTPS server 的 include；拒绝已有 `/ido`、无法解析的 include、会影响该路径的服务器层重写和无法证明安全的指令。
3. 候选配置中的 `if ($ido_candidate_reject)` 只有在当前真实 map 能证明整个 `/ido` 前缀下恒为 0 时才允许。大小写、正则顶层分支、可空量词或未知表达式都保守处理，不依赖历史模板或人工声明。
4. `nginx -t` 和匿名根网站、管理入口、auth、公开 readiness 基线检查通过后取得独立锁，复查站点与配置图。仅向新目录 `/srv/ido-website/releases/<release>/site/` 安装静态文件，目录 0755、文件 0644；拒绝链接、绝对路径和路径穿越。
5. 在 `/var/lib/ido-website-deploy/<release>/` 保存原站点字节、元数据和摘要。创建 `/etc/nginx/ido-website/<release>.conf`，只添加 `/ido` 308 跳转及 `/ido/` 静态 alias；禁止目录索引和符号链接，定义 MIME 与明确 404，保留父层安全响应头继承。
6. 最后复查配置图后原子插入 include。`nginx -t` 通过才 reload；不 restart、不停 API、不改数据库。本机回环请求使用正确 Host 与 TLS SNI，核对首页及每个文件 SHA、308、404和原入口状态/跳转。允许 reload 异步可见的短暂延迟；持续不符则失败。
7. 写入后验证失败，只有当前文件仍符合本次 after-SHA 才恢复原文件、nginx 测试、reload 并验证原入口。并发变更时拒绝覆盖；恢复验证失败时不声称成功。

## 本地验证边界

离线 23 项测试通过；前版 16 项独立复核通过，v2 验证实际候选 HTTP 模板、精确外部路径、链接拒绝和旧上传暂存复用；v3 追加三份真实模板、合法空引号与非法语法拒绝验证：已有 Python Docker 镜像，无网络，只读挂载；使用真实 Linux 文件权限和原子替换，nginx 命令与 TLS 响应为模拟。覆盖精确插入、配置冲突、map 证明、包摘要、非法静态内容、零写入预检、安装/回滚、校验失败恢复、并发修改保护、reload 重试、持续内容错误恢复及最终自包含 payload 完整性。

本地测试不代替现场 `nginx -t` 或公网验收。安装器在用户执行时完成现场测试；目前无远端执行回执。
