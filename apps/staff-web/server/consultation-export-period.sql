-- NULL preserves the unknown period on exports recorded before this column existed.
-- New all-time exports use the unbounded PostgreSQL range (,).
ALTER TABLE school.consultation_exports ADD COLUMN IF NOT EXISTS consulted_days daterange;
GRANT INSERT(consulted_days) ON school.consultation_exports TO staff_app;
