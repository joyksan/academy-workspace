-- Physical purchasing records, separate from supplier payables and payment commands.
CREATE TABLE school.textbook_orders (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, book uuid NOT NULL, warehouse uuid NOT NULL,
  supplier text NOT NULL CHECK(length(supplier) BETWEEN 1 AND 120),
  reference text NOT NULL CHECK(length(reference) BETWEEN 1 AND 100),
  quantity int NOT NULL CHECK(quantity BETWEEN 1 AND 999999),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,id,book), UNIQUE(org,supplier,reference,book,warehouse),
  FOREIGN KEY(org,book) REFERENCES school.textbook_catalog,
  FOREIGN KEY(org,warehouse) REFERENCES school.textbook_warehouses,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE INDEX textbook_order_browse ON school.textbook_orders(org,book,warehouse,at DESC,id);
CREATE TABLE school.textbook_order_steps (
  org text NOT NULL DEFAULT current_setting('school.org'),
  id uuid NOT NULL, order_id uuid NOT NULL,
  step text NOT NULL CHECK(step IN ('approve','dispatch')),
  note text NOT NULL CHECK(length(note) BETWEEN 1 AND 200),
  actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_id uuid NOT NULL DEFAULT current_setting('school.request')::uuid,
  PRIMARY KEY(org,id), UNIQUE(org,order_id,step),
  FOREIGN KEY(org,order_id) REFERENCES school.textbook_orders,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
DO $policy$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['textbook_orders','textbook_order_steps'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY textbook_order_read ON school.%I FOR SELECT TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('CREATE POLICY textbook_order_insert ON school.%I FOR INSERT TO staff_app WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator''
       AND actor=current_setting(''school.actor'',true))',t);
    EXECUTE format('GRANT SELECT, INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policy$;
ALTER TABLE school.textbook_commands
  ADD COLUMN order_id uuid,
  ADD COLUMN delivery_reference text,
  ADD FOREIGN KEY(org,order_id,book) REFERENCES school.textbook_orders(org,id,book),
  ADD CHECK(
    (order_id IS NULL AND delivery_reference IS NULL) OR
    (kind='receive' AND order_id IS NOT NULL AND delivery_reference IS NOT NULL
      AND length(delivery_reference) BETWEEN 1 AND 100)
  );
CREATE UNIQUE INDEX textbook_order_delivery_once ON school.textbook_commands(org,order_id,delivery_reference)
  WHERE order_id IS NOT NULL;
