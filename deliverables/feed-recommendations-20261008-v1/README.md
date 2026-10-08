# 推荐服务部署：第一步

本包已完成本地验证，尚未在服务器执行。仅准备新镜像，不停服务、不写数据库。

1. 将 `feed-recommendations-server-20261008-v1.tar.gz` 原文件上传至 `ido-staging-app-01` 的 `/home/ecs-user/`，无需自行解压。
2. 打开 `01准备推荐服务器镜像.txt`，整段复制到该服务器终端执行一次。看到 `feed-recommendations-image-launched` 表示已启动后台任务，不代表部署完成。
3. 使用 `02查看镜像结果.txt` 查询。构建任务仍在 running 时稍后再查看进度，不重复启动。
4. 返回状态和最后日志。成功标志是 `ExecMainStatus=0` 且日志中出现 `feed-recommendations-image-built-not-deployed`。下一步依据该回执制作三张推荐表安装、每日清理与服务切换包。

上传失败或出现 failed 时保留输出，不能把旧包和新命令混用。当前功能开关仍关闭，线上展示不会因本步发生变化。

- 工具提交：`18f3e40077fff96230ba8103205dc2609b50b50b`。
- 功能提交：`93d1177402dfb98ed30a0793001a97b095d7cb92`。
- 上传文件：75749 字节。
- SHA-256：`cb1961ebf9c3a8398e18591f94ea7e63a5872250a2a3eded7567a417e4d8b7e8`。
- 回执位置：`/var/tmp/ido-feed-recommendations-image-18f3e40077ff/receipt.json`。
- 本地 13 项部署检查、完整服务隔离启动、实际归档解压及摘要校验通过；详情见 local-validation.json。

完整来源、风险边界和下一阶段门槛见 `ops/feed-recommendations/README.md`。本包不构建手机安装包；首页播放按钮的客户端更新需要对应的新客户端版本。
