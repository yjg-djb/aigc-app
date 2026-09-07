# DG 固定镜像与API容器验收

日期：2026-09-07。承接DF干净源码验收，本批完成固定Linux基础镜像、API构建及真实容器联测。已得到本地可复核镜像；正式HTTPS、远端部署和当前主App设备验收仍未完成。

## 小阶段与大规划

| 主App工程候选的小阶段 | 当前结果 |
| --- | --- |
| 本地API、空库与真实身份 | DD已通过；本批回归宿主路径10项仍通过 |
| 干净候选源码 | DF完成，244文件归档；本批继续使用同一提交与摘要 |
| 固定镜像与API容器 | DG完成：实际构建、244文件/40依赖检查、13项真实容器联测通过 |
| HTTPS候选配置与正式身份启动 | 下一项：准备独立配置并做本地TLS联测，之后补实际远端证据 |
| 远端资源、容量、端口与费用 | DE只读采集通道阻断仍待解决，本批未操作远端 |
| 原生准入、双平台主App构建与安装 | 未完成；最早9/8 18:09按既有计划只读复核原生候选 |

大规划仍处于第1关口“9/12可行性检查”与第2关口“9/18本人双平台工程候选”准备期，第2关口风险窗口9/21–25。本批消除“API尚未构建为Linux镜像”的缺口，没有完成双平台交付。第3关口AI＋实物交易真实闭环及第4关口首发仍未验收，不按批次数换算整体百分比。

## 固定输入与实际镜像

| 对象 | 本次实际值 |
| --- | --- |
| Node运行时 | `v24.19.0`，与本机既有主运行时一致 |
| 平台 | `linux/amd64`，本机Docker核对通过；其他架构未验收 |
| 基础镜像 | `docker.io/library/node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df` |
| DF源码提交 | `a3486fced8d32c09f522cfcd7ef83c380cd4cdc3` |
| DF完整源码SHA256 | `d45de72345e199c27538d8668bdfc7bad944f3975e07a4ebc036a0a0d7a79e78` |
| DF归档SHA256 | `0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069`，485884字节、244文件 |
| 镜像文件清单SHA256 | `2c6656e732f5aa647bd3d2cca61ba3e9f77c097b8fd446de1299f200c3b9e37a` |
| 全部247个构建输入SHA256 | `848d0643b814e192239bb1af1ec91135d3af463ba4a49394115d204c272b7e11` |
| 实际API image ID | `sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37` |
| 本地镜像标签 | `ido-mobile-api-candidate:dg-5948c9d81e462f49e1a269269a60652a` |

Node的[官方24.19.0发布记录](https://nodejs.org/en/blog/release/v24.19.0)与现有运行时匹配；基础镜像按[Docker固定digest建议](https://docs.docker.com/build/building/best-practices/)记录实际digest与目标平台，不声明已经完成最新漏洞审计或远端架构准入。首次buildx直接查询因registry IPv6连接超时失败，随后Docker Desktop daemon从同一官方仓库正常pull成功；没有变更DNS、代理或TLS校验。基础镜像本机创建时间为`2026-08-25T00:55:40.253002097Z`，本机image inspect核对ID、RepoDigests、Linux和amd64后才构建。

## 实现与运行边界

[构建入口](../../scripts/verify-mobile-candidate-image.mjs)默认只预览，`--source <assembly.json> --run`才执行。输入必须位于受限的本地候选目录，提交、归档名、字节数和SHA256必须与DF固定记录一致，候选Git副本必须干净。只有精确归档通过后才提取到新的随机目录，并逐文件核对普通文件、允许路径、数量和字节摘要。旧Compose、旧Dockerfile、主工作区WIP、依赖目录及环境凭据不进入归档。

[Dockerfile](../../ops/mobile-candidate/Dockerfile)加入逐文件清单和[自检脚本](../../ops/mobile-candidate/verify-image.mjs)，所有247个构建输入均独立计算摘要。镜像内按原有runtime lock安装40个既有依赖，使用`npm ci --omit=dev --ignore-scripts --no-audit --no-fund`，不新增或升级依赖、不运行安装脚本。构建及容器启动均核对244个源码/依赖清单文件、已装依赖版本与批准策略、Node版本及UID。构建时4项API合同通过。Dockerfile不在既有完整源码摘要的扩展名范围内，因此另用构建输入摘要覆盖，不能仅凭源码SHA推断镜像配置一致。

API容器运行于UID/GID `1000:1000`，根文件系统只读，清空capabilities并禁止提权；512MiB内存、128进程、64MiB `/tmp` tmpfs，无宿主源码绑定挂载。只发布回环随机端口，同专属网络内连接业务PG与身份JWKS，客户端可见issuer保持一致。基础镜像与API image ID、来源标签、容器归属、权限、网络和端口均校验后才使用或清理。临时密码随机产生，只以子进程环境注入，不写构建参数、镜像或报告；本地Docker管理员仍可在容器存活时查看环境，不能把此模式当成密钥库隔离。

镜像和本地构建上下文保留供下一阶段使用，不执行推送。运行时API b80、schema0001–0093保持原值，真实AI/付款/退款与相应worker关闭。共享验收工具的默认宿主进程路径保留，本批另行回归10项真实身份检查。

## 验收结果

| 检查范围 | 结果与证据 |
| --- | --- |
| 本批新增边界测试 | 23项，包括来源/清单、镜像元数据、数据库与issuer归属、实际生产Origin合同、容器权限和清理归属 |
| 主工作区通用检查 | 13类均通过；根3632、移动890、API合同4；类型、构建、规约、运行时锁及预算通过 |
| 静态质量与专项类型 | 0错误、既有46条警告；新增容器/构建/共享验收工具及测试严格类型通过 |
| 镜像构建与启动自检 | Node/Linux/UID符合预期；244文件和40个锁定依赖核对通过；API合同4项通过 |
| 镜像内真实身份与业务库联测 | 13项通过，见下列范围；实际API干净退出0 |
| 既有宿主路径兼容性 | 10项真实身份/API联测通过，来源绑定当前主工作区SHA |
| 资源清理 | 成功镜像轮4容器＋1网络移除并复查；首次失败轮4＋1、兼容轮3＋1同样复查不存在 |
| 原工作区保护 | 两个工作区原50个WIP字节与Git状态均保持，固定分支未变；锁文件、移动配置和原生文件未改 |

13项容器联测实际覆盖：真实Keycloak发现；空业务库精确93迁移；当前API版本/就绪及能力关闭；密码直授拒绝；真实授权码/S256 PKCE与API JWKS验签；双账号资源隔离；刷新轮转与旧令牌拒绝；真实刷新令牌撤销；错误PKCE拒绝；明确CORS来源允许及未批准来源403；匿名账号访问401；运行中修改首条迁移校验和导致带requestId的503、恢复账本后重新就绪；运行前后源码不变。

汇总证据：`.tmp/verification-6.3-DG/verification-audit.json`。镜像报告：`.tmp/mobile-candidate-image/5948c9d81e462f49e1a269269a60652a/report.json`，同目录保留`build.log`、`build-input.json`及上下文。兼容报告：`.tmp/mobile-candidate/5e28340f5e7ff098a46a662c88e817f8/report.json`。本批主源码SHA256为`b38d1ec1e7e506f9605977daeb27f3916141ddb7540d17777b650c906ea8b1d3`，与冻结的DF运行源码范围分别记录。

本批通用单元轮660项PG用例跳过，没有重新执行完整16套PG回归；DF已对同一不可变运行源码完成660项真实PG验收，此处只保留为前批证据，不记作DG新增通过。本批实际新增运行边界的证据是上述13项容器联测与10项宿主兼容检查。

## 失败修正与剩余工作

首次镜像构建成功、244文件/40依赖自检通过，但API启动后退出1。复核实际生产Origin合同发现本地容器环境缺少`APP_ORIGIN`；已为本地夹具明确配置保留域名`https://candidate.invalid`，新增实际合同回归和真实CORS正反向联测。未弱化缺少Origin即拒绝启动的门禁，该域名也不表示已建立HTTPS服务。首次失败报告及清理证据保留于`.tmp/mobile-candidate-image/6564085e2152105bd359bbdec700dd1b/report.json`。修正只涉及运行夹具，最终镜像ID与首次构建相同。

初次专项类型/静态检查还发现环境返回类型和AggregateError cause缺失，已补充明确类型与cause，未加入宽泛any或禁用规则。最终一次使用系统pnpm包装器的检查在engine校验处失败（系统11.19.0，仓库要求11.9.0），没有按其提示安装或升级；改用仓库既有TypeScript直接执行，通过记录保留于`strict-types-direct-final.log`。通用13类检查同样直接使用仓库既有工具，移动规约执行的是`check:mobile-guardrails`对应脚本。

下一项为独立HTTPS候选配置与正式Keycloak启动准备、本地TLS联测。实际远端容量/端口/费用仍需补证；本地HTTP授权页驱动不能替代正式HTTPS、系统浏览器、安全存储或当前主App真机。旧staging b13/schema0011及Realm未修改，CB03恢复门禁保持关闭；0094–0101只作原测试用途，InternalRelease和真实资金操作未开放。当前主App尚无Build ID或双平台安装证据，自动化继续保持删除。
