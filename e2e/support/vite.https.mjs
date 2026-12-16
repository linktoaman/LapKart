import { readFileSync } from 'node:fs';
import appConfig from '../../frontend/vite.config.js';

export default {
  ...appConfig,
  server: {
    ...appConfig.server,
    proxy: {
      ...appConfig.server.proxy,
      '/api/': {
        ...appConfig.server.proxy['/api/'],
        xfwd: true,
        changeOrigin: false,
      },
    },
    https: {
      key: readFileSync(new URL('../.tmp/localhost.key', import.meta.url)),
      cert: readFileSync(new URL('../.tmp/localhost.crt', import.meta.url)),
    },
  },
};
