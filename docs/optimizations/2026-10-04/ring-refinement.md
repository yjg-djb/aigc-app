# 戒指精修传图修复

基线 `3a9b9cab9ce7633d31b4a92c0a8ea8d305943358`，检查点 `checkpoint/ring-refinement-20261004`。

## 已确认缺口与修改

原 ImageAgent 的精修提示要求保留上一张候选图中正确的细节，但模型请求仍只携带原始模板，未提供那张候选图。现在精修沿用同次执行、同张图片已捕获和审核的像素，重新校验后追加到原模板之后，明确二者角色；完整用户需求和原模板仍是设计与审核依据。

多个输出只精修未通过的图片，保留已通过图片及其审核身份。图片索引、精修轮次和候选像素绑定，调用总图数不超过原有 count × (1 + max_auto_refine)。未知审核停止后续额外出图，精修轮数没有增加。

仅使用当前执行内已验证的候选像素，不扩远程地址白名单。缺少可信像素或不能在现有四图上限内保留全部原参考时，返回明确错误。候选像素不放入最终提示词、输出日志或诊断信息。AppImageProvider 为非零图片索引补齐独立幂等身份，第零张沿用旧身份。

质量判断、明确需求检查和结算规则未改变。没有构建安装包、切换服务器或调用真实付费模型。

## 验证

最终一次离线 pytest 批次 137 项全部通过，包含真实 PNG 像素解码、Ark 请求封装、生成到审核像素交接、并发任务隔离、精修预算、模型请求身份、产品流程和刻字回归。该计数不累加中间复验。

文件：test_generated_image_handoff、test_image_capture、test_asset_stage_timing、test_production_workflow、test_app_image_provider、test_image_refinement、test_ring_engraving_delivery、test_quality_advisory、test_image_agent、test_asset_reviews_and_versions。

变更 Python 文件 Ruff 与 git diff --check 通过，独立代码审查通过。mypy 因现有环境未安装而未运行，没有为此安装依赖。

## 线上证据与交付边界

用户回传的月弧戒指记录已证明：需求获受理，初次生成及一次精修完成，最终视觉模型记录 1 个缺项、2 个偏差并拒绝交付；该任务预占的 1 积分已释放。后续定向回读中，检查模型报告刻字已出现，拒绝原因是自动多视图展示板内戒指宽厚、比例不一致（见同日 source-composition.md）。这是持久化模型评语，不是本地对原图的独立检查；精修传图缺口不能被认定为唯一线上原因。详细出处见前日 community-counts-and-ring-diagnostic.md。

当前补丁尚未上线。以后交付须收录新增 app/agents/image_refinement.py，并在空闲窗口更新；新请求体不能重放已终结旧任务。用户新提交的创作走新任务身份，旧失败记录及已释放积分保持原审计结果。源码回退应审查后 revert，不代表回退任何线上记录。
