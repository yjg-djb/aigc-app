from __future__ import annotations

import math
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "architecture-clear.png"
W, H = 5200, 6500

BG = "#F3F6FA"
PAPER = "#FFFFFF"
TEXT = "#14213D"
MUTED = "#4F6078"
BLUE = "#2463C7"
TEAL = "#109688"
ORANGE = "#E97816"
PURPLE = "#7A45B3"

FONT_REGULAR = "C:/Windows/Fonts/msyh.ttc"
FONT_BOLD = "C:/Windows/Fonts/msyhbd.ttc"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size)


F_TITLE = font(78, True)
F_SUBTITLE = font(34)
F_GROUP = font(48, True)
F_NODE_TITLE = font(38, True)
F_NODE_BODY = font(29)
F_NODE_BODY_SMALL = font(26)
F_EDGE = font(27, True)
F_LEGEND = font(30)


img = Image.new("RGB", (W, H), BG)
draw = ImageDraw.Draw(img)
draw.rounded_rectangle((50, 45, W - 50, H - 45), radius=28, fill=PAPER, outline="#D4DEEB", width=3)


def group(rect, title, color, fill):
    x1, y1, x2, y2 = rect
    draw.rounded_rectangle(rect, radius=28, fill=fill, outline=color, width=4)
    draw.rounded_rectangle((x1 + 22, y1 + 18, x1 + 22 + max(330, len(title) * 52), y1 + 94), radius=18, fill=color)
    draw.text((x1 + 48, y1 + 32), title, font=F_GROUP, fill="#FFFFFF")


groups = {
    "clients": (110, 250, 3950, 790),
    "entry": (110, 850, 3950, 1750),
    "routes": (110, 1810, 3950, 2560),
    "core": (110, 2620, 3950, 3470),
    "worker": (110, 3530, 3950, 4370),
    "supabase": (110, 4430, 3950, 5280),
    "external": (110, 5340, 3950, 5990),
    "future": (4050, 850, 5090, 5990),
    "legend": (110, 6070, 5090, 6400),
}

group(groups["clients"], "调用端", BLUE, "#F7FAFF")
group(groups["entry"], "HTTP 入口层", BLUE, "#F4F8FF")
group(groups["routes"], "路由与业务用例", "#5577AA", "#F8FAFD")
group(groups["core"], "领域逻辑与数据访问", TEAL, "#F5FBFA")
group(groups["worker"], "独立 Node Worker", "#227EB7", "#F4FAFD")
group(groups["supabase"], "当前持久化基础设施", TEAL, "#F3FBF9")
group(groups["external"], "外部依赖", ORANGE, "#FFF9F1")
group(groups["future"], "已确定但尚未接入的阿里云目标", PURPLE, "#FAF6FF")
group(groups["legend"], "连线图例", "#5A6B83", "#FAFBFD")


draw.text((130, 92), "系统架构全景图", font=F_TITLE, fill=TEXT)
draw.text((870, 128), "当前 Supabase 架构 · 独立 Worker · 外部依赖 · 阿里云演进目标", font=F_SUBTITLE, fill=MUTED)


N = {
    "WEB": ((250, 390, 1250, 650), "React / Vite Web", "client"),
    "MOBILE": ((1500, 390, 2500, 650), "Capacitor / Android / iOS\n尚未创建", "client-dashed"),
    "CALLBACK": ((2750, 390, 3750, 650), "外部支付回调方", "client"),
    "PROXY": ((250, 980, 1300, 1230), "Vite 开发代理 / Nginx 预览配置\n生产入口尚未部署", "entry"),
    "API": ((1500, 980, 2550, 1230), "Node.js 原生 HTTP API\nserver/index.mjs", "entry"),
    "HEALTH": ((2750, 980, 3800, 1230), "运行门禁\nLiveness · Readiness · Worker\nRelease SHA · Schema Version", "entry"),
    "PIPELINE": ((250, 1370, 1300, 1630), "公共请求管线\nRequest ID · 结构化日志 · CORS\n内存限流 · 错误归一化 · 优雅停机", "entry"),
    "ROUTER": ((1500, 1370, 2550, 1630), "顺序路由分派\n20 个 Route Handler", "entry"),
    "AUTHZ": ((2750, 1370, 3800, 1630), "按路由执行的认证授权\n用户 · 有效店铺 · 平台 RBAC\n平台敏感操作要求 AAL2 / MFA", "entry"),
    "CONSUMER": ((150, 1990, 730, 2415), "C 端域\n账户 · 商品 · 搜索 · 内容流\n互动 · 收藏 · 购物车 · 地址 · 通知", "route"),
    "COMMERCE": ((780, 1990, 1360, 2415), "交易域\n下单预检 · 幂等订单 · 库存\n履约 · 售后 · 退款 · 结算", "route"),
    "AIROUTE": ((1410, 1990, 1990, 2415), "AI 域\n设计会话 · 展示会话 · 生成任务\n额度预留 · 成本 · 内容安全", "route"),
    "MERCHANT": ((2040, 1990, 2620, 2415), "商家域\n入驻 · 店铺 · 商品 · 规格\n库存 · 导入批处理 · 制造约束", "route"),
    "PLATFORM": ((2670, 1990, 3250, 2415), "平台域\nRBAC · 店铺/商品审核 · 内容治理\n政策治理 · 审计 · 接管 · 运营告警", "route"),
    "TELEMETRY": ((3300, 1990, 3880, 2415), "运行数据域\n客户端遥测 · 转化漏斗\n体验指标 · AI/Worker 运维", "route"),
    "SERVICES": ((250, 2770, 1300, 3095), "领域服务\n状态机 · 一致性 · 资源访问边界\n幂等 · 治理 · 计费 · 通知", "core"),
    "REPOSITORY": ((1500, 2770, 2600, 3095), "数据适配层\nsupabaseRequest / supabaseRpc\n或本地 JSON 回退", "core"),
    "EVENTS": ((250, 3160, 1300, 3380), "审计与运行事件\n订单/治理事件 · 心跳 · SLO\n告警 Outbox · 漏斗事件", "core"),
    "QUEUES": ((1500, 3160, 2600, 3380), "数据库任务队列\n任务认领 · Lease · 重试\n死信/恢复 · 幂等状态", "core"),
    "POLLER": ((1400, 3650, 2600, 3900), "轮询调度器\n心跳 · 恢复过期 Lease · 安全停止", "worker"),
    "AIJOB": ((200, 3990, 830, 4250), "AI 图片生成任务", "worker"),
    "CATALOGJOB": ((930, 3990, 1560, 4250), "商品导入/批处理任务", "worker"),
    "REFUNDJOB": ((1660, 3990, 2290, 4250), "退款重试任务", "worker"),
    "ACCOUNTJOB": ((2390, 3990, 3020, 4250), "账户导出/注销任务", "worker"),
    "ALERTJOB": ((3120, 3990, 3750, 4250), "SLO 计算与告警投递任务", "worker"),
    "SAUTH": ((150, 4650, 830, 4980), "Supabase Auth\n密码登录 · Session · TOTP", "store"),
    "REST": ((900, 4650, 1590, 4980), "Supabase REST / RPC\n后端使用 Service Role", "store"),
    "PG": ((1660, 4650, 2390, 4980), "Supabase PostgreSQL\n85 条迁移 · RLS · SQL RPC", "store"),
    "STORAGE": ((2460, 4650, 3220, 4980), "Supabase Storage\nAI 私有素材 · 商品素材\n头像 · 账户导出文件", "store"),
    "LOCAL": ((3290, 4650, 3930, 4980), "本地 JSON + public/generated\n仅开发/演示回退", "store-dashed"),
    "DOUBAO": ((200, 5520, 830, 5820), "豆包\n文本编排 + 可选图片生成", "external"),
    "OPENAI": ((930, 5520, 1560, 5820), "OpenAI\n可选图片生成", "external"),
    "STRIPE": ((1660, 5520, 2290, 5820), "Stripe\n退款 API + 验签 Webhook", "external"),
    "CN_PAY": ((2390, 5520, 3020, 5820), "微信支付 / 支付宝\n适配器尚未实现", "external-dashed"),
    "ALERT_PROVIDER": ((3120, 5520, 3750, 5820), "外部告警供应商\n适配器注册表目前为空", "external-dashed"),
    "ECS": ((4230, 1180, 4910, 1470), "ECS\n静态前端 + API + Worker", "future"),
    "SCALE": ((4230, 3020, 4910, 3330), "后续扩容\nRedis · SLB · 多实例", "future"),
    "RDS": ((4230, 4560, 4910, 4810), "RDS PostgreSQL", "future"),
    "OSS": ((4230, 5050, 4910, 5300), "OSS + CDN", "future"),
}


STYLES = {
    "client": ("#F7FAFF", BLUE, False),
    "client-dashed": ("#F7FAFF", BLUE, True),
    "entry": ("#ECF3FF", BLUE, False),
    "route": ("#F7F9FC", "#5577AA", False),
    "core": ("#EDFAF7", TEAL, False),
    "worker": ("#EEF8FD", "#227EB7", False),
    "store": ("#EBFAF7", TEAL, False),
    "store-dashed": ("#F4FBF9", TEAL, True),
    "external": ("#FFF6E9", ORANGE, False),
    "external-dashed": ("#FFF9F1", ORANGE, True),
    "future": ("#F8F1FF", PURPLE, True),
}


def center(rect):
    return ((rect[0] + rect[2]) // 2, (rect[1] + rect[3]) // 2)


def anchor(key, side):
    rect = N[key][0]
    x1, y1, x2, y2 = rect
    return {
        "top": ((x1 + x2) // 2, y1),
        "bottom": ((x1 + x2) // 2, y2),
        "left": (x1, (y1 + y2) // 2),
        "right": (x2, (y1 + y2) // 2),
    }[side]


edge_labels = []


def dashed_line(points: list[tuple[int, int]], fill, width=8, dash=24, gap=16):
    for a, b in zip(points, points[1:]):
        x1, y1 = a
        x2, y2 = b
        length = math.hypot(x2 - x1, y2 - y1)
        if length == 0:
            continue
        ux, uy = (x2 - x1) / length, (y2 - y1) / length
        pos = 0.0
        while pos < length:
            end = min(length, pos + dash)
            draw.line((x1 + ux * pos, y1 + uy * pos, x1 + ux * end, y1 + uy * end), fill=fill, width=width)
            pos += dash + gap


def arrow_head(a, b, fill, size=24):
    x1, y1 = a
    x2, y2 = b
    ang = math.atan2(y2 - y1, x2 - x1)
    left = (x2 - size * math.cos(ang - math.pi / 6), y2 - size * math.sin(ang - math.pi / 6))
    right = (x2 - size * math.cos(ang + math.pi / 6), y2 - size * math.sin(ang + math.pi / 6))
    draw.polygon([(x2, y2), left, right], fill=fill)


def connect(points, color=BLUE, dashed=False, label=None, label_pos=None, width=8, arrow=True):
    pts = [(int(x), int(y)) for x, y in points]
    if dashed:
        dashed_line(pts, color, width=width)
    else:
        draw.line(pts, fill=color, width=width, joint="curve")
    if arrow and len(pts) > 1:
        arrow_head(pts[-2], pts[-1], color, size=max(22, width * 3))
    if label:
        edge_labels.append((label_pos or pts[len(pts) // 2], label, color))


# 调用端与 HTTP 入口
connect([anchor("WEB", "bottom"), (750, 830), (775, 830), anchor("PROXY", "top")])
connect([anchor("MOBILE", "bottom"), (2000, 905), (775, 905), anchor("PROXY", "top")], dashed=True, label="尚未接入", label_pos=(1430, 880))
connect([anchor("PROXY", "right"), anchor("API", "left")])
connect([anchor("CALLBACK", "bottom"), (3250, 800), (2025, 800), anchor("API", "top")], label="Stripe Refund Webhook", label_pos=(2650, 775))
connect([anchor("API", "bottom"), (2025, 1315), (775, 1315), anchor("PIPELINE", "top")])
connect([anchor("PIPELINE", "right"), anchor("ROUTER", "left")])
connect([anchor("API", "right"), anchor("HEALTH", "left")])
connect([anchor("AUTHZ", "left"), anchor("ROUTER", "right")], dashed=True, label="保护对应路由", label_pos=(2645, 1450))

# 路由扇出
route_centers = [anchor(k, "top") for k in ["CONSUMER", "COMMERCE", "AIROUTE", "MERCHANT", "PLATFORM", "TELEMETRY"]]
connect([anchor("ROUTER", "bottom"), (2025, 1900)], arrow=False)
connect([(route_centers[0][0], 1900), (route_centers[-1][0], 1900)], arrow=False)
for p in route_centers:
    connect([(p[0], 1900), p])

# 六个域汇聚到领域服务
domain_bottoms = [anchor(k, "bottom") for k in ["CONSUMER", "COMMERCE", "AIROUTE", "MERCHANT", "PLATFORM", "TELEMETRY"]]
for p in domain_bottoms:
    connect([p, (p[0], 2660)], arrow=False)
connect([(domain_bottoms[0][0], 2660), (domain_bottoms[-1][0], 2660)], arrow=False)
connect([(775, 2660), anchor("SERVICES", "top")])

# 领域层
connect([(2550, 1500), (3980, 1500), (3980, 2932), anchor("REPOSITORY", "right")], dashed=True, label="部分路由仍直接访问仓储", label_pos=(3260, 2895))
connect([anchor("SERVICES", "right"), anchor("REPOSITORY", "left")])
connect([anchor("SERVICES", "bottom"), anchor("EVENTS", "top")])
connect([anchor("SERVICES", "bottom"), (775, 3120), (2050, 3120), anchor("QUEUES", "top")], label="入队", label_pos=(1400, 3088))

# 队列与 Worker
connect([anchor("QUEUES", "bottom"), (2050, 3585), anchor("POLLER", "top")], label="轮询认领", label_pos=(2180, 3485))
job_tops = [anchor(k, "top") for k in ["AIJOB", "CATALOGJOB", "REFUNDJOB", "ACCOUNTJOB", "ALERTJOB"]]
connect([anchor("POLLER", "bottom"), (2000, 3950)], arrow=False)
connect([(job_tops[0][0], 3950), (job_tops[-1][0], 3950)], arrow=False)
for p in job_tops:
    connect([(p[0], 3950), p])

# 所有任务写回数据适配层（青色回路）
for p in job_tops:
    connect([p, (p[0], 3495)], color=TEAL, arrow=False)
connect([(job_tops[0][0], 3495), (job_tops[-1][0], 3495)], color=TEAL, arrow=False)
connect([(2750, 3495), (2750, 3130), (2050, 3130), anchor("REPOSITORY", "bottom")], color=TEAL)

# Supabase Auth / Storage 的跨层路径
connect([anchor("WEB", "left"), (75, 520), (75, 4815), anchor("SAUTH", "left")], color=TEAL, label="登录、Session、TOTP", label_pos=(300, 4485))
connect([anchor("WEB", "right"), (4000, 520), (4000, 4815), anchor("STORAGE", "right")], color=TEAL, label="头像直传", label_pos=(3600, 4485))
connect([anchor("AUTHZ", "left"), (120, 1500), (120, 4585), (490, 4585), anchor("SAUTH", "top")], color=TEAL, label="/auth/v1/user 验证 Bearer Token", label_pos=(650, 4555))

# 仓储和事件到 PostgreSQL / 回退
connect([anchor("REPOSITORY", "bottom"), (2050, 3440), (1610, 3440), (1610, 4580), (1245, 4580), anchor("REST", "top")], color=TEAL, label="数据库已配置", label_pos=(1310, 4545))
connect([anchor("REPOSITORY", "right"), (3890, 2932), (3890, 4580), (3610, 4580), anchor("LOCAL", "top")], color=TEAL, dashed=True, label="非生产未配置数据库", label_pos=(3480, 4545))
connect([anchor("REST", "right"), anchor("PG", "left")], color=TEAL)
connect([anchor("QUEUES", "bottom"), (2350, 3430), (2350, 4560), (2070, 4560), anchor("PG", "top")], color=TEAL)
connect([anchor("EVENTS", "right"), (1630, 3270), (1630, 4560), (1980, 4560), anchor("PG", "top")], color=TEAL)

# 领域服务、AI 任务、账户任务访问 Storage
connect([anchor("SERVICES", "right"), (3070, 2932), (3070, 4395)], color=TEAL, arrow=False)
connect([anchor("AIJOB", "bottom"), (515, 4395)], color=TEAL, arrow=False)
connect([anchor("ACCOUNTJOB", "bottom"), (2705, 4395)], color=TEAL, arrow=False)
connect([(515, 4395), (3070, 4395)], color=TEAL, arrow=False)
connect([(2840, 4395), anchor("STORAGE", "top")], color=TEAL)

# 外部依赖
connect([anchor("AIROUTE", "left"), (55, 2200), (55, 5480), (515, 5480), anchor("DOUBAO", "top")], color=ORANGE)
connect([anchor("AIJOB", "left"), (35, 4120), (35, 5460), (515, 5460), anchor("DOUBAO", "top")], color=ORANGE)
connect([anchor("AIJOB", "bottom"), (875, 4300), (875, 5480), (1245, 5480), anchor("OPENAI", "top")], color=ORANGE)
connect([anchor("REFUNDJOB", "right"), (2440, 4120), (2440, 5480), (1975, 5480), anchor("STRIPE", "top")], color=ORANGE)
connect([anchor("STRIPE", "right"), (4020, 5670), (4020, 520), anchor("CALLBACK", "right")], color=ORANGE)
connect([anchor("COMMERCE", "left"), (90, 2200), (90, 5450), (2705, 5450), anchor("CN_PAY", "top")], color=ORANGE, dashed=True)
connect([anchor("ALERTJOB", "bottom"), (3260, 4300), (3260, 5480), (3435, 5480), anchor("ALERT_PROVIDER", "top")], color=ORANGE, dashed=True)

# 阿里云目标（全部为虚线）
connect([anchor("API", "top"), (2025, 930), (4100, 930), (4100, 1325), anchor("ECS", "left")], color=PURPLE, dashed=True, label="尚未部署", label_pos=(3750, 900))
connect([anchor("POLLER", "right"), (4040, 3775), (4040, 1515), (4570, 1515), anchor("ECS", "bottom")], color=PURPLE, dashed=True, label="尚未部署", label_pos=(4140, 2300))
connect([anchor("PIPELINE", "right"), (4010, 1500), (4010, 3175), anchor("SCALE", "left")], color=PURPLE, dashed=True, label="多实例前需集中式限流", label_pos=(4030, 2700))
connect([anchor("QUEUES", "right"), (4160, 3270), anchor("SCALE", "left")], color=PURPLE, dashed=True, label="按实测决定是否引入 Redis", label_pos=(3500, 3235))
connect([anchor("PG", "bottom"), (2025, 5050), (4140, 5050), (4140, 4685), anchor("RDS", "left")], color=PURPLE, dashed=True, label="需更换数据访问适配层", label_pos=(3300, 5015))
connect([anchor("STORAGE", "right"), (4100, 4815), (4100, 5175), anchor("OSS", "left")], color=PURPLE, dashed=True, label="需实现 OSS 适配与签名 URL", label_pos=(3650, 5135))


def draw_node(rect, label, style):
    fill, stroke, dashed = STYLES[style]
    if dashed:
        draw.rounded_rectangle(rect, radius=22, fill=fill)
        x1, y1, x2, y2 = rect
        dashed_line([(x1 + 22, y1), (x2 - 22, y1)], stroke, width=5, dash=22, gap=13)
        dashed_line([(x2, y1 + 22), (x2, y2 - 22)], stroke, width=5, dash=22, gap=13)
        dashed_line([(x2 - 22, y2), (x1 + 22, y2)], stroke, width=5, dash=22, gap=13)
        dashed_line([(x1, y2 - 22), (x1, y1 + 22)], stroke, width=5, dash=22, gap=13)
    else:
        draw.rounded_rectangle(rect, radius=22, fill=fill, outline=stroke, width=5)
    lines = label.split("\n")
    title_font = F_NODE_TITLE
    body_font = F_NODE_BODY_SMALL if style == "route" else F_NODE_BODY
    metrics = []
    for i, line in enumerate(lines):
        f = title_font if i == 0 else body_font
        box = draw.textbbox((0, 0), line, font=f)
        metrics.append((line, f, box[2] - box[0], box[3] - box[1]))
    gap = 16 if len(lines) <= 2 else 13
    total_h = sum(m[3] for m in metrics) + gap * (len(metrics) - 1)
    cy = (rect[1] + rect[3]) / 2
    y = cy - total_h / 2
    cx = (rect[0] + rect[2]) / 2
    for line, f, tw, th in metrics:
        draw.text((cx - tw / 2, y), line, font=f, fill=TEXT)
        y += th + gap


# 节点覆盖跨越节点内部的连线，保证文本清晰。
for rect, label, style in N.values():
    draw_node(rect, label, style)


def label_box(pos, text, color):
    x, y = pos
    box = draw.textbbox((0, 0), text, font=F_EDGE)
    tw, th = box[2] - box[0], box[3] - box[1]
    rect = (x - tw / 2 - 16, y - th / 2 - 10, x + tw / 2 + 16, y + th / 2 + 10)
    draw.rounded_rectangle(rect, radius=12, fill="#FFFFFF", outline="#D7E0EA", width=2)
    draw.text((x - tw / 2, y - th / 2 - 2), text, font=F_EDGE, fill=color)


for pos, text, color in edge_labels:
    label_box(pos, text, color)


# 图例：颜色表示路径类型，线型表示实现状态。
legend_y1 = 6220
items = [
    (330, "当前实现 / 运行路径", BLUE, False),
    (1370, "持久化 / 数据访问路径", TEAL, False),
    (2590, "外部依赖路径", ORANGE, False),
    (3540, "尚未接入的阿里云路径", PURPLE, True),
]
for x, text_value, color, dash in items:
    connect([(x, legend_y1), (x + 180, legend_y1)], color=color, dashed=dash, arrow=True, width=8)
    draw.text((x + 210, legend_y1 - 25), text_value, font=F_LEGEND, fill=TEXT)
draw.text((330, 6300), "实线：当前路径    ·    虚线：尚未接入 / 回退 / 部分路径    ·    箭头：调用或数据流方向", font=F_LEGEND, fill=MUTED)


img.save(OUT, optimize=True, dpi=(240, 240))
print(OUT)
