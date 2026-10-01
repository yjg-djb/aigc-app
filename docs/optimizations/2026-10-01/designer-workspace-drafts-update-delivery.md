# 两轮草稿修复：单文件服务端更新交付（2026-10-01）

**更新已经执行成功：`workspace-drafts-live`、`admissionOpen=true`。下方命令仅作历史记录，不要重复执行。** [实际上线身份、现场回执及外部 11 项核验](designer-workspace-drafts-live-acceptance.md)。

继续原 C02/C05/C06/C07/X06，交付 `51cd4dd60` 与 `c5adc5ad1` 的草稿归属和发送回执恢复修复。交付准备时 SSH 单次连接在 8 秒后超时，随后由用户通过阿里云终端完成已授权的更新。API 新镜像 `24f573800b…` 与来源 `c5adc5ad1` 已核对，Agent 和已有 schema 不变；未构建手机安装包、未改 UI。以下保留文件、历史命令和交付时验证依据。

## 文件与执行范围

- 最终工具提交：`9c1a96eb77648bb3deace1240ae53dd9de0e9d0e`。
- 业务来源：`c5adc5ad10e8ad91a755fcc2563b615a563183b0`，仅一个生产文件变化。
- 更新文件：[ido-workspace-drafts-update-20261001.py](../../../.tmp/workspace-drafts-delivery-9c1a96eb7764/ido-workspace-drafts-update-20261001.py)，53,571 字节。
- SHA-256：`010e19b33a50044e70d7716bee59048777e0833b7cc506b594f78c7d9780f801`。
- 上传位置：`/home/ecs-user/ido-workspace-drafts-update-20261001.py`。
- [完整绑定和验证证据](designer-workspace-drafts-update-delivery.json)。

单文件已包含构建输入与此前使用过的构建、切换、备份和恢复代码。它验证当前 API `7c06e9eb…`、Agent `c6217b93…` 和运行清单 `77862e39…`，仅从固定缓存父镜像构建 API；禁止联网拉取镜像或安装新依赖。随后使用实际新镜像 ID 生成新运行清单，验证两份镜像与 90 个发布输入，通过预检才关闭受理、复核空闲、备份并切换。模板读取及健康检查通过后恢复受理。

现有 Agent 镜像和源码保持原版本；整个现有运行服务组会依照原流程短暂停止并重启。数据库已有草稿结构必须匹配；脚本不会新增/迁移结构或清空数据，仍先保存受保护的数据库备份。全过程不提交生图任务。

## 历史执行命令（已完成，不再执行）

用户已上传至 `/home/ecs-user/` 并成功执行以下命令，留存以核对回执：

```bash
sudo -n python3 -I -B - <<'IDO_DRAFTS_UPDATE'
import hashlib, sys
from pathlib import Path
p = Path('/home/ecs-user/ido-workspace-drafts-update-20261001.py')
if any(q.is_symlink() for q in [p, *p.parents]) or not p.is_file():
    raise SystemExit('UPDATE_FILE_PATH_INVALID')
with p.open('rb') as f:
    data = f.read(131073)
if len(data) != 53571 or hashlib.sha256(data).hexdigest() != '010e19b33a50044e70d7716bee59048777e0833b7cc506b594f78c7d9780f801':
    raise SystemExit('UPDATE_FILE_DIGEST_MISMATCH')
sys.argv = [str(p), 'all']
exec(compile(data, str(p), 'exec'), {'__name__': '__main__', '__file__': str(p)})
IDO_DRAFTS_UPDATE
```

已收到最终 **`workspace-drafts-live`**、`admissionOpen=true` 及返回终端提示符的截图；实际镜像、manifest、template 均核对一致，独立外部 11 项检查通过。后续回到登录后的业务验收。

若出现 `DRAFT_UPDATE_STOPPED` 或 `workspace-restored-old`，保留输出和服务器文件，先核对恢复记录，不重复执行 `all`/`apply`。`UPDATE_FILE_DIGEST_MISMATCH` 表示上传文件不完整或不是本次文件，未进入更新流程。

## 已完成的验证

- 最终封装文件在隔离 Linux 中 **28 项测试通过，无失败/跳过**。覆盖来源变化、额外/被改写文件、父镜像层/运行配置、限定 API 作用域、已有 schema 必须存在、禁止 DDL，以及启动失败/健康检查失败/双失败恢复路径。
- 90 个实际派生发布文件，经服务 UID 1000 调用正式校验器通过；无网络、无主机 Docker socket、不读凭据。派生演练使用明确的合成新镜像 ID，仅验证发布配置；远端执行必须使用现场实际构建结果。
- 历史完整 API 源码加本次修复的 **522 文件摘要、schema operator 和导入检查通过**。本地只调整临时校验器的绝对根路径，不冒充真实服务器镜像构建。
- 业务层既有 **18 项数据库/HTTP/移动端客户端回归**继续有效；本轮没有改业务源码。
- Ruff、最终封装摘要和复制命令语法检查通过。

## 失败恢复与后续

复用既有边界：备份/预检失败不进入服务切换；新版本启动或健康检查失败时尝试恢复当前运行版本一次；恢复也失败则保持关闭，不循环重启、不自动恢复数据库、不删除卷。保留 `/srv/ido-mobile-candidate-v1/designer-workspace-20261001-v1`、镜像及此次备份。Git 回退只恢复本地源码，不能代替服务或数据库恢复。

当前运行目录为 `/srv/ido-mobile-candidate-v1/workspace-drafts-20261001-v1`。实际回执已核对并更新上线身份记录；初次切换文档中的旧镜像保留为历史基线。C05/C06/C07 真实账户联动、D03/D04/D05 同山形作品/同模特展示、真实时长与效果及新包 UI 真机验收仍按原计划继续，不能因交付测试通过关闭。
