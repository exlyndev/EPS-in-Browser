// A pragmatic PostScript interpreter that renders the PostScript imaging model
// onto a Canvas-2D-compatible context. It implements a large, useful subset —
// enough for a great many real vector EPS files — but it is deliberately NOT a
// complete PostScript system (no full Type1/CFF font programs, no patterns,
// no shading dictionaries). Unknown operators are skipped with a warning so a
// single unsupported construct never aborts the whole render.

import { Scanner } from './scanner.js';
import * as M from './matrix.js';

const MARK = { type: 'mark' };
const NULL = { type: 'null' };

// ---- value helpers ---------------------------------------------------------

function isNum(v) {
  return typeof v === 'number';
}
function mkStr(s) {
  return { type: 'str', value: s };
}
function mkName(n) {
  return { type: 'name', name: n };
}
function mkArray(a) {
  return { type: 'array', value: a };
}
function mkDict(m) {
  return { type: 'dict', map: m || new Map() };
}

// ---------------------------------------------------------------------------

export class Interpreter {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this.options = options;
    this.warnings = [];

    // stacks
    this.ostack = []; // operand stack
    this.estack = []; // marks for loop control (exit)

    // graphics state
    this.gsStack = [];
    this.gs = this._initialGState();

    // whether any mark was actually placed on the page (used for auto-fallback)
    this.painted = false;

    // current path (device-space drawing ops)
    this.path = [];
    this.curX = 0;
    this.curY = 0;
    this.startX = 0;
    this.startY = 0;
    this.hasCurrent = false;

    // device transform: user default space -> canvas pixels
    this.base = options.base || M.identity();

    // dictionaries
    this.systemdict = new Map();
    this.userdict = new Map();
    this.dictStack = [this.systemdict, this.userdict];

    // limits (guard against pathological / infinite loops)
    this.opBudget = options.opBudget || 40_000_000;
    this.opCount = 0;

    this._installOperators();
  }

  _initialGState() {
    return {
      ctm: M.identity(),
      color: [0, 0, 0],
      lineWidth: 1,
      lineCap: 0,
      lineJoin: 0,
      miterLimit: 10,
      dash: { array: [], phase: 0 },
      font: null,
    };
  }

  warn(msg) {
    if (this.warnings.length < 500) this.warnings.push(msg);
  }

  // ---- operand stack helpers ----------------------------------------------

  push(v) {
    this.ostack.push(v);
  }
  pop() {
    if (this.ostack.length === 0) throw new PSError('stackunderflow');
    return this.ostack.pop();
  }
  popNum() {
    const v = this.pop();
    if (!isNum(v)) throw new PSError('typecheck (number expected)');
    return v;
  }
  popInt() {
    return Math.trunc(this.popNum());
  }
  popBool() {
    const v = this.pop();
    if (typeof v !== 'boolean') throw new PSError('typecheck (bool expected)');
    return v;
  }
  popStr() {
    const v = this.pop();
    if (!v || v.type !== 'str') throw new PSError('typecheck (string expected)');
    return v;
  }
  popProcOrArray() {
    const v = this.pop();
    if (!v || (v.type !== 'proc' && v.type !== 'array'))
      throw new PSError('typecheck (proc/array expected)');
    return v;
  }
  peek(n = 0) {
    return this.ostack[this.ostack.length - 1 - n];
  }

  // ---- dictionary lookup ---------------------------------------------------

  lookup(name) {
    for (let i = this.dictStack.length - 1; i >= 0; i--) {
      const m = this.dictStack[i];
      // Guard against a malformed prolog pushing a non-dict onto the stack —
      // a single bad entry must never poison every subsequent name lookup.
      if (m && typeof m.has === 'function' && m.has(name)) return m.get(name);
    }
    return undefined;
  }

  define(name, value) {
    for (let i = this.dictStack.length - 1; i >= 0; i--) {
      const m = this.dictStack[i];
      if (m && typeof m.set === 'function') { m.set(name, value); return; }
    }
  }

  // ---- execution -----------------------------------------------------------

  run(source) {
    const scanner = new Scanner(source);
    this.scanner = scanner;
    while (true) {
      if (++this.opCount > this.opBudget) throw new PSError('op budget exceeded');
      const tok = scanner.nextToken();
      if (tok === null) break;
      try {
        this.execToken(tok);
      } catch (e) {
        if (e instanceof StopException) throw e;
        this.warn('error near top level: ' + (e.message || e));
        // continue — best effort
      }
    }
  }

  execToken(tok) {
    switch (tok.type) {
      case 'num':
        this.push(tok.value);
        return;
      case 'bool':
        this.push(tok.value);
        return;
      case 'str':
        this.push(mkStr(tok.value));
        return;
      case 'null':
        this.push(NULL);
        return;
      case 'lit':
        this.push(mkName(tok.name));
        return;
      case 'proc':
        // procedures are pushed as literals; executed only when invoked
        this.push({ type: 'proc', value: tok.value });
        return;
      case 'exec':
        this.execName(tok.name);
        return;
      default:
        return;
    }
  }

  execName(name) {
    const v = this.lookup(name);
    if (v === undefined) {
      // Unknown operator/name — skip but record it.
      this.warn('undefined: ' + name);
      return;
    }
    this.execValue(v);
  }

  execValue(v) {
    if (v && v.type === 'op') {
      if (++this.opCount > this.opBudget) throw new PSError('op budget exceeded');
      v.fn(this);
      return;
    }
    if (v && v.type === 'proc') {
      this.runProc(v);
      return;
    }
    // any other value pushes itself
    this.push(v);
  }

  runProc(proc) {
    const body = proc.value;
    for (let i = 0; i < body.length; i++) {
      if (++this.opCount > this.opBudget) throw new PSError('op budget exceeded');
      this.execToken(body[i]);
    }
  }

  // ---- geometry / path -----------------------------------------------------

  deviceMatrix() {
    return M.mul(this.base, this.gs.ctm);
  }

  toDevice(x, y) {
    return M.applyToPoint(this.deviceMatrix(), x, y);
  }

  moveto(x, y) {
    const [dx, dy] = this.toDevice(x, y);
    this.path.push({ op: 'm', x: dx, y: dy });
    this.curX = x;
    this.curY = y;
    this.startX = x;
    this.startY = y;
    this.hasCurrent = true;
  }
  lineto(x, y) {
    if (!this.hasCurrent) throw new PSError('nocurrentpoint');
    const [dx, dy] = this.toDevice(x, y);
    this.path.push({ op: 'l', x: dx, y: dy });
    this.curX = x;
    this.curY = y;
  }
  curveto(x1, y1, x2, y2, x3, y3) {
    if (!this.hasCurrent) throw new PSError('nocurrentpoint');
    const p1 = this.toDevice(x1, y1);
    const p2 = this.toDevice(x2, y2);
    const p3 = this.toDevice(x3, y3);
    this.path.push({
      op: 'c',
      x1: p1[0], y1: p1[1],
      x2: p2[0], y2: p2[1],
      x: p3[0], y: p3[1],
    });
    this.curX = x3;
    this.curY = y3;
  }
  closepath() {
    if (this.path.length) this.path.push({ op: 'h' });
    this.curX = this.startX;
    this.curY = this.startY;
  }

  arc(cx, cy, r, a1, a2, ccw) {
    // Sample in user space so non-uniform CTMs produce correct ellipses.
    let start = (a1 * Math.PI) / 180;
    let end = (a2 * Math.PI) / 180;
    if (!ccw) {
      // counterclockwise (increasing angle)
      while (end < start) end += 2 * Math.PI;
    } else {
      while (end > start) end -= 2 * Math.PI;
    }
    const sweep = Math.abs(end - start);
    const steps = Math.max(2, Math.ceil((sweep / (Math.PI / 2)) * 8));
    for (let i = 0; i <= steps; i++) {
      const t = start + ((end - start) * i) / steps;
      const px = cx + r * Math.cos(t);
      const py = cy + r * Math.sin(t);
      if (i === 0) {
        if (this.hasCurrent) this.lineto(px, py);
        else this.moveto(px, py);
      } else {
        this.lineto(px, py);
      }
    }
  }

  newpath() {
    this.path = [];
    this.hasCurrent = false;
  }

  _replayPath() {
    const ctx = this.ctx;
    ctx.beginPath();
    for (const seg of this.path) {
      switch (seg.op) {
        case 'm': ctx.moveTo(seg.x, seg.y); break;
        case 'l': ctx.lineTo(seg.x, seg.y); break;
        case 'c': ctx.bezierCurveTo(seg.x1, seg.y1, seg.x2, seg.y2, seg.x, seg.y); break;
        case 'h': ctx.closePath(); break;
      }
    }
  }

  _cssColor() {
    const [r, g, b] = this.gs.color;
    const to255 = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
    return `rgb(${to255(r)},${to255(g)},${to255(b)})`;
  }

  fill(evenOdd) {
    this.painted = true;
    this.ctx.fillStyle = this._cssColor();
    this._replayPath();
    if (evenOdd && this.ctx.fill.length >= 1) this.ctx.fill('evenodd');
    else this.ctx.fill();
    this.newpath();
  }

  stroke() {
    this.painted = true;
    const ctx = this.ctx;
    const sf = M.scaleFactor(this.deviceMatrix());
    let lw = this.gs.lineWidth * sf;
    if (lw <= 0) lw = 1; // PostScript 0-width => thinnest renderable line
    ctx.lineWidth = lw;
    ctx.strokeStyle = this._cssColor();
    ctx.lineCap = ['butt', 'round', 'square'][this.gs.lineCap] || 'butt';
    ctx.lineJoin = ['miter', 'round', 'bevel'][this.gs.lineJoin] || 'miter';
    ctx.miterLimit = this.gs.miterLimit;
    if (ctx.setLineDash) {
      ctx.setLineDash((this.gs.dash.array || []).map((d) => d * sf));
      ctx.lineDashOffset = (this.gs.dash.phase || 0) * sf;
    }
    this._replayPath();
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
    this.newpath();
  }

  clip(evenOdd) {
    this._replayPath();
    if (evenOdd && this.ctx.clip.length >= 1) this.ctx.clip('evenodd');
    else this.ctx.clip();
    // PostScript keeps the current path after clip; we keep it too.
  }

  gsave() {
    this.gsStack.push({
      ctm: M.clone(this.gs.ctm),
      color: this.gs.color.slice(),
      lineWidth: this.gs.lineWidth,
      lineCap: this.gs.lineCap,
      lineJoin: this.gs.lineJoin,
      miterLimit: this.gs.miterLimit,
      dash: { array: this.gs.dash.array.slice(), phase: this.gs.dash.phase },
      font: this.gs.font,
    });
    if (this.ctx.save) this.ctx.save();
  }
  grestore() {
    if (this.gsStack.length) {
      this.gs = this.gsStack.pop();
      if (this.ctx.restore) this.ctx.restore();
    }
  }

  // ---- text ----------------------------------------------------------------

  _cssFont() {
    const f = this.gs.font;
    if (!f) return null;
    const size = f.size || 12;
    const name = (f.name || '').toLowerCase();
    let family = 'sans-serif';
    if (name.includes('times') || name.includes('serif') || name.includes('roman') || name.includes('georgia') || name.includes('minion') || name.includes('garamond'))
      family = 'serif';
    else if (name.includes('courier') || name.includes('mono') || name.includes('consol'))
      family = 'monospace';
    else if (name.includes('symbol')) family = 'serif';
    else family = 'Helvetica, Arial, sans-serif';
    let weight = name.includes('bold') || name.includes('black') || name.includes('heavy') ? 'bold' : 'normal';
    let style = name.includes('italic') || name.includes('oblique') ? 'italic' : 'normal';
    return { css: `${style} ${weight} ${size}px ${family}`, size };
  }

  show(str) {
    const ctx = this.ctx;
    const fdef = this._cssFont();
    if (!fdef) {
      this.warn('show without a current font — text skipped');
      return;
    }
    if (typeof ctx.setTransform !== 'function' || typeof ctx.fillText !== 'function') {
      this.warn('context cannot render text — text skipped');
      return;
    }
    // Compose: text-space (y-down, upright) -> user -> device.
    const F = [1, 0, 0, -1, this.curX, this.curY];
    const T = M.mul(this.deviceMatrix(), F);
    ctx.save();
    ctx.setTransform(T[0], T[1], T[2], T[3], T[4], T[5]);
    ctx.font = fdef.css;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = this._cssColor();
    const text = latin1ToString(str);
    this.painted = true;
    ctx.fillText(text, 0, 0);
    let advance = 0;
    try {
      advance = ctx.measureText(text).width;
    } catch {
      advance = text.length * fdef.size * 0.5;
    }
    ctx.restore();
    // Reset to identity (our invariant: canvas transform is identity except
    // transiently during text drawing).
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.curX += advance;
  }

  // ---- operator installation ----------------------------------------------

  _op(name, fn) {
    this.systemdict.set(name, { type: 'op', name, fn });
  }

  _installOperators() {
    installOperators(this);
  }
}

// ---- error / control types -------------------------------------------------

export class PSError extends Error {}
class StopException extends Error {} // reserved for `stop`

// ---- helpers ---------------------------------------------------------------

function latin1ToString(s) {
  // The scanner produced a latin1 string (byte == char code). For display we
  // pass it through; non-ASCII bytes map to their Unicode codepoint 1:1 which
  // is a reasonable best effort without a real font encoding.
  return s;
}

function hsb2rgb(h, s, v) {
  h = (h % 1 + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0: return [v, t, p];
    case 1: return [q, v, p];
    case 2: return [p, v, t];
    case 3: return [p, q, v];
    case 4: return [t, p, v];
    default: return [v, p, q];
  }
}

function cmyk2rgb(c, m, y, k) {
  return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
}

// The operator table lives in a separate module to keep this file navigable.
import { installOperators } from './operators.js';
export { MARK, NULL, mkStr, mkName, mkArray, mkDict, isNum, hsb2rgb, cmyk2rgb, StopException };
