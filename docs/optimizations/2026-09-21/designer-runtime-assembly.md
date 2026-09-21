# 0138公开运行时组装与已有镜像核验

源码提交 `14a252203a97643712066493541c132ec7f7b783`；前置检查点 `checkpoint/designer-runtime-assembly-before-20260921`。本地交付目录 `.tmp/business-release/designer-runtime-20260921-v2`，84文件（82个清单内文件、清单、拒绝执行的deploy.py）。未上传、停服、迁移、构建镜像或手机安装包。

- 父清单：426b0e8e90f0421c72b4cdf6e3374133b62970816ced53728016c0b4bcf3f4e5。
- 新清单SHA256：de7a0d3e32417336f55e175872af169dfa3ff7ce544fcde81f21ff689a9e2f24。
- 新模板SHA256：1c5a0254779cae80d608892fa9ba0737ec049f6f5b81974525d89ed75c9c5b50。
- 复用API镜像：sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e；业务源码7b4a76a12a5a825b362c9db66dc986a0ec499c84。

## 修正与不变量

组装真实模板发现OSS原超时为30000ms、overlay原默认5000ms，绑定器会拒绝冲突。已移除该默认值，将超时列为必需输入，在完整模板里显式继承AGENT_APP_OSS_TIMEOUT_MS。既保留现网值，也没有放宽绑定器冲突拒绝规则。

派生前核验父清单和全部80个文件，加入0138启动器与资源绑定模块，两个模块均置于operations和release目录。新模块以只读bind挂载到 `/designer-bind-resources.mjs`，与 `/candidate-start.mjs` 同目录；禁止自动创建宿主路径。模板启动资源、公开API配置、runtime planner模板摘要及新文件清单一起更新。除明确overlay字段和新挂载外，其他服务、API镜像/网络/权限、支付配置和审核字段保持原值；不延长任何历史期限。

没有沿用原image-only部署入口。输出deploy.py只返回DESIGNER_0138_MIGRATION_OPERATOR_REQUIRED，清单仍标记deploymentReady=false。实际部署必须使用配套的迁移维护流程。

## 实际检查

11项启动器/资源绑定/overlay测试全部通过；ESLint和差异检查通过。独立核对新清单中82文件的长度和摘要、14个启动资源、模板摘要与planner绑定，以及operations环境与模板环境完全相等。使用组装后的真实非秘密环境和合成帧完成启动绑定，数据库与存储身份保持同源，超时为30000ms。固定提交后二次生成摘要相同。

已有镜像在本机以network=none、read-only、cap-drop=ALL、no-new-privileges运行一次性Node检查：0138迁移模块加载成功，共127条；离线校验器可加载。bootstrap、host profile、offline checker及commerce repository四个文件SHA256与本地对应源码逐一相同；Git比较该镜像源码提交至当前server/package/lock也无差异。临时镜像检查容器使用--rm退出清理。

这些是组件与文件配套证据，不是该完整运行时的真实启动或外部资源验收；未将上一轮215项源码测试说成新镜像全套测试。

## 主线位置

本地完整公开运行时准备完成。下一项：真实私有资源只读核验、真实目标数据副本迁移演练，然后准备具体迁移维护与恢复操作。仍需检查届时有效审核、全部共享数据库进程兼容性、私有对象读写和店铺付款后下载。线上0123保持不变。Git只回退源码；未承诺可用旧0123镜像读取升级后的数据库。
