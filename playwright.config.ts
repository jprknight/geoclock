import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'http://127.0.0.1:4173/geoclock/', ...devices['Desktop Chrome'], timezoneId: 'America/New_York' },
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort --base /geoclock/',
    url: 'http://127.0.0.1:4173/geoclock/',
    reuseExistingServer: false,
  },
});
