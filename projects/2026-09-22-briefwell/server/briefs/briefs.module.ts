import { Module } from '@nestjs/common';

import { ActivityController, BriefsController } from './briefs.controller';
import { BriefsService } from './briefs.service';

@Module({
  controllers: [BriefsController, ActivityController],
  providers: [BriefsService],
  exports: [BriefsService],
})
export class BriefsModule {}
