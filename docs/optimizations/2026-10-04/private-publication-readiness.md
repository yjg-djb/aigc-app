# F09 私有 AI 成果到公开发布：只读准备方案，尚未实现

记录日期：2026-10-05。实际仓库：`C:/Users/pp/.codex/worktrees/ce29/app-ui-opt`；初次审查 HEAD 为 `cedd37a3f8db2047cb0f57545fe25c0d17cf67da`。本稿收尾补记到第46批源码 `035a93bae3a3020335e0a7c8555b2466e1476d0e`、文档 HEAD `684b4d3da7898dbab4a9384915f9178ad26cb9db`，保留较早审查的来源，不把这份方案算成第四十一批商品收藏实施。第47批收尾回归尚未计作完成。

本文仅记录源码与已有本地交付证据。没有修改业务代码、运行数据库、调用外部存储或审核、真实发布、构建或部署，也没有新执行测试。已完整阅读 AGENTS 与规定的四份移动治理文件。

## 结论

F09 仍缺一条实际业务链，不是发布成功后少刷新一次列表。已确认的私有生成结果与社区 `creation_projects` 分属两套对象；当前发布页既没有选择该私有成果的参数，也没有把它变成可公开素材的服务端操作。不能把 generation ID 当 creation ID，不能把私有图片地址写进公开封面，也不能为了接通而放宽当前资产归属校验。

第 30、32 批已经修复现有社区保存／发布／撤回操作的恢复与不可变原回执；这些应保留，不另起一套发布协议。F09 完整接通仍需要落实具体选择入口、公开用途和删除联动语义；已授权的确认商品及个人作品／分享列表范围不重复索要基础许可。先不新增没有真实消费者的 HTTP 端点。

第44批补的是下单后原购物车项的同页清理恢复，第45—46批补的是账号保存凭据绑定和原回执恢复，均不构成私有成果公开桥。F13 系统分享也是另一条链：现有 [ShareSheet](C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/apps/mobile/src/shared/ui/ShareSheet.tsx:49) 的复制链接／保存海报等选项仅显示暂不可用，没有真实复制、保存或系统分享执行；不能用弹出面板代替公开授权或发送证据。

## 已证实的实际入口与缺口

| 链路 | 当前实现与准确证据 | 结论 |
| --- | --- | --- |
| 确认创作 | `server/orchestration/agent-app-task-service.ts:61` 校验本人 creative completed 任务及 taskId/taskVersion/identitySha256，再调用确认。`server/storage/postgres/confirmed-design-repository.ts:53` 以原键与完整选择指纹保存 confirmation；`:60` 先检查当前私有源可用。 | 是私有确认凭证，不是公开授权。不能改成确认后自动发布。 |
| 我的创作作品 | `apps/mobile/src/features/profile/useConfirmedWorks.ts:23` 读取 `history({creative:"confirmed"})`；`ProfileConfirmedWorks.tsx:13` 只把任务 id 交给 `onOpen`。`apps/mobile/App.tsx:412` 把它作为 generationId 打开 confirmed-product。 | 可找回私有作品并购买，但不向发布页传递生成版本。 |
| 私有作品商品页 | `apps/mobile/src/features/commerce/ConfirmedProductScreen.tsx:26` 按 generationId 读取原 confirmation；`DesignerPurchaseScreen.tsx:12` 的入口参数及末尾操作只有返回、购物车、地址、订单、加购和购买。 | 没有可在保持现有控件字节不变时直接接入的“发布这份作品”动作。 |
| 社区发布入口 | `apps/mobile/App.tsx:465` 只传 `onBack` 给发布页。`apps/mobile/src/features/publication/PublicationComposer.tsx:26` 的新建只接 title/body，`:27` 的发布只接 community creationId/expectedVersion/kind/title/body。 | 当前列表选择的是社区记录，不是私有 AI 来源。图片／视频上传仍明确未开放。 |
| Typed 写请求 | `apps/mobile/src/shared/content/ownedContentRepository.ts:123` 创建文字草稿；`:134` 发布已有 creation。请求没有 generation、confirmation、设计版本或素材来源字段。 | 仅修改 hook 无法建立强绑定。 |
| 服务端归属 | `server/storage/postgres/content-community-repository.ts:118` 只接受当前本人 creation 对应 `creation_assets.url`；`:176/186` 新草稿只插入 community creation，没有创建私有生成源映射或 asset。当前 `server/` 搜索未找到新的 `creation_assets` 插入业务路径；该表基础定义在 `schema-migrations.ts:1005`。 | 不能复用现 publish 直接公开私有图。这里是代码接线缺口，不是线上数据库实测。 |
| 已有购买解析器 | `server/storage/postgres/designer-purchase-source.ts:40` 明确只解析购买来源、不产生 creation 或公共 URL；`:91` 拒绝无商家来源的本地模板。 | 不能把整段购买资格作为 F09 的公开权利判定。可以沿用其中私有源锁／摘要／版本核对原则，但需独立出版用途契约。 |

## 最小分阶段范围

### 1. 先定一个真正可用的选择入口，再补非可视契约

拟议选择必须携带不可变的 `{generationId, confirmationId, taskId, taskVersion, identitySha256}`，并由服务端取得 asset SHA、storage identity 和对象键；客户端不提交存储 URL、桶名或可信审核结论。

最小入口方案：在现有私有作品商品详情增加一个“用于发布”的动作，进入现有发布编辑页并展示所选版本预览；保留现有标题、说明、提交发布和发布管理结构。另一方案是在现有发布管理中增加“从我的创作选择”入口。二选一即可，不需要同时做两套入口。用户已经授权确认商品、自动私有保存及个人创作／分享作品列表接通，相关页面和导航在该范围内可调整。本夜维持不新增消费者呈现的批次范围，上述方案尚未实施；先明确公开用途审核、来源权利和删除／撤回联动，再依既有授权范围成套实施。超出既有授权的布局或呈现变化才另行具体审阅。

只保存 private 草稿绑定不应创建公共图片、触发公开审核或自动发布。没有该显式选择消费者前，不先加一个闲置 API；也不在所有 confirm 回调中悄悄创建社区草稿来绕开选择。

### 2. 绑定本人某个版本到社区私有草稿

在既有社区草稿服务中增加独立、严格的来源命令分支，保留现有文字草稿契约。实现时再确定是否扩展现有 `POST /api/creations` 的明确 discriminated 输入；不要让现有普通 payload 中任意字段自动获得导入权限。

服务端在事务中核对当前 active owner、原确认及任务版本、设计指纹、私有结果可访问性与保留证据。沿用与 revoke 一致的 `ai-private-result:<generationId>` 锁顺序。以独立关联证据固定该草稿的来源，不读取“最新生成图”替代用户选择。仍返回现有 OwnedContentPublication 可理解的 private/draft 结果。

原键、原来源、原内容必须一起绑定；未知写结果保留原键。新分支需要与第 32 批原请求／原 DTO 回执机制一并设计，不能只给普通 payload 增加几个字段却不纳入重放证明。生成结果删除、换号、过期或版本不匹配时明确拒绝，不能以旧 confirmation 恢复已撤销图片。

### 3. 用户明确提交后，才完成公开用途的素材准备与发布

使用服务端读取、长度／MIME／SHA 校验和完整图片解码，取得与上述来源完全一致的字节。公开用途审核需要明确 policy/purpose 和持久化原审核证据；原设计质量检查或私有结果安全检查不能自动等同公开发布许可。未知审核／存储结果只恢复原命令与原对象，不能泛化重发。

素材就绪后，在最终发布事务重新核对来源、账号和目标版本，再沿用 `publishRequest`、平台内容规则、pending_review/published 与不可变 receipt。审核待定必须保持不可公开读取，不能只靠 APP 没显示它来保护图片。

本阶段涉及新的持久化来源／素材状态及显式安装方案，不修改历史 migration 的 checksum，也不自动安装生产扩展。不是一处 hook 修复，不能把它压成没有失败恢复的单次复制加 PATCH。

## 公开资产与撤回的必要边界

- 原私有桶、对象 ACL、私有读接口和签名凭据不变。公开链接不能转发原私有 URL、读令牌或内部对象键。
- 建议将“公开副本”仍保存在受控存储，通过独立的公开读取门禁取得字节或短期授权：每次核对对应 creation 的 published + public + active、素材绑定／摘要与账号有效性。这样 pending、rejected、deleted、hidden 均可阻止新读取。具体是否使用代理字节或短期 URL，需结合现有存储与 CDN 策略确定。
- 不能直接复用商家商品上传器。`server/orchestration/product-asset-service.ts:10` 要求商家权限；`server/engines/product-asset-storage.ts:29` 使用一年 public immutable 缓存并返回直链，没有社区撤回门禁。它不是可撤回的私有 AI 转公开适配器。
- 撤回事务先关闭公开读取和 feed 可见性，再异步清理副本；清理失败不得重新开放。已公开传播／用户已下载的内容无法靠撤回收回，不把 CDN 清理或物理删除承诺成“所有副本立即消失”。
- 需要明确“删除原私有作品”对已公开副本的影响：推荐默认同时关闭该来源关联的公开读取，但这是应向用户说明的业务语义，不能从现有 purchase 删除规则自行推导。发布与 revoke 竞争必须在最终提交点再次核对。

## 之后实施时的最小验收

使用真实 typed client／HTTP／隔离 PostgreSQL 和合成存储、审核边界，分别验证：

1. 本人精确确认版本能建 private 草稿；文字草稿兼容；本地模板不因没有商家而被错误拒绝；他人／撤销／过期／篡改版本或摘要拒绝。
2. 保存与 GET 均不公开、不自动审核、不重新生成；原键丢回执恢复仍指向原版本，变来源／变内容冲突。
3. 字节、完整解码、原用途审核、对象写回与最终发布证据一致；pending/rejected/unknown 不进入 feed 或公开资产读取。
4. 并发发布／撤销／删除／账号停用阻止迟到结果重新开放；原 receipt 保留，权威 GET 返回当前状态，不把两者混用。
5. 发布后 feed、个人页和公开资产读取相符；撤回／治理隐藏关闭新读取；副本清理失败仍关闭。所有网络未知结果不换键或无证据重发。

这只是预定验收清单，本次没有执行或声称通过。手机实际效果、发布存储／审核服务配置、真实发布样本及匹配源码的获准安装版本验收仍需各自匹配证据；确需新安装包时再单独取得该次构建批准。

## F12 publishing-before-first-PUT 的既有结论

这是另一条“本人照片私有可用”的状态机，不是社区公开发布。`server/orchestration/try-on-person-media-service.ts:58` 已把审核记录 CAS 为 publishing，`:62` 才开始写 approved 私有对象；进程在两者之间退出会留下尚未写出的 publishing。`:96` 的恢复只读同对象，不重发 PUT。`server/context/try-on-person-media.ts:46` 明确所有写入为 private/conditional。

missing 不能区分“从未发出”与“旧请求在途尚未到达”。S3/OSS 的条件写仅防覆盖，不证明原请求未发送。新增 pending→started 日志也仍留下 started 提交到网络发出之间的间隙；不得把这当成完整解决方案。第 29 批修 reviewing 的原审核 journal 恢复；第 31 批修完整解码；第 37 批已提交修复 journal SQL 已提交但回执丢失（`889592bc682fb6916ba95de9a94e1bb534f4cc9b`）；三者均不授权重放 publishing PUT。

既有精确对象已存在的丢回执恢复由 `tests/integration/person-photo-review-recovery-postgres.test.ts:191` 覆盖，明确仅一次 PUT。撤销清理在 `server/storage/postgres/try-on-person-media-repository.ts:115` 持续复查 absence，以处理迟到旧 PUT，授权在此期间保持关闭。

相关本地实施证据见[第29批](implementation-phase29.md)、[第31批](implementation-phase31.md)和[第37批](implementation-phase37.md)。本次不重复运行其 PG 用例、不新增 schema、不改变 PUT 恢复政策。精确区分 provider NoSuchKey 与权限／超时／ACL 错误可以成为后续诊断前置，但单独加一个错误枚举不会关闭该间隙，也不应作为 F12 已完成的依据。

## 待用户审阅的具体事项，不重新索要已有资料

需具体明确所采用的入口与删除私有原作对公开副本的联动语义；已有确认商品／个人作品和分享列表基础授权继续有效，不重新索要。实际公开发布样本／环境授权和独立构建批准留到需要执行时；本次不询问正在休息的用户，不要求其重发已有账号、截图或配置，也不读取商户／存储秘密。
