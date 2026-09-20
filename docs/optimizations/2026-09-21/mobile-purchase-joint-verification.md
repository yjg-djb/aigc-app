# 手机定制购买与统一 API 联测

本次把手机实际使用的 `createMobileApiClient`、购买客户端和订单客户端接到 `bootstrap.startServer` 启动的统一 0138 API，再连接隔离 PostgreSQL。不是只模拟手机请求函数，也不是绕开统一 API 单独挂订单路由。

## 已验证

新生成并确认一份没有预先准备生产副本的设计，经手机客户端读取购买上下文、规格和权威报价，读取地址、登记待提交订单。此时数据库没有订单、没有该设计的副本作业，库存未扣。

重新创建手机客户端，从服务器历史找回原编号，读取原订单的商品、数量、价格和地址，显式携带复核摘要提交。请求实际到达服务器并完成订单后，测试丢弃成功响应，模拟用户看到网络失败；客户端没有自动重发提交，而是通过 GET 查回已完成订单。最终仅一笔订单、一份订单设计快照，库存从5变3；原编号的 commit 请求只有一次。订单仍未付款，未调用支付。

同时修正只读资源探测测试中落后于实际 runtime 接口的夹具，补上会明确报错的商家路由工厂，并断言探测没有调用它；没有修改业务源码或放宽类型要求。

## 证据与边界

- 新 PostgreSQL 联测1项通过，184项因定向筛选跳过，不计为本次通过。
- 只读资源探测7项通过；两个变更文件 ESLint 和联合依赖严格 TypeScript 检查通过，`skipLibCheck=false`。
- 使用忽略目录的独立类型配置，包含 DOM/Node/Vite 类型及既有 xml-builder 路径映射。旧的广域临时 tests 配置仍有范围不匹配问题；不宣称全仓类型检查通过。
- 临时数据库删除后核对无残留，按唯一容器ID、名称、标签和仅tmpfs挂载清理容器。
- 实际执行了手机网络层、响应解码器、HTTP、JWT验证、数据库事务及订单逻辑；JWKS、身份令牌发行和私有存储仍为合成夹具。
- 没有真实设备 UI、外部 OIDC、真实店铺登录/付款订单、云存储、线上部署或安装包构建。客户端重建只验证协议恢复，不代替真机进程终止验收。

## 重跑入口

测试文件为 `tests/integration/designer-purchase-source-postgres.test.ts`，用例名称以 `runs actual mobile purchase clients` 开头。该套件只接受 `DESIGNER_TEST_DATABASE_URL=postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app`；必须显式准备独立临时 PostgreSQL，不能把缺少变量后跳过当作通过。用既有本地 `.tmp/custom-purchase/vitest.config.ts` 定向运行；环境文件中没有真实凭据。

后续集中冻结源码和完整 schema 清单，保留真实环境及设备验收缺口，不为没有代码变化反复运行全部回归。
