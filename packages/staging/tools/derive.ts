// The director's accepted shots in numbers relative to the hero (the source of the recipes' numbers, docs/adr/0012):
// eye and look in hero heights from the hero's feet, the side in degrees from the hero's face, the partners in the
// hero's frame. Reads the plan JSON only.  node packages/staging/tools/derive.ts <plan.json> [n-from n-to]
import fs from 'node:fs';
const [file, a = '1', b = '99'] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
const cast = plan.actors as Record<string, { scale?: number; variant_of?: string }>;
const rad = (d: number) => (d * Math.PI) / 180, deg = (r: number) => (r * 180) / Math.PI;
const f2 = (x: number) => (Math.round(x * 100) / 100).toString();
for (const s of plan.shots) {
  if (s.n < +a || s.n > +b) continue;
  const on = s.cam.on, A = s.actors[on];
  if (!A || !s.cam.eye) { console.log(`${s.n}${s.part ?? ''} нет героя или ручной камеры`); continue; }
  const grows = [A.grow ?? 1, ...(A.act ?? []).map((x: { grow?: number }) => x.grow ?? 0)];
  const k = (cast[on]?.scale ?? 1) * Math.max(...grows), H = 5 * k;
  const [px, pz, yaw, dy = 0] = A.place;
  const f = [-Math.sin(rad(yaw)), -Math.cos(rad(yaw))], r = [Math.cos(rad(yaw)), -Math.sin(rad(yaw))];
  const rel = (p: number[]) => { const vx = p[0] - px, vz = p[2] - pz; return { fw: (vx * f[0] + vz * f[1]) / H, rt: (vx * r[0] + vz * r[1]) / H, up: (p[1] - dy) / H }; };
  const e = rel(s.cam.eye), l = rel(s.cam.look);
  const az = deg(Math.atan2(e.rt, e.fw)), dist = Math.hypot(e.fw, e.rt);
  const others = Object.entries(s.actors).filter(([n]) => n !== on).map(([n, x]: [string, any]) => { const q = rel([x.place[0], x.place[3] ?? 0, x.place[1]]); return `${n}(${f2((cast[n]?.scale ?? 1) * (x.grow ?? 1))}x)@fw${f2(q.fw)} rt${f2(q.rt)} up${f2(q.up)} yaw${Math.round(((x.place[2] - yaw + 540) % 360) - 180)}`; });
  console.log(`${s.n}${s.part ?? ''} ${on} k=${f2(k)} | eye d=${f2(dist)} up=${f2(e.up)} az=${Math.round(az)} | look fw=${f2(l.fw)} rt=${f2(l.rt)} up=${f2(l.up)} | fov ${s.cam.fov} | ${s.pace ?? ''} ${s.establish ? 'EST ' : ''}${s.keep_frame ? 'KEEP ' : ''}| ${others.join(' ')} | ${s._note ?? ''}`);
}
