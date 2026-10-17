# 官网备案页脚更新（2026-10-17）

用户明确要求删除“iOS · Android 即将上线”，并在页面最底部添加能打开工信部备案系统的备案号。官网首页两处提示已从源码删除，首页及隐私说明页底部新增居中的“粤ICP备2025438621号-1”，链接为 https://beian.miit.gov.cn/ 。原有页面其他内容不变。

## 当前状态

源码已完成；本机浏览器桌面及 390×844 手机尺寸预览通过。更新器语法和六项离线检查通过，包括精确输出摘要、站外备份、重复执行、混合状态继续、未知版本拒绝与写入故障回滚。用户已在服务器执行成功（status=updated），原文件备份到 `/var/backups/ido-website-footer-20261017-dtcdk533`。2026-10-17 19:23（北京时间）公网验证通过：主域名、www、staging/ido 的三文件共9个请求均返回200，摘要与下表一致；HTML中上线提示已删除，备案号为footer最后一个链接，地址正确。公网内容与已完成桌面/手机预览的源码一致。

## 发布

将同目录 `update-website-footer.py` 上传到 `/home/ecs-user/`，执行：

```bash
printf '%s  %s\n' '10ab34cf4a56efacf1776890845fea123dd15996bf1e761a63e793109a41e8e1' "$HOME/update-website-footer.py" | sha256sum -c - && sudo -n python3 -I -B "$HOME/update-website-footer.py"
```

更新器仅原子替换当前静态目录内 index.html、privacy.html、styles.css；操作前检查旧/新摘要，备份到 `/var/backups/ido-website-footer-20261017-*`（实际目录在执行结果中）。失败会尝试恢复已替换文件并明确报告恢复错误，不修改 nginx、不重启服务。主域名、www 和 staging/ido 共享该目录，执行后同时更新。

不要再运行旧 `repair-fcztcx.sh` 做本次更新：该修复器校验的是修改前首页摘要，正常情况下会拒绝新首页。

## 验收

确认执行结果为 `updated` 或 `already-current`，再从公网验证首页两处提示消失、页脚备案链接正确、首页与隐私说明和CSS均返回200。HTML/CSS最终摘要：

| 文件 | SHA-256 |
|---|---|
| index.html | eb23d9ea64912da6839f4733f1842bfe1ad30becfa8a1e9766e7a0b757e23791 |
| privacy.html | 01af5bbf6792977971dd5429367adfb7615ce4396fd538df10c12c7a9d527ec0 |
| styles.css | 6549fd4833d06509645ad6c895fe7bb70d996576b70fe17a885f5bd7b62d32d5 |

Git发布前基线：848baffa2f6bead1f8ffa9b1ebd4f32aafe20379；恢复分支：codex/checkpoint-website-footer-20261017-848baffa。实际服务器回退使用本次输出的站外备份，不依赖Git回退。
