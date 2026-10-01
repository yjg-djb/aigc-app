# 创作/展示服务器切换交付（2026-10-01）

用户第三次人工回执确认 API/Agent 两份镜像均构建并离线验证成功，状态 `workspace-images-ready-not-deployed`。API 522 文件、Agent 143 文件；草稿 schema/operator 验证通过。记录来自用户终端截图，[实际镜像回执](designer-workspace-server-build-observed-evidence.json)，不是恢复了直接 SSH 通道。

## 当前状态

**更新：已收到 `workspace-live` 回执，服务切换和草稿 schema 安装完成，外部 HTTPS 11 项只读核验通过。** 见[实际上线结果与剩余验收](designer-workspace-live-acceptance.md)。下方命令和范围保留为交付档案，**不要重复执行**。既有用户授权“服务器我可以手动配合完成，继续切换”继续有效。没有修改 UI，没有构建 IPA/APK/EAS，没有调用付费模型。

- 控制器源码提交 `7b842795f13903038ea69e9b2e040afbe7413ac7`；检查点 `checkpoint/workspace-rollout-before-20261001-2fe2d8113`。
- API `sha256:7c06e9ebbfc4758b529ae6634d74611dc1a777b3fbc1dcb2fef8c7fd0f7a4e89`；源码 `fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10`。
- Agent `sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c`；源码 `10905c01259115560bdbbef504c2ee669dee1717`。只包含旧协议兼容的最小重绘修复。
- 新运行目录 `/srv/ido-mobile-candidate-v1/designer-workspace-20261001-v1`，父目录 `/srv/ido-mobile-candidate-v1/native-admission-20260927-v1`。
- 新 manifest `77862e3991a1729f660327248db0657849f4b92aa72fd13d15eb52abd63139b0`；新 template `e28801e2ff51b8ac32f021d6e355c3163a702ac830380b5564f3ff0e89771f48`。
- 控制器 `C:/Users/pp/.codex/worktrees/ce29/app-ui-opt/.tmp/workspace-rollout-7b842795f139/ido-workspace-switch-20261001.py`，35012 字节，SHA-256 `f059771a1bb7b5aaaf55b0fcd3efeb0b075fe72b1a439db0a30c9698553c6612`。
- 固定执行范围 SHA-256 `5e1ccbe09cabea8efc784361048282ce2fa27fcabbd131db26052c4ef387cc07`。

## 用户操作

1. 通过现有阿里云终端上传**一个**文件 `ido-workspace-switch-20261001.py` 到 `/home/ecs-user/`，保持文件名不变。
2. 完整复制 [执行命令](designer-workspace-server-switch-command.txt)。命令先验证文件摘要，再依次 stage → check → apply；前序失败即停止，不继续切换。执行期间暂不使用 App 发起生成/下单。
3. 将最后输出发回。`workspace-live` 才表示脚本完成切换并开放受理；`workspace-restored-old` 表示已恢复旧服务，不能当成新版本上线；`WORKSPACE_ROLLOUT_FAILED` 或其它错误保留完整输出，不盲目重复 apply 或删除回执。

```bash
sudo -n python3 -I -B - <<'IDO_WORKSPACE_SWITCH'
import hashlib
import sys
from pathlib import Path
p = Path('/home/ecs-user/ido-workspace-switch-20261001.py')
if any(q.is_symlink() for q in [p, *p.parents]) or not p.is_file():
    raise SystemExit('SWITCH_FILE_PATH_INVALID')
with p.open('rb') as f:
    data = f.read(65537)
if hashlib.sha256(data).hexdigest() != 'f059771a1bb7b5aaaf55b0fcd3efeb0b075fe72b1a439db0a30c9698553c6612':
    raise SystemExit('SWITCH_FILE_DIGEST_MISMATCH')
code = compile(data, str(p), 'exec')
for args in [('stage',), ('check',), ('apply', '5e1ccbe09cabea8efc784361048282ce2fa27fcabbd131db26052c4ef387cc07')]:
    sys.argv = [str(p), *args]
    exec(code, {'__name__': '__main__', '__file__': str(p)})
IDO_WORKSPACE_SWITCH
```

## 执行和恢复范围

- stage 再核验父运行清单、两份实际新镜像完整文件/来源/层/配置和启动挂载，新增受保护运行目录；check 复核数据库、空闲计数和登录资源。
- apply 关闭新请求受理，重新检查 9 类未完成业务；将真实候选数据库 pg_dump 到新操作私有目录，只读保存并验证摘要/备份目录清单。备份后再次复核任务空闲，再安装 `designer_workspace`。
- DDL 为单事务、准确库名/cluster system ID/OID/既有 schema 校验、5 秒锁/30 秒 SQL 限制，只增草稿表、索引、行级权限及独立版本账本，不改写 0138 迁移账本。安装失败事务回滚；响应不明确时读取实际 schema 状态，不盲目重试。
- 切换后检查服务、TLS/Web/登录页面，以及新 API 真实匿名推荐模板读取，通过后开放受理。模板读取不提交生成、不扣积分；只记录数量，不记录用户数据。
- 停服务前失败恢复旧服务受理；停服务后失败最多启动旧版本一次；恢复失败则关闭受理并停止托管服务，不重复启动、不删除卷、不自动恢复数据库。服务回退保留已经成功安装的草稿 schema 和记录。
- 操作窗口 1800 秒，启动前剩余窗口检查沿用验证过的有界流程；这是脚本执行边界，没有创建用户时间提醒或自动任务。

## 验证与限制

34 个不同运维用例通过，涵盖父文件/镜像摘要、数据库身份/版本、待处理意图、备份失败/期间任务到达、新启动失败/双失败、模板读回失败和容器变化；Ruff/ESLint 与复制命令语法通过。封装后重新解封 8 个 payload、逐字节核验 90 个运行文件和执行范围。

实际 Linux 发布校验器在 UID 1000、无网络、无宿主 Docker socket 的隔离容器中通过 90 文件检查。真实临时 PostgreSQL 演练通过错误线上身份拒绝、准确 DDL 安装、重复安装拒绝、RLS/历史迁移不变，以及 pg_dump → 独立数据库 pg_restore → 账本/旧 schema 核对。演练只在内存替换临时库身份字面量；没有修改服务器 SQL 中的固定身份。真实线上备份尚待执行，这份本地恢复演练不冒充线上备份恢复。

中间问题保留：首次 pytest 自动加载 Windows 插件依赖失败，改用禁用无关插件自动加载的隔离 pytest 后正常执行；首个临时 DB 缺少既有 durable task 前置结构而失败，补齐仓库实际前置 SQL、重建本次临时容器后通过。两个临时容器均核对准确 ID/任务标签后停止，tmpfs 数据释放；未触碰其它容器。

下一步：收取实际 `workspace-live` 回执后验证外部 HTTPS 模板读取及服务状态，再继续原 C01/C06/C07、D03/D04/D05、X01/X02/X06 验收。山形 T 恤真实展示、真实时长/效果和新客户端真机 UI 尚未验收；本次服务端交付不自动关闭这些问题。手机新包继续等待用户明确指示。
