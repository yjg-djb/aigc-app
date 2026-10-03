# 创作出图修复：服务器镜像构建准备

业务源码：`bac2f98317feb5c4c6e7eaed4d5e0acda4ca35a5`。当前线上父 API：`sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12`。

本交付只构建固定候选服务器上的 API 后继镜像，不执行运行时切换、数据库安装、模型调用或手机构建。包含 3 个业务文件、源码清单和校验器；依赖、Agent 镜像、运行参数与已启用的作品长期保存结构不变。

沿用已有受限 Docker 构建器。构建前核对当前 API/Agent 镜像与运行清单，使用本机缓存父镜像，禁止联网拉取。父镜像及新镜像都必须通过 523 文件清单与长期保存结构核对；新镜像还必须通过本次否定句误判回归。构建记录目录为 `/srv/ido-mobile-candidate-v1/creation-feedback-images-20261003-v1`，重复运行会保留证据并停止，不覆盖已有尝试。

准备工具：`ops/designer-workspace/prepare-creation-feedback-image.py`。运行后生成忽略目录内的 `copy-server-image-command.txt`，全文一次复制到原服务器终端即可。正常最后状态为 `creation-feedback-image-ready-not-deployed`；该状态表示镜像已构建，**不表示线上修复生效**。收到实际镜像摘要后才能绑定新切换操作，不复用此前已执行过的切换命令。

验证：12 项交付离线用例通过，覆盖输入篡改、父环境变化、长期保存证明缺失、非零副作用、错误源码及仅构建结果。另在独立本地源码目录叠加最终交付，校验 523 个实际文件并运行同一校验器，误判修复和长期保存导入通过。仅将校验器的 `/app` 路径映射到本地目录；这属于源码演练，不是 Docker 镜像构建回执。本机未缓存线上父镜像，因此没有伪称本机镜像验证成功；真正的隔离镜像校验将在服务器构建命令中完成。

准备时未执行远端构建、切换、数据库写入、收费生成或手机构建。

## 用户回传构建结果（2026-10-03）

已收到成功回执：[结构化记录](creation-feedback-image-receipt.json)。API 镜像为 `sha256:d9a993548fee29814248d4c6b95ca4f4fb6ae80fa94e398fd123ebc298b576a3`，源码仍是 `bac2f98317feb5c4c6e7eaed4d5e0acda4ca35a5`，523 文件及准入/长期保留校验通过。截图最终状态为 `creation-feedback-image-ready-not-deployed`，runtimeSwitched=false，schemaChanged=false，servicesRestarted=0。

这是用户执行后返回的镜像构建证明，未独立读取服务器当前状态，不能证明线上已切换或真实生成完成。不要重跑已消费的构建命令。接续用户要求先做[限制全链审查](creation-display-restriction-audit.md)；本轮新增提示修复不在这个镜像内，后续交付需按实际源版本重新封装并绑定，不能把新源码声称包含在旧摘要里。
