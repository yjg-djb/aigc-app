# 0149 宿主只读预检

本工具用于取得服务器当前事实，供后续发布方案核对。遵守[经验教训与规则](../../docs/handoff/经验教训与规则.md)：服务器命令由用户执行；不重复旧切换，不自动恢复或启动旧服务。

将本次已核对摘要的 `host-preflight.py` 放到目标宿主后，由用户执行 `python3 -I -B <脚本绝对路径>`。脚本无参数，仅接受 Linux root、主机名首段 `ido-staging-app-01`。目录和部署 ID 在代码内固定；遇到新的运行目录，应先审查新状态再更新工具，不能通过参数跳过。

输出一个 JSON，包含观测时间、工具自身摘要、六个容器和实际镜像、运行模板与原完成/构建回执的相互绑定、准入记录、最新两份每日双库备份回执摘要、定时器、磁盘，以及注销日志目录和 key 文件元数据。缺失或不一致逐项列为 `blockers`，退出码 2；采集一致退出码 0，仍需发布审查。首次尚未安装独立注销日志时出现 journal/key 缺失是待准备事实，工具不会创建目录或凭据。

Docker 指令只使用固定本地 Unix socket 的 `container inspect` / `image inspect`，字段投影不包含环境变量；systemd 只 `show` 固定单元。脚本不调用 SSH，不读密钥内容，不读数据库行，不创建容器，不启动/停止服务，不写宿主文件。输出不会包含任意异常详情、命令 stderr 或原始环境。

以下边界始终显式为 false：正式发布完成、原发布链认证、全部写入方已停止、journal 内容认证、新 coverage 对应的双库备份核验。模板记载 0148 并非读取了实际数据库；准入文件存在并非 HTTP 路由验收；历史备份回执记载还原成功并非本次重新取回密钥和恢复，也不是 0149 停写后基准备份。此工具不能作为切换控制器的唯一门禁。

本地测试：`python -I -B -m unittest discover -s ops/launch-release-20261112 -p test_host_preflight.py -v`。测试合成输入与实际旧 runtime 格式；Linux 独立测试验证真实文件权限/符号链接/硬链接/长度限制。测试通过不代表已在目标宿主执行。

2026-11-14 v2 修正：真实服务器首次采集暴露 Docker 缺失 Health 键和 timer 不具备服务进程属性的解析缺陷。容器 inspect 改用 Go template 的 `index` 安全读取可选 Health；timer 只查询并严格要求 LoadState/ActiveState/UnitFileState，service 另要求 Result/ExecMainStatus。缺失关键字段仍拒绝，不把所有字段变成可选。旧 v1 命令已作废，不能重跑。

另外有真实 Docker 回归 `test_host_preflight_docker.py`：显式设置 `IDO_PREFLIGHT_LOCAL_DOCKER_TEST=1`，仅在 Windows Docker Desktop 的已核验本地 context 运行。它在实际无 healthcheck 容器复现旧格式失败，在实际有 healthcheck 容器对照正常状态，再验证修正；临时容器没有网络或宿主挂载，按唯一归属标签核验后清理。普通测试不会自行启动这些容器。
