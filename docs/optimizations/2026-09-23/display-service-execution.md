# 展示修复：服务切换与五件测试商品修复

准备日期：2026-09-24（保留已交付包的 20260923 标识）。用户要求解决展示链路问题，并选择阿里云终端配合执行。用户截图已证实 staging 成功；本文不将准备、演练或用户收到命令记为线上执行成功。

## 服务器暂存证据

截图回执为 `display-repair-staged-not-active`，源码 `a8f69175c4cf6e0ba924d707dc06e1325a9a33dd`，五件测试商品均缺少 outerwear 槽位，servicesStopped/databaseWrites/paidCalls 均为 0。

| 项目 | 固定值 |
|---|---|
| 原运行清单 | `632db549147ffbe0842cde43bc1cf243c89d05d33051749e92feaca1b3ac1a44` |
| 新运行清单 | `073911a4499a1eff7c58d39978cbad90ffabc119f2bcf1dd6cae8900fdc29ce6` |
| 原模板 | `3be4417fb01440a5ff120688b22369f10055dba5a1a3c1525259b7027f8074d8` |
| 新模板 | `afcfeabc8468c48de0519e0555f6a3cc6f2b29f8dc6a56facec8261be6408b12` |
| 新 Agent 镜像 | `sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c` |

原运行目录为 `/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v3`；新目录为 `/srv/ido-mobile-candidate-v1/display-stability-20260923-v1`。API、身份服务、数据库镜像及现有管理页面字节保持原版本。AI 补丁只涉及既定四个文件。

## 执行范围和恢复

`ops/display-repair/prepare-control.py` 封装经过验证的 switch.py 与 catalog.py，生成单文件 `display-repair-control.py`。工具绑定上述 stage 回执、已安装维护工具摘要、运行状态、镜像和主机。默认 `check` 为预检：核查运行输入、服务健康、数据库身份及空闲状态、持续运营设置和现有审核通过记录；不调用模型。

`apply` 使用新的 30 分钟维护窗口，从实际执行开始计时。它关闭业务入口，确认没有在途生成/支付/退款任务，停止候选服务，切换已暂存的运行目录，至多启动新版一次。候选服务切换期间 App 和后台会短暂不可用。健康检查包括容器身份及镜像、API/AI、OIDC、管理页面和登录主题；通过后重新开放入口。

失败时在窗口内至多恢复原版一次。不能恢复时关闭入口并停止服务；不循环启动、不清空数据库或卷、不重置账户和额度。30 分钟是本次维护操作窗口，不是用户 AI 服务有效期。窗口过期只能执行关闭/停止清理，不能借此启动服务。关闭状态可能持续到人工恢复，不能承诺故障时也自动恢复可用。

服务健康并重新开放之后，独立修复五个固定 ID 的体验滑雪外套，仅补 `catalog_attributes.try_on_slot=outerwear` 并更新 `updated_at`。行锁及完整选定字段比较阻止覆盖并发修改；没有全品类重分类。执行前持久保存字段快照，执行后再读核验。SQL 结果不明时停止该步骤，保持已健康的服务，不自动重试写入。

维护记录和字段备份在现有维护工具 `PRIVATE` 目录下的 `display-stability-switch-20260923-v1/`：`intent.json`、`catalog-before.json`、`catalog-after.json` 及各阶段记录。`intent.json` 固定旧 unit/drop-in 和运行状态。不要公开备份内容。

`rollback-catalog` 仅在同一维护窗口内、服务健康且商品仍精确匹配修复后快照时恢复原字段；否则拒绝，需另行核查。服务恢复不等同商品字段恢复；Git 只恢复工具源码，不能撤销线上状态或数据写入。`cleanup` 只关闭/停止，不删除卷，不自动开放入口。遇到不确定结果，不盲目重跑 apply。

## 验证与交付

- Git 准备基线 `2aab4012abd60c680a176112dbc9e72c52d3e880`，检查点 `checkpoint/display-service-switch-before-20260923`。
- 10 项 Linux 隔离检查通过：成功切换流程、新版启动失败恢复、双重失败停止、过期窗口不能启动、无操作许可不触发动作、商品结果不明不重试、持续运营设置检查、单文件封装与错误范围拒绝、真实 uid-1000 状态转换和原子 unit 往返、实际发布输入验证及被篡改启动器拒绝。外部 systemd/服务健康调用使用夹具，未冒充线上验收。
- 在本地独立 PostgreSQL 16 容器执行真实商品事务：五件更新、精确字段回退通过；并发修改时更新和回退均被拒绝，数据未被覆盖。容器不连接服务器，不挂载业务数据库，结束后仅清除本次创建的容器。
- 单文件 11,894 字节，SHA256 `76fb4c4fb9b5296a0c1cde1f98769b3199ad32755cebba0938e08cda7cf77dde`；操作范围 SHA256 `94f07abc109f0003564b282c7c75a84133ec6bc2aec69dfa0a53843353c673f4`。
- 没有发起付费模型调用，没有执行新手机安装包构建。本轮客户端预览、收藏、轮询修复仍需匹配新包验收，服务健康不能替代人物一致性、生成耗时和真机闪烁验收。

成功应得到 `display-repair-live`、`admissionOpen=true`、`catalog.verified=5`。`display-repair-restored-old` 表示已回原版，补丁未生效；`display-service-live-catalog-unconfirmed` 表示服务已切换但商品修复结果待核查。其他失败码需结合私有阶段记录诊断，不输出环境变量、凭据或用户素材。
