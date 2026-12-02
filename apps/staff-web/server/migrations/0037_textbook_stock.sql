-- Textbook catalog and append-only physical stock ledger. No billing side effect.
CREATE TABLE school.textbook_catalog (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, sku text NOT NULL, title text NOT NULL, edition text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,sku), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK(length(sku) BETWEEN 1 AND 80 AND length(title) BETWEEN 1 AND 160 AND length(edition) BETWEEN 1 AND 80)
);
CREATE TABLE school.textbook_warehouses (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, campus text NOT NULL, name text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,id), UNIQUE(org,campus,name), FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK(length(campus) BETWEEN 1 AND 80 AND length(name) BETWEEN 1 AND 100)
);
CREATE TABLE school.textbook_commands (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, book uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('receive','transfer')),
  reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  input jsonb NOT NULL,
  PRIMARY KEY(org,id), UNIQUE(org,id,book), FOREIGN KEY(org,book) REFERENCES school.textbook_catalog,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.textbook_lines (
  org text NOT NULL DEFAULT current_setting('school.org'),
  command uuid NOT NULL, book uuid NOT NULL, warehouse uuid NOT NULL,
  delta int NOT NULL CHECK(delta BETWEEN -999999 AND 999999 AND delta <> 0),
  remaining int NOT NULL CHECK(remaining BETWEEN 0 AND 999999),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  PRIMARY KEY(org,command,warehouse),
  FOREIGN KEY(org,command,book) REFERENCES school.textbook_commands(org,id,book),
  FOREIGN KEY(org,warehouse) REFERENCES school.textbook_warehouses,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX textbook_balance_lines ON school.textbook_lines(org,book,warehouse) INCLUDE(delta);
DO $policy$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['textbook_catalog','textbook_warehouses','textbook_commands','textbook_lines'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY textbook_read ON school.%I FOR SELECT TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE POLICY textbook_append ON school.%I FOR INSERT TO staff_app WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
       AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT, INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policy$;
