type Bytes = Uint8Array<ArrayBuffer>;

/** Safari has had it since 16.4. Without it a backup is only bigger. */
export const canZip = (): boolean => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function through(bytes: Bytes, stream: GenericTransformStream): Promise<Bytes> {
  const result = new Response(stream.readable as ReadableStream<Bytes>).arrayBuffer();
  const writer = (stream.writable as WritableStream<Bytes>).getWriter();
  // If it is damaged, both sides fail. The reader's reason is the one that is told.
  void writer.write(bytes).catch(() => undefined);
  void writer.close().catch(() => undefined);
  return new Uint8Array(await result);
}
export const zip = (bytes: Bytes): Promise<Bytes> => through(bytes, new CompressionStream('gzip'));
export const unzip = (bytes: Bytes): Promise<Bytes> => through(bytes, new DecompressionStream('gzip'));
