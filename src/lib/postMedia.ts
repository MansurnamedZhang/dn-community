import { readBytes, type PhotoFile } from './photos'
import { completeVideo } from './postPlayback'

export const mediaLimit = 5 * 1024 * 1024
export const photoLimit = 1.5 * 1024 * 1024

export function encodedSize(url: string) {
  const index = url.indexOf(';base64,')
  return index < 0
    ? 0
    : ((url.length - index - 8) / 4) * 3 - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0)
}
export function fileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? Math.max(1, Math.ceil(bytes / 1024)) + ' KB'
    : (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
export function isClip(file: PhotoFile) {
  const source = file as File
  return /^video\//i.test(source.type || '') || /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(source.name || '')
}
export async function readClip(file: PhotoFile) {
  if (file.size > mediaLimit) throw new Error('视频不能超过 5 MB，请剪短后再试')
  const buffer = await readBytes(file)
  const head = new Uint8Array(buffer)
  if (head.byteLength > mediaLimit) throw new Error('视频不能超过 5 MB，请剪短后再试')
  if (
    head.length < 32 ||
    !completeVideo(buffer, true) ||
    ![102, 116, 121, 112].every((v, i) => head[i + 4] === v) ||
    [113, 116, 32, 32].every((v, i) => head[i + 8] === v)
  )
    throw new Error('仅支持完整非分片 MP4，建议使用 H.264 编码')
  const data = 'data:video/mp4;base64,' + uni.arrayBufferToBase64(buffer)
  let path = (file as UniApp.ChooseImageSuccessCallbackResultFile).path
  // #ifdef H5
  path = URL.createObjectURL(new Blob([buffer], { type: 'video/mp4' }))
  // #endif
  return { data, path, bytes: head.byteLength }
}
