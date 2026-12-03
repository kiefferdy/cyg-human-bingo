import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(({command}) => ({
  plugins: [react(), cloudflare({
    persistState: command === 'serve' && process.env.CYG_TEST_STATE ? {path:process.env.CYG_TEST_STATE} : true,
  })],
}))
