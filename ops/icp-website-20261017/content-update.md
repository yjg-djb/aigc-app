# 官网五个主模块介绍更新（2026-10-17）

用户要求适当丰富官网内容，并按 APP 的主模块分别介绍。官网现在按「首页、创作、展示、市场、我的」组织五个板块，每块有简短用途说明和三条主要功能；顶部导航同步为五个入口，手机端保留可见导航。沿用原有图片及视觉风格，保留首页与隐私页的备案号、工信部链接，不恢复“即将上线”提示。

## 内容依据与边界

模块名称依据 `apps/mobile/src/platform/navigation/contract.ts` 与 `App.tsx`。功能依据移动端 discover、create、studio、market、profile 和订单/售后页面实现。介绍覆盖灵感内容、AI 设计沟通、模特与场景展示、商品和定制选择、作品/收藏/订单管理。不加入钱包充值提现、支付上线承诺、未完成的浏览足迹与评价功能。代码核对用于确定介绍范围，不代表所有功能已完成上线验收。

## 当前状态

用户已在服务器执行更新器成功（status=updated），原文件备份到 `/var/backups/ido-website-content-20261017-izu1sfuc`。2026-10-17 21:40（北京时间）公网验收通过：主域名、www 和 staging/ido 的首页、CSS、隐私页共9个请求均返回200，摘要全部匹配；五个模块已上线，备案链接保留，旧上线提示已删除。详情见 `observed-content-live.json`。桌面和 390×844 手机尺寸预览通过：五个导航对应五个板块，图片正常，无横向溢出，备案链接保留。更新器通过编译、旧版更新、重复执行和输出摘要定向检查。只有 index.html 与 styles.css 会更新；privacy.html 保持现有内容。

## 发布

将同目录 `update-website-content.py` 上传到 `/home/ecs-user/`，执行：

```bash
printf '%s  %s\n' 'e37e5b556afa51335e17d29e79fa289e8b590f226289850cc1bf761d321d6847' "$HOME/update-website-content.py" | sha256sum -c - && sudo -n python3 -I -B "$HOME/update-website-content.py"
```

更新目录固定为 `/srv/ido-website/releases/ido-20261017-6adbab9adf980a9e/site`。主域名、www 和 staging/ido 共享该目录，执行一次即可同时更新。无需修改 nginx 或重启服务。

更新器检查旧版/新版摘要，先将原文件备份到站外 `/var/backups/ido-website-content-20261017-*`，再原子替换文件并保留文件权限和属主。重复运行返回 already-current；未知内容会拒绝。替换失败会尝试恢复本次已更改文件，并明确报告恢复错误。若需人工回退，使用本次输出的 backup 目录恢复这两个文件，不要重新运行更早的修复或页脚脚本。

## 验收

执行结果应为 updated 或 already-current。再访问主域名、www、staging/ido 检查页面与 CSS 返回 200、摘要匹配、五个板块/导航可见、首页和隐私页备案链接正确。

| 文件 | 更新前 SHA-256 | 更新后 SHA-256 |
|---|---|---|
| index.html | eb23d9ea64912da6839f4733f1842bfe1ad30becfa8a1e9766e7a0b757e23791 | e28e9fa2bb9eff2961ff1bcaaa36b85df6f2fadbdfe54cc44787442f246308f4 |
| styles.css | 6549fd4833d06509645ad6c895fe7bb70d996576b70fe17a885f5bd7b62d32d5 | 936402d0e1de7370b8914cc2ad2c133d3f8463fda2ce671be52d5a4bc94bbaf4 |

privacy.html 摘要保持 `01af5bbf6792977971dd5429367adfb7615ce4396fd538df10c12c7a9d527ec0`。

Git 发布前基线：`4476f5dcba7275999f62e748d92da46172755275`；恢复分支：`codex/checkpoint-website-content-20261017-4476f5dc`。只提交此次官网源码、更新器和记录，不包含同工作区的支付等其他未提交工作。
