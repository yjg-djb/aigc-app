"""Make the home loading logo from the standard logo assets/ido-creation-logo.png (offline; run from apps/mobile).

ido-logo-loading.png: the standard logo's own pixels, cut exactly to its silhouette on a transparent background
(no glow, no dark box), so it sits cleanly on the black feed while it is revealed from left to right.
The silhouette is separated from the dark background by colour distance, traced at 2x and scaled down.
"""
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter

ASSETS = Path(__file__).resolve().parents[1] / 'assets'
SUPER = 2          # work at 2x the logo's own resolution for smooth curves
THRESHOLD = 70     # colour distance from the background that counts as logo (excludes the soft glow)

def strength(image: Image.Image, background: tuple[int, int, int]) -> Image.Image:
    r, g, b = ImageChops.difference(image, Image.new('RGB', image.size, background)).split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)

def main() -> None:
    logo = Image.open(ASSETS / 'ido-creation-logo.png').convert('RGB')
    background = logo.getpixel((8, 8))
    box = strength(logo, background).point(lambda v: 255 if v > THRESHOLD else 0).getbbox()
    pad = 4
    crop = logo.crop((box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad))
    size = (crop.width * SUPER, crop.height * SUPER)
    big = crop.resize(size, Image.LANCZOS)
    shape = strength(big, background).point(lambda v: 255 if v > THRESHOLD else 0)
    # Smooth the traced edge into even curves without moving it: lightly on the straight I and D (keeps their
    # corners), more on the infinity band whose outer edge carries the glow, blended over a short span.
    def smoothed(radius, passes):
        out = shape
        for _ in range(passes): out = out.filter(ImageFilter.GaussianBlur(radius * SUPER)).point(lambda v: 255 if v >= 128 else 0)
        return out.filter(ImageFilter.GaussianBlur(radius * SUPER))
    light, strong = smoothed(1.2, 2), smoothed(2.6, 3)
    start, end = int(size[0] * 0.50), int(size[0] * 0.62)
    ramp = Image.linear_gradient('L').rotate(90).resize((end - start, size[1]))   # 255 at the left, 0 at the right
    weight = Image.new('L', size, 0); weight.paste(Image.eval(ramp, lambda v: 255 - v), (start, 0)); weight.paste(255, (end, 0, size[0], size[1]))
    shape = Image.composite(strong, light, weight).point(lambda v: 255 if v >= 128 else 0)
    logo_layer = big.convert('RGBA'); logo_layer.putalpha(shape)
    target = (crop.width, crop.height)
    logo_layer.resize(target, Image.LANCZOS).save(ASSETS / 'ido-logo-loading.png', optimize=True)
    print({'crop': box, 'size': target})

if __name__ == '__main__':
    main()
