import { webAccountRpc } from './store'

export interface AccountInfo {
  username: string
  hasBackup: boolean
  devices: Array<{ id: string; current: boolean; identityOnly: boolean; label: string; expires: number }>
}

export async function signInWeb(username: string, password: string) {
  await webAccountRpc('signIn', { username, password })
}

export async function recoverWeb(recoveryCode: string, newPassword: string) {
  await webAccountRpc('recover', { recoveryCode, password: newPassword })
}

export async function accountInfo(): Promise<AccountInfo> {
  const info = (await webAccountRpc('info', {})) as AccountInfo
  if (typeof info?.username !== 'string' || !Array.isArray(info.devices))
    throw new Error('请刷新页面后查看登录设备')
  return info
}

async function issue(op: 'setup' | 'change' | 'rotate', fields: Record<string, string>) {
  const reply = (await webAccountRpc(op, fields)) as { backup?: string }
  if (!reply?.backup) throw new Error('未取得备用码，请在账号与安全里重新领取')
  return reply.backup
}

export const setupAccount = (username: string, password: string) => issue('setup', { username, password })
export const changePassword = (currentPassword: string, password: string) =>
  issue('change', { currentPassword, password })
export const rotateBackup = (currentPassword: string) => issue('rotate', { currentPassword })
export async function revokeDevice(id: string) {
  await webAccountRpc('revoke', { id })
}
