// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@nuxt/eslint', '@nuxt/ui', '@vueuse/nuxt', '@pinia/nuxt', '@pinia-plugin-persistedstate/nuxt', '@vite-pwa/nuxt'],

  components: [{ path: '~/components', pathPrefix: false }],

  devtools: {
    // Off in the browser tests: with a large file, the devtools copy the whole store at each change.
    enabled: process.env.E2E !== '1',
  },

  css: ['~/assets/css/main.css'],

  app: {
    head: {
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
    pageTransition: {
      name: 'page',
      mode: 'out-in',
    },
  },

  colorMode: {
    classSuffix: '',
  },

  routeRules: {
    '/': { prerender: true },
  },

  pwa: {
    registerType: 'prompt',
    manifest: {
      name: 'iFolio',
      short_name: 'iFolio',
      description: 'Private portfolio tracker — all data encrypted at rest',
      theme_color: '#059669',
      background_color: '#ffffff',
      display: 'standalone',
      start_url: '/',
      scope: '/',
      icons: [
        {
          src: '/icon-192x192.png',
          sizes: '192x192',
          type: 'image/png',
        },
        {
          src: '/icon-512x512.png',
          sizes: '512x512',
          type: 'image/png',
        },
      ],
    },
    workbox: {
      navigateFallback: '/',
      navigateFallbackAllowlist: [/./],
      // No rule for the Worker: a saved answer would hide that a source did not answer, and would keep tickers outside the encrypted file.
      globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,woff,ttf}'],
    },
  },

  icon: {
    // The live site has no server to ask for an icon. The default scan reads no .ts files.
    clientBundle: {
      scan: { globInclude: ['app/**/*.{vue,ts}'] },
    },
  },

  compatibilityDate: '2025-01-15',

  runtimeConfig: {
    public: {
      workerUrl: 'https://worker.mrkannah.workers.dev',
    },
  },

  eslint: {
    config: {
      stylistic: false,
    },
  },
  vite: {
    optimizeDeps: {
      // A dependency that the dev server finds late makes it reload the page, and a reload locks the open file.
      include: ['@vue/devtools-core', '@vue/devtools-kit', '@tanstack/table-core', 'errx', 'vue3-apexcharts'],
    },
  },
})
