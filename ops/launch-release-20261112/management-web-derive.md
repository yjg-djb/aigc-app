# launch0149 管理网站装配

本地网站构建与验证完成，未部署，未构建 APP。

## 固定产物

- 源码提交：`1cce4e050cc6e48a07839d4750ddee967aada946`
- 源码目录：`.tmp/launch0149-management-20261112-v1/source`（1050 文件）
- 源码清单 SHA256：`a7e6b48e1e44805336a4b005cbfd41bb98ccd6164039664ed39ac2bd2d45d888`
- 网站目录：`.tmp/launch0149-management-20261112-v1/web`（58 资源 + manifest）
- 构建清单 SHA256：`67c1d42de9ebd7b8b086b8abac75689881d7067edcd07b3c106b51c19d10d2f5`
- 转换后服务清单 SHA256：`b6b9c0a605398b2033581912a5699a706cedd3fc33daad367197513000489b0e`
- 共享额度页：`assets/AiExperienceSettings-BY54gbeW.js`，SHA256 `a3bc56eb5b9454aea3d5b4877cad2e5f2fd9240d4a525b1f3dcef66807fd9a4e`
- 账号额度页：`assets/UserManagement-BHCFU2KS.js`，SHA256 `cdbab4a55f1de0f46fc564ee4f74d63d7acb9234864f294afd8c3e5a5659ed4c`

实际使用 Node 24.22.1 / Vite 6.3.5 和已安装依赖，无依赖安装或升级。固定提交导出由现有构建器在构建前后逐文件校验；单入口及现有预算检查通过。初始 JS gzip 87743 字节、CSS gzip 12615 字节。未重新下载验证依赖供应链。

## 接口

`management-web-derive.py` 无自动执行入口。先运行既有 0149 runtime 派生，再调用：

```python
after = derive_management_web(
    verified_0149_runtime_files,  # dict[str, bytes]
    fixed_web_files,              # dict[str, bytes]，相对 web 目录
    source_manifest_raw,
    source_commit="1cce4e050cc6e48a07839d4750ddee967aada946",
    expected_runtime_pins={"manifest": verified_manifest_sha, "template": verified_template_sha},
)
```

调用方必须提供经过前序验证的 runtime pins；不能从未验证外部输入自行计算后视为可信。模块再次核验父 runtime 完整清单、模板及 launcher，新 web 固定构建摘要、源码摘要与提交、全部资源路径/摘要/引用、单一管理入口和现有环境配置。因此不能夹带另一个未审查的 UI 或路由构建。保持 staging 的 /manage/、现有 OIDC/API 地址及同源契约。

完整替换 management-web 后，非 web 仅允许五个文件变化：remote-edge.mjs 中唯一旧 web SHA；linux-start.py 中唯一完整 web 文件摘要字典；linux-runtime-template.json 的 edge launcher 摘要；linux-runtime.py 的模板摘要；ai-deployment-manifest.json 清单与来源。compose、服务镜像、数据库、journal、身份和支付配置保持不变。

记录 webChanged=true、edgeChanged=true（绑定字节变化）、edgeRoutesChanged=false，以及 launch0149ManagementWeb 来源。父 runtime 历史记录继续作为来源保留。最终发布包必须使用返回的完整集合和新 pins，不能继续宣称管理端未更新。

## 已执行命令

以下输出目录须全新；复跑应选择另一个全新目录，再同步审核新构建摘要。

```powershell
node ops/unified-release-20261107/prepare-web.mjs 1cce4e050cc6e48a07839d4750ddee967aada946 .tmp/launch0149-management-20261112-v1/source
node ops/designer-workspace/build-purchase-management.mjs .tmp/launch0149-management-20261112-v1/source .tmp/launch0149-management-20261112-v1/web a7e6b48e1e44805336a4b005cbfd41bb98ccd6164039664ed39ac2bd2d45d888
& 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe' -I -B -m unittest discover -s ops/launch-release-20261112 -p test_management_web_derive.py -v
node node_modules/vitest/vitest.mjs run tests/unit/ai-experience-policy.test.ts tests/unit/ai-experience-settings.test.tsx tests/unit/user-management-experience-ui.test.tsx tests/unit/management-css-sources.test.ts tests/unit/management-edge.test.ts --project ordinary
```

装配 11 项、Vitest 5 文件 / 28 项通过。装配测试只在内存中使用合成镜像 ID，未保存可部署 runtime。执行了真实 linux-runtime 模板读取器和 linux-start 挂载校验器（Docker cp 适配为内存 TAR），以及真实 Node 回环 HTTP + 现有 loadManagementWeb。深链接和两个新 JS 返回相同资源字节/no-store，隐藏清单与缺失资源 404，POST 405，篡改拒绝。负例覆盖每个父 runtime / web 文件篡改、缺失/额外成员、提交/清单/来源变化、挂载放宽、启动校验锚点不唯一。

未完成：最终实际 edge 容器启动、后台登录浏览器验收、线上部署、真实账号免费次数使用验收。静态回环 HTTP 不代表这些完成。发布后重新加载已打开的管理页面；服务器不会替换浏览器已经运行的旧 JS。
