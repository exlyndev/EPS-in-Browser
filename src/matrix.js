// 2x3 affine matrices in PostScript order: [a b c d tx ty]
// Represents the transform:  x' = a*x + c*y + tx ;  y' = b*x + d*y + ty

export function identity() {
  return [1, 0, 0, 1, 0, 0];
}

export function clone(m) {
  return [m[0], m[1], m[2], m[3], m[4], m[5]];
}

// Returns m1 applied AFTER m2 (i.e. transform a point by m2 first, then m1).
// In PostScript terms `concat` does new_CTM = matrix * CTM, meaning the new
// matrix maps user space -> old-user space, so mul(ctm, matrix) is used there.
export function mul(m1, m2) {
  // m1 ∘ m2
  const a = m1[0] * m2[0] + m1[2] * m2[1];
  const b = m1[1] * m2[0] + m1[3] * m2[1];
  const c = m1[0] * m2[2] + m1[2] * m2[3];
  const d = m1[1] * m2[2] + m1[3] * m2[3];
  const tx = m1[0] * m2[4] + m1[2] * m2[5] + m1[4];
  const ty = m1[1] * m2[4] + m1[3] * m2[5] + m1[5];
  return [a, b, c, d, tx, ty];
}

export function applyToPoint(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

// Apply only the linear part (for distances / deltas — ignores translation).
export function applyToVector(m, x, y) {
  return [m[0] * x + m[2] * y, m[1] * x + m[3] * y];
}

export function translate(m, tx, ty) {
  return mul(m, [1, 0, 0, 1, tx, ty]);
}

export function scale(m, sx, sy) {
  return mul(m, [sx, 0, 0, sy, 0, 0]);
}

export function rotate(m, deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return mul(m, [c, s, -s, c, 0, 0]);
}

export function determinant(m) {
  return m[0] * m[3] - m[1] * m[2];
}

// Average scale factor of a matrix — used to map PostScript line widths
// (defined in user space) into device pixels.
export function scaleFactor(m) {
  return Math.sqrt(Math.abs(determinant(m)));
}

export function invert(m) {
  const det = determinant(m);
  if (Math.abs(det) < 1e-12) return null;
  const id = 1 / det;
  const a = m[3] * id;
  const b = -m[1] * id;
  const c = -m[2] * id;
  const d = m[0] * id;
  const tx = -(a * m[4] + c * m[5]);
  const ty = -(b * m[4] + d * m[5]);
  return [a, b, c, d, tx, ty];
}
