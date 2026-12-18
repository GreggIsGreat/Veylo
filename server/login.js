const path = require('path');
const { chromium } = require('playwright');

const PROFILE_DIR = path.join(__dirname, '.tiktok-profile');

(async () => {
  console.log('Opening Chromium so you can log in to TikTok...');
  console.log('Once logged in, close the browser window to save your session.');

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    channel: 'chromium',
    viewport: { width: 1280, height: 860 },
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  const page = context.pages()[0] || (await context.newPage());
  await page.goto('https://www.tiktok.com/login', { waitUntil: 'domcontentloaded' });

  context.on('close', () => {
    console.log('Session saved to server/.tiktok-profile/. You can now run: npm run server');
    process.exit(0);
  });
})();
