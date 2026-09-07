# 6.3-DY 公网现状复核与下一步交接

2026-09-08，北京时间06:22:54完成公开HTTPS读取。承接[DX已知nginx配置只读核对准备](./IDO消费者移动端-6.3-DX已知nginx配置只读核对准备-2026-09-08.md)，本阶段复核无需Workbench的公网现状。没有开发新的运行模块或更改任何远端配置。

## 最新观察

复用已有`mobile-candidate-preflight.ts`，对历史API/身份执行最多五个公开GET，另对两个候选健康路径各执行一个GET。保留TLS校验，不跟随跳转、不发送Cookie/Authorization、不登录或重试；不保存原始响应正文。历史输入保持DC记录的预期提交，不自动改成当前返回值来消除差异。

| 检查对象 | 本次实际结果 | 对当前候选的意义 |
| --- | --- | --- |
| 历史API health | HTTPS 200，请求ID有效；实际SHA `b2b4c00e132dc374b3c27021161b7279e19e21ab` | 与DC记录的`1708779cc17c88a36ec25c4070d18f1621d9352c`不同，需要按新状态重新核对 |
| 历史API契约 | `2026-08-13-b13`，期望schema `0011_legacy_data_continuity` | 仍非当前工程候选要求的b80/0093 |
| 历史readiness | HTTPS 200；相同新SHA；实际数据库schema仍为0011 | 自报就绪不能替代当前候选兼容验收 |
| 历史匿名account | HTTPS 401，请求ID有效 | 本次匿名拒绝通过，不证明完整会话/跨账号验收 |
| 历史OIDC Discovery/JWKS | HTTPS 200，固定issuer/端点范围、S256和API兼容公钥检查通过 | 仅历史身份的公开预检；未执行登录、token或撤销 |
| 候选`/mobile-candidate/app-api/api/health` | 经TLS验证后返回404 | 候选公开健康端点未通过 |
| 候选`/mobile-candidate/app-api/api/health/ready` | 经TLS验证后返回404 | 候选公开readiness端点未通过 |

公开观察来源：[历史health](https://staging.fcztcx.com/app-api/api/health) · [历史readiness](https://staging.fcztcx.com/app-api/api/health/ready) · [候选health](https://staging.fcztcx.com/mobile-candidate/app-api/api/health)。以上是06:22:54的实际观察，后续页面可能变化。404本身不能区分缺少路由、后端未部署或其他转发情况，须结合实际配置和资源回执；本轮没有把它解释成具体根因。

历史预检的health/readiness两项明确返回`RELEASE_SHA_MISMATCH`，匿名拒绝、Discovery、JWKS三项通过。这不是把旧版本标成符合当前要求：新SHA依旧声明b13/0011，也没有修改客户端、预检期望或候选固定镜像来绕过差异。

完整时间、请求ID、观察值和预检源码摘要保留在`.tmp/verification-6.3-DY/public-preflight.json`。本阶段只有七个公开GET，不计入新增单元测试或产品完成比例；实际返回的提交变化不是本轮部署动作，本轮没有执行任何部署。

## 浏览器连接再核对

鉴于公网状态出现变化，本轮仅做一次浏览器连接状态核对。标签清单能够读取，本任务已有Workbench页仍显示欢迎页；读取其页面状态再次超时，未取得可交互终端，未发送服务器命令。没有关闭或占用其他任务的Workbench页，没有再创建新页面或反复重试。

因此新的nginx配置投影仍待取得。DX已准备15360字节的只读命令，用户醒后可恢复本任务可交互Workbench，或者在已登录的目标`ecs-user`终端执行`.tmp/verification-6.3-DX/remote-nginx-readonly.txt`全文，回传最后一行JSON。现有规格、块存储、监控和00:25元数据已保留，不需要重复提供。

## 下一步依赖顺序

1. **取得当前服务器投影。** 核对三个已知nginx文件、两个启用链接；遇到实际include缺口后，再限定精确路径补读。旧提交已变化，不能继续假定以前的运行状态和配置仍一致。
2. **形成具体入口差异。** 确认虚拟主机、候选路径冲突、后端TLS验证/SNI、证书续期归属和原站点回退。当前尚无可以应用的nginx补丁。
3. **落实目标运行条件。** 目标systemd255完整加密激活、默认Linux Docker连接、四镜像接收/原摘要导入、目录所有者与持久状态、服务/主机重启和保留双库数据。DW最新公开运行包已备好，但未安装。
4. **补齐恢复与设备验收。** 异地恢复、持续容量/费用、当前主App双平台Build ID及设备流程；原生复核最早仍为今天18:09，不能提前记为通过。真实AI、国内交易与公开发布仍按各自关口推进。

这些依赖不通过增加本地工具或重复测试来消除。服务器新证据未到达前，保持现有制品和检查结果，不反复尝试相同超时连接，也不凭空生成覆盖配置或把旧环境改称工程候选。用户要求的8:00汇总尚未发送；自动接续安排仍有效，到时汇总小阶段、整体规划与必要配合后暂停。
