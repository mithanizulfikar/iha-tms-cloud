import os from 'node:os';
import { createApp } from './app.js';
import { config } from './config.js';

createApp().listen(config.port, () => {
  console.log(`IHA TMS running on port ${config.port}`);
  console.log(`  This computer:  http://localhost:${config.port}`);
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Phones on the same Wi-Fi:  http://${i.address}:${config.port}`);
});
