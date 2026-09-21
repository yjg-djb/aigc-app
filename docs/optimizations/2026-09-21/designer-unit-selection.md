# 0138 固定服务配置选择

主线位置：完整升级演练中的生产服务选择接线。基线 `e6f369b3e`，检查点 `checkpoint/designer-unit-selection-before-20260921`。没有执行线上选择、启动、数据库变更或安装包构建。

新增 `maintenance-selection.py`，按源码摘要验证并私有加载现有 session-review-unit-switch 的原子替换算法。历史文件不变，只在私有模块中固定源目录为 order-expiry-20260921-v1，目标为 designer-orders-0138-20260921-v1；同时固定目标清单摘要 `65468ceadc63c9804df42b10634d42ceddd77e61fdffd9122d970efcff67f188` 和镜像 `sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55`。目标清单摘要已与本地准备件核对。

选择前要求同一计划的真实维护日志已为 migration-complete、租约有效、维护窗口有效、入口/运行时均停止、交付和备份核验成功，以及数据库新鲜回读明确为同身份的 0138 target。先持久化选择意图，再检查两份 unit/drop-in 的既有内容，随后分别原子替换并 fsync。只支持向固定新目录前进，不提供回退旧目录方法。两份文件部分完成时可继续向前；陌生文件内容禁止覆盖。最后 daemon-reload 并核对系统报告的文件路径与重新加载状态，不执行 start/stop 或开放入口。

`tests/ops/test_designer_unit_selection.py` 在隔离 Linux 中通过 6 项测试：两份真实文件替换及不重写重放、第一份替换后中断恢复、source/unknown 数据库拒绝、窗口/停写/备份/交付失败拒绝、第二份文件异常时第一份不修改、Progress 漂移拒绝。文件权限、原子替换、fsync 和 Progress 使用真实实现；systemd、数据库回读与交付提供者为受控输入。

尚未验收生产宿主组合。实际加载器必须提供核验过的基准 unit/theme 内容，并把各检查接到真实实现；尤其窗口和备份验证必须兼容“两个 drop-in 部分切换”的恢复状态，不能直接拿硬性要求旧 units 全部保持不变的 MaintenanceFlow.guard 当作选择阶段窗口回调。运行时 state.json 的旧/新模板转换、实际主机凭据、服务启动/失败恢复仍待接线。不可因本文件测试通过就调用线上启动。
