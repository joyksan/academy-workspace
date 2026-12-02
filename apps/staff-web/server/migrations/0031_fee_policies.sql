CREATE TABLE billing.fee_items (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL,
  class_id text NOT NULL, item text NOT NULL CHECK(length(btrim(item)) BETWEEN 1 AND 60),
  PRIMARY KEY(org,id), UNIQUE(org,class_id,item), FOREIGN KEY(org,class_id) REFERENCES school.classes
);
CREATE TABLE billing.fee_policies (
  org text NOT NULL DEFAULT current_setting('school.org'), item uuid NOT NULL, version integer NOT NULL CHECK(version>0),
  settings jsonb NOT NULL, command uuid NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'),
  at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(org,item,version), UNIQUE(org,command),
  FOREIGN KEY(org,item) REFERENCES billing.fee_items, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.fee_credits (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, student text NOT NULL,
  amount integer NOT NULL CHECK(amount BETWEEN 1 AND 999999999), source text NOT NULL, reason text NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,source), FOREIGN KEY(org,student) REFERENCES school.students,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.fee_occurrences (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, item uuid NOT NULL, version integer NOT NULL,
  student text NOT NULL, class_id text NOT NULL, starts_on date NOT NULL, cycle date NOT NULL, guardian text NOT NULL,
  invoice uuid, snapshot jsonb NOT NULL, digest text NOT NULL, mode text NOT NULL CHECK(mode IN('manual','scheduled')),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,item,student,starts_on,cycle), UNIQUE(org,invoice),
  FOREIGN KEY(org,item,version) REFERENCES billing.fee_policies, FOREIGN KEY(org,student,class_id,starts_on) REFERENCES school.enrollments,
  FOREIGN KEY(org,guardian) REFERENCES school.guardians, FOREIGN KEY(org,invoice) REFERENCES billing.invoices(org,id),
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.fee_voids (
  org text NOT NULL DEFAULT current_setting('school.org'), occurrence uuid NOT NULL, command uuid NOT NULL,
  reason text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,occurrence), UNIQUE(org,command), FOREIGN KEY(org,occurrence) REFERENCES billing.fee_occurrences,
  FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE billing.fee_credit_uses (
  org text NOT NULL DEFAULT current_setting('school.org'), credit uuid NOT NULL, occurrence uuid NOT NULL,
  amount integer NOT NULL CHECK(amount>0), PRIMARY KEY(org,credit,occurrence),
  FOREIGN KEY(org,credit) REFERENCES billing.fee_credits, FOREIGN KEY(org,occurrence) REFERENCES billing.fee_occurrences
);
CREATE INDEX fee_month ON billing.fee_occurrences(org,cycle,student);
CREATE INDEX fee_student_credits ON billing.fee_credits(org,student,at,id);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['fee_items','fee_policies','fee_credits','fee_occurrences','fee_voids','fee_credit_uses'] LOOP
    EXECUTE format('ALTER TABLE billing.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY finance ON billing.%I TO staff_app USING(org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'')',t);
    EXECUTE format('GRANT SELECT, INSERT ON billing.%I TO staff_app',t);
  END LOOP;
END $$;
-- The timer can enumerate only organizations whose last saved rule explicitly requested scheduling.
CREATE FUNCTION billing.fee_schedule_targets() RETURNS TABLE(org text,account text,item uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT p.org,e.auth_id,p.item FROM (SELECT DISTINCT ON (x.org,x.item) x.* FROM billing.fee_policies x ORDER BY x.org,x.item,x.version DESC) p
  JOIN school.memberships m ON(m.org,m.actor)=(p.org,p.actor) AND m.active AND m.role='operator'
  JOIN school.employees e ON e.actor=m.actor JOIN school.organizations a ON a.id=p.org AND a.active
  WHERE (p.settings->>'scheduled')::boolean IS TRUE
$$;
REVOKE ALL ON FUNCTION billing.fee_schedule_targets() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.fee_schedule_targets() TO staff_app;

CREATE TABLE billing.fee_adjustments (
 org text NOT NULL DEFAULT current_setting('school.org'), occurrence uuid NOT NULL, command uuid NOT NULL,
 sequence int NOT NULL CHECK(sequence>0), evidence jsonb NOT NULL, adjustment integer NOT NULL CHECK(adjustment<>0),
 reason text NOT NULL, previous_invoice uuid, resulting_invoice uuid, credit uuid, replaced boolean NOT NULL,
 actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,occurrence,sequence), UNIQUE(org,command), FOREIGN KEY(org,occurrence) REFERENCES billing.fee_occurrences,
 FOREIGN KEY(org,previous_invoice) REFERENCES billing.invoices(org,id), FOREIGN KEY(org,resulting_invoice) REFERENCES billing.invoices(org,id),
 FOREIGN KEY(org,credit) REFERENCES billing.fee_credits, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE billing.fee_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance ON billing.fee_adjustments TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator');
GRANT SELECT,INSERT ON billing.fee_adjustments TO staff_app;
CREATE OR REPLACE VIEW billing.inactive_invoices WITH (security_invoker=true) AS
  SELECT invoice AS id FROM billing.invoice_group_items WHERE mode<>'statement' AND NOT released
  UNION ALL SELECT invoice FROM billing.invoice_changes WHERE invoice IS NOT NULL
  UNION ALL SELECT group_id FROM billing.invoice_changes WHERE group_mode<>'statement'
  UNION ALL SELECT o.invoice FROM billing.fee_voids v JOIN billing.fee_occurrences o ON(o.org,o.id)=(v.org,v.occurrence) WHERE o.invoice IS NOT NULL
  UNION ALL SELECT previous_invoice FROM billing.fee_adjustments WHERE replaced AND previous_invoice IS NOT NULL;

-- Record the actual scholarship item handover separately from its zero cash charge.
CREATE TABLE billing.fee_material_handovers (
 org text NOT NULL DEFAULT current_setting('school.org'), occurrence uuid NOT NULL, command uuid NOT NULL,
 day date NOT NULL, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 9999), note text NOT NULL,
 actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,occurrence), UNIQUE(org,command), FOREIGN KEY(org,occurrence) REFERENCES billing.fee_occurrences,
 FOREIGN KEY(org,actor) REFERENCES school.memberships
);
ALTER TABLE billing.fee_material_handovers ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance ON billing.fee_material_handovers TO staff_app USING(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator')
 WITH CHECK(org=current_setting('school.org',true) AND current_setting('school.role',true)='operator' AND actor=current_setting('school.actor'));
GRANT SELECT,INSERT(occurrence,command,day,quantity,note) ON billing.fee_material_handovers TO staff_app;
