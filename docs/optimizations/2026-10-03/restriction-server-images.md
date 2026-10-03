# 创作与展示限制精简：服务器双镜像交付

本轮完成服务器构建交付准备，尚未执行远端构建、安装或切换。业务源码 `5ca861241885e376ac192a7c23bd1f51d44963b3`；交付工具 `a0819a1b0a061f3fc78d8142eeb09ef55cd0d38b`；检查点 `checkpoint/restriction-delivery-before-20261003-6646e364e`。

## 用户执行

[完整复制命令](../../../.tmp/restriction-images-a0819a1b0a06/copy-server-images-command.txt) 可全文一次复制到原 `ido-staging-app-01` 阿里云终端。命令共 1,986 行，最长行 182 字节，避免单行载荷过长；文件不含密码、密钥或用户草稿。

它会先核对正在运行的两角色、已知 runtime manifest 和父镜像，再使用缓存父镜像各构建一个新镜像；构建及验证均禁用网络。两镜像都通过清单/行为/兼容校验后才输出：

```text
restriction-images-ready-not-deployed
```

把最后这段结果提供给后续切换准备。它包含真实的 API 和 Agent image ID；这些 ID 必须由服务器产生，不能预先猜测。

本命令只创建服务器镜像和交付证据，不切换服务、不安装 schema、不扣积分、不发起模型调用、不构建手机安装包。旧服务继续运行。若出现失败状态，保留目录和日志，不重跑旧命令；只拿到其中一个镜像不能当作两角色构建成功。

## 绑定与范围

- 固定 runtime：`/srv/ido-mobile-candidate-v1/saved-work-20261002-v1`，manifest `0d0bf7067bbddd5f0e5bc25aeecdcf2d3f09e2221bcc3931afa7b28baf769d39`。
- 父 API：`sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12`。
- 父 Agent：`sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c`。
- 新 API 覆盖 17 个 server 文件，源码清单为 527 文件；另校验输出审核 operator 和离线验证器。
- 新 Agent 覆盖相对线上尚未交付的完整 25 个 app 文件，清单为 148 文件，包括质量优化及其进度/供应商适配依赖；Python 依赖声明未变。不能只复制本轮质量修改的四个文件。
- 构建目录：`/srv/ido-mobile-candidate-v1/restriction-images-20261003-v1`。该目录已存在时拒绝覆盖，以保留局部失败证据。
- 脚本 SHA-256：`91410a231c49868e66bb71157c2f5be396307fb689e0a383dca6083d42ae90c1`。
- 完整复制命令 SHA-256：`a6ecbc00c1d93f70e3ffcc31c3c22a747d7e84394fded6cece64a8c3ad20e74b`。

## 已完成验证

- 交付封装 13 项、API verifier 8 项、Agent verifier 7 项通过；Ruff、ESLint 通过。
- 完整本地源码拼接通过：527/148 文件逐一核对摘要，并实际运行同一镜像内校验器。
- API 执行 28 个合成准入对照，保留输入指纹/诊断隐私检查、旧 schema 与新 output_review checksum/配置导入。
- Agent 执行 31 个合成响应行为场景，验证可选审美不拒交、不触发多余重绘，缺失硬证据/错误人物字段仍拒绝，并用固定旧 DTO 读取完整新输出。
- 交叉审查发现并修复 helper proof 字段不一致及 API status 覆盖问题；真实实拼 proof 再送入服务器相同的 builder.proof 验证，两者通过。
- 本地路径映射仅替换校验器的 `/app` 根；本机没有父镜像，因此这是源码与协议验证，不能写成服务器 Docker 构建已成功。

[结构化交付与验证记录](restriction-server-images-evidence.json)。复现入口为 `ops/designer-workspace/rehearse-restriction-images.py <node绝对路径> <backend python绝对路径>`，需要既有固定父源码清单；该工具不访问服务器。

## 后续切换

收到两个真实镜像摘要后，另行绑定一次新操作：核对 TLS 与回退材料，关准入、确认空闲、备份，在新 API 开启配置并启动前显式安装 output_review，随后切换两个服务、核验、再开放。新增 schema 和结算历史在回退中保留，不自动恢复数据库。

旧 API 不包含新维护 operator，不能直接对旧容器 exec 新路径；后续编排须提供已验证的一次性新镜像维护运行器或等价传输。当前只完成构建交付，未声称安装/切换封装已完成。详见[独立部署复核](../output-review-rollout-review-20261003.md)。

上线之后仍需真实验证刻字→出图→保存→展示；本轮不发起真实生成、不修改界面、不交付 IPA/OTA。
