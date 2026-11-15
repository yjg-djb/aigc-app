# 0149 统一候选准备入口与 Windows 独立保管

本段把已经通过本地验证的 API、Agent 构建器接到同一准备流程，绑定同一份旧运行目录、同一固定业务源码、后台网页及恢复接收公钥。**这是 C 的准备部分；C 完整执行包和 D 整包演练仍未完成，不能单独用于切换服务。**

遵循[经验教训与规则](../../docs/handoff/经验教训与规则.md)，尤其 R3 服务器命令由用户执行、R4 不输出或提交密钥、R8 不合成现场回执、R9 构建不代表上线。本段没有服务器操作、数据库写入、付费调用或移动安装包构建。

## 已实现的入口

`host_release_prepare.py` 仅接受固定主机、root、隔离 Python 和 `prepare-release` 操作。27 份封存代码及 4 个输入逐字节固定；读取后复制进新的 root 私有作业目录。它直接运行封存的两个构建入口，不能通过传入任意构建结果 JSON 跳过构建。后台网页使用已经审查的固定构建，没有重建或改 UI。

顺序是：认证历史发布及 110 个旧文件 → 核对旧 owner、备份和 review33 留存的核心来源 → API 同级构建 → Agent 降层与候选构建 → 派生 0149 配置 → 绑定后台资源 → 112 文件落盘回读。每次跨阶段重新检查完整旧文件、原构建上下文及 Docker 引擎身份；候选镜像 ID、标签和 Config/RootFS 也重新核对。两种候选和网页必须同属业务源码 `5b8f22741c25ff07b4ed0a75aa5667d47695ba01`。

API 的 137 项账本取自候选镜像中的迁移代码，不能当成服务器数据库的已安装账本。候选输出始终记录 `deploymentReady=false`、`completeExecutionPackage=false`、`independentRecoveryCustodyVerified=false`；准备时也没有取得贯穿整个发布过程的维护锁。

每个构建前保存意图。失败时保留作业、构建日志和已经完成的候选，不自动重试、不自动清理、不回滚数据库。子进程超时只表示结果未知，不能断言 Docker 后台工作已经停止。最终执行包必须包住这个入口并完成维护控制，当前没有新增服务器执行命令。

三个核心域的来源接线与本轮验证见[核心来源认证](core-control-sources.md)。其余宿主域尚未认证，不能据此宣称完整停写；上述 27 项是更新后的当前代码封存数量。

## Windows 独立保管位置

用户已选择当前 Windows 电脑。实际位置为：

`C:/Users/pp/AppData/Local/IDO/Recovery/launch0149-20261116-v1`

目录限制当前用户、SYSTEM 和管理员访问。私钥只以当前用户 DPAPI 密文保存在 `recipient-key.dpapi`；恢复材料以 RSA-OAEP SHA-256 包装 AES-256-GCM 密钥，再以认证密文保存。发布输入只包含接收公钥及其摘要。这里实现的是**文件内容加密**，没有宣称已开启 NTFS EFS 或整盘加密。

DPAPI 采用用户范围，没有启用本机所有账户可用的 machine 范围；一般依赖当前账户和电脑的恢复条件。因此，仅复制 `.dpapi` 文件到另一台电脑不等于可恢复。规则依据：[微软 DPAPI 文档](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)。加密与签名使用库提供的 [RSA OAEP/PSS](https://cryptography.io/en/latest/hazmat/primitives/asymmetric/rsa/) 和 [AES-GCM](https://cryptography.io/en/latest/hazmat/primitives/aead/)。

每份密文和签名回执绑定部署 ID、本次操作 ID、材料用途、检查点摘要及一次性挑战。错误公钥、密文篡改、检查点变化、签名变化和重复挑战均拒绝。签名在密文落盘后重新读取、重新解密及实际内容验证通过后生成。整个过程不把私钥或解密材料打印到聊天、日志或仓库。

当前已在实际 Windows 用户下完成合成材料的加密、持久化、重新解密和签名验签。**尚未接收任何生产 journal key 或备份解密材料，也没有完成生产双库独立恢复。** `verify_payload` 必须由实际恢复流程提供；不能将固定 `True`、单纯验签或本轮合成材料成功当成数据库恢复成功。

接收公钥 ID：`f046915c817e6b1ed50f6b435e0408da297d0fe78d5caf7716512ce370344dbd`。公钥文件 SHA-256：`7877c484480cb8d5a94e065c1ccfb6be1ddbee784b7b320d43cf2a7d03cf1295`。更换接收密钥必须更新固定输入并重新验证；初始化命令拒绝覆盖已有目录。

## 本轮验证及限制

- 正式路径 36 项测试：20 项准备流程与拒绝分支、16 项加密/Windows DPAPI 测试，无跳过。
- 统一准备回放产出 112 文件，8 项一致性检查通过；实际读取候选代码账本。检查工具沿用 “sealed database ledger” 的输出措辞，但本轮输入不是服务器数据库。
- 回放明确使用历史本地 API/Agent 构建结果及认证夹具；没有重跑未修改的镜像构建器，没有查询或重新启动那些历史镜像。它不是 D 整包演练。
- 宿主入口在当前 Windows 机器正确拒绝，未创建宿主作业。生产 Linux 上的准备入口、真实 167 层 Agent、当前服务状态均未执行或重新证明。
- 初次开发验证中，沙箱 ACL 校验拒绝；实际用户路径通过。另一个测试发现把网页绑定前校验器误用于绑定后状态，已改成输出清单和摘要核对。两次失败保留在证据摘要里，未修改旧校验器。

原始日志与结果：[本段验证记录](release-prepare-validation.json)、[准备回放](release-prepare-evidence/replay-evidence.json)、[Windows 保管验证](release-prepare-evidence/windows-custody-validation.json)。

## 下一段的唯一主线

将这个准备结果交给实际维护控制器：补齐生产 systemd/写入方来源认证及旧 owner 交接，接入真实 journal 与双库备份的 Windows 独立恢复，然后用最终统一入口跑同路径整包成功和失败演练。原组件没有变化时不重复其独立演练，不增加无关优化。已通过的本地 owner 发布流程仍含夹具，不能通过删除 `fixtureOnly` 标记充当生产实现。
