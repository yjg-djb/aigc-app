# 6.3-CZ 本地独立候选环境与readiness验证

日期：2026-09-07。接续CY主App工程候选准备包，完成独立空数据库、真实API进程及真实移动网络客户端的基础接入验证。

## 本次可见交付

新增`scripts/local-candidate-runtime.ts`：在调用者提供的工具专属候选数据库上启动真实`startAppApi`，API只绑定127.0.0.1随机端口；返回监听地址、进程编号和明确停止方法。进程使用staging模式，不回退演示身份或本地JSON数据；禁止加载`.env`，不继承调用者数据库、OIDC、Provider密钥、代理或NODE_OPTIONS。所有内联业务worker显式关闭。

工具仅接受本机PostgreSQL、随机候选库名、隔离runner格式的随机密码及精确release/schema标识。名称/URL校验本身不是所有权证明：当前受验调用路径由固定PG runner拥有整个临时容器，测试夹具只在该容器内创建本轮随机命名空库，并在结束时删除及确认不存在。不可手工指向已有或真实数据库。

启动调用有20秒上限；原始stdout/stderr不写入报告，仅解析有界监听信息或白名单错误码。停止先通过IPC触发现有SIGTERM清理，必要时终止自身子进程并等待退出确认；不能把未确认停止写成成功。没有长驻服务、收费资源、远端部署或真机网络暴露。

## 六条实际跨层验收

| 场景 | 本次检查 |
| --- | --- |
| 空库启动 | 独立template0空库先确认无public表；真实API启动安装0001–0093，与主清单逐项比对id/checksum；未安装AI测试候选0094–0101 |
| 移动公共就绪 | 统一移动HTTP客户端→真实health/readiness→严格解码；合同b80/schema0093/精确源码基线一致且有请求ID，public-read可用 |
| 受保护范围未装配 | identity和image未配置，protected-core及AI范围仍blocked；匿名和伪造演示头请求账号接口返回503，不创建用户 |
| 运行中ledger漂移 | 测试库显式注入checksum变化，health仍200而readiness503；移动客户端拒绝并保留失败请求ID。finally恢复原checksum后重新ready |
| 启动目标版本不匹配 | 声明旧0011目标时真实进程启动被拒绝；原数据库ledger不变，失败子进程停止 |
| 重启与资源清理 | 停止并确认自身API进程退出；新进程连接原库，ledger不变、不启动AI心跳；最终删除本轮候选库，runner清理并确认专属容器不存在 |

health直接验证真实AI流量、图片/身份配置、支付、退款及对象存储配置为关闭。当前health不声明全部首发能力的完备开关证据；推送、上传、分享/举报和InternalRelease仍沿用既有关闭边界，不因本地readiness通过而放行。

本地环境只完成API/数据库及匿名接入这一层。合成A/B用户、商品/库存/待支付订单、隔离OIDC登录服务和真机HTTPS入口尚未装配；不能把本次无身份的public-read ready标成完整工程环境ready。

## 联测发现并修复的问题

首轮运行暴露移动端遗漏HTTP错误请求ID：真实readiness返回503及X-Request-Id，统一客户端只保留traceId和正文details，导致复核仓库无法关联失败请求。新增可选`MobileApiError.requestId`，只从有界且格式合格的HTTP响应头保存；复核仓库继续携带该值，缺失/非法时明确为null，不使用正文伪造回执或拿traceId顶替。原有错误details语义保持。

在既有移动运行时跨层测试中强化真实503断言，并新增3条缺失/非法/有效响应头与伪造正文负例。进程工具新增9条配置隔离/拒绝合同。根测试3480→3492，移动合同仍889；第一PG套4→10，固定16套648→654。

首轮清单合同仍硬编码首套4项，已改为使用受审清单计数；未降低准确数量校验。首轮根/PG失败及源码变化记录保留于`.tmp/verification-6.3-CZ/initial/`和`postgres-initial.log`，不采信为最终验收。修复后冻结执行源码，重新运行完整检查与专属PG验收。

收尾diff检查清理了两个清单文件末尾的多余空行。功能回归已通过，但数据库证据要求源码逐字节一致，因此再次运行固定PG验收；此前运行保留于`postgres-final.log`，最终冻结源码日志为`postgres-frozen.log`。

## 本地使用与清理

从仓库根运行已有命令：

```powershell
node scripts/verify-postgres-isolated.ts --run
```

前提是现有Docker与本地postgres:16镜像可用。该命令仍运行固定16套清单，不下载镜像、不读取真实数据库配置；首套自动创建本轮候选库并使用新的进程工具完成上述六条合同。直接指定外部TEST_DATABASE_URL或单独连接现有数据库不属于本准备包的受验路径。

报告在`.tmp/postgres-verification/<execution-id>/report.json`，首套应为10项且整套无失败/跳过，cleanup必须removed并verifiedAbsent=true。进程退出或库清理未确认时保留失败，不能手工把报告改成passed；只根据工具记录核对其拥有的资源，不运行全局Docker删除或清理工作区。

本工具是可复现临时装配入口，未提供持续运行的手机测试环境。手机的127.0.0.1不指向本电脑；正式设备入口继续按CY的受审HTTPS/身份方案准备，不开放0.0.0.0或关闭TLS临时绕过。

## 源码与大规划边界

本轮起始HEAD为`43b2dd28d4c5bb606caea4b57a7ff462ac4a0c9e`。测试运行的是本工作区实际源码，包含原有50WIP中的bootstrap/schema gate，不将HEAD字符串当作干净发行包证明。最终PG源码摘要与提交后工作区再次核对；真正构建前仍需CY规定的干净候选目录与显式WIP纳入审查。

对主App工程候选：从“只有方案”推进到“API＋空库＋移动匿名readiness本地通过”；还缺身份/业务种子、原生准入、精确制品与双平台安装。9/12可行性、9/18工程候选仍为条件目标。AI与收退款本地完整候选已通过，实际上游、原桶和渠道仍待验收。

下一项：独立候选身份与合成业务种子装配，验证A/B账号隔离、商品/库存与待支付订单的权威读取；先完成可清理的本地环境，不修改现有staging Realm或真实数据。原生候选按9/8既定复核窗口推进，不以本次API检查代替。

## 最终验证

专项严格类型及13项完整检查通过：根3492项、移动889项、API4项；类型、架构、运行时锁、规约、配置、构建及预算通过，lint为0错误/46项既有警告。固定16套654项隔离PG通过，无失败或跳过。

PG报告 `.tmp/postgres-verification/4b8b406e-eece-411b-bd7e-818caa5b82e2/report.json`，源码SHA256 `fdaa0beefefc8b1818823c003ff8d3de3c4efd9c9534583245230f93611b1b4e`；专属临时容器 `aee5691d419fead3d00fd510c9b2c9d1471c9d1c5883a2fa7deb0f5cda0f4881` 已移除并确认不存在，deploymentReady=false。提交后 `.tmp/verification-6.3-CZ/audit.json` 核对103个开发批次、最终源码与PG一致及原始50WIP/固定引用/依赖/原生配置。

原始18 modified＋32 untracked和固定引用保持；主API/schema清单、依赖、原生配置和SDK registry未改。真实AI/支付/退款/InternalRelease仍关闭；CB03 `RECOVERY_RPO_RTO_NOT_ACCEPTED`未放行，自动化保持删除。
