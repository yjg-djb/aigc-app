# 创作/展示服务器修复交付

源码：`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`。工作分支 `codex/mobile-ux-3-20260919`；本轮修改前标签 `checkpoint/creation-display-diagnostics-before-20260926-3f1b10e5`。测量口径及原因见 [服务端对照报告](../2026-09-26/server-timing-findings.md)。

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
- 原服务仍运行于 `/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1`，未切换；无需重复构建。

本步不重启在线服务、不改数据库、不生成图片；Docker 构建和临时验证容器禁用网络，不拉取镜像、不安装依赖。若校验失败或目录已存在，命令停止；不要删除已有目录或重跑旧切换脚本。

## 下一步：上传并执行切换脚本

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

最后收到的线上版本为 `d4b3d7894265847908ea3d6ac66152987d7fbc51`，目录 `/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1`。构建前重新校验清单并记录实际入口；切换前仍须检查在线镜像、挂载、任务是否空闲及服务健康。

本次服务代码不改数据库结构。后续切换应保留实际旧运行清单和原镜像，失败恢复该旧运行时，保留任务记录和调用账本，不能用 Git 回退宣称恢复数据库。需要回退源码时分别审查 revert `8b4cbee5a`、`fb6631cc0`；不使用 reset/clean。

上线后先验证一次“对话→产品图→保存→选择同一模特→展示”的交付和积分，再按原测试要求累计 5–10 轮，记录首轮/重绘/审核/下载各阶段。若出现相同失败先读新增错误码，避免盲目付费重试。手机端本轮修复需要下一次经用户明确批准的新安装包；服务器成功不等于真机验收。

状态：本地修复、服务器镜像构建和切换脚本交付完成；等待服务器切换结果及后续 App 流程验收。
