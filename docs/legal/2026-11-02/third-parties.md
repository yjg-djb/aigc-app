# IDO造物第三方服务与组件清单

版本：2026-11-02-v1\
公示日期：{{PUBLISHED_DATE}}\
生效日期：{{EFFECTIVE_DATE}}

## 一 服务端服务

本清单是 APP 隐私政策的一部分。接口调用按您所使用的功能触发，服务端密钥不会放入 APP。下列服务不因此获得读取您通讯录、短信收件箱或整个相册的权限。

| 服务及提供方 | 触发场景 | 必要信息和用途 | 联系及处理说明 |
| --- | --- | --- | --- |
| 阿里云短信；阿里巴巴云计算（北京）有限公司提供通信技术服务，阿里云计算有限公司提供相关咨询服务 | 您主动请求登录、注册或找回密码验证码时，经后端发送 | 手机号、验证码模板参数、发送及回执结果；验证号码控制权、防止冒用 | [通信能力技术服务协议](https://terms.alicdn.com/legal-agreement/terms/suit_bu1_alibaba_communication/suit_bu1_alibaba_communication201802011702_87839.html)、[阿里云隐私承诺与联系渠道](https://security.aliyun.com/trust-center/privacy)。服务商公开说明短信明细保存3年；本地验证码校验摘要另按 APP 政策处理 |
| 火山方舟/豆包；{{AI_CONTRACT_SUBJECT}} | 您请求文字理解、设计、识别或试穿等 AI 功能时，经后端调用 | 本次请求必要的提示、参考图片、本人照片（如主动选择）、上下文、输出与审核信息；完成生成及识别 | [豆包模型服务协议](https://docs.volcengine.com/docs/ark/doubao-model-service-agreement?lang=zh)、[隐私及联系渠道](https://docs.volcengine.com/docs/legal-agreements/volcano-engines-privacy-policy?lang=zh)。相关请求记录及临时内容的处理期限：{{AI_PROVIDER_RETENTION}}。本政策不取得通用模型训练授权 |
| 阿里云内容安全；{{REVIEW_CONTRACT_SUBJECT}} | 上传或生成内容需要安全审核时，经后端调用 | 待审核图片及必要任务标识、审核结论；识别违规风险 | [内容安全服务](https://www.aliyun.com/product/lvwang)、[隐私及联系渠道](https://security.aliyun.com/trust-center/privacy)。临时审核副本处理期限：{{REVIEW_COPY_RETENTION}} |
| 阿里云对象存储及云计算；{{STORAGE_CONTRACT_SUBJECT}} | 为保存您选择上传或生成的素材、作品及业务记录提供基础设施 | 相应文件、存储标识及必要访问记录；按平台目的提供存储和安全保护 | [OSS 产品](https://www.aliyun.com/product/oss)、[隐私及联系渠道](https://security.aliyun.com/trust-center/privacy)。文件、历史版本、备份及其他副本分别按已配置的删除规则处理，不把撤销链接视为全部副本已删 |
| 商品销售者、生产履约方和物流服务商 | 您提交相应订单或办理配送、售后时 | 该订单所需的商品、最终设计、收货信息及必要售后凭证 | 实际接收方在商品、订单及物流场景列明，限于该笔业务，不因此取得您的全部私人作品和历史资料 |

## 二 手机内组件

{{SDK_DISCLOSURE}}

支付组件仅在您主动选择已开放的支付渠道时按其具体告知调用。清单必须与所用版本和真实初始化行为一致；页面出现支付名称不代表已开通相应渠道。新增提供者或扩大信息用途时，应先完成相应告知，依法需要另行同意的，另行取得。

## 三 联系我们

您可通过 [17570010408@163.com](mailto:17570010408@163.com) 请求解释、核对接收方或协助办理个人信息权利。我们不会要求您提供密码、短信验证码或支付密钥。采用第三方服务不免除平台依法承担的责任。
