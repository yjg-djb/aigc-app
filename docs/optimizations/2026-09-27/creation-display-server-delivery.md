# 创作/展示服务器修复交付

源码：`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`。工作分支 `codex/mobile-ux-3-20260919`；本轮修改前标签 `checkpoint/creation-display-diagnostics-before-20260926-3f1b10e5`。测量口径及原因见 [服务端对照报告](../2026-09-26/server-timing-findings.md)。

**最新状态（2026-09-27）：已上线。** 用户回传 `creation-display-live`、`admissionOpen=true`；残留测试支付已审计作废，待支付数量为 0。独立外网 API/Agent 健康复核通过。`deviceAccepted=false`，原生 App 验收仍待进行。完整证据及客户端版本边界见 [上线与验收记录](creation-display-live-acceptance.md)。以下构建、暂存和阻塞段落保留为历史过程，不要重跑已经完成的命令。

## 交付物

- 归档：`.tmp/designer-flow-8b4cbee5a2d2/creation-display-repair-8b4cbee5a2d2.tar.gz`，114136 字节。
- 归档 SHA-256：`b431daf01803244b8ffc0f2547831f26d0343c260ed843238659447eab82c947`。
- 包内 `delivery.json` SHA-256：`49656138768ce534c674b15cfa13be3d3123b46cc820881a0c069139e90a5143`。
- 命令文件：[creation-display-build-on-server.txt](creation-display-build-on-server.txt)。

归档直接从已提交 Git 对象提取，使用现有 `ops/designer-flow/prepare.py`。仅包含相对固定旧基础镜像的服务端源码覆盖及校验工具；不是手机安装包，也不是完整镜像。移动端源码不会被这一步部署。没有依赖变更；包内历史 schema 工具和独立 edge 差异均不会由本次命令执行。

本地交付复核：归档内 46 个普通文件与提取目录逐字节一致，完整文件集合及 `delivery.json` 摘要检查通过；执行命令通过 `bash -n`。这些检查不代表服务器镜像构建或线上健康检查已完成。

## 已完成的服务器构建

用户返回的终端截图已确认归档、父清单和模板校验通过；API、Agent 均为 `offline-image-built-not-deployed`，内部校验 `offline-image-verified`。API 校验 509 个文件，Agent 校验 143 个文件，源码均为上述 `8b4cbee5a`。完整 Agent 回执已补充核对。

- API：`sha256:9fd3cd9a68dbf61348476f7c97abee01c26b51e305dad140725566b16713c7e2`。
- Agent：`sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626`。
- 构建完成当时原服务仍运行于 `/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1`，尚未切换；现已完成后续切换，无需重复构建。

本步不重启在线服务、不改数据库、不生成图片；Docker 构建和临时验证容器禁用网络，不拉取镜像、不安装依赖。若校验失败或目录已存在，命令停止；不要删除已有目录或重跑旧切换脚本。

## 已交付并执行的切换脚本

- 切换工具源码提交：`704fb00535beea38a79d5875888f0bb5579796c2`。
- 切换前检查点：`checkpoint/creation-display-rollout-before-20260927-8defe17d7`。
- 单文件：`.tmp/creation-display-rollout-704fb00535be/creation-display-rollout-v1.py`，25882 字节。
- 单文件 SHA-256：`be729f1321c76a24b982af06b94d80a39c387be7c37b552d03e98a504bc0dc22`。
- 操作范围 SHA-256：`539533367fb2defefe62f7873c47daedea86d32a1632eeaacc6819d1c3c8bccc`。
- 新运行目录：`/srv/ido-mobile-candidate-v1/creation-display-20260927-v1`。
- 新清单 SHA-256：`d75bf222b77be7d98432432b8afbaf5643402b8427346a4c7e3232f4b4a1fffd`。
- 新模板 SHA-256：`07143b2cb05f843b5db9f7576edb9d7be20ae32c97d4c7c3d9a923a9236d3b8d`。
- 执行命令：[creation-display-switch-on-server.txt](creation-display-switch-on-server.txt)。

上传此单文件到服务器 `/home/ecs-user/`，然后完整执行命令文件。`stage` 准备独立运行目录，`check` 核对镜像、服务、schema、任务空闲和原始配置，`apply` 关闭新任务入口、再次检查空闲、切换并核查健康后恢复入口。本次不改 schema、不触发付费调用、不构建手机包。服务切换期间会短暂中断。

成功标记为 `creation-display-live`；`deviceAccepted: false` 表示 App 验收仍未完成。若输出 `creation-display-restored-old`，表示此次新版本未上线、已恢复旧服务。其他失败须保留完整末尾输出，不能删除操作记录或盲目重跑 `apply`。每次操作限制一次新版本启动和一次旧版本恢复；恢复也失败时停止服务并关闭入口，保留所有数据卷和诊断记录。

本轮切换工具通过 16 项隔离 Linux 单元测试及 Ruff。90 个文件的新运行目录已用实际启动校验器以 UID 1000 在隔离 Linux 容器验证，不读取凭据或执行运行器 Docker 操作。封装后的 5 个工具模块逐字节匹配固定 Git 提交，新运行清单及操作摘要复核一致；命令通过 `bash -n`。这些检查不代表真实服务启动或 App 流程验收。

## 上线与回退边界

切换前线上版本为 `d4b3d7894265847908ea3d6ac66152987d7fbc51`，目录 `/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1`。构建前已校验清单并记录实际入口；切换工具检查在线镜像、挂载、任务是否空闲及服务健康。

本次服务代码不改数据库结构。后续切换应保留实际旧运行清单和原镜像，失败恢复该旧运行时，保留任务记录和调用账本，不能用 Git 回退宣称恢复数据库。需要回退源码时分别审查 revert `8b4cbee5a`、`fb6631cc0`；不使用 reset/clean。

上线后先验证一次“对话→产品图→保存→选择同一模特→展示”的交付和积分，再按原测试要求累计 5–10 轮，记录首轮/重绘/审核/下载各阶段。若出现相同失败先读新增错误码，避免盲目付费重试。手机端本轮修复需要下一次经用户明确批准的新安装包；服务器成功不等于真机验收。

## 2026-09-27 切换前检查阻塞（已解除）

用户最新截图确认脚本 SHA 校验正确，`stage` 输出 `creation-display-staged-not-active`，新清单和模板均匹配本记录；随后 `check` 报 `SESSION_DATABASE_REFUSED`。命令外层 `set -e` 已返回 shell 提示符，未执行 `apply`；此次命令没有关闭入口或重启旧服务。保留已暂存的新运行目录，不能重跑 `stage` 或删除目录。

本地定位：此错误由现有 `session-review-database.py` 的多处断言共用，涵盖绑定验证、查询结果及任务空闲检查；截图不能确定是哪一项，不能据此认定数据库损坏或直接忽略空闲条件。[只读诊断命令](creation-display-diagnose-on-server.txt) 校验同一脚本摘要后只调用 `run('check', None)`，输出函数/行号，以及发生在 `verify_idle` 时经过键名和整数类型验证的 8 类任务数量。不输出 SQL 原始结果、账号、凭据、图片 URL 或异常中的任意文本。已通过 Python/Bash 语法检查，并以真实 `Database.verify_idle` 方法验证非空闲错误和正常结果的诊断输出，不泄露用于测试的私有值。

当时浏览器工具清单获取失败（`nodeRepl.fetch request failed`），未能直接读取阿里云终端，由用户执行该只读命令回传结果。诊断后只接续 `check/apply`，不重跑已完成的构建或暂存步骤。最终处理结果见本文件开头。

补充诊断：用户回传唯一非零项为 `pendingPayments=1`，其他七项均为 0，错误明确发生在 `verify_idle`。用户已明确确认该笔是测试并要求取消。已准备[单笔审计作废工具与操作说明](test-payment-cancellation.md)及[取消后接续原切换的命令](creation-display-cancel-and-switch.txt)，保留原空闲检查，不放宽预检。

当时状态：服务器镜像已构建、新运行目录已暂存；线上仍是旧版本，等待单笔测试支付处理和接续切换。此阻塞现已解除，最终上线证据见本文件开头链接；App 验收仍未完成。
