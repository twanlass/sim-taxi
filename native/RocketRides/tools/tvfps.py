#!/usr/bin/env python3
"""The 2017 Apple TV's frame rate, before (-fps 60) and after (the even 30), then GPU time per pass.
   tools/tvfps.py <out dir> [run ...]      runs: compile, sun-30, sun-60, city-30, ... pass-sun, pass-rain
Launches the installed development app (never the store's id) on "Living Room", muted; each run quits by
itself (-duration). docs/native.md, "Even frames". Eight 35 s runs and two of 30 s: about 8 minutes.
   tools/tvfps.py <out dir> short          rain and storm falling on screen, with and without each cut,
and downtown sun as the check: about 7 minutes."""
import re, subprocess, sys, time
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
# The rain's cuts. The squall takes 50 s to reach this spot, so the game is stepped there first, and the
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
PARKED = ('wet', 'hit', 'dry', 'pass-hit')

out = sys.argv[1]
for name in SHORT if sys.argv[2:] == ['short'] else sys.argv[2:] or list(RUNS):
    secs, extra = RUNS[name]
    t = time.time()
    args = ['-gamecenter', '0', '-simTaxi.muted', '1', '-play', 'arcade', '-tutorial', '0', '-vignette', '0', '-seed', '296',
            '-run', '1', '-duration', str(secs), '-tag', name] + ([] if name.startswith(PARKED) else PAD) + extra
    with open(f'{out}/{name}.log', 'w') as f:
        try:
            r = subprocess.run(['xcrun', 'devicectl', 'device', 'process', 'launch', '--console', '--terminate-existing',
                                '--device', TV, '--', B] + args, stdout=f, stderr=subprocess.STDOUT, timeout=300 if name == 'compile' else secs + 60)
            code = r.returncode
        except subprocess.TimeoutExpired: code = 'timed out'
    log = open(f'{out}/{name}.log', errors='replace').read()
    print(f'{name}: exit {code}, {time.time() - t:.0f} s;', (re.findall(r'SUMMARY.*', log) or ['no SUMMARY: ' + log[-400:]])[0], flush=True)
    if 'SUMMARY' not in log: sys.exit(1)
