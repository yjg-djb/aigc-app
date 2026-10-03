# 限制简化续接：数据库继承标签修复（2026-10-03）

用户最新诊断：output-review-check / database / CANDIDATE_DATABASE_CHANGED。旧 runtime 未变化、旧入口开放均已核验，数据库写入和服务重启为 0；预检查未通过，尚未 apply。截图 SHA256：9e630719fcf536eb430b3222b26241d790a78079b2b3221887916f8d27f81829。

## 根因与证据

原维护检查错误地要求数据库容器标签恰好为三个运行标签。既有 linux-docker.py:176 的真实规则是镜像标签与运行标签合并。已只读检查本机与服务器同一不可变数据库镜像 sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b，确认它携带三个标签：

- io.ido.ai.pgvector-version: 0.8.6-1.pgdg13+1
- io.ido.ai.pgvector-package-sha256: 9aea9c1617bc99991d3730cfbf5878a0e9dc377e0d3d5ca2e41488a2309319bc
- io.ido.ai.postgres-base: sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94

正确容器应有六个标签，旧维护代码会拒绝它。旧测试模拟数据遗漏镜像继承标签，导致未发现此错误。此次报错位于 topology，早于凭据读取、维护容器创建和数据库操作。

修复仅增加读取固定数据库镜像的公开标签，验证镜像 ID 及标签结构，再与三个运行标签合并并严格全等比较。任意额外、缺失、篡改标签继续拒绝；镜像、容器身份、运行状态、网络及归属检查保留。

## 续接范围

原 stage 只写了 90 个版本文件和空 admission 目录，未写操作 intent 或 scope。因此保持 restriction-switch-20261003-v1 操作名和已准备目录，要求操作目录完全不存在。复用上条已校验诊断封装的 18 份模块，只替换维护脚本并新增 resume 入口；17 份模块原字节不变。维护脚本不在那 90 个版本文件内，目标 manifest/template 与截图一致。

命令先核对旧运行状态、两个已构建镜像、目标版本及信任材料，再完整 check、核对 scope 和旧服务未变，才单次调用原 apply。apply 持锁后再次 check 是原有复核，不是失败重试。安装附加表前备份、停旧服务前安装及复核、最多一次恢复旧服务、不得自动恢复数据库的原机制均保留。若旧操作目录已存在或状态变化，停止并保留现场。

新维护 SHA256：feca21665f0d0692c15d149ac2ab533e7fbd586b2f52a47eb33ea0fb77075963
新 scope SHA256：e7bcd427d4c81eb0a04373fb80d866c93301608e60e5d1574dd3399913a014f5
目标 manifest：aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9
目标 template：9588a33bfd6431a49fffbd73c7ea584e5f6672ef985b7670859af76aa34094e0

最终还需独立 verify_live 读取完成回执、实际容器、开关、scope 与附加结构，全部通过才输出 restriction-simplification-live。未知或回退结果不报告上线成功。不重新 stage、不构建服务器镜像或手机包、不补跑历史任务或调用付费模型。

## 本地验证与限制

修复及原维护/部署/派生/诊断回归合计 263 项通过；对应静态检查通过。真实本地旧 runtime 派生确认 90 文件的目标摘要不变，新维护摘要正确进入 scope；19 个模块封装往返与只存在 check/apply 两个入口调用已校验。续接专用回归结果和精确交付摘要另记 delivery 文件。

Git 基线：checkpoint/restriction-label-fix-20261003-9f41e7c63。没有远端执行，也没有手机端或付费模型端到端验收；待用户返回本次执行结果。

最终验证：续接专用回归 57 项通过，加前述 263 项共 320 项；Ruff 和补丁检查通过。源码 f1c5b133e74d0dc8bfb4d5a383debf9e0ec00891。可复制命令 88624 字节，SHA256 4b86db7fa28a05067d7a9309167824cf7dc0d55e55b515167c53dbc7e3214e50。生成命令不代表已执行服务器切换。
