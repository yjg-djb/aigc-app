# 本轮数据库权限和管理查询部署

前置条件是已在停写窗口备份并验证可恢复，已核对目标数据库、数据库所有者和各服务的实际连接账号。此目录的追加安装要在原五份脚本顺序完成后按获准范围执行。所有脚本仅在发布维护会话中使用。保留前后 ACL、进程身份和读回回执。正式环境使用运行工单指定的凭据。

## 消费端草稿和评价

先安装同目录的 install-web-consumer-identity.sql 及 install-web-read-paths.sql，再用 psql 传入 expected_db、web_role 执行 install-web-drafts-reviews.sql。消费服务设 WEB_CONSUMER_IDENTITY_SYNC=restricted-v1。安装程序固定普通账号自有草稿、成交评价和可关联商品的检查。每笔变更在单一事务里核对用户、原单与幂等键。

## 商家和平台

1. 建立单库普通登录供管理读服务使用，禁止角色成员关系、库和模式创建权及业务原表直接读写。在 psql 传入 expected_db、management_role、web_role 执行 install-management-book-reads.sql。平台评价审核沿用既有验证函数，商家视图按已登记店铺筛选。数据库付款和结算写入另由支付进程处理。
2. 将报表进程单独运行 server/management-book.mjs。它读取 MANAGEMENT_READ_DATABASE、MANAGEMENT_READ_DB_ROLE、MANAGEMENT_READ_DATABASE_URL_FILE 和 MANAGEMENT_READ_SOCKET，以及原店铺、平台各自已登记的 OIDC issuer、audience、client 与 JWKS。连接文件 0400，单独管理进程拥有。设置 socket 父目录所有者为管理进程、组为获准转发的 Web 服务组，模式 2750。Linux 继承组后 socket 为管理用户:Web组、0660。普通 Web 只传 MANAGEMENT_READ_SOCKET。
3. 用两个店铺的账号验证合单履约，一店应只见本店商品。原平台账号持 AAL2，按现有订单、财务、内容审核权限分别查订单、导出对账或审批待审评价；回读两条导出审计及评价单条幂等审计。注销管理进程后普通 Web 对这些入口明确返回 503。先恢复到管理进程在线、正常账号返回正确结果，再放回流量。
4. 在 psql 传入 expected_db、payment_role 执行 install-finance-materialization.sql。仅支付进程定时调用无参数的 ido_finance_runtime.materialize_completed_sales()，每次至多核对 500 条已完成履约，返回新增销售和佣金的流水行数。重复处理返回 0。商家查询若发现已完成履约尚未入账会返回 503，待支付进程处理后恢复。
5. 停止接收相关流量并排空管理服务后，执行 rollback-management-book-reads.sql。财务处理停止后单独执行 rollback-finance-materialization.sql。两者在事务内删除已核对版本的固定服务对象，保留已产生的订单、审计、账务流水和旧的正式 OOS 记录。脚本拒绝不匹配的数据库、部署标记或未识别的依赖。

## 公开商城

使用维护连接执行 node scripts/public-catalog-runtime-schema.mjs install --database 库名 --web-role 普通Web角色。运行账号只读公开投影。商品采用当前分类、商家资质、品牌及授权渠道和有效期；原始授权材料仅在数据库内核对。匿名及普通账号访问相同的公开商品、品类和市场页面。停流后可用同一入口的 rollback 撤去本轮投影，保留商品目录、权利记录和真实账户偏好。

## 设计与素材的启动检查

install-agent-readiness-metadata.sql 接受 expected_db、runtime_role，只读取设计生成、素材和输出审核等版本与摘要、发布账本以及原有价格合同。原资源工厂还会确认独立注销进程活跃、展示清理函数摘要正确并对 Web 禁用。实际接单、设计生成、素材上传、IP 素材读与各类跨用户清理有各自的读写需要；运行设计与素材进程时应对这些服务的受理结果和授权另行验收。元数据通过不足以认定 AI 工作进程就绪。

