#!/usr/bin/env python3
"""The churches page's picture of a live sermon, for every theme.

    python3 scripts/church_picture.py SOURCE.png public/church-img

SOURCE is the picture as it was first made: a tablet and two phones, in the
app's Sepia, on a flat sepia background. Four files come out:

  live.webp            the same devices with the background cut away, so they
                       sit on the page in Light and Sepia alike
  live-dark.webp       the same, with the three screens turned dark the way
                       the page's stylesheet turns the app's other pictures
                       dark (welcome.css: invert, turn the hues back, soften),
                       so the frames stay black and nothing glares in Dark
  live-tall.webp       for a phone: the tablet on top, the two phones under
  live-dark-tall.webp  it and larger, so their words can be read

Needs Pillow and numpy.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

BEZEL = np.array([20, 19, 18], dtype=np.float64)
# The 🙏 button on each phone glows the same in every theme: it is kept as it is.
PRAY = [(1104, 509, 21), (1384, 509, 21)]


def cut_background(rgb: Image.Image) -> np.ndarray:
    """Alpha for the devices: 0 on the flat background, 255 on them, soft along their edges."""
    a = np.asarray(rgb).astype(np.float64)
    bg = a[2, 2]
    # Everything reachable from the corner that is close to the background color.
    seed = rgb.copy()
    ImageDraw.floodfill(seed, (2, 2), (255, 0, 255), thresh=18)
    outside = np.all(np.asarray(seed) == (255, 0, 255), axis=2)
    alpha = np.where(outside, 0.0, 255.0)
    # Along the edge the frame's black is mixed with the background: how much frame is in
    # a pixel is how far its brightness has gone from the background's to the frame's.
    grown = np.asarray(Image.fromarray(outside.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0
    edge = grown & ~outside
    lum = a.mean(axis=2)
    share = np.clip((bg.mean() - lum) / (bg.mean() - BEZEL.mean()), 0, 1)
    alpha[edge] = share[edge] * 255
    return alpha


def screens(rgb: Image.Image, alpha: np.ndarray) -> np.ndarray:
    """True on the lit screens: inside a device, and not its black frame."""
    a = np.asarray(rgb).astype(np.float64)
    dark = a.mean(axis=2) < 60
    inside = alpha > 250
    # The frame is the dark ring that touches the outside; dark things on a screen do not.
    ring = Image.fromarray(((dark & inside) | ~inside).astype(np.uint8) * 255).copy()
    ImageDraw.floodfill(ring, (2, 2), 128, thresh=0)
    frame = np.asarray(ring) == 128
    return inside & ~frame


def darken(a: np.ndarray) -> np.ndarray:
    """What `filter: invert(.93) hue-rotate(180deg) saturate(.62) brightness(1.02)` does to a color."""
    x = a / 255.0
    x = x * (1 - 2 * .93) + .93
    hue = np.array([[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]])
    x = x @ hue.T
    s = .62
    sat = np.array([[.213 + .787 * s, .715 - .715 * s, .072 - .072 * s],
                    [.213 - .213 * s, .715 + .285 * s, .072 - .072 * s],
                    [.213 - .213 * s, .715 - .715 * s, .072 + .928 * s]])
    x = x @ sat.T
    return np.clip(x * 1.02, 0, 1) * 255


def main() -> None:
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    rgb = Image.open(src).convert('RGB')
    a = np.asarray(rgb).astype(np.float64)
    alpha = cut_background(rgb)
    # Where the edge is part frame and part background, the color is the frame's.
    mixed = (alpha > 0) & (alpha < 255)
    light = a.copy()
    light[mixed] = BEZEL

    lit = screens(rgb, alpha)
    # A soft edge between screen and frame, so no hard line shows where one ends.
    soft = np.asarray(Image.fromarray(lit.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(.8))).astype(np.float64)[..., None] / 255
    keep = Image.new('L', rgb.size, 0)
    for x, y, r in PRAY:
        ImageDraw.Draw(keep).ellipse((x - r, y - r, x + r, y + r), fill=255)
    keep = np.asarray(keep.filter(ImageFilter.GaussianBlur(1.5))).astype(np.float64)[..., None] / 255
    soft = soft * (1 - keep)
    dark = light * (1 - soft) + darken(light) * soft

    for name, pixels in (('live', light), ('live-dark', dark)):
        im = Image.fromarray(np.dstack([np.clip(pixels, 0, 255), alpha]).round().astype(np.uint8), 'RGBA')
        for file, picture in ((f'{name}.webp', im), (f'{name}-tall.webp', tall(im))):
            picture.save(out / file, 'WEBP', quality=82, method=6)
            print(file, picture.size, (out / file).stat().st_size)


def tall(im: Image.Image) -> Image.Image:
    """For a phone: the tablet on top and the two phones under it, larger, so the words can be read."""
    alpha = np.asarray(im)[..., 3] > 0
    rows = np.where(alpha.any(axis=1))[0]
    top, bottom = rows[0], rows[-1] + 1
    # The devices are the runs of columns that hold anything: the tablet, then the phones.
    cols = alpha.any(axis=0)
    runs, start = [], None
    for x, on in enumerate(list(cols) + [False]):
        if on and start is None: start = x
        if not on and start is not None: runs.append((start, x)); start = None
    tablet, *phones = [im.crop((a, top, b, bottom)) for a, b in runs]
    grow = 1.5
    phones = [p.resize((round(p.width * grow), round(p.height * grow)), Image.LANCZOS) for p in phones]
    gap = 44
    width = max(tablet.width, sum(p.width for p in phones) + gap * (len(phones) - 1))
    sheet = Image.new('RGBA', (width, tablet.height + gap + phones[0].height), (0, 0, 0, 0))
    sheet.paste(tablet, ((width - tablet.width) // 2, 0))
    x = (width - sum(p.width for p in phones) - gap * (len(phones) - 1)) // 2
    for p in phones:
        sheet.paste(p, (x, tablet.height + gap))
        x += p.width + gap
    return sheet.resize((760, round(sheet.height * 760 / sheet.width)), Image.LANCZOS)


if __name__ == '__main__':
    main()
