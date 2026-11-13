// Roblox CFrame as 12 numbers in Roblox order: x, y, z, R00, R01, R02, R10, R11, R12, R20, R21, R22.
// R is the rotation matrix by rows; a point p maps to R * p + (x, y, z). Columns of R are the right, up and back
// vectors (LookVector = -column 2). Pure functions, no allocation beyond the result.

import type { CFrame, Vec3 } from '@sancho/schema/geometry';

export type { CFrame, Vec3 };

export const IDENTITY: CFrame = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export function cf(x: number, y: number, z: number, r?: readonly number[]): CFrame {
  const m = r ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [x, y, z, m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]];
}

export function mul(a: CFrame, b: CFrame): CFrame {
  const [ax, ay, az, a0, a1, a2, a3, a4, a5, a6, a7, a8] = a;
  const [bx, by, bz, b0, b1, b2, b3, b4, b5, b6, b7, b8] = b;
  return [
    a0 * bx + a1 * by + a2 * bz + ax,
    a3 * bx + a4 * by + a5 * bz + ay,
    a6 * bx + a7 * by + a8 * bz + az,
    a0 * b0 + a1 * b3 + a2 * b6, a0 * b1 + a1 * b4 + a2 * b7, a0 * b2 + a1 * b5 + a2 * b8,
    a3 * b0 + a4 * b3 + a5 * b6, a3 * b1 + a4 * b4 + a5 * b7, a3 * b2 + a4 * b5 + a5 * b8,
    a6 * b0 + a7 * b3 + a8 * b6, a6 * b1 + a7 * b4 + a8 * b7, a6 * b2 + a7 * b5 + a8 * b8,
  ];
}

export function inv(a: CFrame): CFrame {
  const [x, y, z, r0, r1, r2, r3, r4, r5, r6, r7, r8] = a;
  return [
    -(r0 * x + r3 * y + r6 * z), -(r1 * x + r4 * y + r7 * z), -(r2 * x + r5 * y + r8 * z),
    r0, r3, r6, r1, r4, r7, r2, r5, r8,
  ];
}

export function point(a: CFrame, p: Vec3): Vec3 {
  return [
    a[3] * p[0] + a[4] * p[1] + a[5] * p[2] + a[0],
    a[6] * p[0] + a[7] * p[1] + a[8] * p[2] + a[1],
    a[9] * p[0] + a[10] * p[1] + a[11] * p[2] + a[2],
  ];
}

export function vector(a: CFrame, v: Vec3): Vec3 {
  return [
    a[3] * v[0] + a[4] * v[1] + a[5] * v[2],
    a[6] * v[0] + a[7] * v[1] + a[8] * v[2],
    a[9] * v[0] + a[10] * v[1] + a[11] * v[2],
  ];
}

export const position = (a: CFrame): Vec3 => [a[0], a[1], a[2]];
export const rightVector = (a: CFrame): Vec3 => [a[3], a[6], a[9]];
export const upVector = (a: CFrame): Vec3 => [a[4], a[7], a[10]];
export const lookVector = (a: CFrame): Vec3 => [-a[5], -a[8], -a[11]];

/** Column-major 4x4 (three.js Matrix4.fromArray order) with an optional non-uniform scale applied first. */
export function toMatrix(a: CFrame, sx = 1, sy = 1, sz = 1, out: number[] | Float32Array = new Array(16)): number[] | Float32Array {
  out[0] = a[3] * sx; out[1] = a[6] * sx; out[2] = a[9] * sx; out[3] = 0;
  out[4] = a[4] * sy; out[5] = a[7] * sy; out[6] = a[10] * sy; out[7] = 0;
  out[8] = a[5] * sz; out[9] = a[8] * sz; out[10] = a[11] * sz; out[11] = 0;
  out[12] = a[0]; out[13] = a[1]; out[14] = a[2]; out[15] = 1;
  return out;
}

/** Rotation about X, Y, Z (radians), applied as Roblox CFrame.Angles(rx, ry, rz) = Rx * Ry * Rz. */
export function angles(rx: number, ry: number, rz: number): CFrame {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
  const X: CFrame = [0, 0, 0, 1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const Y: CFrame = [0, 0, 0, cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const Z: CFrame = [0, 0, 0, cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul(mul(X, Y), Z);
}

/** Unit quaternion [x, y, z, w] of the rotation part. */
export function toQuat(a: CFrame): [number, number, number, number] {
  const m00 = a[3], m01 = a[4], m02 = a[5], m10 = a[6], m11 = a[7], m12 = a[8], m20 = a[9], m21 = a[10], m22 = a[11];
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1); w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22); w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22); w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11); w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const n = Math.hypot(x, y, z, w) || 1;
  return [x / n, y / n, z / n, w / n];
}

export function fromQuat(px: number, py: number, pz: number, q: readonly number[]): CFrame {
  const [x, y, z, w] = q;
  return [px, py, pz,
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}

/** Largest absolute component difference: for tests and change detection. */
export function maxDiff(a: CFrame, b: CFrame): number {
  let d = 0;
  for (let i = 0; i < 12; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
}

/** Re-orthonormalise a rotation that came through float32 (Studio dumps) so instancing does not shear. */
export function orthonormalize(a: CFrame): CFrame {
  return fromQuat(a[0], a[1], a[2], toQuat(a));
}
