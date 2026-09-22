import 'reflect-metadata';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module';

const DEFAULT_PORT = 3000;
const MAX_PORT = 65_535;
const CLIENT_DIRECTORY = join(process.cwd(), 'dist/briefwell/browser');

function resolvePort(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_PORT ? parsed : DEFAULT_PORT;
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.setGlobalPrefix('api');
  app.enableCors();
  if (existsSync(CLIENT_DIRECTORY)) {
    app.useStaticAssets(CLIENT_DIRECTORY);
  }

  await app.listen(resolvePort(process.env.PORT), '0.0.0.0');
}

bootstrap().catch((error: unknown) => {
  console.error('Briefwell API failed to start.', error);
  process.exitCode = 1;
});
