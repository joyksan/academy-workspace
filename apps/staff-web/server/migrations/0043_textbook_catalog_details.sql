-- Older catalog records are explicitly unclassified; no ISBNs are inferred.
ALTER TABLE school.textbook_catalog
  ADD COLUMN source_kind text NOT NULL DEFAULT 'unclassified'
    CHECK(source_kind IN ('unclassified','academy','published')),
  ADD COLUMN publisher text CHECK(length(publisher) BETWEEN 1 AND 160),
  ADD COLUMN isbn text CHECK(isbn ~ '^[0-9]{13}$'),
  ADD COLUMN revision_day date,
  ADD CHECK ((source_kind='unclassified' AND publisher IS NULL AND isbn IS NULL AND revision_day IS NULL)
    OR (source_kind='published' AND publisher IS NOT NULL AND revision_day IS NULL)
    OR (source_kind='academy' AND publisher IS NULL));
CREATE INDEX textbook_catalog_isbn_search ON school.textbook_catalog(org,isbn) WHERE isbn IS NOT NULL;
