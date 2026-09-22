# 单店测试管理权限登记

用户已明确采用一账号一家店，并允许按建议将19926587929接入“日常衣橱 · 体验店”。基线2e612c03b，回退点checkpoint/test-store-binding-before-20260922。

目标身份ido-store/077d967a-2aa1-4a5b-bc60-2f40357db25a；正式managementAccountId为e565e116-4134-54f5-b0f6-820319c2b069，与实际TypeScript输出一致。目标店2efaff24-4cd4-58a4-8401-06f2099347ff，固定体验目录slug。此次不把旧展示profile改为身份账号、不改stores.owner_id、不添加平台权限，不创建额外账号或修改密码/MFA。

入口ops/management/bind-test-store-host.py固定当前onboarding-web-v2的模板和运行态验证器。只读预检已确认指定身份启用、改密完成且OTP数量1；业务profile、management account及本次审计事件均不存在；目标店owner仍为空，当前没有跨店或平台权限。实际写入前重新核验，并在事务内核对当前平台管理员有效super_admin、目标体验店active且未绑定他人、指定身份无冲突；使用与正式management-account-repository相同的身份锁及事件键。写入仅为独立profile、单店management account和注明维护来源的不可变审计。不伪装成用户浏览器操作。

先导出业务库一致性在线快照，以AES-GCM加密并用systemd-creds host-key封存密钥；从保存文件恢复到无网络、无宿主挂载和无公开端口的临时PostgreSQL，校验所有表指纹。恢复副本实际执行登记事务，验证只有三条新增记录、其他表不变、目标店可访问、所有其他店不可访问、无平台角色、重复执行拒绝且副本数据不变；恢复容器退场后才派发一次线上事务，并重新回读权限和服务健康。

本操作不停止服务、不迁移数据库、不调用付费审核、不构建安装包。独立操作目录test-store-binding-20260922-v1拒绝覆盖，apply-intent声明先于写入；结果不确定只读核对，不重新派发。Git回退仅恢复源码；已提交的业务登记若需撤销，应走带审计的账号暂停，不删除身份/审计或覆盖恢复整个业务库。

### 实际执行及独立回读完成

2026-09-22在用户明确批准上述对象后执行。源码e08c88c0d，实际helper字节SHA256 4910b531138603a90cd0db27e0bc0936986a39e696ac134678d2aee2136099ef，SQL SHA256 8ce8fcfbff783a34b95102770d70a44702e622bb43d569b5bf825d1ffdbdf812。备份helper复用已审阅d86b79f3891a8b979aaf84d5d51ec14b65e18ceceafac2f88e0e9e2e0e24e5fa。固定来源校验后通过SSH受控解释器执行，没有替换应用或已部署工具目录。

实际业务库182表一致性快照已加密备份，隔离恢复指纹相等；副本登记、仅三条新增、其他179表不变、重复事务拒绝且副本指纹不变均通过。临时恢复容器清理后，一次线上登记返回test-store-manager-registered；另一次独立只读后检确认profile=1、account=1、audit=1、targetAllowed=true、otherStoresAllowed=0、platformRoles=0、storeOwnerUnchanged=true。服务健康且入口开放。回执和备份保存在/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/test-store-binding-20260922-v1。

随后只读核验目标店10款商品均active、40个规格、库存合计2000、零库存规格0、规格价格119–299元；没有修改商品价格或库存。这些是既有体验目录，不代表真实付款或履约承诺已经验收。

已请用户刷新当前店铺后台确认管理菜单，尚待反馈；authenticatedBrowserAcceptance=false保持真实状态。店铺权限登记完成，主线下一段为用户界面确认及真实下单、库存、付款或30分钟未支付取消，再到生产发货/售后。本轮未新增订单或付款、未构建安装包。
