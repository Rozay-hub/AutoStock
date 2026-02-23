import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { SyncModule } from './sync/sync.module';
import { InvitesModule } from './invites/invites.module';
import { ReportsModule } from './reports/reports.module';
import {
  BusinessEntity,
  UserEntity,
  RefreshTokenEntity,
  InviteCodeEntity,
  DeviceRegistryEntity,
  EventLogEntity,
} from './entities';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      ...(process.env.DATABASE_URL
        ? { url: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }
        : {
            host: process.env.DB_HOST || 'localhost',
            port: parseInt(process.env.DB_PORT || '5432', 10),
            username: process.env.DB_USER || 'autostock',
            password: process.env.DB_PASSWORD || 'autostock',
            database: process.env.DB_NAME || 'autostock',
          }),
      entities: [
        BusinessEntity,
        UserEntity,
        RefreshTokenEntity,
        InviteCodeEntity,
        DeviceRegistryEntity,
        EventLogEntity,
      ],
      synchronize: true,
      logging: process.env.NODE_ENV !== 'production',
    }),
    AuthModule,
    SyncModule,
    InvitesModule,
    ReportsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
