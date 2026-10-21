# 第11轮镜像构建交付 v2

状态：v2本地工具、固定Git组合验证与封装检查完成，等待用户执行新任务。当前没有第11轮新镜像成功回执，rolloutReady=false。只构建并验证API/AI引擎镜像，不切换服务、不写数据库、不运行清理或付费调用、不构建APP安装包。

## 这次修复

旧v1在engine-full-parent-proof拒绝，buildInvocations=0。根因是把完整Git父树167项误作实际镜像树。用户只读诊断证明165现存项：162匹配、3个已知差异、2个缺失，未知/不可读均0。新规则由已有Git与历史正式交付包重建，再用观测摘要核对；不将观测中的任意摘要直接加入允许清单。

- app/api/routes/image_validation.py及app/image_generation/validation_owner.py属于历史未发布媒体功能，父、新镜像均必须缺席。
- app/api/router.py及app/main.py继承277bd84b02adfa2719cbadf9a448665c9f24b8bd的旧字节，不覆盖为新媒体入口。
- 仅app/mobile_contract/capability_manifest.v1.json新增明确LF/CRLF文本例外，内容三版相同；其他JSON仍精确匹配。
- 原始Git审计167→168原样保留。实际运行证明165→166，159项继承，6改1增7份payload保持原来的精确LF；API586项/2个覆盖文件亦未变化。

sourcePolicy完整进入封装manifest及新旧证明，未知文件、非允许字节或缺失仍拒绝。完整新父证明先于任何build；旧R9证明不能替代它。新镜像还需自己的完整证明、合成语义核验及父层/配置继承检查。

## 固定来源

- 业务候选：631f201c90eafcd9560931a756e0b5f4a7f4556c；引擎是该候选7份受审更新叠加明确的历史组合来源，不声称全部运行树等于候选Git树。
- 工具：0980bcc4c075ef2a8be096bd0fa19a23123359bd；诊断证据提交6d16afa59012eac23206498a2f2d4f37fc449cbe。
- 原源码包提交aa1f58901436723abdc05c31ff9ad00dcd10fd98及摘要eb0867bd58e9e86e8d65f793eb0152f5f6e11c84d2fbdca336bbf95ed81d74e9保持不变。所有更新字节由提交对象导出，无支付WIP。
- 本次检查点codex/checkpoint-review11-runtime-manifest-v2-20261021指向9e7f309c9befb239bfd5300e9efdc5576b2e28aa。

## 用户执行

1. 把本目录的creation-review11-images-20261021-v2.tar.gz与creation-review11-build-launcher-v2.py上传到服务器/home/ecs-user，两份文件直接位于该目录。
2. 在ecs-user@ido-staging-app-01的Bash终端粘贴01构建并验证镜像.txt全文，只执行一次。命令先校验启动器与归档，然后创建独立任务ido-creation-review11-images-0980bcc4c075。
3. 执行02查看镜像结果.txt查看进度；查看命令可重复。只有receipt.json报告creation-review11-images-built-not-deployed并含两份新镜像证明，才表示构建完成。images-launched只表示启动。
4. 如失败或状态未知，保留现场并回传输出，不重跑启动命令。旧v1任务ido-creation-review11-images-10533ffc414d和已有上传文件均可保留，无需清理，也不要重启旧任务。

归档146756字节，SHA256 891ec64274a5a79171a9ec3b4b6c7907b66a69d89d2b59acf2734f430b772e52；启动器8101字节，SHA256 51d20ccb5bde4768ce40ca814d99a6cc3ab864ab8b1058cb2b8cbb0ed51941c3。任务回执：/var/tmp/ido-creation-review11-images-0980bcc4c075/receipt.json。完整固定值在image-handoff.json。

构建会新增两个候选镜像和固定父别名，不让它们接入服务。使用已有父镜像，禁拉取和构建RUN网络，不安装依赖；证明容器无网络、根只读、uid1000、去掉capabilities并限制资源，结束时只清理本次新建证明容器。前后复核现行公开运行文件及api/agent/edge容器身份与启动时间。

## 本地证据与后续

38项构建工具测试和20项引擎测试通过、无跳过，Ruff及格式检查通过。独立固定Git组合完成165/166全树及原语义回归；此语义复验不另计测试数。独立二次导出的5份交付字节一致，归档19成员、封装pins及两份Bash明文命令语法通过。测试使用缓存Linux镜像，无网络；未实际构建业务镜像或连接服务器。

API11项与实际stdin/非零退出/临时容器清理测试保留v1历史证据；API证明和payload字节未变，offline/docker函数AST未变，不冒称本轮重跑。详情见local-image-build-verification.json及同目录3份专项报告。

商家网页已在../creation-review11-release-20261021-web-v1单独构建；本次不上传或部署它。收到新镜像成功回执后，再完成协调切换工具、观看历史catalog、30/90天维护交接、写入屏障、活动任务、备份恢复及新工艺数据回退兼容检查与演练。当前没有切换命令，APP安装包与支付事项保持暂缓。
