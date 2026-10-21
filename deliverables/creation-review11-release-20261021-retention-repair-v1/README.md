# 第10轮维护临时目录修复候选（未安装）

工具来源：`39b09227d344c52cfb43e08d7da7980337dfce3c`。

- `maintenance.py`：127444字节，SHA-256 `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`。
- `repair-manifest.json`：SHA-256 `019b0c6606d97658092c28579630da105a96baff9db5e4352b86ff12668d3ad8`。
- 父维护脚本：SHA-256 `f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b`。

从同一已提交工具版本的固定公开父归档导出；重复导出字节一致。独立解封核验23份内部文件，只有公共Docker临时目录一行变化，其他22份逐字节保持；外层及全部内部Python编译通过。代码未执行。

本地验证21项通过，Ruff通过。`installed=false`、`rolloutReady=false`。线上维护文件及关键隔离条件已核对，不是安装命令、服务器修复完成或第11轮发布回执。

当前由用户执行[01备份并安装维护修复](01备份并安装维护修复.txt)。该命令在固定原摘要基础上内存转换，必须得到同一候选SHA；校验现有维护锁及unit，保存原0400备份和操作收据后原子替换。不运行maintenance，不启停timer或应用服务。成功输出phase=installed只代表文件安装，不代表定时清理恢复；现有failed状态可能保留至下次自然运行。[02仅恢复原维护文件](02仅恢复原维护文件.txt)仅供需要恢复时使用，不要在安装后顺手执行。恢复不撤销数据库已发生的清理。详见[修复准备说明](../../ops/creation-review11-release-20261021/retention-tmpdir-repair.md)。

安装器与命令来源：`c0cda8683417b22937db5cb34b08ddb7ff057d97`；23项安装/恢复离线测试全过，命令正文AST与已提交安装器相同。具体摘要见 `installation-commands.json`。尚未收到服务器安装回执。
