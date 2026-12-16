// The part of the Khronos glTF validator (npm gltf-validator, which ships no types) the tests use.
declare module "gltf-validator" {
  export interface ValidationReport {
    issues: {
      numErrors: number;
      numWarnings: number;
      messages: { code: string; message: string; severity: number; pointer?: string }[];
    };
  }
  export function validateBytes(data: Uint8Array): Promise<ValidationReport>;
}
