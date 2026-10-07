# 发布与创作素材服务器候选交付

## 范围与基底

沿用用户操作服务器的交付方式。本轮不构建 IPA/APK、EAS 或 OTA，不连接真实 AI、OSS、支付，不自动发布用户作品。

- Git checkpoint：checkpoint/materials-server-before-20261008-f09ce0078。
- 当前观察到的服务器镜像：sha256:c06a7158e693b88e07ea7bed5cf8cb2438927f0462fe6ad19aa4bb810d20165c。
- 当前运行时：/srv/ido-mobile-candidate-v1/checkout-direct-20261007-v2。
- 提取已提交的 3 组变更：af10ad168（内容操作回执）、307c0f280（视频资产角色验证）、ed324e6d6（相册发布和 AI 素材）。
- 共 22 个服务器路径，9 个新增文件，最终 545 个服务器文件。基底中的其他源码及维护工具保持字节不变；不引入本地未上线的退款等功能。

## 阶段一：镜像准备

ops/creative-materials/prepare-image.py 只从已提交版本导出。准备脚本检查原镜像、原运行时全部公开文件和已部署 checkout 验证器，再离线构建新镜像，执行完整源码清单、入口导入及 HTTP 启停检查。

镜像构建无网络、无生产环境变量、无数据挂载；入口配置、用户、端口等继承父镜像并严格比对。生成镜像不会启用 CREATIVE_MATERIALS_ENABLED，也不会安装任何 schema。

仅该阶段的文件和命令可以交给服务器操作人执行。拿到 materials-image-built-not-deployed 回执和真实 image ID 后才能固定后续维护/切换包；不能提前猜测 image ID。准备任务失败不能被描述成上线成功。

## 阶段二：待服务器回执后封装

必须沿用现有受控维护流程：核验实际 image ID、运行时和数据库身份，持有共享部署租约，阻止新任务，确认后台写入静止，核验备份与恢复演练，再单事务安装两个叠加结构。

ops/creative-materials/schema.ts 将 content_mutation_receipts 与 creative_material_internal 放入同一外层事务；任何一步失败回滚全部。它只是维护组件，没有裸运行入口，不会在镜像验证或服务启动时执行。单独执行旧 creative-material-schema.mjs 不满足本次部署的全部前置条件。

完成数据库验证后，派生而非直接改写固定摘要运行时；普通 API 与 managed Agent 必须加载同一候选源码，显式加入 CREATIVE_MATERIALS_ENABLED=true。确认私有 OSS 的 creation-materials/* 权限与 ingress 字节读取路由，再按现有受控流程切换和核验。

## 回滚与限制

镜像准备阶段不改服务/数据库，不需要数据回滚。切换阶段的恢复包必须绑定实际父镜像/运行时。Git revert 只恢复源码，不能撤销数据库迁移或 OSS 对象。

不得自动执行 DROP 或反向恢复数据库。两个叠加结构及扩展后的引用校验保留时，旧服务器代码仍按原路径工作；实际服务恢复必须通过受控健康核验。恢复备份需另行判断用户新增数据，不能覆盖后续写入。

平台 IP 目录目前没有真实已审核素材，交付不伪造素材或授权记录。微信应用配置、分享网页地址、海报和双平台真机验收仍按此前状态保留。

## 验证记录

准备工具 10 项测试通过；实际交付源码 103 项测试（7 个文件）全部通过，其中 86 项使用本机隔离 PostgreSQL。完整入口导入、回环 HTTP 启停、TypeScript、变更文件 lint、架构门禁通过。实际压缩包与已测 payload 逐字节一致，两份终端命令通过 Bash 语法检查。

测试容器已停止并自动移除。详见 publication-materials-delivery-evidence.json。上述证据不代表服务器已部署或真机验收通过。
