declare module 'qrcode/lib/core/qrcode.js' {
  export function create(
    segments: { data: Uint8Array; mode: 'byte' }[],
    options: { errorCorrectionLevel: 'Q' },
  ): { modules: { size: number; data: Uint8Array } }
}
