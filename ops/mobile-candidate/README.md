# 独立移动候选：本地真实身份与API容器

## 干净源码候选（DF）

`node scripts/assemble-mobile-candidate-source.mjs`默认只预览；`--assemble`按照`reviewed-source.json`的固定基线和5文件字节清单，在新的`.tmp/mobile-candidate-source/<随机ID>/source`创建独立本地提交。原工作区WIP不提交、不覆盖；未知发布差异或字节变化明确失败。输出包含逐文件清单、补丁和源码归档，候选副本移除origin，不部署或推送。

归档只含后端、API合同和既有runtime依赖清单/锁/策略；排除旧Compose、Dockerfile、依赖目录及环境凭据。`assembled-unverified`仅表示生成，须核对tar字节并在实际干净副本重新运行回归和真实身份/PG验收。Git副本共享本机历史对象；DF源码验收与下述DG镜像验收分别记录，正式HTTPS仍待完成。[DF审查与实际证据](../../docs/design/IDO消费者移动端-6.3-DF干净候选源码组装与验收-2026-09-07.md)。

## 固定API镜像与容器验收（DG）

DG使用固定的官方Node基础镜像与DF已验收的精确源码包。默认命令只预览；`--run`要求本地缓存已存在对应基础镜像、PostgreSQL与Keycloak镜像，并执行构建和真实本地联测。

```powershell
node scripts/verify-mobile-candidate-image.mjs
node scripts/verify-mobile-candidate-image.mjs --source .tmp/mobile-candidate-source/5680408d992c787306e1a03a734a5693/assembly.json --run
```

基础镜像固定为`docker.io/library/node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df`，平台`linux/amd64`。构建器不会自动pull；本次已从官方仓库拉取并核对本机ID、digest和平台。这里只接受DF提交`a3486fced8d32c09f522cfcd7ef83c380cd4cdc3`及归档SHA256 `0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069`。重新组装产生不同提交时须重新核验来源和验收，不能只改版本标签继续使用旧证据。

构建目录仅提取244个已审查文件，再加入Dockerfile、逐文件清单和镜像自检脚本，共247个输入。镜像内使用既有runtime lock执行`npm ci --omit=dev --ignore-scripts --no-audit --no-fund`，不修改锁或升级依赖。构建及启动都检查244文件摘要、40个锁定依赖、Node版本与非root用户；构建时还执行4项API合同。来源、归档、清单和全部构建输入摘要写入镜像标签及本地报告。

API以UID/GID `1000:1000`、只读根目录、清空capabilities、禁止提权、512MiB内存及128进程限制运行，仅`/tmp`允许临时写入；无宿主源码挂载，只向`127.0.0.1`发布随机端口。API使用同网络的业务PG与Keycloak JWKS，保留客户端可见issuer；临时密码仅通过子进程环境注入。`NODE_ENV=production`要求明确`APP_ORIGIN`，本地夹具使用保留域名`https://candidate.invalid`进行CORS校验，该字符串不是实际HTTPS服务。

报告位于`.tmp/mobile-candidate-image/<随机ID>/report.json`，包含完整image ID、13项真实容器联测及退出/清理结果。镜像与构建上下文保留供后续复核，4个临时容器及1个网络按归属移除并复查；失败不宣布可部署，不推送镜像。真实AI、付款和退款保持关闭。Keycloak仍为下述本地HTTP模式，不能据此声明TLS、正式身份配置、远端部署或主App真机已验收。[DG构建与验收记录](../../docs/design/IDO消费者移动端-6.3-DG固定镜像与API容器验收-2026-09-07.md)。

## 本地HTTPS与正式身份启动验收（DH）

```powershell
node scripts/verify-mobile-candidate-tls.mjs
node scripts/verify-mobile-candidate-tls.mjs --python C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe --run
```

默认只预览。运行时显式提供已安装`cryptography`的Python绝对路径；本机实际为Python附带`cryptography 50.0.1`，不执行安装。只接受已验收的DF副本及DG固定API image ID，不重新build/pull。EC私钥在Node内存产生，经stdin交给证书助手签发一天有效、仅含`127.0.0.1` IP SAN的临时自签证书；私钥与证书均不落盘、不写入镜像或报告、不添加系统信任。本次测试客户端显式信任该证书，保留证书链、主机名及TLS最低1.2校验。

同一个回环HTTPS入口提供`/mobile-candidate/app-api/api/*`和本次Realm的`/mobile-candidate/auth/realms/<realm>/*`；身份静态资源单独允许。根路径、旧API入口、master/admin/health/metrics与非规范路径拒绝。代理拒绝错误Host，覆盖转发来源并移除外来代理、客户端证书与跟踪头；无自动跳转/重试，读写和响应体限制1MiB，传输限时8秒。

Keycloak改用`start`、PostgreSQL、固定完整HTTPS hostname、固定相对路径、`hostname-strict=true`和`sslRequired=all`。代理地址只信任本次实际网络的私有gateway；代理到后端仍是本地HTTP。**实际测试确认：固定hostname后，本机直接访问身份HTTP后端的登录页仍返回200；Realm SSL设置不是后端网络防火墙。** 本工具只向127.0.0.1发布后端端口，外部TLS入口拒绝明文。不得把这个回环夹具原样用于远端；部署包须再落实仅代理可达的后端网络及管理面隔离。

DH报告包含22项真实HTTPS联测、其中的5项DC预检子项、证书指纹、实际后端HTTP观察与监听关闭结果；5项子项不另外累加为27项。API内244文件/40依赖检查、登录/刷新/撤销、跨账号、CORS和账本动态拒绝均经同一入口通过。完成后4个容器、1个网络与TLS监听关闭，镜像保留。报告的`tlsVerified=true`仅限`tlsScope=ephemeral-loopback-only`，不代表公共CA、远端、系统浏览器/安全存储或主App真机通过。[DH证据与边界](../../docs/design/IDO消费者移动端-6.3-DH本地HTTPS与正式身份启动验收-2026-09-07.md)。

## 私有后端、持久卷与新卷恢复（DI）

```powershell
node scripts/verify-mobile-candidate-deployment.mjs
node scripts/verify-mobile-candidate-deployment.mjs --python C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe --run
```

默认只预览四个后端的Compose模板，不产生网络请求。运行入口装配代理容器与四个专有网络，只向127.0.0.1发布一个HTTPS端口；API、Keycloak和两库均不发布端口。edge网络连接代理，backend连接代理/API/身份，app-data连接API/应用PG，identity-data连接身份/身份PG；后三者为internal。身份服务只信任本次代理的实际backend IP，API仍能通过私有网络读取JWKS。Docker管理员和宿主不属于此隔离边界。

API镜像沿用DG固定ID，代理用已有Vite构建纯Node脚本并只读挂载到固定Node镜像；无新依赖、无镜像pull/build/push。TLS私钥由宿主内存经stdin传给代理，不在环境变量、模板或卷中保存，系统信任库不变。代理复用DH路径与转发头校验，后端目标固定为api/identity；1MiB与8秒限制保留。

本地验收依次验证真实登录和账号隔离、四后端容器重建后数据保留、停止API/身份写入后的双库custom快照、另一组空卷恢复、快照后写入不存在、恢复后的登录/刷新/撤销和网络边界。四个命名卷包含原双库与恢复双库，原卷保留至演练结束。备份最多每库32MiB，只在本次进程内存；结束清除缓冲区，不提供长期备份或生产RPO/RTO保证。全部资源先核验名称、标签、镜像和网络成员，再按本次归属清理，不使用prune。

16项实际验收和5个内含预检子项、备份摘要、新卷恢复耗时、容器退出证据、全部资源ID记录在`.tmp/mobile-candidate-deployment/<随机ID>/report.json`。API、PG和代理正常退出要求0；仅Keycloak可在主动SIGTERM、无OOM/引擎错误且本次启动后出现官方正常停止日志时接受143，137或无证据的143仍失败。报告必须无错误且`cleanupVerified=true`；`remoteDeploymentReady`、`durableBackupVerified`及`cb03RecoveryGateAccepted`仍为false。强制杀死主控进程时无法保证自动清理，须按本次ID和归属记录复核遗留资源。

这套新拓扑用于替代后续方案中直接发布后端端口的做法；DD/DH旧入口继续作为历史兼容验收保留。当前模板仍是本地演练工具，远端交付还需可移交制品、进程外保密注入、实际证书、持久备份保存/取回、容量成本和当前主App设备验收。[DI实际记录与失败修正](../../docs/design/IDO消费者移动端-6.3-DI后端隔离与持久恢复验收-2026-09-07.md)。

## 可移交资料、stdin保密启动与加密备份（DJ）

```powershell
node scripts/verify-mobile-candidate-handoff.mjs
node scripts/verify-mobile-candidate-handoff.mjs --python C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe --run
```

默认预览，无网络请求。运行时仅使用已缓存固定镜像和现有Python：为公开交付包生成10文件＋SHA清单，API/PG/Keycloak密码经stdin注入，检查Docker配置中不存在实际密码；两份PG custom备份经AES-256-GCM认证加密，写入文件并sync，再由全新读取进程解密送入新卷恢复。原DI入口继续保留内存备份模式。

公开包、加密备份、DPAPI CurrentUser保护的恢复资料分别位于`.tmp/mobile-candidate-handoff/<id>`、`.tmp/mobile-candidate-backups/<id>`、`.tmp/mobile-candidate-recovery-keys/<id>`。不要把密钥资料并入公开包。清单摘要从独立报告核对；公开包含源码归档及镜像引用，不含OCI镜像二进制，Compose仍需仓库入口装配网络/卷/Realm/临时HTTPS。它不是独立远端安装包。

最终20项真实验收、原DI模式16项兼容及主控退出后7项交付检查通过。仅在无错误且清理确认后报告`durableBackupVerified=true`，范围为`same-windows-user-local-files`。文件保留在`.tmp`，没有异地备份、定时保留或生产恢复指标；DPAPI依赖当前Windows账号，远端密钥提供方与公共证书续期仍待落实。同账号、Docker与宿主管理员在信任边界内，服务进程环境仍持有所需凭据。强行结束主控时须按随机ID复核资源，不使用prune。[DJ交付、恢复证据与边界](../../docs/design/IDO消费者移动端-6.3-DJ可移交制品与加密持久备份验收-2026-09-07.md)。

## 远端只读采集与快照评估（DK）

```powershell
node scripts/verify-mobile-candidate-remote.mjs
node scripts/verify-mobile-candidate-remote.mjs --inventory .tmp/remote-inventory.json
```

预览和评估均不联网、不部署。远端采集源码为[inspect-remote.py](./inspect-remote.py)，仅在指定Linux主机和实际系统用户一致时读取资源；可经已有Python3的stdin执行，不需要在远端保存脚本。其JSON输出应单独保存为本地输入文件。错误字段为null并保留错误列表；没有Python3或Docker读取权限时返回错误，不安装或提权。

评估器最多读取64 KiB，检查输入SHA、目标、观测时间、3200 MiB可用内存、磁盘空闲、CPU/load、目录/端口/资源冲突与四个固定镜像。代理128 MiB已加入预算，仅代理拟发布127.0.0.1:18443，API/身份/PG仍零宿主端口。退出0只表示快照条件通过，2为条件未满足，1为无效输入；`deploymentReady`始终false，24小时监控、成本、入口/证书、远端密钥/重启和异地恢复等仍需独立实测。

DK于9/7 23:09收到用户回传的实际Workbench采集截图：4逻辑CPU、可用内存5.30 GiB、候选和Docker文件系统各报告67.76 GiB空闲，所检查候选目录/端口/资源无冲突；四个固定镜像均未发现。离线评估已兼容Compose的Ubuntu版本后缀，25项专项测试、严格类型和变更lint通过。后续控制台截图确认4核/8 GiB、单块80 GiB ESSD Entry系统盘、5 Mbps固定带宽及包年包月；1天基础监控的10分钟平均负载较低，未安装云监控导致内存/磁盘占用历史缺失。静态规格与基础负载初评完成，继续复用主机的具体方案；持续容量、增量费用及部署验收仍未完成。来源仍为用户截图人工转录，不更改原快照时间或将其刷新为可部署。[回传事实、差异与后续工作](../../docs/design/IDO消费者移动端-6.3-DK远端资源采集准备与部署差异核对-2026-09-07.md)。

## 固定镜像离线交付与接收校验（DL）

DK缺少的四个精确镜像已导出为实际二进制包，位于`.tmp/mobile-candidate-images/dl-0e5682b99c924c61/`：`images.tar`为518981120字节（约494.94 MiB），SHA256 `0e5682b99c924c6108015be008eaad63e013bc97b15299294781f27f6f978e7c`。包内另有Python标准库校验器、README及摘要清单；仅本地准备，未上传远端。

```bash
python3 -I -B verify-image-bundle.py --archive images.tar
```

校验器先匹配固定整包大小/SHA，再检查56条目、51数据块和四个根摘要到linux/amd64配置/层的关系；不解压、不导入、不联网。22项Python边界测试与实际接收副本通过。Node/PG原索引已保留，无RepoTags；其他架构内容未验收，后续导入不得为了匹配摘要而改用tag。成功仅为`verified-archive-only`，实际远端存储后端/导入、入口证书、密钥重启、异地恢复和持续占用仍待完成。校验器/清单摘要须从独立提交记录核对。[交付摘要、验证范围与后续步骤](../../docs/design/IDO消费者移动端-6.3-DL固定镜像离线交付与接收校验-2026-09-07.md)。

从仓库根目录复验独立测试：`python3 -I -B -m unittest discover -s tests/ops -p test_mobile_candidate_image_bundle.py -v`。归档二进制留在本地交付目录，不纳入Git。

## 入口与Linux运行元数据（DM）

`python3 -I -B ops/mobile-candidate/inspect-ingress.py` 默认只预览；目标 Linux 主机 `ido-staging-app-01` 的实际 `ecs-user` 使用 `--collect` 才采集。只读监听归属、Docker 存储/端口/挂载、固定 systemd 状态和配置位置元数据，不读配置正文、Env 或私钥，不安装或重启服务。缺权限记为 null/未知，成功取得元数据也保持 `deploymentReady=false`。

用户00:25实际回执已收到，采集无错误：nginx运行、systemd255、Docker containerd存储，站点配置位置已定位；实际路由/证书与镜像导入仍待核对。不再索要同一采集结果。[采集范围、实际回执及Linux密钥/重启方案](../../docs/design/IDO消费者移动端-6.3-DM入口只读采集与Linux运行方案-2026-09-08.md)。

## Linux启动凭据输入（DN）

`linux-credentials.py`从固定systemd credential路径有界读取四个启动密码，使用逐级目录描述符拒绝链接/错误权限/文件变化，验证精确执行ID及schema，再提供与DJ一致的角色stdin帧。默认CLI只预览，不输出密码、不创建资源；完整监督器、TLS和systemd解密仍待装配。[实现、18项本地Linux验证及后续顺序](../../docs/design/IDO消费者移动端-6.3-DNLinux启动凭据输入与文件边界-2026-09-08.md)。

## Linux私有TLS输入（DO）

`linux-tls.py`从固定tls credential读取，外置CA摘要绑定，通过匿名memfd与MemoryBIO实际校验证书链、私钥、精确SAN和有效期，不开放端口或修改系统信任库。TLS18项＋原密码18项本地Linux通过。[DO实现与验证](../../docs/design/IDO消费者移动端-6.3-DOLinux私有TLS凭据与内存握手验证-2026-09-08.md)。其固定staging来源帧需要后续显式远端代理适配，现有本地入口仍仅接受回环，不能直接部署。

## 本地身份装配

本入口把真实Keycloak、独立身份PG库、独立业务PG空库和当前App API进程装配到一次可清理的本地验收。它不是远端部署、HTTPS或当前主App安装证据。默认预览，不加载现有`.env`、staging Realm或真实账号。

```powershell
node scripts/verify-mobile-candidate-package.mjs
node scripts/verify-mobile-candidate-package.mjs --run
```

## 生成与运行边界

预览输出Compose结构和Realm模板，不启动容器。`--run`在`.tmp/mobile-candidate/<随机ID>/`生成`compose.json`、Realm导入文件、空环境文件、端口摘要和最终报告。模板只包含密码环境占位符；临时数据库和两个合成账号的密码随机生成，只传入本次子进程/容器，不打印、不保存到包或报告。Docker本地管理员在容器存活时仍能查看容器环境，这不是密钥库隔离保证。

固定使用本机已有镜像，不执行pull/build/安装：

| 组件 | 镜像标识 |
| --- | --- |
| PostgreSQL 16 | `postgres@sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94` |
| Keycloak 26.7.0 | `quay.io/keycloak/keycloak@sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a` |

`image inspect`必须确认本机精确镜像ID。两个PG容器各限制256MiB内存并使用256MiB tmpfs数据目录，Keycloak限制1GiB内存。资源上限是本地验收配置，不是远端容量评估或费用报价。

只使用受支持的本地Docker端点。每次随机Compose项目、容器归属标签和专属桥接网络；业务PG与Keycloak只发布`127.0.0.1`随机端口，身份PG不发布端口。专属桥接网络隔离现有服务成员，但不构成出站防火墙。本机Docker Desktop的internal网络不会发布所需回环端口，不能把空端口映射当成可连接。

API在宿主机独立Node子进程运行，通过既有`startLocalCandidate`启动，主库精确0001–0093，所有现有WIP继续保留。报告同时绑定提交SHA、完整源码摘要和`workingTreeDirty`；不能把提交SHA独自当成干净制品，也不把这份工作树直接上传远端。

## 真实身份配置

每次独立的`ido-candidate-<随机ID>` Realm、`ido-mobile`公共客户端、精确回调`fcztcx://oauth/callback`和API audience `ido-app-api`。启用授权码与S256 PKCE，关闭密码直授、隐式流及服务账号，开启刷新令牌轮转与旧令牌拒绝。只导入两个合成消费者，无管理账号、真实用户或外部登录源。

这是本机HTTP验证：Keycloak使用`start-dev`，Realm的`sslRequired=none`只为Docker映射后的loopback请求服务。不得原样部署到互联网；真实设备与远端候选须改为受验证HTTPS、正式启动与受控client/回调及恢复策略，再用DC公开预检和真实会话验收。

导入遵循Keycloak的[启动导入目录和命名规则](https://www.keycloak.org/server/importExport)，容器使用官方支持的[启动入口](https://www.keycloak.org/server/containers)。这里仅复用本机固定版本，不据文档当前页面宣称版本已获发布准入。

身份验收通过真实授权页GET、限定同一issuer的表单POST、授权码/PKCE交换完成；不是password grant，也不是DB合成协议服务。表单目标校验后才发合成密码；响应有时间和体积上限，不跟随任意重定向。这个HTTP表单驱动器仍不能替代Expo SDK、系统浏览器、Keychain或SecureStore的当前主App验收。

## 完成、失败与清理

运行结束或正常处理SIGINT/SIGTERM后，先停止自有API进程和数据库连接，再逐个校验Docker容器ID、镜像、随机归属标签、Compose项目/服务及网络归属。只有全部归属通过才删除本次容器和网络，随后复查不存在；不使用全局prune或不加范围的Compose down。PG数据位于tmpfs，随容器删除；生成目录只保留无实际密码的模板与报告。硬杀进程或主机掉电不能保证finally执行，此时必须按报告/目录中的随机ID先核对归属后处理遗留资源，不能盲删同名资源。

成功报告必须包含所有验收项、`cleanupVerified=true`与无错误。失败返回非零退出码、受限错误码和清理结果。临时Docker错误诊断只保留在`.tmp/candidate-docker-failure.log`，会替换本次环境密码及64位十六进制串；它不是验收成功依据。

DF审定源码、DG本地镜像、DH回环HTTPS/正式Keycloak及DI私有网络/持久卷/新卷恢复已分别验收。远端交付前仍需主机/资源成本实测、可移交制品、实际TLS证书、安全注入与持久备份保存/取回、远端会话和当前主App双平台验证。旧staging b13/schema0011与原Realm不受本工具管理，CB03旧环境升级门禁保持关闭。

## 固定staging域名代理（DP）

`remote-edge.ts`为独立入口，只接受固定`https://staging.fcztcx.com`的DO校验帧；必须Host/SNI匹配，转发端口为443。`private-edge.ts`及现有本地构包器继续只接受回环来源。两入口共享有界stdin和代理实现，额外/重复字段及启动错误只输出固定错误码；超限上游响应在写出前失败，避免异步销毁与end竞态。

DP完成19项新增合同、15项实际本机容器检查和仓库回归；本机传输使用合成后端与显式可信CA，不是远端OIDC或systemd验收。公开bundle/逐轮失败与成功回执见`.tmp/verification-6.3-DP/`，原DJ包未改写。远端API/Keycloak同源配置、监督生命周期、systemd解密与nginx精确接入仍待实现/验收。[DP验证与下一项](../../docs/design/IDO消费者移动端-6.3-DP固定域名代理与实际TLS传输验证-2026-09-08.md)。

## Linux固定运行配置与公开准备包（DQ）

`linux-runtime.py`默认无访问预览；`--edge-bootstrap`只生成代理启动配置，`--render`生成绑定执行ID/实际代理IPv4/审定CA摘要的五服务公开计划，`--check`从调用者提供的有界stdin和截止内验证原字节摘要与可信模板重建结果。没有Docker执行入口；仅有合法私有IP不代表容器归属已验证。

模板固定项目/主机/四镜像/同源身份/唯一回环入口/四网络/双卷及日志轮转，公开环境不含密码。8文件准备包和独立副本位于`.tmp/mobile-candidate-linux-runtime/dq-93e4714ad3dde90f`及`received-dq-93e4714ad3dde90f`，采用DP新代理摘要；它不含监督器、unit、nginx或实际凭据，不能直接部署。18项Linux合同及实际Compose解析通过；下一项监督器的可信文件、归属、启动/健康与失败关闭。[DQ证据和运行边界](../../docs/design/IDO消费者移动端-6.3-DQLinux固定运行配置与公开准备包-2026-09-08.md)。

## 启动前公开挂载文件确权（DR）

`linux-release.py`默认预览不访问；显式检查先核对真实Linux主机/用户，再从DQ可信模板取得四个固定文件。沿固定release目录逐层nofollow打开，检查所有者/写权限、普通单链接文件、大小和摘要；保留句柄供后续启动前`recheck()`识别目录/文件替换，结束须`close()`。只验证四个宿主公开输入，Docker实际挂载、运行配置及整包归属仍须执行层核对。

19项实际Linux测试在独立`/srv` tmpfs及网络命名空间通过，未改宿主目录、读取凭据或启动Docker。本机Ubuntu尚无Docker连接，完整Linux监督器联测未通过。[DR证据与下一项](../../docs/design/IDO消费者移动端-6.3-DRLinux挂载输入确权与替换防护-2026-09-08.md)。

## Docker资源创建与确权（DS）

`linux-docker.py`默认仅预览。库从DQ固定模板重建计划，创建前拒绝同名资源（包含停止容器），创建后核验镜像、继承环境、启动参数、权限/资源/日志、网络和只读挂载；命名卷必须独立确权后复用。代理运行后的实际backend IP须与网络ID、成员和网段匹配。Linux命令固定socket/程序、空0700 CLI配置、最小环境、有界输出和进程组超时清理。没有凭据读取、部署CLI、容器启动或删卷方法。

DS阶段25项Linux专项、7项实际Docker检查和3项仓库检查通过；当时五服务仅创建、代理短暂启动且未注入TLS。后续完整启动见DT。DQ准备包保留不改，不因此变为可部署包。[DS证据与实际差异](../../docs/design/IDO消费者移动端-6.3-DSDocker资源确权与实际创建验证-2026-09-08.md)。

## 同一进程监督启动与保留数据重建（DT）

`linux-start.py`验证容器内实际公开挂载字节并通过有界一次性stdin注入；`linux-health.py`固定回环、SNI、CA/叶证书和四个探测路径，校验身份来源及API源码/schema/关闭的真实业务开关；`linux-supervisor.py`的`Session`串联启动、检查、入口优先停止及双卷保留重建。默认CLI只预览，库不删除数据卷、不接管外来容器/网络、不自动重试未知创建结果。

最终129项Linux运维回归、六组完整实际Docker生命周期及3项仓库检查通过。真实Docker由Windows控制端驱动Linux引擎，Linux附加进程、凭据目录及公开文件描述符分别验证；不是同一Linux进程的systemd验收。一次网络归属失败已关闭并清理，随后完整复验和六轮代理针对性复现通过，根因未确认；保留严格检查，不据此放行部署。[DT证据、范围与接续项](../../docs/design/IDO消费者移动端-6.3-DT五服务监督启动与数据保留重建-2026-09-08.md)。

DT之后接续DU的单实例锁和进程外恢复。既有DQ准备包尚未加入这些新模块和unit；远端nginx、导入、密钥提供方、异地恢复与持续容量仍须验收。

## Linux归属记录与进程退出恢复（DU）

`linux-state.py`在固定0700状态目录持有不替换的0600独占锁，以有界公开状态记录创建意图和确认ID，处理原子替换、文件/目录同步和失败句柄；没有凭据字段。`Session`可接入该journal，在调用Docker前先写意图。`linux-recovery.py`用于新进程核对已记录和待确认资源，入口优先关闭、移除容器/空网络并保留双卷；拒绝外来/改名/替换资源及丢失的持久卷。

本批162项Linux回归和8组真实Docker跨进程检查通过：旧监督进程被实际杀掉，新进程关闭遗留服务，新监督实例保留双库数据和身份ID重建；创建前后两种未知回执均通过。实际Docker使用Windows进程与测试公开状态适配器，Linux固定目录/flock/fsync单独验证，不当作已贯通默认Linux Unix socket或systemd。默认CLI仍只预览。[DU证据与下一项](../../docs/design/IDO消费者移动端-6.3-DULinux归属记录与进程退出恢复-2026-09-08.md)。

下一项是常驻Linux入口、信号/健康巡检、凭据交接与systemd服务生命周期。没有安装unit、改变宿主systemd/WSL集成或操作远端。

## 常驻入口与systemd生命周期（DV）

`linux-runner.py`默认预览。明确运行时先校验目标、持锁恢复，再读取runtime/TLS及公开文件；五服务就绪发送READY，10秒巡检通过后发送WATCHDOG。SIGTERM/SIGINT请求退出，健康失败关闭服务；私有材料关闭后释放锁。锁失败或遗留恢复未确认不会声明已停机。Docker健康操作共享45秒预算，停止/恢复共享180秒预算，过期不再发起新调用。

`linux-service.py --render <执行ID> <CA摘要>`只输出两份可审查unit：非root主服务加载加密凭据，独立恢复服务不加载凭据。主服务三次启动限制、退出后恢复和失败恢复均明确配置；恢复单元无自动重试、不受默认频率限制阻断。最终状态目录必须另行以0700和正确所有者提供，不用StateDirectory自动改写异常所有者。渲染不会安装、启用或重启服务。

实际systemd凭据可为root拥有的0440文件，但读取器仅在精确ACL只授权root与本服务UID读取时接受；普通组可读、额外用户、错误UID或写权限均拒绝。仍使用fd和身份/ctime复核。

本批187项Linux回归、9组真实Docker、6组本机systemd及3项仓库检查通过。systemd259测试使用临时随机服务与LoadCredential内存socket输入，加密在私有host-key命名空间另验；原始LoadCredentialEncrypted配置解析通过，目标255完整加密激活/默认Linux Docker连接/主机重启仍待验。下一项组装含最新监督器的全新公开包；旧DQ包不变。[DV证据与下一项](../../docs/design/IDO消费者移动端-6.3-DV常驻Linux入口与systemd生命周期-2026-09-08.md)。

## 最新公开运行包与独立接收（DW）

`runtime-kit.py`默认预览；`--assemble <运行模块目录> <公开启动脚本目录> <新输出目录>`组装18文件＋清单及同名tar，`--receive <归档> <独立清单摘要> <新目录>`验证后接收，`--verify <目录> <独立清单摘要>`只核验。不安装或执行收到的运行模块，既有/不完整目录和归档不覆盖。仓库内启动制品在`runtime-public/`，固定字节来自已验收DP/DQ包，不要手改。

源文字只允许CRLF转LF后对照固定摘要；接收端必须是精确LF字节。规范USTAR归档拒绝额外/缺失/重复文件、链接、越界名称、特殊文件、PAX、非规范元数据、截断和尾随内容；没有extractall。执行转移校验器前须从独立报告核对它的摘要，再使用独立清单摘要接收。

当前新包为`.tmp/mobile-candidate-linux-runtime/dw-ce680368b7bc1a37`，旁边的tar为194560字节，另有`received-dw-ce680368b7bc1a37`副本。Linux已独立接收并针对实际收到代码通过205项测试、12模块预览和2份unit渲染。旧DQ包、既有运行源码和四镜像未改写；目标nginx、systemd255完整加密激活、默认Linux Docker连接与远端部署仍待验。[DW摘要、命令边界与安装映射](../../docs/design/IDO消费者移动端-6.3-DW公开运行包与独立Linux接收-2026-09-08.md)。

## 已知nginx配置只读核对（DX）

`inspect-nginx.py`默认只预览；`--collect`先确认Linux/ido-staging-app-01/ecs-user，再只读nginx.conf和sites-available下default、ido-staging三个已知文件，另检查两个已知启用链接，不跟随读取。固定字段投影保留路由上下文、URI差别和TLS/include路径，常见敏感字段与复杂值省略；未知语法明确失败。逐级目录fd、root所有者、权限/链接/变更复核，单文件64 KiB、总输出64 KiB、10秒采集预算。

include与证书/密钥路径仅是引用；不读取引用目标，不运行nginx、Docker或网络操作，不写服务器文件。磁盘投影取得后仍不证明当前worker已加载、路径无冲突或证书续期责任明确。19项Linux专项与3项仓库检查通过；用户于9/8 08:23和08:25执行并回传成功结果，两个回执已在DZ接收。

可复制命令为`.tmp/verification-6.3-DX/remote-nginx-readonly.txt`；在目标已有ecs-user终端全文执行后回传最后一行JSON，无需sudo或重复已有截图。[DX实现、证据和后续顺序](../../docs/design/IDO消费者移动端-6.3-DX已知nginx配置只读核对准备-2026-09-08.md)。

## 实际路由与候选接入草案（DZ）

DX真实回执已收到，无需重复执行旧命令。`nginx-candidate.locations.conf.example`是拟插入现有HTTPS server的审查草案：保留完整候选URI，固定Host/SNI，独立CA验证，无重试/缓存，候选连接失败使用固定503。尚未运行目标nginx验证、安装CA或应用配置；配套http/server片段已补路径保护与安全访问日志；原combined必须加条件，错误日志残余风险仍保留。

`inspect-nginx-context.py`默认预览；`--collect`先验证目标，复用精确DX源码读取边界。固定读取原三文件以及已发现的`options-ssl-nginx.conf`和`mime.types`，浅枚举三个已知配置目录。结构投影补代理/错误页/条件/日志字段；敏感值省略，日志仅提供变量类别与格式名称摘要供关联，不读取日志或私钥。五文件各64KiB、每目录64项、10秒检查预算、输出64KiB；不递归读取新发现引用。

新可复制命令：`.tmp/verification-6.3-DZ/remote-nginx-context-readonly.txt`。公开源在命令中绑定校验，免远端脚本落盘。新增18项Linux专项与原19项合计37项通过；Windows15通过、3Linux跳过。用户08:52已回传成功结果，两个扩展目录为空、启用站点仅两个已知链接；默认combined与HTTPS TLS引用已确认，所有部署门禁仍关闭。[DZ回执、草案和下一项](../../docs/design/IDO消费者移动端-6.3-DZ真实nginx路由回执与候选接入草案-2026-09-08.md)。


DZ实际nginx验证：`tests/ops/verify_mobile_candidate_nginx.py --nginx <已有可执行文件绝对路径> --output <新的证据目录绝对路径>`。需已有Python cryptography，不安装软件或改服务器。三个草案按真实字节载入，合成TLS后端及本机临时nginx验收43项通过并清理；目标Linux、实际edge与公网TLS仍待验。第一轮端口占用、第二轮错误页夹具状态预期的失败保留于`.tmp/verification-6.3-DZ/nginx-integration-{1,2}/`，最终通过在`nginx-integration-3/`。访问日志过滤通过，error_log仍能包含查询参数。


## 公网证书与凭据加密交接（EA）

`linux-seal.py`默认只预览；显式`--seal <executionId> <authorityPin>`由目标root运行，非TTY管道输入严格的runtime/TLS包，在私有只读host-key视图中完成两份systemd加密和内存回解，一次性交付密文与公开CA。拒绝缺key、错绑定、半包和达到输出上限，不生成或安装主机key/凭据/服务。不要把真实输入粘贴到聊天、终端命令、环境变量或仓库。

21项隔离Linux检查通过，公网TLS实测有效至2026-11-22；目标255完整加密激活、材料提供方/CA轮换、密文接收、主机恢复和转储/交换策略尚未验收。新模块不属于此前DW固定包，原DN/DO/runtime均未改写。[EA接口、边界与后续顺序](../../docs/design/IDO消费者移动端-6.3-EA公网证书核验与启动凭据加密交接-2026-09-08.md)。
