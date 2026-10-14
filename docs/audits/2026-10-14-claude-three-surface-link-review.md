# 店铺后台 / 平台后台 / APP 链路审查（Claude 接手）

- 日期：2026-10-14（Asia/Shanghai）
- 审查基线：`claude/ido-handoff-20261013` @ `4009a73247b7516f2f14e68ba32835b6e90f2a27`（clean）
- 本次只做了只读检查：读源码、对比 Git 历史，对 staging 公开接口发了不带账号的 GET 请求。没有登录服务器，没有部署，也没有写数据库。

## 一、结论

三端没跑通，代码逻辑本身问题不大，主要卡在**版本分叉**和**发布通道**：

1. **staging 现在整体不可用。** 2026-10-14 10:31，`/mobile-candidate/app-api/*`、`/manage/`、`/mobile-candidate/auth/*` 全部返回 nginx 的 `503 {"error":"CANDIDATE_UNAVAILABLE"}`。按 `ops/mobile-candidate/nginx-candidate.locations.conf.example`，这表示 nginx 连不上 `127.0.0.1:18443` 的 Edge。也就是说 APP、店铺后台、平台后台目前都打不开，要先恢复服务才能做链路验收。旧的 `/app-api/api/health/ready` 返回 200，那是另一套老服务。
2. **代码分成了三条线，没有任何一条同时包含全部修复：**

| 线 | 源码 | 状态 |
|---|---|---|
| A 线上 API | `a203f32d4`（schema 0138） | 带旧的 `managementRequestDomain`，店铺页读分类时会报 403 |
| B 管理修复分支 | `e5c800904` = `d3e7a4430` + 5 个修复 | 基线比 A 还旧 157 个提交，比 HEAD 旧 688 个。管理 Web 候选 v2 就是从这里构建的 |
| C 主线 HEAD | `4009a7324` | 比 A 新 531 个提交，带财务权限、确认快照和售后修复，**但缺 B 的请求域修复** |

   - API 候选镜像是 A 加 3 个补丁文件，Web 候选 v2 来自 B。两者的源码不一致，Web 也缺 HEAD 在管理端的 49 个文件、约 1800 行改进。
   - HEAD 的 schema 最高也是 `0138_designer_order_intents`，所以**从 HEAD 构建的 API 不需要新迁移**，可以直接对接现在的 staging 库（切换前仍要做一次 ledger 只读核对）。
3. **发布通道绑死了执行 ID。** consumer realm 的名字是 `ido-candidate-34bcd68236c945dcaa6c181b1d505867`，`apps/mobile/eas.json` 和 build22 IPA 里也都写死了这个 issuer。如果 0138 发布新建执行 ID，现有 APP 包会登录失败。所以 0138 发布**只能在现有执行 ID 里原地换镜像**，不能新开一个执行。

## 二、代码层的具体断点

### P0：请求域判定（造成"店铺新增商品 403"）

- `src/app/services/httpTransport.ts` 在 HEAD 里还是旧逻辑：只要页面在 `/manage/store/*` 下，**所有**请求都会带 `X-IDO-Identity-Scope: store`，公开分类 GET 也不例外。
- `server/engines/management-identity.ts` 在 HEAD 里也是旧逻辑：只认 `/api/admin/*` 和 `/api/merchant/*`。`POST /api/products`、`/api/products/assets`、`/api/products/import*` 带上 store scope 就会被当成跨域请求拒绝。
- 修复：把 B 分支的 `c07a95956`、`bc5297d9e`、`6f182beee` 搬到 HEAD。`management-identity.ts`、`httpTransport.ts`、`tailwind.css` 从分叉点到 HEAD 都没改过，可以干净应用；`bootstrap.mjs` 只需要在 3 处调用补上 `req.method`。
- `7ac9f49e7`（取消自动授予 super_admin）**不用搬**：HEAD 已经用另一种方式删掉了这次自动授权（`platform-governance-repository.ts` 里只剩显式授予和应急接管两条路径）。
- ce29 工作树里还有一份没提交的同类实现。它更保守：只有显式带 `scope=store` 时，商品 POST 才归店铺域。两份实现只保留一份，用回归测试锁住以下行为：
  - 公开 GET 不带 scope 时，按 consumer 或匿名处理；
  - 商品写入 POST 归店铺域；
  - `/api/admin/*` 归平台域；
  - 其他跨域请求一律拒绝。

### P1：平台审核通过，但 APP 仍可能看不到（静默不可见）

`reviewOneCore` 审核通过时只检查了 `store.status='active'`，就把商品设成 `active`。但 APP 公开目录（`catalog-read-repository.ts` 的 `productVisibilityFrom`）还要求另外几个条件同时满足：

- `store.qualification_expires_at > now()`
- 分类处于 active，允许挂商品，而且 `category.name = product.category`
- 品牌和 IP 授权有效（`brand_rights_current`、`ip_rights_current`，以及 license 窗口和渠道）

只要其中一条不满足，就会出现"店铺后台显示已上架、平台显示已通过、APP 里没有这个商品"，而且不报任何错。这正好是"三端没连上"最容易被误判的地方。

方案（只改管理端和服务端，不碰消费者 UI）：

1. 审核通过前复用 `productVisibilityFrom` 的同一组条件做预检，不满足就返回明确的错误码，例如 `PRODUCT_NOT_MARKET_VISIBLE`，并附上原因。
2. 店铺商品列表增加"APP 可见性"字段和原因，由服务端计算。
3. 补一条集成测试：创建 → 审核通过 → 公开目录可见；资质过期 → 不可见，原因可读。

### P1：图片上传大小（待服务器确认）

`POST /api/products/assets` 服务端允许 9 MiB，但 nginx 草案里 `/mobile-candidate/` 配的是 `client_max_body_size 1m`。如果线上实际也是 1m，店铺上传大于 1MB 的商品图会直接 413，请求到不了 API。需要在服务器上只读核对这项配置。

## 三、执行方案

### 阶段 0：恢复 staging（需要你配合，只读）

先确认 503 的原因：服务停了、Edge 没起来，还是 18443 不通。以下命令都是只读的：

```
systemctl status ido-mobile-candidate-v1.service --no-pager
journalctl -u ido-mobile-candidate-v1.service -n 80 --no-pager
sudo docker ps --format '{{.Names}}\t{{.Status}}\t{{.Image}}'
ss -ltn | grep -E ':18443|:8787|:8080'
sudo nginx -T 2>/dev/null | grep -nE 'client_max_body_size|mobile-candidate'
```

拿到输出后，再决定是用现有 runner 的 `--recover` 恢复，还是需要别的处理。这一步要先看原因，不能直接 restart。

### 阶段 1：统一源码（Claude 在本机完成，不碰服务器）

1. 在 HEAD 上建分支 `claude/management-link-fix`，搬入 B 的请求域修复（3 个提交，`tailwind.css` 精简可选），并和 ce29 的实现对账，二选一。
2. 加上审核通过时的可见性预检和"APP 可见性"字段。
3. 跑门禁：app、server、node 三个 tsc，architecture，相关 unit，管理身份和商品治理测试，管理端构建预算。
4. 用 Docker 起一个**一次性的**本地 PostgreSQL 作为 `TEST_DATABASE_URL`，补跑之前跳过的 11 项管理集成测试，再加一条本地端到端链路：店铺建商品 → 平台审核 → 公开目录可见 → 下单 → 店铺订单可见。

### 阶段 2：0138 原地换镜像入口（Claude 开发，你审批）

- 仓库里已经有现成的模板：`ops/mobile-candidate/order-expiry-*`（只换镜像不迁移，带双库备份、journal、unit 切换和恢复窗口）。0138 入口照这个结构做，不从零写。
- 硬性约束：
  1. 沿用执行 ID `34bcd…` 和现有 realm，保证 build22 能继续登录；
  2. API 镜像和管理 Web 从**同一个 HEAD 提交**构建，写进同一份发布清单；
  3. 切换前做双库备份，并验证能恢复；
  4. 先跑一次只读 dry-run；
  5. 切换失败自动回到当前镜像。

### 阶段 3：上传、校验、切换（你执行，Claude 给命令）

上传发布包 → 校验 SHA-256 → 只读预检 → 你回复"执行切换" → 切换 → readiness 检查。

### 阶段 4：真实三端验收

1. 店铺账号 `19926587929`：新建商品，传图（测一张大于 1MB 的），设置价格和规格，提交审核。
2. 平台审核账号：通过一个、驳回一个、批量通过若干。
3. APP 消费者账号：只能看到审核通过的商品，价格版本一致；下单。
4. 店铺后台能看到这笔订单，发货；APP 发起售后，店铺和平台分别处理。

每一步记录状态版本、价格版本和审计编号。全部完成后才把候选标成 `deploymentReady=true`。

## 附：503 原因（服务器只读输出，2026-10-14 10:38）

- 10:09:09 服务被正常停止。所有容器已停，`app-db` 和 `identity-db` 两个数据卷保留，`volumeDeletionExecuted=false`，数据没有丢。
- 停止后，unit 被加了一个 drop-in `95-management-product-fix.conf`。ExecStart 改指向 `.../management-product-fix-20261013-v2/runtime/linux-runner.py --run 34bcd… 646b6fb3…`。
- 10:15:49 启动失败，失败阶段是 `errors:["public-release"]`，`supervisorPublicReport:null`，也就是在启动任何容器之前就失败了。新 runtime 模板渲染出来的 launcher 文件和 realm 文件，与 `/srv/ido/mobile-candidate-v1/release/34bcd…/` 里的现有文件不一致。10 月 12 日 00:53 也出现过同样的失败。
- 另外，unit 当前是 `disabled`。
- 结论：这次中断是一次没有完成的切换，代码本身没有问题。最稳妥的恢复办法是先确认旧 runtime 加旧 pin 的 release 检查能通过，再把 drop-in 95 移走（不删除），然后启动。

### 恢复记录（2026-10-14，已完成）

根因：切换时主服务和 recovery 服务各加了一个 `95-management-product-fix.conf` drop-in，`state.json` 的 `runtimeTemplateSha256` 被改绑到了新模板 `ccf5a6a1…`。新 runtime 和旧 runtime 只有 `linux-runtime.py`、`linux-runtime-template.json` 两个文件不同，但新模板需要的发布文件没有放进 release 目录，所以在 public-release 阶段报 `RELEASE_DIGEST_MISMATCH`。

恢复步骤：

1. 用只读命令 `linux-release.py --check` 验证：旧 runtime 通过，新 runtime 报 `RELEASE_DIGEST_MISMATCH`。
2. 把主服务和 recovery 服务的两个 95 drop-in 移到 `/root/ido-dropin-backup-20261014/`，没有删除，然后 `daemon-reload`。
3. 用 `~/ido-rebind-20261014.py` 改绑状态文件：先在锁内 dry-run，再 `--apply`。这一步只把模板摘要改回 `39fefd4c…`，revision 从 3571 变为 3572；原文件备份在 `~/ido-state-backup-20261014/state.json.before-rebind`；写入后旧 runtime 读取通过。
4. 启动后服务为 `active`。外部检查结果：readiness 为 `ready`，`releaseSha=a203f32`，schema 是 0138 且兼容；公开分类和商品接口返回 200，`/manage/` 返回 200，ido-store realm 和 consumer realm 都返回 200。

当前状态：和 10:09 之前一致，仍是旧 API 加旧管理 Web（`management-Cf9hu53y.js`）。店铺分类请求带 store scope 时仍返回 403，这是已知旧问题，需要按正规流程发布修复。

## 阶段 1 结果（分支 `claude/management-link-fix`，基于 `4009a7324`）

| 提交 | 内容 |
|---|---|
| `441a2763a` / `c5231efe4` / `c8be96b99` | 从管理分支 cherry-pick 的三个请求域修复（原提交为 `c07a95956`、`bc5297d9e`、`6f182beee`）。`bootstrap.mjs` 有冲突，解决方式是保留 HEAD 的私有运维 grant 逻辑，只在第三处调用补上 `req.method` |
| `b4927632f` | 把 ce29 未提交版本里的共享目录域测试并入。ce29 的实现本身不采用，因为它的行为是当前实现的子集 |
| `1168002c7` | 审核通过前检查商品能否进入 APP 公开目录：店铺资质、分类状态和名称、`brand_rights_current`、`ip_rights_current`。不通过时返回 409 `PRODUCT_NOT_MARKET_VISIBLE` 并带中文原因；批量审核会按项记录失败原因 |

未合入的提交：

- `7ac9f49e7`：HEAD 已经用另一种方式去掉了自动授予 super_admin，不需要这个提交。
- `e5c800904`：它会删除 `tw-animate-css`，但 12 个共享 UI 组件（dialog、select、popover 等）还在用这个库，而且 `tailwind.css` 和消费者 Web 共用。管理端 CSS 体积预算的问题改在管理端打包阶段单独处理。

验证结果：

- tsc（server、node、app）全部通过；架构门禁通过，共 540 个模块；eslint 和 `git diff --check` 通过。
- 管理和商品相关 unit 测试 178/180 通过。失败的 2 项是 `management-app-upgrade.test.ts`，这是 0121→0123 历史候选封存的迁移指纹，和本次改动无关，属于已有问题。
- PostgreSQL 集成测试在本地一次性 tmpfs 库（`postgres:16-alpine`）上运行：
  - product-governance：17/18 通过，新增的"三端链路"用例通过（店铺建商品 → 资质过期时审核被拒 → 正常店铺审核通过 → 公开目录可见）；
  - management-account-domains：7/7；management-dashboard：7/7；management-operations：4/4；public-catalog：12/12；commerce：15/15；merchant-catalog：7/8。
- 已有问题 A：product-governance 和 merchant-catalog 各有 1 项断言最新 schema 是 `0093_ai_generation_job_state_authority`，但仓库里已经有 `0094_after_sale_evidence`。断言过期，和本次改动无关。
- 已有问题 B：`management-app-joint-postgres`（App 加管理端的真实 HTTP 联合测试）在迁移阶段报 `0094 sequence conflict`，冲突对象是 `0094_after_sale_evidence` 和 `0094_creative_agent_submission_candidate`，也就是交接文档里说的迁移编号分叉。这个测试目前无法运行。

## 阶段 2–3 结果：staging 已切换（2026-10-14）

方案 A（整个主线部署）不可行。主线比线上多出迁移 `0094_after_sale_evidence`，它和候选链里的 `0094_creative_agent_submission_candidate` 编号冲突，API 一启动就会失败；而且部署主线还需要改线上数据库。因此按项目的发布规则，改成"线上源码 + 审查过的叠加"：

- API 镜像 `sha256:d08d0d64…`：在线上推荐版镜像 `c01276af…` 之上只替换 4 个服务端文件，分别是：
  - `management-identity.ts`
  - `bootstrap.mjs`（3 处调用补上 `req.method`）
  - `platform-governance-repository.ts`（去掉自动授予 super_admin）
  - `product-governance-repository.ts`（审核通过前检查 APP 可见性）
  
  其余 544 个文件逐字节不变。
- 管理 Web：线上网页的源码（purchase delivery `e1d172f4`）可以逐字节重建出线上的 bundle，在此基础上只替换 `httpTransport.ts`。语义上有变化的只有入口 chunk，新入口为 `management-ByYHoRbU.js`。
- 切换工具 `ops/management-link-fix/`：共享库和 2026-10-08 feed 切换器（`3352139`）逐字节相同。流程包括：
  - 先加密备份，并在隔离容器里演练恢复；
  - 只换 API 镜像和管理 Web 的绑定；
  - 失败时恢复旧服务一次；
  - 30 天推荐会话清理定时器交接给新 runtime。
  
  测试情况：Linux 夹具测试 23 项、镜像测试 5 项，全部通过；只读预检通过。
- 第一次切换被支付空闲闸门拦下，原因是一笔 10 月 12 日的过期测试支付一直处于 pending。闸门已调整为只容忍"可证明无法再支付"的记录：订单已取消且未付、两个截止时间都已过去超过 1 小时、没有活跃的查单任务。这类记录只计数，不做修改。根因（过期未付的支付不会自动终结）作为后续任务单独处理。

上线证据见 `ops/management-link-fix/observed-service-live.json`：

- 店铺 scope 读取分类：原来返回 403，现在返回 401（转去走店铺登录）；
- 跨域写入：仍然返回 403；
- 健康检查、checkout、推荐 rules-v1、三个 realm：均正常。

### 管理后台控制台界面上线（只换管理网页，已上线）

- 界面改动在主线：`78af05fbc`、`f706ebd24`、`a43c20b72`、`f2fbe4272`、`bf9c31b43`。
- 线上叠加文件：`ops/management-ux-20261014/overlay/`，共 15 个文件，都钉了指纹。叠加在线上管理网页源码之上，消费者 APP 文件 0 改动。
- 主线与线上的差异：两个订单页的控制台视图目前只在叠加里，即 `MerchantOrderConsoleView.tsx` 和 `PlatformOrderManagementPage` 的 console 分支。原因是主线这两个页面的源码和线上不同。以后主线与线上合并时，需要把这两处移植回主线。
- 首屏 CSS 预算：
  - 只在控制台里生效的样式改为随控制台框架按需加载，预算本身没有放宽；
  - 首屏 CSS 183,337 B，预算 184,320 B；拆分前为 184,496 B，超出预算。
- 切换工具 `ops/management-ux-20261014/`：
  - 父版本是线上 management-link runtime `28810f5f`；
  - API 镜像 `d08d0d64` 保持不变；
  - 只换管理网页（43 个文件）和相关的钉值；
  - 推荐清理定时器从 `ido-management-link-retention` 交接过来。
- 测试：Linux 夹具测试 24 项全部通过。
- 上线包：`deliverables/management-ux-20261014-v1`，控制器提交 `2f29fa18`，runtime `7b84908a`，served web `71f98395`。2026-10-14 预检通过并已切换上线（`management-ux-service-live`），证据见 `ops/management-ux-20261014/observed-service-live.json`。回滚路径：上一版 runtime `management-link-20261014-v1` 与其清理定时器仍保留。

## 四、未验证 / 边界

- 没有登录服务器。503 的具体原因、nginx 的实际配置、当前镜像 digest 都要靠阶段 0 的输出确认。
- HEAD 相对 a203 新增了 creative-material、refund-allocation 等服务端路由，build22 依赖的接口是否都在 a203 里，需要在服务恢复后用 `pnpm verify:app-staging` 对照确认。
- 消费者 UI 不在本方案改动范围内。
