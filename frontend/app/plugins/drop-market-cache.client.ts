import { defineNuxtPlugin } from '#app'

/** Service workers of older builds kept price answers here. The addresses hold tickers, which belong only in the encrypted file. */
const OLD_CACHE = 'market-data'

export default defineNuxtPlugin(() => {
  if ('caches' in window) void window.caches.delete(OLD_CACHE).catch(() => {})
})
