"""Generate Local News PNG and ICO assets with a transparent background (pure Pillow)."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "assets"
S = 1024


def _diagonal_gradient(size: int, start_color: tuple[int, int, int], end_color: tuple[int, int, int]) -> Image.Image:
    # Build a small 128x128 gradient and upscale smoothly for fast pure-Pillow rendering.
    small = 128
    img = Image.new("RGBA", (small, small))
    pixels = img.load()
    denom = float(small - 1)
    for y in range(small):
        for x in range(small):
            t = min(1.0, max(0.0, (x * 0.58 + y * 0.42) / denom))
            r = int(start_color[0] + (end_color[0] - start_color[0]) * t)
            g = int(start_color[1] + (end_color[1] - start_color[1]) * t)
            b = int(start_color[2] + (end_color[2] - start_color[2]) * t)
            pixels[x, y] = (r, g, b, 255)
    return img.resize((size, size), Image.Resampling.BILINEAR)


def _page_mask() -> Image.Image:
    mask = Image.new("L", (S, S), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([186, 100, 846, 924], radius=82, fill=255)
    draw.polygon([(682, 100), (846, 264), (846, 100)], fill=0)
    return mask


def _rotate(layer: Image.Image, angle: float, center: tuple[int, int]) -> Image.Image:
    return layer.rotate(angle, resample=Image.Resampling.BICUBIC, center=center)


def render(size: int = 1024) -> Image.Image:
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    page_mask = _page_mask()

    # Soft drop shadow so the newspaper reads clearly on both light and dark backgrounds.
    shadow_alpha = page_mask.filter(ImageFilter.GaussianBlur(30))
    shadow = Image.new("RGBA", (S, S), (8, 42, 76, 0))
    shadow.putalpha(shadow_alpha.point(lambda value: int(value * 0.28)))
    canvas.alpha_composite(shadow, dest=(0, 24))

    # A second page peeking out behind the front page.
    back = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    back_draw = ImageDraw.Draw(back)
    back_draw.rounded_rectangle(
        [246, 144, 824, 856],
        radius=82,
        fill=(210, 232, 250, 238),
        outline=(15, 108, 189, 72),
        width=8,
    )
    back = _rotate(back, -9, (520, 480))
    canvas = Image.alpha_composite(canvas, back)

    # Front page with folded top-right corner.
    paper = _diagonal_gradient(S, (255, 255, 255), (224, 241, 255))
    paper.putalpha(page_mask)
    canvas = Image.alpha_composite(canvas, paper)

    # Subtle outer contour for crispness on white/light surfaces.
    contour_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(contour_layer).rounded_rectangle(
        [186, 100, 846, 924], radius=82, outline=(15, 108, 189, 80), width=8
    )
    # Clip contour to the cut-corner shape.
    corner_clear = Image.new("L", (S, S), 255)
    ImageDraw.Draw(corner_clear).polygon([(684, 92), (854, 262), (854, 92)], fill=0)
    r, g, b, a = contour_layer.split()
    contour_layer = Image.merge("RGBA", (r, g, b, ImageChops.darker(a, corner_clear)))
    canvas = Image.alpha_composite(canvas, contour_layer)

    # Folded corner flap.
    flap_mask = Image.new("L", (S, S), 0)
    flap_draw = ImageDraw.Draw(flap_mask)
    flap_draw.polygon([(682, 100), (846, 264), (722, 264), (682, 224)], fill=255)
    flap_draw.rounded_rectangle([682, 184, 762, 264], radius=36, fill=255)
    flap_draw.polygon([(682, 100), (846, 264), (846, 100)], fill=0)
    flap_img = _diagonal_gradient(S, (200, 232, 255), (138, 202, 245))
    flap_img.putalpha(flap_mask)
    canvas = Image.alpha_composite(canvas, flap_img)
    ImageDraw.Draw(canvas).line([(682, 100), (846, 264)], fill=(15, 108, 189, 96), width=6)

    # Headline and text bars.
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle([252, 216, 466, 268], radius=26, fill=(15, 108, 189, 255))
    draw.rounded_rectangle([252, 314, 746, 370], radius=28, fill=(11, 111, 192, 255))
    draw.rounded_rectangle([252, 404, 624, 446], radius=21, fill=(11, 111, 192, 235))
    draw.rounded_rectangle([252, 504, 746, 530], radius=13, fill=(140, 198, 238, 255))
    draw.rounded_rectangle([252, 560, 672, 586], radius=13, fill=(140, 198, 238, 255))
    draw.rounded_rectangle([252, 616, 548, 642], radius=13, fill=(172, 216, 246, 255))

    # New-article indicator dot.
    dot_shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(dot_shadow).ellipse([620, 650, 774, 804], fill=(0, 38, 71, 96))
    dot_shadow = dot_shadow.filter(ImageFilter.GaussianBlur(12))
    canvas = Image.alpha_composite(canvas, dot_shadow)
    draw = ImageDraw.Draw(canvas)
    draw.ellipse([620, 650, 774, 804], fill=(255, 185, 0, 255), outline=(255, 255, 255, 255), width=20)
    draw.ellipse([678, 708, 716, 746], fill=(255, 255, 255, 240))

    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def save() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    icon = render(1024)

    icon.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "icon-512.png")
    icon.resize((192, 192), Image.Resampling.LANCZOS).save(OUT / "icon-192.png")
    icon.resize((128, 128), Image.Resampling.LANCZOS).save(OUT / "icon-128.png")
    icon.resize((32, 32), Image.Resampling.LANCZOS).save(OUT / "favicon-32.png")
    icon.resize((16, 16), Image.Resampling.LANCZOS).save(OUT / "favicon-16.png")
    icon.resize((180, 180), Image.Resampling.LANCZOS).save(OUT / "apple-touch-icon.png")
    icon.resize((150, 150), Image.Resampling.LANCZOS).save(OUT / "mstile-150.png")
    icon.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "icon-full-512.png")

    ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    icon.save(OUT / "favicon.ico", sizes=ico_sizes)
    icon.save(ROOT / "public" / "favicon.ico", sizes=ico_sizes)


if __name__ == "__main__":
    save()
    print(f"Wrote transparent icons to {OUT}")
