# 视频、语音和分享接入候选（2026-10-07）

状态更新：用户已批准 ADR-0007，仅视频以内部候选方式接入主 APP；官方 expo-video 57.0.2 已安装，真实 SDK TypeScript 和双端插件内存验证通过。播放器实现现位于 `src/platform/media/video/`，本目录重导出同一实现。语音、分享仍是隔离源码候选，海报继续暂缓。未构建安装包，未取得原生编译或真机通过证据。

下方未更新的基线和检查批次是视频主包接入前的历史记录，不能用其中“runtime 全部为 null”描述当前视频状态。主包如今由 MainVideoProvider 注入 video，voice/sharing 仍为 null。

本轮用户确认：主页当前视频播放、离屏/后台暂停；搜索和创作语音转文字后手动提交；微信好友、朋友圈、复制链接、保存海报。用户确认微信开放平台配置尚未申请，先准备接入代码。既有主包、EAS 配置和支付模块没有改变。

## 接入位置与状态

- 主包页面只依赖 typed media 接口；App 根通过 `MainVideoProvider` 注入真实视频实现。默认上下文保持 unavailable，语音/分享未启用；主包没有导入本目录。视频仍为内部候选，不是正式准入。
- `ConsumerMediaCandidate.tsx` 提供隔离候选装配。原生模块缺失会显式失败，不能偷偷降级为成功。要用于独立验证，还须准备独立 Expo entry/manifest/签名和完整锁文件。
- 主包 `src/platform/media/video/ExpoFeedVideo.tsx` 使用官方 Expo Video，邻接三项最多各一个实例；当前项且页面前台且无遮挡才播放。更远项卸载并由 useVideoPlayer 释放。首帧前保留封面，失败可手动重试，无后台音频/PiP。蜂窝流量、内存、发热、弱网指标仍待真实设备测量。
- `modules/voice` 是 iOS Speech + AVAudioEngine 自有模块。明确开始才申请权限；60 秒结束录音，等待最终识别最多 10 秒；完成、后台、中断、取消、销毁清理音频引擎和监听。无音频文件、业务网络、日志或自动提交。系统识别可能联网；已在开始按钮前说明。
- `modules/share-assets` 是 iOS 显式复制链接和相册 add-only 保存。海报仅含标题、IDO 和公开网页二维码；不读剪贴板、不读相册、不上传私有图片。图库写入开始后无法撤销，UI 关闭只丢弃迟到回执，不宣称撤回已保存图片。
- `createSharingAdapter.ts` 区分四个按钮；微信为 typed bridge 注入端口，AppID/Universal Link 校验已写，但官方 OpenSDK 原生桥、版本锁及回跳尚未实现。无配置不会偷偷改成系统分享，也不增加服务端分享计数。
- Android 已准备 SpeechRecognizer 语音和 ClipboardManager 复制链接源码：只在明确开始且前台时申请麦克风；识别缺失/语言不支持明确提示；权限弹窗期间不录音，回到 RESUMED 且授权后才开始；录音时暂停、真正退出、销毁均取消并释放。60 秒录音上限、10 秒最终结果等待、重复回调隔离与 iOS 使用同一契约。系统服务是否支持中文仍须逐款真机确认。
- Android 相册导出辅助类 PosterImageStore 已准备，使用 Android 10+ MediaStore 的 IS_PENDING，完成后才发布到相册，失败删除本次不完整记录；不请求读相册或旧存储权限。**用户已暂缓海报工作；二维码生成器未引入，savePoster 当前明确返回 unavailable，导出辅助类尚未接入入口。**
- ZXing 依赖声明曾因未通过 SDK 准入被自动审批拒绝；用户随后允许隔离验证，又明确暂缓海报。暂缓前未下载、声明或安装该依赖，当前不继续二维码验证。历史提案与当前决定见 android-qr-review.json；隔离验证授权不等于主包准入。

## SDK 卡片与十二问

| 项目 | 候选选择与待验收项 |
| --- | --- |
| 需求/降级 | 视频 P0，语音和媒体分享 P1；失败保留封面/文字输入，显示具体失败；不模拟成功 |
| 维护者 | Expo 官方视频库；Apple Speech/UIKit/Photos 与 Android SpeechRecognizer/ClipboardManager/MediaStore；本仓库维护模块；微信仅预留 owned bridge |
| 维护/许可证 | Expo 候选 57.0.2 来自当前已锁 Expo 57.0.10 兼容表；官方下载文档当前示例为 57.0.5，未擅自升级。安装前复核完整许可证、安全更新和七天隔离期 |
| OS/CPU | iOS podspec 最低 16.4，与主包目标复核后真机验证 arm64；Android 原生候选最低 API 29，需与隔离 Expo 工程的实际下限复核；两端均无编译或真机证据 |
| Expo/New Architecture | 使用 Expo Modules API；源码契约通过本地 TS 检查不等于 Swift/Release 兼容；两端插件内存 introspection 通过；完整 clean CNG、Kotlin/Swift 编译和 Archive 待验收 |
| CNG | 自有 config plugins 声明麦克风、语音识别、只写相册；不手改生成目录 |
| 标识/权限 | 无新增生产 AppID、scheme 或 Universal Link；独立测试标识和签名未创建。微信注册缺失 |
| 初始化/隐私 | 语音和相册只在明确操作时请求；没有启动时录音或读取相册。系统识别联网披露已写；正式隐私文本仍须同步审查 |
| Debug/Release | 均未原生构建/真机验证；productionEligible=false |
| 生命周期 | JS 迟到结果、关闭、重复点击、后台及窗口所有权有本地测试；通话打断、冷启动、系统取消待真机 |
| 服务端权威 | 语音只修改输入；分享只记录本次本地交互结果；不推进支付、AI、公开发布或服务端计数 |
| 回滚/替换 | 功能页只依赖 typed adapter；移除候选 provider 即保持禁用；实际源代码基线见下文 |

官方参考：
- [Expo Video](https://docs.expo.dev/versions/latest/sdk/video/)
- [Expo Modules API](https://docs.expo.dev/modules/module-api/)
- [Apple live speech](https://developer.apple.com/documentation/speech/recognizing-speech-in-live-audio)
- [Android SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer)
- [Apple Universal Links](https://developer.apple.com/documentation/Xcode/allowing-apps-and-websites-to-link-to-your-content)
- [微信 iOS 接入指南（配置和官方 SDK 待核对）](https://developers.weixin.qq.com/doc/oplatform/Mobile_App/Access_Guide/iOS.html)

## 分享链路待补齐

公开目标只有商品与公开作品；各自来自服务端详情，路由为已有 Web 前端的 `/products/:id`、`/content/:id`。私有设计不生成外链、不自动发布。用户已确认尚无公开商品/作品网页，先保留待配置入口，因此 `verifiedWebBase` 默认为 null，不能从带认证的 API 地址猜一个分享链接。需对另一台未登录设备验证真实商品/作品链接、撤销发布和不存在对象后再配置。

店铺/创作者页面没有已验证的可分享 Web 落地契约，暂不伪造。当前主包不存在完整原生分享能力：本轮是接线和隔离实现准备，不是已经向微信发送成功。

微信后续需准备公开 AppID、iOS Bundle ID 对应的 Universal Link/AASA、Android 包名/签名；不要把 AppSecret 或私钥放客户端。然后锁官方 SDK、补 owned module 及回跳，独立 Development/Release 真机检查已安装/未安装微信、取消、重复/迟到回调和冷启动。

## 真机验收顺序

1. 按已接受 ADR-0007 从当前主 APP 内部候选收集双端视频证据；iOS 保留已有支付候选，Android 使用不启用支付的 internal-video-android 配置。完整 CNG、原生编译与真机验证仍待执行；构建须另获用户授权。
2. 连续 30 条视频，当前/前后项资源窗口、离屏/后台/锁屏/来电暂停、弱网失败重试、首帧/峰值内存/发热/蜂窝流量。
3. 在第二个可回滚阶段加入语音模块，中文识别、先拒绝后设置授权、权限弹窗、重复点击、说话时退出、60 秒超时、后台无录音。输入内容必须可编辑且不自动发送。
4. 公开落地页准备好后，验证匿名访问与复制链接。海报按用户要求暂缓；恢复该任务后另行验证二维码与 add-only 保存。
5. 微信配置与 SDK 原生桥补齐后独立验证；之后按 registry 升级准入。Android 语音/复制源码已补；两端各自收集真机证据，海报暂缓。
6. 主包只能在完成准入，或另有获批准的限时 ADR 例外后启用。新原生能力必须用新二进制，不得 OTA 伪接入。

## Android 后续检查（2026-10-07）

- 检查点：checkpoint/android-media-20261007-f00cfc1d6，基线 f00cfc1d659c905fe9d62883005bcea3e98f20db。
- 主包/候选契约 TypeScript 与变更代码 lint 通过；共享回归 7 套共 105 项通过；两端权限插件 introspection 2 项通过。它们不编译 Kotlin/Swift，也不证明手机运行正常。
- 主包默认 runtime 仍为 null；未改主包 app config、依赖、锁文件、签名、EAS 配置，未发 OTA。既有手机安装没有被替换。
- 后续真机重点：Android 最低支持版本、中低端机及目标国产厂商的中文语音服务、首次授权/拒绝/设置返回、Home/锁屏/来电、最终回调迟到、TalkBack；视频 30 条滑动的资源窗口、声音焦点和弱网。没有服务时明确失败，不安装系统服务或暗中更换供应商。
- 海报辅助类未连接二维码渲染；相册写入开始后的取消、磁盘空间不足、保存后扫码仍须验证。
- Android 原生调用用包名中的 .spike. 限制隔离用途。main admission 时须独立审查，不删除守卫来跳过准入。
- [Android 剪贴板](https://developer.android.com/develop/ui/views/touch-and-input/copy-paste)
- [Android MediaStore](https://developer.android.google.cn/training/data-storage/shared/media?hl=en)

## 本轮恢复与配置边界（2026-10-07）

- 检查点：checkpoint/media-readiness-20261007-682129550；基线 682129550d760f6c701eb6f1e09dceb38e6b84a7。
- 视频等待真实 readyToPlay 状态后按当前可见性播放；首次加载和再缓冲设置 20 秒上限，失败停播并保留重试入口；重复 loading 不延长等待。
- 语音取消即结束 JS 等待；原生监听注册/清理失败仍释放其他监听和会话锁。iOS 首次授权后等应用重新 active 才录音，重复结束不重置最终结果等待时间。语音只填入输入框，不自动提交。
- 主包 TypeScript、隔离控制器契约 TypeScript、定向 lint 通过；相关回归 6 套 68 项和权限插件 introspection 2 项通过。ExpoFeedVideo 尚未与真实 expo-video 包一起类型检查，Swift/Kotlin 未编译；这些本地测试不能作为原生验收。
- 匿名只读抽查 staging 首页前 20 条，HTTP 200，视频条目 0；该抽查不代表全部数据。播放验收仍需实际视频条目和真机。
- 用户确认没有公开网页，publicWebBase 保持 null；微信配置缺失；海报继续暂缓。没有安装依赖、构建 IPA/APK、发布 OTA 或修改服务端。

## 基线

Git checkpoint：`checkpoint/media-voice-share-20261007-a1bc0068c`，基线 `a1bc0068c6b48b3b88220e9776f1195a07247c7b`。
按阶段提交后用 reviewed revert 回滚本轮源码，保留既有 checkout 服务。Git 不回滚外部配置或设备权限。本轮没有远端部署、数据库写入、消息发送或安装包构建。
