// Streaming PostScript scanner.
//
// Operates over a latin1 string (each char code == one source byte, so binary
// data survives round-tripping). The interpreter pulls tokens one at a time,
// which lets operators such as `image` read raw bytes straight from the stream
// via readBytes().

const WHITESPACE = new Set([0, 9, 10, 12, 13, 32]); // NUL TAB LF FF CR SPACE
const DELIM = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));

function isWhite(c) {
  return WHITESPACE.has(c);
}
function isDelim(c) {
  return DELIM.has(c);
}
function isRegular(c) {
  return !isWhite(c) && !isDelim(c);
}

export class Scanner {
  constructor(str) {
    this.s = str;
    this.pos = 0;
    this.len = str.length;
  }

  eof() {
    return this.pos >= this.len;
  }

  _skipWhite() {
    while (this.pos < this.len) {
      const c = this.s.charCodeAt(this.pos);
      if (c === 37 /* % */) {
        // comment to end of line
        this.pos++;
        while (this.pos < this.len) {
          const cc = this.s.charCodeAt(this.pos);
          this.pos++;
          if (cc === 10 || cc === 13) break;
        }
        continue;
      }
      if (isWhite(c)) {
        this.pos++;
        continue;
      }
      break;
    }
  }

  // Read n raw bytes (as a latin1 string). Used by image-data operators.
  readBytes(n) {
    const out = this.s.substr(this.pos, n);
    this.pos += out.length;
    return out;
  }

  // Skip a single delimiter byte (typically the whitespace after a binary
  // token count) — PostScript's readstring semantics.
  skipByte() {
    this.pos++;
  }

  nextToken() {
    this._skipWhite();
    if (this.pos >= this.len) return null;
    const c = this.s.charCodeAt(this.pos);

    // Literal / immediate names
    if (c === 47 /* / */) {
      this.pos++;
      let immediate = false;
      if (this.s.charCodeAt(this.pos) === 47) {
        immediate = true;
        this.pos++;
      }
      const name = this._readRegular();
      return { type: 'lit', name, immediate };
    }

    // Procedure
    if (c === 123 /* { */) {
      this.pos++;
      return this._readProcedure();
    }
    if (c === 125 /* } */) {
      this.pos++;
      return { type: 'exec', name: '}' }; // stray — caller handles
    }

    // Array brackets are ordinary executable names
    if (c === 91 /* [ */) {
      this.pos++;
      return { type: 'exec', name: '[' };
    }
    if (c === 93 /* ] */) {
      this.pos++;
      return { type: 'exec', name: ']' };
    }

    // Strings
    if (c === 40 /* ( */) {
      return this._readString();
    }
    if (c === 60 /* < */) {
      if (this.s.charCodeAt(this.pos + 1) === 126 /* ~ */) {
        return this._readAscii85();
      }
      return this._readHexString();
    }
    if (c === 62 /* > */) {
      // stray '>' — treat as name
      this.pos++;
      return { type: 'exec', name: '>' };
    }

    // Regular token: number or name
    const tok = this._readRegular();
    const num = parseNumber(tok);
    if (num !== null) return { type: 'num', value: num };
    if (tok === 'true') return { type: 'bool', value: true };
    if (tok === 'false') return { type: 'bool', value: false };
    if (tok === 'null') return { type: 'null' };
    return { type: 'exec', name: tok };
  }

  _readRegular() {
    const start = this.pos;
    while (this.pos < this.len && isRegular(this.s.charCodeAt(this.pos))) {
      this.pos++;
    }
    return this.s.slice(start, this.pos);
  }

  _readProcedure() {
    const body = [];
    while (true) {
      this._skipWhite();
      if (this.pos >= this.len) break;
      const c = this.s.charCodeAt(this.pos);
      if (c === 125 /* } */) {
        this.pos++;
        break;
      }
      const t = this.nextToken();
      if (t === null) break;
      body.push(t);
    }
    return { type: 'proc', value: body };
  }

  _readString() {
    // assumes current char is '('
    this.pos++; // consume (
    let depth = 1;
    let out = '';
    while (this.pos < this.len) {
      let c = this.s.charCodeAt(this.pos++);
      if (c === 92 /* backslash */) {
        const e = this.s.charCodeAt(this.pos++);
        switch (e) {
          case 110: out += '\n'; break; // n
          case 114: out += '\r'; break; // r
          case 116: out += '\t'; break; // t
          case 98: out += '\b'; break; // b
          case 102: out += '\f'; break; // f
          case 92: out += '\\'; break;
          case 40: out += '('; break;
          case 41: out += ')'; break;
          case 13: // line continuation \CRLF or \CR
            if (this.s.charCodeAt(this.pos) === 10) this.pos++;
            break;
          case 10: // \LF continuation
            break;
          default:
            if (e >= 48 && e <= 55) {
              // up to 3 octal digits
              let oct = e - 48;
              for (let k = 0; k < 2; k++) {
                const d = this.s.charCodeAt(this.pos);
                if (d >= 48 && d <= 55) {
                  oct = oct * 8 + (d - 48);
                  this.pos++;
                } else break;
              }
              out += String.fromCharCode(oct & 0xff);
            } else {
              out += String.fromCharCode(e);
            }
        }
      } else if (c === 40 /* ( */) {
        depth++;
        out += '(';
      } else if (c === 41 /* ) */) {
        depth--;
        if (depth === 0) break;
        out += ')';
      } else {
        out += String.fromCharCode(c);
      }
    }
    return { type: 'str', value: out };
  }

  _readHexString() {
    this.pos++; // consume <
    let hex = '';
    while (this.pos < this.len) {
      const c = this.s.charCodeAt(this.pos++);
      if (c === 62 /* > */) break;
      if (
        (c >= 48 && c <= 57) ||
        (c >= 65 && c <= 70) ||
        (c >= 97 && c <= 102)
      ) {
        hex += String.fromCharCode(c);
      }
      // ignore whitespace / other
    }
    if (hex.length % 2 === 1) hex += '0';
    let out = '';
    for (let i = 0; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
    }
    return { type: 'str', value: out };
  }

  _readAscii85() {
    this.pos += 2; // consume <~
    let out = '';
    let tuple = 0;
    let count = 0;
    while (this.pos < this.len) {
      const c = this.s.charCodeAt(this.pos++);
      if (c === 126 /* ~ */) {
        if (this.s.charCodeAt(this.pos) === 62) this.pos++; // >
        break;
      }
      if (isWhite(c)) continue;
      if (c === 122 /* z */ && count === 0) {
        out += '\0\0\0\0';
        continue;
      }
      if (c < 33 || c > 117) continue;
      tuple = tuple * 85 + (c - 33);
      count++;
      if (count === 5) {
        out += String.fromCharCode(
          (tuple >>> 24) & 0xff,
          (tuple >>> 16) & 0xff,
          (tuple >>> 8) & 0xff,
          tuple & 0xff
        );
        tuple = 0;
        count = 0;
      }
    }
    if (count > 0) {
      for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
      const bytes = [
        (tuple >>> 24) & 0xff,
        (tuple >>> 16) & 0xff,
        (tuple >>> 8) & 0xff,
      ];
      for (let k = 0; k < count - 1; k++) out += String.fromCharCode(bytes[k]);
    }
    return { type: 'str', value: out };
  }
}

function parseNumber(tok) {
  if (tok.length === 0) return null;
  // Radix numbers: base#digits
  const radix = /^(\d+)#([0-9a-zA-Z]+)$/.exec(tok);
  if (radix) {
    const base = parseInt(radix[1], 10);
    if (base >= 2 && base <= 36) {
      const v = parseInt(radix[2], base);
      if (!Number.isNaN(v)) return v;
    }
    return null;
  }
  // Standard integer or real (incl. exponent, leading +/-, .5, 5.)
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(tok)) {
    const v = parseFloat(tok);
    if (!Number.isNaN(v)) return v;
  }
  return null;
}
