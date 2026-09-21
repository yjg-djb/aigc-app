# 0123候选镜像：订单到期业务验收

修改前标签 `checkpoint/expiry-image-before-20260921`。镜像固定为 `sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e`，源码为 `7b4a76a12a5a825b362c9db66dc986a0ec499c84`。

入口 `scripts/rehearse-expiry-api-image.py --local-synthetic`，测试业务代码直接从此镜像导入；仅复制探测脚本、合成支付夹具及独立 Agent 任务表DDL，不覆盖镜像 server 源码、不重建镜像。使用已有固定 PostgreSQL 镜像、独立 internal 网络、tmpfs 数据库，无宿主端口或目录挂载，非root运行业务探测。

## 实际结果

初始化并完整核对0123的123条迁移账本。在镜像内组装实际 Alipay runtime/scheduler 和真实 PostgreSQL repository，未发起 APP 请求：

- 存在 pending 支付且查单已 dead_letter 的到期订单，被后台自动取消。
- 未到期订单、已付款订单保持原状态。
- 库存只释放一次，再执行到期任务返回0。
- 原查单历史保持完整，没有重置 dead_letter 或伪造支付失败。
- 注入合成的可信迟到付款事实后，订单保持 cancelled，付款记录为 paid，异常为 late_succeeded；履约单仍 cancelled。
- 重复付款事实被识别为重放，库存未再次释放，到期生命周期记录只有一条。
- 合成渠道调用记录为空，真实支付/退款/审核调用0次。

演练退出码0，报告 image-0123-expiry-accepted；本次容器和网络全部清理，Node ESLint及git diff --check通过。

## 发现与修正

首次因只读容器不能接收 docker cp 的测试脚本而停止并清理；探测容器调整为一次性可写层，保留非root、cap-drop=ALL、no-new-privileges，无宿主挂载。

随后完整0123初始化发现缺少独立 `agent_runtime_tasks` 表。该表由 Agent 自己的0003迁移管理，不在APP的123条账本中。按已有0123集成验收的真实前置依赖，补齐该独立DDL后重跑通过；没有修改业务迁移、跳过schema门禁或改动线上数据库。

因此上线预检必须同时核对APP完整账本和Agent任务存储，不能用“123条一致”替代全部数据库依赖检查。

## 尚未覆盖

这是固定镜像内的0123业务组件运行证据，不是带真实密封凭据、独立身份服务、存储、反向代理及全部worker的完整staging host验收。到期时间使用合成已到期数据，没有等待现实30分钟，也没有真实支付渠道回执。

下一步准备针对当前线上绑定的镜像替换交付、完整配套配置预检及停写/备份/切换/恢复步骤。线上尚未更新，未构建新的手机安装包。
