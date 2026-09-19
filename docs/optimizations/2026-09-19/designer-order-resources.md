# 设计订单资源工厂候选

## 大白话

此前订单入口需要外部提供认证、数据库和图片读取工具。这一步把现有工具接在一起：用 JWT 签名核对身份，用 PostgreSQL 保存订单，用指定的 S3 或原生 OSS 读取私有副本。检查、业务和清理绑定同一套创建时的资源。

入口仍默认关闭，没有注册正式服务器、启动端口或后台任务。没有改 App，也没有部署或构建安装包。

## 配置与资源归属

`createDesignerOrderResourceFactory` 接收显式服务端 configuration：databaseUrl、identity（issuer/audience/jwksUrl）和 storage（带 provider 的既有 S3/OSS 配置）。不读取环境文件，不要求 AI/展示服务凭据，不初始化数据库或自动创建账户。后续专用环境解析入口见 [设计订单专用配置候选](designer-order-configuration.md)；不得将凭据放入客户端或诊断响应。

工厂核对数据库 URL、HTTPS 身份地址和 audience 格式，复制配置和嵌套凭据；随后打开资源时核对 exact0138 配置和存储身份，调用既有 SDK 构造器继续验证存储参数。无默认 bucket、存储提供方或公有地址兜底。更换配置需关闭旧入口并重新创建。

`createConfiguredDesignerOrderRuntime` 捕获显式 environment，沿用原有默认关闭和本地验收门禁。只有门禁放行，才解析资源配置和创建适配器。独立资源工厂本身不替代运行门禁，部署入口应使用这个组合函数。

返回的资源容器冻结；authenticate、preflight、close 使用工厂闭包里的身份配置、数据库和存储实例。资源部分打开失败时尝试全部清理并返回脱敏错误；正常 close 幂等，数据库关闭失败也会尝试关闭存储。正常 close 的错误属于内部调用者诊断，不经过 HTTP 响应。

## 认证与检查边界

复用 `createJwtIdentityProvider` 验签和检查 issuer、audience、期限，拒绝 merchant/admin 角色，成功身份明确归 consumer 域。部署方必须提供消费者专用可信 issuer/audience；加载签名密钥并不能证明身份域配置正确。业务服务仍检查既有消费者账户有效性，不自动注册、更新或提升账户权限。

身份 HTTP 禁止重定向。preflight 使用同一份捕获的 JWKS 配置，核对至少一个可用签名密钥，同时调用实际存储实例的只读策略检查。签名验证器与探测器各有独立的五分钟密钥缓存，探测成功不保证下一枚令牌有效，也不代表每次都重新下载密钥。JWKS 加载器有自身五秒超时；外部取消在 preflight 前后检查，不保证立即中止在途 JWKS 请求。存储检查使用传入的取消信号。

readiness 继续报告 `privateObjectRead=not_probed`。策略检查不写探测对象，不读取任意用户图片。实际提交时才核对具体副本的归属、长度与哈希。运行期间的数据库版本检查仍是只读观察，不提供跨业务迁移锁。

## 本地验证

单元测试使用真实 JWT 签名/验签代码和既有 S3/OSS SDK，传输返回合成响应，数据库构造器在单元测试中替换为受控对象。覆盖关闭状态零打开、配置捕获、错误 issuer/audience/过期/坏签名/非消费者、只读策略检查、存储身份不符、数据库构造失败清理、关闭失败仍清理存储、缺失签名密钥、取消、运行门禁失败释放资源，以及 OSS 分支无 S3 兜底。

另有真实隔离 PostgreSQL + loopback HTTP 组合测试：由工厂创建连接池、本地签名 JWT 进入接口、真实 prepare/commit 建单、错误 audience 和商家身份被拒绝、模拟公开存储策略后 readiness/HTTP 拒绝。图片来自既有合成存储传输，不访问真实云服务。

这些是本地组合证据，不是生产身份服务、云 ACL、真实图片、部署或真机验收。真实部署配置与授权后的外部验收仍未完成。

本轮结果：运行入口定向 PostgreSQL 测试 12 项通过（128 项筛选跳过不计通过），资源工厂单元测试 9 项通过，共 21 项；未重跑或宣称全套通过。服务端及相关测试 TypeScript、变更 ESLint、452 模块架构和差异检查通过。临时类型检查沿用已安装嵌套 xml-builder 的路径映射，未改变生产依赖配置。

测试环境补充：上述 9 项使用 `node node_modules/vitest/vitest.mjs run --config .tmp/custom-purchase/vitest.config.ts tests/unit/designer-order-resources.test.ts`，临时配置指定 Node 环境并映射已安装的嵌套 xml-builder。复核发现默认 ordinary 环境不能加载服务端 SQL 文件，已为测试补上文件级 `@vitest-environment node`。补充后临时配置下 9 项再次通过；本工作区默认命令仍因顶层 xml-builder 缺失而未加载用例，不计通过，需在依赖完整的管理工作区独立复验。

管理任务随后已在依赖完整的工作区使用默认命令独立验证上述 9/9 通过，无临时配置或 alias。该记录对应资源工厂原始 9 项，不作为后续新增配置用例的验收证据。
