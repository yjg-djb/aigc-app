# 6.3-DZ 真实 nginx 路由回执与候选接入草案

2026-09-08，北京时间。用户在 8:00 汇总后指示继续，随后回传两张 DX 路由截图和一张 DZ 上下文截图。本阶段接收服务器证据，准备候选入口差异并验证路径、日志与错误处理；未应用 nginx 变更、安装候选或重启现有服务。8:00 汇总是历史截止快照，定时自动化继续暂停。

## 已取得的服务器事实

两次采集时间分别为北京时间 08:23:07.205472、08:25:58.191237。最终 JSON 均为 `known-files-projected-review-required`、`errors=[]`，主机 `ido-staging-app-01`、实际用户 `ecs-user`。上方 `configuration-projection-refused` 属于回显的脚本内容，不是末尾执行结果。

两张原图和人工转录的选定字段保留于[本次回执](../../.tmp/verification-6.3-DZ-receipt/selected-facts.json)。这是截图转录，未声称获得原始配置全文、完整原始 JSON 或由代理直接执行远端命令。两张截图分别绑定 SHA256 `f56958769151a761ce628da114384c25e2d557519b9b6a72a0ff9edfc40b0213`、`5c0bffb5fd9ef08dc2facef1d08c5bdd5400874e673a5fab0b359c31d44372bc`。

三个文件的报告大小和摘要在两次截图中一致：

| 文件 | 字节 | 报告 SHA256 |
| --- | --- | --- |
| nginx.conf | 1446 | `48c6a4ec1e1fd28ccf968490f07e34a1d7f755793b2108a3ed8670b1ee2a0aa2` |
| sites-available/default | 2412 | `ce0901350a021608139b5639cf4ccd7717bef8c3a9e4f79031eb46386b67b03f` |
| sites-available/ido-staging | 2466 | `26a917c76cec25e03f44bd97d32d5b90b8e6098b16d11c715a9d1b422f85c9f7` |

`sites-enabled/default` 和 `sites-enabled/ido-staging` 均仍指向已知对应文件。随后08:52完整浅层目录清单确认该目录恰有这两项。

| 当前入口 | 磁盘投影中的去向 |
| --- | --- |
| 默认 80 / IPv6 80 | `default_server`、`server_name _`，根目录 `/var/www/html` |
| staging 域名 HTTPS `/auth/` | `http://127.0.0.1:8081/auth/` |
| HTTPS 精确 `/app-api` | 308，目标在 DX 中被省略，尚未核对 |
| HTTPS `^~ /app-api/` | `http://127.0.0.1:8787/`，前缀替换由 nginx 执行 |
| HTTPS `/` | `http://127.0.0.1:3000`，无代理 URI 后缀 |
| staging 域名 80 / IPv6 80 | 有一个省略正文的条件块及 404，不能把条件块猜为已验证跳转 |

443 server 引用 `/etc/letsencrypt/live/staging.fcztcx.com/fullchain.pem`、对应 `privkey.pem` 及 `/etc/letsencrypt/options-ssl-nginx.conf`。只收到路径，不等于读取/验证过证书内容或续期。`nginx.conf` 还引用 `modules-enabled/*.conf`、`mime.types`、`conf.d/*.conf`、`sites-enabled/*`。

## 已准备的最小候选接入草案

[候选 location 草案](../../ops/mobile-candidate/nginx-candidate.locations.conf.example)拟置于现有 staging 域名的 **443 server 内**。它不是整个站点替换文件，不可以直接放进 http 级 conf.d 并重载；CA 路径为拟新增位置，尚未安装。

- 候选路径转发到既有运行计划的 `https://127.0.0.1:18443`；`proxy_pass` 不附加 URI，保留完整 `/mobile-candidate/` 及查询参数，由 edge 执行唯一的 API 路径转换。Host、SNI 固定 `staging.fcztcx.com`，启用后端证书验证。[nginx 代理 URI 与 TLS 参数](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)
- 候选公开 CA 拟放 `/etc/nginx/ido-mobile-candidate/authority.pem`；其 DER 摘要须与单独审定值及 Linux 运行计划一致。公共 Let's Encrypt 证书路径不能直接替代该信任证据，不把私钥写入 nginx 片段或公开交付包。
- 显式设置代理 HTTP/1.1、无升级、请求/响应缓冲关闭、缓存与保存关闭、无上游重试和重定向改写；响应头缓冲按 edge 的 32 KiB 上限配置。关闭缓冲不等于在任意继承配置下都已证明“无落盘”，仍需查清请求体、日志和完整代理继承项。
- 忽略上游 `X-Accel-Redirect` 和 `X-Accel-Buffering` 的控制作用；候选自有的 500/502/503/504 错误处理进入固定 503 JSON，避免继承网站错误页。nginx 的错误页只在当前级没有定义时继承，因此草案在候选 location 单独定义。[错误页继承及内部跳转](https://nginx.org/en/docs/http/ngx_http_core_module.html#error_page)

三个配套片段分别对应 http、现有HTTPS server、候选location：

- [http map与日志格式](../../ops/mobile-candidate/nginx-candidate.http.conf.example)定义原始路径检查，以及仅含状态/耗时等字段的日志。
- [server入口保护](../../ops/mobile-candidate/nginx-candidate.server.conf.example)在location匹配前返回明确路径错误；**现有server每条access_log必须保留原路径/格式并追加条件**，避免候选查询同时写入旧combined。片段不能仅追加后就重载。
- 候选普通、精确及named error location显式写安全日志；编码后落入候选但原始路径不规范的请求也被拒绝。OIDC查询参数中的百分号、URL、分号仍可原样传输。

保护范围是以字面`/mobile-candidate`起始，边界为斜线/百分号/反斜线/问号/结尾的原始请求。路径编码、反斜线、分号、重复斜线和完整点段被拒绝；`/mobile-candidate-extra`及旧路由查询不被归类。允许路径字符限字母、数字、下划线、波浪号、点、斜线、连字符，比edge更窄；新增资源路径需先核对。它不识别`/%6dobile-candidate/../auth`等任意编码后又逃出候选的原始意图，不能当成全站URL策略。[location规范化](https://nginx.org/en/docs/http/ngx_http_core_module.html#location)

安全访问日志不含路径、查询、地址、请求体或头值。**错误日志仍可能附带请求上下文**，HTTP解析早期错误也未必经过server guard；应用前须核对其受限权限、保留期和轮转，不关闭全站错误日志或声称所有日志已脱敏。

## 08:52补充上下文回执已收到

第三张截图最终结果为`disk-context-projected-review-required`、`errors=[]`，北京时间**08:52:23.963308**。原图SHA256 `4f903c8b66e8dd5e50b00e2d57446a2332bb68770864bd0e8e5a4026989e3b10`及[选定事实](../../.tmp/verification-6.3-DZ-receipt/context-selected-facts.json)已保存。这是人工转录，不是完整原始JSON；此前三个文件摘要全部一致。

| 新事实 | 结论 |
| --- | --- |
| modules-enabled、conf.d均空；sites-enabled恰有两个已知链接 | 三个目录浅层完整清单完成，未发现额外启用站点或扩展配置 |
| HTTPS引用options-ssl-nginx.conf，774字节 | TLS1.2/1.3，prefer_server_ciphers off；SHA256 `5e21cc66989f26ec46116d979421e538131cf8ab33ffff3f682fbfe491b0ace8` |
| mime.types，5465字节，类型块内容省略 | SHA256 `36c77daa2d85803e87c91ba723dd2bc6aaa6543ae4bd4a569034a7bf8bce464d` |
| http与HTTPS server的access_log均为隐式combined | 默认格式含请求行，候选需要独立格式和旧日志条件 |
| error_log隐式请求上下文未评估 | 变量标志false不能证明日志无敏感内容 |
| 登录/API代理超时10/60/60秒，网站10/300/300秒，API body20m | 候选采用独立较小限制 |

主http协议清单虽含TLS1.0/1.1，但HTTPS引用覆盖为TLS1.2/1.3；截图不等于活动握手验证。HTTP条件块已看见301，条件和目标仍省略；证书/dhparam只读到引用。symlink的0777不代表对应文件/目录可任意修改。活动配置、续期归属和部署验收仍未完成。

[补充采集器](../../ops/mobile-candidate/inspect-nginx-context.py)默认预览，`--collect`先校验目标再访问固定源码及配置。每个配置64KiB，五文件总计最多320KiB；每目录最多64条，共享10秒检查预算，最终JSON最多64KiB。DX源码保持原样，加载前验证固定摘要；命令内绑定其LF转换后摘要，再注入独立模块。日志格式名称用摘要关联，原文省略；变量标志为false不证明日志无敏感内容，隐式错误日志请求上下文仍标为未评估。[nginx日志格式与默认combined](https://nginx.org/en/docs/http/ngx_http_log_module.html#access_log)

已备好的[完整补充命令](../../.tmp/verification-6.3-DZ/remote-nginx-context-readonly.txt)为33389字节，SHA256 `1870280e051b5a4fb995062cca1890052a852843d36c2a2fa1d42d88ac679410`。新采集器源码SHA256 `4832c9eb66545bb57a0ab2885a1dfdda7376f0544b5b32946f1409fc88380a47`；用户已执行并回传08:52成功结果，无需重复执行；代理未直接发送远端命令。

验证：新增18项检查在Linux全部通过，连同原DX的19项共37项通过、无跳过；使用独立mount/net命名空间及`/etc` tmpfs，夹具清理后不存在nginx/letsencrypt测试目录，宿主配置未读写。Windows新增18项中15通过、3项Linux文件系统跳过；完整命令实际preview退出0、非目标collect拒绝退出2。架构、移动规约和网关运行锁三项检查通过。随后新增实际nginx分层验证，结果见下。证据位于`.tmp/verification-6.3-DZ/`，不重跑应用全量测试或把历史运行包205项相加为产品进度。

## 本机实际nginx验证完成

[可重跑验证脚本](../../tests/ops/verify_mobile_candidate_nginx.py)读取三个真实草案，只替换本机测试端口、合成CA及日志路径。采用官方Windows nginx1.24.0，三个合成TLS后端分别持有正确证书、错误域名证书、错误CA证书；前端仅监听本机回环HTTP。没有外部服务流量，没有安装系统服务。

**43项实际断言全部通过**，证据为[第三轮result.json](../../.tmp/verification-6.3-DZ/nginx-attempt-3-result.json)：实际`nginx -t`、完整URI/query、Host/SNI、POST及chunked body/Auth/Cookie、X-Accel跳转隔离、父错误页隔离、错误证书拒绝、旧路由、十类异常候选路径、访问日志及清理。19条候选访问日志仅含规定字段，候选测试查询不会另写旧combined。错误日志仍记录到了合成查询，残余风险已经实际观察，不能声称零敏感落盘。

前两轮失败完整保留：第一轮语法正确但验证脚本在`-t`期间仍占用预留端口，修正为执行前释放；第二轮仅父错误页夹具预期写错，nginx正确保留原502状态并替换正文，修正测试预期。第三轮没有改nginx语义来迎合断言。临时nginx精确PID已退出、全部监听关闭、三份合成私钥删除。

二进制来自[nginx官方下载](https://nginx.org/download/nginx-1.24.0.zip)，ZIP SHA256 `69a36bfd2a61d7a736fafd392708bd0fb6cf15d741f8028fe6d8bb5ebd670eb9`、exe SHA256 `25d893920bafc6f20defb5b586becbac2b39b0f7bead1f9dc9f0f0db88875ddc`。这里只使用该版本复现语义，不选择其为服务器部署版本。Windows的反斜线/尾点规范化与Linux存在差别；未验目标nginx、公网TLS、真实edge串联或负载。[Windows运行边界](https://nginx.org/en/docs/windows.html)

## 服务器应用与回退顺序

1. 先确认目标实际nginx版本、服务启动配置与上述五文件摘要仍一致，并把仅引用的证书/续期、日志权限轮转、独立候选CA核对完。现有三个文件的读取成功不代替这些证据。
2. 候选运行包/四镜像须先在目标接收，确认加密凭据输入、运行健康和回环18443后端证书与独立CA摘要；任何失败保持候选入口未启用。
3. 同一次变更备份现有nginx.conf、ido-staging和日志策略，按各片段级别插入。原HTTPS server访问日志加条件，原路径/格式保留；候选日志需指定受限owner/权限/轮转。错误日志含请求上下文的处理策略仍须收口。
4. 对完整目标配置执行`nginx -t`；失败不reload。通过后才单次reload，检查候选health/readiness、真实OIDC与旧/auth/API/首页，并验证路径错误和后端TLS拒绝。
5. 如验收失败，恢复该次备份配置并重新测试/reload，先关闭候选入口再停止候选运行；不删除候选双库卷，不升级旧staging数据库。不以退出码或磁盘配置代替活动请求验证。

这些是待执行步骤，尚无服务器应用或回退执行回执。此时不提供绕过缺失CA/运行证据的一键reload。

已根据三张回执收口入口差异；目标 nginx 版本/实际加载配置、公共证书续期、候选 CA 与 systemd 加密凭据、离线镜像接收和异地恢复仍需要各自证据。三张成功截图证明只读采集完成，不代表已部署。

## 大规划与小阶段变化

“三个已知 nginx 文件的实际路由回执”从待取得变为已取得；“候选入口变更”从无草案推进到本机实际nginx验证通过。已知include与目录上下文已取得；目标活动配置/实际运行与远端部署仍未验收。本人双平台主 App 工程候选、真实 AI、付款/退款和公开上线的关口不因此提升；原 50 项 WIP、固定分支、干净候选、旧包与镜像不变。
