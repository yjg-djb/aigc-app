# 实际公开配置绑定与核验器

新增 `ops/mobile-candidate/session-review-runtime-binding.py`，提供Host的verify_public_files、verify_effective_units及已验真baseline_units输入。无CLI和写入操作。可信common/derive/units模块仍须由生产加载器验真后提供；本组件不替代整条控制链加载器或维护授权。

verify_public_files由固定派生器逐项验真当前82个公开文件，再逐字节核对固定新候选82个文件。verify_effective_units同时核对：基础unit与80-theme摘要、目录仅有80/90两份配置、90内容与固定旧/新模板一致、实际FragmentPath/DropInPaths、NeedDaemonReload=no、准确ExecStart/ExecStopPost及ignore_errors=no。缺少必要命令、额外命令、重复属性或错误启动参数均拒绝。恢复单元为空的ExecStopPost允许systemd省略该字段，主单元不得省略。

## 本轮服务器只读采样

通过既有SSH连接，只读取得两个实际unit、80/90配置和systemctl show输出，未修改服务器、未获取维护锁或调用服务操作。实际3条启动/恢复命令均指向management-20260913-v2，两个单元NeedDaemonReload=no。固定基准摘要如下：

| 文件 | SHA256 |
| --- | --- |
| 主unit | bcb2c63d586c73c3ad406055e1debcdff1fa545503971be434aefdb5612ef109 |
| 主80-theme | 72e3b2b97a05d3d2ed95f747ca47c84f2d3c550e2335dc456dfaa1983f28a8ec |
| 恢复unit | 6b2a959d512faafd935cf3cd5bb590d07473d92b5b531d0149548acc18229438 |
| 恢复80-theme | a99858e7ef5a2f1e57ec151d62f906a4b9a6c528b651112d39d600810b835914 |
| 主90配置 | 864087c6675e862ebfe2923551e61e174e07164ecd98477aff200eb7cbbca5fe |
| 恢复90配置 | c4c180008d757d7baf838710bd7e9e8ba80c98c50c87eb861bc62481d3961375 |

## 隔离验证

scripts/rehearse-session-runtime-binding.py 共15项Linux测试通过，使用本次实际公开unit字节/输出及先前验真的82文件快照，实际Linux安全文件读取；systemctl输出为采样重放，新候选输出为固定路径替换后的测试数据，不是新候选线上验收。

覆盖：当前实际字节/输出、新旧全部公开文件一致、新候选有效路径、旧/新文件改动、基准unit改动、额外配置、磁盘新配置但生效旧命令、待reload、错误命令、缺少主ExecStopPost、恢复单元额外ExecStopPost、重复属性、ignore_errors改变、符号链接。

使用固定Python镜像及既有无网络/无宿主挂载/只读根/无capabilities限制，8份公开输入置于/work/src，运行python -I -B /work/src/rehearse-session-runtime-binding.py。测试完成后执行器已按ID/标签删除临时容器。

## 首次直接复核被拒绝，授权后已完成

之后计划将本地session-review-unit-switch.py与session-review-runtime-binding.py通过标准输入传给47.115.73.81，在sudo python -I -B中仅加载定义并调用verify_effective_units('before')，不写文件、不获取维护锁、不修改服务。自动审批拒绝了该操作，理由为“本地私有源码通过SSH发送到未明确获授权的远程主机并以sudo执行，源码外传尚未授权”。命令未执行；不能把本轮隔离通过写作同一核验器的服务器直接通过。没有换路径重试或绕过。

随后用户明确答复“允许，继续下一步”，授权上述两份源码传输及一次只读内存执行。2026-09-20 21:22:30（北京时间）已执行成功：2个服务、4份基础unit/theme摘要、2份90配置与3条实际生效启动/恢复命令核对通过。服务器端先验真既有deployment-common.py摘要，再从标准输入加载两份本地模块定义，仅调用verify_effective_units('before')。结果见 [原始核验输出](./session-runtime-binding-live-evidence.json)。

本次没有将源码写入服务器文件、获取维护锁、修改配置或停止/启动服务。直接通过仅覆盖当前版本的公开服务配置及生效命令，未调用verify_public_files核对尚未上传的新候选，也不是应用健康、审核证明有效或可重启的证明。主机适配其余部分（授权、真实健康/入口、跨用户执行连接）仍待完成；没有部署、审核调用或安装包构建，30/90天未上线。此次明确授权已用于该次核验，不解释为维护、部署或后续任意源码传输授权。
