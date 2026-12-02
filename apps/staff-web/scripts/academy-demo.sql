-- Seed only the organization created in the enclosing transaction.
CREATE TEMP TABLE demo_day ON COMMIT DROP AS
SELECT (current_timestamp AT TIME ZONE 'Asia/Seoul')::date AS today,
       date_trunc('month',current_timestamp AT TIME ZONE 'Asia/Seoul')::date AS month_start;

INSERT INTO school.memberships(org,actor,role) VALUES ('C','M1','operator'),('C','T1','teacher');

CREATE TEMP TABLE demo_classes ON COMMIT DROP AS
SELECT * FROM (VALUES
  (1,'C-READ-A','초4·5 기초 독해 A','1강의실','T1',time '15:40',ARRAY[1,3],190000),
  (2,'C-READ-B','초6 문장·독해 B','1강의실','T1',time '17:00',ARRAY[2,4],210000),
  (3,'C-MID-A','중1 내신 기초 A','2강의실','T1',time '18:40',ARRAY[1,3],240000),
  (4,'C-MID-B','중2 내신 심화 B','2강의실','M1',time '18:40',ARRAY[2,4],260000),
  (5,'C-MID-C','중3 고등 대비','3강의실','M1',time '19:00',ARRAY[3,5],280000),
  (6,'C-SAT','초등 토요 독서','1강의실','M1',time '10:30',ARRAY[6],160000)
) AS c(seq,id,name,campus,actor,starts_at,weekdays,fee);

INSERT INTO school.classes(org,id,name,campus)
SELECT 'C',id,name,campus FROM demo_classes;
INSERT INTO school.assignments(org,class_id,actor)
SELECT 'C',id,actor FROM demo_classes;

CREATE TEMP TABLE demo_students ON COMMIT DROP AS
SELECT n.seq::int,n.name,'C'||lpad(n.seq::text,3,'0') AS id,c.id AS class_id,c.campus,c.actor,c.fee,
       'CG'||lpad(CASE WHEN n.seq=2 THEN '1' ELSE n.seq::text END,3,'0') AS guardian
FROM unnest(ARRAY[
  '박하린','박하윤','문서율','정이든','한예림','차은호','윤하람','배주원',
  '서지우','안도현','임유나','조하은','송시윤','노유진','오수민','강현우',
  '김보민','길나현','최건우','황유림','도연재','장시우','심유하','고윤재',
  '이예진','권준서','신가온','양연우','전시현','백다은','차정우','홍유정',
  '강하진','류예성','성하린','정연서','김도윤','이은재','허민채','유수현',
  '곽유나','김우주','조이안','한수빈','배해윤','남재원','표다온','정민호'
]) WITH ORDINALITY AS n(name,seq)
JOIN demo_classes c ON c.seq=(n.seq-1)/8+1;

INSERT INTO school.students(org,id,name,campus)
SELECT 'C',id,name,campus FROM demo_students;
INSERT INTO school.guardians(org,id,name)
SELECT DISTINCT ON (guardian) 'C',guardian,name||' 보호자' FROM demo_students ORDER BY guardian,seq;
INSERT INTO school.guardians(org,id,name) VALUES ('C','CG-ALT','임유나 추가 보호자');

INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on,ends_on)
SELECT 'C',s.id,s.guardian,true,true,(d.month_start-interval '2 months')::date,
       CASE WHEN s.seq=11 THEN d.today-5 END
FROM demo_students s CROSS JOIN demo_day d
UNION ALL
SELECT 'C','C011','CG-ALT',true,true,today-5,NULL FROM demo_day;

INSERT INTO school.enrollments(org,student,class_id,starts_on,ends_on)
SELECT 'C',s.id,s.class_id,(d.month_start-interval '2 months')::date,
       CASE s.seq WHEN 7 THEN d.today-10 WHEN 48 THEN d.today-14 END
FROM demo_students s CROSS JOIN demo_day d
UNION ALL
SELECT 'C','C007','C-READ-B',today-10,NULL FROM demo_day;

INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind)
SELECT 'C',c.id||'-'||to_char(day,'YYYYMMDD'),c.id,day::date,c.starts_at,
       CASE WHEN extract(isodow FROM day)=ANY(c.weekdays) THEN '정규' ELSE '보강' END
FROM demo_classes c CROSS JOIN demo_day d
CROSS JOIN LATERAL generate_series(d.today-34,d.today+10,interval '1 day') day
WHERE extract(isodow FROM day)=ANY(c.weekdays)
   OR (day::date=d.today AND c.seq IN (1,3,6));

SELECT set_config('school.org','C',true),set_config('school.actor','M1',true),
       set_config('school.request',gen_random_uuid()::text,true);

-- Use production triggers for command and audit links in the synthetic history.
DO $attendance$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT l.id AS lesson,e.student,l.day,c.actor,gen_random_uuid() AS command,
           CASE WHEN (s.seq+extract(doy FROM l.day)::int)%17=0 THEN 'absent'
                WHEN (s.seq+extract(doy FROM l.day)::int)%9=0 THEN 'late' ELSE 'present' END AS status
    FROM school.lessons l
    JOIN demo_classes c ON c.id=l.class_id
    JOIN school.enrollments e ON e.org=l.org AND e.class_id=l.class_id
      AND l.day>=e.starts_on AND (e.ends_on IS NULL OR l.day<e.ends_on)
    JOIN demo_students s ON s.id=e.student CROSS JOIN demo_day d
    WHERE l.org='C' AND (l.day<d.today OR (l.day=d.today AND c.seq=1 AND s.seq%2=0))
  LOOP
    PERFORM set_config('school.actor',r.actor,true),set_config('school.command',r.command::text,true);
    INSERT INTO school.commands(org,actor,key,lesson,student,status,expected,result_version)
      VALUES('C',r.actor,r.command,r.lesson,r.student,r.status,0,1);
    INSERT INTO school.attendance(org,lesson,student,status,version)
      VALUES('C',r.lesson,r.student,r.status,1);
  END LOOP;
END
$attendance$;
UPDATE school.attendance_audit a SET at=(l.day+l.starts_at+interval '90 minutes') AT TIME ZONE 'Asia/Seoul'
FROM school.lessons l WHERE a.org='C' AND l.org=a.org AND l.id=a.lesson;

DO $consultations$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT s.*,d.today-(s.seq%18) AS day,
           greatest(d.today-(s.seq%18),d.today+(s.seq%7)-3) AS due,
           s.seq%4%3+1 AS topic,
           gen_random_uuid() AS record_id,gen_random_uuid() AS command
    FROM demo_students s CROSS JOIN demo_day d WHERE s.seq%3=1 OR s.seq IN (11,48)
  LOOP
    PERFORM set_config('school.actor',r.actor,true),set_config('school.command',r.command::text,true);
    INSERT INTO school.consultations(org,student,id,version,created_at)
      VALUES('C',r.id,r.record_id,1,(r.day+time '18:00') AT TIME ZONE 'Asia/Seoul');
    INSERT INTO school.consultation_commands(org,actor,key,student,consultation,fingerprint,result_version)
      VALUES('C',r.actor,r.command,r.id,r.record_id,'demo-history',1);
    INSERT INTO school.consultation_versions
      (org,student,consultation,version,day,counselor,title,body,category,followups,tags,at)
    VALUES('C',r.id,r.record_id,1,r.day,r.actor,
      CASE r.seq WHEN 7 THEN '반 변경 후 첫 수업' WHEN 11 THEN '보호자 수신 관계 변경'
                 WHEN 48 THEN '수강 종료와 반환 확인'
                 ELSE (ARRAY['수업 진도 확인','결석 후 보강 안내','학습 계획 상담'])[r.topic] END,
      CASE r.seq WHEN 7 THEN '문장·독해 반으로 이동했다. 첫 주 과제 난이도를 확인하기로 했다.'
                 WHEN 11 THEN '학습 및 청구 안내를 새 보호자에게 보내기로 확인했다.'
                 WHEN 48 THEN '수강 종료일과 남은 교습분을 운영 담당이 확인했다.'
                 ELSE (ARRAY['독해 과제의 풀이 근거를 수업에서 확인하고 다음 회차에 다시 보기로 했다.',
                   '결석 회차의 보강 가능 일정을 보호자와 확인하기로 했다.',
                   '다음 달 목표를 확인하고 다음 상담 때 수업 참여를 다시 살펴보기로 했다.'])[r.topic] END,
      CASE WHEN r.seq IN (11,48) THEN 'general'
           WHEN r.topic=2 THEN 'attendance' ELSE 'learning' END,
      jsonb_build_array(jsonb_build_object('kind','contact','owner',r.actor,'due',r.due,'done',r.seq%2=0)),
      ARRAY[CASE WHEN r.topic=2 THEN '보강' ELSE '재원 상담' END],
      (r.day+time '18:00') AT TIME ZONE 'Asia/Seoul');
  END LOOP;
END
$consultations$;

SELECT set_config('school.actor','M1',true);
INSERT INTO billing.collection_settings(org,version,methods,request_id)
VALUES('C',1,ARRAY['bank','terminal','cash'],current_setting('school.request')::uuid);

CREATE TEMP TABLE demo_invoices ON COMMIT DROP AS
SELECT gen_random_uuid() AS invoice,s.id AS student,s.seq,s.fee,g.guardian,
       month.adjustment,issued.day AS issued_day,
       CASE WHEN month.adjustment=0 AND s.seq%5=0 THEN d.today+4 ELSE month.day+9 END AS due_day,
       CASE WHEN month.adjustment=0 AND s.seq%5 IN (0,1) OR (month.adjustment=-1 AND s.seq%23=0)
         THEN NULL ELSE least(d.today,month.day+(s.seq%7)+3) END AS paid_day,
       (ARRAY['bank','terminal','cash'])[s.seq%3+1] AS method
FROM demo_students s CROSS JOIN demo_day d
CROSS JOIN LATERAL (SELECT n AS adjustment,(d.month_start+make_interval(months=>n))::date AS day
                    FROM generate_series(-2,0) n) month
CROSS JOIN LATERAL (SELECT least(d.today,month.day+1) AS day) issued
JOIN school.guardian_links g ON g.org='C' AND g.student=s.id AND g.billing
  AND issued.day>=g.starts_on AND (g.ends_on IS NULL OR issued.day<g.ends_on);

INSERT INTO billing.invoices(id,org,student,guardian,title,amount,provider,issued_at,due_day)
SELECT invoice,'C',student,guardian,to_char(issued_day,'FMMM')||'월 영어 수강료',fee,'manual',
       (issued_day+time '09:00') AT TIME ZONE 'Asia/Seoul',due_day
FROM demo_invoices;

CREATE TEMP TABLE demo_movements ON COMMIT DROP AS
SELECT gen_random_uuid() AS operation,invoice,'receipt' AS kind,fee AS amount,method,paid_day AS day,'' AS reason
FROM demo_invoices WHERE paid_day IS NOT NULL
UNION ALL
SELECT gen_random_uuid(),invoice,'refund',CASE WHEN seq=48 THEN fee/4 ELSE 30000 END,method,
       greatest(paid_day,d.today-CASE WHEN seq=48 THEN 11 ELSE 3 END),
       CASE WHEN seq=48 THEN '수강 종료' ELSE '교습 일정 변경' END
FROM demo_invoices CROSS JOIN demo_day d WHERE adjustment=0 AND seq IN (19,48) AND paid_day IS NOT NULL;

INSERT INTO billing.operations(id,org,invoice,kind,amount,reason,payment_key,created_at,state)
SELECT operation,'C',invoice,kind,amount,reason,'manual:'||invoice,
       (day+time '14:00') AT TIME ZONE 'Asia/Seoul','done' FROM demo_movements;
INSERT INTO billing.entries(org,invoice,reference,kind,amount,payment_key,operation,occurred_at,method,business_day)
SELECT 'C',invoice,CASE WHEN kind='receipt' THEN 'receipt' ELSE 'refund/'||operation END,
       kind,amount,'manual:'||invoice,operation,(day+time '14:00') AT TIME ZONE 'Asia/Seoul',method,day
FROM demo_movements;
