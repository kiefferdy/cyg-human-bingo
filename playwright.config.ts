import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir:'./e2e', workers:1, timeout:150000, expect:{timeout:9000},
  use:{
    baseURL:'http://127.0.0.1:4178', screenshot:'only-on-failure', trace:'retain-on-failure',
    launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH},
  },
  webServer:{
    command:'npm run dev -- --port 4178 --strictPort',
    url:'http://127.0.0.1:4178/api/game', timeout:60000, reuseExistingServer:false,
  },
})
