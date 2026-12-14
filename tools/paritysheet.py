#!/usr/bin/env python3
"""
Score the native app against the web at each parity station, and draw the comparison sheet
(docs/native.md).

    python3 tools/paritysheet.py [--stations native/RocketRides/stations] [--out native/RocketRides/shots/slice0.jpg]
                                 [--title "slice 0"]

Each station folder holds `web.png` (tools/stations.mjs) and `app.png` (the app's `-still`). The
score is the **mean absolute difference per channel, /255**, over every pixel of the frame, the
two pictures at the same size. It is one number on purpose: a target like "<= 2/255" is something a
report can state and a later slice can be held to. The sheet shows web | app | difference for each
station, with the difference amplified 4x so a 2/255 error is visible. It is one JPEG at most
1600 px wide, small enough to open on a phone.

Prints one line per station and the mean of them; exits 0 whatever the numbers (it measures, it
does not judge).
"""
import argparse
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageStat

ap = argparse.ArgumentParser()
ap.add_argument('--stations', default='native/RocketRides/stations')
ap.add_argument('--out', default='native/RocketRides/shots/sheet.jpg')
ap.add_argument('--title', default='')
ap.add_argument('--only', default='')
ap.add_argument('--look', default='full', help='a rung of the ladder (tools/stations.mjs LOOKS)')
args = ap.parse_args()

sfx = '' if args.look == 'full' else '-' + args.look
names = sorted(n for n in os.listdir(args.stations)
               if os.path.exists(os.path.join(args.stations, n, f'web{sfx}.png')))
if args.only:
    names = [n for n in names if n in args.only.split(',')]
order = ['city', 'river', 'depot', 'depot-far', 'pond', 'pond-far']
names.sort(key=lambda n: order.index(n) if n in order else len(order))

rows = []
scores = []
for n in names:
    d = os.path.join(args.stations, n)
    web = Image.open(os.path.join(d, f'web{sfx}.png')).convert('RGB')
    app_path = os.path.join(d, f'app{sfx}.png')
    if not os.path.exists(app_path):
        print(f'{n}: no app{sfx}.png', file=sys.stderr)
        continue
    app = Image.open(app_path).convert('RGB')
    if app.size != web.size:
        app = app.resize(web.size, Image.LANCZOS)
    diff = ImageChops.difference(web, app)
    score = sum(ImageStat.Stat(diff).mean) / 3
    scores.append((n, score))
    print(f'{n}: mean |web - app| = {score:.2f}/255')
    rows.append((n, web, app, diff, score))

if not rows:
    sys.exit('no stations with both web.png and app.png')

W = 1600
panel_w = W // 3
panel_h = round(rows[0][1].height * panel_w / rows[0][1].width)
label_h = 22
head_h = 30 if args.title else 0
sheet = Image.new('RGB', (panel_w * 3, head_h + len(rows) * (panel_h + label_h)), (16, 16, 16))
draw = ImageDraw.Draw(sheet)
if args.title:
    mean = sum(s for _, s in scores) / len(scores)
    draw.text((8, 8), f'{args.title}   mean {mean:.2f}/255 over {len(scores)} stations', fill=(255, 255, 255))
for r, (n, web, app, diff, score) in enumerate(rows):
    y = head_h + r * (panel_h + label_h)
    amplified = diff.point(lambda v: min(255, v * 4))
    for c, (img, label) in enumerate([(web, f'{n}: web'), (app, f'{n}: app'), (amplified, f'|web - app| x4   mean {score:.2f}/255')]):
        sheet.paste(img.resize((panel_w, panel_h), Image.LANCZOS), (c * panel_w, y + label_h))
        draw.text((c * panel_w + 6, y + 5), label, fill=(255, 255, 255))
os.makedirs(os.path.dirname(args.out) or '.', exist_ok=True)
sheet.save(args.out, quality=85)
mean = sum(s for _, s in scores) / len(scores)
print(f'mean {mean:.2f}/255 over {len(scores)} stations -> {args.out} ({os.path.getsize(args.out) // 1024} KB)')
