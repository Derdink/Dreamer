'use strict';

function dimensions(buffer, extension) {
  const ext = String(extension).toLowerCase().replace(/^\./, '');
  if (ext === 'png' && buffer.length >= 24 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
  if (ext === 'gif' && buffer.length >= 10 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) return [buffer.readUInt16LE(6), buffer.readUInt16LE(8)];
  if (ext === 'ico' && buffer.length >= 22 && buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 1) return [buffer[6] || 256, buffer[7] || 256];
  if (ext === 'webp' && buffer.length >= 30 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buffer.toString('ascii', 12, 16);
    if (kind === 'VP8X') return [1 + buffer.readUIntLE(24, 3), 1 + buffer.readUIntLE(27, 3)];
    if (kind === 'VP8L' && buffer[20] === 0x2f) { const a=buffer[21],b=buffer[22],c=buffer[23],d=buffer[24];return [1+a+((b&0x3f)<<8),1+((b>>6)|(c<<2)|((d&0x0f)<<10))]; }
  }
  if (ext === 'jpg' || ext === 'jpeg') {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
    for (let i=2;i+9<buffer.length;) {
      if (buffer[i++] !== 0xff) continue;
      while (buffer[i] === 0xff) i++;
      const marker=buffer[i++];
      if (marker===0xd8||marker===0xd9||(marker>=0xd0&&marker<=0xd7)) continue;
      if (i+2>buffer.length) return null;
      const length=buffer.readUInt16BE(i);if(length<2||i+length>buffer.length)return null;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) return [buffer.readUInt16BE(i+5),buffer.readUInt16BE(i+3)];
      i+=length;
    }
    return null;
  }
  if (ext === 'svg') {
    const text=buffer.toString('utf8');
    if (/<\s*(?:script|foreignObject|iframe|object|embed)\b|\bon[a-z]+\s*=|(?:href|src)\s*=\s*["']\s*(?:https?:|file:|data:|javascript:|\/|\\)|url\s*\(|@import/i.test(text)) return null;
    const width=/\bwidth\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']/i.exec(text),height=/\bheight\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']/i.exec(text),view=/\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i.exec(text);
    const w=Number(width?.[1]||view?.[1]),h=Number(height?.[1]||view?.[2]);return Number.isFinite(w)&&Number.isFinite(h)?[w,h]:null;
  }
  return null;
}

function validateImageBuffer(buffer, extension, maxDimension = 4096, maxPixels = 16_777_216) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 4 * 1024 * 1024) return { ok:false, reason:'Image is empty or exceeds the 4 MB limit.' };
  const size=dimensions(buffer,extension);
  if (!size) return { ok:false, reason:'Image format, dimensions, or SVG safety checks are unsupported.' };
  const [width,height]=size;
  if (!(width>0&&height>0&&width<=maxDimension&&height<=maxDimension&&width*height<=maxPixels)) return { ok:false, reason:'Image dimensions exceed 4096 × 4096 pixels or 16 megapixels.' };
  return { ok:true,width,height };
}

module.exports = { dimensions, validateImageBuffer };
