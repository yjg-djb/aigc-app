# 限制简化续接：Docker JSON 格式修复（2026-10-03）

用户本次截图 SHA256：5978379922428b62f47cd949762de73a462c93bec807c0b2946135dd53165a5f。回执为 output-review-check / database / JSON_RECEIPT_INVALID，phase=preflight、applyAttempted=false。此次尚未执行 apply；不能将本地修复或新命令生成视作服务器上线。

## 根因及修复

上一版标签修复引入了错误：output-review-maintenance.py 的 image_format 少一个外层 JSON 右括号。Go 模板动作本身完整，所以 Docker 返回成功，但 stdout 不能被 JSON 解析。错误发生在固定数据库镜像的公开元数据读取阶段，先于数据库容器核验、凭据读取、维护容器创建。

生产代码只补一个右括号。原镜像继承标签合并及严格身份检查保持。没有修改数据库、镜像、业务策略或 UI。

测试盲点是 DockerFixture 忽略传入的 --format，直接对预制对象调用 json.dumps。现在所有五类 inspect 模板都从实际调用参数渲染字段，保留源模板字面符号，再由生产解析器读取。反例从实际数据库镜像模板删除最后一个右括号，必须报 database/JSON_RECEIPT_INVALID，且未读取凭据、未创建或启动维护容器。

## 验证证据

从生产源码 AST 提取 image_format 和固定 DB_IMAGE，对本机 Docker 执行只读 image inspect；旧模板来自 Git 基线 6613064a3，修正模板来自工作树，不使用复制出的正确模板。使用指定本地 npipe 和公开交付目录作为 Docker config，未读取默认 Docker 登录配置。

- 镜像：sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b。
- 旧模板：Docker exit=0，stdout 342 字节，JSON 解析失败。
- 修正模板：Docker exit=0，stdout 343 字节，JSON 可解析，镜像 ID 精确匹配，三个继承标签存在。
- 此真实 Docker 检查未创建容器、未写数据库、未连接服务器。
- 维护传输回归 25 项通过；续接、rollout、activation、derive、diagnostic 和 trace 回归 297 项通过，共 322 项。两份变更源码的 Ruff 和 git diff --check 通过。
- 独立代码复核确认续接边界保持，未发现本次修复的其他模板格式遗漏。

## 交付及边界

Git 基线 checkpoint/restriction-json-fix-20261003-6613064a3。只更新本地维护源码和测试，不重建已有 API/Agent 镜像，不重新 stage。现有 prepare-restriction-resume 重新封装已钉住的原 18 份模块，只替换维护脚本并加入相同 resume 入口，17 份原模块字节不变。

本地核验封装往返共 19 模块、派生的 90 个 stage 文件不变。固定操作仍为 restriction-switch-20261003-v1。续接要求该操作目录不存在，完整 check、再次核对旧运行态后，以新 scope 摘要单次 apply；原备份、附加表安装、服务健康检查和失败恢复机制保留。只在独立 verify_live 通过后输出 restriction-simplification-live。

- 维护脚本：21772 字节，SHA256 ba3690ef0f69066550f7da8911328475050cd18e91912a7fd50eb000ff396bfb。
- scope SHA256：f1c7841d5171cba18c0c0decf3992eeb6383eb7542c02a952e263334d7469af6。
- 目标 manifest：aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9。
- 目标 template：9588a33bfd6431a49fffbd73c7ea584e5f6672ef985b7670859af76aa34094e0。

新交付摘要单独记录；之前缺括号的命令保留作诊断证据，不再使用。没有远端执行、付费模型调用或安装包构建，手机和服务器实际结果待用户返回。Git 基线只用于源码回溯，不能替代服务器的状态核验、备份和恢复。

最终交付源码：8ba303f1b281a955bc88fee7f82613e75242009f。命令 88624 字节，SHA256 33c42bb6407c8b57511824f3314944640eaf4398a3da75121710dd2ffd3fd950。与上一条续接命令解封后的 19 份模块比较，只有维护脚本增加一个右括号，其余 18 份相同。新命令路径：.tmp/restriction-resume-8ba303f1b281/RUN-RESTRICTION-RESUME.txt。
