import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isCalendarDay, isCommandId } from '../shared/school.ts';
import { localShuttleEnabled } from './shuttle-config.ts';
import { SchoolGuard, SchoolStore, type StaffRequest } from './school.ts';

const bad = () => new BadRequestException('운행 및 정류장 입력을 확인하세요.');
const conflict = () => new ConflictException('이미 등록됐거나 같은 요청 번호의 내용이 다릅니다.');
const missing = () => new NotFoundException('이 학원의 운행, 정류장 또는 학생을 찾을 수 없습니다.');
function uuid(value:unknown) {
  if (typeof value!=='string' || !isCommandId(value)) throw bad();
  return value.toLowerCase();
}
function text(value:unknown,max:number) {
  if (typeof value!=='string' || !value.trim() || value.length>max || /[\x00-\x1f]/.test(value)) throw bad();
  return value.trim();
}
function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw bad();
  return value as Record<string,unknown>;
}
async function lockRun(db:PoolClient,org:string,run:string) {
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended(json_build_array('shuttle-run'::text,$1::text,$2::text)::text,0))`,
    [org,run]);
}
function day(value:unknown) {
  if (typeof value!=='string' || !isCalendarDay(value)) throw bad();
  return value;
}

@Controller('api/school/:org/shuttle')
@UseGuards(SchoolGuard)
export class ShuttleDispatchController {
  constructor(private readonly school:SchoolStore) {}
  private operate<T>(req:StaffRequest,org:string,job:(db:PoolClient)=>Promise<T>) {
    this.requireLocal();
    return this.school.scope(req.authId,org,(db,member)=>{
      if (member.role!=='operator') throw new ForbiddenException('운영 담당만 가명 운행을 관리할 수 있습니다.');
      return job(db);
    },req.requestId);
  }
  private requireLocal() {
    if (!localShuttleEnabled())
      throw new NotFoundException('가명 운행은 로컬 검수에서만 사용할 수 있습니다.');
  }

  @Get('route-versions')
  routes(@Req() req:StaffRequest,@Param('org') org:string) {
    return this.operate(req,org,async db=>{
      const {rows}=await db.query(`SELECT v.id,v.route_id AS route,v.version,v.label,
        (SELECT jsonb_agg(jsonb_build_object('id',s.id,'label',s.label) ORDER BY s.sequence)
         FROM school.shuttle_stops s WHERE (s.org,s.route_version)=(v.org,v.id)) AS stops
        FROM school.shuttle_route_versions v
        WHERE NOT EXISTS (SELECT FROM school.shuttle_route_versions newer
          WHERE (newer.org,newer.route_id)=(v.org,v.route_id) AND newer.version>v.version)
        ORDER BY v.label,v.id LIMIT 51`);
      return {routes:rows.slice(0,50),more:rows.length>50};
    });
  }

  @Get('driver-options')
  driverOptions(@Req() req:StaffRequest,@Param('org') org:string) {
    return this.operate(req,org,async db=>{
      const {rows}=await db.query(`SELECT m.actor AS id,e.name FROM school.memberships m
        JOIN school.employees e USING(actor) WHERE m.org=$1 AND m.active ORDER BY e.name,m.actor LIMIT 101`,[org]);
      return {staff:rows.slice(0,100),more:rows.length>100};
    });
  }

  @Put('route-versions/:id')
  route(@Req() req:StaffRequest,@Param('org') org:string,@Param('id') raw:string,@Body() body:unknown) {
    return this.operate(req,org,async db=>{
      const id=uuid(raw),input=object(body),route=uuid(input.route),label=text(input.label,100);
      const v=input.version;
      if (typeof v!=='number' || !Number.isInteger(v) || v<1 || v>999 ||
          !Array.isArray(input.stops) || input.stops.length<2 || input.stops.length>30) throw bad();
      const stops=input.stops.map((value)=>{const stop=object(value);return {id:uuid(stop.id),label:text(stop.label,100)};});
      if (new Set(stops.map(s=>s.id)).size!==stops.length) throw bad();
      const inserted=await db.query(`INSERT INTO school.shuttle_route_versions(id,route_id,version,label)
        VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[id,route,v,label]);
      if (inserted.rowCount) {
        for (const [index,stop] of stops.entries()) {
          await db.query('INSERT INTO school.shuttle_stops(route_version,id,sequence,label) VALUES($1,$2,$3,$4)',
            [id,stop.id,index+1,stop.label]);
        }
      } else {
        const same=(await db.query(`SELECT 1 FROM school.shuttle_route_versions v WHERE v.id=$1 AND v.route_id=$2
          AND v.version=$3 AND v.label=$4 AND $5::jsonb=(SELECT jsonb_agg(jsonb_build_object('id',s.id,'label',s.label)
          ORDER BY s.sequence) FROM school.shuttle_stops s WHERE (s.org,s.route_version)=(v.org,v.id))`,
          [id,route,v,label,JSON.stringify(stops)])).rowCount;
        if (!same) throw conflict();
      }
      return {id,route,version:v,label,stops};
    });
  }

  @Put('runs/:id')
  run(@Req() req:StaffRequest,@Param('org') org:string,@Param('id') raw:string,@Body() body:unknown) {
    return this.operate(req,org,async db=>{
      const id=uuid(raw),input=object(body),routeVersion=uuid(input.routeVersion),date=day(input.day);
      const vehicle=text(input.vehicle,80),departure=text(input.departure,5);
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(departure)) throw bad();
      if (!(await db.query('SELECT 1 FROM school.shuttle_route_versions WHERE id=$1',[routeVersion])).rowCount) throw missing();
      const values=[id,routeVersion,date,departure,vehicle];
      const inserted=await db.query(`INSERT INTO school.shuttle_runs(id,route_version,day,departure,vehicle)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,values);
      if (!inserted.rowCount && !(await db.query(`SELECT 1 FROM school.shuttle_runs WHERE id=$1 AND route_version=$2
        AND day=$3 AND departure=$4 AND vehicle=$5`,values)).rowCount) throw conflict();
      return {id,routeVersion,day:date,departure,vehicle};
    });
  }

  @Put('runs/:run/manifest/:id')
  manifest(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,
    @Param('id') raw:string,@Body() body:unknown) {
    return this.operate(req,org,async db=>{
      const run=uuid(rawRun),id=uuid(raw),input=object(body),stop=uuid(input.stop);
      const student=text(input.student,100),reason=text(input.reason,200);
      await lockRun(db,org,run);
      if ((await db.query('SELECT 1 FROM school.shuttle_run_closures WHERE run=$1',[run])).rowCount) throw conflict();
      const source=(await db.query<{route_version:string}>(`SELECT r.route_version FROM school.shuttle_runs r
        JOIN school.shuttle_stops s ON (r.org,r.route_version)=(s.org,s.route_version)
        JOIN school.students student ON student.org=r.org
        WHERE r.id=$1 AND s.id=$2 AND student.id=$3`,[run,stop,student])).rows[0];
      if (!source) throw missing();
      const values=[id,run,source.route_version,student,stop,reason];
      const written=await db.query(`INSERT INTO school.shuttle_manifest(id,run,route_version,student,stop,reason)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,values);
      if (!written.rowCount && !(await db.query(`SELECT 1 FROM school.shuttle_manifest WHERE id=$1 AND run=$2
        AND route_version=$3 AND student=$4 AND stop=$5 AND reason=$6`,values)).rowCount) throw conflict();
      return {id,run,student,stop,reason};
    });
  }

  @Put('runs/:run/manifest-changes/:id')
  changeManifest(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,
    @Param('id') raw:string,@Body() body:unknown) {
    return this.operate(req,org,async db=>{
      const run=uuid(rawRun),id=uuid(raw),input=object(body);
      const student=text(input.student,100),reason=text(input.reason,200);
      const stop=input.stop===null ? null : uuid(input.stop),expected=input.expected;
      const token=input.academicToken===undefined ? null : text(input.academicToken,32);
      if(token&&!/^[0-9a-f]{32}$/.test(token))throw bad();
      if (typeof expected!=='number' || !Number.isSafeInteger(expected) || expected<0 || expected>=2147483647) throw bad();
      await lockRun(db,org,run);
      const data=[id,run,student,stop,reason,expected+1];
      const result='id,run,student,stop,reason,revision,recorded_at AS "recordedAt"';
      const prior=(await db.query(`SELECT ${result},run=$2 AND student=$3 AND stop IS NOT DISTINCT FROM $4::uuid
        AND reason=$5 AND revision=$6 AND academic_token IS NOT DISTINCT FROM $7::text AS matches
        FROM school.shuttle_manifest_changes WHERE id=$1`,[...data,token])).rows[0];
      if (prior) {
        const {matches,...first}=prior;
        if (!matches) throw conflict();
        return first;
      }
      const source=(await db.query(`SELECT m.revision,m.stop,m.route_version,basis.current,m.academic_basis,md5(basis.current::text) AS token,
        basis.current<>m.academic_basis AS changed,
        EXISTS(SELECT FROM school.shuttle_run_closures c WHERE (c.org,c.run)=(m.org,m.run)) AS closed,
        EXISTS(SELECT FROM school.shuttle_boardings b WHERE (b.org,b.run,b.student)=(m.org,m.run,m.student)
          AND b.action='board') AS boarded
        FROM school.shuttle_current_manifest m JOIN school.shuttle_runs r ON (r.org,r.id)=(m.org,m.run)
        CROSS JOIN LATERAL (SELECT school.shuttle_academic_basis(m.org,m.student,r.day) AS current) basis
        WHERE (m.run,m.student)=($1,$2)`,[run,student])).rows[0];
      if (!source) throw missing();
      if (token&&token!==source.token) throw new ConflictException('학사 상태가 바뀌었습니다. 명단을 다시 열어 확인하세요.');
      if (source.closed || source.boarded || source.revision!==expected || source.stop===stop && (!source.changed||!token)) throw conflict();
      if (stop && !(await db.query('SELECT 1 FROM school.shuttle_stops WHERE (route_version,id)=($1,$2)',
        [source.route_version,stop])).rowCount) throw missing();
      const written=await db.query(`INSERT INTO school.shuttle_manifest_changes(id,run,student,stop,reason,revision,route_version,academic_basis,academic_token)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) ON CONFLICT DO NOTHING RETURNING ${result}`,
        [...data,source.route_version,JSON.stringify(token?source.current:source.academic_basis),token]);
      if (!written.rowCount) throw conflict();
      return written.rows[0];
    });
  }

  @Put('runs/:run/drivers/:id')
  assignDriver(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,
    @Param('id') raw:string,@Body() body:unknown) {
    return this.operate(req,org,async db=>{
      const run=uuid(rawRun),id=uuid(raw),input=object(body);
      const driver=input.driver===null ? null : text(input.driver,100),expected=input.expected;
      if (typeof expected!=='number' || !Number.isSafeInteger(expected) || expected<0 || expected>=2147483647) throw bad();
      await lockRun(db,org,run);
      if (!(await db.query('SELECT 1 FROM school.shuttle_runs WHERE id=$1',[run])).rowCount) throw missing();
      const prior=(await db.query(`SELECT run,revision,driver,run=$2 AND revision=$3 AND driver IS NOT DISTINCT FROM $4::text AS matches
          FROM school.shuttle_run_driver_versions WHERE id=$1`,[id,run,expected+1,driver])).rows[0];
      if (prior) {
        const {matches,...result}=prior;
        if (!matches) throw conflict();
        return result;
      }
      if ((await db.query('SELECT 1 FROM school.shuttle_run_closures WHERE run=$1',[run])).rowCount) throw conflict();
      const revision=(await db.query('SELECT coalesce(max(revision),0)::int AS v FROM school.shuttle_run_driver_versions WHERE run=$1',
        [run])).rows[0].v as number;
      if (revision!==expected) throw conflict();
      if (driver && !(await db.query('SELECT 1 FROM school.memberships WHERE (org,actor)=($1,$2) AND active',[org,driver])).rowCount) throw missing();
      const recorded=await db.query(`INSERT INTO school.shuttle_run_driver_versions(run,id,revision,driver)
        VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING run,revision,driver`,[run,id,expected+1,driver]);
      if (!recorded.rowCount) throw conflict();
      return recorded.rows[0];
    });
  }

  @Put('runs/:run/close/:id')
  closeRun(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,@Param('id') raw:string) {
    return this.operate(req,org,async db=>{
      const run=uuid(rawRun),id=uuid(raw);
      await lockRun(db,org,run);
      if (!(await db.query('SELECT 1 FROM school.shuttle_runs WHERE id=$1',[run])).rowCount) throw missing();
      const written=await db.query('INSERT INTO school.shuttle_run_closures(run,id) VALUES($1,$2) ON CONFLICT DO NOTHING',[run,id]);
      if (!written.rowCount && !(await db.query('SELECT 1 FROM school.shuttle_run_closures WHERE (run,id)=($1,$2)',[run,id])).rowCount) throw conflict();
      return {run,closed:true};
    });
  }

  @Get('driver/runs')
  driverRuns(@Req() req:StaffRequest,@Param('org') org:string,@Query('day') raw:unknown) {
    this.requireLocal();
    return this.school.scope(req.authId,org,async db=>{
      const date=day(raw);
      const {rows}=await db.query(`SELECT r.id,r.day::text,to_char(r.departure,'HH24:MI') AS departure,r.vehicle
        FROM school.shuttle_runs r WHERE r.day=$1 AND school.is_assigned_shuttle_driver(r.org,r.id)
        ORDER BY r.departure,r.id LIMIT 50`,[date]);
      return {day:date,runs:rows};
    },req.requestId);
  }

  @Get('driver/runs/:run')
  driverManifest(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') raw:string) {
    this.requireLocal();
    return this.school.scope(req.authId,org,async db=>{
      const run=uuid(raw);
      await lockRun(db,org,run);
      await this.requireAssigned(db,org,run);
      const trip=(await db.query(`SELECT id,day::text,route_version AS "routeVersion",to_char(departure,'HH24:MI') AS departure
        FROM school.shuttle_runs WHERE id=$1`,[run])).rows[0];
      const stops=(await db.query('SELECT id,sequence,label FROM school.shuttle_stops WHERE route_version=$1 ORDER BY sequence',
        [trip.routeVersion])).rows;
      const {rows}=await db.query(`SELECT m.student,m.stop,EXISTS(SELECT FROM school.shuttle_boardings b
        WHERE (b.org,b.run,b.student)=(m.org,m.run,m.student) AND b.action='board') AS boarded,
        EXISTS(SELECT FROM school.shuttle_boardings b WHERE (b.org,b.run,b.student)=(m.org,m.run,m.student)
        AND b.action='alight') AS alighted FROM school.shuttle_current_manifest m
        WHERE m.run=$1 AND m.stop IS NOT NULL ORDER BY m.stop,m.student LIMIT 201`,[run]);
      return {id:trip.id,day:trip.day,departure:trip.departure,stops,passengers:rows.slice(0,200),more:rows.length>200};
    },req.requestId);
  }

  @Put('driver/runs/:run/boardings/:id')
  boarding(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,
    @Param('id') raw:string,@Body() body:unknown) {
    this.requireLocal();
    return this.school.scope(req.authId,org,async (db,member)=>{
      const run=uuid(rawRun),id=uuid(raw),input=object(body),student=text(input.student,100),stop=uuid(input.stop);
      const action=input.action;
      if (action!=='board' && action!=='alight') throw bad();
      await lockRun(db,org,run);
      await this.requireAssigned(db,org,run);
      const params=[id,run,student,stop,action,member.actor];
      const resultFields=`id,run,student,stop,action,received_at AS "receivedAt"`;
      const prior=(await db.query(`SELECT ${resultFields},run=$2 AND student=$3 AND stop=$4 AND action=$5 AND actor=$6 AS matches
        FROM school.shuttle_boardings WHERE id=$1`,params)).rows[0];
      if (prior) {
        const {matches,...result}=prior;
        if (!matches) throw conflict();
        return result;
      }
      const source=(await db.query(`SELECT m.route_version AS "routeVersion",m.stop AS assigned,
          b.stop AS boarded,st.sequence,bs.sequence AS "boardSequence"
        FROM school.shuttle_current_manifest m JOIN school.shuttle_stops st
          ON (st.org,st.route_version,st.id)=(m.org,m.route_version,$3::uuid)
        LEFT JOIN school.shuttle_boardings b ON (b.org,b.run,b.student,b.action)=(m.org,m.run,m.student,'board')
        LEFT JOIN school.shuttle_stops bs ON (bs.org,bs.route_version,bs.id)=(m.org,m.route_version,b.stop)
        WHERE m.run=$1 AND m.student=$2 AND m.stop IS NOT NULL`,[run,student,stop])).rows[0];
      if (!source) throw missing();
      if (action==='board' ? source.assigned!==stop : !source.boarded || source.sequence<source.boardSequence)
        throw conflict();
      const result=await db.query(`INSERT INTO school.shuttle_boardings(id,run,student,stop,action,route_version)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${resultFields}`,[...params.slice(0,5),source.routeVersion]);
      if (!result.rowCount) throw conflict();
      return result.rows[0];
    },req.requestId);
  }

  @Put('driver/runs/:run/position')
  position(@Req() req:StaffRequest,@Param('org') org:string,@Param('run') rawRun:string,@Body() body:unknown) {
    this.requireLocal();
    return this.school.scope(req.authId,org,async (db,member)=>{
      const run=uuid(rawRun), input=object(body), {latitude,longitude,measuredAt}=input;
      if (typeof latitude!=='number' || !Number.isFinite(latitude) || Math.abs(latitude)>90 ||
          typeof longitude!=='number' || !Number.isFinite(longitude) || Math.abs(longitude)>180 ||
          typeof measuredAt!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(measuredAt)) throw bad();
      const ms=Date.parse(measuredAt);
      if (!Number.isFinite(ms) || new Date(ms).toISOString()!==measuredAt || ms>Date.now()+30_000) throw bad();
      const lat=latitude.toFixed(6),lon=longitude.toFixed(6);
      await lockRun(db,org,run);
      await this.requireAssigned(db,org,run);
      const old=(await db.query<{at:Date;same:boolean}>(`SELECT measured_at AS at,latitude=$2 AND longitude=$3 AS same
        FROM school.shuttle_latest_position WHERE run=$1`,[run,lat,lon])).rows[0];
      if (old && old.at.valueOf()>ms) return {state:'older'};
      if (old && old.at.valueOf()===ms) {
        if (!old.same) throw conflict();
        return {state:'current'};
      }
      await db.query(`INSERT INTO school.shuttle_latest_position(run,latitude,longitude,measured_at,actor)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(org,run) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,
        measured_at=excluded.measured_at,received_at=excluded.received_at,actor=excluded.actor`,[run,lat,lon,new Date(ms),member.actor]);
      return {state:'current'};
    },req.requestId);
  }

  private async requireAssigned(db:PoolClient,org:string,run:string) {
    if (!(await db.query('SELECT school.is_assigned_shuttle_driver($1,$2) AS allowed',[org,run])).rows[0].allowed) throw missing();
  }

  @Get('runs')
  list(@Req() req:StaffRequest,@Param('org') org:string,@Query('day') raw:unknown) {
    return this.operate(req,org,async db=>{
      const date=day(raw),{rows}=await db.query(`SELECT r.id,r.route_version AS "routeVersion",v.label,v.version,r.day::text,
        to_char(r.departure,'HH24:MI') AS departure,r.vehicle,
        EXISTS(SELECT FROM school.shuttle_run_closures c WHERE (c.org,c.run)=(r.org,r.id)) AS closed,
        (SELECT count(*)::int FROM school.shuttle_current_manifest m WHERE (m.org,m.run)=(r.org,r.id) AND m.stop IS NOT NULL) AS passengers
        FROM school.shuttle_runs r JOIN school.shuttle_route_versions v ON (v.org,v.id)=(r.org,r.route_version)
        WHERE r.day=$1 ORDER BY r.departure,r.id LIMIT 51`,[date]);
      return {day:date,runs:rows.slice(0,50),more:rows.length>50};
    });
  }

  @Get('runs/:id/manifest')
  read(@Req() req:StaffRequest,@Param('org') org:string,@Param('id') raw:string) {
    return this.operate(req,org,async db=>{
      const id=uuid(raw);
      const run=(await db.query(`SELECT r.id,r.route_version AS "routeVersion",v.label,v.version,r.day::text,
        to_char(r.departure,'HH24:MI') AS departure,r.vehicle,
        EXISTS(SELECT FROM school.shuttle_run_closures c WHERE (c.org,c.run)=(r.org,r.id)) AS closed,
        a.driver,coalesce(a.revision,0) AS "driverRevision",e.name AS "driverName"
        FROM school.shuttle_runs r JOIN school.shuttle_route_versions v ON (v.org,v.id)=(r.org,r.route_version)
        LEFT JOIN LATERAL (SELECT driver,revision FROM school.shuttle_run_driver_versions a
          WHERE (a.org,a.run)=(r.org,r.id) ORDER BY revision DESC LIMIT 1) a ON true
        LEFT JOIN school.employees e ON e.actor=a.driver
        WHERE r.id=$1`,[id])).rows[0];
      if (!run) throw missing();
      const stops=(await db.query('SELECT id,sequence,label FROM school.shuttle_stops WHERE route_version=$1 ORDER BY sequence',
        [run.routeVersion])).rows;
      const {rows}=await db.query(`SELECT m.id,m.student,s.name,m.stop,m.reason,m.revision,
        basis.snapshot<>m.academic_basis AS "academicChanged",md5(basis.snapshot::text) AS "academicToken",
        ARRAY(SELECT DISTINCT v->>'kind' FROM jsonb_array_elements(basis.snapshot) v ORDER BY 1) AS "academicKinds",
        EXISTS(SELECT FROM school.shuttle_boardings b WHERE (b.org,b.run,b.student)=(m.org,m.run,m.student) AND b.action='board') AS boarded
        FROM school.shuttle_current_manifest m
        JOIN school.students s ON (s.org,s.id)=(m.org,m.student)
        LEFT JOIN school.shuttle_stops st ON (st.org,st.route_version,st.id)=(m.org,m.route_version,m.stop)
        CROSS JOIN LATERAL (SELECT school.shuttle_academic_basis(m.org,m.student,$2::date) AS snapshot) basis
        WHERE m.run=$1 ORDER BY st.sequence,s.name,m.student LIMIT 201`,[id,run.day]);
      return {...run,stops,passengers:rows.slice(0,200),more:rows.length>200};
    });
  }
}
