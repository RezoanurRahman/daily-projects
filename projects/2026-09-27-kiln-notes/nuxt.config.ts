export default defineNuxtConfig({
  compatibilityDate: '2026-09-27',
  telemetry: false,
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  app: {
    head: {
      htmlAttrs: { lang: 'en' },
      title: 'Kiln Notes',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        {
          name: 'description',
          content:
            'Kiln Notes is a local-first ceramics studio log for planning firings, tracking kiln outcomes, and keeping a calm record of every batch.'
        }
      ]
    }
  },
  runtimeConfig: {
    public: {
      apiBase: ''
    }
  },
  nitro: {
    devProxy: {
      '/api': {
        target: 'http://localhost:3001/api',
        changeOrigin: true
      }
    },
    prerender: {
      crawlLinks: false,
      routes: ['/']
    }
  }
})
