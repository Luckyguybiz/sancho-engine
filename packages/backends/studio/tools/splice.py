#!/usr/bin/env python3
"""Splice re-recorded frames into a picture frame for frame (requirement 6.1, repair of lost frames).

  python3 splice.py PICTURE.mp4 REPAIR.mp4 MAP.json OUT.mp4 [--crf 17]

MAP.json: {"frames": [clip frame of every REPAIR frame, increasing], "use": [indices into frames that are real pictures]}.
Both videos are decoded one picture per frame (passthrough) and streamed: frame f of the output is the REPAIR frame mapped
to f when that one is real, else the PICTURE frame. Same encoder settings as studio_rec (x264, crf 17, faststart).
"""
import json, subprocess, sys

a = sys.argv[1:]
pic, rep, mp, out = a[0], a[1], a[2], a[3]
crf = int(a[a.index('--crf') + 1]) if '--crf' in a else 17
m = json.load(open(mp))
frames, use = m['frames'], set(m.get('use', range(len(m['frames']))))


def probe(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate',
                        '-of', 'csv=p=0', path], capture_output=True, text=True, check=True).stdout.strip().split(',')
    num, den = r[2].split('/')
    return int(r[0]), int(r[1]), round(int(num) / int(den))


W, H, fps = probe(pic)
size = W * H * 3 // 2
dec = lambda p: subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-i', p, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'],
                                 stdout=subprocess.PIPE)
dp, dr = dec(pic), dec(rep)
enc = subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
                        '-c:v', 'libx264', '-crf', str(crf), '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
                       stdin=subprocess.PIPE)
j, n, replaced = 0, 0, []
rbuf = None
while True:
    buf = dp.stdout.read(size)
    if len(buf) < size:
        break
    while j < len(frames) and frames[j] < n:  # skip repair frames behind (never happens with an increasing map)
        dr.stdout.read(size); j += 1
    if j < len(frames) and frames[j] == n:
        rbuf = dr.stdout.read(size)
        if len(rbuf) == size and j in use:
            buf = rbuf; replaced.append(n)
        j += 1
    enc.stdin.write(buf)
    n += 1
enc.stdin.close(); enc.wait()
for d in (dp, dr):
    d.stdout.close(); d.wait()
print(json.dumps({'frames': n, 'replaced': replaced}))
sys.exit(0 if enc.returncode == 0 else 1)
