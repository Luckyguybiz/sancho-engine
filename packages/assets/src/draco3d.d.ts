// Minimal typing of the draco3d decoder (the package ships no types). Only what roblox-mesh.ts uses.
declare module 'draco3d' {
  interface DracoArray { GetValue(i: number): number }
  interface DecoderModule {
    Decoder: new () => {
      DecodeBufferToMesh(buf: unknown, mesh: unknown): { ok(): boolean; error_msg(): string };
      GetAttributeId(mesh: unknown, type: number): number;
      GetAttribute(mesh: unknown, id: number): { num_components(): number };
      GetAttributeFloatForAllPoints(mesh: unknown, attr: unknown, out: DracoArray): boolean;
      GetFaceFromMesh(mesh: unknown, face: number, out: DracoArray): boolean;
    };
    DecoderBuffer: new () => { Init(data: Int8Array, size: number): void };
    Mesh: new () => { num_points(): number; num_faces(): number };
    DracoFloat32Array: new () => DracoArray;
    DracoInt32Array: new () => DracoArray;
    POSITION: number; NORMAL: number; TEX_COORD: number;
    destroy(x: unknown): void;
  }
  const draco3d: { createDecoderModule(opts: object): Promise<DecoderModule> };
  export default draco3d;
}
