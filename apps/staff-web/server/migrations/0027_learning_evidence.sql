-- Each correction keeps the score, teacher-selected evidence and attempt in the same immutable mark.
ALTER TABLE school.learning_marks
  ADD COLUMN attempt integer NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  ADD COLUMN evidence jsonb CHECK (jsonb_typeof(evidence)='object');
CREATE INDEX learning_marks_attempt ON school.learning_marks(org,item,student,attempt,version DESC);
