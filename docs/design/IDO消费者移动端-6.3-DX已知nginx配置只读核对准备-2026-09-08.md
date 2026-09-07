# 6.3-DX 已知nginx配置只读核对准备

2026-09-08，北京时间。承接[DW公开运行包与独立Linux接收](./IDO消费者移动端-6.3-DW公开运行包与独立Linux接收-2026-09-08.md)。本阶段完成针对已定位配置的只读核对工具和可复制命令；尚未收到实际服务器配置投影，没有生成或应用站点变更。

## 固定读取范围

`inspect-nginx.py`默认预览。显式`--collect`须先匹配Linux、主机`ido-staging-app-01`和真实用户`ecs-user`，其他主机或root账号不能绕过。依据用户00:25回执，仅读取三个已知文件：

1. `/etc/nginx/nginx.conf`
2. `/etc/nginx/sites-available/default`
3. `/etc/nginx/sites-available/ido-staging`

另对`sites-enabled/default`和`sites-enabled/ido-staging`执行lstat/readlink，比较是否仍指向已观察到的两个目标，不跟随这些链接读取。目标变化、不可见或不是预期链接时明确报告待核对。

逐级保留目录描述符，要求root拥有、不可被组/其他用户写入；配置须是root拥有的普通单链接文件，禁止组/其他用户写入。读取前后核对文件身份、权限、长度、时间及目录路径；拒绝链接、FIFO、硬链接、错误所有者、过大输入和读取中替换。单文件64 KiB、三文件总读取上限192 KiB；采集与读取检查点共享10秒预算，输出上限64 KiB。底层文件系统调用仍可能受主机I/O状态影响，不宣称逐个系统调用都有硬超时。

## 输出内容与保留的未知项

工具在内存解析有限的指令/块结构，保留http/server/location/upstream上下文和行号；支持普通注释、引号、分号及嵌套。只投影实际路由核对需要的字段：监听、字面域名和路径、静态代理目标/URI、部分固定转发头与TLS校验设置、include和证书/密钥/CA路径。proxy_pass的URI是否为空以及末尾斜线分别保留，避免后续差异审查误改转发路径。

认证头、自定义头值、带userinfo/query/fragment的代理地址、内联密钥、变量/复杂表达式、未知指令值及未知块正文不会原样输出。正则或转义位置标为需要人工核对；语法超出支持范围时，该文件明确失败，不把遗漏当成没有冲突。失败只输出固定文件路径与固定错误类别，原始异常和配置正文不输出。

include和证书相关值仅是路径引用：不递归读取include，不读取证书、私钥、续期配置、日志或环境；不运行nginx、systemctl、Docker、网络请求或任何配置中的命令。未知配置结构不代表恶意，只表示本工具不能给出完整投影。

Nginx由简单指令和嵌套上下文组成，include还可引入其他文件；磁盘内容变化也不等于运行中的worker已加载。[Nginx配置结构与重载说明](https://nginx.org/en/docs/beginners_guide.html) · [include定义](https://nginx.org/en/docs/ngx_core_module.html#include)。代理URI转换须结合实际location与proxy_pass审查，[proxy_pass官方说明](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)。本工具不替代nginx自身语法检查，也不判断正则/域名选择的全部优先级。

即使三个文件投影全部取得，结果仍保持：

- `scope=three-known-disk-files-only`
- `loadedConfigurationVerified=false`
- `routingConflictsResolved=false`
- `renewalOwnershipVerified=false`
- `deploymentReady=false`

因此实际服务器回执仍是下一步需要的新证据，不能把本地合成配置测试当成远端配置已核对。

## 可交付命令与验证

可复制命令位于`.tmp/verification-6.3-DX/remote-nginx-readonly.txt`，15360字节。全文粘贴到目标已有`ecs-user` Workbench终端即可，经Python stdin执行，不上传脚本、不需要sudo、不写服务器文件。返回最后一行JSON文本即可，无需再截图已有规格、块存储或暂无数据的内存历史。

| 项目 | 结果 |
| --- | --- |
| Windows专项 | 19项中14通过，5项Linux文件边界跳过 |
| Linux专项 | 19项全部通过；私有mount/net namespace中的`/etc` tmpfs，宿主nginx未读写 |
| 实际Windows CLI | 默认预览无采集；`--collect`目标拒绝、退出2，配置未读 |
| 仓库检查 | 架构、移动端规约和gateway runtime lock通过 |
| 远端执行与回执 | 尚未执行，尚未收到；旧00:25元数据保持已接收，不重复索取 |

本批测试覆盖结构/行号、注释和引号、常见敏感字段省略、未知块、引用不读取、正则/变量待审、代理URI和upstream保留、输入/嵌套/输出边界、失败不泄漏、预览/目标先验，以及实际Linux文件/目录所有者、权限、链接、FIFO、硬链接、替换和读取中变化。

采集源码SHA256：`d2fa82a2abe920f62461116d97d88b661ebe9844ef695e7359ddcc97d15d1bf3`。
可复制命令SHA256：`1aa4c76afc2f9722bec0922194803aee11d25e453d4acda4d848077e7643cd1e`。
日志和命令回执保留在`.tmp/verification-6.3-DX/`。这19项不与DW收到代码的205项相加宣称产品完成量；既有运行模块、DW/DQ/DL制品保持原样。

## 后续顺序

取得实际投影后，先核对当前虚拟主机、include覆盖范围与两个候选前缀冲突，再列出最小nginx差异、后端TLS信任/SNI、原站点回退及验证步骤；必要的include只在识别到精确引用后继续限范围读取。公共证书和续期责任、目标systemd255完整加密启动及默认Docker连接、镜像接收导入、异地恢复、持续容量/费用仍需实际环境证据。

浏览器连接条件未改变，不反复调用同一超时通道；用户醒后可恢复可交互Workbench，或执行上述一段命令回传JSON。此前收到的截图和元数据已用于缩小本次范围。

大规划仍在本人双平台主App工程候选准备。当前主AppBuild ID/双平台设备验收、真实AI与国内交易、公开发布尚未通过；不因采集工具完成提升这些关口状态。按最新授权持续至北京时间8:00汇总，届时明确列出已完成的小阶段、宏观交付位置和需要用户配合的实际环境步骤。
