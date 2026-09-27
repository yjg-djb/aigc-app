# 原创山形误判修复：API 服务端交付

源码提交：`7fe4a77f5535d1bf018301d8f11d2cbf49194e34`。

状态：源码压缩包已准备并核验；服务器镜像尚未构建，运行服务尚未切换。本步骤不是 APK/IPA 构建，不进行数据库迁移、模型生成或积分操作。

后续更新：用户已回传 API 镜像离线构建成功结果。请使用[新的切换交付说明](native-admission-rollout-v1.md)继续，不要重复执行本文的构建步骤。

本次 API 包包含“无商标感”误判修复，以及已提交但尚待部署的展示来源只读接口和审核字段诊断。相对当前已确认上线的业务源码 `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d`，Agent 源码没有变化，因此只构建 API 镜像。通用源码包保留两个角色的清单，但启动脚本仅调用 `api`。

## 上传文件

将以下两个文件通过阿里云终端上传到 `/home/ecs-user/`，保留文件名：

1. `.tmp/designer-flow-7fe4a77f5535/native-admission-source-7fe4a77f5535.tar.gz`
2. `ops/display-repair/build-native-admission-api-20260927.sh`

源码包共 119828 字节，SHA-256：

```text
fe56df6807f7ac7873b5804983de356075aba7db7bf49a7968a9358375f53ea8
```

启动脚本 SHA-256：

```text
16d795ee5e0e02d9c4ffb4fd2610ce0205f85ca8b16d5d4642a6f0c64aaa523b
```

源码包内 delivery.json SHA-256：

```text
2e37961166fa2214a3051372a619ee293e51d539133f24471077223414f5d264
```

## 执行

上传后，在阿里云 Linux 终端执行这一行：

```bash
bash /home/ecs-user/build-native-admission-api-20260927.sh
```

脚本先校验压缩包，再解压至唯一目录 `/home/ecs-user/native-admission-api-7fe4a77f5535/source`，使用服务器已有的固定 API 基础镜像离线构建、校验。没有网络拉取或依赖安装，不切换服务。目录已存在会停止，保留上次证据；不要重复启动或删除结果来强行重跑。

成功时输出 `offline-image-built-not-deployed`，并生成：

```text
/home/ecs-user/native-admission-api-7fe4a77f5535/designer-flow-api-offline-build.json
```

需取得其中实际 `image` 摘要，再结合当前服务、挂载、清单及健康状态准备后续切换；不能提前编造镜像摘要、直接复用旧上线脚本或把离线构建成功称为上线成功。

## 本地核验与恢复

- 原创否定语境及诊断单元测试 72 项、设计师 PostgreSQL 流程测试 25 项、服务端 TypeScript 通过。
- 51 个压缩包成员与交付清单、文件摘要逐一匹配；成员均为普通文件，无链接；源目录也通过已有离线构建器的交付核验。
- 启动脚本通过 `bash -n`；没有在本机运行实际服务镜像构建。
- 本次源码前检查点 `checkpoint/native-admission-fix-before-20260927-99be649b9`。若只撤销本轮业务修复，审查后 `git revert 7fe4a77f5535d1bf018301d8f11d2cbf49194e34`；Git 不恢复服务器状态。
- 当前步骤只新增离线镜像与交付文件，运行中的服务保持原状态；未来切换必须绑定实际旧/新镜像、旧/新清单和服务健康回退，不能用 Git 回退代替。

[本轮结果与优化分析](native-flow-findings-v4.md)
