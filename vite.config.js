import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Link previews (WhatsApp, Instagram) need the share image as an absolute
// URL. Netlify sets URL to the site's address during its build.
const siteUrl = (process.env.URL || process.env.SITE_URL || '').replace(/\/$/, '')
const shareImageUrl = {
  name: 'share-image-url',
  transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', siteUrl),
}

export default defineConfig({
  plugins: [react(), tailwindcss(), shareImageUrl],
  // onnxruntime-web is a large prebuilt bundle; its .wasm files are imported
  // by URL in src/lib/faces.js, so it needs no dev-time pre-bundling.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
