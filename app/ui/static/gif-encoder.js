// Minimal animated GIF (GIF89a) encoder, no dependencies. Used by viewer-export.js.
// Colours are mapped to a fixed 256-entry palette (a 6x7x6 RGB cube plus 4 greys); frames are
// LZW-compressed with the standard variable-width code (8-bit minimum code size). The LZW loop
// follows the reference structure used by omggif (MIT), written out here.
(function () {
    "use strict";

    const PALETTE = (() => {
        const p = new Uint8Array(256 * 3);
        let k = 0;
        for (let r = 0; r < 6; r++)
            for (let g = 0; g < 7; g++)
                for (let b = 0; b < 6; b++) {
                    p[k++] = Math.round(r * 255 / 5); p[k++] = Math.round(g * 255 / 6); p[k++] = Math.round(b * 255 / 5);
                }
        for (const v of [40, 96, 160, 224]) { p[k++] = v; p[k++] = v; p[k++] = v; }  // 252..255
        return p;
    })();

    // RGBA pixels -> palette indices (nearest cube colour; dark near-greys use the extra greys)
    function quantize(rgba) {
        const n = rgba.length / 4;
        const out = new Uint8Array(n);
        for (let i = 0, j = 0; i < n; i++, j += 4) {
            const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
            out[i] = Math.round(r * 5 / 255) * 42 + Math.round(g * 6 / 255) * 6 + Math.round(b * 5 / 255);
            const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
            if (hi - lo < 12 && hi > 20 && hi < 236) {
                // nearer to one of the extra greys than to the cube?
                const cube = Math.round(hi * 5 / 255) * 51;
                let best = -1, d = Math.abs(cube - hi);
                [40, 96, 160, 224].forEach((v, k) => { if (Math.abs(v - hi) < d) { d = Math.abs(v - hi); best = k; } });
                if (best >= 0) out[i] = 252 + best;
            }
        }
        return out;
    }

    class ByteBuffer {
        constructor() { this.buf = new Uint8Array(1 << 16); this.len = 0; }
        byte(v) {
            if (this.len === this.buf.length) { const b = new Uint8Array(this.buf.length * 2); b.set(this.buf); this.buf = b; }
            this.buf[this.len++] = v & 0xff;
        }
        bytes(arr) { for (let i = 0; i < arr.length; i++) this.byte(arr[i]); }
        u16(v) { this.byte(v); this.byte(v >> 8); }
        ascii(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
        result() { return this.buf.slice(0, this.len); }
    }

    // LZW-compress palette indices into GIF data sub-blocks
    function lzwBlocks(out, indices, minCodeSize) {
        out.byte(minCodeSize);
        const clearCode = 1 << minCodeSize, eoiCode = clearCode + 1;
        let codeSize = minCodeSize + 1, nextCode = eoiCode + 1;
        let table = new Map();
        const block = new Uint8Array(255);
        let blockLen = 0, cur = 0, curBits = 0;
        const flushBlock = () => { out.byte(blockLen); out.bytes(block.subarray(0, blockLen)); blockLen = 0; };
        const emit = (code) => {
            cur |= code << curBits;
            curBits += codeSize;
            while (curBits >= 8) {
                block[blockLen++] = cur & 0xff;
                if (blockLen === 255) flushBlock();
                cur >>>= 8;
                curBits -= 8;
            }
        };
        emit(clearCode);
        let prefix = indices[0];
        for (let i = 1; i < indices.length; i++) {
            const k = indices[i];
            const key = (prefix << 8) | k;
            const found = table.get(key);
            if (found !== undefined) { prefix = found; continue; }
            emit(prefix);
            if (nextCode === 4096) {          // table full: reset
                emit(clearCode);
                nextCode = eoiCode + 1;
                codeSize = minCodeSize + 1;
                table = new Map();
            } else {
                if (nextCode >= (1 << codeSize)) codeSize++;
                table.set(key, nextCode++);
            }
            prefix = k;
        }
        emit(prefix);
        emit(eoiCode);
        if (curBits > 0) { block[blockLen++] = cur & 0xff; if (blockLen === 255) flushBlock(); }
        if (blockLen) flushBlock();
        out.byte(0);  // block terminator
    }

    class GifEncoder {
        constructor(width, height) {
            this.w = width; this.h = height;
            this.out = new ByteBuffer();
            const o = this.out;
            o.ascii("GIF89a");
            o.u16(width); o.u16(height);
            o.byte(0xf7);   // global colour table, 8-bit colour resolution, 256 entries
            o.byte(0); o.byte(0);
            o.bytes(PALETTE);
            // loop forever (NETSCAPE2.0 application extension)
            o.byte(0x21); o.byte(0xff); o.byte(11); o.ascii("NETSCAPE2.0"); o.byte(3); o.byte(1); o.u16(0); o.byte(0);
        }

        // rgba: Uint8ClampedArray of width*height*4; delayCs: frame time in 1/100 s
        addFrame(rgba, delayCs) {
            const o = this.out;
            o.byte(0x21); o.byte(0xf9); o.byte(4); o.byte(0x04); o.u16(delayCs); o.byte(0); o.byte(0);  // graphic control
            o.byte(0x2c); o.u16(0); o.u16(0); o.u16(this.w); o.u16(this.h); o.byte(0);                   // image descriptor
            lzwBlocks(o, quantize(rgba), 8);
        }

        finish() { this.out.byte(0x3b); return this.out.result(); }
    }

    window.GifEncoder = GifEncoder;
    window.GifEncoder.PALETTE = PALETTE;
    window.GifEncoder.quantize = quantize;
})();
