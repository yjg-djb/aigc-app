# IDO造物官网界面与上线：交接给 Claude（2026-10-17）

## 1. 用户最新要求与接手范围

用户明确要求：“你这个官网界面以及上线你做个交接文档，我个Claude去做吧，你做的太慢了，然后你继续指导我做其他工作。”

因此本次交接只负责独立官网的界面及发布。Codex 已停止官网实现、测试和重打包，继续指导用户准备微信开放平台的其他必填资料。不要重新启动支付后端、APP SDK、安装包构建或其他服务改造。

用户还明确要求：“没有要求填写你就不要给我增加工作。”不要再次索要客服邮箱、电话、ICP号码等当前微信表单没有要求填写的信息。英文名称、英文简介、应用类目是选填，留空。不要虚构联系方式、备案号、商店链接或已上线状态。

## 2. 正确仓库与 Git 状态

- 工作区：`C:/Users/pp/Documents/Codex/ido-claude-full-20261013`。
- 分支：`claude/mainline-unification`。先读该工作区 `AGENTS.md`。
- 官网开始前 HEAD：`a311cadb3766e510bf2f9643114dd25033aa0f4f`。
- 检查点：`checkpoint/ido-website-before-20261017-a311cadb3`。
- 官网初版提交：`c8c1f5fdc0afcaef165f3ed01100839c52a7fe74`。
- 安装器 v2 提交：`498cd3d580f97facedba76bf6c5b18fe38309331`。
- v3 源码、材料及本文将在本次交接提交一并保存；接手时用 `git log -3 --oneline` 查看最终交接提交。

目标工作区还有另一项正在进行的微信服务端装配改动，涉及 `.env.example`、`server/`、`tests/`、`package.json`、`vitest.config.ts`、`ops/staging/wechatpay-signer/`、原微信交接文档等；另有其他人的 `docs/audits/2026-10-17-full-review.md`。全部保留，不要整体 add、restore、reset 或 clean，不要把这些文件发布到官网服务器。

当前 Codex 聊天的 cwd `C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt` 是另一个分支，不能当作主线编辑。其 `tmp/ido-website-20261017/` 只是本次工作暂存，正式交付以本工作区为准。没有已完成或交付的 v4。

## 3. 官网已经做好的内容

源码目录：`websites/ido-official/`。

- `index.html`：独立产品介绍、AI辅助创作、个性化实体商品定制、界面预览、业务流程、下载状态。
- `styles.css`：响应式布局，纸白/墨黑/薄荷配色，SVG创作示意。
- `privacy.html`：仅针对该静态介绍网站的隐私说明，不是完整APP隐私政策。
- `assets/`：现有APP图标及三张实际组件的本地测试数据预览。
- 纯静态、无前端构建依赖、无JS、表单、外部字体或追踪脚本。

名称为用户接受的“IDO造物”；主体为“深圳市丰创智拓科技有限公司”。应用尚未正式上架：页面如实标记 iOS/Android 内测，没有公开下载、虚假商店按钮或安装包链接。界面图标注“设计预览/本地测试数据”；不能改称真机截图或真实交易证明。

本地预览服务器当前运行于 `http://127.0.0.1:8768/dist/`，服务目录是上述暂存目录，页面已在用户右侧浏览器打开。若继续修改目标源码，应让预览改为对应新源码，避免检查旧暂存副本。

视觉与素材证据：

- `docs/optimizations/2026-10-17/ido-website/qa/`：1440桌面、375手机、首屏截图和四种宽度检查。
- `docs/optimizations/2026-10-17/ido-website/static-check.json`：本地链接和素材哈希检查。
- `docs/optimizations/2026-10-17/ido-website/materials/README.md`：图片来源与表达边界。

四种视口320/375/768/1440无横向溢出，图片已加载，导航和隐私说明往返已验证。官网界面可由Claude继续调整；不要因此改消费者APP的布局和组件。

## 4. 线上事实：尚未发布成功

拟用地址：`https://staging.fcztcx.com/ido/`。

2026-10-17最新独立公网 GET：HTTP404，标题 `404: This page could not be found.`。当前根网站是已有Next.js应用，不能把它当新官网已发布。

用户终端：`ecs-user@ido-staging-app-01`。

- 主站文件：`/etc/nginx/sites-available/ido-staging`。
- 启用链接：`/etc/nginx/sites-enabled/ido-staging` 指向上述文件。
- 用户回传原文件 SHA256：`480fee13ed2071a31e8bc5ef364bd656fa740a93d19a885f69bbab15cdc388a1`。
- 目标为唯一443 HTTPS server，`server_name staging.fcztcx.com`，存在唯一 `location / {`，代理 `127.0.0.1:3000`。
- 其他已有入口包括 `/auth/`、`/app-api/`、`/manage/` 和 `/mobile-candidate/`，都不在这次官网发布范围。
- 完整的配置文件路径投影已经保存在 `docs/optimizations/2026-10-17/ido-website/observed-nginx-paths.json`，不需要再让用户重复采集。

两个已确认的nginx目录以外的配置文件：

1. `/srv/ido-mobile-candidate-v1/nginx/nginx-candidate.http.conf.example`（现有候选HTTP map和日志配置）。
2. `/etc/letsencrypt/options-ssl-nginx.conf`（Certbot配置）。

不读取或回传私钥，不让用户粘贴完整 `nginx -T`。已有只读投影已经足够定位当前问题。

## 5. 三次安装尝试和当前明确阻断

三个文件上传后SHA都通过。用户执行结果如下；失败均在自定义预检阶段，代码路径尚未修改站点、创建发布目录或reload nginx。wrapper可能已经创建 `/var/lib/ido-website-deploy/uploads/ido-20261017-3619793ac6c475c6/` 暂存了固定plan和归档；不要要求用户清理它。

| 版本 | 回执错误 | 原因与现状 |
| --- | --- | --- |
| v1 | `NGINX_GRAPH_PATH_UNSUPPORTED` | 漏收录上述准确的 `/srv/.../nginx-candidate.http.conf.example`；v2已经修复，未放宽整个/srv。 |
| v2 | `NGINX_TOKEN_INVALID` | 词法器误拒合法空引号。仓库原模板含 `proxy_set_header Upgrade "";`；v3已修复为引号闭合且实际消耗字符，保留空值。 |
| v3 | `IDO_LOCATION_ALREADY_PRESENT` | **尚未修复：`no_ido_locations()` 使用 `'/ido' in arg`，把路径中间的字符串误当官网根路径冲突。** |

用户最后执行了只输出相关location的只读命令，唯一结果：

```nginx
location = /mobile-candidate/static/ido-test-cover.png {
```

它是现有图片路由，与 `/ido/` 不重叠。不要删除、重命名或覆盖这条图片路由。

当前应做的最小工程工作：

1. 修正 `ops/ido-website-20261017/deploy-static.py` 的 `no_ido_locations()`，按location的实际URI根边界判断，不能按任意子串判断。
2. 加入真实图片URI回归，保证它和 `/ido-assets/`、`/idolatry` 不被误拒；真正 `/ido`、`/ido/`及子路径、保留的 `@ido_website_not_found` 仍应识别冲突。正则location及其他server的作用范围需审慎处理，不能简单关闭检查。
3. 当前该函数对配置图所有文件也做了扫描，可能对其他server误报；若调整扫描范围，须保持目标HTTPS server的include完整展开，不能漏掉真实冲突。
4. 用现有fixture运行针对性回归并复核，然后生成新的安装器。不要再让用户执行v1/v2/v3；v3会重复误报。

用户已经因三次重试不满意。先把可复现问题和必要检查一次处理好，再给明确的可执行文件，避免让用户继续当测试环境。

## 6. 发布工具、摘要与恢复边界

- 工具：`ops/ido-website-20261017/`，原引擎、固定plan、封包器、单文件生成器、fixture及测试都已保存。
- 单文件交付：`deliverables/ido-website-20261017/`。保留v1/v2/v3用于追溯，均不是当前可直接重试的合格发布版本。
- 说明：`ops/ido-website-20261017/DEPLOYMENT-PLAN.md`。
- 测试：v3离线23/23通过，独立复核了词法修复和三份真实模板。但nginx命令及TLS响应是模拟，**这些通过没有覆盖最后发现的实际图片路由误报，不是上线成功证据**。

固定静态发布ID：`ido-20261017-3619793ac6c475c6`，7文件共257,509字节。

- 内容归档226,384字节：`c7f33c17c4d7ab0294da39e9a769f3be84424bc13ed5f4abda1fceb1f5c09a24`。
- manifest：`8462e4fbb1ce9d076b3383294b407240b1c404f4df389fe54fc70befb075bb60`。
- plan：`8295691fafdd2fc6d6cb04fa2dbd6473da298ab5d68d2c6e3800e0d5f66fecca`。
- v3安装器344,335字节：`806ed9d1d0ba136536efad00b4aa6eedad3a526b6aea5704d42a2bbc70c3c0d7`。

v1/v2/v3 plan及静态归档逐字节一致，旧暂存可以复用。新版本若修改plan或网页归档，必须处理暂存版本，不能让用户手动删除未知目录。`.gitattributes` 已固定本次目录的交付字节，避免Windows换行转换破坏SHA。

发布设计仅新增 `/ido` → `/ido/` 的308和 `/ido/` 静态alias。保存原站点精确字节与元数据，`nginx -t`成功才reload，逐文件校验与原入口回归，失败恢复；并发改动时拒绝覆盖。没有必要替换主线业务容器、数据库或API服务。

既有项目约定是服务器命令由用户执行。官网创建和上线已获用户授权，不必重复询问泛泛的“是否继续”；给出完成审查、固定摘要的具体操作。不要执行或要求任何真实支付、退款或APP安装包构建。

上线后需要服务器成功回执和外网访问验证：首页、CSS、图片和隐私页内容符合manifest；404及/ido跳转正确；浏览器实际打开最终HTTPS地址后，才把地址作为可提交的应用官网交给用户。

## 7. 微信申请材料已完成，供Codex继续指导

`deliverables/wechat-application-20261017/` 包含填写清单、素材ZIP和以下文件：

- `ido-wechat-icon-28x28.png`，28×28，PNG，1,204字节。
- `ido-wechat-icon-108x108.png`，108×108，PNG，10,960字节。
- `04-business-flow.png`，1600×1000，186,538字节，为业务逻辑图，不冒充真机截图；用户表单明确允许逻辑/交互流程图。

移动应用名称：IDO造物。

简介：IDO造物是一款AI辅助创作与个性化商品定制应用，支持创意设计、作品展示、商品选购及订单管理。

应用市场选择“未上架任何应用市场”。英文名称、英文简介、应用类目留空。官网暂等Claude发布验证后补上，其余材料可以先填写。当前移动应用还未创建，尚无AppID，不要沿用早期文档里“审核已通过”的错误假设。
