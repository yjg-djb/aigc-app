# 宿主镜像元数据只读核验

host-image-audit.py只核验实际容器与镜像元数据，作为受限镜像构建器的准备步骤。当前未在线执行，不生成镜像、容器或归档，不启动服务。服务器命令由用户执行，遵守[经验教训与规则](../../docs/handoff/经验教训与规则.md)R3。

工具内嵌已审查的host-baseline源码，先按固定SHA校验，再同进程认证原发布链及110个文件；不假设04命令留下脚本，不接受用户JSON作为认证结果。读取固定本地Docker socket，白名单仅version、info、四个实际/父镜像inspect和API/Agent两个现行容器inspect。完成后重读容器ID/Image/运行状态/启动时点/重启数，并再次认证全部发布绑定；没有持续锁。

镜像必须linux/amd64，实际API层数等于认证回执记载值，父镜像层序列是其严格前缀且增量为原构建路径的两层。Agent层数从现场读取，不把本地24层或现场曾见167层当通用常量。当前Agent镜像不允许作为继续叠层构建的基线。

Config原文只在进程内检查，不落盘也不输出Env、Cmd、Entrypoint或Labels值；报告仅计数、布尔、固定原因及规范化摘要。Docker存储区分classic overlay2、containerd snapshotter和未支持形态，rootless/userns拒绝后续有限归档路线。未知Config字段、Volumes/OnBuild/Healthcheck/Shell等未支持形态均留下明确blocker，不能默默丢掉。可选Variant和容器Health使用安全index读取。

读取固定/proc/meminfo的MemTotal/MemAvailable与/var/lib statvfs；这只是现场资源统计。image.Size不等于构建/压平所需峰值空间，archivePeakCapacityVerified仍为false。

报告中的liveImageBindingsVerified和imageMetadataVerified表示镜像ID/元数据核对；liveImagesVerified、imageContentsVerified、archiveTreeVerified、dependencyFilesVerified、archiveFormatVerified、buildReady、deploymentReady始终为false。必须另行逐层归档、全文件树/链接/配置、依赖和真实新候选启动验证，不能让一次inspect放行构建或发布。

每条外部命令限20秒，stdout在读取过程中限1MB，stderr不回传且不落盘；超时/超限终止并回收该命令子进程。没有shell、任意命令或远程context参数。错误只输出固定分类。

## 本地验证

- test_host_image_audit.py：21项安全与投影回归。
- test_host_image_audit_docker.py：2项真实本地Docker投影验证，现有镜像API41/父39层、Agent3/父1层，证明非硬编码4/167；只inspect，没有创建测试容器或归档。
- test_host_image_audit_linux.py：5项实际Linux子进程管道/资源测试，正常流、stderr脱敏、超过1MB、非零退出、20秒超时终止和固定proc/statvfs；合成Python子进程替换命令构造，生产selector读取实现保持原样。断网、只读根、UID1000、无宿主密钥/业务卷/Docker socket，测试结束无残留。

共28项、0跳过。最初真实Docker测试发现直接读取可缺失Variant会整体报错，已修正并保留失败记录。v5证据在.tmp/host-image-audit-20261114-v5/evidence.json，源SHA为abcd9f3ab2d4d0a9375c6b2f2f5e19473d3d2590d62dd9d2c253da4964bda3f4。v4证据保留；v5仅去除两个源文件末尾多余空行后重新验证，逻辑不变。实际宿主结果需下一份封存只读组合命令取得。
