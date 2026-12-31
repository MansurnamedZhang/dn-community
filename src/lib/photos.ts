export type PhotoFile = File | UniApp.ChooseImageSuccessCallbackResultFile

export function readBytes(file: PhotoFile): Promise<ArrayBuffer> {
  // #ifdef H5
  return (file as File).arrayBuffer()
  // #endif
  // #ifdef MP-WEIXIN
  return new Promise((resolve, reject) => {
    uni.getFileSystemManager().readFile({
      filePath: (file as UniApp.ChooseImageSuccessCallbackResultFile).path,
      success({ data }) {
        if (typeof data === 'string') reject()
        else resolve(data)
      },
      fail: reject,
    })
  })
  // #endif
}

// WeChat temp paths and browser blob URLs can lack an extension.
function photoType(bytes: Uint8Array) {
  const matches = (signature: number[], offset = 0) =>
    signature.every((byte, i) => bytes[i + offset] === byte)
  if (matches([0xff, 0xd8, 0xff])) return 'jpeg'
  if (matches([137, 80, 78, 71, 13, 10, 26, 10])) return 'png'
  if (matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8)) return 'webp'
  throw new Error('仅支持 JPG、PNG 和 WebP 图片')
}

export async function readPhoto(file: PhotoFile) {
  if (file.size >= 1.5 * 1024 * 1024) throw new Error('请选用小于 1.5 MB 的图片')
  const buffer = await readBytes(file)
  const type = photoType(new Uint8Array(buffer))
  const data = 'data:image/' + type + ';base64,' + uni.arrayBufferToBase64(buffer)
  // Keep base64 out of WeChat's view data. Only render the short local path.
  const path = (file as UniApp.ChooseImageSuccessCallbackResultFile).path
  return { path, data }
}

export function releasePhoto(path: string) {
  // #ifdef H5
  if (path.startsWith('blob:')) URL.revokeObjectURL(path)
  // #endif
}
