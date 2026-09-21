# 0138 数据库权威回读

日期：2026-09-21。主线位置：子进程退出回收之后，真实宿主证据和全链组合验收之前。

`maintenance-readback.ts` 增加只读恢复判断。调用方须先持有维护锁、确认迁移子进程退出，再连接已核验的维护数据库。事务先设置 read only、5 秒锁等待限制和 10 秒语句限制，取得与迁移相同的事务级 advisory lock，才读取数据库身份与账本。仍有迁移事务未结束时不会抢先把旧账本判为最终结果；锁超时直接失败。

数据库身份摘要采用固定格式标识、PostgreSQL system_identifier、数据库 OID 和名称的 JSON 数组计算 SHA-256。调用方应在停写及备份计划冻结时记录该身份，恢复时只接受预先固定的摘要；缺少 pg_control_system 查询权限就失败，不自动授权或退回仅凭数据库名匹配。它不替代端点、容器、卷和密封凭据的宿主绑定，不能单独区分复制自相同物理集群的副本。

回读结果：

- source：精确匹配现有 123 条账本及每条校验和，版本 0123。
- target：精确匹配目标 127 条账本及每条校验和，版本 0138。
- unknown：两套账本均不匹配，禁止据此启动任何版本服务。

所有结果均为 admissionOpened=false。不执行迁移、不恢复备份、不改日志、不启动服务；source 也不等于已完成业务恢复。账本匹配不能证明实体表未被其他操作篡改或应用功能验收通过。

真实 PostgreSQL 集成 5 项通过：只读事务识别旧版本且账本不变；同集群不同数据库或身份不符被拒绝；另一个连接持迁移锁时回读超时拒绝，释放后恢复；实际提交迁移后人为丢失返回值仍能读取 target，重复回读不改账本；篡改校验和后返回 unknown。严格 TypeScript、ESLint 和 Git diff 检查通过。

执行：向 `DESIGNER_TEST_DATABASE_URL` 提供测试文件限定的本地合成数据库地址，再运行 `node node_modules/vitest/vitest.mjs run tests/integration/designer-maintenance-readback-postgres.test.ts`。本轮使用临时 PostgreSQL 容器，只发布回环端口 56437、数据写入 tmpfs；容器及测试数据库已清理。未连接线上或读取真实凭据。

宿主接入仍未完成。旧 session-review-health 的 verify_all_stopped 同时要求原运行时容器/网络清空；不能直接拿“某个服务 inactive”当成停写证明。0138 流程需区分已停业务写入者与精确核验的维护数据库实例，绑定停写边界后的新备份及恢复校验，再把本模块接入 supervisor 的 reconcile。当前尚未跑通真实宿主、管道、TypeScript 迁移、数据库回读全链组合，也未执行线上升级。

阶段基线 `8145ac5b6`，检查点 `checkpoint/designer-database-readback-before-20260921`。源码回退用审查后的 revert，不能代替数据库或服务器恢复。
