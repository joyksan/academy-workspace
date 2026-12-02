-- Add the public fixture to the existing academy A without changing its orders or settings.
CREATE TEMP TABLE demo_dates ON COMMIT DROP AS
SELECT (now() AT TIME ZONE 'Asia/Seoul')::date AS today,
       date_trunc('month', now() AT TIME ZONE 'Asia/Seoul')::date AS month_start;

CREATE TEMP TABLE demo_scale_classes ON COMMIT DROP AS
WITH courses(name, seq) AS (
  SELECT * FROM unnest(ARRAY[
    '초3 파닉스','초4 기초 독해','초5 문장 독해 A','초5 문장 독해 B',
    '초6 중등 준비 A','초6 중등 준비 B','중1 내신 A','중1 내신 B',
    '중2 내신 A','중2 내신 B','중3 내신 A','중3 고등 대비',
    '고1 내신 A','고1 내신 B','고2 수능 독해','토요 심화 독서'
  ]) WITH ORDINALITY
), teachers AS (
  SELECT actor, row_number() OVER (ORDER BY actor='T1' DESC, actor) AS seq
  FROM school.memberships WHERE org='A' AND active AND role='teacher'
)
SELECT q.seq, 'DA-'||lpad(q.seq::text,2,'0') AS id, q.name,
       CASE WHEN q.seq%2=1 THEN '동관' ELSE '서관' END AS campus, t.actor,
       CASE WHEN q.seq=16 THEN time '10:30' WHEN q.seq<=6 THEN time '16:10'
            WHEN q.seq<=12 THEN time '18:00' ELSE time '19:40' END AS starts_at,
       CASE WHEN q.seq=16 THEN ARRAY[6] WHEN q.seq%2=1 THEN ARRAY[1,3] ELSE ARRAY[2,4] END AS weekdays,
       (ARRAY[180000,200000,220000,240000,260000,280000,300000,320000])[((q.seq-1)/2)::int+1] AS fee
FROM courses q JOIN teachers t ON t.seq=(q.seq-1)%13+1;

INSERT INTO school.classes(org,id,name,campus) SELECT 'A',id,name,campus FROM demo_scale_classes;
INSERT INTO school.assignments(org,class_id,actor) SELECT 'A',id,actor FROM demo_scale_classes;

CREATE TEMP TABLE demo_scale_students ON COMMIT DROP AS
SELECT n.seq,'DA'||lpad(n.seq::text,3,'0') AS id,
       (ARRAY['김','이','박','최','정','강','조','윤','임','한','서','신','권','장'])[1+(n.seq-1)%14] ||
       (ARRAY['서윤','지호','하린','도윤','민서','예준','수아','시우','지안','현우','유나','다온','채은','우진'])[1+(n.seq-1)/14] AS name,
       'DAG'||lpad((n.seq-CASE WHEN n.seq%37=0 THEN 1 ELSE 0 END)::text,3,'0') AS guardian,
       c.id AS class_id, c.campus, c.actor, c.fee,
       CASE WHEN n.seq>186 THEN d.month_start ELSE (d.month_start-interval '2 months')::date END AS joined
FROM generate_series(1,196) n(seq)
JOIN demo_scale_classes c ON c.seq=(n.seq-1)%16+1 CROSS JOIN demo_dates d;

INSERT INTO school.students(org,id,name,campus) SELECT 'A',id,name,campus FROM demo_scale_students;
INSERT INTO school.guardians(org,id,name)
SELECT DISTINCT ON (guardian) 'A',guardian,name||' 보호자' FROM demo_scale_students ORDER BY guardian,seq;
INSERT INTO school.guardian_links(org,student,guardian,learning,billing,starts_on)
SELECT 'A',id,guardian,true,true,joined FROM demo_scale_students;
INSERT INTO school.enrollments(org,student,class_id,starts_on,ends_on)
SELECT 'A',id,class_id,joined,CASE WHEN seq=7 THEN greatest(joined+1,d.today-10) END
FROM demo_scale_students CROSS JOIN demo_dates d
UNION ALL
SELECT 'A',id,'DA-08',greatest(joined+1,d.today-10),NULL
FROM demo_scale_students CROSS JOIN demo_dates d WHERE seq=7;

INSERT INTO school.lessons(org,id,class_id,day,starts_at,kind)
SELECT 'A',c.id||'-'||to_char(d.today+days.delta,'YYYYMMDD'),c.id,d.today+days.delta,c.starts_at,
       CASE WHEN extract(isodow FROM d.today+days.delta)=ANY(c.weekdays) THEN '정규' ELSE '보강' END
FROM demo_scale_classes c CROSS JOIN demo_dates d CROSS JOIN generate_series(-62,14) days(delta)
WHERE extract(isodow FROM d.today+days.delta)=ANY(c.weekdays) OR (days.delta=0 AND c.seq IN (1,7,12));

SELECT set_config('school.org','A',true),set_config('school.request',gen_random_uuid()::text,true);

DO $attendance$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT l.id AS lesson,l.day,l.starts_at,e.student,c.actor,gen_random_uuid() AS command,
           CASE WHEN (s.seq+extract(doy FROM l.day)::int)%19=0 THEN 'absent'
                WHEN (s.seq+extract(doy FROM l.day)::int)%11=0 THEN 'late' ELSE 'present' END AS status
    FROM school.lessons l JOIN demo_scale_classes c ON c.id=l.class_id
    JOIN school.enrollments e ON e.org=l.org AND e.class_id=l.class_id
      AND l.day>=e.starts_on AND (e.ends_on IS NULL OR l.day<e.ends_on)
    JOIN demo_scale_students s ON s.id=e.student CROSS JOIN demo_dates d
    WHERE l.org='A' AND (l.day<d.today OR (l.day=d.today AND c.seq=1 AND s.seq%2=0))
  LOOP
    PERFORM set_config('school.actor',r.actor,true),set_config('school.command',r.command::text,true);
    INSERT INTO school.commands(org,actor,key,lesson,student,status,expected,result_version)
      VALUES('A',r.actor,r.command,r.lesson,r.student,r.status,0,1);
    INSERT INTO school.attendance(org,lesson,student,status,version)
      VALUES('A',r.lesson,r.student,r.status,1);
  END LOOP;
END
$attendance$;
UPDATE school.attendance_audit a SET at=(l.day+l.starts_at+interval '90 minutes') AT TIME ZONE 'Asia/Seoul'
FROM school.lessons l JOIN demo_scale_classes c ON c.id=l.class_id
WHERE a.org='A' AND l.org=a.org AND l.id=a.lesson;

DO $consultations$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT s.id,s.seq,s.actor, greatest(s.joined,d.today-s.seq%42) AS day,
      d.today+(s.seq%13)-5 AS due, (s.seq/3)%3+1 AS topic,
      gen_random_uuid() AS record_id,gen_random_uuid() AS command
    FROM demo_scale_students s CROSS JOIN demo_dates d WHERE s.seq%3=1
  LOOP
    PERFORM set_config('school.actor',r.actor,true),set_config('school.command',r.command::text,true);
    INSERT INTO school.consultations(org,student,id,version,created_at)
      VALUES('A',r.id,r.record_id,1,(r.day+time '18:00') AT TIME ZONE 'Asia/Seoul');
    INSERT INTO school.consultation_commands(org,actor,key,student,consultation,fingerprint,result_version)
      VALUES('A',r.actor,r.command,r.id,r.record_id,'demo-scale',1);
    INSERT INTO school.consultation_versions(org,student,consultation,version,day,counselor,title,body,category,followups,tags,at)
    VALUES('A',r.id,r.record_id,1,r.day,r.actor,
      (ARRAY['독해 진도 상담','보강 일정 조율','새 학기 수업 상담'])[r.topic],
      (ARRAY['지문은 끝까지 읽었으나 근거를 찾는 데 시간이 걸렸다. 다음 시간에 근거 표시 연습을 다시 보기로 했다.',
             '보호자와 통화해 결석한 단원과 보강 가능한 요일을 확인했다. 다음 수업에 보강 일정을 안내하기로 했다.',
             '학교 진도와 학원 교재를 대조했다. 다음 달 초에 과제 분량이 맞는지 다시 확인하기로 했다.'])[r.topic],
      (ARRAY['learning','attendance','general'])[r.topic],
      jsonb_build_array(jsonb_build_object('kind','contact','owner',r.actor,'due',greatest(r.due,r.day),'done',r.seq%2=0)),
      ARRAY[(ARRAY['재원 상담','보강','학습 계획'])[r.topic]],
      (r.day+time '18:00') AT TIME ZONE 'Asia/Seoul');
  END LOOP;
END
$consultations$;

SELECT set_config('school.actor','M1',true);
CREATE TEMP TABLE demo_scale_invoices ON COMMIT DROP AS
SELECT gen_random_uuid() AS invoice,s.id AS student,s.seq,s.fee,s.guardian,m.month_delta,
       least(m.day+1,d.today) AS issued_day,m.day+8+(s.seq%4) AS due_day,
       CASE WHEN (m.month_delta=0 AND s.seq%7 IN (0,1)) OR (m.month_delta=-1 AND s.seq%29=0)
            THEN NULL ELSE least(d.today,m.day+3+s.seq%8) END AS paid_day,
       (ARRAY['bank','terminal','cash','terminal','bank'])[s.seq%5+1] AS method
FROM demo_scale_students s CROSS JOIN demo_dates d
CROSS JOIN LATERAL (SELECT n AS month_delta,(d.month_start+make_interval(months=>n))::date AS day
                    FROM generate_series(-2,0) n) m
WHERE m.day>=s.joined;

INSERT INTO billing.invoices(id,org,student,guardian,title,amount,provider,issued_at,due_day)
SELECT invoice,'A',student,guardian,to_char(issued_day,'FMMM')||'월 영어 수강료',fee,'manual',
       (issued_day+time '09:00') AT TIME ZONE 'Asia/Seoul',due_day
FROM demo_scale_invoices;

CREATE TEMP TABLE demo_scale_receipts ON COMMIT DROP AS
SELECT gen_random_uuid() AS operation,invoice,'receipt' AS kind,fee AS amount,method,paid_day AS day,'' AS reason
FROM demo_scale_invoices WHERE paid_day IS NOT NULL
UNION ALL
SELECT gen_random_uuid(),invoice,'refund',fee/4,method,greatest(paid_day,d.today-2),'교습 일정 변경'
FROM demo_scale_invoices CROSS JOIN demo_dates d WHERE month_delta=0 AND seq%31=0 AND paid_day IS NOT NULL;

INSERT INTO billing.operations(id,org,invoice,kind,amount,reason,payment_key,created_at,state)
SELECT operation,'A',invoice,kind,amount,reason,'manual:'||invoice,
       (day+time '14:00') AT TIME ZONE 'Asia/Seoul','done' FROM demo_scale_receipts;
INSERT INTO billing.entries(org,invoice,reference,kind,amount,payment_key,operation,occurred_at,method,business_day)
SELECT 'A',invoice,CASE WHEN kind='receipt' THEN 'receipt' ELSE 'refund/'||operation END,
       kind,amount,'manual:'||invoice,operation,(day+time '14:00') AT TIME ZONE 'Asia/Seoul',method,day
FROM demo_scale_receipts;
