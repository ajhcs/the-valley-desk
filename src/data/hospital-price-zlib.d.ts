// Subset of the nodejs_compat APIs used by the Worker.
declare module "node:buffer" {
  export const Buffer: {
    from(encoded: string, encoding: "base64"): {
      readonly length: number;
      readUIntLE(offset: number, bytes: number): number;
      readUInt16LE(offset: number): number;
      toString(encoding: "hex", start: number, end: number): string;
    };
  };
}

declare module "node:zlib" {
  const zlib: {
    zstdDecompressSync?: (bytes: Uint8Array, options: { maxOutputLength: number }) => Uint8Array;
  };
  export default zlib;
}
