# 深圳管理端受限数据库变更与回滚

本目录对应本地审查基线 `d5256a4ce`，含 `3adb603b0`。脚本尚未在线执行。它们由数据库维护人员单独执行，服务启动时不自动安装。线上数据库、服务版本和回退时间点须在变更窗口重新确认。Git 检查点 `checkpoint/management-preflight-d5256a4ce` 仅用于比对源码。

## 变更范围

| 调用方 | 新增对象及边界 |
| --- | --- |
| 受限运营服务 | `ido_catalog_review_v2` 提供商品审核所需的配送、店铺资质、模板、变体、制造能力和品牌授权字段。查询仍校验 `platform.catalog.read`。 |
| 店铺资质及作品审核 | `review_manufacturing` 只供 `platform.merchant.read` 查询。原 `review_store` 保留 `qualification_update` 的 `platform.merchant.govern` 校验。现有店铺审核员同时具备审核和治理权限。作品视图沿用非草稿及角色过滤，只增加审核备注、内容类型、关联商品和审核时间。 |
| 分类及众筹 | 新版分类保存函数沿用原版本校验、幂等锁和审计，增加制造要求。原待审队列不变。新队列区分进行中、历史和全部。下架只允许有管理权限的账号操作进行中或待定价活动，校验旧版本并写入事件。预约、订单和支付逻辑不变。 |
| 受限订单服务 | 订单列表只能读取工艺及价格摘要。确认图经独立内部通道逐项校验平台身份、双重验证、订单权限及履约关系。文件校验及二次授权通过后才向客户端传输。店铺端仍沿用原店铺及已付款限制。 |

安装只新增对象，不改业务表结构、存量数据、原函数、角色成员关系、行级安全策略或原表授权。两个运行账号不承担对象所有者职责。若现网角色、对象版本或字段不一致，停止并核对，不给运行账号补授业务表权限。

## 发布前检查

1. 取得本次线上变更确认。登记深圳生产库名、两个运行角色、维护账号、受限服务与 API 版本、静态资源清单及校验值。核对待推送分支与远端的完整差异，避免带入未审核的历史提交。
2. 核对已安装的 `ops/consumer-permissions-20261207/install.sql` 与 `ops/consumer-web-runtime-20261206/install-management-book-reads.sql` 相关对象定义。确认原有角色授权、默认授权、AAL2、RLS、对象所有者、制造要求列、设计交付表和众筹事件表符合预期。脚本要求新版对象名尚未占用。
3. 使用受控连接配置，在受限备份目录做数据库全量备份和角色授权记录。留存原管理读取服务、API、Web 和入口配置。核验备份摘要，在隔离恢复库实际恢复并执行安装、回退和复装。全程不得把备份、密码、连接串或用户数据放入仓库。在独立维护会话执行，禁止把下列变量指向测试或其他环境。

```sh
set -eu
umask 077
# 变量由授权维护人员在发布窗口设置，服务名引用本地受保护的连接配置。
pg_dump --dbname="service=$DB_SERVICE" --format=custom --file="$BACKUP_DIR/business.dump"
pg_restore --list "$BACKUP_DIR/business.dump" > "$BACKUP_DIR/business.list"
pg_dumpall --dbname="service=$DB_SERVICE" --globals-only --no-role-passwords --file="$BACKUP_DIR/globals.sql"
sha256sum "$BACKUP_DIR/business.dump" "$BACKUP_DIR/globals.sql" > "$BACKUP_DIR/sha256.txt"
sha256sum -c "$BACKUP_DIR/sha256.txt"
```

## 安装和验收

先在恢复库验证。正式窗口按数据库、管理读取服务、API、Web 的顺序发布。每一步成功再继续，以下命令从仓库根目录执行。任一命令非零退出即停。脚本使用单事务、3 秒锁等待和 30 秒语句超时，重复安装将拒绝覆盖。

```sh
psql -X --dbname="service=$DB_SERVICE" -v ON_ERROR_STOP=1 -v expected_db="$DB_NAME" \
  -v operations_role="$OPS_ROLE" -v management_role="$BOOK_ROLE" \
  -f ops/management-review-d5256a4ce/install.sql
```

- 用受限角色验证无身份、错误角色、过期授权、低认证级别均不能读确认图或写治理记录。核实原表无新增直接授权。
- 检查登录及三页签、店铺能力、商品审核三档计价和试算、作品驳回及撤回筛选、平台订单金额与确认图。私有图须带 `private, no-store`。核对旧版客户端报价，试算前后实收金额一致。
- 只在恢复库用模拟记录做分类修改、私聊隔离、众筹下架、旧版本重放等有写入的测试。线上验收只使用已授权账号和只读样本，不操作真实订单、众筹或外发消息。

## 回退步骤

1. 发生越权、报价不一致、私有文件可被缓存、关键页面不可用或错误率异常时，立即停止放量并暂停新版写操作。保留请求时间、脱敏错误和版本证据。
2. 恢复发布前的 Web、API、管理读取服务和对应配置。等新版事务和连接退出，先确认旧版可使用原对象。若安装事务尚未提交，断开失败会话或执行 `ROLLBACK`，无需执行下列脚本。
3. 只在已安装本补丁且确认对象未被后续版本替换时执行回退。脚本核对库名及补丁标记，按依赖顺序移除新增对象。出现其他依赖时整笔回滚，禁止强制级联。

```sh
psql -X --dbname="service=$DB_SERVICE" -v ON_ERROR_STOP=1 -v expected_db="$DB_NAME" \
  -f ops/management-review-d5256a4ce/rollback.sql
```

4. 核对原账号权限、旧审核列表、订单、已保存的分类、众筹与对应事件。脚本保留已完成的业务写入及审计。需要纠正业务数据时另行逐笔审批，禁止直接覆盖整库、恢复旧余额或删除审计。若需灾备恢复，先在独立实例恢复和比对增量，另行审批切换。

## 本地演练

使用 Node 24，在仓库外的独立临时目录安装 `@electric-sql/pglite@0.3.14` 后，从该目录运行 `node <仓库绝对路径>/ops/management-review-d5256a4ce/lab.mjs`。演练只创建内存 PostgreSQL，读取仓库的原权限函数、视图及众筹表定义，其他表使用最小模拟结构。覆盖错误库名、重复安装、角色隔离、实际商品审核和作品查询、分类幂等、下架审计、确认图绑定、回滚依赖保护与复装。线上角色配置、真实数据分布和并发负载仍需在发布前单独验证。
