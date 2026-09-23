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

## v1 实际执行与 v2 修正（2026-09-24）

用户回传 v1 结果：`display-repair-restored-old`、`admissionOpen=true`、`catalogApplied=false`。服务器记录 UTC 2026-09-23 16:15:52 创建 intent，16:16:02 已发起新版启动，16:16:53 进入失败恢复，16:17:54 完成恢复旧版。runner 记录 readyWasAnnounced=true、stopRequested=true、stopConfirmed=true、errors=[]，没有 supervisor 故障码。这支持“服务曾启动就绪，随后被控制器停止”的判断，不能当作新版发布成功。

源码排查发现确定的检查缺陷：复用的基础切换器默认 `THEME_VERSION=20260922`，没有像已有 phone-login 交付那样绑定 `20260922-phone-v2`。当前与候选目录的 theme.properties/login.ftl 均使用后者；使用这些实际文件构造的回归场景稳定复现旧检查 `LOGIN_THEME_RESOURCE_MISSING`，修正版本后通过，内容被篡改仍拒绝。v1 未保存捕获的具体异常，因此不宣称历史失败只有这一个原因。

同时经外部 HTTPS 只读检查，当前 store/platform 两个公开登录表单标题正确，CSS 与 JS 版本均为 `20260922-phone-v2`，四个资源的 SHA256 与已固定候选文件完全相同；没有提交账号或密码。

v2 使用独立操作目录 `display-stability-switch-20260924-v2`，保留 v1 记录。先验证 v1 已恢复旧版且未开始商品写入，再做原有全部预检及新增的停服前主题检查。启动次数和恢复次数限制不变，新窗口只绑定 v2 操作；没有删除 v1 intent 或延长旧窗口。失败记录新增阶段和经过过滤的错误码。

- 基线提交 `86857f2a8c7e6f8709a8c6bb9797e0bd34e56119`；检查点 `checkpoint/display-switch-v2-before-20260924`。
- 13 项 Linux 隔离测试通过，新增旧版本误判复现/修复及字节篡改拒绝、主题检查失败不触发停服、上一轮未恢复或已开始商品写入时拒绝新预检。
- 新交付 `display-repair-control-v2.py`，12,542 字节；SHA256 `4c8317c3ce8bbf51e8b206845f453b537a1684313085258d2f3e198a0d57bf24`。
- v2 操作范围 SHA256 `eeabd2ac4fb8cddca95d5b07d356976ddd4267da14bb4777845259958bee2820`。
- AI 镜像和候选运行清单保持前述已暂存值，不需重建镜像或重复 stage。商品事务代码未变，沿用已通过的 PostgreSQL 演练。
- 当前线上仍为旧版，v2 尚待用户终端执行；没有新手机包或付费生成验收。

## v2 上线结果（用户终端回执，2026-09-24）

用户随后回传完整成功结果：`status=display-repair-live`、`admissionOpen=true`、`catalog.updated=5`、`catalog.verified=5`、`paidCalls=0`、`deviceAccepted=false`。新 Agent 镜像为前述固定 `sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c`，控制文件摘要及操作范围均匹配 v2。终端已回到命令提示符。

据此记录服务切换、健康核验、重新开放以及五件测试商品字段更新/回读已完成。控制源码提交 `663fb2d3d1d2565f0a669a97396a156b46297e8e`，AI 修复源码仍为 `a8f69175c4cf6e0ba924d707dc06e1325a9a33dd`。这是用户运行既定脚本返回的线上证据，并非本地测试推断。

人物保持补丁已部署，但真实生成的人物一致性和耗时仍未验收；客户端收藏卡片、预览闪烁、轮询及创作交互修复尚需匹配新包真机验证。本次没有付费生成、安装包构建或 OTA；不能将 deviceAccepted=false 记录成整条展示链路已验收。v2 不再重复执行。
