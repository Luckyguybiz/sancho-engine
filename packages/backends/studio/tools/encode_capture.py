#!/usr/bin/env python3
"""Encode a studio-rec capture again without Studio: CAPTURE.mov holds one picture per clip frame in the order of
CAPTURE.json "arrival" ([clip frame, seconds]), decoded one to one (passthrough: a constant rate would insert its own
repeats at the gaps and shift every later frame); a frame the capture lost (a gap) repeats the frame before it, so the
picture keeps every frame at its time. Same filters as studio_rec (portrait turn, 9:16 crop, 1080x1920, x264 crf 17).

  python3 encode_capture.py CAPTURE.mov CAPTURE.json OUT.mp4 [--frames 2100] [--fps 30] [--crf 17]
"""
import json, subprocess, sys

a = sys.argv[1:]
mov, meta, out = a[0], a[1], a[2]
opt = lambda k, d: type(d)(a[a.index(k) + 1]) if k in a else d
m = json.load(open(meta))
N, fps, crf = opt('--frames', int(m.get('frames_expected', 0))), opt('--fps', 30), opt('--crf', 17)
order = [f for f, _ in m['arrival']]
W, H = 1080, 1920
size = W * H * 3 // 2
dec = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-i', mov, '-fps_mode', 'passthrough', '-vf', 'transpose=2,crop=ih*9/16:ih,scale=1080:1920:flags=lanczos,format=yuv420p',
                        '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], stdout=subprocess.PIPE)
enc = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
                        '-c:v', 'libx264', '-crf', str(crf), '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], stdin=subprocess.PIPE)
want, last, filled, got = 0, None, [], 0
for f in order:
    buf = dec.stdout.read(size)
    if len(buf) < size:
        break
    got += 1
    while want < f:          # frames the capture lost before this one
        enc.stdin.write(last if last is not None else buf); filled.append(want); want += 1
    if f == want:
        enc.stdin.write(buf); want += 1
    last = buf
while want < N and last is not None:
    enc.stdin.write(last); filled.append(want); want += 1
enc.stdin.close(); enc.wait(); dec.stdout.close(); dec.wait()
print(json.dumps({'pictures': got, 'frames': want, 'filled': filled, 'out': out}))
sys.exit(0 if enc.returncode == 0 and want == N else 1)
