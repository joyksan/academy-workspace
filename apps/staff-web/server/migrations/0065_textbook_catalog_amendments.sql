CREATE TABLE school.textbook_catalog_amendments (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL,
  book uuid NOT NULL,
  version int NOT NULL CHECK(version>0),
  source_kind text NOT NULL CHECK(source_kind IN ('unclassified','academy','published')),
  publisher text CHECK(length(publisher) BETWEEN 1 AND 160),
  isbn text CHECK(isbn ~ '^[0-9]{13}$'),
  revision_day date,
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  recorded_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,book,version),
  FOREIGN KEY(org,book) REFERENCES school.textbook_catalog(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK ((source_kind='unclassified' AND publisher IS NULL AND isbn IS NULL AND revision_day IS NULL)
    OR (source_kind='published' AND publisher IS NOT NULL AND revision_day IS NULL)
    OR (source_kind='academy' AND publisher IS NULL))
);
ALTER TABLE school.textbook_catalog_amendments ENABLE ROW LEVEL SECURITY;
CREATE POLICY operator_read ON school.textbook_catalog_amendments FOR SELECT TO staff_app USING
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
CREATE POLICY operator_append ON school.textbook_catalog_amendments FOR INSERT TO staff_app WITH CHECK
  (org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor',true));
GRANT SELECT,INSERT ON school.textbook_catalog_amendments TO staff_app;

CREATE VIEW school.textbook_catalog_current WITH (security_invoker=true) AS
SELECT b.org,b.id,b.sku,b.title,b.edition,coalesce(a.source_kind,b.source_kind) AS source_kind,
  CASE WHEN a.version IS NULL THEN b.publisher ELSE a.publisher END AS publisher,
  CASE WHEN a.version IS NULL THEN b.isbn ELSE a.isbn END AS isbn,
  CASE WHEN a.version IS NULL THEN b.revision_day ELSE a.revision_day END AS revision_day,
  coalesce(a.version,0) AS metadata_version,a.reason AS metadata_reason
FROM school.textbook_catalog b
LEFT JOIN LATERAL (
  SELECT version,source_kind,publisher,isbn,revision_day,reason FROM school.textbook_catalog_amendments a
  WHERE (a.org,a.book)=(b.org,b.id) ORDER BY a.version DESC LIMIT 1
) a ON true;
GRANT SELECT ON school.textbook_catalog_current TO staff_app;
