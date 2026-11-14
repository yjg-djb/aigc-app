# 合作写入方清单：backup 与 review33

起点是 `9426f851b1179805fd74d5bd543f88d9182b0888`。本次只读实际仓库，工作与隔离测试写入当前工作区；没有连接服务器、运行备份/留存业务、修改 unit 或策略。结论可用于下一块控制接口，不能作为全宿主已停写证明。

**原 root deployment lease 可以在持续持有同一原 inode 的期间，排斥这两个已知合作入口。** 不需要仅因它们位于 `/etc/systemd/system` 就强行 mask。前提是现场执行字节与本次审阅代码一致、原路径/锁 inode 不变，且其他写入方独立纳入父清单。原入口不读新持久维护记录；父进程退出或重启释放 flock 后，这种互斥随之结束。

## 两个精确入口

| 域 | 原代码证据 | 锁内/锁外边界 |
|---|---|---|
| 每日 backup | `backup.py:114–125,300–327`；源码快照 `backup-source.py` | `main` 除 status 外先 EX\|NB 获取 `/var/lib/ido-ai-deployment-<固定ID>/lock`，再 install、backup_once、旧备份retention，finally close。backup模块初始化在锁前，但仅stdlib/封存模块定义及函数绑定，没有执行备份/restore；target只改本进程umask/RLIMIT。锁冲突打印skipped并exit0，不等待队列。 |
| review33 prune | `switch-creation.py:271,286,301–306` → `switch.py:85–89,138–150,432–440` → `database.py:150–170` | prune分支在compose前只读固定来源和runtime，Host构造取得原 `C.Progress` 后才maintain。完整runtime、selected after、complete及timer认证通过才DELETE；事务另用固定advisory锁。最后继承的 `switch-management-login-runtime.py:363` 调用progress.close。 |

backup实际会写私有备份/密钥封存/回执、临时还原库及旧备份删除；它不写生产DB。review33会删除生产推荐会话和浏览历史。两者启动产生的systemd状态、journald日志不受应用flock排斥，不能将“业务副作用被锁阻止”说成“没有任何文件/进程活动”。

原 `deployment-common.py:184–192` 会在flock前mkdir PRIVATE、O_CREAT lock；已有固定安全目录/原锁存在时不会创建新文件，但缺席/替换时绝不可声称锁屏障有效。原Progress持有期间的业务record替换在202–210行，close在217–220行。新 `deployment_lease.py` 的 existing-only、祖先/同inode反复核对适合控制器一侧；不能将再次flock当作连续持有。

另有明确锁外手动入口：`prepare-backup.py:78–88` 生成的旧安装launcher先建安装目录、run.py/progress.log并派发systemd-run，然后目标脚本才获取锁。R6已禁止重跑该历史安装。持有root锁不能阻止所有名字含backup的任意命令写文件。不要把这份合作入口清单扩大成对所有root手动操作的保证。

## 真实Linux验证

`linux-validation/stdout.txt`：**4项通过，0跳过**。在固定本地缓存镜像、Linux root、独立tmpfs目录及真实fork进程中，原Progress与原backup.deployment_lock相互拒绝；释放后取得同一原inode；Progress.set实际更新合成progress期间仍互斥。没有调用backup_once、maintain、prune或生产SQL。唯一全局替换是两模块的PRIVATE指向本次随机合成目录，原锁代码未改；读取原源码字节后以SHA绑定并内存加载。

测试源码SHA `740189531947a9237264f0364887f79f6d95910deb8c82391a5f2af8d187dbce`；原Progress模块 `087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07`；backup源码 `a222dc25499f2c570a55537a3c3f276dc31d87ac44a838d42f3fc38a18dfa059`。完整执行payload、输出、退出码、子进程回收和owned容器移除事实随证据保存。源码是本地已重建历史runtime/当前对应源码，不等于此次现场runner已认证。

本地harness仅作本轮历史证据附件，**不是正式ops测试入口或服务器工具**。它依赖同目录source-snapshots及固定Docker Desktop本地缓存；现有linux-validation目录故意不能覆盖。若复核，复制完整附件到新空本地目录后运行，不从已清理历史scratch取输入。没有把该harness当成正式部署能力交付。

## 父清单不能省略的域

- MAIN/recovery不拿root deployment锁，使用ecs-user的owner.lock。当前06b的effective Restart=no；基底renderer曾有on-failure，90 drop-in明确覆盖为no。原runner无进程内自动重试。Requires会拉起recovery，ExecStopPost和OnFailure也调用纯清理recovery；recovery没有启动全栈路径。未知反向依赖/手动启动未排除，不能仅凭disabled宣称主服务无法被启动。保留原stop-only恢复，勿粗暴屏蔽它。
- signer的06b事实为active/running、Restart=on-failure；本次未定位并认证其实际unit生成链及launcher。仓库签名server只说明一种源码能力，不能用来断言实际服务绝不写DB。
- certbot timer在06b active，service当时inactive。已知hook `api-renewal-deploy-hook.sh.in:35–43` 不拿root锁，直接nginx -t和reload；证书/续期文件写入也不属于合作域。它需要独立触发/在途任务/配置认证与处理。
- review32 service当时failed但PID0/Job空，timer disabled/inactive；不reset-failed或重启消红。Docker排序中六组旧retention仅是名称观察，没有现场运行/源码认证证明。
- API/Agent/identity容器的业务处理不受root部署锁约束；关闭入口也不自动排除内部worker。应由认证owner受控停机/停止写入。Docker/nginx基础服务应保留其必要职责，不能靠停daemon绕过owner。

06b是2026-11-14 10:44:29 UTC的观察，只有MAIN末端复验，不是持续受锁快照。详尽事实、源码行号和未知项在 `writer-inventory.json`；`inventory-schema.json` 要求子域绑定**完整父inventory摘要**，不能扔掉父清单未知项后声称全宿主已停写。

## 下一次只读最小输入

1. 同进程重认原发布来源，再核对两个现场runner完整字节/摘要；review33复用原封存creation v2链，backup按原prepare源提交及认证嵌入模块重建。只输出匹配和SHA，不运行现场脚本。
2. 四个固定service/timer文件及无drop-in契约：安全元数据、字节匹配；有效FragmentPath/DropInPaths/NeedDaemonReload及Exec摘要/匹配；不输出Env或凭据。
3. 原root lock、Progress的祖先/leaf身份与历史记录摘要；此只读采集不取锁。正式控制时必须保持existing-only lease对象，JSON里的true不代表持锁。
4. 四单元初末投影、Job、InvocationID、PID及cgroup populated/task数；timer状态和trigger关系。EX\|NB只证明进程到达flock时拒绝，不证明没有已排队job或尚未到锁的进程。
5. 父域保留已知main/recovery/signer/certbot和历史timer未知项。任何未知触发者、不同runner、额外drop-in、锁变化或来源不符均固定码拒绝，不扩白名单。

以上只是待实现接口材料，没有生成宿主命令。timer停止不等于其service已退出；After/Before只排序，不等于激活关系；Persistent timer再次恢复可能补跑漏过时点。语义参照systemd官方 [unit](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)、[timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)、[service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)；这些文档不证明宿主版本/单元字节已匹配。

遵守 [经验教训与规则](C:/Users/pp/Documents/Codex/ido-account-deletion/docs/handoff/经验教训与规则.md)，尤其R3服务器命令由用户执行、R6不重跑历史部署恢复。本次未改变UI、policy、安装包或服务器。
