import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { PortalSeatResults } from '../shared/lesson-schedule.ts';
import { isCalendarDay } from '../shared/school.ts';
import { publicDemoOrg } from './public-demo.ts';
import { SchoolGuard, type StaffRequest } from './school.ts';
import { Store } from './store.ts';

@Controller('api/portal/study-seats')
@UseGuards(SchoolGuard)
export class PortalStudySeatsController {
  constructor(private readonly store: Store) {}
  @Get(':role/:org/:student')
  async read(@Req() req: StaffRequest, @Param('role') role: string, @Param('org') org: string,
    @Param('student') student: string, @Query('day') day: string) {
    const unavailable = () => new NotFoundException('현재 이 좌석 배정을 열 수 없습니다.');
    const publicOrg = publicDemoOrg();
    if ((role!=='student' && role!=='guardian') || (publicOrg && publicOrg!==org)) throw unavailable();
    if (typeof day!=='string' || !isCalendarDay(day)) throw new BadRequestException('조회 날짜를 확인하세요.');
    const { rows:[row] } = await this.store.pool.query<{result:PortalSeatResults|null}>(
      'SELECT school.portal_study_seats($1,$2,$3,$4,$5::date) AS result',[req.authId,role,org,student,day],
    );
    if (!row?.result) throw unavailable();
    return row.result;
  }
}
