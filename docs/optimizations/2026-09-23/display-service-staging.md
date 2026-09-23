# 展示修复：独立安装与预检交付

用户已选择阿里云终端配合。截图确认当前主服务 active，recovery inactive（上次退出 0），NeedDaemonReload=no；实际运行目录为 `/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v3`。API、Agent 的运行镜像和启动器挂载与该目录一致。

## 本次交付边界

只交付 staging 工具：固定旧运行清单及其全部文件摘要、主机、容器标签/镜像/挂载、systemd 启动路径；将四个已提交的 AI 修复文件覆盖到固定基础镜像的新层；无网络安装依赖；派生到独立的新目录，并以服务用户验证真实启动输入。最后只读检查五个测试商品。

不会停服、切换 systemd、开放/关闭业务入口、修改数据库、重置账号、变更额度、发起付费审核/生成或构建手机包。补丁在此阶段不会生效。没有将旧维护期限延长或重用旧授权。

- 修复源码：`a8f69175c4cf6e0ba924d707dc06e1325a9a33dd`。
- 准备前 Git 检查点：`checkpoint/display-service-repair-before-20260923`。
- 基础 Agent 镜像：`sha256:d52d25e1d01b3d77027ab9bc75f0042eca043e7eabcbff2f2142aa16f2869211`。
- API 镜像保持：`sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d`。
- 父清单：`632db549147ffbe0842cde43bc1cf243c89d05d33051749e92feaca1b3ac1a44`。
- 独立工具目录：`/srv/ido-mobile-candidate-v1/display-stability-tools-20260923-v1`。
- 独立候选目录：`/srv/ido-mobile-candidate-v1/display-stability-20260923-v1`。
- 同名目标或中断遗留存在时停止，不覆盖、不自动删除或重试。

## 载荷摘要

`display-repair-20260923-v1.tar.gz`，32,811 字节，SHA256 `7ee0b4c4bc1d57cd5db44f94a24e678a2542a8f237a55fd125b048d77dc009bf`。

包内 `delivery.json` SHA256 `9ed8366dab0f967d6cab643bb61116f017dea30d7f30734fcbcdb8b17e7460d0`，逐文件固定所有交付字节。生成器：`ops/display-repair/prepare.py`，本地输出 `.tmp/display-repair-20260923-v1/`。不包含凭据、私有图片或用户数据。

## 已验证

- 本机已有的精确基础镜像上，`docker build --network=none --pull=false` 成功；继承环境、启动命令、用户、工作目录及健康检查未改变。
- 新镜像在无网络、只读文件系统、去除 capabilities 的隔离容器中成功导入真实 runtime、presentation、Ark provider 与新的审核 schema。校验全部 142 个源码文件，只有四个指定文件允许覆盖。
- 9 项派生测试通过：只改变运行路径/Agent 镜像，API/数据库/管理界面保持；父清单、模板或启动器字节变化即拒绝；无固定镜像、旧镜像及越界源码均拒绝。
- 之前业务代码的 75 项移动端、57 项 AI、8 项商品范围校验见 `studio-display-stability.md`。
- 用户随后回传服务器 `display-repair-staged-not-active` 成功回执，实际新镜像及清单已固定。尚未进行线上服务切换、商品写入、真实模型调用或新包真机验证。后续切换准备及本地商品事务演练见 [执行记录](display-service-execution.md)。

## 后续与恢复

用户上传到 `/home/ecs-user/`，校验包摘要，普通用户解压到新目录，然后 sudo 执行 stage.py 并传入固定 delivery 摘要。成功回执为 `display-repair-staged-not-active`，带实际新镜像、运行清单、模板摘要和商品只读检查结果。回执保存在工具目录 `stage-receipt.json`。

下一步依据该回执准备并验证服务切换、健康核验与失败回退；不能把预检当作已修复。当前旧运行目录、镜像、服务和数据库均保留，staging 失败无需回滚线上业务。不要在失败后盲目重复 stage；先依据残留文件确认已完成步骤。后续数据库字段修复需单独备份并核验条件回退，不依赖 Git。
