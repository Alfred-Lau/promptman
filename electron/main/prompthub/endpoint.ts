/** Shared by the HTTP client and saved sessions. Never fall back on invalid overrides. */
export function getApiBaseUrl(): string {
  const raw = process.env.PROMPTHUB_API_BASE_URL?.trim() || 'https://prompt.solokit.run'
  const url = URL.canParse(raw) ? new URL(raw) : null
  if (!url || url.username || url.password || url.search || url.hash ||
      url.hostname === 'your-prompt-hub.example.com' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('请检查 PROMPTHUB_API_BASE_URL，使用 HTTPS 服务地址或本机开发地址')
  }
  return url.origin + url.pathname.replace(/\/+$/, '')
}
