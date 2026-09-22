# 单店测试管理权限登记

用户已明确采用一账号一家店，并允许按建议将19926587929接入“日常衣橱 · 体验店”。基线2e612c03b，回退点checkpoint/test-store-binding-before-20260922。

目标身份ido-store/077d967a-2aa1-4a5b-bc60-2f40357db25a；正式managementAccountId为e565e116-4134-54f5-b0f6-820319c2b069，与实际TypeScript输出一致。目标店2efaff24-4cd4-58a4-8401-06f2099347ff，固定体验目录slug。此次不把旧展示profile改为身份账号、不改stores.owner_id、不添加平台权限，不创建额外账号或修改密码/MFA。

入口ops/management/bind-test-store-host.py固定当前onboarding-web-v2的模板和运行态验证器。只读预检已确认指定身份启用、改密完成且OTP数量1；业务profile、management account及本次审计事件均不存在；目标店owner仍为空，当前没有跨店或平台权限。实际写入前重新核验，并在事务内核对当前平台管理员有效super_admin、目标体验店active且未绑定他人、指定身份无冲突；使用与正式management-account-repository相同的身份锁及事件键。写入仅为独立profile、单店management account和注明维护来源的不可变审计。不伪装成用户浏览器操作。

先导出业务库一致性在线快照，以AES-GCM加密并用systemd-creds host-key封存密钥；从保存文件恢复到无网络、无宿主挂载和无公开端口的临时PostgreSQL，校验所有表指纹。恢复副本实际执行登记事务，验证只有三条新增记录、其他表不变、目标店可访问、所有其他店不可访问、无平台角色、重复执行拒绝且副本数据不变；恢复容器退场后才派发一次线上事务，并重新回读权限和服务健康。

本操作不停止服务、不迁移数据库、不调用付费审核、不构建安装包。独立操作目录test-store-binding-20260922-v1拒绝覆盖，apply-intent声明先于写入；结果不确定只读核对，不重新派发。Git回退仅恢复源码；已提交的业务登记若需撤销，应走带审计的账号暂停，不删除身份/审计或覆盖恢复整个业务库。

服务器写入及用户刷新店铺管理页面的验收尚未执行。用户界面验收与数据库登记分开记录；此步骤不代表真实交易、支付、生产发货已跑通。
