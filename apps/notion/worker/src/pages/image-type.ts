export interface ImageType {
  extension: 'png' | 'jpg' | 'gif' | 'webp' | 'avif';
  mime: string;
  /** Pixels, as displayed. Absent when finding out takes more than a look at the header. */
  size?: { width: number; height: number };
}

/** Recognises the formats that both browsers and Notion's uploads accept, by content and not by name. */
export function imageType(data: Buffer): ImageType | undefined {
  const at = (offset: number, magic: string) =>
    data.toString('latin1', offset, offset + magic.length) === magic;
  try {
    if (at(0, '\x89PNG\r\n\x1a\n')) {
      const size = { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
      return { extension: 'png', mime: 'image/png', size };
    }
    if (at(0, 'GIF87a') || at(0, 'GIF89a')) {
      const size = { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
      return { extension: 'gif', mime: 'image/gif', size };
    }
    if (at(0, '\xff\xd8\xff')) return { extension: 'jpg', mime: 'image/jpeg', size: jpeg(data) };
    if (at(0, 'RIFF') && at(8, 'WEBP'))
      return { extension: 'webp', mime: 'image/webp', size: webp(data) };
    if (at(4, 'ftypavif')) return { extension: 'avif', mime: 'image/avif' };
  } catch {
    // Cut short.
  }
  return undefined;
}

function jpeg(data: Buffer): ImageType['size'] {
  for (let at = 2; at + 9 < data.length && data[at] === 0xff; at += 2 + data.readUInt16BE(at + 2)) {
    const marker = data[at + 1]!;
    // Exif may say that the picture is to be turned.
    if (marker === 0xe1 && data.toString('latin1', at + 4, at + 8) === 'Exif') return undefined;
    // SOF0 to SOF15, without the three that mean something else.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
  }
  return undefined;
}

function webp(data: Buffer): ImageType['size'] {
  switch (data.toString('latin1', 12, 16)) {
    case 'VP8 ':
      return {
        width: data.readUInt16LE(26) & 0x3fff,
        height: data.readUInt16LE(28) & 0x3fff,
      };
    case 'VP8L': {
      const bits = data.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      // Bit 3 announces Exif, which may turn the picture.
      if (data[20]! & 0x08) return undefined;
      return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 };
    default:
      return undefined;
  }
}
