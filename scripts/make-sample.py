"""Render the bundled sample receipt (fictional restaurant) to public/sample-receipt.jpg.

Usage: python3 scripts/make-sample.py
Reads the text from src/sample/sample-receipt.txt so the image and the test fixture never drift.
"""
import os, random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
lines = open(os.path.join(ROOT, "src/sample/sample-receipt.txt"), encoding="utf-8").read().rstrip("\n").split("\n")

def font(name, size):
    for d in ("/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/dejavu", "/Library/Fonts"):
        p = os.path.join(d, name)
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

SIZE = 26
regular = font("DejaVuSansMono.ttf", SIZE)
bold = font("DejaVuSansMono-Bold.ttf", SIZE)
title = font("DejaVuSansMono-Bold.ttf", 40)

char_w = regular.getlength("M")
line_h = int(SIZE * 1.45)
pad = 48
paper_w = int(char_w * 42 + pad * 2)
paper_h = line_h * (len(lines) + 2) + pad * 2 + 20

paper = Image.new("RGB", (paper_w, paper_h), (252, 250, 244))
d = ImageDraw.Draw(paper)
y = pad
for i, line in enumerate(lines):
    if i == 0:
        text = line.strip()
        w = title.getlength(text)
        d.text(((paper_w - w) / 2, y - 6), text, font=title, fill=(25, 25, 28))
        y += int(line_h * 1.5)
        continue
    f = bold if line.startswith("TOTAL") else regular
    if set(line.strip()) == {"-"}:
        for x in range(pad, paper_w - pad, 14):
            d.line([(x, y + line_h // 2), (x + 7, y + line_h // 2)], fill=(90, 90, 90), width=2)
    else:
        d.text((pad, y), line, font=f, fill=(30, 30, 34))
    y += line_h

# light thermal-paper grain
rnd = random.Random(7)
px = paper.load()
for _ in range(paper_w * paper_h // 40):
    x, yy = rnd.randrange(paper_w), rnd.randrange(paper_h)
    v = rnd.randint(225, 245)
    px[x, yy] = (v, v, v - 4)
paper = paper.filter(ImageFilter.GaussianBlur(0.5))

# place on a table background with a slight tilt, like a phone photo
bg = Image.new("RGB", (paper_w + 140, paper_h + 160), (74, 62, 52))
tilted = paper.rotate(-1.2, expand=True, resample=Image.BICUBIC, fillcolor=(74, 62, 52))
bg.paste(tilted, ((bg.width - tilted.width) // 2, (bg.height - tilted.height) // 2))
out = os.path.join(ROOT, "public/sample-receipt.jpg")
bg.save(out, quality=88)
print("wrote", out, bg.size)
