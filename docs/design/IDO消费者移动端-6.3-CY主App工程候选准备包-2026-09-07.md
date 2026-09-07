# 6.3-CY 主App工程候选准备包

日期：2026-09-07。状态：准备包完成，安装包、环境装配和设备验收未完成。此包服务P3的9/12可行性检查与9/18本人双平台工程候选，不缩减AI＋实物支付/退款首发目标。

## 本次交付与使用顺序

1. [源码与配置指纹](./IDO消费者移动端-CY源码与配置指纹-2026-09-07.md)：精确已提交基线、当前工作区边界、移动包和构建输入摘要。
2. 本页：构建前依赖顺序、环境装配方案与四份制品需登记的字段。
3. [设备验收用例与记录表](./IDO消费者移动端-CY设备验收用例与记录表-2026-09-07.md)：两台已有设备的短流程、异常场景和结果记录格式。

本次只有文档与本地只读核验，不新增发布校验器或更改现有CB-01..14分母。已有`verify-release-evidence.mjs`仍只校验制品元数据，不因准备包完成而取得发布资格。

## 哪份代码、哪个包

| 项目 | 当前读取结果 | 构建前必须落实 |
| --- | --- | --- |
| 已提交源码基线 | `7346ed61cbf18a1a3c7de7052fe2eb651df4db76`，CX完整私有链路候选 | 原生准入/环境装配会产生后续提交；届时重新确定release SHA和文件指纹，本SHA仅是准备基线 |
| 当前工作区 | 保留原始18 modified＋32 untracked；包含后端/迁移恢复续作 | 不能直接把当前工作树上传当成干净候选。构建前用审定提交建立隔离干净目录；需要纳入的WIP逐文件审查，不整体搬入、不覆盖或删除原文件 |
| 主App身份 | EAS项目`e7b675bc-a14b-4ff1-9f91-4cfaf08562d3`；包标识`com.fcztcx.mobile`；scheme `fcztcx` | 核对当前项目、签名和回调归属；禁止使用`.spike.`包名代替主App |
| 版本号 | app config为`0.1.0`；本地buildNumber/versionCode为1；EAS采用remote＋autoIncrement | 远端最终版本号尚未读取；不能预填将来APK/IPA的版本号和Build ID |
| Profile | `development`与`internal-release`均为internal分发，后者Android指定APK | 两Profile目前使用同一主App标识，可能覆盖安装；按制品顺序留存独立证据，不预设可共存 |
| 运行时 | 当前清单Expo57.0.10、RN0.86.2，New Architecture/Hermes开启，OTA关闭 | 这是仓库现值，不宣称当前兼容性已批准；按下一节精确候选复核 |
| 可用原生能力 | registry的安全凭据能力approved；Safe Area、导航、微信/支付宝等仍spike-required | 每个需要变更的能力完成自有边界、Development/Release设备证据与正式准入；不直接改generated android/ios |
| 当前环境配置 | 两Profile均指向历史`https://staging.fcztcx.com/app-api`及同域OIDC | 本批未访问远端。正式构建前须明确继续旧环境还是独立候选环境，确认API/schema/OIDC兼容；不把地址存在等同环境已验收 |

只读检查也不读取`.env`、签名文件或令牌。配置清单中的项目ID、包名和公开URL可以登记，凭据仅通过已有受控系统引用。

## 原生准入顺序

现行记录规定最早北京时间2026-09-08 18:09再做Expo CLI/npm候选复核，本次未提前执行。9/03记录的Expo57.0.19、Auth Session57.0.11、Dev Client57.0.18、Secure Store57.0.3、RN0.86.3只是历史候选，不是本次重新查询或批准的版本。

到时依次记录CLI兼容组、精确版本、官方发布时间和publishedAt＋10080分钟；候选漂移重算。不使用latest覆盖清单，也不因到龄自动安装、提交registry批准或运行EAS。完成版本对齐后复跑现有规约与兼容检查；Safe Area与导航专项分别取得设备证据再进入主App。旧auth报告Expo Doctor20/21不能当作主App21/21。

已存在的双平台设备与auth证据见[最新M2报告](../../apps/mobile/spikes/secure-credential-storage/docs/mobile/evidence/M2-secure-credential-storage/report.md)：Galaxy S25 Edge SM-S9370、Android16/API36；iPhone14ProMax、iOS26.6。系统版本在下次执行时重读。较早的`docs/mobile/evidence/M2-secure-credential-storage/report.md`仍写pending，属于历史记录；本次不改写历史，也不据此重复索要设备或身份资料。两台设备可支持本人工程候选，不能代替最低系统/低内存等完整首发矩阵。

## 环境装配方案

优先准备独立、空库、合成数据的候选环境；不升级现有staging，不复用用户真实订单或历史身份库。先完成本地可复现装配，远端位置、费用和实际部署在方案完整后再处理。

| 装配项 | 本地候选目标 | 验收证据/剩余决定 |
| --- | --- | --- |
| API与数据库 | 精确候选API镜像/源码SHA，PostgreSQL16空库完整0001–0093；合同`2026-09-05-b80` | readiness包含匹配版本和请求ID；逐项ledger/checksum；不能把仅CX安装的0094–0101自动加入主清单 |
| 数据初始化 | 可重复初始化的合成消费者A/B、商品、库存和待支付订单 | 来源、清理规则及账号隔离；不由设备页面写本地假交易事实 |
| 身份 | 使用隔离的测试issuer/client与API验证配置；PKCE、audience、回调和token生命周期一致 | 是否新建身份环境及具体标识仍待装配方案审定；不修改现有Realm、不将真实用户凭据复制到本地 |
| 网络 | 本机验收先绑定loopback；真机阶段使用审定HTTPS API/OIDC | 手机的127.0.0.1指手机自身；不能沿用本地回环地址当作双平台环境，不关闭TLS或扩大监听作为临时补救 |
| 关闭能力 | 真实AI、支付、退款、上传、分享、举报、推送及InternalRelease仍关闭 | 闭合能力用服务端状态证据确认；合成候选测试和界面演示均不能宣称实际可用 |
| 恢复与升级 | 本地已有CX及CB03技术证据；新环境仍独立验收 | 旧环境升级不沿用本准备包授权；CB03的`RECOVERY_RPO_RTO_NOT_ACCEPTED`未放行 |

下一项直接实现/复用现有工具生成本地候选装配包，并验证匿名health/readiness、版本拒绝与关闭能力；保留配置清单、启动/停止和清理说明。涉及实际环境创建前再把确定的位置、成本、数据边界形成可审结果。现有`config/mobile-integration-rehearsal-plan.json`是旧准备快照，其pending项不覆盖后来CX/CB03证据，不能自动把它改成远端完成。

## 构建与制品记录

| 制品 | 当前状态 | 取得后登记 |
| --- | --- | --- |
| Android Development | 未构建 | release SHA、源码/lock/config摘要、EAS Build ID、profile、包名、版本、fingerprint、APK摘要、签名核对、安装设备/时间 |
| iOS Development | 未构建 | 同上，IPA摘要、Bundle ID、签名/entitlement核对与安装设备；不登记UDID或签名私钥 |
| Android internal-release | 未构建，未开放 | 同上；与Development分别记录，关闭开发菜单且能独立启动，验证裁剪/混淆后行为 |
| iOS internal-release | 未构建，未开放 | 同上；当前主App签名安装、冷启动/回跳/读屏与系统权限，不借用auth Spike旧IPA |

EAS构建、签名及internal分发仍按P3具体授权范围执行，本批不请求尚无精确候选的泛化批准。主App构建前再次运行源码、依赖、配置、合同和预算检查；制品完成后按记录表实测。任何制品或服务版本变化都重新绑定受影响证据。

## 大规划进度

本次推进的是“本人双平台工程候选”的准备环节：基线、依赖、环境和用例可审，尚未完成构建与安装。9/12检查可使用本包逐项给出阻塞和延期影响；9/18仍是有条件目标，9/12原生/环境未就绪时按P3重估，不以文档完成维持日期保证。AI/收退款本地完整候选已经通过，实际闭环继续独立验收。

下一项：本地独立候选环境装配及匿名readiness纵向核验；原生候选到约定复核窗口再检查，设备验收等可安装的精确主App制品。

## 本次验证

本次重新通过移动配置、移动规约、API运行时锁、移动TypeScript和889项移动合同。源码指纹、文件链接及原始WIP/固定引用在提交前后独立核对；未运行Expo在线兼容/包龄查询、EAS、远端验证或设备测试。API运行时锁检查使用已有证据，不能替代移动运行时候选复核。CX的13项检查、根3480项、移动889项和PG16套648项为上一源码批次证据，本批不修改执行源码、不重跑数据库或增加测试计数。准备包不是新安装包或真实渠道验收。
