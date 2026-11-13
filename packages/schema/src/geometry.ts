// Roblox CFrame as 12 numbers in Roblox order: x, y, z, R00, R01, R02, R10, R11, R12, R20, R21, R22 (rotation by rows).
// A point p maps to R * p + (x, y, z); columns of R are right, up and back (LookVector = -column 2).
export type CFrame = readonly [number, number, number, number, number, number, number, number, number, number, number, number];
export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];
/** 0..255 sRGB, like Color3uint8 */
export type RGB = readonly [number, number, number];
