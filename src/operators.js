// PostScript operator implementations, installed into the interpreter's
// systemdict. Kept in its own module so interpreter.js stays readable.

import * as M from './matrix.js';

const MARK = { type: 'mark' };
const NULL = { type: 'null' };

function isNum(v) { return typeof v === 'number'; }
function mkStr(s) { return { type: 'str', value: s }; }
function mkName(n) { return { type: 'name', name: n }; }
function mkArray(a) { return { type: 'array', value: a }; }
function mkDict(m) { return { type: 'dict', map: m || new Map() }; }

function hsb2rgb(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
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

export function installOperators(ip) {
  const op = (name, fn) => ip.systemdict.set(name, { type: 'op', name, fn });

  // ---- stack ---------------------------------------------------------------
  op('pop', (s) => { s.pop(); });
  op('exch', (s) => { const b = s.pop(), a = s.pop(); s.push(b); s.push(a); });
  op('dup', (s) => { const v = s.peek(); s.push(v); });
  op('copy', (s) => {
    const n = s.popInt();
    if (n < 0) throw new Error('rangecheck');
    const len = s.ostack.length;
    for (let i = 0; i < n; i++) s.push(s.ostack[len - n + i]);
  });
  op('index', (s) => {
    const n = s.popInt();
    const v = s.ostack[s.ostack.length - 1 - n];
    if (v === undefined) throw new Error('rangecheck');
    s.push(v);
  });
  op('roll', (s) => {
    const j = s.popInt();
    const n = s.popInt();
    if (n <= 0) return;
    const arr = s.ostack.splice(s.ostack.length - n, n);
    const shift = ((j % n) + n) % n;
    const rolled = arr.slice(n - shift).concat(arr.slice(0, n - shift));
    for (const v of rolled) s.push(v);
  });
  op('clear', (s) => { s.ostack.length = 0; });
  op('count', (s) => { s.push(s.ostack.length); });
  op('mark', (s) => { s.push(MARK); });
  op('cleartomark', (s) => {
    while (s.ostack.length && s.pop() !== MARK) {}
  });
  op('counttomark', (s) => {
    let c = 0;
    for (let i = s.ostack.length - 1; i >= 0; i--) {
      if (s.ostack[i] === MARK) { s.push(c); return; }
      c++;
    }
    throw new Error('unmatchedmark');
  });

  // ---- math ----------------------------------------------------------------
  const bin = (name, f) => op(name, (s) => { const b = s.popNum(), a = s.popNum(); s.push(f(a, b)); });
  bin('add', (a, b) => a + b);
  bin('sub', (a, b) => a - b);
  bin('mul', (a, b) => a * b);
  bin('div', (a, b) => a / b);
  bin('idiv', (a, b) => Math.trunc(a / b));
  bin('mod', (a, b) => a % b);
  bin('atan', (a, b) => { let r = (Math.atan2(a, b) * 180) / Math.PI; return r < 0 ? r + 360 : r; });
  bin('exp', (a, b) => Math.pow(a, b));
  const un = (name, f) => op(name, (s) => { s.push(f(s.popNum())); });
  un('neg', (a) => -a);
  un('abs', Math.abs);
  un('sqrt', Math.sqrt);
  un('sin', (a) => Math.sin((a * Math.PI) / 180));
  un('cos', (a) => Math.cos((a * Math.PI) / 180));
  un('ln', Math.log);
  un('log', (a) => Math.log(a) / Math.LN10);
  un('round', Math.round);
  un('truncate', Math.trunc);
  un('ceiling', Math.ceil);
  un('floor', Math.floor);
  op('sqrt', (s) => s.push(Math.sqrt(Math.max(0, s.popNum()))));
  op('rand', (s) => s.push(Math.floor(Math.random() * 0x7fffffff)));
  op('srand', (s) => { s.pop(); });
  op('rrand', (s) => s.push(0));

  // ---- comparison / boolean -----------------------------------------------
  const cmp = (name, f) => op(name, (s) => { const b = s.pop(), a = s.pop(); s.push(f(a, b)); });
  const eqVal = (a, b) => {
    if (isNum(a) && isNum(b)) return a === b;
    if (a && b && a.type === 'str' && b.type === 'str') return a.value === b.value;
    if (a && b && a.type === 'name' && b.type === 'name') return a.name === b.name;
    return a === b;
  };
  cmp('eq', (a, b) => eqVal(a, b));
  cmp('ne', (a, b) => !eqVal(a, b));
  cmp('gt', (a, b) => a > b);
  cmp('ge', (a, b) => a >= b);
  cmp('lt', (a, b) => a < b);
  cmp('le', (a, b) => a <= b);
  op('and', (s) => { const b = s.pop(), a = s.pop(); s.push(typeof a === 'boolean' ? a && b : (a & b)); });
  op('or', (s) => { const b = s.pop(), a = s.pop(); s.push(typeof a === 'boolean' ? a || b : (a | b)); });
  op('xor', (s) => { const b = s.pop(), a = s.pop(); s.push(typeof a === 'boolean' ? a !== b : (a ^ b)); });
  op('not', (s) => { const a = s.pop(); s.push(typeof a === 'boolean' ? !a : ~a); });
  op('bitshift', (s) => { const sh = s.popInt(), a = s.popInt(); s.push(sh >= 0 ? a << sh : a >> -sh); });
  op('true', (s) => s.push(true));
  op('false', (s) => s.push(false));

  // ---- control -------------------------------------------------------------
  op('exec', (s) => { s.execValue(s.pop()); });
  op('if', (s) => {
    const proc = s.popProcOrArray();
    const cond = s.popBool();
    if (cond) s.runProc(proc);
  });
  op('ifelse', (s) => {
    const p2 = s.popProcOrArray();
    const p1 = s.popProcOrArray();
    const cond = s.popBool();
    s.runProc(cond ? p1 : p2);
  });
  op('for', (s) => {
    const proc = s.popProcOrArray();
    const limit = s.popNum();
    const inc = s.popNum();
    let i = s.popNum();
    const up = inc >= 0;
    while ((up && i <= limit) || (!up && i >= limit)) {
      s.push(i);
      try { s.runProc(proc); } catch (e) { if (e && e.__exit) break; throw e; }
      i += inc;
    }
  });
  op('repeat', (s) => {
    const proc = s.popProcOrArray();
    let n = s.popInt();
    while (n-- > 0) {
      try { s.runProc(proc); } catch (e) { if (e && e.__exit) break; throw e; }
    }
  });
  op('loop', (s) => {
    const proc = s.popProcOrArray();
    let guard = 0;
    while (true) {
      if (++guard > 10_000_000) throw new Error('loop guard');
      try { s.runProc(proc); } catch (e) { if (e && e.__exit) break; throw e; }
    }
  });
  op('exit', () => { const e = new Error('exit'); e.__exit = true; throw e; });
  op('stop', () => { const e = new Error('stop'); e.__stop = true; throw e; });
  op('stopped', (s) => {
    const proc = s.popProcOrArray();
    try { s.runProc(proc); s.push(false); }
    catch (e) { if (e && (e.__stop || e.__exit)) s.push(true); else { s.push(true); } }
  });
  op('quit', () => { const e = new Error('quit'); e.__exit = true; throw e; });
  op('forall', (s) => {
    const proc = s.popProcOrArray();
    const coll = s.pop();
    try {
      if (coll && (coll.type === 'array' || coll.type === 'proc')) {
        for (const el of coll.value) { s.push(el); s.runProc(proc); }
      } else if (coll && coll.type === 'str') {
        for (let i = 0; i < coll.value.length; i++) { s.push(coll.value.charCodeAt(i)); s.runProc(proc); }
      } else if (coll && coll.type === 'dict') {
        for (const [k, v] of coll.map) { s.push(mkName(k)); s.push(v); s.runProc(proc); }
      }
    } catch (e) { if (!(e && e.__exit)) throw e; }
  });

  // ---- type / conversion ---------------------------------------------------
  op('type', (s) => {
    const v = s.pop();
    let t = 'nulltype';
    if (isNum(v)) t = Number.isInteger(v) ? 'integertype' : 'realtype';
    else if (typeof v === 'boolean') t = 'booleantype';
    else if (v && v.type === 'str') t = 'stringtype';
    else if (v && v.type === 'name') t = 'nametype';
    else if (v && v.type === 'array') t = 'arraytype';
    else if (v && v.type === 'proc') t = 'arraytype';
    else if (v && v.type === 'dict') t = 'dicttype';
    else if (v && v.type === 'op') t = 'operatortype';
    else if (v === MARK) t = 'marktype';
    s.push(mkName(t));
  });
  op('cvi', (s) => s.push(Math.trunc(toNumberLike(s.pop()))));
  op('cvr', (s) => s.push(toNumberLike(s.pop())));
  op('cvn', (s) => { const v = s.pop(); s.push(mkName(v.type === 'str' ? v.value : String(v.name))); });
  op('cvx', (s) => { const v = s.pop(); if (v && v.type === 'array') v.type = 'proc'; s.push(v); });
  op('cvlit', (s) => { const v = s.pop(); if (v && v.type === 'proc') v.type = 'array'; s.push(v); });
  op('cvs', (s) => {
    const str = s.popStr();
    const v = s.pop();
    const text = valueToDisplay(v);
    str.value = text; // (approximation; ignores buffer length semantics)
    s.push(str);
  });
  op('cvrs', (s) => {
    const str = s.popStr();
    const radix = s.popInt();
    const num = s.popInt();
    str.value = (num >>> 0).toString(radix);
    s.push(str);
  });

  // ---- array / string / dict ----------------------------------------------
  op('[', (s) => s.push(MARK));
  op(']', (s) => {
    const arr = [];
    while (s.ostack.length) {
      const v = s.pop();
      if (v === MARK) break;
      arr.unshift(v);
    }
    s.push(mkArray(arr));
  });
  op('array', (s) => { const n = s.popInt(); s.push(mkArray(new Array(n).fill(NULL))); });
  op('astore', (s) => {
    const arr = s.pop();
    for (let i = arr.value.length - 1; i >= 0; i--) arr.value[i] = s.pop();
    s.push(arr);
  });
  op('aload', (s) => {
    const arr = s.pop();
    for (const v of arr.value) s.push(v);
    s.push(arr);
  });
  op('string', (s) => { const n = s.popInt(); s.push(mkStr('\0'.repeat(Math.max(0, n)))); });
  op('length', (s) => {
    const v = s.pop();
    if (v && (v.type === 'array' || v.type === 'proc')) s.push(v.value.length);
    else if (v && v.type === 'str') s.push(v.value.length);
    else if (v && v.type === 'dict') s.push(v.map.size);
    else if (v && v.type === 'name') s.push(v.name.length);
    else s.push(0);
  });
  op('get', (s) => {
    const k = s.pop();
    const c = s.pop();
    if (c && (c.type === 'array' || c.type === 'proc')) s.push(c.value[k] ?? NULL);
    else if (c && c.type === 'str') s.push(c.value.charCodeAt(k) & 0xff);
    else if (c && c.type === 'dict') s.push(c.map.get(keyName(k)) ?? NULL);
    else throw new Error('typecheck get');
  });
  op('put', (s) => {
    const val = s.pop();
    const k = s.pop();
    const c = s.pop();
    if (c && (c.type === 'array' || c.type === 'proc')) c.value[k] = val;
    else if (c && c.type === 'str') {
      const i = k;
      c.value = c.value.substring(0, i) + String.fromCharCode(val & 0xff) + c.value.substring(i + 1);
    } else if (c && c.type === 'dict') c.map.set(keyName(k), val);
    else throw new Error('typecheck put');
  });
  op('getinterval', (s) => {
    const count = s.popInt();
    const idx = s.popInt();
    const c = s.pop();
    if (c && c.type === 'str') s.push(mkStr(c.value.substr(idx, count)));
    else if (c && (c.type === 'array' || c.type === 'proc')) s.push(mkArray(c.value.slice(idx, idx + count)));
    else throw new Error('typecheck getinterval');
  });
  op('putinterval', (s) => {
    const src = s.pop();
    const idx = s.popInt();
    const c = s.pop();
    if (c && c.type === 'str') {
      c.value = c.value.substring(0, idx) + src.value + c.value.substring(idx + src.value.length);
    } else if (c && (c.type === 'array' || c.type === 'proc')) {
      for (let i = 0; i < src.value.length; i++) c.value[idx + i] = src.value[i];
    }
  });
  op('dict', (s) => { s.popInt(); s.push(mkDict()); });
  op('<<', (s) => s.push(MARK));
  op('>>', (s) => {
    const pairs = [];
    while (s.ostack.length) {
      const v = s.pop();
      if (v === MARK) break;
      pairs.unshift(v);
    }
    const m = new Map();
    for (let i = 0; i < pairs.length; i += 2) m.set(keyName(pairs[i]), pairs[i + 1]);
    s.push(mkDict(m));
  });
  op('begin', (s) => {
    const d = s.pop();
    // Always push a real Map so begin/end stay balanced even if `d` isn't a dict.
    s.dictStack.push(d && d.type === 'dict' && d.map instanceof Map ? d.map : new Map());
  });
  op('end', (s) => { if (s.dictStack.length > 2) s.dictStack.pop(); });
  op('def', (s) => { const val = s.pop(); const key = s.pop(); s.define(keyName(key), val); });
  op('store', (s) => { const val = s.pop(); const key = s.pop(); s.define(keyName(key), val); });
  op('load', (s) => { const key = s.pop(); const v = s.lookup(keyName(key)); s.push(v === undefined ? NULL : v); });
  op('known', (s) => { const key = s.pop(); const d = s.pop(); s.push(d.type === 'dict' && d.map.has(keyName(key))); });
  op('where', (s) => {
    const key = keyName(s.pop());
    for (let i = s.dictStack.length - 1; i >= 0; i--) {
      if (s.dictStack[i].has(key)) { s.push(mkDict(s.dictStack[i])); s.push(true); return; }
    }
    s.push(false);
  });
  op('undef', (s) => { const key = s.pop(); const d = s.pop(); if (d.type === 'dict') d.map.delete(keyName(key)); });
  op('currentdict', (s) => s.push(mkDict(s.dictStack[s.dictStack.length - 1])));
  op('countdictstack', (s) => s.push(s.dictStack.length));
  op('cleardictstack', (s) => { s.dictStack.length = 2; });
  op('maxlength', (s) => { const d = s.pop(); s.push(d.type === 'dict' ? Math.max(32, d.map.size) : 0); });
  op('bind', (s) => { /* leave proc as-is */ });
  op('null', (s) => s.push(NULL));
  op('userdict', (s) => s.push(mkDict(s.userdict)));
  op('systemdict', (s) => s.push(mkDict(s.systemdict)));
  op('globaldict', (s) => s.push(mkDict(s.userdict)));
  op('statusdict', (s) => s.push(mkDict(new Map())));
  op('readonly', () => {});
  op('executeonly', () => {});
  op('noaccess', () => {});
  op('gcheck', (s) => { s.pop(); s.push(false); });

  // ---- graphics state ------------------------------------------------------
  op('gsave', (s) => s.gsave());
  op('grestore', (s) => s.grestore());
  op('grestoreall', (s) => { while (s.gsStack.length) s.grestore(); });
  op('save', (s) => { s.gsave(); s.push({ type: 'save' }); });
  op('restore', (s) => { s.pop(); s.grestore(); });
  op('setlinewidth', (s) => { s.gs.lineWidth = s.popNum(); });
  op('currentlinewidth', (s) => s.push(s.gs.lineWidth));
  op('setlinecap', (s) => { s.gs.lineCap = s.popInt(); });
  op('currentlinecap', (s) => s.push(s.gs.lineCap));
  op('setlinejoin', (s) => { s.gs.lineJoin = s.popInt(); });
  op('currentlinejoin', (s) => s.push(s.gs.lineJoin));
  op('setmiterlimit', (s) => { s.gs.miterLimit = s.popNum(); });
  op('currentmiterlimit', (s) => s.push(s.gs.miterLimit));
  op('setdash', (s) => {
    const phase = s.popNum();
    const arr = s.pop();
    s.gs.dash = { array: (arr.value || []).map((x) => Number(x) || 0), phase };
  });
  op('currentdash', (s) => { s.push(mkArray(s.gs.dash.array.slice())); s.push(s.gs.dash.phase); });
  op('setflat', (s) => { s.pop(); });
  op('currentflat', (s) => s.push(1));
  op('setlinewidth', (s) => { s.gs.lineWidth = s.popNum(); });
  op('setstrokeadjust', (s) => { s.pop(); });
  op('currentstrokeadjust', (s) => s.push(false));

  // ---- color ---------------------------------------------------------------
  op('setgray', (s) => { const g = clamp01(s.popNum()); s.gs.color = [g, g, g]; });
  op('currentgray', (s) => { const c = s.gs.color; s.push((c[0] + c[1] + c[2]) / 3); });
  op('setrgbcolor', (s) => { const b = clamp01(s.popNum()), g = clamp01(s.popNum()), r = clamp01(s.popNum()); s.gs.color = [r, g, b]; });
  op('currentrgbcolor', (s) => { const c = s.gs.color; s.push(c[0]); s.push(c[1]); s.push(c[2]); });
  op('sethsbcolor', (s) => { const b = s.popNum(), sat = s.popNum(), h = s.popNum(); s.gs.color = hsb2rgb(h, sat, b); });
  op('currenthsbcolor', (s) => { const c = s.gs.color; const mx = Math.max(...c), mn = Math.min(...c); const v = mx; const sat = mx === 0 ? 0 : (mx - mn) / mx; let h = 0; s.push(h); s.push(sat); s.push(v); });
  op('setcmykcolor', (s) => { const k = s.popNum(), y = s.popNum(), m = s.popNum(), c = s.popNum(); s.gs.color = cmyk2rgb(c, m, y, k); });
  op('currentcmykcolor', (s) => { const c = s.gs.color; s.push(1 - c[0]); s.push(1 - c[1]); s.push(1 - c[2]); s.push(0); });
  // Level 2 colorspace-lite: best effort
  op('setcolorspace', (s) => { const v = s.pop(); s.gs._cs = v; });
  op('setcolor', (s) => {
    // Consume all numeric operands currently on top; interpret by count.
    const nums = [];
    while (s.ostack.length && isNum(s.peek())) nums.push(s.pop());
    nums.reverse();
    applyColorByComponents(s, nums);
  });
  op('currentcolor', (s) => { const c = s.gs.color; s.push(c[0]); s.push(c[1]); s.push(c[2]); });
  op('setcolorrendering', (s) => { s.pop(); });
  op('sethalftone', (s) => { s.pop(); });
  op('settransfer', (s) => { s.pop(); });
  op('setblackgeneration', (s) => { s.pop(); });
  op('setundercolorremoval', (s) => { s.pop(); });
  op('setpattern', (s) => { while (s.ostack.length && s.peek() !== MARK && s.peek() && s.peek().type !== 'dict') s.pop(); if (s.ostack.length) s.pop(); });

  // ---- coordinate system ---------------------------------------------------
  op('matrix', (s) => s.push(mkArray([1, 0, 0, 1, 0, 0])));
  op('identmatrix', (s) => { const m = s.pop(); setMatrixValues(m, [1, 0, 0, 1, 0, 0]); s.push(m); });
  op('currentmatrix', (s) => { const m = s.pop(); setMatrixValues(m, s.gs.ctm); s.push(m); });
  op('setmatrix', (s) => { const m = s.pop(); s.gs.ctm = matrixValues(m); });
  op('defaultmatrix', (s) => { const m = s.pop(); setMatrixValues(m, M.identity()); s.push(m); });
  op('translate', (s) => {
    if (s.ostack.length >= 1 && s.peek().type === 'array') {
      const m = s.pop(); const ty = s.popNum(); const tx = s.popNum();
      setMatrixValues(m, [1, 0, 0, 1, tx, ty]); s.push(m);
    } else {
      const ty = s.popNum(); const tx = s.popNum();
      s.gs.ctm = M.translate(s.gs.ctm, tx, ty);
    }
  });
  op('scale', (s) => {
    if (s.ostack.length >= 1 && s.peek().type === 'array') {
      const m = s.pop(); const sy = s.popNum(); const sx = s.popNum();
      setMatrixValues(m, [sx, 0, 0, sy, 0, 0]); s.push(m);
    } else {
      const sy = s.popNum(); const sx = s.popNum();
      s.gs.ctm = M.scale(s.gs.ctm, sx, sy);
    }
  });
  op('rotate', (s) => {
    if (s.ostack.length >= 1 && s.peek().type === 'array') {
      const m = s.pop(); const ang = s.popNum();
      const r = (ang * Math.PI) / 180; const c = Math.cos(r), si = Math.sin(r);
      setMatrixValues(m, [c, si, -si, c, 0, 0]); s.push(m);
    } else {
      const ang = s.popNum();
      s.gs.ctm = M.rotate(s.gs.ctm, ang);
    }
  });
  op('concat', (s) => { const m = s.pop(); s.gs.ctm = M.mul(s.gs.ctm, matrixValues(m)); });
  op('concatmatrix', (s) => {
    const m3 = s.pop(); const m2 = s.pop(); const m1 = s.pop();
    setMatrixValues(m3, M.mul(matrixValues(m2), matrixValues(m1))); s.push(m3);
  });
  op('invertmatrix', (s) => {
    const m2 = s.pop(); const m1 = s.pop();
    setMatrixValues(m2, M.invert(matrixValues(m1)) || M.identity()); s.push(m2);
  });
  op('transform', (s) => {
    let m = null;
    if (s.peek() && s.peek().type === 'array') m = matrixValues(s.pop()); else m = s.gs.ctm;
    const y = s.popNum(), x = s.popNum();
    const p = M.applyToPoint(m, x, y); s.push(p[0]); s.push(p[1]);
  });
  op('itransform', (s) => {
    let m = null;
    if (s.peek() && s.peek().type === 'array') m = matrixValues(s.pop()); else m = s.gs.ctm;
    const y = s.popNum(), x = s.popNum();
    const inv = M.invert(m) || M.identity();
    const p = M.applyToPoint(inv, x, y); s.push(p[0]); s.push(p[1]);
  });
  op('dtransform', (s) => {
    let m = null;
    if (s.peek() && s.peek().type === 'array') m = matrixValues(s.pop()); else m = s.gs.ctm;
    const y = s.popNum(), x = s.popNum();
    const p = M.applyToVector(m, x, y); s.push(p[0]); s.push(p[1]);
  });
  op('idtransform', (s) => {
    let m = null;
    if (s.peek() && s.peek().type === 'array') m = matrixValues(s.pop()); else m = s.gs.ctm;
    const y = s.popNum(), x = s.popNum();
    const inv = M.invert(m) || M.identity();
    const p = M.applyToVector(inv, x, y); s.push(p[0]); s.push(p[1]);
  });

  // ---- path construction ---------------------------------------------------
  op('newpath', (s) => s.newpath());
  op('moveto', (s) => { const y = s.popNum(), x = s.popNum(); s.moveto(x, y); });
  op('lineto', (s) => { const y = s.popNum(), x = s.popNum(); s.lineto(x, y); });
  op('rmoveto', (s) => { const dy = s.popNum(), dx = s.popNum(); s.moveto(s.curX + dx, s.curY + dy); });
  op('rlineto', (s) => { const dy = s.popNum(), dx = s.popNum(); s.lineto(s.curX + dx, s.curY + dy); });
  op('curveto', (s) => {
    const y3 = s.popNum(), x3 = s.popNum(), y2 = s.popNum(), x2 = s.popNum(), y1 = s.popNum(), x1 = s.popNum();
    s.curveto(x1, y1, x2, y2, x3, y3);
  });
  op('rcurveto', (s) => {
    const dy3 = s.popNum(), dx3 = s.popNum(), dy2 = s.popNum(), dx2 = s.popNum(), dy1 = s.popNum(), dx1 = s.popNum();
    const x0 = s.curX, y0 = s.curY;
    s.curveto(x0 + dx1, y0 + dy1, x0 + dx2, y0 + dy2, x0 + dx3, y0 + dy3);
  });
  op('closepath', (s) => s.closepath());
  op('arc', (s) => { const a2 = s.popNum(), a1 = s.popNum(), r = s.popNum(), cy = s.popNum(), cx = s.popNum(); s.arc(cx, cy, r, a1, a2, false); });
  op('arcn', (s) => { const a2 = s.popNum(), a1 = s.popNum(), r = s.popNum(), cy = s.popNum(), cx = s.popNum(); s.arc(cx, cy, r, a1, a2, true); });
  op('arct', (s) => { s.popNum(); s.popNum(); s.popNum(); s.popNum(); s.popNum(); }); // approx: ignore
  op('arcto', (s) => {
    const r = s.popNum(), y2 = s.popNum(), x2 = s.popNum(), y1 = s.popNum(), x1 = s.popNum();
    // crude approximation: line to the tangent point
    s.lineto(x1, y1); s.push(x1); s.push(y1); s.push(x2); s.push(y2);
  });
  op('rectmoveto', (s) => {});
  op('currentpoint', (s) => { if (!s.hasCurrent) throw new Error('nocurrentpoint'); s.push(s.curX); s.push(s.curY); });
  op('rectclip', (s) => { rectPath(s); s.clip(false); });
  op('rectfill', (s) => { const saved = s.path; s.path = []; rectPath(s); s.fill(false); });
  op('rectstroke', (s) => { rectPath(s); s.stroke(); });
  op('closepath', (s) => s.closepath());

  // ---- painting ------------------------------------------------------------
  op('fill', (s) => s.fill(false));
  op('eofill', (s) => s.fill(true));
  op('stroke', (s) => s.stroke());
  op('clip', (s) => s.clip(false));
  op('eoclip', (s) => s.clip(true));
  op('initclip', (s) => {});
  op('clippath', (s) => {});
  op('flattenpath', (s) => {});
  op('strokepath', (s) => {});
  op('pathbbox', (s) => {
    const b = pathBBoxUser(s);
    s.push(b[0]); s.push(b[1]); s.push(b[2]); s.push(b[3]);
  });
  op('charpath', (s) => { s.popBool(); s.popStr(); /* approximation: text outlines unsupported */ });
  op('ustroke', (s) => { s.pop(); s.stroke(); });
  op('ufill', (s) => { s.pop(); s.fill(false); });

  // ---- device / page -------------------------------------------------------
  op('showpage', (s) => { s._showpageCount = (s._showpageCount || 0) + 1; });
  op('copypage', (s) => {});
  op('erasepage', (s) => {});
  op('setpagedevice', (s) => { s.pop(); });
  op('currentpagedevice', (s) => s.push(mkDict()));
  op('nulldevice', (s) => {});
  op('banddevice', (s) => {});
  op('framedevice', (s) => {});
  op('renderbands', (s) => {});
  op('setscreen', (s) => { s.pop(); s.pop(); s.pop(); });
  op('currentscreen', (s) => { s.push(60); s.push(45); s.push({ type: 'proc', value: [] }); });

  // ---- fonts / text --------------------------------------------------------
  op('findfont', (s) => {
    const name = s.pop();
    const fname = name.type === 'name' ? name.name : (name.type === 'str' ? name.value : String(name));
    s.push({ type: 'dict', map: new Map([['FontName', mkName(fname)], ['__font', { name: fname, size: 12 }]]) });
  });
  op('definefont', (s) => { const f = s.pop(); s.pop(); s.push(f); });
  op('scalefont', (s) => {
    const size = s.popNum();
    const font = s.pop();
    const info = fontInfo(font);
    const nf = new Map(font.map || []);
    nf.set('__font', { name: info.name, size: size });
    s.push({ type: 'dict', map: nf });
  });
  op('makefont', (s) => {
    const m = matrixValues(s.pop());
    const font = s.pop();
    const info = fontInfo(font);
    const nf = new Map(font.map || []);
    nf.set('__font', { name: info.name, size: Math.hypot(m[2], m[3]) || info.size });
    s.push({ type: 'dict', map: nf });
  });
  op('setfont', (s) => { const font = s.pop(); s.gs.font = fontInfo(font); });
  op('currentfont', (s) => s.push({ type: 'dict', map: new Map([['__font', s.gs.font || { name: '', size: 12 }]]) }));
  op('selectfont', (s) => {
    const arg = s.pop();
    const name = s.pop();
    let size = 12;
    if (isNum(arg)) size = arg; else if (arg && arg.type === 'array') size = Math.hypot(arg.value[2] || 0, arg.value[3] || 0);
    const fname = name.type === 'name' ? name.name : (name.type === 'str' ? name.value : String(name));
    s.gs.font = { name: fname, size };
  });
  op('show', (s) => { const str = s.popStr(); s.show(str.value); });
  op('ashow', (s) => { const str = s.popStr(); s.popNum(); s.popNum(); s.show(str.value); });
  op('widthshow', (s) => { const str = s.popStr(); s.pop(); s.popNum(); s.popNum(); s.show(str.value); });
  op('awidthshow', (s) => { const str = s.popStr(); s.pop(); s.popNum(); s.popNum(); s.popNum(); s.popNum(); s.show(str.value); });
  op('kshow', (s) => { const str = s.popStr(); s.pop(); s.show(str.value); });
  op('cshow', (s) => { const str = s.popStr(); s.pop(); s.show(str.value); });
  op('xshow', (s) => { s.pop(); const str = s.popStr(); s.show(str.value); });
  op('xyshow', (s) => { s.pop(); const str = s.popStr(); s.show(str.value); });
  op('yshow', (s) => { s.pop(); const str = s.popStr(); s.show(str.value); });
  op('stringwidth', (s) => {
    const str = s.popStr();
    const size = (s.gs.font && s.gs.font.size) || 12;
    // Rough advance estimate in user units.
    s.push(str.value.length * size * 0.5);
    s.push(0);
  });
  op('glyphshow', (s) => { s.pop(); });
  op('FontDirectory', (s) => s.push(mkDict()));
  op('StandardEncoding', (s) => s.push(mkArray([])));
  op('ISOLatin1Encoding', (s) => s.push(mkArray([])));

  // ---- images (best effort) ------------------------------------------------
  op('currentfile', (s) => s.push({ type: 'file' }));
  op('readhexstring', (s) => {
    const buf = s.popStr();
    s.pop(); // file
    const n = buf.value.length;
    let out = '';
    const sc = s.scanner;
    while (out.length < n && sc && !sc.eof()) {
      const ch = sc.readBytes(1);
      const c = ch.charCodeAt(0);
      if ((c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)) {
        // accumulate hex digit pairs
        let hex = ch;
        while (hex.length < 2 && sc && !sc.eof()) {
          const nx = sc.readBytes(1);
          const cc = nx.charCodeAt(0);
          if ((cc >= 48 && cc <= 57) || (cc >= 65 && cc <= 70) || (cc >= 97 && cc <= 102)) { hex += nx; break; }
        }
        if (hex.length === 2) out += String.fromCharCode(parseInt(hex, 16));
      }
    }
    buf.value = out + buf.value.substring(out.length);
    s.push(buf);
    s.push(out.length >= n);
  });
  op('readstring', (s) => {
    const buf = s.popStr();
    s.pop(); // file
    const n = buf.value.length;
    const sc = s.scanner;
    const data = sc ? sc.readBytes(n) : '';
    buf.value = data + buf.value.substring(data.length);
    s.push(buf);
    s.push(data.length >= n);
  });
  op('readline', (s) => { const buf = s.popStr(); s.pop(); s.push(buf); s.push(false); });
  op('image', (s) => { try { doImage(s, false); } catch (e) { s.warn('image failed: ' + (e.message || e)); } });
  op('colorimage', (s) => { try { doImage(s, true); } catch (e) { s.warn('colorimage failed: ' + (e.message || e)); } });
  op('imagemask', (s) => { try { doImageMask(s); } catch (e) { s.warn('imagemask failed: ' + (e.message || e)); } });

  // ---- misc / no-ops -------------------------------------------------------
  const noop = (name, popN = 0) => op(name, (s) => { for (let i = 0; i < popN; i++) s.pop(); });
  noop('bind'); // already defined above but keep
  op('bind', () => {});
  noop('usertime'); op('usertime', (s) => s.push(0));
  noop('realtime'); op('realtime', (s) => s.push(0));
  op('version', (s) => s.push(mkStr('3.0')));
  op('product', (s) => s.push(mkStr('eps2img')));
  op('revision', (s) => s.push(0));
  op('serverdict', (s) => s.push(mkDict()));
  op('vmstatus', (s) => { s.push(0); s.push(0); s.push(0); });
  op('setvmthreshold', (s) => { s.pop(); });
  op('setglobal', (s) => { s.pop(); });
  op('currentglobal', (s) => s.push(false));
  op('defineuserobject', (s) => { s.pop(); s.pop(); });
  op('undefinefont', (s) => { s.pop(); });
  op('resourcestatus', (s) => { s.pop(); s.pop(); s.push(false); });
  op('findresource', (s) => { s.pop(); const n = s.pop(); s.push(mkDict()); });
  op('defineresource', (s) => { const v = s.pop(); s.pop(); s.pop(); s.push(v); });
  op('languagelevel', (s) => s.push(2));
  op('=', (s) => { s.pop(); });
  op('==', (s) => { s.pop(); });
  op('stack', (s) => {});
  op('pstack', (s) => {});
  op('print', (s) => { s.pop(); });
  op('flush', (s) => {});
  op('flushfile', (s) => { s.pop(); });
  op('clear', (s) => { s.ostack.length = 0; });
  op('token', (s) => { s.pop(); s.push(false); });
  op('bytesavailable', (s) => { s.pop(); s.push(0); });
  op('closefile', (s) => { s.pop(); });
  op('deletefile', (s) => { s.pop(); });
  op('setgstate', (s) => { s.pop(); });
  op('gstate', (s) => s.push(mkDict()));
  op('currentgstate', (s) => { s.pop(); });
  op('exec', (s) => { s.execValue(s.pop()); });

  installIllustratorCompat(ip, op);
}

// Adobe Illustrator / AGM compatibility layer.
//
// Illustrator EPS relies on a ~8000-line prolog (Adobe_AGM_Core, CoolType, …)
// that defines short drawing abbreviations (mo, li, cv, f, cmyk, …). That
// prolog uses deep PostScript internals we don't emulate, so it never finishes
// defining them. Instead we provide native equivalents here — the AGM
// abbreviations map to plain PostScript imaging operators, so AI artwork draws
// even though its prolog was skipped. Definitions live in systemdict; a
// prolog-defined version (if one ever succeeds) still shadows these.
function installIllustratorCompat(ip, op) {
  const has = (n) => ip.systemdict.has(n);
  const def = (n, fn) => { if (!has(n)) op(n, fn); else op(n, fn); };

  // Path construction (AGM `adj` stroke-adjust is a no-op when strokeadjust is off)
  op('mo', (s) => { const y = s.popNum(), x = s.popNum(); s.moveto(x, y); });
  op('li', (s) => { const y = s.popNum(), x = s.popNum(); s.lineto(x, y); });
  op('cv', (s) => {
    const y3 = s.popNum(), x3 = s.popNum(), y2 = s.popNum(), x2 = s.popNum(), y1 = s.popNum(), x1 = s.popNum();
    s.curveto(x1, y1, x2, y2, x3, y3);
  });
  op('cp', (s) => s.closepath());
  op('np', (s) => s.newpath());

  // Relative variants used by some AI versions
  op('rmo', (s) => { const dy = s.popNum(), dx = s.popNum(); s.moveto(s.curX + dx, s.curY + dy); });
  op('rli', (s) => { const dy = s.popNum(), dx = s.popNum(); s.lineto(s.curX + dx, s.curY + dy); });

  // Clipping: AGM's clip abbreviations clip AND clear the current path.
  op('clp', (s) => { s.clip(false); s.newpath(); });
  op('eoclp', (s) => { s.clip(true); s.newpath(); });
  op('clip', (s) => s.clip(false)); // ensure present

  // Painting abbreviations (AI/AGM)
  op('f', (s) => s.fill(false));    // fill (nonzero)
  op('F', (s) => s.fill(false));
  op('eof', (s) => s.fill(true));   // even-odd fill
  op('s', (s) => { s.closepath(); s.stroke(); });
  op('S', (s) => s.stroke());
  op('b', (s) => { s.closepath(); const p = s.path.slice(); s.fill(false); s.path = p; s.stroke(); });
  op('B', (s) => { const p = s.path.slice(); s.fill(false); s.path = p; s.stroke(); });
  op('n', (s) => s.newpath());  // end path, no paint
  op('N', (s) => s.newpath());

  // Color abbreviations
  op('cmyk', (s) => { const k = s.popNum(), y = s.popNum(), m = s.popNum(), c = s.popNum(); s.gs.color = cmyk2rgb(c, m, y, k); });
  op('k', (s) => { const k = s.popNum(), y = s.popNum(), m = s.popNum(), c = s.popNum(); s.gs.color = cmyk2rgb(c, m, y, k); });
  op('K', (s) => { const k = s.popNum(), y = s.popNum(), m = s.popNum(), c = s.popNum(); s.gs.color = cmyk2rgb(c, m, y, k); });
  op('rgb', (s) => { const b = s.popNum(), g = s.popNum(), r = s.popNum(); s.gs.color = [clamp01(r), clamp01(g), clamp01(b)]; });
  op('g', (s) => { const v = clamp01(s.popNum()); s.gs.color = [v, v, v]; });
  op('G', (s) => { const v = clamp01(s.popNum()); s.gs.color = [v, v, v]; });

  // Transform / state abbreviations
  op('ct', (s) => { const m = s.pop(); s.gs.ctm = M.mul(s.gs.ctm, matrixValues(m)); });
  op('pgsv', (s) => s.gsave());
  op('pgrs', (s) => s.grestore());
  op('sop', (s) => { s.pop(); });                  // set overprint (ignored)
  op('O', (s) => { s.pop(); });                    // fill overprint
  op('R', (s) => { s.pop(); });                    // stroke overprint

  // Resource bookkeeping used around color-space setup — consume operands.
  op('add_res', (s) => { s.pop(); s.pop(); });     // e.g. [/DeviceCMYK] /CSA add_res
  op('CSA', (s) => {});
  op('CSD', (s) => {});
  op('Xa', (s) => { const k = s.popNum(), y = s.popNum(), m = s.popNum(), c = s.popNum(); s.gs.color = cmyk2rgb(c, m, y, k); });
  op('setcolorspacedict', (s) => {});
  op('annotatepage', (s) => {});
}

// ---- image helpers ---------------------------------------------------------

function collectDataString(s, src) {
  // src may be: a string, or a procedure that yields a string when run,
  // or a file object read via readstring/readhexstring inside a proc.
  if (src && src.type === 'str') return src.value;
  if (src && src.type === 'proc') {
    s.runProc(src);
    const v = s.pop();
    if (v && v.type === 'str') return v.value;
  }
  if (src && src.type === 'file') {
    return '';
  }
  return '';
}

function doImage(s, isColor) {
  // Two forms:
  //   width height bits/comp matrix datasrc image
  //   dict image   (Level 2)
  const top = s.peek();
  let width, height, bits, matrix, dataProc, ncomp;

  if (top && top.type === 'dict') {
    const d = s.pop().map;
    width = numFrom(d.get('Width'));
    height = numFrom(d.get('Height'));
    bits = numFrom(d.get('BitsPerComponent')) || 8;
    matrix = matrixValues(d.get('ImageMatrix'));
    dataProc = d.get('DataSource');
    const dec = d.get('Decode');
    ncomp = dec && dec.value ? dec.value.length / 2 : (isColor ? 3 : 1);
  } else if (isColor) {
    // width height bits matrix datasrc multi ncomp colorimage
    ncomp = s.popInt();
    const multi = s.popBool();
    dataProc = s.pop();
    matrix = matrixValues(s.pop());
    bits = s.popInt();
    height = s.popInt();
    width = s.popInt();
    if (multi) { s.warn('multi-source colorimage not supported'); return; }
  } else {
    dataProc = s.pop();
    matrix = matrixValues(s.pop());
    bits = s.popInt();
    height = s.popInt();
    width = s.popInt();
    ncomp = 1;
  }

  if (!width || !height) return;
  const data = collectDataString(s, dataProc);
  if (!data) { s.warn('image: no decodable data source'); return; }

  const img = decodeSamples(data, width, height, bits, ncomp);
  blitImage(s, img, width, height, matrix);
}

function doImageMask(s) {
  const top = s.peek();
  let width, height, matrix, dataProc, invert;
  if (top && top.type === 'dict') {
    const d = s.pop().map;
    width = numFrom(d.get('Width'));
    height = numFrom(d.get('Height'));
    matrix = matrixValues(d.get('ImageMatrix'));
    dataProc = d.get('DataSource');
    const dec = d.get('Decode');
    invert = dec && dec.value && dec.value[0] === 1;
  } else {
    dataProc = s.pop();
    matrix = matrixValues(s.pop());
    invert = s.popBool();
    height = s.popInt();
    width = s.popInt();
  }
  if (!width || !height) return;
  const data = collectDataString(s, dataProc);
  if (!data) return;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const col = s.gs.color.map((c) => Math.round(c * 255));
  const rowBytes = Math.ceil(width / 8);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = data.charCodeAt(y * rowBytes + (x >> 3)) || 0;
      let bit = (byte >> (7 - (x & 7))) & 1;
      if (invert) bit = 1 - bit;
      const o = (y * width + x) * 4;
      if (bit === 0) {
        rgba[o] = col[0]; rgba[o + 1] = col[1]; rgba[o + 2] = col[2]; rgba[o + 3] = 255;
      } else {
        rgba[o + 3] = 0;
      }
    }
  }
  blitRGBA(s, rgba, width, height, matrix);
}

function decodeSamples(data, width, height, bits, ncomp) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const maxVal = (1 << bits) - 1;
  const rowBits = width * ncomp * bits;
  const rowBytes = Math.ceil(rowBits / 8);

  const readSample = (byteBase, sampleIndex) => {
    if (bits === 8) return data.charCodeAt(byteBase + sampleIndex) & 0xff;
    if (bits === 16) {
      const i = byteBase + sampleIndex * 2;
      return ((data.charCodeAt(i) & 0xff) << 8) | (data.charCodeAt(i + 1) & 0xff);
    }
    // sub-byte
    const bitPos = sampleIndex * bits;
    const bytePos = byteBase + (bitPos >> 3);
    const shift = 8 - bits - (bitPos & 7);
    const byte = data.charCodeAt(bytePos) & 0xff;
    return (byte >> shift) & maxVal;
  };

  for (let y = 0; y < height; y++) {
    const byteBase = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (ncomp === 1) {
        const g = Math.round((readSample(byteBase, x) / maxVal) * 255);
        rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = 255;
      } else if (ncomp === 3) {
        rgba[o] = Math.round((readSample(byteBase, x * 3) / maxVal) * 255);
        rgba[o + 1] = Math.round((readSample(byteBase, x * 3 + 1) / maxVal) * 255);
        rgba[o + 2] = Math.round((readSample(byteBase, x * 3 + 2) / maxVal) * 255);
        rgba[o + 3] = 255;
      } else if (ncomp === 4) {
        const c = readSample(byteBase, x * 4) / maxVal;
        const m = readSample(byteBase, x * 4 + 1) / maxVal;
        const yy = readSample(byteBase, x * 4 + 2) / maxVal;
        const k = readSample(byteBase, x * 4 + 3) / maxVal;
        const rgb = cmyk2rgb(c, m, yy, k);
        rgba[o] = Math.round(rgb[0] * 255);
        rgba[o + 1] = Math.round(rgb[1] * 255);
        rgba[o + 2] = Math.round(rgb[2] * 255);
        rgba[o + 3] = 255;
      }
    }
  }
  return rgba;
}

function blitImage(s, rgba, width, height, imageMatrix) {
  blitRGBA(s, rgba, width, height, imageMatrix);
}

function blitRGBA(s, rgba, width, height, imageMatrix) {
  const ctx = s.ctx;
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.createImageData !== 'function') {
    s.warn('image: context cannot draw images');
    return;
  }
  // Build an offscreen canvas holding the raster.
  const off = s.options.createCanvas
    ? s.options.createCanvas(width, height)
    : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null);
  if (!off) { s.warn('image: no offscreen canvas available'); return; }
  const octx = off.getContext('2d');
  const idata = octx.createImageData(width, height);
  idata.data.set(rgba);
  octx.putImageData(idata, 0, 0);

  // image space -> user space is inverse(imageMatrix); then user -> device.
  const inv = M.invert(imageMatrix) || M.identity();
  const T = M.mul(s.deviceMatrix(), inv);
  s.painted = true;
  ctx.save();
  ctx.setTransform(T[0], T[1], T[2], T[3], T[4], T[5]);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0);
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ---- small helpers ---------------------------------------------------------

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

function keyName(k) {
  if (k && k.type === 'name') return k.name;
  if (k && k.type === 'str') return k.value;
  if (typeof k === 'number') return '#' + k;
  return String(k);
}

function toNumberLike(v) {
  if (isNum(v)) return v;
  if (v && v.type === 'str') { const n = parseFloat(v.value); return Number.isNaN(n) ? 0 : n; }
  return 0;
}

function valueToDisplay(v) {
  if (isNum(v)) return String(v);
  if (typeof v === 'boolean') return String(v);
  if (v && v.type === 'str') return v.value;
  if (v && v.type === 'name') return v.name;
  if (v === NULL) return 'null';
  return '--nostringval--';
}

function matrixValues(m) {
  if (m && m.type === 'array' && m.value.length >= 6) {
    return m.value.slice(0, 6).map((x) => Number(x) || 0);
  }
  return M.identity();
}
function setMatrixValues(m, vals) {
  if (m && m.type === 'array') { for (let i = 0; i < 6; i++) m.value[i] = vals[i]; }
}

function fontInfo(font) {
  if (font && font.map && font.map.get('__font')) return font.map.get('__font');
  if (font && font.map && font.map.get('FontName')) {
    const n = font.map.get('FontName');
    return { name: n.type === 'name' ? n.name : String(n), size: 12 };
  }
  return { name: '', size: 12 };
}

function numFrom(v) { return isNum(v) ? v : 0; }

function rectPath(s) {
  // Consume either: x y w h  OR  numarray  OR  matrix ... (only simple form)
  const h = s.popNum(); const w = s.popNum(); const y = s.popNum(); const x = s.popNum();
  s.moveto(x, y);
  s.lineto(x + w, y);
  s.lineto(x + w, y + h);
  s.lineto(x, y + h);
  s.closepath();
}

function pathBBoxUser(s) {
  // Return bbox in *user* space by inverse-transforming device path points.
  const inv = M.invert(s.deviceMatrix()) || M.identity();
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const seg of s.path) {
    const pts = [];
    if (seg.op === 'm' || seg.op === 'l') pts.push([seg.x, seg.y]);
    else if (seg.op === 'c') { pts.push([seg.x1, seg.y1], [seg.x2, seg.y2], [seg.x, seg.y]); }
    for (const [dx, dy] of pts) {
      const [ux, uy] = M.applyToPoint(inv, dx, dy);
      minx = Math.min(minx, ux); miny = Math.min(miny, uy);
      maxx = Math.max(maxx, ux); maxy = Math.max(maxy, uy);
    }
  }
  if (minx === Infinity) return [0, 0, 0, 0];
  return [minx, miny, maxx, maxy];
}

function applyColorByComponents(s, nums) {
  if (nums.length === 1) { const g = clamp01(nums[0]); s.gs.color = [g, g, g]; }
  else if (nums.length === 3) s.gs.color = nums.map(clamp01);
  else if (nums.length === 4) s.gs.color = cmyk2rgb(nums[0], nums[1], nums[2], nums[3]);
  else if (nums.length >= 1) { const g = clamp01(nums[0]); s.gs.color = [g, g, g]; }
}
