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

DF审定源码与DG本地镜像已分别验收。远端交付前仍需主机/资源成本实测、TLS与正式Keycloak启动、安全注入/持久化/备份恢复、实际候选会话与当前主App双平台验证。旧staging b13/schema0011与原Realm不受本工具管理，CB03旧环境升级门禁保持关闭。
