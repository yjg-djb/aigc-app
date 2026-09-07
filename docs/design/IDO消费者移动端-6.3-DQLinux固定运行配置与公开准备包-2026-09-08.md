# 6.3-DQ Linux固定运行配置与公开准备包

日期：2026-09-08，北京时间。承接DN/DO凭据模块和DP固定域名代理，完成供Linux监督器使用的公开运行配置、严格验证及准备包。**本批没有启动Docker资源或部署远端；执行监督器和systemd重启仍待完成。**

## 已实现的运行配置

`ops/mobile-candidate/linux-runtime-template.json`从既有已验收的无密码本地配置派生，再明确绑定固定远端origin、资源名称和运行入口；原本地构包器继续保持回环限制。`linux-runtime.py`只做公开配置生成和验证，没有Docker调用、凭据读取或部署写入。

| 配置部分 | 固定约束 |
| --- | --- |
| 目标 | Linux、`ido-staging-app-01`、`ecs-user`、本机Unix Docker socket |
| 来源与身份 | `https://staging.fcztcx.com`；API与Keycloak同源，当前执行ID对应Realm和业务库；JWKS只走内部identity服务 |
| 服务与镜像 | edge/API/Keycloak/双PG五角色，四个已经验收的原始image ID，linux/amd64、禁止pull、Docker自动重启关闭 |
| 命名 | 项目`ido-mobile-candidate-v1`；容器/网络/卷名称含本项目、32位执行ID及角色，标签明确执行ID/角色/Linux运行版本 |
| 网络 | edge连接edge/backend；API连接backend/app-data；身份连接backend/identity-data；双PG各在专用数据网络。后三网internal |
| 监听 | 仅edge发布`127.0.0.1:18443→8443`，四个后端无宿主端口 |
| 持久性 | 仅两份独立命名卷用于双库；停止次序edge→API→身份→双PG，配置明确禁止删除数据 |
| 资源 | edge128MiB、API512MiB、身份1024MiB、双PG各256MiB，共2176MiB；API/edge保留非root、只读根目录和capability限制 |
| 日志 | 每容器显式local驱动、10m轮转、最多3文件；不修改Docker全局日志配置 |
| 公开文件 | release目录限定`/srv/ido/mobile-candidate-v1/release/<执行ID>`；文件只读bind且`create_host_path=false`，缺文件不自动创建目录 |
| 凭据 | 固定systemd credential引用；CA摘要由单独审定输入提供，Compose不含数据库密码、消费账号密码或私钥 |

日志限制只覆盖这五个容器的Docker日志，不涵盖系统journal、数据库、镜像及备份，也不能由此推断总空间或费用。配置采用Docker官方[local日志轮转参数](https://docs.docker.com/engine/logging/drivers/local/)，仍待目标引擎实际运行验证。

## 验证边界与启动顺序

模板的规范JSON SHA256固化在模块中：`36d4e06427d67e97d01924f32cbb97f1f80522a72baaebe4d9a4da393be6e7da`。读取有32KiB上限，Linux拒绝FIFO和符号链接；内容变化即失败。模板目录的完整权限/归属和最终release文件验证仍由后续执行层完成，不能把内容摘要当作已经完成目录确权。

完整计划输入限定64KiB，先校验32位执行ID、严格RFC1918 IPv4和64位CA摘要。验证同时要求独立记录的原字节SHA256，并与当前可信模板重新生成的结构逐项一致：即使篡改者重新计算摘要，改镜像、来源、挂载、网络、重启策略、能力开关、未知字段或布尔/数字类型仍被拒绝。返回重新构造的对象，避免直接复用输入对象。

公开计划不负责证明代理地址属于候选容器，`proxyAddressVerified=false`一直保留。单独的`edge_bootstrap()`先生成edge＋两网配置，没有伪造代理IP或后台服务；后续监督器必须先验证TLS/密码和文件，创建并启动确权edge，读取其实际backend地址，再生成与该地址绑定的Keycloak/API配置。入口在后端就绪前不会得到成功业务响应；监督器仍须在整体失败时先关闭edge并保留双库。

入口示例（只生成或检查公开数据）：

```text
python3 -I -B linux-runtime.py
python3 -I -B linux-runtime.py --edge-bootstrap <执行ID> <另行审定CA摘要>
python3 -I -B linux-runtime.py --render <执行ID> <已确权代理IPv4> <另行审定CA摘要>
python3 -I -B linux-runtime.py --check <执行ID> <已确权代理IPv4> <另行审定CA摘要> <计划原字节SHA256>
```

最后一种从stdin接收公开计划，由调用者提供有界输入和超时。默认预览不读模板、凭据或Docker；无`--run`、自动安装或Compose up入口。所有结果保持部署/远端/systemd门禁关闭。

## 公开准备包与本批证据

本机目录：`.tmp/mobile-candidate-linux-runtime/dq-93e4714ad3dde90f`；独立接收副本：同级`received-dq-93e4714ad3dde90f`。

清单SHA256：`93e4714ad3dde90f7301e59817a8612f6236086982941f3a511f6a8ebccf9062`。8个文件加清单：Linux runtime/template/credentials/TLS四文件、新remote-edge、API启动器、PG/Keycloak启动器和OPERATIONS说明。没有镜像二进制、实际计划、账号密码、私有证书/密钥、监督器、unit或nginx配置。

新代理9832字节、SHA256 `b18889c55f97da77ad4095b7e73c577d82d005a1b8f4e708e4819e102bd3bb9c`，绑定DP实际验证的最终bundle，包含超限响应竞态修复。API/服务启动器沿用已验收的精确字节；旧DJ交付包保持原样。后续监督器完成后需要形成新的完整运行包，不能把本准备包当作可部署制品。

验证结果：

- 18项Python合同：Windows17通过、1项Linux文件行为跳过；已有Ubuntu实际18通过、无跳过。覆盖同源/issuer、固定镜像、网络/卷/日志/资源、秘密不入公开环境、release摘要、启动拆分、严格输入、重算摘要不能绕过、CLI和Linux特殊文件拒绝。
- 本机`docker compose config`实际解析五服务完整配置及一服务bootstrap，核对镜像/公开环境/挂载/唯一回环端口/外置网络。关闭环境插值、env-file解析与路径改写，没有执行create/up/start、镜像查询或pull。[Compose官方解析行为](https://docs.docker.com/reference/cli/docker/compose/config/)。
- 原生成配方与提交模板的结构相同；8文件清单、独立接收副本以及两副本运行Python生成的计划均与源模块一致。测试中的a×32、b×64和私有IP只属于本机合成验证，不是已经确定的远端凭据或IP。
- 移动guardrails、架构与runtime lock检查通过。未改动TypeScript或移动配置，不重跑/累计DP已有根3789、移动890、API4及16项真实双库兼容的历史结果。

证据：`.tmp/verification-6.3-DQ/verification.json`、各平台日志、Compose解析结果、配方副本与包来源记录。原50WIP、固定分支、DF干净源码、DL镜像、DO/DP代码和DJ历史公开包继续按字节保护。

## 下一项及大规划位置

下一项进入Linux监督器执行层：可信release文件读取、精确镜像/容器/网络/卷归属、凭据注入与实际代理IP绑定、健康等待、退出与失败关闭。之后验证systemd解密、故障/服务/主机重启，并依据已定位nginx站点正文完成入口差异。远端导入、异地备份恢复、持续容量/费用及当前主App设备证据仍未完成。

大规划仍为工程候选准备：9/12可行性与9/18工程候选（风险9/21–25）是条件检查点，当前没有可交付的主App双平台Build ID。真实AI、支付、退款、原生和发布门禁不变；自动接续到今天北京时间8:00汇总并暂停等待指示。
