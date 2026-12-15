import { readFileSync } from 'node:fs';
import appConfig from '../../frontend/vite.config.js';

export default {
  ...appConfig,
  server: {
    ...appConfig.server,
    https: {
      key: readFileSync(new URL('../.tmp/localhost.key', import.meta.url)),
      cert: readFileSync(new URL('../.tmp/localhost.crt', import.meta.url)),
    },
  },
};
