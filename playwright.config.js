import { defineConfig, devices } from '@playwright/test';

const LOCAL_URL = 'http://127.0.0.1:8123/';

export default defineConfig({
    testDir: 'e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    reporter: 'list',
    timeout: 60_000,
    use: { baseURL: process.env.BASE_URL ?? LOCAL_URL },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'] },
        { name: 'webkit', use: devices['Desktop Safari'] },
    ],
    webServer: process.env.BASE_URL ? undefined : {
        command: 'python3 -m http.server 8123 --bind 127.0.0.1',
        url: LOCAL_URL,
        stderr: 'ignore',
    },
});
