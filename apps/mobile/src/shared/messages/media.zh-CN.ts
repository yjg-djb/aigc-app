export const mediaCopy = {
  voice: {
    permission: "语音输入",
    disclosure: "仅在你开始时使用麦克风和系统语音识别。识别结果会填入输入框，由你确认后发送；系统服务可能联网处理音频。",
    start: "开始说话", listening: "正在聆听…", processing: "正在识别…", finish: "结束并识别",
    retry: "重新开始", settings: "打开设置", close: "关闭语音输入",
    // Hold to talk on the create prompt (ADR-0014).
    preparing: "准备中…", slideToCancel: "上滑取消", releaseToText: "松开 转文字", releaseToCancel: "松开手指，取消输入", releaseCancelShort: "松开 取消",
    cancelHold: "取消", finishHold: "说完了", dismiss: "知道了", holdTooShort: "按住说话，松开后转成文字",
    holdDisclosure: "使用麦克风和系统语音识别，系统服务可能联网处理；不保存录音",
    holdHint: "长按说话，松开后文字填入输入框", holdAction: "语音输入",
    settingsErrorTitle: "无法打开系统设置", settingsErrorBody: "请手动打开系统设置，找到本应用并调整权限。",
    errors: {
      unavailable: "当前安装包尚未启用语音输入，请先使用文字。",
      "recognizer-unavailable": "此设备的系统语音识别服务不可用，请使用文字输入。",
      "permission-denied": "未获得麦克风或语音识别权限，可在系统设置中开启。",
      busy: "麦克风正在使用，请稍后再试。",
      "no-speech": "没有识别到清晰的语音，请再说一次。",
      network: "语音识别连接失败，请检查网络后重试。",
      interrupted: "语音输入已中断，请重新开始。",
      failed: "语音识别暂时不可用，请重试或使用文字。",
    },
  },
  video: { retry: "视频加载失败，点此重试", unavailable: "当前安装包尚未启用视频播放", missing: "视频暂时不可播放", pause: "暂停视频", play: "播放视频" },
  share: {
    busy: "正在处理…", copied: "链接已复制", saved: "海报已保存到相册",
    handedOff: "已打开微信，请在微信中完成分享",
    unavailable: "当前安装包尚未启用此分享方式。",
    configuration: "分享配置尚未完成，暂时无法分享。",
    private: "这件作品尚未公开发布，暂时不能生成公开分享链接。",
    failed: "分享未完成，请稍后重试。", permission: "未获得保存到相册的权限，请在系统设置中开启。",
  },
} as const;
