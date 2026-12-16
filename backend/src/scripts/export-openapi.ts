import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildApp } from '../app.js';
import { parseEnv } from '../config/env.js';

async function exportOpenApi(): Promise<void> {
  const env = parseEnv({
    NODE_ENV: 'test',
    JWT_ACCESS_SECRET: 'openapi-export-access-secret-more-than-32-chars',
    JWT_REFRESH_SECRET: 'openapi-export-refresh-secret-more-than-32-chars',
    ENABLE_SWAGGER: 'true',
  });

  const app = await buildApp({
    env,
    checkDatabase: () => Promise.resolve({ status: 'up', latencyMs: 1 }),
  });

  try {
    await app.ready();
    const spec = app.swagger();
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const outputPath = path.resolve(scriptDir, '../../../docs/openapi.json');
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ event: 'openapi_exported', outputPath }));
  } finally {
    await app.close();
  }
}

void exportOpenApi();
