# 订单取消主线：交付包与只读入口

主线位置：订单半小时取消修复 → 上线切换准备 → 可核验工具交付包及check入口完成。

prepare-order-expiry-tools.py --local-only准备30个规范化LF工具文件，保留mobile-candidate/management相对目录，包含所有新模块及其固定旧算法依赖。未上传、未安装。worker工具目录相应固定为/srv/ido-mobile-candidate-v1/order-expiry-tools-20260921-v1/mobile-candidate，运行状态转换源码摘要不变。

本次交付目录.tmp/business-release/expiry-tools-8c6a2b974e2901d1。

- manifest SHA256：8c6a2b974e2901d137f404ec4146bc9896de2bc4602fd5e833003ac7dc5bb41b
- entry SHA256：9b1af4adc91e44afb56f3e07bd406088f63826139b915452f0d65cd1000b96bf
- verifier SHA256：5537a1ca48bcc0587987f256062d35c1693013c46a8b9b6ee5434db1544f77cc

安装核验要求目标Linux主机/root、可信本地交付摘要、无符号链接的root目录、root单链接0444文件、精确清单和摘要，读前读后身份不变。调用者必须先独立核验entry/verifier摘要，不能从未受信远端清单抄摘要来“通过”。

check入口验证安装包、已有独立固定的只读preflight、225部署基线、新旧运行包、已加载候选镜像、当前有效unit、状态模块、完整123账本和Agent表/触发器、业务空闲及审核剩余时间；前后状态/文件再次比对。不构造Progress、不获取维护锁、不保存新证据、不加载镜像、不续审核、不停启服务。仅支持--check及可信manifest摘要，不开放apply/recover/finish。

8项隔离Linux测试通过：30文件全部核验并成功加载组合模块、每个文件逐一篡改拒绝、错误清单摘要、缺文件、多文件/目录、可写文件、符号链接及apply命令拒绝。使用实际交付文件与权限；容器主机名为测试设置，未运行远端check或真实服务器整体流程。临时容器已清理，git diff --check通过。

仍待：将固定工具与候选运行包/镜像交付服务器后运行只读check，解决实际前置条件；完成Linux密钥保护/完整身份库核验，再开放经过验证的维护入口与上线后验收。修复尚未上线。本次按阶段提交，不增加小步标签，也未构建手机安装包。
