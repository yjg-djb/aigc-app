# 正式 API 入口：本地兼容准备

用户已选择复用现有服务器、账号和业务栈，新增稳定正式 API 域名。本步骤固定目标为 `https://api.fcztcx.com`，只新增入口；已有 `staging.fcztcx.com` 的登录 issuer、支付通知和历史素材继续使用。HTTP 验证入口已由用户安装并回传结果；用户已新增 API DNS，助手公网解析及 HTTP 检查通过。独立证书已由用户签发并回传成功结果，SAN 为 api.fcztcx.com，2027-02-09 到期。HTTPS 已由用户激活，助手公网证书链/域名校验与 /api/health/ready=200 通过。用户已完成专属续期加载演练，timer持续启用；11项新旧公网入口只读检查通过。未构建新 APP，真实登录/私图内容/支付与整体生产资格仍待验收。

## HTTP 验证入口单文件安装包

`install-http.py` 仅在 `ido-staging-app-01` 新建 `/etc/nginx/conf.d/ido-production-api.conf` 和专属 webroot。`package-http.py` 把已提交且已验证的模板嵌入单个 Python 文件，输出到 `deliverables/production-api-http-20261111-v1/`；服务端只需这个文件，不需要旁边的源码或配置。

安装器自行保存原始 `nginx -T` 及配置摘要到 root 限制目录 `/var/lib/ido-api-http-bootstrap-20261111-v1/`，不以截图重建回执。安装前确认加载位置是 `http` 级 `conf.d/*.conf`，已有 IPv4 80 显式默认站点、新域和文件未被占用。安装前后验证官网、旧 API、未知 Host 和 IP Host；既有配置文件必须保持一致。校验通过后只重载一次 Nginx，随机 challenge 读回成功后删除测试文件。

重载前失败只精确撤销本次未加载的新配置；重载发出后失败记录生效未知或验收失败，保留现场，不自动重试、回滚或停止旧服务。成功后同一命令仅只读复核，失败或未完成操作须先审查。原始配置、输出和回执保存在 root 私有目录，不直接打印原配置或私钥。

该步骤不操作 DNS、Certbot、HTTPS、业务代理、数据库或安装包。HTTP 业务请求返回 426；完成标志是 `http-bootstrap-installed`，不表示正式 API 已上线。后续才新增 DNS、签发独立证书、启用 HTTPS 和执行业务兼容验收。

## 独立证书签发准备

`issue-certificate.py` 只调用系统 `/usr/bin/certbot certonly --webroot` 为 `api.fcztcx.com` 新建 `ido-production-api`，使用现有唯一生产ACME账户，不注册新账户、不要求传递密钥。它检查独立live/archive/renewal位置不存在、专属webroot权限，并预检默认cli.ini。允许的仅是密钥类型/长度、输出、日志数量、邮箱及发行版续期提示等通用选项；安装器、hook、其他域名、CSR、外部配置及自定义存储路径均拒绝。目录hook另由`--no-directory-hooks`禁用。

`--config /dev/null`不代表忽略默认文件；不能删掉上述预检。XDG配置路径必须与系统Certbot读取位置一致，空值/相对路径/展开字符拒绝。本工具未验证Snap或其他安装形式，发现非系统路径时停止而不假称兼容。脚本不调用Nginx、systemctl、renew、expand或force-renewal；成功后打印公开证书的有效期/SAN及`IDO_API_CERTIFICATE_ISSUED_HTTPS_PENDING`，HTTPS启用与专属续期hook另行执行。失败不自动重试。

官方依据：[Certbot webroot及配置说明](https://eff-certbot.readthedocs.io/en/stable/using.html)、[Certbot2.9账户及证书选择实现](https://github.com/certbot/certbot/blob/v2.9.0/certbot/certbot/_internal/main.py)。本地验证范围以`certificate-issue-validation-v1.json`记录为准；解析器和拒绝分支测试不代表已经与ACME完成真实签发。

## 已实现

- `render.py --mode bootstrap` 生成只有HTTP验证入口的配置，不需要任何PEM文件，也不监听443。`--mode full` 将同源 `http-entry.conf.in` 与HTTPS `entry.conf.in` 组合一次；部署时两阶段替换同一路径，不能同时加载bootstrap和full两个配置。生成文件只新建、不覆盖、不读取私钥、不安装服务，配置只允许在 `http {}` 级包含。
- 仅消费者退出登录的精确路径 `/auth/realms/ido-production/protocol/openid-connect/revoke` 接受 POST。完整配置渲染和 HTTPS 安装或复核都必须从受控部署环境读取 `IDO_KEYCLOAK_REVOKE_UPSTREAM`，与生产登录服务指向同一 Keycloak。格式为 RFC 1918 私网 IPv4 和十进制端口（1–65535），以英文冒号连接。固定使用 HTTP，值中不能带协议、路径、凭据、空白或前导零。缺失或非法时在写入前停止，HTTP bootstrap 无需此变量。
- 部署时仅向受信任的进程注入真实值。单文件安装命令仅请求 sudo 保留这一个业务变量，若策略拒绝保留则停止并由部署管理员核对。生成的 Nginx 配置包含真实地址，按内部配置保管，勿提交、回传或写入日志。隔离演练使用合成地址，历史验证记录不覆盖此修改。现有 HTTPS 安装器只允许新增或原样复核，已有站点若需更改地址须另行审核配置变更和回滚方案。
- 新证书lineage固定为 `ido-production-api`：证书只能使用 `/etc/letsencrypt/live/ido-production-api/fullchain.pem`，私钥只能使用同目录 `privkey.pem`，按角色校验且必须成对使用。原 `/etc/nginx/` 受限PEM引用仍兼容隔离fixture和上游CA；上游CA不能误用API证书。renderer不创建目录、不申请证书、不安装续期任务。
- HTTP 仅允许 `api.fcztcx.com`（可带 `:80`）的 `/.well-known/acme-challenge/<token>` 通过 GET/HEAD 读取 `/var/lib/letsencrypt/ido-production-api` 内的验证文件。token 限 22–256 个 base64url 字符，原始 URI 必须完全规范；查询、编码、目录、穿越、符号链接和写方法均不读取文件。其他 HTTP 请求仍返回426，不转发业务或跳转。
- `entry.conf.in` 将规范 `/api/*` 转发至同机 `https://127.0.0.1:18443/mobile-candidate/app-api/api/*`。Host/SNI固定为现有 staging，验证既有入口 CA，保留方法、查询、原始请求体、授权及幂等键。客户端伪造的转发地址不可信。
- 新域不开放登录、后台网页、历史静态目录或 Agent 专用路由。APP 的历史根相对静态图/视频在统一公开素材解析器中保留旧域；私有图仍走带鉴权的 API。
- 不使用301/302迁移业务请求，不自动重试写入，不新增代理缓存。保留私图 `private, no-store` 和过期头；素材的 HEAD、Range、长度不被重写。外层65秒覆盖现有内部8/30/60秒超时；请求体仍为原来的1MiB，素材文件按原协议上传。
- Origin 原样送达 API 校验。该步骤只解决原生 APP API 地址，不能据此宣称新的网页 Origin 或 `admin.fcztcx.com` 已经可用；不清除 Origin 绕过 CORS。
- 旧入口继续连同一套业务数据，不新增长期测试业务栈。不能因新 API 可用而删除旧域名；旧 issuer、历史媒体和未结束支付通知仍依赖它。

## 已验证与边界

HTTP 安装器另有 `rehearse_install_http.py` 的真实 Linux 演练，覆盖原站点和默认站点保留、错误 include/占用/域名冲突拒绝、重载前失败、重载结果未知、验收失败、重复调用只读，以及嵌入模板的单文件安装。Nginx 平滑重载期间新旧 worker 短暂交错的问题已在真实请求中复现：安装器改为有限次数 GET 验证，连续三组完整契约通过后才继续最终验收；稳定后只执行一次 POST 拒绝检查，不再次 reload。持续失败与错误 Host 暴露均有反例覆盖。最终证据见 `http-install-validation-v1.json`，打包时按实际文件逐项重算摘要，旧版本通过记录不能覆盖新源码。

这套安装演练使用固定 Nginx 1.24 官方镜像派生的 Alpine Python/OpenSSL 测试镜像，运行期 network-none、不发布宿主端口；Linux 文件权限、Nginx 配置检查、HTTP/TLS 和 reload 真实执行。systemd 由测试适配器转成同一隔离 Nginx 的真实 reload，状态故障用明确注入验证；它不是 Ubuntu 服务器 systemd、Certbot 签发或真实业务验收。

历史版本的 `test_render.py` 曾通过 6 项测试。`rehearse.py` 使用固定摘要的官方 Nginx 1.24.0 Alpine，先在完全没有PEM文件、没有上游监听时启动bootstrap，验证80端口challenge以及443未监听；然后生成合成证书、启动合成上游，将同一配置文件换为full，`nginx -t`通过后重载并运行原传输全套验证。共12组通过，当前证据为 `transport-validation-nginx1240-bootstrap-v1.json`。

传输验证仍覆盖规范/非法路径与Host、原始查询、多种写方法、普通及chunked支付表单逐字节SHA、授权和幂等头、私图不缓存、10MiB素材/Range/HEAD/36秒慢响应、无重试/无重定向、HTTP-01规范token/Host/方法/编码穿越/符号链接正负例，以及错误证书主机/错误CA拒绝。配置转换真实发生在同一运行中的Nginx；不是把两个静态文件分别检查就宣称切换成功。

官方Alpine容器验证**不等同于用户服务器的Ubuntu Nginx 1.24.0安装包及实际生效配置验证**。`transport-validation.json`（旧9组）、`transport-validation-nginx1240-acme.json`和`transport-validation-nginx1306-acme.json`（旧10组）均保留为各自旧源码的历史证据；不能替代本次bootstrap版本验证。新证据只覆盖列明的模板、renderer、fixture及演练脚本，不包含独立服务器探针或hook验收。

上游是合成传输目标，**不是业务API/Agent或真实支付宝**。本次没有调用Certbot/ACME服务，也没有签发真实证书、安装hook或验证真实续期。测试不发布宿主端口，使用network-none命名空间；容器执行后清理，合成私钥按精确文件名删除。错误证书反例会先重载测试Nginx建立全新TLS会话，避免已认证会话复用掩盖反例。

`api-renewal-deploy-hook.sh.in` 是未绑定的独立lineage模板，不是可直接安装的脚本。仅目标lineage且域名恰为 `api.fcztcx.com` 时继续，未绑定/错误主机拒绝；正确目标先运行 `/usr/sbin/nginx -t`，成功才执行 `/usr/bin/systemctl reload nginx`。其他lineage明确跳过，检查或重载失败明确非零。8项POSIX命令stub测试已通过，验证调用顺序和拒绝分支；这些测试不调用真实systemd，也不作为服务器续期验收。模板不永久固定整个Nginx配置摘要，避免其他站点合法变更或旧证书正常续期造成误拒绝。实际安装前仍须核实主机名、Nginx默认配置与systemd服务的对应关系、脚本所有权及权限。

复核命令（本地仓库）：

```powershell
python -I -B -m unittest discover -s ops/production-entry-20261111 -p test_render.py -v
python -I -B ops/production-entry-20261111/rehearse.py --nginx-version 1.24.0
```

hook测试必须在Linux/POSIX运行；测试将绝对服务命令替换为临时stub，不能将其结果当作宿主服务验收：

```sh
python3 -I -B -m unittest discover -s ops/production-entry-20261111 -p test_renewal_hook.py -v
```

本轮hook测试运行在固定摘要 `python@sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1` 的非root、只读、network-none容器；仅测试tmpfs可执行临时stub，不改变生产hook权限或环境。

两阶段示例只生成离线审查文件；不是安装或签发命令。实际路径、主机配置和CA仍须核实：

```sh
python -I -B ops/production-entry-20261111/render.py --mode bootstrap --output new-api-http-bootstrap.conf
# 先由受控部署环境提供变量，缺失时停止，不在命令中填写真实地址。
: "${IDO_KEYCLOAK_REVOKE_UPSTREAM:?IDO_KEYCLOAK_REVOKE_UPSTREAM is required}"
python -I -B ops/production-entry-20261111/render.py --mode full --certificate /etc/letsencrypt/live/ido-production-api/fullchain.pem --private-key /etc/letsencrypt/live/ido-production-api/privkey.pem --authority /etc/nginx/ido-mobile-candidate/authority.pem --output new-api-entry.conf
```

## 下一步必须完成的实际绑定

1. 已收到用户只读主机检查：Nginx 1.24.0、磁盘配置检查通过、所需目录未占用、内部 TLS 与健康检查成功。它是截图观察，不是原始配置回执；安装器执行时重新捕获真实状态。
2. 实际证书私钥仍在受保护路径，不进入仓库、聊天或APP。核对证书域名、期限、续期责任、文件权限、IPv4/IPv6解析与真实监听一致。保留现有域名解析和APP业务入口。首次HTTP-01签发需先安装仅HTTP的专用验证入口，再新增api域名解析、验证、取得证书、启用完整HTTPS模板；此时只是建立新域验证入口，尚未把APP业务切过去。bootstrap配置解决证书尚不存在时的检查循环；完整配置仍要求证书已存在，此 HTTP 安装器不执行首次签发。新API使用webroot方式、独立lineage `ido-production-api`；不能把新域扩展进staging或官网证书，不修改两份旧renewal配置。专属webroot必须为受控普通目录，root/证书续期任务写入、Nginx只读，禁止符号链接或与私钥/业务文件混用。首次签发不配置deploy-hook，避免完整HTTPS配置尚未安装就触发重载。证书取得并核验、完整配置安装且真实新域验证通过后，再通过当前主机版本支持的Certbot配置方式，只给本lineage挂载已绑定hook；不放入全局hooks目录。随后验证续期、实际服务证书及日志。Certbot service成功可能表示无证书到期，并不能单独证明新证书已加载；hook失败须修复后明确重载验证，不能静默吞掉。
3. 使用唯一版本新增入口发布包：安装时捕获并保存旧配置原始状态，按上述顺序分阶段安装验证入口与HTTPS入口；每次均先`nginx -t`再受控重载。DNS已用于HTTP-01时，HTTPS就绪后验证新域及新Host/SNI，不再次修改解析；APP业务地址仍等下一项兼容验收通过后切换。失败保留日志；不得顺带重跑历史部署工具或改旧issuer/支付notify。
4. 对同一真实业务栈验证新旧入口的登录后读取、图片/视频、下单、支付回调与查单、AI任务状态/结果；没有得到真实结果不能把上线台账写成已部署。
5. 冻结移动端新入口配置和已审发布用途后再准备新包；源码兼容不等于原生SDK、公众AI准入或商店验收。每次新安装包仍按用户明确指令执行。

日志仅记录状态、耗时和字节数。错误日志可能带请求上下文，安装器还须落实root受限权限、轮转和短期保留，不能把调试错误日志公开。保留旧域所依赖的证书和续期；日后API入口、身份、媒体分别满足迁移条件后再逐项退役。

参考：[Nginx反向代理官方说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)、[Certbot证书路径与续期说明](https://eff-certbot.readthedocs.io/en/stable/using.html)。项目规则：[经验教训与规则](../../docs/handoff/经验教训与规则.md)。


## HTTPS 激活单文件交付

`install-https.py` 复用已验证的HTTP安装器文件边界、原始快照和请求工具，`package-https.py` 将实际提交的实现、工具和模板嵌入一个文件。服务器不用上传源码目录。它要求原HTTP成功记录及完整配置字节匹配；检查证书SAN/期限、Certbot受控live→archive链接、密钥权限，并先对18443执行真实CA/SNI与就绪检查。私钥不会被读取到Python变量或打印。

本阶段保留原HTTP文件，在 `/etc/nginx/sites-enabled/zz-ido-production-api-https.conf` 独立追加HTTPS部分，不能直接安装包含HTTP部分的render完整结果。已有IPv4通配443声明必须位于同一sites-enabled通配include中排序更早的独立文件；不支持的主配置内联/嵌套形态明确拒绝，不能用nginx-T文件打印顺序冒充真实指令展开顺序。保存旧配置原始快照、旧公网状态和未知SNI默认TLS结果；安装前后旧配置逐文件不变，默认TLS结果不变。

`nginx -t`及实际加载集合/顺序检查通过后仅reload一次。等待三组新证书/TLS/健康路由连续通过，再验证HTTP challenge、官网与旧APP入口。新专属hook脚本为root:root/0700，仅创建在 `/etc/nginx/ido-production-api/renew-api-certificate.sh`，此时尚未绑定到Certbot。完成状态 `https-entry-installed` 表示入口验收通过，不表示真实用户业务、公众AI或支付验收通过。

失败恢复按实际阶段区分：reload前仅精确删除本次创建且inode/字节未变的新配置和hook，移除本次创建的空目录；不动旧站。reload发出后保持现场，禁止自动重跑或回退；先看私有操作目录 `/var/lib/ido-api-https-20261111-v1/` 中failure.json、nginx-t/reload日志及原始before快照，再制定针对性恢复。没有数据库或证书回滚。成功后重跑仅只读复核，既有失败/未完成记录拒绝再次执行。

HTTPS真实验收后通过Certbot2.9官方 `reconfigure --cert-name ido-production-api --deploy-hook <专属脚本> --run-deploy-hooks --no-directory-hooks --config /dev/null` 单独配置和模拟续期。继续检查默认cli.ini；不显式覆盖account/server，也不执行全量renew。内部持久化键是renew_hook；不能手写deploy_hook后宣称已绑定。Certbot零退出码不足以证明hook成功，还需核对hook成功输出、renew_hook读回、生产证书未被测试证书替换、实际TLS健康和计时器。该阶段预计另有一次reload；本安装器不执行它。

本地HTTPS安装13项验证通过，0跳过，包含实际单文件打包器输出的独立安装与只读重复；证据见 `https-install-validation-v1.json`。隔离合成证书/上游、真实Linux权限和真实Nginx不能替代Ubuntu宿主或真实业务验收。旧传输验证12组仍用于对应模板；本轮未改模板协议。


## 专属续期配置及演练

`configure-renewal.py` 复用服务器已上传的证书申请与HTTPS激活文件，先验证各自精确字节摘要，仅加载函数，不执行其main/申请/安装流程。它核验默认Certbot配置和真实2.9参数解析（包括quiet=False），检查目标lineage的生产CA、webroot、证书路径、原hook状态；HTTPS只读复核及现有certbot.timer启用检查通过后，保存原续期配置到root私有的新操作目录，运行一次指定证书的官方reconfigure。

模拟续期使用测试CA，若需要可创建测试账户；本机已存在生产ACME账户，2.9测试模式会自动设置测试注册的条款/无邮箱选项，不需要用户另传邮箱或密钥。只对ido-production-api执行模拟，production证书公有链字节、leaf指纹及四个live链接必须保持；只允许该lineage语义新增renew_hook，其他续期配置逐字节保持。

Certbot退出码0仍不够：输出必须包含 `IDO_API_CERT_HOOK_RELOADED`，之后HTTPS复核通过，已有timer处于active/enabled且有下一触发时间，才记录 `api-renewal-configured-and-tested`。本步hook会平滑reload一次Nginx。stdout/stderr保存在 `/var/lib/ido-api-renewal-20261111-v1/certbot.log`，失败/超时保存原因及部分输出，不自动重复申请、重试或回退。

9项本地验证已通过：真实Certbot2.9/ConfigObj解析及模拟外部命令、旧renewal保持、缺hook成功标记/生产证书变化/其他配置变化拒绝，见renewal-configure-validation-v1.json。外部Certbot、systemd与HTTPS主流程在这些用例中使用明确测试替身；它们不等于真实ACME模拟续期或宿主验收。用户已回传服务器模拟续期成功；截图观察独立记于deliverables/launch-plan-20261111/域名与证书观察-20261111.json，不由截图重建原始服务器回执。


## 公网入口只读兼容检查

`node ops/production-entry-20261111/check-public-entry.mjs` 仅对固定新旧域执行GET/HEAD。复用既有JSON/TLS/checkout和OIDC解析器，独立有界metadata读取器检查私图匿名拒绝、no-store及旧公开商品图。无令牌、无重定向、无付费调用、无服务器命令；输出至既有上线台账目录，报告绑定检查器SHA。健康版本对齐只能证明两入口报告一致版本，不能据此证明数据库物理身份、真实账号登录、AI宿主就绪或支付完成。

11项实际公网检查通过，报告为deliverables/launch-plan-20261111/正式入口公开兼容检查-20261111.json。现服0148/staging；workerReleaseCompatible返回null如实保留，不能将其写成AI通过。现EAS三个profile仍是旧API，下一包新地址/用途及0149兼容须先冻结、按单次构建授权执行。
