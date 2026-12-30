import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'

// Keep the download in sync with the extension, without shipping the repository.
const fileName = 'TrustLens-extension.zip'
function extensionZip() {
  const files = [
    'manifest.json', 'background.js', 'popup.html', 'popup.js', 'popup.css',
    'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png',
    'fonts/kalam-latin-700-normal.woff2', 'fonts/patrick-hand-latin-400-normal.woff2',
    'fonts/Kalam-LICENSE.txt', 'fonts/PatrickHand-LICENSE.txt',
  ]
  const entries = files.map(file => [
    'extension/' + file, readFileSync(new URL('../extension/' + file, import.meta.url)),
  ])
  return zipSync(Object.fromEntries(entries), { level: 1 })
}

export default defineConfig({
  plugins: [react(), {
    name: 'trustlens-extension',
    configureServer(server) {
      server.middlewares.use('/' + fileName, (_req, res) => {
        res.setHeader('Content-Type', 'application/zip')
        res.setHeader('Content-Disposition', 'attachment; filename="' + fileName + '"')
        res.end(extensionZip())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: extensionZip() })
    },
  }],
})
