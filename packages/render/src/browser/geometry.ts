// Unit geometries of Roblox part shapes (size 1 x 1 x 1, centred; instances scale them by Part.Size) and the R6 limb box
// with classic clothing template UVs (585 x 559 layout).

import * as THREE from 'three/webgpu';
import type { R6Part } from '@sancho/assets/contract';

export function box(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(1, 1, 1);
}

/** WedgePart: full bottom and back (+Z) faces, slope from the top back edge down to the bottom front edge. */
export function wedge(): THREE.BufferGeometry {
  const v = (x: number, y: number, z: number) => [x - 0.5, y - 0.5, z - 0.5];
  // corners: bottom front L/R, bottom back L/R, top back L/R
  const bfl = v(0, 0, 0), bfr = v(1, 0, 0), bbl = v(0, 0, 1), bbr = v(1, 0, 1), tbl = v(0, 1, 1), tbr = v(1, 1, 1);
  return flat([
    [bfl, bfr, bbr], [bfl, bbr, bbl],           // bottom (normal -Y)
    [bbl, bbr, tbr], [bbl, tbr, tbl],           // back (+Z)
    [bfl, tbl, tbr], [bfl, tbr, bfr],           // slope
    [bfl, bbl, tbl],                            // left side (-X)
    [bfr, tbr, bbr],                            // right side (+X)
  ]);
}

/** CornerWedgePart: square bottom, peak above the right front corner. */
export function cornerWedge(): THREE.BufferGeometry {
  const v = (x: number, y: number, z: number) => [x - 0.5, y - 0.5, z - 0.5];
  const bfl = v(0, 0, 0), bfr = v(1, 0, 0), bbl = v(0, 0, 1), bbr = v(1, 0, 1), top = v(1, 1, 0);
  return flat([
    [bfl, bfr, bbr], [bfl, bbr, bbl],
    [bfl, top, bfr],    // front
    [bfr, top, bbr],    // right
    [bbl, bbr, top],    // back slope
    [bfl, bbl, top],    // left slope
  ]);
}

function flat(tris: number[][][]): THREE.BufferGeometry {
  // make sure every triangle faces outward (away from the centre), then build flat normals
  const pos: number[] = [];
  for (const [a, b, c] of tris) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const ctr = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const out = n[0] * ctr[0] + n[1] * ctr[1] + n[2] * ctr[2] >= 0;
    pos.push(...a, ...(out ? b : c), ...(out ? c : b));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const uv = new Float32Array((pos.length / 3) * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** Part with Shape = Cylinder: axis along X, diameter from Y and Z. */
export function cylinderX(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 32, 1);
  g.rotateZ(Math.PI / 2);
  return g;
}

/** CylinderMesh inside a block part: axis along Y. */
export function cylinderY(): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(0.5, 0.5, 1, 32, 1);
}

export function ball(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(0.5, 32, 16);
}

/** Classic Roblox head (SpecialMesh MeshType Head): a barrel with rounded top and bottom, unit size. */
export function head(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const n = 24, p = 3.2;
  for (let i = 0; i <= n; i++) {
    const y = -0.5 + i / n;
    const t = Math.abs(y / 0.5);
    const r = 0.5 * Math.pow(Math.max(0, 1 - Math.pow(t, p)), 1 / p);
    pts.push(new THREE.Vector2(Math.max(r, 1e-4), y));
  }
  const g = new THREE.LatheGeometry(pts, 40);
  g.computeVertexNormals();
  // planar face UVs from the front (-Z): u to the viewer's right (-X), v up
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, 0.5 - pos.getX(i), 0.5 + pos.getY(i));
  return g;
}

export function truss(): THREE.BufferGeometry {
  // drawn as four corner rails and cross bars would be heavy for instancing; a slim box keeps the silhouette
  return new THREE.BoxGeometry(1, 1, 1);
}

// ---------------------------------------------------------------- R6 limbs with clothing UVs

export const TEMPLATE_W = 585, TEMPLATE_H = 559;
type Rect = readonly [number, number, number, number];
type FaceRects = Record<'Front' | 'Back' | 'Left' | 'Right' | 'Top' | 'Bottom', Rect>;

const TORSO: FaceRects = {
  Front: [231, 74, 128, 128], Back: [427, 74, 128, 128], Right: [165, 74, 64, 128], Left: [361, 74, 64, 128],
  Top: [231, 8, 128, 64], Bottom: [231, 204, 128, 64],
};
const RIGHT_LIMB: FaceRects = {
  Front: [217, 355, 64, 128], Right: [151, 355, 64, 128], Back: [85, 355, 64, 128], Left: [19, 355, 64, 128],
  Top: [217, 289, 64, 64], Bottom: [217, 485, 64, 64],
};
const LEFT_LIMB: FaceRects = {
  Front: [308, 355, 64, 128], Left: [374, 355, 64, 128], Back: [440, 355, 64, 128], Right: [506, 355, 64, 128],
  Top: [308, 289, 64, 64], Bottom: [308, 485, 64, 64],
};

export function templateRects(part: R6Part): FaceRects | null {
  if (part === 'Torso') return TORSO;
  if (part === 'Right Arm' || part === 'Right Leg') return RIGHT_LIMB;
  if (part === 'Left Arm' || part === 'Left Leg') return LEFT_LIMB;
  return null;
}

/** Unit box whose UVs point into the clothing template; u to the viewer's right on every face, v up. */
export function limb(part: R6Part): THREE.BufferGeometry {
  const rects = templateRects(part)!;
  const g = new THREE.BoxGeometry(1, 1, 1);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  const inset = 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    let face: keyof FaceRects, u: number, v: number;
    if (nz < -0.5) { face = 'Front'; u = 0.5 - x; v = 0.5 + y; }
    else if (nz > 0.5) { face = 'Back'; u = 0.5 + x; v = 0.5 + y; }
    else if (nx > 0.5) { face = 'Right'; u = 0.5 - z; v = 0.5 + y; }
    else if (nx < -0.5) { face = 'Left'; u = 0.5 + z; v = 0.5 + y; }
    else if (ny > 0.5) { face = 'Top'; u = 0.5 - x; v = 0.5 + z; }
    else { face = 'Bottom'; u = 0.5 - x; v = 0.5 - z; }
    const [rx, ry, rw, rh] = rects[face];
    const px = rx + inset + u * (rw - 2 * inset);
    const py = ry + inset + (1 - v) * (rh - 2 * inset);
    uv.setXY(i, px / TEMPLATE_W, 1 - py / TEMPLATE_H);
  }
  return g;
}
