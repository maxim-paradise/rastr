// Frame packing for HTML: 1–8 bits per cell, XOR with the previous frame, deflate, base64.

export const bitsFor = (colors) => Math.max(1, Math.ceil(Math.log2(colors)));

export function packBits(index, bits, out = new Uint8Array(Math.ceil((index.length * bits) / 8))) {
  out.fill(0);
  for (let i = 0, p = 0; i < index.length; i++, p += bits) {
    const v = index[i] << (16 - bits - (p & 7));
    out[p >> 3] |= v >> 8;
    if (v & 255) out[(p >> 3) + 1] |= v & 255;
  }
  return out;
}

export function unpackBits(bytes, bits, out) {
  const mask = (1 << bits) - 1;
  for (let i = 0, p = 0; i < out.length; i++, p += bits)
    out[i] = (((bytes[p >> 3] << 8) | (bytes[(p >> 3) + 1] || 0)) >> (16 - bits - (p & 7))) & mask;
  return out;
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Streaming compression: frames go straight into deflate and do not pile up in memory. */
export class Deflater {
  constructor() {
    const cs = new CompressionStream('deflate-raw');
    this.writer = cs.writable.getWriter();
    this.result = new Response(cs.readable).arrayBuffer();
  }
  write(bytes) { return this.writer.write(bytes); }
  async finish() {
    await this.writer.close();
    return new Uint8Array(await this.result);
  }
}
