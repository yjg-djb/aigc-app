# 已保存作品与展示来源：固定服务端更新

> **最新进度：新证书已在服务器准备成功，恢复命令已就绪，服务尚未恢复。** 用户回执 `tls-renewal-staged-not-installed`，生效文件修改/服务启动/数据库写入均为 0；实际加密保存和回解比对通过。新证书至 **2026-12-31 01:09:44 UTC**，信任指纹 `646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946`，准备回执摘要 `c7b442f431341b98d48c3d20c7d6cdc0a56fa468011b98c9e0bb531dc0d83414`。
>
> **下一步执行[可直接复制的恢复命令](confirmed-work-tls-recover-command.txt)。** 前一条准备命令已经完成，不再执行。以下较早记录的“尚未生成”和“恢复命令待准备”已由本段更新；原业务修复版本仍未上线。

## 固定证书恢复交付（实际执行待回执）

这次恢复的是原草稿版本 API `24f573800b…` / Agent `c6217b934d…`，不重新构建镜像。校验用户实际准备回执及全部密文/备份后，协调替换内部 TLS、网关 CA、两个服务的证书指纹参数，以及停止状态中的信任指纹；保留旧版本的全部程序文件和两个数据卷。原初次接收凭据回执属于历史证据，不伪造新 bundle 摘要；新的运行信任以本次恢复完成回执为准，旧维护命令含旧指纹，后续必须显式接续新回执。

恢复命令使用单独操作目录、两个现有锁、30 分钟窗口和一次启动声明。先核对两个受理入口关闭、旧状态停止、卷未被其他容器使用及全部 90 份发布输入，再安装配套材料并释放 owner lock，启动旧服务一次。API/Agent、实际镜像、数据库身份、草稿 schema/结构、空闲任务、模板匿名读取和登录保护通过后才开放访问，并再查一次健康。

失败时关闭受理、停止本次服务，确认资源已停止且两个卷仍保留后恢复原配置与原信任指纹，状态 revision 继续递增；旧证书仍不满足 7 天门槛，因此**回退保持停止，不假称旧证书恢复了可用性**。若无法确认停止/配置回退则明确报告 `TLS_RECOVERY_CLEANUP_NEEDS_OPERATOR` 并保留现场，不再次启动、不删卷、不恢复数据库。旧失败交付的操作记录不修改。

最终文件 35,323 字节，SHA-256 `d190fea91c0bee6f03f08b7e5794b6f0a0c32fd8e3078b60c6db26f109b10223`。工具提交 `e6bafff73bd0ce06c89fa4275414ea9096590dc8`；检查点 `checkpoint/tls-recovery-before-20261002-b0ea93e71`；[机器记录及固定源码摘要](confirmed-work-tls-recovery.json)。源码为 `ops/designer-workspace/tls-recovery.py`，复制命令直接封装 9 个校验模块，不要求另外上传文件。

最终封装在隔离 Linux 中 **16 项测试通过，0 失败/错误/跳过**：真实证书校验、原子替换权限、状态修订、禁止重复启动、安装 5 个边界中断、启动失败、数据库/模板/健康异常、开放后异常和清理失败。封装模块被篡改时拒绝执行，89 个清单条目加清单本身共 90 文件的实际历史装载校验通过，Ruff 通过。测试发现并修正恢复工具读取卷标签层级的错误；门禁文件明确写入 0444 权限，避免被私有 umask 限制为 0400。

**测试边界：Docker/systemd/nginx/HTTP 和本轮密文解密传输在本地使用夹具；没有在测试中启动真实服务器，没有证明阿里云恢复成功。** 服务器准备回执已证明上一条命令的真实加解密成功，本次安装/启动仍待执行。恢复成功标记应为 `tls-renewal-old-runtime-live` 且 `admissionOpen=true`，之后还需独立外部 HTTPS 复核。未修改 UI、构建安装包或主动发起模型调用；服务恢复不等于真机和图像效果验收。

> **最新现场结论（2026-10-02 08:45 北京时间）：TLS 临期门槛触发，旧版本已选中并停止，服务尚未恢复。** 实际叶证书到期为 10 月 8 日 13:26:07 UTC，剩余 **6.528 天**，低于原校验器要求的 **7 天**；错误为 `TLS_LEAF_VALIDITY_WINDOW`，不是已过期。签发证书剩余 66.528 天。现场 `pendingPresent=false`、容器/网络为 0、数据卷为 2；`old-selected=true`、`cleanup-complete=true`、`recovered-old=false`、`complete=false`。这些更新取代下方旧诊断中“原因/选中版本/清理未知”的状态，尚无服务恢复证据。
>
> 原安装脚本生成 30 天叶证书，签发私钥仅驻内存，结束后未保留。因此需协调更换内部证书及信任绑定；不降低 7 天门槛，不重放原 `all/apply`。目前已准备[可直接复制的证书准备命令](confirmed-work-tls-prepare-command.txt)，**仅在服务器新建受保护准备目录，不安装证书、不启动服务**。

## 本次证书恢复准备

固定工具 `ops/designer-workspace/tls-renewal-stage.py` 将在已确认的旧版本停止状态下生成 90 天叶证书及 365 天签发证书。叶证书和供后续续签使用的签发私钥由现有 systemd 主机密钥加密保存；私钥不以明文写盘或输出。旧凭据、配置和停止状态保留受保护副本。保持部署锁、运行版本摘要、关闭受理、原 TLS 验证规则及已有数据卷检查。

最终封装文件 10,799 字节，SHA-256 为 `4a49af28f59e8d4059b1b2b08cc32a82fab0984476e97f8cf473fe7853d697b1`；命令自带固定源码和校验，不需要另行上传。检查点 `checkpoint/tls-renewal-before-20261002-c78b24198`。详细记录见 [准备材料与验证边界](confirmed-work-tls-preparation.json)。

8 项隔离 Linux 用例通过，另验证封装模块摘要篡改被拒绝；真实 OpenSSL、匿名内存文件及生产 TLS 校验器验证签名、域名、密钥匹配、有效期与 7 天门槛，Ruff 通过。**本地 systemd 加解密传输使用模拟；实际服务器命令会执行真实加密/解密比对。尚未在服务器生成或安装新证书，也未验证服务启动。**

下一步按顺序执行：

1. 完整复制准备命令到现有阿里云终端，取得 `tls-renewal-staged-not-installed`、`authorityPin` 和 `receiptSha256`；若报错，保留准备目录及输出，不重复运行。
2. 用实际新摘要固定后续操作，同步更新内部 TLS、网关信任、服务启动参数和停止状态中的信任指纹，再受控恢复已知旧版本。保持原失败记录，不复用已消费的启动声明；恢复命令尚待上述实际回执后完成。
3. 服务、镜像、数据库身份及 API/Agent 检查全部通过才开放受理；再交付尚未生效的作品归属 API，并恢复 C05/D05 与山形展示 P0 验收。
4. 补齐正常切换前的 TLS 启动条件检查，避免“运行时健康，停止后证书门槛阻止再次启动”。本项已列入计划，尚未实施。

本轮不改 UI，不构建手机安装包，不调用付费模型。准备命令会写独立准备目录，但不修改生效配置、数据库或服务状态。下方保留此前执行与诊断历史。

> **后续诊断回执：两次启动均停在 tls-input。** 主服务退出码 1；恢复 unit 显示信号 15；Docker 和签名服务 active。最近两次 runner 均 readyWasAnnounced=false、stopConfirmed=true，说明本次未进入业务启动，runner 自身报告已清理；截图缺少中间状态和完整操作记录，仍不能据此认定旧版本已恢复或操作 cleanup-complete 已完成。
>
> 固定 TLS 校验器要求叶证书至少剩余 7 天，这是待验证的原因之一，尚不能直接认定证书过期。[下一条证书只读命令](confirmed-work-tls-readonly.txt) 在主机内存中解密固定 TLS 密文，执行原校验器，只输出证书日期、错误码及简要状态；不会输出私钥。8 项真实 Linux/合成证书测试通过，未实际读取服务器证书，未修改线上凭据/校验规则/服务。
>
> 已确认流程缺口：切换预检验证当前健康与公开发布材料，却未重新校验启动 TLS；运行健康不证明下次启动仍满足 7 天门槛。后续须在停止服务前加入同来源 TLS 验证，并保留明确的 TLS 错误码。原封装交付未修改，不重放 all/apply。

> **10 月 2 日执行后更新：启动失败，当前不可用。** 用户实际构建、预检已通过；在 start-new 阶段出现 AI_DEPLOY_COMMAND_FAILED，尝试恢复后也没有成功回执。北京时间 00:13:32 独立检查 API 和 Agent 均为 HTTP 503。不能认定旧版已恢复、安全停止完成或新版已上线。
>
> 原更新命令已使用，下方命令只作为历史交付记录，**不要再次执行**。下一步执行[只读排查命令](confirmed-work-start-failure-readonly.txt)，读取服务、启动日志和固定操作记录，再制定恢复操作。实际新镜像派生的 90 份文件中，manifest/template 摘要与截图一致。原 35 项 Linux 用例中的 systemd 启动使用模拟，未验证真实服务器启动条件。

原交付时记录：2026-10-01 开始准备，2026-10-02 完成封装。现已执行但启动失败；当前结果以上方最新现场结论为准。手机安装包未构建。

## 更新解决什么

这份更新包含两轮修复：展示作品列表和试穿受理不再把未确认生成当作正式作品；新增读取已保存作品的接口及历史筛选，供客户端停止“生成展示时顺手保存”。后者还需要已修复的客户端，不能把服务器更新当成手机行为已完整改变。

仅更新 7 个 API 生产文件，来源 `2973b4a52b3dea32933df93b2e985b5130a0ecee`，包含前轮 `a831a1f4c`。父版本是已收到执行回执的 `c5adc5ad1` / API 镜像 `24f573800b…`。不改变 Agent 镜像或数据库结构；构建 API 后，既有服务组仍会依照原流程短暂停止并重启。

## 已完成的准备与验证

- 工具提交 `1a485f6af0d436fb56c38959b6665e2857ad1433`；检查点 `checkpoint/confirmed-delivery-before-20261001-bb78bede0`。
- 封装复用 `9c1a96eb7` 已交付的构建、备份、切换及失败恢复逻辑，更新固定父版本、路径和成功状态。20 个内置文件均有摘要；服务器先核对父镜像、清单和源码，禁止拉取镜像或安装依赖。
- 最终文件在隔离 Linux 中 **35 项通过，0 失败/跳过**：7 个生产文件篡改拒绝、旧版本变化拒绝、备份/启动/健康检查失败、一次恢复旧服务及恢复失败后保持关闭。90 个派生文件经服务 UID 1000 调用正式发布校验器通过，无网络或主机 Docker socket。
- 历史完整 API 源码加固定 7 文件的 **522 文件校验、模块导入及 workspace operator 检查通过**；临时校验器仅替换绝对根路径，这不是实际服务器镜像构建。
- 同一历史源码组合的 **20 项真实本地 PostgreSQL/HTTP/移动端客户端回归通过**：未保存来源拒绝、读取已有确认、52 件分页、原作品场景生成与重启恢复、作品列表和受理归属。外部模型、身份和对象存储仍为合成夹具，不能证明真实图像效果。
- 新文件 Ruff 和复制命令语法检查通过。测试环境初次加载无关 pytest 插件失败，改为只加载所需插件后完成上述 35 项；没有关闭产品检查。临时数据库已停止。
- 北京时间 10 月 2 日 00:02:59 起，既有服务 **11 项 HTTPS 只读核验通过**；这是更新前健康证据，不是新代码已上线。SSH 仅重试一次，8 秒超时。

[完整交付与摘要记录](confirmed-work-update-delivery.json)；[更新前 HTTPS 检查](confirmed-work-update-before-https.json)。前轮 305 项业务检查另见 [源码修复记录](../2026-10-01/scene-confirmed-source-read.md)，本轮不把重复验证累加为新增修复。

## 原交付步骤（历史，命令已使用）

1. 把 [更新文件](../../../.tmp/workspace-confirmed-delivery-1a485f6af0d4/ido-workspace-confirmed-update-20261001.py) 上传到服务器 `/home/ecs-user/`。
2. 在现有阿里云终端完整执行 [可复制命令](confirmed-work-update-command.txt)。此前工作区和草稿更新命令已经执行，不再重复。
3. 返回最终输出，用于核对实际新 API 镜像、manifest、template 和受理状态。成功标记为 `workspace-confirmed-live` 且 `admissionOpen=true`。

文件：`ido-workspace-confirmed-update-20261001.py`，80,828 字节。SHA-256：`1e5aebd2aa5ff5b9739c047cdf2c04dfdc3245b0eddb0081c1ca06120b92dc93`。本次采用手动终端是因 SSH 连接超时，沿用用户已明确同意的服务器配合方式，不是重新索取更新授权。

```bash
sudo -n python3 -I -B - <<'IDO_CONFIRMED_UPDATE'
import hashlib, sys
from pathlib import Path
p = Path('/home/ecs-user/ido-workspace-confirmed-update-20261001.py')
if any(q.is_symlink() for q in [p, *p.parents]) or not p.is_file():
    raise SystemExit('UPDATE_FILE_PATH_INVALID')
with p.open('rb') as f:
    data = f.read(131073)
if len(data) != 80828 or hashlib.sha256(data).hexdigest() != '1e5aebd2aa5ff5b9739c047cdf2c04dfdc3245b0eddb0081c1ca06120b92dc93':
    raise SystemExit('UPDATE_FILE_DIGEST_MISMATCH')
sys.argv = [str(p), 'all']
exec(compile(data, str(p), 'exec'), {'__name__': '__main__', '__file__': str(p)})
IDO_CONFIRMED_UPDATE
```

## 失败处理与后续

若显示 `CONFIRMED_UPDATE_STOPPED`、`workspace-restored-old` 或未返回终端提示符，保留输出和现场文件，先核对进度及恢复记录；不要盲目重复 `all`/`apply`。脚本会拒绝已有构建目录，防止覆盖失败现场。新版本启动/健康失败只尝试恢复旧版本一次，恢复也失败则保持受理关闭；不自动恢复数据库、不删除卷或既有数据。

服务器执行会先关闭受理并复核空闲，保存受保护的数据库备份，核对现有 schema，再切换。旧运行目录 `/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1` 及旧镜像保留；新目录为 `/srv/ido-mobile-candidate-v1/workspace-confirmed-20261001-v1`。Git 回退不能代替线上服务和数据库恢复。

已收到启动失败回执，先诊断并恢复服务，再做外部核验和真实账户的草稿→确认→作品→展示验收。客户端只读确认、分页和已批准 UI 修改继续等待明确的新包指示；原山形同模特展示 P0、真实耗时与图像效果保持未验收。
