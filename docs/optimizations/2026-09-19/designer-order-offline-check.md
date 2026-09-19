# 设计订单离线配置检查

## 使用方式

在受控服务端环境准备好 [专用配置字段](designer-order-configuration.md) 后执行：

```sh
node scripts/check-designer-order-configuration.mjs --check-env
```

使用支持项目 TypeScript 直接加载的 Node 版本；本轮验证为 Node 24.19.0。工具只读取显式允许检查的当前进程环境，不加载 dotenv 文件，不访问网络、不连接数据库、不构建 SDK、不迁移数据库，也不启动端口或任务。测试仅传入合成环境，没有读取实际部署凭据。

无需把凭据作为命令行参数或粘贴到日志。输出只包含固定状态、组件类别和错误码，不回显数据库 URL、身份地址、bucket、存储标识、凭据或底层错误。

## 如何理解结果

| status | 含义 | 退出码 |
| --- | --- | --- |
| disabled | 入口未启用，未检查资源配置；不是配置通过 | 0 |
| blocked | 启用门禁或资源配置存在问题 | 1 |
| configuration_valid | 只通过离线格式与一致性检查 | 0 |

参数不符合唯一用法时退出码为 2，只输出固定用法，不回显参数。不要单靠退出码判断启用或上线；必须同时读取 status、configurationChecked 和外部检查状态。

issues 提供首个阻断组件：activation、database、consumer_identity、storage_provider、storage_credentials、storage_destination。按对应配置修正后重新运行；它不是所有缺失字段的完整清单。诊断和实际加载共用同一解析实现，启用门禁也与运行入口共用，避免检查规则和实际运行规则分叉。

所有输出都固定 `releaseReady=false`。数据库实际 0138 账本、消费者 issuer/audience 信任、JWKS 发布权限、真实私有存储策略、具体私有图片可读性均报告 `not_checked`。不能用此报告替代外部验收或自动触发部署。

## 本地验证范围

配置测试使用默认 Vitest 入口；其中真正启动 CLI 子进程验证合成合法配置、错误配置和非法命令参数的退出码及输出。资源工厂与运行入口继续使用既有合成外部传输和隔离 PostgreSQL。

验证结果：默认入口配置/CLI 28 项、临时配置资源工厂 11 项、定向 PostgreSQL 13 项通过，共 52 项。PG 筛选跳过 128 项不计通过，未宣称全套回归。临时配置仅沿用本机嵌套 xml-builder 路径映射；服务端及相关测试 TypeScript、ESLint、454 模块架构与差异检查通过。

本轮不进行真实身份服务/云 ACL 探测、不读取真实凭据、不启用生产服务，不改 App 界面或构建安装包。后续外部验收仍需明确的目标、凭据来源和授权范围。

后续获授权的只读资源探测工具及其本地验证范围，见 [设计订单只读资源检查](../2026-09-20/designer-order-resource-check.md)。离线命令不会自动转入该探测。
