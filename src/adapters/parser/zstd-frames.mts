import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { createZstdDecompress } from "node:zlib";

const FRAME_MAGIC = 0xfd2fb528;
const BLOCK_MAX = 128 * 1024;

// Node 24 may stop at frame one of a concatenated stream. Give each standard
// frame its own decoder. Read the wire-defined boundaries, never search for a
// magic byte pattern inside compressed data. Memory is bounded by block size.
export async function* decodedZstdFrames(
  file: string,
  signal?: AbortSignal,
  progress?: (bytes: number) => void,
): AsyncGenerator<Buffer> {
  const handle = await open(file, "r");
  let pos = 0;
  try {
    const length = (await handle.stat()).size;
    // Small frame headers and block lengths used to cost one OS read each.
    // Never mutate a slab once any part has been handed to a decoder.
    let slab:Buffer=Buffer.alloc(0),start=0;
    async function read(size: number) {
      signal?.throwIfAborted();
      if (pos + size > length) throw new TypeError("Incomplete Zstandard frame");
      if(pos+size>start+slab.length){
        start=pos;
        const chunk=Buffer.allocUnsafe(Math.min(length-pos,Math.max(size,pos===0?32768:512*1024)));
        let filled=0;
        while(filled<size){
          const {bytesRead}=await handle.read(chunk,filled,chunk.length-filled,pos+filled);
          if(!bytesRead)throw new TypeError("Incomplete Zstandard frame");
          filled+=bytesRead;
        }
        slab=chunk.subarray(0,filled);
      }
      const data=slab.subarray(pos-start,pos-start+size);
      pos+=size;
      progress?.(pos);
      return data;
    }
    while (pos < length) {
      const magic = await read(4),
        version = magic.readUInt32LE();
      if (version >= 0x184d2a50 && version <= 0x184d2a5f) {
        const skip = (await read(4)).readUInt32LE();
        if (pos + skip > length) throw new TypeError("Incomplete skippable Zstandard frame");
        pos += skip;
        progress?.(pos);
        continue;
      }
      if (version !== FRAME_MAGIC) throw new TypeError("Invalid Zstandard frame");
      async function* encodedFrame() {
        yield magic;
        const descriptor = await read(1),
          flags = descriptor[0]!;
        if (flags & 8) throw new TypeError("Invalid Zstandard header");
        yield descriptor;
        const single = Boolean(flags & 32),
          sizeFlag = flags >>> 6;
        const headerSize = (single ? 0 : 1) + [0, 1, 2, 4][flags & 3]! + [single ? 1 : 0, 2, 4, 8][sizeFlag]!;
        if (headerSize) yield await read(headerSize);
        let last = false;
        while (!last) {
          const header = await read(3),
            bits = header.readUIntLE(0, 3),
            type = (bits >>> 1) & 3,
            size = bits >>> 3;
          if (type === 3 || size > BLOCK_MAX) throw new TypeError("Invalid Zstandard block");
          last = Boolean(bits & 1);
          yield header;
          const stored = type === 1 ? 1 : size;
          if (stored) yield await read(stored);
        }
        if (flags & 4) yield await read(4);
      }
      const input = Readable.from(encodedFrame()),
        decoder = createZstdDecompress({chunkSize:128*1024});
      input.on("error", (error) => decoder.destroy(error));
      input.pipe(decoder);
      try {
        for await (const chunk of decoder) yield chunk as Buffer;
      } finally {
        input.destroy();
        decoder.destroy();
      }
    }
  } finally {
    await handle.close();
  }
}
