import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';

import { BriefsService } from './briefs.service';
import {
  ActivityItem,
  AddNoteInput,
  Brief,
  CreateBriefInput,
  DeletedBrief,
  UpdateBriefInput,
} from './briefs.types';

@Controller('briefs')
export class BriefsController {
  constructor(private readonly briefs: BriefsService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('search') search?: string,
  ): Brief[] {
    return this.briefs.list({ status, priority, search });
  }

  @Get(':id')
  get(@Param('id') id: string): Brief {
    return this.briefs.get(id);
  }

  @Post()
  create(@Body() body: CreateBriefInput): Brief {
    return this.briefs.create(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: UpdateBriefInput): Brief {
    return this.briefs.update(id, body);
  }

  @Post(':id/notes')
  addNote(@Param('id') id: string, @Body() body: AddNoteInput): Brief {
    return this.briefs.addNote(id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string): DeletedBrief {
    return this.briefs.remove(id);
  }
}

@Controller('activity')
export class ActivityController {
  constructor(private readonly briefs: BriefsService) {}

  @Get()
  list(): ActivityItem[] {
    return this.briefs.listActivity();
  }
}
