# 维护上下文验证：当前结果与待授权动作

主线仍处维护切换准备，未上线。本步增加 rehearse-order-expiry-context.py，用实际固定 31 文件包和新旧运行文件测试上下文加载，宿主读取和镜像查询由本地适配器提供。测试不获取维护锁、不执行服务命令。

本地 5 项中 4 项拒绝用例通过：运行文件改变、状态转换源码改变、错误镜像用户、错误整包摘要。完整成功加载用例未通过：精简 Python 镜像及已有业务 Python 镜像均缺 cryptography，加载 backup-rehearsal.py 时 ModuleNotFoundError。未安装依赖或用替身绕过加密库；该测试套件不能报告全部通过。

真实服务器通过 SSH 执行 sudo python3 -I -B 的 AESGCM 导入检查，返回 backup-aesgcm-import-passed，确认实际宿主具备依赖。

准备好的后续动作：通过 SSH stdin 将 ops/mobile-candidate/order-expiry-context.py 以内存方式执行于 ecs-user@47.115.73.81，使用 sudo python3 -I -B。先独立核验既有安装验证器，再验证服务器现有 30 文件工具清单 8c6a2b974e2901d137f404ec4146bc9896de2bc4602fd5e833003ac7dc5bb41b，调用 prepare，前后比较原只读 preflight。只输出布尔状态和模块名称，不取得 Progress/维护锁、不调用 build/execute、不写入远端源码或密钥、不访问或更改业务记录、不停启服务、不调用审核。

自动审批拒绝上述新源码传输与 root 内存执行：原授权仅明确覆盖旧固定交付包，尚未明确覆盖新增源码。本动作未执行，需要用户针对新源码传输与内存检查明确授权，不通过间接路径绕过。即使该动作通过，也只验证已安装旧组件上下文；不能声称新 31 文件包或实际切换整体已验收。

沿用阶段检查点 checkpoint/expiry-final-readiness-before-20260921，本步仅新增本地测试与记录。测试成功项不代表真实宿主验证；失败与待授权限制均保留。
