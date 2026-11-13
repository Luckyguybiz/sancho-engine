// CFrame and vector math with Roblox semantics (same layout as @sancho/schema CFrame). Pure functions.
import type { CFrame, Vec3 } from '@sancho/schema';

export const IDENTITY: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
export const v3 = (x: number, y: number, z: number): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
export const UP: Vec3 = [0, 1, 0];

export function cf(x: number, y: number, z: number): CFrame { return [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1]; }
export const at = (p: Vec3): CFrame => cf(p[0], p[1], p[2]);

export function mul(a: CFrame, b: CFrame): CFrame {
  const [ax, ay, az, a0, a1, a2, a3, a4, a5, a6, a7, a8] = a;
  const [bx, by, bz, b0, b1, b2, b3, b4, b5, b6, b7, b8] = b;
  return [
    a0 * bx + a1 * by + a2 * bz + ax, a3 * bx + a4 * by + a5 * bz + ay, a6 * bx + a7 * by + a8 * bz + az,
    a0 * b0 + a1 * b3 + a2 * b6, a0 * b1 + a1 * b4 + a2 * b7, a0 * b2 + a1 * b5 + a2 * b8,
    a3 * b0 + a4 * b3 + a5 * b6, a3 * b1 + a4 * b4 + a5 * b7, a3 * b2 + a4 * b5 + a5 * b8,
    a6 * b0 + a7 * b3 + a8 * b6, a6 * b1 + a7 * b4 + a8 * b7, a6 * b2 + a7 * b5 + a8 * b8,
  ];
}
export const chain = (...xs: CFrame[]): CFrame => xs.reduce((p, x) => mul(p, x), IDENTITY);

export function inv(a: CFrame): CFrame {
  const [x, y, z, r0, r1, r2, r3, r4, r5, r6, r7, r8] = a;
  return [-(r0 * x + r3 * y + r6 * z), -(r1 * x + r4 * y + r7 * z), -(r2 * x + r5 * y + r8 * z), r0, r3, r6, r1, r4, r7, r2, r5, r8];
}
export function point(a: CFrame, p: Vec3): Vec3 {
  return [a[3] * p[0] + a[4] * p[1] + a[5] * p[2] + a[0], a[6] * p[0] + a[7] * p[1] + a[8] * p[2] + a[1], a[9] * p[0] + a[10] * p[1] + a[11] * p[2] + a[2]];
}
export function vector(a: CFrame, v: Vec3): Vec3 {
  return [a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2], a[9] * v[0] + a[10] * v[1] + a[11] * v[2]];
}
export const position = (a: CFrame): Vec3 => [a[0], a[1], a[2]];
export const rotation = (a: CFrame): CFrame => [0, 0, 0, a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11]];
export const lookVector = (a: CFrame): Vec3 => [-a[5], -a[8], -a[11]];

/** CFrame.Angles(rx, ry, rz) = Rx * Ry * Rz, radians */
export function angles(rx: number, ry: number, rz: number): CFrame {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  return chain([0, 0, 0, 1, 0, 0, 0, cx, -sx, 0, sx, cx], [0, 0, 0, cy, 0, sy, 0, 1, 0, -sy, 0, cy], [0, 0, 0, cz, -sz, 0, sz, cz, 0, 0, 0, 1]);
}
export const rad = (d: number) => (d * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;

/** CFrame.lookAt(eye, target) with world up (Roblox: right = look x up, up = right x look) */
export function lookAt(eye: Vec3, target: Vec3, up: Vec3 = UP): CFrame {
  const f = unit(sub(target, eye));
  let r = cross(f, up);
  if (len(r) < 1e-9) r = cross(f, [0, 0, f[1] > 0 ? 1 : -1]);
  r = unit(r);
  const u = cross(r, f);
  return [eye[0], eye[1], eye[2], r[0], u[0], -f[0], r[1], u[1], -f[1], r[2], u[2], -f[2]];
}

/** CFrame.fromAxisAngle(axis, angle) */
export function fromAxisAngle(axis: Vec3, a: number): CFrame {
  const [x, y, z] = unit(axis);
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [0, 0, 0, t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
