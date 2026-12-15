import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir:'tests',
  testMatch:'browser.spec.ts',
  timeout:30000,
  use:{
    baseURL:'http://127.0.0.1:4173',
    channel:process.env.PW_BROWSER_CHANNEL||undefined,
    launchOptions:process.env.CI&&process.platform==='linux'?{
      args:['--use-gl=angle','--use-angle=swiftshader'],
    }:undefined,
  },
  webServer:{
    command:'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url:'http://127.0.0.1:4173',
    reuseExistingServer:!process.env.CI,
  },
});

