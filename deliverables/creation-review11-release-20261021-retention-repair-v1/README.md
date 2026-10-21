# 第10轮维护临时目录修复（安装及一次手动验收通过）

工具来源：`39b09227d344c52cfb43e08d7da7980337dfce3c`。

- `maintenance.py`：127444字节，SHA-256 `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`。
- `repair-manifest.json`：SHA-256 `019b0c6606d97658092c28579630da105a96baff9db5e4352b86ff12668d3ad8`。
- 父维护脚本：SHA-256 `f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b`。

从同一已提交工具版本的固定公开父归档导出；重复导出字节一致。独立解封核验23份内部文件，只有公共Docker临时目录一行变化，其他22份逐字节保持；外层及全部内部Python编译通过。代码未执行。

本地候选验证21项通过，Ruff通过。原`repair-manifest.json`的`installed=false`是生成时状态，不改写历史产物。用户已返回安装成功截图，见[安装观测](../../ops/creation-review11-release-20261021/observed-retention-install.json)；[一次手动清理验收](../../ops/creation-review11-release-20261021/observed-retention-acceptance.json)已通过，两项删除计数均为0，`rolloutReady=false`。

用户已执行[01备份并安装维护修复](01备份并安装维护修复.txt)。该命令在固定原摘要基础上内存转换，必须得到同一候选SHA；校验现有维护锁及unit，保存原0400备份和操作收据后原子替换。不运行maintenance，不启停timer或应用服务。成功输出phase=installed只代表文件安装，不代表定时清理恢复；现有failed状态可能保留至下次自然运行。[02仅恢复原维护文件](02仅恢复原维护文件.txt)仅供需要恢复时使用，不要在安装后顺手执行。恢复不撤销数据库已发生的清理。详见[修复准备说明](../../ops/creation-review11-release-20261021/retention-tmpdir-repair.md)。

安装器与命令来源：`c0cda8683417b22937db5cb34b08ddb7ff057d97`；23项安装/恢复离线测试全过，命令正文AST与已提交安装器相同。具体摘要见 `installation-commands.json`。已收到用户安装回执及一次手动清理完成证据。

已执行的实际清理验收沿用现有30/90天规则；影响范围见[影响范围](../../ops/creation-review11-release-20261021/retention-tmpdir-repair.md)，不能把验收命令称为只读。

用户已执行[03运行一次既定清理并验收](03运行一次既定清理并验收.txt)，来源提交`f41f16ee234eb4e0288ae270346051bfa5949fda`。这一步会实际清理过期业务记录，沿用现有30/90天规则。仅启动一次，不自动重试；同次日志和状态全部匹配才输出`retentionVerified=true`。失败或超时不代表数据库未变；请回传结果再判断。命令SHA等固定值见`acceptance-command.json`。用户结果为retentionVerified=true、Result=success、ExecMainStatus=0，timer保持active/enabled。此次验收已完成，无需重复执行03。下一次自然定时运行及第11轮完整发布仍待各自验证。
