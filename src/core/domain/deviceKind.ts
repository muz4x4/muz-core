/** What to call a device in a list of backups. An iPad says it is a Mac, but only an iPad has a touch screen. */
export function deviceKind(ua: string, touchPoints: number): string {
  if (ua.includes('iPhone')) return 'iPhone';
  if (ua.includes('iPad') || (ua.includes('Mac') && touchPoints > 1)) return 'iPad';
  if (ua.includes('Android')) return 'Android';
  if (ua.includes('Mac')) return 'Mac';
  return ua.includes('Windows') ? 'Windows' : 'Computer';
}

export const deviceKindHere = (): string => deviceKind(navigator.userAgent, navigator.maxTouchPoints);
