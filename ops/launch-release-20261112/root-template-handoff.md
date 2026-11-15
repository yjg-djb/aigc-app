# 0149：原账号模板交接接入维护主流程

这次接线的范围是：沿用同一个 root 部署锁和父维护记录，从旧 owner 停止、实际 Docker 资源核对，继续到原服务账号持 owner.lock 完成 110→116 运行模板交接。主服务启动阻断保持有效，数据库尚未由新 owner 启动；不能称为完整执行包 C、整包演练 D 或服务器上线。

## 为什么需要维护计划 v2

v1 预留的 handoffIntentSha256 包含停服之后才产生的准确状态和 revision，无法在关闭入口前可靠预测。本次保留 v1 的原语义和校验，新增显式 v2：handoffBindingSha256 绑定新旧运行目录、manifest/template、execution/authority/operation 和原两卷定义。两个版本不允许混用字段，也不根据字段猜版本。

停服并核对完整写入方控制之后，服务账号取得原 owner.lock，生成准确 intent。root 独立读取同一状态，并在自己的私有维护记录目录用 O_EXCL、0400、文件及目录 fsync 封存 handoff-intent.json。封存读回和各项授权检查通过，才允许原 handoff 写入。状态字节摘要没有被静态绑定摘要取代，二者分别在能够得到准确事实的阶段记录。

## 实际执行路径

1. 原 MaintenanceFlow 完成关闭入口、抑制任务、停止旧 owner；OldRuntimeResources 直接核对原容器/网络消失、原两卷定义和元数据不变、没有卷占用者。
2. continue_through_handoff 使用当前同一父记录，要求受信宿主适配器重新核对完整写入方控制，并记录 verify-writer-quiescence。仅有 stopped JSON 或 Docker 快照不足以提供此授权。
3. RootTemplateHandoff 要求单线程 root 控制器，只创建一次受控子进程。子进程关闭继承的所有 root 描述符，清除附加组并降权；通过原 Journal 获取 owner.lock。匿名 Unix SOCK_SEQPACKET 通道使用内核 SCM_CREDENTIALS 验证每条消息的 PID/UID/GID，不接受消息正文自报身份。
4. 原 handoff 的 before-observation、before-write、before-replace、after-write 均向持租约的 root 请求授权。root 对比完整 intent、私有封存记录和独立磁盘状态，重新核对来源、入口、服务阻断和资源。
5. 写入并 fsync 后，子进程关闭旧 Journal，重新打开新 Journal 并准确回读；root 再读一次，等待子进程正常退出，最后才确认父 handoff-template 事件。原两卷不变，revision 只增加一。
6. 任何授权拒绝、子进程/回包丢失或持久化未知，都保留已尝试状态，无自动重试、模板回退或数据库回退。root 死亡时 PDEATHSIG 终止子进程，防止遗留执行者继续等待或泄漏原 root 锁。

## 验证与边界

4 场连续演练、35 项 Linux 边界测试通过，原维护前缀 4 场回归的输入源码与当前版本一致。结果与逐字节来源摘要见[验证记录](root-template-handoff-validation.json)；失败输出也保留，不覆盖旧证据。

连续演练使用真实 WSL systemd、原 root lease/父子记录、实际 UID 1000、原 Journal/handoff/recovery 和 Docker 对象。旧六个进程是明确的 sleep 夹具，两卷是本次新建空测试卷；新 116 文件由既有推导器产生后显式映射测试路径、ID 和镜像。这不是业务数据库内容验证，也不认证服务器当前 unit 或完整写入方清单。

本机没有 UID 1000 对应账号名称，所以测试单元通过 setpriv 实际降权，不创建账号；生产装配仍必须从已认证服务配置解析真实 ecs-user 身份。入口和完整宿主清单仍是明确的测试适配器。没有读取支付/AI/数据库凭据，没有付费调用、APP 构建或服务器操作。

后续沿同一主线接入新 owner 的受信启动入口、核对新主服务和 recovery 配置后只解除主服务的准确启动阻断，再启动原两卷的维护双库。现有其余任务阻断不能一起移除。此后贯通已实现的备份→0149→六服务→daily30/HTTP→长期托管；独立恢复材料取回、宿主镜像构建和完整生产装配仍待完成。

遵守 [经验教训与规则](../../docs/handoff/经验教训与规则.md)，尤其 R3：服务器命令由用户执行。本文及相关库没有提供可直接执行的服务器上线命令。
