# 正式 API 入口：本地兼容准备

用户已选择复用现有服务器、账号和业务栈，新增稳定正式 API 域名。本步骤固定目标为 `https://api.fcztcx.com`，只新增入口；已有 `staging.fcztcx.com` 的登录 issuer、支付通知和历史素材继续使用。本目录没有安装器，没有修改 DNS、证书、Nginx 或线上服务，也没有签发正式资格或构建 APP。

## 已实现

- `render.py` 只根据三个受限绝对 PEM 路径生成独立 Nginx 配置，文件只新建、不覆盖，不读取私钥内容。配置在 `http {}` 级包含；不得塞进既有 server 内。输出同时说明固定 ACME webroot；它不会创建目录、申请证书或安装续期任务。
- HTTP 仅允许 `api.fcztcx.com`（可带 `:80`）的 `/.well-known/acme-challenge/<token>` 通过 GET/HEAD 读取 `/var/lib/letsencrypt/ido-production-api` 内的验证文件。token 限 22–256 个 base64url 字符，原始 URI 必须完全规范；查询、编码、目录、穿越、符号链接和写方法均不读取文件。其他 HTTP 请求仍返回426，不转发业务或跳转。
- `entry.conf.in` 将规范 `/api/*` 转发至同机 `https://127.0.0.1:18443/mobile-candidate/app-api/api/*`。Host/SNI固定为现有 staging，验证既有入口 CA，保留方法、查询、原始请求体、授权及幂等键。客户端伪造的转发地址不可信。
- 新域不开放登录、后台网页、历史静态目录或 Agent 专用路由。APP 的历史根相对静态图/视频在统一公开素材解析器中保留旧域；私有图仍走带鉴权的 API。
- 不使用301/302迁移业务请求，不自动重试写入，不新增代理缓存。保留私图 `private, no-store` 和过期头；素材的 HEAD、Range、长度不被重写。外层65秒覆盖现有内部8/30/60秒超时；请求体仍为原来的1MiB，素材文件按原协议上传。
- Origin 原样送达 API 校验。该步骤只解决原生 APP API 地址，不能据此宣称新的网页 Origin 或 `admin.fcztcx.com` 已经可用；不清除 Origin 绕过 CORS。
- 旧入口继续连同一套业务数据，不新增长期测试业务栈。不能因新 API 可用而删除旧域名；旧 issuer、历史媒体和未结束支付通知仍依赖它。

## 已验证与边界

`test_render.py` 4项测试通过。`rehearse.py` 使用摘要固定的官方 Nginx 1.24.0 Alpine 镜像、真实双段 TLS，在 network-none 容器命名空间演练10组：规范/非法路径与Host、原始查询、多种写方法、普通及chunked支付表单逐字节SHA、授权和幂等头、私图不缓存、10MiB素材/Range/HEAD/36秒慢响应、无重试/无重定向、HTTP-01规范token/Host/方法/编码穿越/符号链接正负例、错误证书主机及错误CA拒绝。

当前证据为 `transport-validation-nginx1240-acme.json`。这是官方 Alpine 容器验证，**不等同于用户服务器的 Ubuntu Nginx 1.24.0 安装包或实际生效配置验证**。旧 `transport-validation.json` 仅对应改动前源码和 Nginx 1.30.6 的9组历史证据，不作为当前 ACME 配置的验证。当前配置也已在固定摘要的1.30.6上通过同样10组验证，新证据单独写入 `transport-validation-nginx1306-acme.json`。演练仅允许代码中固定摘要的1.24.0/1.30.6，按版本分别写新证据文件，不覆盖历史记录。证据的源码摘要只覆盖列明的入口模板、渲染器、fixture及演练脚本，不含独立服务器探针。

上游明确是合成传输目标，**不是业务 API/Agent 或真实支付宝**；这些测试不能代替最终包在真实 API/Agent/数据库及服务器实际Nginx配置上的整套演练。证书切换反例先重载测试Nginx以建立全新TLS会话，避免之前已认证会话复用掩盖反例。测试不发布宿主端口，容器执行后清理，合成私钥按精确文件名删除；ACME文件只存在隔离容器tmpfs内，不申请证书、不调用ACME服务、不安装续期。

复核命令（本地仓库）：

```powershell
python -I -B -m unittest discover -s ops/production-entry-20261111 -p test_render.py -v
python -I -B ops/production-entry-20261111/rehearse.py --nginx-version 1.24.0
```

示例渲染仅供离线审查，以下路径仍待服务器核实，不应直接安装：

```sh
python -I -B ops/production-entry-20261111/render.py --certificate /etc/nginx/ido-production-api/fullchain.pem --private-key /etc/nginx/ido-production-api/key.pem --authority /etc/nginx/ido-mobile-candidate/authority.pem --output new-api-entry.conf
```

## 下一步必须完成的实际绑定

1. 用户确认新域DNS占用与证书覆盖情况；助手核对当前主机Nginx版本、实际生效配置及包含顺序、现有回环入口/CA摘要。不得把历史草案当作当前服务器配置。
2. 实际证书私钥仍在受保护路径，不进入仓库、聊天或APP。核对证书域名、期限、续期责任、文件权限、IPv4/IPv6解析与真实监听一致。保留现有域名解析和APP业务入口。首次HTTP-01签发需先安装仅HTTP的专用验证入口，再新增api域名解析、验证、取得证书、启用完整HTTPS模板；此时只是建立新域验证入口，尚未把APP业务切过去。当前完整模板要求证书已存在，不能直接当作首次签发安装器。专属webroot必须为受控普通目录，root/证书续期任务写入、Nginx只读，禁止符号链接或与私钥/业务文件混用。后续须绑定Certbot的webroot、证书部署路径以及经`nginx -t`后受控重载的hook，并验证续期；仅看到`certbot.timer`存在不代表新域已经支持自动续期。
3. 生成唯一版本新增入口发布包：绑定旧配置摘要，备份旧配置，按上述顺序分阶段安装验证入口与HTTPS入口；每次均先`nginx -t`再受控重载。DNS已用于HTTP-01时，HTTPS就绪后验证新域及新Host/SNI，不再次修改解析；APP业务地址仍等下一项兼容验收通过后切换。失败保留日志；不得顺带重跑历史部署工具或改旧issuer/支付notify。
4. 对同一真实业务栈验证新旧入口的登录后读取、图片/视频、下单、支付回调与查单、AI任务状态/结果；没有得到真实结果不能把上线台账写成已部署。
5. 冻结移动端新入口配置和已审发布用途后再准备新包；源码兼容不等于原生SDK、公众AI准入或商店验收。每次新安装包仍按用户明确指令执行。

日志仅记录状态、耗时和字节数。错误日志可能带请求上下文，安装器还须落实root受限权限、轮转和短期保留，不能把调试错误日志公开。保留旧域所依赖的证书和续期；日后API入口、身份、媒体分别满足迁移条件后再逐项退役。

参考：[Nginx反向代理官方说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)。项目规则：[经验教训与规则](../../docs/handoff/经验教训与规则.md)。
