# 待核准的文件就位方案

本轮仅完成本地交付准备及服务器目标目录只读核对。没有上传、提取、安装或执行服务器源码，没有停服或获取维护锁。

## 当前交付物

- 本地归档：`.tmp/custom-purchase/session-source-delivery-20260921-r2/payload.tar`，4,638,720 字节，SHA256 `2ef97737d504d779a37d23fe2ea1ccfa59671254a6d12d48d65d3ae099dbe536`。
- 完整104文件与11目录清单：[session-source-delivery-inventory.json](./session-source-delivery-inventory.json)，SHA256 `116232acc099a7526d0a8a2599be0f006d28db67d79dcbfe3a95031824dff7b2`。
- 82份候选运行时文件、18份工具源码加1份清单、3份只读预检引导文件。目录0755、文件0444、归档uid/gid/mtime均为0。新候选 admission 目录为空，入口关闭。
- 所有内容由已经固定摘要的公开源码组装，不包含密码、令牌、密钥、数据库或用户订单数据。不构建APK/IPA/EAS，不上传源码。

`scripts/build-session-review-delivery.py` 可从已捕获公开快照及固定 deployment-common 重复生成相同字节；输出目录必须全新，拒绝覆盖。`scripts/check-session-review-delivery.py` 独立固定归档和清单摘要，逐项验证名称、类型、权限、归属和内容，不执行归档提取。可选 `--check-target` 只读核对固定服务器三个目标目录必须不存在，结果不保留目录占用权，安装时仍需原子防碰撞。

## 交付前修复及摘要更新

发现 UnitSelection.replace 在临时名称已存在时，原 finally 仍会 unlink 该名称；替换完成后名称被重新占用也可能误删。现记录独占创建成功标志，替换成功即释放临时名归属，仅清理本次创建的文件，并保证描述符关闭。新增两项真实Linux故障测试通过，原14项回归通过，共16项。

该修复使工具清单摘要更新为 `6ede794ae2ee33fcdebb71a35103a93b274279a08dd396a909a18bddf52eb612`；校验器为 `1226def46800c4b508990ef9114600d4c57b786470633e8730e33748194ea8f5`；预检入口为 `a6463c127bcccb88927f9afea31bfef45cb3e62b3bba0959eb866e2acf119787`。旧本地归档 `session-source-delivery-20260921`（摘要9c72…）已过时，不可作为待交付版本。旧演练文档中的摘要属于历史版本，不再用于本轮安装。

更新后8项交付构建/独立校验、10项安装校验、11项预检、5项组合流程均通过。加上16项单元选择回归，共50项不同测试；重复构建不重复计数。Linux外部服务替身边界沿用前述演练文档。

## 服务器目录只读结果

北京时间约00:39，通过既有严格主机密钥校验的SSH执行固定 `sudo -n ls -ld`：`/srv/ido-mobile-candidate-v1` 为root拥有的0755目录；下列三个目标均不存在。该读操作未传输源码或修改服务器，缺目录是预期结果而非安装失败。

1. `/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1`
2. `/srv/ido-mobile-candidate-v1/session-review-tools-20260920-v1`
3. `/srv/ido-mobile-candidate-v1/session-review-preflight-20260921-v1`

## 后续服务器操作的具体范围（未执行）

需要明确核准的是：传输上述固定归档与校验器，只向这三个新目录放置104份公开文件，并执行唯一只读 `--check` 预检。不运行归档中的 deploy.py，不修改任何现有服务目录、systemd配置、入口、数据库、凭据、网络或预算，不发审核请求、不重启服务。文件就位不等于激活候选，更不等于30/90天登录时效上线。

就位应采用root独占暂存、逐文件摘要/权限检查、fsync和拒绝覆盖的发布；不得直接盲目tar解压到现有base。发现任一目标已存在或部分发布应停止核对，不自动删除或覆盖。若以后清理，只针对本次已确认归属且未激活的新目录，由明确清理步骤执行。尚未生成或运行写入服务器的安装执行器，不能把本方案当作已安装或已通过线上预检。

用户已睡，夜间暂不反复索要新增具体外部批准。先保留上述完整可审交付及边界，继续不受此阻塞的schema0138/定制购买本地主线工作，晨间汇总一次列明待办。
