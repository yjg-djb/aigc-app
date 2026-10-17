"""Composition prototype: the product photo stays untouched; only the declared zone receives the design.

Pillow only (the live agent image ships Pillow and no numpy), so the same code can move into the engine.
Processes: print (digital direct / heat transfer), embroidery, laser engraving.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps, ImageStat


@dataclass(frozen=True)
class Zone:
    """A placement area on one product photo: a centre, a size in pixels and the photo's scale."""
    cx: float
    cy: float
    max_w: float
    max_h: float
    px_per_cm: float
    rotate: float = 0.0  # degrees, clockwise


def fit(art: Image.Image, width_px: float, height_px: float) -> Image.Image:
    box = art.getbbox() or (0, 0, art.width, art.height)
    art = art.crop(box)
    scale = min(width_px / art.width, height_px / art.height)
    return art.resize((max(1, round(art.width * scale)), max(1, round(art.height * scale))), Image.LANCZOS)


def shading(product: Image.Image, box: tuple[int, int, int, int]) -> tuple[Image.Image, Image.Image]:
    """Fabric light (folds) and fine texture of the zone, from the photo itself."""
    region = product.crop(box).convert("L")
    mean = ImageStat.Stat(region).mean[0] or 1
    light = region.filter(ImageFilter.GaussianBlur(6)).point(lambda v: max(0, min(255, round(v * 255 / mean))))
    texture = ImageChops.subtract(region, region.filter(ImageFilter.GaussianBlur(2)), scale=1, offset=128)
    return light, texture


def warp(art: Image.Image, light: Image.Image, strength: float) -> Image.Image:
    """Bend the design with the fabric: shift each row and column by the local light gradient."""
    if strength <= 0:
        return art
    w, h = art.size
    small = light.resize((w, h)).filter(ImageFilter.GaussianBlur(4))
    step = 8
    mesh = []
    def offset(x, y):
        x0, x1 = max(0, x - 2), min(w - 1, x + 2)
        y0, y1 = max(0, y - 2), min(h - 1, y + 2)
        gx = (small.getpixel((x1, y)) - small.getpixel((x0, y))) / 255
        gy = (small.getpixel((x, y1)) - small.getpixel((x, y0))) / 255
        return gx * strength, gy * strength
    for y in range(0, h, step):
        for x in range(0, w, step):
            x2, y2 = min(w, x + step), min(h, y + step)
            corners = []
            for cx, cy in ((x, y), (x, y2), (x2, y2), (x2, y)):
                dx, dy = offset(min(cx, w - 1), min(cy, h - 1))
                corners += [cx + dx, cy + dy]
            mesh.append(((x, y, x2, y2), corners))
    return art.transform((w, h), Image.MESH, mesh, Image.BICUBIC)


def ink(art: Image.Image, fabric: Image.Image, light: Image.Image, texture: Image.Image) -> Image.Image:
    """Printed ink: on light fabric it multiplies with the cloth (weave and folds survive, as with real DTG);
    on dark fabric a white underbase makes it opaque, still lit by the folds and showing a little weave."""
    rgb, alpha = art.convert("RGB"), art.getchannel("A")
    base = fabric.convert("RGB")
    if ImageStat.Stat(base.convert("L")).mean[0] > 128:
        # ink x fabric / white-of-fabric: the ink keeps its colour on the cloth's white, and every fold darkens it.
        white = round(ImageStat.Stat(base.convert("L")).mean[0])
        normalised = base.point(lambda v: min(255, round(v * 255 / max(1, white))))
        shaded = ImageChops.multiply(rgb, normalised)
    else:
        shaded = ImageChops.multiply(rgb, Image.merge("RGB", [light.resize(art.size)] * 3))
        weave = Image.merge("RGB", [texture.resize(art.size).point(lambda v: 128 + (v - 128) // 2)] * 3)
        shaded = ImageChops.add(shaded, weave, scale=1, offset=-128)
    return Image.merge("RGBA", (*shaded.split(), alpha.filter(ImageFilter.GaussianBlur(0.35))))


def embroider(art: Image.Image, light: Image.Image, colors: int = 6) -> Image.Image:
    """Thread look: limited palette, satin stitch lines, raised edge and a soft cast shadow."""
    rgb, alpha = art.convert("RGB"), art.getchannel("A").point(lambda a: 255 if a > 96 else 0)
    flat = rgb.quantize(colors=colors, method=Image.Quantize.MEDIANCUT).convert("RGB")
    w, h = art.size
    stitches = Image.new("L", (w, h), 112)
    draw = ImageDraw.Draw(stitches)
    pitch = max(2, round(min(w, h) / 22))  # stitch density scales with the motif
    for k in range(-h, w + h, pitch):  # satin lines at 45 degrees with sheen
        draw.line([(k, 0), (k + h, h)], fill=176, width=max(1, pitch // 2))
    for k in range(-w, h + w, pitch * 5):  # thread breaks across the satin
        draw.line([(0, k), (w, k - w)], fill=96, width=1)
    stitches = stitches.filter(ImageFilter.GaussianBlur(0.5))
    flat = ImageChops.add(flat, Image.merge("RGB", [stitches] * 3), scale=1, offset=-128)
    relief = alpha.filter(ImageFilter.GaussianBlur(1.6))
    bevel = ImageChops.subtract(relief, ImageChops.offset(relief, 1, 1), scale=1, offset=128).filter(ImageFilter.GaussianBlur(0.8))
    flat = ImageChops.add(flat, Image.merge("RGB", [bevel] * 3), scale=1, offset=-128)
    flat = ImageChops.multiply(flat, Image.merge("RGB", [light.resize(art.size).point(lambda v: 255 - (255 - v) // 2)] * 3))
    return Image.merge("RGBA", (*flat.split(), alpha))


def place(product: Image.Image, art: Image.Image, zone: Zone, process: str, warp_strength: float = 3.0,
          clip: Image.Image | None = None) -> Image.Image:
    product = product.convert("RGB")
    fitted = fit(art, zone.max_w, zone.max_h)
    if zone.rotate:
        fitted = fitted.rotate(-zone.rotate, resample=Image.BICUBIC, expand=True)
    x0, y0 = round(zone.cx - fitted.width / 2), round(zone.cy - fitted.height / 2)
    box = (x0, y0, x0 + fitted.width, y0 + fitted.height)
    light, texture = shading(product, box)
    fitted = warp(fitted, light, warp_strength)
    layer = embroider(fitted, light) if process == "embroidery" else ink(fitted, product.crop(box), light, texture)
    if clip is not None:  # Never cross the garment edge or a seam: keep only what lies inside the zone mask.
        layer.putalpha(ImageChops.multiply(layer.getchannel("A"), clip.crop(box)))
    out = product.copy()
    if process == "embroidery":  # Raised thread casts a faint shadow on the fabric.
        shadow = Image.new("RGBA", layer.size, (0, 0, 0, 0))
        shadow.putalpha(layer.getchannel("A").filter(ImageFilter.GaussianBlur(1.8)).point(lambda a: a * 70 // 255))
        out.paste(shadow, (x0 + 2, y0 + 3), shadow)
    out.paste(layer, (x0, y0), layer)
    return out


def engrave(product: Image.Image, text: str, font_path: str, centre: tuple[float, float], radius_x: float, radius_y: float,
            letter_height: float) -> Image.Image:
    """Laser lettering on a ring's outer band: flat text wrapped onto the band's projected circle, cut as a groove.

    centre/radius describe the ellipse a horizontal circle at the lettering's mid-height projects to; the band axis
    is vertical in the photo, so letter height stays vertical and width foreshortens with the angle.
    """
    product = product.convert("RGB")
    scale = 4  # supersampled strip
    font = ImageFont.truetype(font_path, size=int(letter_height * scale))
    left, top, right, bottom = font.getbbox(text)
    strip = Image.new("L", (right - left + 8 * scale, bottom - top + 8 * scale), 0)
    ImageDraw.Draw(strip).text((4 * scale - left, 4 * scale - top), text, font=font, fill=255)
    sw, sh = strip.size
    span = (sw / scale) / radius_x  # arc angle covered by the text
    height = sh / scale
    cx, cy = centre
    x0, x1 = math.floor(cx + radius_x * math.sin(-span / 2)) - 2, math.ceil(cx + radius_x * math.sin(span / 2)) + 2
    y0, y1 = math.floor(cy + radius_y * math.cos(span / 2) - height / 2) - 2, math.ceil(cy + radius_y - 0 + height / 2) + 2
    mask = Image.new("L", (x1 - x0, y1 - y0), 0)
    pixels, source = mask.load(), strip.load()
    for y in range(y0, y1):
        for x in range(x0, x1):
            s = (x - cx) / radius_x
            if not -1 < s < 1:
                continue
            angle = math.asin(s)
            u = (angle + span / 2) / span
            v = 0.5 + (y - (cy + radius_y * math.cos(angle))) / height
            if 0 <= u < 1 and 0 <= v < 1:
                pixels[x - x0, y - y0] = source[min(sw - 1, int(u * sw)), min(sh - 1, int(v * sh))]
    mask = mask.filter(ImageFilter.GaussianBlur(0.5))
    region = product.crop((x0, y0, x1, y1))
    # Laser-cut metal is matte: it loses the mirror highlight, keeps a darker version of the surrounding tone,
    # and carries a fine grain. The upper wall is in shadow, the lower wall catches the light.
    matte = region.filter(ImageFilter.GaussianBlur(6))
    groove = ImageChops.multiply(matte, Image.new("RGB", region.size, (132, 132, 138)))
    grain = Image.effect_noise(region.size, 22).convert("RGB")
    groove = ImageChops.add(groove, grain, scale=1, offset=-128)
    upper = ImageChops.subtract(mask, ImageChops.offset(mask, 0, 2)).filter(ImageFilter.GaussianBlur(0.5))
    lower = ImageChops.subtract(mask, ImageChops.offset(mask, 0, -2)).filter(ImageFilter.GaussianBlur(0.5))
    cut = Image.composite(groove, region, mask)
    cut = Image.composite(ImageChops.multiply(region, Image.new("RGB", region.size, (84, 84, 90))), cut, upper.point(lambda a: a * 4 // 5))
    cut = Image.composite(ImageChops.screen(region, Image.new("RGB", region.size, (150, 150, 150))), cut, lower.point(lambda a: a * 3 // 5))
    out = product.copy()
    out.paste(cut, (x0, y0))
    return out
