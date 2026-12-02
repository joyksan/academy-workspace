-- Link a physical issue to the authorized roster, and a physical return to its original issue.
ALTER TABLE school.textbook_commands DROP CONSTRAINT textbook_commands_kind_check;
ALTER TABLE school.textbook_commands
  ADD CONSTRAINT textbook_commands_kind_check CHECK(kind IN ('receive','transfer','issue','student-return')),
  ADD COLUMN lesson text,
  ADD COLUMN student text,
  ADD COLUMN original uuid,
  ADD FOREIGN KEY(org,lesson) REFERENCES school.lessons(org,id),
  ADD FOREIGN KEY(org,student) REFERENCES school.students(org,id),
  ADD FOREIGN KEY(org,original,book) REFERENCES school.textbook_commands(org,id,book),
  ADD CONSTRAINT textbook_distribution_origin CHECK(
    (kind='issue' AND lesson IS NOT NULL AND student IS NOT NULL AND original IS NULL) OR
    (kind='student-return' AND original IS NOT NULL AND lesson IS NULL AND student IS NULL) OR
    (kind IN ('receive','transfer') AND lesson IS NULL AND student IS NULL AND original IS NULL)
  );
CREATE UNIQUE INDEX textbook_issue_once ON school.textbook_commands(org,book,lesson,student) WHERE kind='issue';
CREATE INDEX textbook_returns_by_issue ON school.textbook_commands(org,original) WHERE kind='student-return';
