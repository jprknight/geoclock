import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'http://127.0.0.1:4173/earth-sunlight-map/', ...devices['Desktop Chrome'], timezoneId: 'America/New_York' },
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort --base /earth-sunlight-map/',
    url: 'http://127.0.0.1:4173/earth-sunlight-map/',
    reuseExistingServer: false,
  },
});
