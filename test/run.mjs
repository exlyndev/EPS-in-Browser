// Minimal test runner (no dependencies).
import { Scanner } from '../src/scanner.js';
import * as M from '../src/matrix.js';
import { parseEPS } from '../src/eps.js';
import { renderToCanvas } from '../src/index.js';
import { createMockCanvas } from './mock-canvas.mjs';

let passed = 0;
let failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log(' FAIL ' + name + (extra ? '  -> ' + extra : '')); }
}
function approx(a, b, eps = 1e-6) { return Math.abs(a - b) < eps; }

// ---------------------------------------------------------------- scanner
{
  const sc = new Scanner('1 2.5 -3 true (hi\\)there) /Name {1 add} [1 2] <4869>');
  const toks = [];
  let t;
  while ((t = sc.nextToken()) !== null) toks.push(t);
  ok('scanner: number int', toks[0].type === 'num' && toks[0].value === 1);
  ok('scanner: number real', toks[1].type === 'num' && approx(toks[1].value, 2.5));
  ok('scanner: negative', toks[2].value === -3);
  ok('scanner: bool', toks[3].type === 'bool' && toks[3].value === true);
  ok('scanner: string w/ escaped paren', toks[4].type === 'str' && toks[4].value === 'hi)there');
  ok('scanner: literal name', toks[5].type === 'lit' && toks[5].name === 'Name');
  ok('scanner: procedure', toks[6].type === 'proc' && toks[6].value.length === 2);
  ok('scanner: hex string', toks.some((x) => x.type === 'str' && x.value === 'Hi'));
}

// ---------------------------------------------------------------- radix + ascii85
{
  const sc = new Scanner('16#FF 8#17');
  ok('scanner: radix hex', sc.nextToken().value === 255);
  ok('scanner: radix octal', sc.nextToken().value === 15);
}

// ---------------------------------------------------------------- matrix
{
  const m = M.mul([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 5]);
  const p = M.applyToPoint(m, 1, 1);
  ok('matrix: scale∘translate', approx(p[0], 12) && approx(p[1], 12), p.join(','));
  const inv = M.invert([2, 0, 0, 2, 3, 4]);
  const q = M.applyToPoint(inv, M.applyToPoint([2, 0, 0, 2, 3, 4], 7, 9)[0], M.applyToPoint([2, 0, 0, 2, 3, 4], 7, 9)[1]);
  ok('matrix: invert round-trip', approx(q[0], 7) && approx(q[1], 9), q.join(','));
}

// ---------------------------------------------------------------- bbox parse
{
  const eps = '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 10 20 110 220\n%%HiResBoundingBox: 10.0 20.0 110.5 220.5\n';
  const r = parseEPS(eps);
  ok('eps: BoundingBox', JSON.stringify(r.boundingBox) === '[10,20,110,220]');
  ok('eps: HiResBoundingBox', r.hiResBoundingBox[2] === 110.5);
}

// ---------------------------------------------------------------- render filled rect
{
  const eps = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%BoundingBox: 0 0 100 100',
    'newpath 0 0 moveto 100 0 lineto 100 100 lineto 0 100 lineto closepath',
    '1 0 0 setrgbcolor fill',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  const ctx = res.canvas._ctx;
  ok('render: canvas sized to bbox', res.width === 100 && res.height === 100);
  const fillOp = ctx.first('fill');
  ok('render: one fill happened', ctx.count('fill') === 1);
  ok('render: fill color red', fillOp && fillOp[1] === 'rgb(255,0,0)', fillOp && fillOp[1]);
  // device coords: y is flipped (0,0)->(0,100) ; (100,100)->(100,0)
  const path = fillOp[3];
  ok('render: moveTo flipped', path[0][0] === 'm' && path[0][1] === 0 && path[0][2] === 100, JSON.stringify(path[0]));
  ok('render: third pt flipped', path[2][1] === 100 && path[2][2] === 0, JSON.stringify(path[2]));
  ok('render: closepath present', path.some((p) => p[0] === 'h'));
  ok('render: painted flag', res.painted === true);
}

// ---------------------------------------------------------------- stroke + transform + curve
{
  const eps = [
    '%%BoundingBox: 0 0 200 200',
    '2 setlinewidth',
    'gsave 2 2 scale',
    'newpath 10 10 moveto 20 10 20 20 10 20 curveto stroke',
    'grestore',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  const ctx = res.canvas._ctx;
  const strokeOp = ctx.first('stroke');
  ok('render: stroke happened', ctx.count('stroke') === 1);
  // linewidth 2 under 2x scale -> 4 device px
  ok('render: linewidth scaled by CTM', approx(strokeOp[2], 4), strokeOp && strokeOp[2]);
  ok('render: bezier recorded', strokeOp[3].some((p) => p[0] === 'c'));
}

// ---------------------------------------------------------------- Illustrator-style prolog abbreviations
{
  const eps = [
    '%%BoundingBox: 0 0 50 50',
    '/m { moveto } bind def',
    '/l { lineto } bind def',
    '/f { fill } bind def',
    '0 setgray',
    '5 5 m 45 5 l 45 45 l 5 45 l closepath f',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  ok('render: user-defined operators fill', res.canvas._ctx.count('fill') === 1);
}

// ---------------------------------------------------------------- for loop
{
  const eps = [
    '%%BoundingBox: 0 0 100 100',
    '0 10 90 { /x exch def x 0 moveto x 100 lineto stroke } for',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  ok('render: for-loop stroked 10 lines', res.canvas._ctx.count('stroke') === 10, res.canvas._ctx.count('stroke'));
}

// ---------------------------------------------------------------- unknown operator does not abort
{
  const eps = [
    '%%BoundingBox: 0 0 10 10',
    'someUndefinedThing',
    '0 0 moveto 10 10 lineto stroke',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  ok('render: survives unknown operator', res.canvas._ctx.count('stroke') === 1);
  ok('render: recorded a warning', res.warnings.some((w) => /undefined/.test(w)));
}

// ---------------------------------------------------------------- auto fallback to preview
{
  // EPS that draws nothing, but carries an EPSI preview (2x2, 8-bit gray).
  const eps = [
    '%%BoundingBox: 0 0 2 2',
    '%%BeginPreview: 2 2 8 2',
    '% 00FF',
    '% FF00',
    '%%EndPreview',
    'showpage',
  ].join('\n');
  const res = renderToCanvas(eps, { createCanvas: createMockCanvas, background: null });
  ok('render: fell back to preview', res.usedPreview === true);
  ok('render: preview canvas sized', res.width === 2 && res.height === 2);
}

// ------------------------------------------------- real Illustrator EPS (if present)
{
  const fs = await import('node:fs');
  const path = new URL('./10001234.eps', import.meta.url);
  if (fs.existsSync(path)) {
    const bytes = fs.readFileSync(path);
    const res = renderToCanvas(bytes, { createCanvas: createMockCanvas, background: '#ffffff', scale: 0.1 });
    const ctx = res.canvas._ctx;
    const bb = res.boundingBox;
    ok('illustrator: bbox parsed (HiRes preferred)',
      bb[0] === 0 && bb[1] === 0 && bb[2] === 4800 && approx(bb[3], 2676.2458, 1e-3), JSON.stringify(bb));
    ok('illustrator: produced marks', res.painted === true);
    ok('illustrator: multiple fills (AGM `f`)', ctx.count('fill') >= 5, ctx.count('fill'));
    ok('illustrator: clip applied (AGM `clp`)', ctx.count('clip') >= 1);
    ok('illustrator: did not fall back to preview', res.usedPreview === false);
  } else {
    console.log('  --  illustrator EPS fixture not present, skipping');
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
