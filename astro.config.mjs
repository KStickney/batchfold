import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Static output only. No server, no adapter: the whole site is files.
// The tool does its work in the browser, so hosting stays free and there is
// no backend to attack.
export default defineConfig({
  site: 'https://batchfold.northpointdev.workers.dev',
  output: 'static',
  // sitemap-index.xml + sitemap-0.xml at the site root. 404 never gets an entry.
  integrations: [sitemap({ filter: (page) => !page.includes('/404') })],
  trailingSlash: 'always',
  build: {
    // Small stylesheets go inline, which removes one blocking request.
    inlineStylesheets: 'auto',
  },
  i18n: {
    defaultLocale: 'en',
    // Add a locale here and create src/pages/[lang]/ routes when the content is ready.
    locales: ['en', 'de', 'es', 'pt-br', 'ja'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
});
