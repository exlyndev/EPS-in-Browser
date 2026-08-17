// A tiny Canvas-2D mock that records drawing calls, so the interpreter can be
// tested in Node without a real rendering backend.

export function createMockCanvas(w, h) {
  const ctx = new MockCtx();
  return {
    width: w,
    height: h,
    _ctx: ctx,
    getContext() { return ctx; },
  };
}

class MockCtx {
  constructor() {
    this.ops = [];
    this.path = [];
    this.fillStyle = '#000';
    this.strokeStyle = '#000';
    this.lineWidth = 1;
    this.lineCap = 'butt';
    this.lineJoin = 'miter';
    this.miterLimit = 10;
    this.font = '';
    this.textBaseline = 'alphabetic';
    this.imageSmoothingEnabled = true;
    this.lineDashOffset = 0;
    this._dash = [];
    this._transform = [1, 0, 0, 1, 0, 0];
    this._stack = [];
  }
  save() { this._stack.push([...this._transform]); this.ops.push(['save']); }
  restore() { if (this._stack.length) this._transform = this._stack.pop(); this.ops.push(['restore']); }
  setTransform(a, b, c, d, e, f) { this._transform = [a, b, c, d, e, f]; }
  beginPath() { this.path = []; this.ops.push(['beginPath']); }
  moveTo(x, y) { this.path.push(['m', x, y]); }
  lineTo(x, y) { this.path.push(['l', x, y]); }
  bezierCurveTo(a, b, c, d, e, f) { this.path.push(['c', a, b, c, d, e, f]); }
  closePath() { this.path.push(['h']); }
  fill(rule) { this.ops.push(['fill', this.fillStyle, rule || 'nonzero', this.path.slice()]); }
  stroke() { this.ops.push(['stroke', this.strokeStyle, this.lineWidth, this.path.slice()]); }
  clip(rule) { this.ops.push(['clip', rule || 'nonzero']); }
  fillRect(x, y, w, h) { this.ops.push(['fillRect', this.fillStyle, x, y, w, h]); }
  setLineDash(d) { this._dash = d; }
  fillText(t, x, y) { this.ops.push(['fillText', t, this.fillStyle, this.font]); }
  measureText(t) { return { width: t.length * 6 }; }
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  putImageData() { this.ops.push(['putImageData']); }
  getImageData(x, y, w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  drawImage() { this.ops.push(['drawImage']); }

  // helpers for assertions
  count(kind) { return this.ops.filter((o) => o[0] === kind).length; }
  first(kind) { return this.ops.find((o) => o[0] === kind); }
}
