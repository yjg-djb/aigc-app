# 限制简化续接：兼容省略的镜像空字段（2026-10-03）

用户截图 SHA256：2ecf9696c05d93f2fc6368fb82f8a74ea060ce593532ee225e86847b13914b17。回执：output-review-check / image / COMMAND_FAILED，phase=preflight、applyAttempted=false。数据库拓扑检查已返回，尚未读取维护凭据、创建维护容器或执行 apply。截图不包含 Docker 原始 stderr，不能仅凭固定错误码证明远端唯一原因。

## 已复现的缺陷与修复

维护脚本直接取 .Config.Volumes。Docker 在可选字段为空时可能省略它，严格字段访问报 map has no entry for key Volumes，返回非零，正好被包装为 image/COMMAND_FAILED。

[Docker 官方说明](https://docs.docker.com/engine/deprecated/#emptynil-fields-in-image-config-from-inspect-api)记录 v29 对应 API 开始省略空 Config 字段，并要求调用方按默认空值处理。本机真实 Docker 已复现当前代码的缺陷；新目标 API 镜像仅存在于服务器，因此不声称已在本机验证该镜像，也不排除远端其他故障。

生产改动仅将 Volumes 改用 index 读取，并允许 null 或空映射表示无声明卷。仍要求镜像 ID 精确匹配、结果字段集合精确匹配；非空卷和错误类型拒绝。创建后实际 Mounts==[]、只读文件系统、容器归属和清理检查保持。

上一版测试模拟器始终填入 Volumes:null，未覆盖字段缺失。现在默认 Config={}，实际生产模板在 fixture 中渲染；旧直接字段读取必须失败，明确 index 才将缺失键转为 null。用例包含缺失/null/{}/非空卷/畸形类型/错误镜像，以及实际挂载非空拒绝。

## 验证范围

从新生产源码 AST 提取完整 API image inspect 模板，用本机现有镜像测试；旧模板取自 Git 1f25b088b，无手抄替代模板。

- API 发布链早期基底 sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d，无声明卷；来源见 ops/designer-flow/offline-build.py 及 docs/optimizations/2026-09-22/managed-system-models.md。
- 固定数据库镜像 sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b，含 /var/lib/postgresql/data 卷。
- 同一本机 CLI/Engine，分别请求 API 1.44、1.47、1.55：六次新模板均 exit=0、镜像 ID 精确匹配；API 基底为 null，数据库的真实卷保留。旧模板在当前 API 上复现 missing Volumes 非零退出。
- 这是不同 API 响应的验证，不等于覆盖所有历史 CLI。未创建/启动容器、未写数据库或连接远端。
- 维护测试 27 项，续接/rollout/activation/derive/diagnostic/trace 297 项，共 324 项通过。两变更文件 Ruff 及 git diff --check 通过。
- 独立审查后续 create/start、Node 输入/基线检查、own inspect 和 cleanup，未发现另一处确定必失败点；这不是完整真实容器和数据库生命周期验收。

## 续接边界

Git 检查点：checkpoint/restriction-image-inspect-20261003-1f25b088b。复用既有镜像、90 个已准备文件和 restriction-switch-20261003-v1 操作名。原 19 份续接模块中仅维护源码变化；无重新 stage、重建镜像或安装包。原检查、运行态复核、备份、切换和失败恢复保持。

维护源码 21846 字节，SHA256 6f9126b3b7fdda7ef5e33784e0ca5c370fe0d8769e52eab301014c3e849cb8a7。
新 scope SHA256：99f51de3da78dee6bf1636a46e50121f27f18480e6f450667abb8b1acc81c5da。
目标 manifest/template 仍为 aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9 / 9588a33bfd6431a49fffbd73c7ea584e5f6672ef985b7670859af76aa34094e0。

旧命令保留为证据，新命令另行封装。实际服务器预检查、切换和只读后验仍待用户执行回执；未调用模型、恢复历史任务或构建手机包。

最终交付源码 38a2d6725c2d2a2941351321b1ed3327f633cc70；命令 88660 字节，SHA256 74e0922d52c2af43a20862dd8bc54e66cb9b28ceb6291b97d0e726ca16d99e2f。交付路径 .tmp/restriction-resume-38a2d6725c2d/RUN-RESTRICTION-RESUME.txt；19 份模块与上次交付相比只有维护源码变化。
