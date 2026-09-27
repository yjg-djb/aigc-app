# 创作受理修复：服务器切换成功，原生复测进行中

## 2026-09-27 上线回执

用户提供的 `codex-clipboard-441046d2-b109-49b5-beb2-1f7e1234a0f0.png` 确认启动脚本执行完毕并返回终端提示符。最终状态为 `creation-display-live`、`admissionOpen: true`；源码 `7fe4a77f5535d1bf018301d8f11d2cbf49194e34`、API/Agent 镜像以及下表的新清单和模板均匹配本次交付。数据库结构变更、移动端构建及脚本内模型调用均为 0。

`deviceAccepted: false` 如实表示切换脚本不承担 App 验收。后续以现有 Android 0.1.0（13）复测后端受理修复；该旧客户端不能验收尚未打包的切页保留、冷启动恢复等客户端改动。以下执行说明保留作为历史交付记录，**成功切换后不要再次运行 apply**。

用户提供的构建结果 `codex-clipboard-7e9492a7-9517-4f97-a218-116312b891dd.png` 确认 API 镜像构建结束：`offline-image-built-not-deployed`，内部验证 `offline-image-verified`，511 个源码文件通过验证，数据库写入、移动端构建、付费模型调用均为 0。`runtimeSwitched: false`，此时运行服务尚未更新。

业务源码：`7fe4a77f5535d1bf018301d8f11d2cbf49194e34`。

本次实际 API 镜像：

```text
sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe
```

Agent 保留已验证的 `8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d` 版本：

```text
sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626
```

## 执行方式

将这两个文件上传到阿里云终端 `/home/ecs-user/`，保留原文件名：

1. `.tmp/native-admission-rollout-83e1f877adaf/native-admission-rollout-v1.py`
2. `ops/native-admission-repair/run-native-admission-rollout-20260927.sh`

在阿里云 Linux 终端执行：

```bash
bash /home/ecs-user/run-native-admission-rollout-20260927.sh
```

脚本校验控制器摘要后，依次执行暂存、预检和切换。它会检查实际旧镜像、挂载路径、旧运行清单和新镜像源码证明，再确认任务、待受理意图及支付操作处于空闲状态。检查通过后会短暂停止并启动服务；健康验证通过才恢复受理。任何预检失败都会停止，不能跳过检查。

## 如何判断结果

- `creation-display-staged-not-active`：文件暂存完成，还没有切换。
- `creation-display-preflight-passed`：预检通过，后面继续执行切换。
- `creation-display-progress`：正在切换，阶段依次为 `close-and-check-idle`、`stop-and-switch`、`start-new`、`health-and-reopen`。
- **`creation-display-live` 且 `sourceCommit` 为 `7fe4a77f...`、`admissionOpen: true`**：本次 API 切换及健康验证成功。
- `creation-display-restored-old`：新版本未成功，已恢复旧版；不是修复上线成功。
- `CREATION_DISPLAY_ROLLOUT_FAILED`：执行停止，保留完整输出后排查。不要删除操作目录或重复运行来绕过已执行的启动记录。

状态名称复用已有切换器，判定本次版本时还需核对源码和镜像摘要。成功输出仍标记 `deviceAccepted: false`：服务上线与原生 App 验收是两个步骤。移动端切页保留等修复仍需后续获准的新包测试，本次没有构建安装包。

## 固定范围和回退

|项目|值|
|---|---|
|工具提交|`83e1f877adafd29467dea4e7eaa4885577500a99`|
|前检查点|`checkpoint/native-admission-rollout-before-20260927-915dd4cbe`|
|旧运行目录|`/srv/ido-mobile-candidate-v1/creation-display-20260927-v1`|
|新运行目录|`/srv/ido-mobile-candidate-v1/native-admission-20260927-v1`|
|新操作记录|`native-admission-switch-20260927-v1`|
|旧 API 镜像|`sha256:9fd3cd9a68dbf61348476f7c97abee01c26b51e305dad140725566b16713c7e2`|
|控制器 SHA-256|`8ed90fad7c24dd24123106763a74dcdb69c992f5ac9a891f09d536b2bd86eed0`|
|启动脚本 SHA-256|`c88aae7f3cdc898ad066a1cd140e5be409eb0c75eedc8662954e45ad55f7b5d9`|
|执行范围 SHA-256|`8eea5fff3060c8ab33ebf46df3c8ed5d6fde392a6146d9c14e282613f7c47e5a`|
|旧清单|`d75bf222b77be7d98432432b8afbaf5643402b8427346a4c7e3232f4b4a1fffd`|
|新清单|`3e75f106b4aea03c3322acdfa2389c1cba0cf65675a719d4527edd1ae8bad3da`|
|新模板|`7c52d60d4b46dea47055b843247855bcda93d4a35a889eb67a53d34c72877824`|

新启动最多一次；发生启动或健康失败时，在限定时间内最多恢复旧运行一次；如果恢复失败，关闭受理并停止服务，保留故障记录。原镜像、卷、凭据、历史操作记录及数据库均保留。不进行迁移、数据回灌或模型调用。Git 检查点只能恢复源码，不代替服务恢复。

服务运行器按当前整体运行配置停止、启动，因此保留 Agent 镜像不等于 Agent 进程完全不重启；预检会确保没有未完成任务再切换。

## 已完成验证

26 项 Linux 测试通过，覆盖原有切换/回退状态、新 API 独立升级、旧 Agent 源码验证、父清单漂移拒绝及独立操作记录。派生后的 90 文件运行配置通过真实发布输入校验器验证（UID 1000），环境为无网络、无宿主 Docker 套接字的临时 Linux 容器。Ruff、Python 语法及补丁格式通过。

本地工具和配置验证与远端上线回执分别记录；远端回执现已收到并核对成功，新一轮原生验证结果另行记录，不能由服务健康检查代替。
