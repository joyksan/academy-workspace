import { localShuttleEnabled } from './shuttle-config.ts';
import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { isCalendarDay } from '../shared/school.ts';
import { SchoolGuard, type StaffRequest } from './school.ts';
import { Store } from './store.ts';

@Controller('api/portal/shuttle')
@UseGuards(SchoolGuard)
export class ShuttlePortalController {
  constructor(private readonly store:Store) {}
  @Get(':org/:student')
  async read(@Req() req:StaffRequest,@Param('org') org:string,@Param('student') student:string,@Query('day') day:string) {
    const missing=()=>new NotFoundException('현재 이 셔틀 기록을 열 수 없습니다.');
    if (!localShuttleEnabled()) throw missing();
    if (typeof day!=='string' || !isCalendarDay(day)) throw new BadRequestException('조회 날짜를 확인하세요.');
    const seen=(await this.store.pool.query<{result:object|null}>(
      'SELECT school.portal_shuttle($1,$2,$3,$4::date) AS result',[req.authId,org,student,day],
    )).rows[0]?.result;
    if (!seen) throw missing();
    return seen;
  }
}
