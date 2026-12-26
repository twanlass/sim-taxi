#!/usr/bin/env python3
"""The 2017 Apple TV's frame rate, before (-fps 60) and after (the even 30), then GPU time per pass.
   tools/tvfps.py <out dir> [run ...]      runs: compile, sun-30, sun-60, city-30, ... pass-sun, pass-rain
Launches the installed development app (never the store's id) on "Living Room", muted; each run quits by
itself (-duration). docs/native.md, "Even frames". Eight 35 s runs and two of 30 s: about 8 minutes.
   tools/tvfps.py <out dir> short          rain and storm falling on screen, with and without each cut,
and downtown sun as the check: about 7 minutes.
   tools/tvfps.py <out dir> rain           what each part of the wet ground's shader costs, at the size the
TV settles on in rain, then the finished thing: about 11 minutes, 2 of them the first launch's compiles.
   tools/tvfps.py <out dir> verify         frames given their refresh (FramePacer) and the city's shadows kept,
against neither: about 7 minutes, 2 of them compiles. Every frame's times are in the logs (`[pacelog]`).
   tools/tvfps.py <out dir> report [run ...]   the table again from the logs of `rain`; no TV"""
import os, re, subprocess, sys, time
B, TV = 'com.twanlass.rocketrides.native', 'Living Room'
SPOT = ['-taxiat', '@-11.25,-11,1.57']   # downtown with the river, two bridges and the L train in view
# The taxi drives a loop, a turn every two seconds, so uneven motion would show.
TURNS = ['0.7,0.7', '-0.7,0.7', '-0.7,-0.7', '0.7,-0.7']
PAD = ['-padscript', ';'.join(f'stick:{TURNS[i % 4]}:{1 + i * 2}-{3 + i * 2}' for i in range(30))]
SCENES = {'sun': ['-weather', 'sun'], 'city': ['-weather', 'sun'] + SPOT,
          'rain': ['-weather', 'rain'], 'storm': ['-weather', 'rain', '-strike', '1'] + SPOT}
RUNS = {'compile': (12, SCENES['sun'])}
for s, a in SCENES.items():
    RUNS[f'{s}-30'] = (35, a)
    RUNS[f'{s}-60'] = (35, a + ['-fps', '60'])
RUNS['pass-sun'] = (30, SCENES['city'] + ['-passtime', '1'])
RUNS['pass-rain'] = (30, SCENES['storm'] + ['-passtime', '1'])
# The rain's cuts. In run 296 (in run 1 it has blown over by then) the squall takes 50 s to reach this spot, so the game is stepped there first, and the
# taxi stands still: every run sees the same rain. `off` is all of them off, the others one at a time.
STEP = ['-steps', '3000']
WET, HIT = ['-weather', 'rain'] + SPOT + STEP, ['-weather', 'rain', '-strike', '1'] + SPOT + ['-steps', '3300']
CUTS = {'off': ['-faces', '0', '-fewrain', '0'], 'faces-off': ['-faces', '0'], 'fewrain-off': ['-fewrain', '0'], 'on': []}
SHORT = ['compile']
for s, a in {'wet': WET, 'hit': HIT, 'dry': SCENES['city'] + STEP}.items():
    for c in ('off', 'on'):
        RUNS[f'{s}-{c}'] = (22, a + CUTS[c]); SHORT.append(f'{s}-{c}')
for c, a in CUTS.items(): RUNS[f'pass-hit-{c}'] = (18, HIT + a + ['-passtime', '1']); SHORT.append(f'pass-hit-{c}')
RUNS['pass-hit-mirror2'] = (18, HIT + ['-mirrorevery', '2', '-passtime', '1']); SHORT.append('pass-hit-mirror2')
# One part at a time (Renderer.swift `RainCut` adds up), pinned at 1260x709 with no 30 to round to, so a
# frame's time is the GPU's. Two `was` runs, first and last, say how far apart two runs of one build are.
PIN = HIT + ['-scale', '0.65625', '-governor', '0', '-fps', '60']
PARTS = {'was': 0, 'mirror4': 2, 'mirror1': 4, 'tile': 8, 'skip': 16, 'lattice': 32, 'all': 60,
         'no-wet': 64, 'no-mirror': 128}
for n, m in PARTS.items(): RUNS[f'part-{n}'] = (12, PIN + ['-rain', str(m)])
# Told dry at run time against no wet ground compiled in: equal, and the GPU does skip a branch's work.
RUNS['part-told-dry'] = (12, PIN + ['-rain', '0', '-raindry', '1'])
RUNS['part-no-drops'] = (12, PIN + ['-rain', '0', '-streaks', '0', '-splashes', '0'])
RUNS['part-no-lens'] = (12, PIN + ['-rain', '0', '-lens', '0'])
RUNS['part-default'] = (12, PIN + ['-rain', '48'])
RUNS['part-was-again'] = (12, PIN + ['-rain', '0'])
# As played, before and after; then the sun, with the roadworks and without, past where its gain ended.
for s, a in {'rain': WET, 'storm': HIT}.items():
    for c, m in (('was', '0'), ('all', '60')): RUNS[f'play-{s}-{c}'] = (18, a + ['-rain', m])
RUNS['sun-works'], RUNS['sun-no-works'] = (26, SCENES['city'] + STEP), (26, SCENES['city'] + STEP + ['-roadworks', '0'])
# What decides most comes first, in case the sitting is cut short: play, each part, where the rest goes, the sun.
RAIN = (['compile'] + [n for n in RUNS if n.startswith('play-')]
        + [f'part-{n}' for n in ('was', 'all', 'mirror4', 'mirror1', 'tile', 'skip', 'lattice', 'was-again')]
        + [f'part-{n}' for n in ('no-wet', 'no-mirror', 'told-dry', 'no-drops', 'no-lens')] + ['sun-works', 'sun-no-works'])
# The pacer and the kept shadow map, with neither, with each, and as shipped. The storm's run is long enough to see its end, where
# frames went uneven before. `drive` moves; `pin` has no 30 to round to, so it gives the shadow map's milliseconds.
OLD_PACE, OLD_SHADOW, LOG = ['-pace', 'min'], ['-shadowkeep', '0'], ['-pacelog', '1']
RUNS['storm-new'], RUNS['storm-old'] = (22, HIT + LOG), (22, HIT + LOG + OLD_PACE + OLD_SHADOW)
RUNS['storm-old-pace'], RUNS['storm-old-shadow'] = (22, HIT + LOG + OLD_PACE), (22, HIT + LOG + OLD_SHADOW)
RUNS['drive-new'] = (22, SCENES['rain'] + ['-steps', '3000'] + LOG)
RUNS['pin-new'], RUNS['pin-old-shadow'] = (12, PIN), (12, PIN + OLD_SHADOW)
RUNS['dry-sun-new'], RUNS['dry-sun-old'] = (16, SCENES['city'] + STEP + LOG), (16, SCENES['city'] + STEP + LOG + OLD_PACE + OLD_SHADOW)
VERIFY = ['compile', 'storm-new', 'storm-old', 'pin-new', 'pin-old-shadow', 'drive-new', 'dry-sun-new', 'storm-old-pace', 'storm-old-shadow', 'dry-sun-old']
PARKED = ('storm-new', 'storm-old', 'pin', 'wet', 'hit', 'dry', 'pass-hit', 'part', 'play', 'sun-works', 'sun-no-works')

def frame_ms(log, first=3, last=99):
    """Milliseconds a frame was up for, from how many refreshes each was held (whole-number fps is too coarse)."""
    n = up = 0
    for t, held in re.findall(r'\[native\] t=(\d+) fps \d+ held ([\dx ]+?) gpu', log):
        if first <= int(t) <= last:
            for k, c in re.findall(r'(\d+)x(\d+)', held): n += int(c); up += int(k) * int(c)
    return up / n * 1000 / 60 if n else float('nan')

def report(out, names):
    logs = {n: open(f'{out}/{n}.log', errors='replace').read() for n in names if os.path.exists(f'{out}/{n}.log')}
    was = [frame_ms(logs[n]) for n in ('part-was', 'part-was-again') if n in logs]
    for n, log in logs.items():
        size = sorted(set(re.findall(r'drawable (\d+x\d+)', log)))
        compiled = re.findall(r'compiled: (\d+)', log)
        line = f'{n:16}{frame_ms(log):6.1f} ms'
        if n.startswith('part-') and was: line += f'  {frame_ms(log) - sum(was) / len(was):+5.1f}'
        lag = [float(x) for x in re.findall(r'\[pace\] lag med ([\d.]+)', log)][3:]
        if lag: line += f'  lag {sorted(lag)[len(lag) // 2]:.0f} ms'
        print(line, ' '.join(size), f'compiled {compiled[0] if compiled else "?"}')
        if n.startswith('sun'):
            # The GPU's time each second, with what happened in it: a step at the same second in both runs is the
            # clock's, one that comes only with the roadworks is theirs.
            for l in log.splitlines():
                g = re.search(r'\[native\] t=(\d+) .*gpu med ([\d.]+)', l)
                if g: print(f'  {g[1]}:{g[2]}', end='')
                elif 'roadworks placed' in l: print('  [roadworks]', end='')
                elif 'trimmed lists ready' in l: print('  [lists ready]', end='')
                elif re.search(r'\[native\] thermal', l): print('  [' + l.split('] ')[-1] + ']', end='')
            print()

out = sys.argv[1]
if sys.argv[2:3] == ['report']: report(out, sys.argv[3:] or RAIN); sys.exit()
for name in SHORT if sys.argv[2:] == ['short'] else RAIN if sys.argv[2:] == ['rain'] else VERIFY if sys.argv[2:] == ['verify'] else sys.argv[2:] or list(RUNS):
    secs, extra = RUNS[name]
    t = time.time()
    args = ['-gamecenter', '0', '-simTaxi.muted', '1', '-play', 'arcade', '-tutorial', '0', '-vignette', '0', '-seed', '296',
            '-run', '296', '-duration', str(secs), '-tag', name] + ([] if name.startswith(PARKED) else PAD) + extra
    with open(f'{out}/{name}.log', 'w') as f:
        try:
            r = subprocess.run(['xcrun', 'devicectl', 'device', 'process', 'launch', '--console', '--terminate-existing',
                                '--device', TV, '--', B] + args, stdout=f, stderr=subprocess.STDOUT, timeout=secs + 200)  # a set of -rain parts never run before compiles first
            code = r.returncode
        except subprocess.TimeoutExpired: code = 'timed out'
    log = open(f'{out}/{name}.log', errors='replace').read()
    print(f'{name}: exit {code}, {time.time() - t:.0f} s;', (re.findall(r'SUMMARY.*', log) or ['no SUMMARY: ' + log[-400:]])[0], flush=True)
    if 'SUMMARY' not in log: sys.exit(1)
if sys.argv[2:] in (['rain'], ['verify']): report(out, RAIN if sys.argv[2] == 'rain' else VERIFY)
