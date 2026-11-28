export type BuyerOrderAccess = {
  orderId: string
  token: string
}

const STORAGE_KEY = 'beauty-therapy-order-access'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TOKEN_PATTERN = /^[0-9a-f]{64}$/i

export function getBuyerOrderAccessTokens(): BuyerOrderAccess[] {
  if (typeof window === 'undefined') return []

  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(stored)) return []

    return stored
      .filter(
        (entry): entry is BuyerOrderAccess =>
          entry &&
          typeof entry.orderId === 'string' &&
          UUID_PATTERN.test(entry.orderId) &&
          typeof entry.token === 'string' &&
          TOKEN_PATTERN.test(entry.token),
      )
      .slice(-100)
  } catch (error) {
    console.error('Could not read local order access tokens', error)
    return []
  }
}

export function getBuyerOrderAccessToken(orderId: string) {
  return getBuyerOrderAccessTokens().find((entry) => entry.orderId === orderId)?.token ?? null
}

export function saveBuyerOrderAccessToken(orderId: string, token: string) {
  if (typeof window === 'undefined' || !UUID_PATTERN.test(orderId) || !TOKEN_PATTERN.test(token)) {
    throw new Error('Invalid order access token response')
  }

  const entries = getBuyerOrderAccessTokens().filter((entry) => entry.orderId !== orderId)
  entries.push({ orderId, token })
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-100)))
}
