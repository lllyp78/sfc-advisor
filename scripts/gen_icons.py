"""生成 PWA 图标：绿底 + 白色路线与起终点（纯 PIL 绘制，无字体依赖）"""
from PIL import Image, ImageDraw
import math, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public")
os.makedirs(OUT, exist_ok=True)

GREEN = (22, 163, 74, 255)
WHITE = (255, 255, 255, 255)


def bezier(p0, p1, p2, p3, t):
    mt = 1 - t
    x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
    y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
    return x, y


def make_icon(size):
    S = size * 4  # 4x 超采样
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 圆角方形底
    r = int(S * 0.22)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=GREEN)

    def pt(x, y):
        return (x * S, y * S)

    # 路线：从 (0.26,0.70) 到 (0.74,0.30) 的 S 曲线
    p0 = pt(0.26, 0.70)
    p1 = pt(0.26, 0.40)
    p2 = pt(0.74, 0.60)
    p3 = pt(0.74, 0.30)
    steps = 120
    pts = [bezier(p0, p1, p2, p3, i / steps) for i in range(steps + 1)]
    w = int(S * 0.045)
    for i in range(len(pts) - 1):
        d.line([pts[i], pts[i + 1]], fill=WHITE, width=w)
        for p in (pts[i],):
            d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=WHITE)

    # 起点圆点（实心白 + 绿心）
    def dot(c, r_out, r_in):
        d.ellipse([c[0] - r_out, c[1] - r_out, c[0] + r_out, c[1] + r_out], fill=WHITE)
        if r_in > 0:
            d.ellipse([c[0] - r_in, c[1] - r_in, c[0] + r_in, c[1] + r_in], fill=GREEN)

    dot(p0, S * 0.075, S * 0.032)
    dot(p3, S * 0.075, S * 0.032)

    # 底部小横条（象征"计价/账单"）
    bar_y = int(S * 0.82)
    d.rounded_rectangle([S * 0.32, bar_y, S * 0.68, bar_y + S * 0.035], radius=int(S * 0.02), fill=WHITE)

    return img.resize((size, size), Image.LANCZOS)


for size in (192, 512):
    icon = make_icon(size)
    icon.save(os.path.join(OUT, f"icon-{size}.png"))
    print("saved", f"icon-{size}.png")
