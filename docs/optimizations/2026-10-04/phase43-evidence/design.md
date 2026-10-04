# Phase43：定制购物车删除恢复（暂存计划，不是部署）

保持 DesignerCartPanel 从 return ScrollView 到 Action/styles 的全部字节；仅重组非可视状态和事件。沿冻结 phase42 typed client 提供 removeReceipt / confirmRemove，旧 remove 仍组合二者。这里读操作仍是 POST operation:list，不称 HTTP GET。

单个 binding 的局部 controller 持有冻结的原 item.id、revision、idempotencyKey 与已验证 remove 回执；每次已提交焦点生命周期拥有独立 lease、绑定 typed client 和互斥请求。账号/真正卸载不持久化；focus 和 Suspense 重连不自动重发 remove。

现有“重新加载”按钮保留 JSX 的 setAttempt 表达式：对应事件的业务语义明确改为显式恢复。无未决删除时读列表；有未决删除时恢复原命令，收到精确回执后仅 list，采用这一次验证过不存在原项目的列表。未知结果不能只凭普通 list 缺少项目释放原 key。原项目即使已从列表消失也不依赖其卡片按钮才能复查。

服务端 designer-cart-service 先核已有 receipt/fingerprint，之后才核 remove row.revision；CART_VERSION_CONFLICT 在 DELETE 和 receipt INSERT 前抛出。仅首次当前请求 exact server409/AI_DESIGNER_CART_VERSION_CONFLICT 且没有 earlier unknown/receipt 时可进入明确拒绝的只读刷新阶段。刷新通过后允许用户重新选择；刷新失败保留只读恢复，不再次发旧 remove。未知后的409仍保留原 key。

基线先用真实 Panel + ScreenFocus + typed API + typed cart client，只有 Native/HTTP/会话凭证是合成边界。原始失败日志与后续通过日志分别保存，不把旧夹具失败当业务红测。
