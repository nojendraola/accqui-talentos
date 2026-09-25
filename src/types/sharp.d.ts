declare module "sharp" {
  interface ResizeOptions {
    width?: number;
    height?: number;
    fit?: "contain" | "cover" | "fill" | "inside" | "outside";
    withoutEnlargement?: boolean;
  }

  interface Metadata {
    format?: string;
    width?: number;
    height?: number;
  }

  interface OutputInfo {
    width: number;
    height: number;
  }

  interface SharpPipeline {
    metadata(): Promise<Metadata>;
    rotate(): SharpPipeline;
    resize(options: ResizeOptions): SharpPipeline;
    jpeg(options?: { quality?: number }): SharpPipeline;
    png(options?: { compressionLevel?: number }): SharpPipeline;
    webp(options?: { quality?: number }): SharpPipeline;
    toBuffer(): Promise<Buffer>;
    toBuffer(options: { resolveWithObject: true }): Promise<{
      data: Buffer;
      info: OutputInfo;
    }>;
  }

  interface SharpFactory {
    (input: Uint8Array | Buffer): SharpPipeline;
  }

  const sharp: SharpFactory;
  export default sharp;
}
