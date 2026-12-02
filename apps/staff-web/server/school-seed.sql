INSERT INTO school.memberships(org,actor,role) VALUES
  ('A','M1','operator'),('B','M1','operator'),('A','T1','teacher')
ON CONFLICT DO NOTHING;
INSERT INTO school.students(org,id,name,campus) VALUES
  ('A','S1','서가람','서관'),('A','S2','서나린','동관'),('A','S3','도여울','서관'),('A','S5','서가람','동관'),
  ('B','S4','서가람','동관') ON CONFLICT DO NOTHING;
INSERT INTO school.guardians(org,id,name) VALUES
  ('A','G1','보호가람'),('A','G2','보호나린'),('A','G3','보호여울'),('B','G4','보호가람') ON CONFLICT DO NOTHING;
INSERT INTO school.guardian_links VALUES
  ('A','S1','G1',true,true,'2026-09-01','2026-11-15'),('A','S1','G2',true,false,'2026-09-01',NULL),
  ('A','S2','G1',true,true,'2026-09-01',NULL),('A','S3','G3',true,true,'2026-09-01',NULL),
  ('B','S4','G4',true,true,'2026-09-01',NULL) ON CONFLICT DO NOTHING;
INSERT INTO school.classes VALUES
  ('A','C1','독해 기초','동관'),('A','C2','독해 심화','서관'),('A','C4','문장 연습','동관'),('B','C3','독해 기초','동관')
  ON CONFLICT DO NOTHING;
INSERT INTO school.assignments(org,class_id,actor) VALUES ('A','C1','T1'),('A','C4','T1') ON CONFLICT DO NOTHING;
INSERT INTO school.enrollments VALUES
  ('A','S1','C1','2026-09-01','2026-11-15'),('A','S1','C2','2026-11-15',NULL),
  ('A','S2','C1','2026-09-01',NULL),('A','S2','C4','2026-11-15',NULL),
  ('A','S3','C2','2026-09-01',NULL),('A','S5','C1','2026-11-15',NULL),
  ('B','S4','C3','2026-09-01',NULL) ON CONFLICT DO NOTHING;
INSERT INTO school.lessons VALUES
  ('A','L1','C1','2026-11-09','16:00','정규'),('A','L2','C1','2026-11-12','16:00','보강'),
  ('A','L3','C2','2026-11-20','17:30','정규'),('B','L4','C3','2026-11-09','16:00','정규')
  ON CONFLICT DO NOTHING;
-- Keep historical lesson keys intact when the prototype is prepared on another day.
WITH days AS (SELECT DISTINCT unnest(ARRAY[date '2026-11-25',(now() AT TIME ZONE 'Asia/Seoul')::date]) AS day)
INSERT INTO school.lessons
SELECT c.org,c.id||'-'||to_char(d.day,'YYYYMMDD'),c.id,d.day,c.time_slot,'정규'
FROM (VALUES ('A','C1',time '16:00'),('A','C2',time '17:30'),('A','C4',time '18:10'),('B','C3',time '16:00')) c(org,id,time_slot)
CROSS JOIN days d ON CONFLICT DO NOTHING;
