# 深圳部署与双端内测交接 · Antigravity

2026-12-08，交接分支 `claude/unified-mainline`。接下来由 Antigravity 负责手机 UI、店铺与平台后台，以及售后流程优化。部署和构建回执记录的是当时的检查时间；下表记录本轮最终验收结果。

## 最终验收

| 项目 | 结果 |
| --- | --- |
| 深圳独立栈 | `ido-independent-b5edd609` 共 13 个服务。发布后就绪检查通过，店铺和平台都能用各自登录域验签。已实际完成测试商品创建、平台审核上架、商家售后和平台处理。 |
| 手机内测 | 版本 0.1.0，iOS 37、Android 29 均构建完成。交接时重新计算两份安装包的 SHA-256，与构建回执一致。该批内测支付候选配置截止北京时间 2026-12-13 11:00。 |
| 真实资金验收 | 订单 `OD202612080000000023` 支付 ¥0.10。售后单 `AS202612080000000001` 沿原支付宝交易退款 ¥0.10。支付宝 RSA2 验签成功，只有一次退款下发。订单与支付均已退款，售后为 `refund_confirmed`、版本 5。用户已确认真机实付、实退。 |
| 测试商品 | 店铺“日常衣橱”的 `IDO-PAYTEST-010` 已下架，店铺后台回读为“草稿”。交易与售后记录保留。 |

[双端构建编号、安装链接与完整摘要](../../docs/optimizations/2026-12-08/dual-mobile-build-v17-result.json) · [深圳独立发布记录](../../ops/consumer-permissions-20261207/shenzhen-deployment-20261208.json) · [管理登录与店铺售后](../../ops/consumer-permissions-20261207/shenzhen-management-reads-verification.json) · [支付宝退款核销与回退](../../ops/consumer-permissions-20261207/shenzhen-after-sale-loop-verification.json)

## 服务与数据库权限

入口由 `edge` 转给消费者 API 或相应独立服务。业务 PostgreSQL 与 Keycloak 身份库使用独立实例和卷。应用运行账号按服务挂载，安装迁移使用独立权限。管理服务经深圳内网入口访问正式 JWKS 域名，保留两个 realm 各自的签名、issuer 和 TLS 校验。

| 服务 | 数据库登录角色 | 业务边界 |
| --- | --- | --- |
| api | `ido_consumer_web` | 公开商品、内容及带买家身份的作品、收藏、结算和售后。买家只能读取自己的订单、可退金额和售后，可按幂等键提交申请。 |
| management-book | `ido_management_book`、`ido_management_operations` | 前者用于查账、既有评价审核与本店售后读取。后者只由管理服务持有，办理本店经营和已授权平台岗位操作，包括受控岗位任免。店铺审批与平台核准均绑定登录域、操作者、店铺或岗位。 |
| accounting | `ido_alipay_accounting` | 支付意图、查单、退款下发、原退款查询和已验签结果入账。签名通过专用 socket 请求宿主签名器，商户私钥由签名器持有。只有原交易、原退款请求、金额与验签结果一致时才更新订单。 |
| native-auth、deletion-worker | `ido_native_identity`、`ido_deletion_worker` | 分别负责原生身份操作和注销作业。消费者受理和后台执行各用自己的通道。 |
| agent-scheduler、agent | `ido_agent_scheduler`、`ido_python_agent` | 调度、领取与实际生成分开。任务只使用自己的预占额度。取图限任务选定商品图、本人可用参考素材、同账号同项目已确认前作，并校验领取记录、有效期和素材授权。 |
| commerce-maintenance、crowdfunding-settler | `ido_commerce_maintenance`、`ido_crowdfunding_settler` | 分别办理交易维护（包括自动收货等）和众筹结算。支付相关到期处理由 accounting 调用受限数据库入口。 |
| edge、identity、app-db、identity-db | 网关、身份服务及两个数据库实例 | 网关负责转发；身份服务使用身份库。业务角色的授权仅覆盖自己的业务库与命名空间。 |

新增后台接口时，先在网关和服务路由标明由哪个服务处理，再核对身份域、岗位或本店归属。用专用视图或函数暴露所需字段与动作，尤其注意关联查询、数据库函数和类型引用也需要相应权限。用实际受限登录验证本账号成功、他店或他人被拒、错误岗位被拒；消费端账号不应代办管理或资金操作。

[角色与挂载契约](../../ops/consumer-web-runtime-20261206/successor/successor_contract.py) · [受限角色安装迁移](../../ops/consumer-permissions-20261207/install.sql) · [买家与后台售后权限](../../ops/consumer-permissions-20261207/after-sale-loop.sql)

## 下一轮待办与单审边界

- 岗位任免已恢复。无岗位应急接管另行安全审查。
- 平台可查额度、调任务限额和免费规则。人工加减付费积分、改付费有效期、调整购买赠送规则、人工重试并再次预占用户权益，都留待单审。
- 发货后由平台岗位提前确认收货留待单审，买家确认和到期自动收货沿用现有流程。
- 有库存流水或订单记录的规格保留，现有提示引导将库存设为 0。规格停用与后台交互优化进入下一轮。
- 通用支付宝退款签名开关仍关闭。本轮放行的是订单 23 的原交易、固定 ¥0.10，已核销。扩大退款范围、退款进度提示及异常处理由后续团队评估。微信支付及其他订单的真实退款均超出本次验收范围。
- 管理服务排查时另见 `observability_ingest_receipts` 权限报错，后续单独核对遥测写入角色。

## 工程交接与复核入口

深圳基础镜像源码 `b5edd6091`，权限升级 `0543dec24`，内测构建封存源码 `a42df359e`，主线服务端整合 `e264a6a7f`。现场回执中的历史提交、原上传清单及包摘要用于比对当时部署。交接版上传清单改用仓库相对路径，回执分别记录原件与交接副本摘要。服务器回退还需使用回执列出的 Compose、签名器及数据库恢复材料，并先核对在途资金操作。

- `ops/consumer-permissions-20261207/regression/` 保留两份静态普查脚本和原受限数据库的消费者、商家、平台回归。运行 `node <盘点脚本> <仓库目录> <已存在的输出目录>` 时，分别选用 `inventory.mjs` 和 `management-client-inventory.mjs`。交接版扫描覆盖 753 个服务端文件、789 处路由表达式、5,265 处 SQL 引用。管理端定位到 104 种直接调用，全部已归类。动态拼接的引用仍需结合接口实测。
- `regression/probe.mjs` 使用预先安装本轮迁移的一次性本地 PostgreSQL 测试库，从标准输入读取 `admin`、`web`、`management`、`operations` 四个连接字段。管理员只负责造测试数据，实际业务走受限账号。该脚本会写入合成数据。发布时的 81 项检查及结果保存在 [本地复测记录](../../ops/consumer-permissions-20261207/regression/verified-local-checks.json)。
- `after-sale-bundle/` 保存组装最终售后驱动所需的 `files.json` 与 `signer-edits.json`。准备目录以这两个文件为根，按清单保留 `server/` 相对路径；同级放入 `after-sale-loop.sql` 和命名为 `deploy.py` 的 `deploy-after-sale-loop.py`。按 LF 字节核对清单。此处清单对应最终驱动，已上传原包的摘要以现场回执为准。
- 交接时在目标主线通过服务端 TypeScript 检查，145 项网关和售后测试、6 项退款签名限制测试、10 项内测构建保护测试全部通过。两份普查脚本已重新运行，两个安装包已复算摘要。本次仓库整理未发起新的云构建。
