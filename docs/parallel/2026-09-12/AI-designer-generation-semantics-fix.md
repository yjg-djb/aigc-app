# AI 设计师出图与确认设计交接

## 用户确定的流程

2026-09-12 用户纠正：右上角是确认设计按钮；生图由 AI 设计师理解用户需求后决定。保留既有 UI 布局，不增加页面或说明栏。本轮没有安装包、上传、OTA 授权，B36 已安装二进制未更新。

## 定位和本地修复

B36 的 designerSessionController.submit 只提交文字。独立 generate 方法由右上角按钮调用，因此即使 AI 返回 ready_to_generate，也没有继续出图。这解释了一类“发了需求但没有生成请求”的断点，不代表它是所有失败的唯一原因。

- 提交文字时保存该轮意图；AI 返回 needs_clarification 时继续对话，ready_to_generate 时接续一次现有 generate API。
- 生成使用本轮已入库的 user turn UUID 作为幂等键，并使用返回的 session version 和已有价格版本。AI 任务确认服务端 turn/generation 幂等命名空间独立，可复用该 UUID。
- 回复丢失先读取权威会话；仅当前持有的同轮意图可以继续。生成回执丢失只查询同一任务，不创建新键。
- 修改草稿、属性、模板或账号后，不拿旧回复自动出图；退出页面取消内存中的待接续意图。
- 右上角 check 只确认服务端已完成且可展示的设计。确认成功将 TaskReference 传入既有 StudioScreen，不进入本地硬编码产品演示页。确认失败不导航，重试同一确认键；账号切换清空来源。
- held 上游失败仍只能刷新已存在任务；权威结算释放后才允许新输入接续新任务。
- 页面样式、尺寸、图标、组件布局未改变；唯一文案变更是该按钮的无障碍名称“确认设计”。

## 验证

- 9 个相关文件 96 项通过：designer-controller、designer-client、ai-canvas-generation、create-canvas、navigation-session、try-on-catalog-lifecycle、create-keyboard-dismiss、create-prompt-composer、create-preview-layout。
- 移动端 TypeScript、mobile guardrails、staging build binding 检查通过。架构门禁保留既有 OIDC 文件规模与支付宝内部候选例外警告。
- 覆盖 clarification/ready 分支、连续提交、超时/丢回执、固定生成键、跨模板/账号隔离、确认回执丢失及确认后导航。
- 这些是本地边界替换测试，不是实际 AI 收据或 iPhone 原生验收。不能据此宣称用户已成功收到图。

## 未完成项和负责人

AI 任务 01a09607-712f-73b2-a7b7-dfa1b8266249 正在处理两条 held 任务的线上失败终结/账务释放，随后按用户许可最多一次文字、一次创作、一次试穿真实链路。23:35 时仅报告本地数据库及运行时验证，尚未提交线上完成回执。不得把本地 failed/billing.released 测试值写成线上结果。

AI 理解期间页面离开或进程关闭后，内存意图消失；恢复页面只读服务端已保存的文字和已提交任务，不自动发起付费生成。完整后台接续需要服务端持久化、可去重的同轮生成意图，尚未实现。当前明确报告此限制，不把“防重发”当作后台流程已完成。

图片读取另有已合入的 React Native AbortSignal 兼容修复 2a98bb7d0，键盘修复为 a1c8369f5。服务端旧图过期、质量约束冲突与 held 结算是独立问题，需真实链路逐项确认。

## 固定服务端载荷上传许可

自动审批两次拒绝 AI 任务向已核实的 ido-staging-app-01（47.115.73.81）上传新载荷后，本任务向用户明确提出：允许将已审查的 11 KB 运维包和约 83 MB API 镜像（不含凭据或用户数据）上传到该测试服务器，用于结束两条卡住任务并继续已授权的单次流程验收；不会构建 APP 安装包。用户明确回复“允许”，已将完整问答转达同一个 AI 任务执行。

许可绑定 held-switch.zip（11403 字节，SHA256 91a93ea6a7dc913164634a29ceee319a84e1546720b9d2d430d05cad36a32972）及 held-api-image.tar.gz（82768917 字节，SHA256 50532e66eafb03503402d853039e505b7dc644a002902a9a80c5fd3b59c17c2a）。它不扩大生成额度、不授权新安装包，也不意味着服务器已完成部署或结算；后续以实际回执更新状态。

## 授权后执行回执：SSH 连通性阻塞

AI 任务因许可只来自协作工具转述再次被自动审批拒绝。根任务持有用户直接许可，完整披露此前拒绝、同一目的地/文件/路径，以同样 require_escalated 重新提交原命令，审批通过并实际启动上传脚本。没有更换通道或绕过审批。

两次执行均在第一条 SSH mkdir 前连接 47.115.73.81:22 超时（ConnectTimeout=8，SSH exit 255）。未进入文件循环，没有上传两个载荷，未安装、停服务、迁移、结算或新生成。两份本地载荷 SHA256 与批准值完全一致。

同期公开 GET /mobile-candidate/app-api/api/health/ready 正常返回 ready，schema 0119，postgres reachable；该值仅证明业务服务可用，不证明两条任务结束或生成成功。SSH 维护锁在连接/认证之后才获取，不能解释握手前超时。已有记录未证明当前安全组或来源 IP 配置，不能断言是哪条规则导致。

浏览器 inventory 重试能列出 Edge，但两次 listTabs 均 nodeRepl.fetch request failed，无法读取已有云控制台；没有改动浏览器、系统网络、防火墙或安全组。当前需恢复 SSH 连接或可检查的云控制台会话，再按已批准固定载荷继续。上传许可没有因网络超时而失效，不应重复向用户索取相同许可。

AI 任务已暂停远程写入，后续本地引导源码为其 ops/agent-experience/install-held-package.py（4324字节，SHA256 fb28e33ed6d48dc17230f7fe73257d74894cff68278c1f42c1459ad41abb7746）。它不属于 ZIP 的四个成员；执行前须读取并向同样自动审批如实申明经 SSH stdin 执行，不能称为 ZIP 已上传成员。安装后依次运行 switch-held-runtime.py 的 --check 和 --apply，不在网络失败时重复启动或调用模型。

## 2026-09-13 连接恢复与实际执行

独立排查任务核对安全组 SSH 来源白名单不含当前公网 IPv4 14.31.17.39。用户增加仅该 /32 到 TCP22 的规则后，原固定 known_hosts、原密钥及严格校验下 hostname 成功返回 ido-staging-app-01。浏览器通信故障仍独立未恢复。

根任务按同一直接许可上传两份原始哈希载荷，上传脚本 exit0，两个 uploaded 回执齐全。完整审阅安装引导及运维脚本后，通过同样自动审批执行安装，exit0，镜像 ID 与批准值一致；安装回执 servicesChanged=false、databaseChanged=false、paidCalls=0。

首次 --check exit0：文字 used4/limit30，imageUsed2/30，visionUsed2/30，截止 2026-09-14T12:00:00Z，revoked=false。随后唯一一次 --apply 输出 revision162 至167，最终 revision168、exit1、UPDATE_COMMAND_FAILED。尚未得到 held-runtime-opened 成功回执，不能称服务已恢复；revision 顺序仅提示可能已结算，仍需读取权威状态确认。

已通知 AI 任务只读诊断服务启动错误、两任务结算与安全进度，准备前向恢复；禁止重复 apply、回滚已结算账务或启动付费生成。根任务本地执行封装为 .tmp/run-approved-held.py，仅 install/check/apply 三种固定操作。没有执行安装包构建或模型调用。

后续根任务及 AI 任务各自只读核对进度：revision168、forward-repair-required，outcomes 两条均 failed/released、各1积分，时间分别为 2026-09-12T16:46:16.372Z 和 .393Z；备份恢复演练 restoreRehearsalPassed=true。服务 ActiveState=failed，运行时 stopped，资源只保留原数据库卷，容器已清理。本次启动日志最后错误是 DOCKER_INSPECT_INVALID；它是容器检查阶段错误，尚不等于实际根因。正式 GET 和实际 AI 验收尚未发生。

随后本地定位到固定7文件overlay遗漏公共接口启动配置：原 agent-app-api-configuration.mjs 不接受0120，bootstrap.mjs 未选择 heldAppRuntimeMigrations。即使 Agent host 已识别新schema，startAgentAppExperience 的前置公共配置校验仍会拒绝启动。AI任务正在补齐配置/捕获标志/公共schema gate及回归，根任务已审阅该方向；修复尚未安装，不应将本地差异视为服务恢复。

## 公共接口补齐后，独立恢复的实际回执

AI任务提交32d369afd修复公共接口校验及bootstrap选择，88项后端测试通过；隔离PostgreSQL真实公共API进程可在0120上ready，并拒绝checksum漂移。随后dc7f475dc增加独立恢复，根任务直接跑11项恢复控制测试通过，读取全部派生/安装/恢复源码后打包。

新ZIP 6133字节 SHA256 3cc811f0f4c078b9e5830a8cb32ea365600f3bd551bcfd6e12863c09c29e364c；引导4909字节 SHA256 66eb6d86677e77604c88ad63467a0576efdbb09829b0748f84f12646d9664d36；新API镜像82780707字节 SHA256 bae2ac41a2ae82560b5ccc9bd540b3c83791b47a12177ca37ca3f5b2063c5326，image ID sha256:b52bfd1024ca311a4c56de7f04efe146fcd2f8313efdb3590558c3fafa8806ec。根任务向自动审批明确这是新哈希修复载荷，并非旧文件重传；获准后上传/安装exit0，check返回held-forward-stopped-verified revision168。

独立apply只执行一次，revision169 prepared→170start-intent→171repair-required，exit1 UPDATE_COMMAND_FAILED。没有重复schema或结算；主服务未实际启动，systemd报依赖recovery.service失败，后者RUNNER_INVOCATION_FAILED。Docker和支付宝signer仍active。

根任务进一步只读定位：forward派生仅替换完整路径，漏了deployment-common.py中DEST = BASE / 'alipay-ai-held-20260912-v1'的短basename，故已安装forward/deploy.py的C.DEST及两个实际ExecStart仍指旧held，而Journal已切新模板。直接以ecs-user构造新runtime的Journal和Recovery均成功，说明新状态本身可读，失败源于旧入口与新模板不匹配。已要求AI任务准备绑定revision171及原两份回执的最小路径修复v2，沿用服务器已load的API镜像，不重复大文件上传或账务变更。

根任务安全只读回执保存于.tmp/held-forward-receipt.json；held哈希64c3e5615117fb571234f97e717ebb014fcd77193e1b85b5a364c0e227761a1a，forward哈希cb67856fa326075eeef038494f4f010c65c7f62262285913d4ad7481d6b42c10。服务仍未恢复，正式GET及付费验收尚未执行，无安装包构建。

## 2026-09-13 01:52 CST：服务恢复，真实生成验收仍待登录会话

后端本地提交8837e06d9修复完整路径及短basename，并增加实际导入deploy.py的C.DEST、生成配置和systemd实际命令校验。根任务跑23项恢复回归通过，构造相同v2包：6453字节，SHA256 af66674b949fa1d7ccd1b841166fbb855adbd97efa2b6be43d8d82c2a9a2ef48；引导4950字节，SHA256 60d353dd6b28d964a58621eacf1df3beccdcc4c2fa05a5cf019cba5fa12d6db4。复用已加载b52bfd10镜像，未重传镜像、迁移或重复结算。安装/check通过。

v2首次apply在revision172 prepared后因实际属性解析失败停止，revision173 repair-required，未写start-intent，未启动服务。只读确认C.DEST、磁盘和systemd实际ExecStart均已正确指向alipay-ai-held-forward-20260913-v2。真实systemctl对空ExecStopPost数组不输出该字段，即使加--all仍省略；原校验错误要求两行必须存在。

根任务独立修复为只允许预期为空的命令属性缺省，非空命令仍必须出现且path/argv完全一致，额外命令、重复字段、错误路径均拒绝。固定原v2脚本SHA16505672a1b7a3120b33aa796241ccc1411ce9cecd831933c9cb3b978b0b32dd、delivery0d064ad1ff2585d1f0e0a8f06d87cc0da8d264d39ff1aaca7fd3d5b18dfba46f和revision173完整进度SHA d5ebf500219a7a72f04720bd37c14ba329a3016f535eb2215ad4b850cbbda1d7。补丁源码为ops/mobile-candidate/recover-held-systemd-query.py，实际执行SHA256 03aa156a5c04dc95e6d93a62bf245cfb4c88de5cdd0b8339104a3c9168ad5b95；根任务5项可移植回归及真实派生配置的本地测试通过。原安装目录未覆盖，未降低路径验证。正常自动审批批准只读check和后续apply。

实际check返回effective-v2-commands-verified，revision173/stopped。随后apply唯一一次进入start-intent174→started175→verified176→opened177，exit0，held-forward-opened，schema0120，paidCalls0。该apply许可已使用，禁止再执行。finish仅用于同次启动结果恢复，不能创建新启动；查询补丁的check固定173，只适用于当时启动前状态，不应当作当前通用检查再次执行。

独立只读数据库确认：两条原任务均failed/released、各1积分，原失败哈希和精确结算时间不变；账号available98、reserved0，activeTasks0。默认数字人d8f91716-536a-5625-abbc-cb78a64c033c仍approved。01:52:37 CST公开HTTPS健康及ready均200，schema0120，release32d369afdcc02c95abc82968f3989b20093bcce7；Agent伴随工作线程failed=false、stale=false，未登录account401。generic workerReleaseCompatible为null，不把该字段宣称为已验证。一次额外公开请求出现本地fetch failed，后续独立复查成功。

安全回执保存为AI-held-restored-database.json和AI-held-restored-public-health.json。本轮真实模型调用0，没有登录后的任务GET，也没有完成真实出图/试穿。当前任务没有可用测试登录会话；已向用户询问现有测试账号配置文件路径，明确不要在聊天中发送密码，或后续由用户在APP登录验收。没有伪造令牌、重置账号或绕过鉴权。

自动审批拒绝将此次详细服务器诊断发送给另一个任务，理由为该具体载荷/接收任务未获明确授权。根任务未改换路径传递被拒内容，在当前任务独立修复并保存记录。浏览器通信故障仍未解决，但SSH和本次部署已经完成，不再需要用户手动上传。

安装于手机的B36仍不包含14d3c0c87设计师接续、2a98bb7d0图片兼容及a1c8369f5键盘修复。服务恢复不能作为这些客户端代码已交付的证据。本轮没有IPA/APK/EAS或OTA构建/上传许可，也没有执行。

## 2026-09-13 02:17 起：登录已恢复，实际流程未通过

用户不清楚测试配置路径后，根任务找到现有服务器托管的测试登录方式；已通过正常 PKCE 登录 candidate-b，正式任务/模特/政策接口均成功，密码和令牌未导出，验收会话已撤销。无需再向用户索取配置文件路径。

按同一次受限授权实际提交了一轮文字需求：约 31 秒完成，设计师判定 ready_to_generate。随后唯一出图 POST 被 HTTP422 / AI_AGENT_INPUT_REVIEW_REQUIRED 拒绝，未创建生成或积分预留记录，试穿未提交。真实返回中的“不要 Logo”被 safe-101 关键词规则误判，已用部署版本对应源码及实际会话复现。另外默认两件套试穿槽位不支持；还有一条验收前创建的新任务仍是 needs_review/上游失败并预留1积分。不能再把服务 ready 或本地96项通过报告为完整链路已通过。

详细结论、边界、回执与后续顺序见 [构建前真实流程验收](AI-flow-acceptance-20260913.md) 和同名 JSON。本轮未改 UI、未构建安装包、未发布审核规则修复、未重试模型或取消另一条任务。
