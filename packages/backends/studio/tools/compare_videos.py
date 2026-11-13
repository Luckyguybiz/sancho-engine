#!/usr/bin/env python3
"""Frame by frame comparison of two recordings of the same clip (old engine path vs baked frames of the new core):
frame counts, SSIM per frame (ffmpeg, luma and all channels), the worst frames, a JSON report and a side by side of the worst.
  compare_videos.py OLD.mp4 NEW.mp4 OUTDIR
"""
import json, re, subprocess, sys
from pathlib import Path


def frames(p):
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', str(p)],
                       capture_output=True, text=True)
    return int(r.stdout.strip() or 0)


def main():
    a, b, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    log = out / 'ssim.log'
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-i', str(a), '-i', str(b), '-lavfi',
                    f'[0:v]format=yuv444p[x];[1:v]format=yuv444p[y];[x][y]ssim=stats_file={log}', '-f', 'null', '-'], check=True)
    rows = []
    for line in log.read_text().splitlines():
        n = re.search(r'n:(\d+)', line)
        y = re.search(r'Y:([\d.]+)', line)
        al = re.search(r'All:([\d.]+)', line)
        if n and y and al:
            rows.append((int(n.group(1)) - 1, float(y.group(1)), float(al.group(1))))
    fa, fb = frames(a), frames(b)
    ys = [r[1] for r in rows]
    worst = sorted(rows, key=lambda r: r[1])[:8]
    rep = {'old': str(a), 'new': str(b), 'frames_old': fa, 'frames_new': fb, 'compared': len(rows),
           'ssim_y_mean': round(sum(ys) / len(ys), 5) if ys else None, 'ssim_y_min': round(min(ys), 5) if ys else None,
           'ssim_all_mean': round(sum(r[2] for r in rows) / len(rows), 5) if rows else None,
           'frames_below_0_95': sum(1 for v in ys if v < 0.95), 'frames_below_0_99': sum(1 for v in ys if v < 0.99),
           'worst': [{'frame': r[0], 't': round(r[0] / 30, 3), 'ssim_y': r[1]} for r in worst]}
    (out / 'compare.json').write_text(json.dumps(rep, indent=1))
    # side by side of the three worst frames: old left, new right
    sel = '+'.join(f'eq(n\\,{r[0]})' for r in worst[:3])
    if sel:
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(a), '-i', str(b), '-filter_complex',
                        f"[0:v]select='{sel}',scale=360:-2[x];[1:v]select='{sel}',scale=360:-2[y];[x][y]hstack,tile=1x3", '-frames:v', '1', str(out / 'worst-side-by-side.png')], check=True)
    print(json.dumps(rep, indent=1))


if __name__ == '__main__':
    main()
