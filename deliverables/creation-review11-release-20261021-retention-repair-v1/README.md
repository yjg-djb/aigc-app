# 第10轮维护临时目录修复候选（未安装）

工具来源：`39b09227d344c52cfb43e08d7da7980337dfce3c`。

- `maintenance.py`：127444字节，SHA-256 `c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2`。
- `repair-manifest.json`：SHA-256 `019b0c6606d97658092c28579630da105a96baff9db5e4352b86ff12668d3ad8`。
- 父维护脚本：SHA-256 `f7f11637eac493efae0b4ce069423479252d707a3f3df7fa07f263cae6deac4b`。

从同一已提交工具版本的固定公开父归档导出；重复导出字节一致。独立解封核验23份内部文件，只有公共Docker临时目录一行变化，其他22份逐字节保持；外层及全部内部Python编译通过。代码未执行。

本地验证21项通过，Ruff通过。`installed=false`、`rolloutReady=false`。尚未有线上维护文件与隔离环境诊断结果，不是安装命令、服务器修复完成或第11轮发布回执。

当前只执行此前交付的诊断02；不要直接运行候选维护入口。收到线上结果后，再按已验证新旧摘要、现有锁、备份和原子替换准备安装及恢复操作。详见[修复准备说明](../../ops/creation-review11-release-20261021/retention-tmpdir-repair.md)。
