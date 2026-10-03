# 创作与社区修复镜像准备

业务来源：`277bd84b02adfa2719cbadf9a448665c9f24b8bd`。当前线上父版本：`5ca861241885e376ac192a7c23bd1f51d44963b3`。本次复用现有依赖，不更新 schema，不构建移动安装包。

## 镜像范围

- API：8 个生产文件差异，完整源清单 527 → 529；新增真实公开主页数据及收藏统计，含 guide 构图约束。
- Agent：6 个生产文件差异，完整源清单 148 → 150；包含可信候选精修、模型幂等身份、普通模板构图范围。
- 固定运行目录 `/srv/ido-mobile-candidate-v1/restriction-20261003-v1` 和现行 manifest；新构建目录 `/srv/ido-mobile-candidate-v1/creation-repair-images-20261004-v1`。
- API 父镜像 `sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085`；Agent 父镜像 `sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304`。

prepare-creation-repair-images.py 从固定 Git 提交取业务文件、以 SHA-256 绑定完整构建文件。旧 restriction 准备器及已消费切换脚本不改动。新辅助验证器替换旧 source 固定验证器，仍保留原 31 项质量/旧 DTO 验证，增加 8 项候选精修及 4 项实际构图链验证。schema、隐私与输入策略证明继续保留。

## 已完成验证

- 业务相关 Python 最终单轮 330 项；guide 合成 HTTP 7 项；server tsc 通过。
- 新交付工具：14 项 Agent verifier、17 项 host template、9 项 prepare 单测，合计 40 项；Ruff 通过。
- 本地按真实父清单复制并覆盖封装文件，实际运行两角色 verifier；API 529 文件/28 输入策略案例与四套 schema 校验通过，Agent 150 文件/31+8+4 合成案例通过。
- 本地演练证据：`.tmp/creation-repair-source-rehearsal-e517f102fa12/evidence.json`。封装脚本 SHA-256 `39bec6c93063a2744588cfc1bda57fb2184b43dcd345a635daa87ea543caf281`。

此演练是本地来源与离线行为验证，不是 Linux Docker 镜像构建成功，更不是线上模型验收。未产生付费调用、数据库修改、服务重启或移动构建。

## 原镜像构建步骤（已收到成功回执）

2026-10-04 已收到用户提供的两角色构建成功截图，实际镜像 ID 已固定。以下保留原构建步骤作追溯，当前无需重复构建。下一步见 [无 schema 服务切换](creation-repair-activation.md)。

运行 prepare 后 `.tmp/creation-repair-images-<工具commit>/copy-server-images-command.txt` 是完整服务器命令。仅在指定 staging host 上运行一次：先核实当前两角色容器和父镜像，隔离网络离线构建并校验，不切换在线容器、不执行 DDL、不重新生成失败任务。成功终态为 `creation-repair-images-ready-not-deployed`，返回两个实际镜像 ID。

只有拿到这些实际 ID 后，才准备全新的无 schema 切换操作及回退绑定。不得重放 `restriction-switch-20261003-v1`，不得假定关闭当前已启用的 output review 或保存作品长期保留规则。构建失败保留日志与目录，不自动重复构建。

收藏/主页的移动代码已在 `3a9b9cab9`，当前旧安装包的硬编码横杠不会仅因 API 更新消失；后续新的安装包构建需要用户针对该次构建的明确授权。
