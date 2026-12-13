import { mobileApiConfiguration } from "../config/mobileRuntime.ts";

declare const process: {
  readonly env: {
    readonly EXPO_PUBLIC_LEGAL_BASE_URL?: string;
    readonly EXPO_PUBLIC_APP_ICP_NUMBER?: string;
  };
};

export const APP_DISPLAY_NAME = "具象";
export const APP_VERSION = "1.0.0";
export const LEGAL_POLICY_VERSION = "2026-12-11-v1";
export const LEGAL_EFFECTIVE_DATE = "2026-12-11";
export const OPERATOR_NAME = "深圳市丰创智拓科技有限公司";
export const SUPPORT_EMAIL = "19926587929@163.com";
export const DEFAULT_APP_ICP_NUMBER = "粤ICP备2025438621号-2A";
export const STARTUP_PRIVACY_CONSENT_KEY = "ido_startup_privacy_consent_v1";

export type LegalDocumentKind = "terms" | "privacy" | "third-parties" | "support";

export interface LegalDocumentSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export interface LegalDocumentContent {
  readonly kind: LegalDocumentKind;
  readonly title: string;
  readonly subtitle: string;
  readonly url: string;
  readonly sections: readonly LegalDocumentSection[];
}

export function resolveAppIcpNumber(override?: string): string {
  const value = (override ?? process.env.EXPO_PUBLIC_APP_ICP_NUMBER)?.trim();
  return value || DEFAULT_APP_ICP_NUMBER;
}

export function resolveLegalBaseUrl(
  override?: string,
  apiConfig = mobileApiConfiguration,
): string {
  const explicit = (override ?? process.env.EXPO_PUBLIC_LEGAL_BASE_URL)?.trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.protocol === "https:") return parsed.toString().replace(/\/+$/u, "");
    } catch {
      // Fall through to API origin.
    }
  }
  if (apiConfig.status === "configured") {
    try {
      const parsed = new URL(apiConfig.baseUrl);
      if (parsed.protocol === "https:") return `${parsed.origin}/legal`;
    } catch {
      // Fall through to default production origin.
    }
  }
  return "https://api.fcztcx.com/legal";
}

export function resolveLegalUrls(override?: string, apiConfig = mobileApiConfiguration) {
  const base = resolveLegalBaseUrl(override, apiConfig);
  return {
    termsUrl: `${base}/terms.html`,
    privacyUrl: `${base}/app-privacy.html`,
    thirdPartiesUrl: `${base}/third-parties.html`,
    supportUrl: `${base}/support.html`,
  } as const;
}

export function getLegalDocument(kind: LegalDocumentKind): LegalDocumentContent {
  const urls = resolveLegalUrls();
  const icp = resolveAppIcpNumber();
  const meta = `版本 ${LEGAL_POLICY_VERSION} · 生效日期 ${LEGAL_EFFECTIVE_DATE} · ${OPERATOR_NAME}`;

  if (kind === "terms") {
    return {
      kind,
      title: `${APP_DISPLAY_NAME}用户协议`,
      subtitle: meta,
      url: urls.termsUrl,
      sections: [
        {
          heading: "一、服务范围与主体",
          paragraphs: [
            `本协议由您与${OPERATOR_NAME}订立，适用于${APP_DISPLAY_NAME} APP 提供的 AI 辅助创作、作品分享、个性化实物定制及订单售后服务。`,
            `APP 备案号：${icp}；官方客服邮箱：${SUPPORT_EMAIL}。`,
          ],
        },
        {
          heading: "二、AI 创作额度与生成标识",
          paragraphs: [
            "v1.0 应用内不售卖或充值任何虚拟积分、会员、订阅或付费 AI 额度，也不含外部充值链接。AI 创作与展示按服务端生效策略核验并扣减账号可用额度（含平台体验额度、实体商品下单获赠额度及账号既有可用额度），以服务端实时返回为准。",
            "AI 生成结果仅作创意与效果预览，实际交付以订单确认页规格与确认稿为准；公开 AI 作品将展示显式「AI 生成」标识，不得恶意去除或冒充真实实拍。",
          ],
        },
        {
          heading: "三、实体商品交易与售后服务",
          paragraphs: [
            "平台当前仅对实体商品开放下单与付款（通过支付宝等已接入的正规渠道），订单与退款状态以服务端核验为准。存在质量问题、错发漏发或与确认设计不符时，您可在订单页直接申请售后原路退款或退换。",
          ],
        },
        {
          heading: "四、社区秩序与账号注销",
          paragraphs: [
            "您可在作品或评论菜单中随时举报违规内容或屏蔽作者。您也可随时在「我的 → 设置 → 账号、隐私与安全」免费申请数据导出或注销账号（7 日等待期内可随时撤销）。",
          ],
        },
      ],
    };
  }

  if (kind === "privacy") {
    return {
      kind,
      title: `${APP_DISPLAY_NAME} APP 隐私政策`,
      subtitle: meta,
      url: urls.privacyUrl,
      sections: [
        {
          heading: "一、先同意、后初始化与最小必要原则",
          paragraphs: [
            "首次启动时，在您点击「同意并继续」之前，本应用不发起业务网络请求，也不初始化支付宝等任何第三方 SDK。",
            "普通浏览与商品选购无需实名认证；未开启相册或麦克风权限不影响与该权限无关的基本功能。注册、上传或发布均不构成通用大模型训练授权。",
          ],
        },
        {
          heading: "二、信息收集范围与用途",
          paragraphs: [
            "1. 账号登录：手机号码、验证码校验摘要与密码认证结果，令牌加密保存在系统安全存储（Keychain / Keystore）。",
            "2. AI 创作与试穿：您主动提交的描述与参考图片；个人试穿照片仅用于当次请求且 24 小时后自动停用，不用于人脸识别建库。",
            "3. 实物订单与售后：收货人姓名、电话、地址、订单摘要与售后凭证；支付密码由支付宝等官方组件独立处理，本平台不获取。",
            "4. 自愿实名认证：仅在您主动申请并单独勾选同意时收集，证件原图加密存储并在注销账号时自动擦除。",
          ],
        },
        {
          heading: "三、设备权限说明",
          paragraphs: [
            "仅按需申请相册选择（上传素材/头像/凭证）与麦克风/系统语音识别（按住说话转文字，不保存录音）。不申请通讯录、短信收件箱、精确位置或跨应用广告跟踪权限。",
          ],
        },
        {
          heading: "四、境内存储、注销与联系我们",
          paragraphs: [
            `全部数据存储于中华人民共和国境内。您可在设置页自助导出个人数据或申请注销账号；隐私与投诉请联系 ${SUPPORT_EMAIL}，我们将在 15 个工作日内回复。`,
          ],
        },
      ],
    };
  }

  if (kind === "third-parties") {
    return {
      kind,
      title: "第三方服务与 SDK 共享清单",
      subtitle: meta,
      url: urls.thirdPartiesUrl,
      sections: [
        {
          heading: "一、手机客户端集成组件（同意政策后按需触发）",
          paragraphs: [
            "1. 支付宝 App 支付 SDK（蚂蚁科技集团股份有限公司，iOS 15.8.30 / Android 15.8.42）：仅在您主动点击支付宝支付实体订单并确认告知后调用，处理订单支付参数与支付回执状态。",
            "2. 系统照片选择器（Apple PhotoKit / Android Photo Picker）：仅读取您单次主动选择的图片，不扫描整个相册。",
            "3. 系统语音识别（Apple Speech / Android RecognitionService）：仅在您按住语音按钮时实时转写文字，客户端与平台均不保存录音。",
            "4. 系统安全存储（iOS Keychain / Android Keystore）：本地加密保存登录凭据与未提交的售后草稿。",
          ],
        },
        {
          heading: "二、服务端合作服务（不直接读取您的手机设备）",
          paragraphs: [
            "阿里云短信（发送验证码）、火山方舟/豆包大模型（处理您主动发起的 AI 创作与展示，不授权模型训练）、阿里云内容安全（图文合规审核）、阿里云 OSS（境内文件存储），以及订单页列明的商家与物流履约方。",
          ],
        },
      ],
    };
  }

  return {
    kind: "support",
    title: "技术支持与客户服务",
    subtitle: `${APP_DISPLAY_NAME} v${APP_VERSION} · ${icp}`,
    url: urls.supportUrl,
    sections: [
      {
        heading: "一、官方联系渠道",
        paragraphs: [
          `运营主体：${OPERATOR_NAME}`,
          `APP ICP 备案号：${icp}`,
          `客服与技术支持邮箱：${SUPPORT_EMAIL}`,
          "受理时间：工作日 09:30–18:30（一般问题 1–3 个工作日内回复，个人信息权利请求不超过 15 个工作日）。",
        ],
      },
      {
        heading: "二、APP 内自助办理指引",
        paragraphs: [
          "• 订单售后与退款：我的 → 订单 → 点击对应订单发起售后申请并跟踪原路退款进度。",
          "• 违规举报与屏蔽：在作品或评论菜单中点击「举报」或「屏蔽该作者」。",
          "• 账号注销与数据导出：我的 → 设置 → 账号、隐私与安全。",
        ],
      },
    ],
  };
}
