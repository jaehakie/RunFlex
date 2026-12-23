self.addEventListener('push', (event) => {
  let data
  try { data = event.data?.json() } catch { return }
  if (!data || !['proposal', 'workout'].includes(data.kind) || typeof data.tag !== 'string' || !/^[a-f0-9]{64}$/.test(data.tag)) return
  const ko = data.lang === 'ko'
  const body = data.kind === 'proposal'
    ? (ko ? '새 변경안이 있어요. RunFlex에서 검토해 보세요.' : 'A new suggestion is ready to review.')
    : (ko ? '곧 운동 준비를 시작할 시간이에요.' : 'It is nearly time to get ready for your run.')
  event.waitUntil(self.registration.showNotification('RunFlex', { body, icon: '/pwa-192x192.png', tag: `runflex-${data.tag}` }))
})

self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag?.startsWith('runflex-')) return
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    const existing = clients.find((client) => client.url.startsWith(self.location.origin + '/'))
    return existing?.focus() ?? self.clients.openWindow('/')
  }))
})
