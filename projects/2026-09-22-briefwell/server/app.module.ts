import { Module } from '@nestjs/common';

import { BriefsModule } from './briefs/briefs.module';
import { HealthController } from './health.controller';

@Module({
  imports: [BriefsModule],
  controllers: [HealthController],
})
export class AppModule {}
