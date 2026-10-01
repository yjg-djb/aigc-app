# 创作 API 与展示重绘：服务器构建交付

2026-10-01。根据两次用户终端回执，API、Agent 和数据库目标均已核对。以下材料用于在固定候选服务器生成并验证新镜像；尚未部署、安装草稿 schema 或构建手机安装包。

## 上传与执行

将 `.tmp/workspace-images-07e0ea6fc57d/` 中这两个文件上传到服务器 `/home/ecs-user/`，保留文件名：

- `ido-workspace-images-20261001.tar.gz`：87,348 字节，SHA-256 `a11f8013d0f096b72fb07033a4d8df9823faba52bab5b3a629d3b35b59cf710c`。
- `ido-workspace-build-20261001.py`：2,920 字节，SHA-256 `ef6ff57d3e11eea650b69da43207d3b1cf046d0d973be648c1d884952c058fa2`。

随后在同一阿里云 Linux 终端执行[可直接复制的校验和启动命令](designer-workspace-server-build-command.txt)。命令先核对启动器 SHA，启动器再核对归档 SHA，构建器再次核对完整逐文件清单。

固定新目录 `/srv/ido-mobile-candidate-v1/workspace-images-20261001-v1`；只有缓存父镜像和无网络构建，无拉取或安装依赖。已有目录、已有镜像构建尝试、文件变化、父镜像/配置/层变化均停止，不覆盖、删除或强行重试。

## 成功与失败

成功顺序：`workspace-image-building` → 每个角色的 `workspace-image-built-not-deployed` → 最后一行 `workspace-images-ready-not-deployed`，其中含两个实际新镜像 ID。回传最后结果后才能将真实 ID 固定到后续运行清单，不能提前编造新镜像摘要。

失败保留输出和目录。每个角色的 `<role>-build.log`、`<role>-build.iid` 和成功时的 `<role>-build-receipt.json` 位于上述固定目录。不会切换当前服务，也不会安装数据库结构；不要删除记录来绕过重复执行保护。如果 API 已成功而 Agent 失败，保留已成功镜像/回执，按具体失败准备接续步骤。

## 交付范围与验证

工具提交 `07e0ea6fc57d86ce000c2626e16cf03e4d5727d0`，检查点 `checkpoint/workspace-image-delivery-before-20261001-63eaf224d`。

|项目|API|Agent|
|---|---|---|
|实际父源码|`7fe4a77f5535d1bf018301d8f11d2cbf49194e34`|`8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`|
|更新源码|`fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10`|`10905c01259115560bdbbef504c2ee669dee1717`|
|生产差异|26 个 server 文件 + 1 个草稿 schema 显式命令|1 个展示重绘文件|
|完整新源码清单|522 文件|143 文件|

新增 API 草稿/模板/入口/分类/来源/进度和计时修复；Agent 只带最小重绘修复，不混入当前主分支额外 v4 或 stage-progress 依赖。保留原完整源码清单校验；API 增加草稿 schema 命令字节及导入校验，不在验证阶段执行命令或安装 schema。

本地 12 项交付边界测试通过，完整历史源码 + 新差异的校验器/导入通过（API 522、Agent 143），36 个归档成员逐字节检查通过，Python/Node 语法、Ruff 和 Git diff 通过。完整源码演练使用本地历史文件和现有依赖，临时调整校验器绝对根路径；它不等于服务器 Docker 镜像验证。以服务器脚本的实际镜像回执为构建验收。

[机器可读交付记录](designer-workspace-server-build-delivery.json)。

## 下一阶段与回退边界

取得两份新镜像回执后，从已核对的 `native-admission-20260927-v1` 父运行时派生新清单，完成实际数据库身份复核、关闭受理及业务空闲检查、不可覆盖的备份/校验、显式安装新增草稿 schema，再受控启动和核对接口。API/Agent 旧镜像和运行目录保留；启动或健康失败按实际旧运行时恢复，不删除增量 schema、任务、结算或作品记录。尚未形成最终带真实镜像 ID 的切换器，本归档不包含数据库写入或服务切换命令。

截图的 9 类业务计数均为 0，仅是当时快照。山形展示 P0、真实耗时/效果和手机 UI 仍需对应真实验收，不能因本地检查通过关闭。
