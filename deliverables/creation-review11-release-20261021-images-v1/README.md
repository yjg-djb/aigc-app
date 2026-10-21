# 第11轮镜像构建交付

状态：执行包已准备并验证，服务器尚未执行；新镜像ID未知，rolloutReady=false。仅构建和校验API/AI引擎镜像，不部署服务、不写数据库、不执行清理或付费模型调用、不构建APP安装包。

业务来源固定631f201c90eafcd9560931a756e0b5f4a7f4556c；本包工具来源10533ffc414d68e53adb82250be75d6c4ceb75f6。源码包取自aa1f58901436723abdc05c31ff9ad00dcd10fd98，全部payload从提交对象导出，不含支付WIP。开始前检查点codex/checkpoint-release11-build-prep-20261021指向aa1f58901436723abdc05c31ff9ad00dcd10fd98。

## 用户执行

1. 上传本目录的creation-review11-images-20261021-v1.tar.gz和creation-review11-build-launcher-v1.py到服务器/home/ecs-user，两者均直接放在该目录下。此前上传到旧子目录的基线脚本可保留，无需清理或重传。
2. 在ecs-user@ido-staging-app-01的Bash终端复制01构建并验证镜像.txt全文。命令先校验启动器字节，再校验归档，创建本轮独立root任务目录并后台运行一次。
3. 返回creation-review11-images-launched只表示任务已启动；随后执行02查看镜像结果.txt。只有receipt.json的creation-review11-images-built-not-deployed及两份新镜像证明，才表示构建完成。
4. 失败或状态未知时保留现场并回传结果，不重复启动命令，不自行删除/覆盖任务目录。第二条查看命令可重复执行。服务器镜像构建可能需要数分钟。

上传包146350字节，SHA256 169710793a5f38a3d44c33f25a4535e1ba68a7f4c8365defeb191c8a5fe65f70；启动器8101字节，SHA256 2378ae5eca88c8f8bd2fcaf6053393902379b83666bdf1305ca1e330451cc309。精确摘要、任务名与回执路径见image-handoff.json。

## 核验范围

API继承第10轮固定父镜像，全586服务端文件均有摘要，仅覆盖2个功能文件；继承的第10轮合同检查加新增工艺合同，核验自身脚本与fixture字节。引擎继承第9轮固定父镜像，先执行旧R9证明和完整167文件父证明，再覆盖6改1增；successor完整168文件、依赖版本和真实模块合成语义检查通过后才验收。

只接受预计算的LF/CRLF父文件变体，新7文件精确LF，未知成员或字节拒绝。旧R9证明只在父镜像运行，不能作为新镜像证明。新镜像还必须保持父层前缀和运行配置，仅增加固定来源标签。构建使用已有父镜像、禁拉取和RUN网络，不安装依赖。

所有容器镜像内证明均禁网络、根只读、uid1000、限制资源。只删除本次新建的临时证明容器；当前api/agent/edge容器不停止或替换。前后复核现行公开运行文件和三个服务身份/启动时间。现有Health为null不冒称显式健康通过。构建会增加本机镜像和父镜像别名，但它们不会自动接入现行服务。

## 本地验证与后续

29项构建工具测试、11项API证明测试、16项引擎证明测试通过，无跳过；引擎两项语义测试还在精确631 Git导出的168文件上补验。Ruff/格式、Node语法及独立审查通过。本地实际测试了stdin传入证明、非零退出拒绝和两个临时容器回收。详细证据见local-image-build-verification.json与local-proof-transport-verification.json；重复导出和封装核验见local-image-delivery-verification.json。这些不是服务器镜像构建成功的证据。

商家网页已单独在本地构建并验证，工具来源56569ebb9382748cf78d496a60943493f093a402，交付位于../creation-review11-release-20261021-web-v1。本镜像包不含网页，当前也不上传部署网页。不能提前将新商家页面搭配旧API/引擎上线。

收到服务器成功回执后，下一阶段才准备新运行目录、保留viewing_history的catalog检查、30/90天维护交接、写入口和活动任务检查、备份恢复演练、新工艺数据回退兼容性，以及三端协调切换。当前没有切换命令，也不自动重试或回退线上服务。APP/支付继续保持原暂停范围。
