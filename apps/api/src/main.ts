import 'reflect-metadata';
import { config } from 'dotenv';
config();

// Sentry must initialize before all other imports
import './instrument';

// Validate required env vars before starting
if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}
if (!process.env.RESEND_API_KEY) {
  console.warn('WARNING: RESEND_API_KEY not set — password reset emails will not be sent');
}

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: true,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen(port, '0.0.0.0');
  console.log(`AutoStock API running on 0.0.0.0:${port}`);
}

bootstrap();
