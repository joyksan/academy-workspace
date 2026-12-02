import {
  HttpCode,
  Post,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  LessonScheduleBoard,
  LessonScheduleChange,
  LessonScheduleInput,
  ScheduleDispositionInput,
  ScheduleSeriesInput,
  ScheduleClass,
  ScheduledLesson,
} from '../shared/lesson-schedule.ts';
import { validDay, saveLessonSchedule, scheduleColumns, scheduleJoins } from './lesson-schedule-core.ts';
import { previewSeries, createSeries, disposeLesson } from './schedule-series.ts';
import { amendRoomCapacity, changeRoomCapacity, labelScheduleRoom, readRoomCapacity, readScheduleRooms, registerScheduleRoom } from './schedule-rooms.ts';
import { assignStudySeat, assignStudySeatPeriod, bookedStudySeats, cancelStudySeat, cancelStudySeatPeriod, findSeatStudents } from './schedule-study-seats.ts';
import { activeRoomBlocks, addRoomBlock, listRoomBlocks, releaseRoomBlock } from './schedule-room-blocks.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';
export { saveLessonSchedule } from './lesson-schedule-core.ts';

@Controller('api/school/:org/lesson-schedule')
@UseGuards(SchoolGuard)
export class LessonScheduleController {
  constructor(private readonly school: SchoolStore) {}

  private operate<T>(
    req: StaffRequest,
    org: string,
    job: (db: PoolClient, actor: string) => Promise<T>,
  ) {
    return this.school.scope(
      req.authId,
      org,
      (db, member) => {
        if (member.role !== 'operator')
          throw new ForbiddenException('시간표 편성은 운영 담당만 이용할 수 있습니다.');
        return job(db, member.actor);
      },
      req.requestId,
    );
  }

  @Get()
  board(@Req() req: StaffRequest, @Param('org') org: string, @Query('day') day: string, @Query('range') range?: string, @Query('resources') resources?: string) {
    return this.operate(req, org, async (db): Promise<LessonScheduleBoard> => {
      validDay(day);
      const classes = await db.query<ScheduleClass>(`SELECT c.id,c.name,c.campus,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.actor,'name',e.name) ORDER BY e.name,a.actor)
          FROM school.assignments a JOIN school.employees e USING(actor) JOIN school.memberships m USING(org,actor)
          WHERE (a.org,a.class_id)=(c.org,c.id) AND a.active AND m.active AND m.role='teacher'),'[]') AS teachers
        FROM school.classes c ORDER BY c.campus,c.name,c.id`);
      const lessons = await db.query<ScheduledLesson>(
        `SELECT ${scheduleColumns} ${scheduleJoins}
        WHERE l.day BETWEEN (CASE WHEN $2 THEN date_trunc('week',$1::date)::date ELSE $1::date END)
            AND (CASE WHEN $2 THEN date_trunc('week',$1::date)::date+6 ELSE $1::date END)
        ORDER BY l.day,l.starts_at,c.name,l.id`,
        [day,range==='week'],
      );
      return { day, lessons: lessons.rows, classes: classes.rows,
        ...(resources === 'rooms' ? { roomRegistry: await readScheduleRooms(db,day), roomBlocks: await activeRoomBlocks(db,day) } : {}) };
    });
  }

  @Put('rooms/commands/:key')
  room(@Req() req: StaffRequest, @Param('org') org: string, @Param('key') key: string, @Body() body: Record<string, unknown>) {
    return this.operate(req, org, (db, actor) => registerScheduleRoom(db, key, actor, body));
  }

  @Put('rooms/:room/label/:key')
  roomLabel(@Req() req:StaffRequest,@Param('org') org:string,@Param('room') room:string,
    @Param('key') key:string,@Body() body:Record<string,unknown>){
    return this.operate(req,org,(db,actor)=>labelScheduleRoom(db,key,room,actor,body));
  }

  @Get('rooms/:room/capacity')
  roomCapacity(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string, @Query('day') day: string) {
    return this.operate(req,org,(db) => { validDay(day); return readRoomCapacity(db,room,day); });
  }
  @Put('rooms/:room/capacity/:key')
  setRoomCapacity(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string,
    @Param('key') key: string, @Body() body: Record<string,unknown>) {
    return this.operate(req,org,(db,actor) => changeRoomCapacity(db,room,actor,key,body));
  }
  @Put('rooms/:room/capacity/:change/amendments/:key')
  amendCapacity(@Req() req:StaffRequest,@Param('org') org:string,@Param('room') room:string,
    @Param('change') change:string,@Param('key') key:string,@Body() body:Record<string,unknown>){
    return this.operate(req,org,(db,actor)=>amendRoomCapacity(db,room,change,actor,key,body));
  }
  @Get('rooms/seat-students')
  seatStudents(@Req() req: StaffRequest, @Param('org') org: string, @Query('q') q: string) {
    return this.operate(req, org, (db) => findSeatStudents(db,q));
  }
  @Get('rooms/:room/seats')
  seats(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string, @Query('day') day: string, @Query('page') page?: string) {
    return this.operate(req, org, (db) => bookedStudySeats(db,room,day,page));
  }
  @Put('rooms/:room/seats/:key')
  assignSeat(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string,
    @Param('key') key: string, @Body() body: Record<string,unknown>) {
    return this.operate(req, org, (db,actor) => assignStudySeat(db,room,actor,key,body));
  }
  @Put('rooms/:room/seat-periods/:key')
  seatPeriod(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string,
    @Param('key') key: string, @Body() body: Record<string,unknown>) {
    return this.operate(req,org,(db,actor) => assignStudySeatPeriod(db,room,actor,key,body));
  }
  @Put('rooms/:room/seat-periods/:period/cancel/:key')
  cancelSeatPeriod(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string,
    @Param('period') period: string, @Param('key') key: string, @Body() body: Record<string,unknown>) {
    return this.operate(req,org,(db,actor) => cancelStudySeatPeriod(db,room,actor,period,key,body));
  }
  @Put('rooms/:room/seats/:booking/cancel/:key')
  cancelSeat(@Req() req: StaffRequest, @Param('org') org: string, @Param('room') room: string,
    @Param('booking') booking: string, @Param('key') key: string, @Body() body: Record<string,unknown>) {
    return this.operate(req, org, (db,actor) => cancelStudySeat(db,room,booking,key,actor,body?.note));
  }

  @Get('rooms/:room/blocks')
  blocks(@Req() req: StaffRequest, @Param('org') org: string,@Param('room') room: string,@Query('day') day: string) {
    return this.operate(req,org,(db) => listRoomBlocks(db,room,day));
  }
  @Put('rooms/:room/blocks/:key')
  block(@Req() req: StaffRequest,@Param('org') org: string,@Param('room') room: string,
    @Param('key') key: string,@Body() body: Record<string,unknown>) {
    return this.operate(req,org,(db,actor) => addRoomBlock(db,room,actor,key,body));
  }
  @Put('rooms/:room/blocks/:block/release/:key')
  releaseBlock(@Req() req: StaffRequest,@Param('org') org: string,@Param('room') room: string,
    @Param('block') block: string,@Param('key') key: string,@Body() body: Record<string,unknown>) {
    return this.operate(req,org,(db,actor) => releaseRoomBlock(db,room,actor,block,key,body?.note));
  }

  @Post('series/preview')
  @HttpCode(200)
  preview(@Req() req: StaffRequest, @Param('org') org: string, @Body() body: ScheduleSeriesInput) {
    return this.operate(req,org,db=>previewSeries(db,body));
  }

  @Put('series/commands/:key')
  series(@Req() req: StaffRequest, @Param('org') org: string,@Param('key') key: string, @Body() body: ScheduleSeriesInput) {
    return this.operate(req,org,(db,actor)=>createSeries(db,org,actor,key,body));
  }

  @Put(':id/dispositions/:key')
  disposition(@Req() req: StaffRequest, @Param('org') org: string,@Param('id') id: string,@Param('key') key: string, @Body() body: ScheduleDispositionInput) {
    return this.operate(req,org,(db,actor)=>disposeLesson(db,org,actor,id,key,body));
  }

  @Get(':id/history')
  history(@Req() req: StaffRequest, @Param('org') org: string, @Param('id') id: string) {
    return this.operate(req, org, async (db): Promise<LessonScheduleChange[]> => {
      if (!(await db.query('SELECT FROM school.lessons WHERE id=$1', [id])).rowCount)
        throw new NotFoundException('수업 회차를 찾을 수 없습니다.');
      return (
        await db.query<LessonScheduleChange>(
          `SELECT h.version,h.at,e.name AS "actorName",h.input->>'reason' AS reason,h.before_slot AS before,h.after_slot AS after
         FROM school.lesson_schedule_changes h JOIN school.employees e ON e.actor=h.actor
         WHERE h.lesson=$1 ORDER BY h.version DESC`,
          [id],
        )
      ).rows;
    });
  }

  @Put('commands/:key')
  save(
    @Req() req: StaffRequest,
    @Param('org') org: string,
    @Param('key') key: string,
    @Body() body: LessonScheduleInput,
  ) {
    return this.operate(req, org, (db, actor) => saveLessonSchedule(db, org, actor, key, body));
  }
}
