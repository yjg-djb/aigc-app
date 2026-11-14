# 状态文件与托管详情只读诊断

本工具用于补齐06a在`LIFECYCLE_FILE_METADATA`处未返回的事实。已有镜像观测独立保存，不重新调用Docker。服务器命令由用户执行，依据[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3。

`lifecycle-file-metadata.py`只对固定state.json、progress.json及其祖先使用O_PATH/no-follow句柄和stat，列出类型、权限、uid/gid、链接数、大小及逐项符合性，不读正文。即使权限不符也保留可安全观察的元数据；软链接/缺失会停止该路径，另一条继续。目录仅比较路径安全身份，不把无关子项活动误判目录被替换。

`lifecycle-detail-observation.py`逐项保留固定13个systemd单元的成功或拒绝；请求字段不含Environment、Exec或credential正文。两个固定状态文件仅在完整元数据门禁通过后调用原封存safe_file重新校验并读取最小投影。state保持16KiB上限；progress使用已认证原deployment-common.read默认4MiB上限。旧64KiB不满足仍明确记录，只允许这一个额外限制的差异；0600、正确UID、单硬链接、祖先安全及身份稳定要求不变。不得借诊断修改权限或覆盖文件。

成功读取的文件末尾重读摘要，主服务完整重查；其他单元只有初次快照。文件不符会跳过正文，局部失败仍保留其他观测。读取尝试、成功及复读分别计数，读后身份拒绝不说成没有读过。Progress只输出revision/phase/manifest及原文摘要；state使用原严格schema。历史Progress manifest与当前runtime用途不同，不要求相等。

当前owner模板仅与先前06a快照比较，旧发布来源没有在此重新认证。所有authority、停写、持续锁、构建与部署门禁保持false。`lifecycle-detail-observed`只表示这次诊断完成；它不授予切换许可。

封装校验三份固定源码长度和SHA，全部通过后才在密封memfd加载；只接受固定Linux/root/宿主及collect动作。stdout/stderr原始调试输出丢弃，唯一公开JSON限制256KiB，异常只给固定码，无文件回退。

本地验证为三个独立范围：19项真实Linux元数据、18项真实Linux状态文件、10项Linux内存封装；不是唯一用例总数。NSS或systemctl与封装正向模块使用明确合成输入，真实文件/权限/大小/链接/身份变化被验证。真实systemd daemon、交互sudo及宿主本次状态仍待用户执行；不能把这些测试写成服务器验收。

测试源码、当次启动器和证据按原字节封存于[06b附件](../../deliverables/takeover-0149-20261114-v1/06b-验证附件)，启动器保留当时本机输入路径。正式命令完全内嵌源码，不依赖这些本地路径。交付入口：[06b交付记录](../../deliverables/takeover-0149-20261114-v1/06b-交付记录.json)。
