# 购买更新：已存放运行文件，核对当前主机绑定

用户截图回传 `purchase-runtime-staged-not-activated`：90 文件、目标清单和新镜像摘要与交付一致。数据库写入、服务启动和手机构建均为 0。这是用户现场证据，未独立通过 SSH 核验；不可称为购买服务已上线。可见字段记录在 `purchase-runtime-staging-observation.json`。

目前缺口是升级入口还没有绑定当前主机的实际维护记录、生效配置与其他写入者核验。此次只补第一个可现场执行的检查，不把任意当前记录自动当作已审核的维护基线，不提供停服或迁移入口。

源码提交：`c25ff266f9b0ce2b828f9c2fd4d6643a86b14010`；检查点：`checkpoint/purchase-host-preflight-20261006`（基线 `f5c0e55468e4d777efebc95a63904d173f5a0516`）。

## 交付

- 脚本：`purchase-host-preflight-evidence/purchase-host-check.py`，27,254 字节。
- SHA256：`7ba821bb4e96f60f0c9d725e109c01037d24c1d1670a2c862329224feceb8bd9`。
- 命令：`RUN-PURCHASE-HOST-PREFLIGHT.txt`。
- 来源：上述提交中的 10 个模块，逐个摘要写入 `purchase-host-preflight-evidence/handoff.json`；不从当前未提交文件打包。

先上传脚本到 `/home/ecs-user/purchase-host-check.py`，再运行命令。命令在内存中核对脚本摘要后执行同一份字节，避免验证后重新打开用户可写脚本。后续只有临时 Docker 客户端配置目录，不安装代码、不解密凭据、不运行 SQL、不写业务数据、不修改服务或 Progress。维护锁只打开已存在的文件，不创建新锁或新日志。

检查复用当前 90 文件派生和 RuntimeBinding/StateReader/RuntimeHealth：完整当前公开运行文件、systemd 生效命令与固定 drop-in、候选文件与镜像继承关系、候选入口关闭、当前六个容器和现有 HTTP 健康。持有原维护锁，前后复核原 Progress 字节和运行状态。输出只包含状态、阶段、摘要、版本号与是否验证；不输出私有日志内容或凭据。

成功状态是 `purchase-host-preflight-observed`，并保持 `executionReady=false`、`allWritersVerified=false`、`reviewedForExecution=false`。它不证明实际所有环境变量、schema、全主机写入者、当前业务空闲、新鲜备份恢复或真实购买已经通过。错误输出保留阶段和固定代码，避免泄露原始异常数据。执行失败不修改现场来强行通过。

## 本地验证

- Linux 9 项测试通过：真实文件和 flock；systemd、Docker 和健康提供者使用明确夹具。覆盖锁占用、缺锁、已有购买尝试、配置或候选漂移、候选已开放、错误镜像、健康失败和检查中日志漂移；原日志不写入，输出不含私有历史内容。
- 最终单文件交付在 Linux 中加载全部 10 个真实模块并验证 5 个算法摘要。使用固定本地旧快照、实际镜像回执及管理网页，再派生 90 文件，与已上传归档逐字一致；部署 common 摘要一致。
- Python 和 Bash 命令语法检查通过。上述检查不替代当前服务器执行结果。

下一步用现场结果固定维护基线并完成实际写入者/执行入口绑定，然后按已有流程停写、备份及恢复验证、安装购买配套结构、切换服务，最后验收一个现有作品。只做购买主线，不重新构建镜像、修改 APP 布局或构建安装包。
