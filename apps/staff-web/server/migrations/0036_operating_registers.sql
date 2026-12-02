CREATE TABLE school.operating_register_permissions (
  org text NOT NULL DEFAULT current_setting('school.org'), employee text NOT NULL, campus text NOT NULL DEFAULT '', kind text NOT NULL CHECK(kind IN ('cash','receipts','staff','students')),
  version int NOT NULL CHECK(version>0), readable boolean NOT NULL, printable boolean NOT NULL CHECK(NOT printable OR readable),
  reason text NOT NULL, actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,employee,kind,campus,version), FOREIGN KEY(org,employee) REFERENCES school.memberships, FOREIGN KEY(org,actor) REFERENCES school.memberships,
  CHECK(employee<>actor)
);
CREATE TABLE school.operating_register_sources (
  org text NOT NULL DEFAULT current_setting('school.org'), kind text NOT NULL CHECK(kind IN ('receipts','staff','location')),
  campus text NOT NULL DEFAULT '', source text NOT NULL, version int NOT NULL CHECK(version>0), data jsonb NOT NULL, reason text NOT NULL, command uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,kind,campus,source,version), UNIQUE(org,actor,command), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.operating_register_issues (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('receipts','cash','staff')),
  campus text NOT NULL DEFAULT '', starts date NOT NULL, ends date NOT NULL CHECK(ends>=starts), version int NOT NULL CHECK(version>0),
  actor text NOT NULL DEFAULT current_setting('school.actor'), issuer text NOT NULL, command uuid NOT NULL, reason text NOT NULL,
  snapshot jsonb NOT NULL, digest text NOT NULL, pdf bytea NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org,id), UNIQUE(org,kind,campus,starts,ends,version), UNIQUE(org,actor,command), FOREIGN KEY(org,actor) REFERENCES school.memberships
);
CREATE TABLE school.operating_register_access (
  org text NOT NULL DEFAULT current_setting('school.org'), id uuid NOT NULL, kind text NOT NULL,
  campus text NOT NULL DEFAULT '', starts date NOT NULL, ends date NOT NULL, row_count int NOT NULL, action text NOT NULL CHECK(action IN ('view','issue','download')),
  actor text NOT NULL DEFAULT current_setting('school.actor'), at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(org,id) REFERENCES school.operating_register_issues, FOREIGN KEY(org,actor) REFERENCES school.memberships
);
DO $policies$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['operating_register_permissions','operating_register_sources','operating_register_issues','operating_register_access'] LOOP
    EXECUTE format('ALTER TABLE school.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY operational_scope ON school.%I TO staff_app USING
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'') WITH CHECK
      (org=current_setting(''school.org'',true) AND current_setting(''school.role'',true)=''operator'' AND actor=current_setting(''school.actor''))',t);
    EXECUTE format('GRANT SELECT,INSERT ON school.%I TO staff_app',t);
  END LOOP;
END $policies$;

-- Order deactivation and release of a sensitive register in the same transaction.
CREATE FUNCTION school.lock_operating_organization() RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM school.organizations o WHERE o.id=current_setting('school.org',true) AND o.active FOR SHARE)
$$;
REVOKE ALL ON FUNCTION school.lock_operating_organization() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.lock_operating_organization() TO staff_app;

-- Attribute bundled payments to the actual learner and item. Ambiguous enrollment stays unassigned.
CREATE VIEW school.operating_receipt_items WITH (security_invoker=true) AS
SELECT m.org,m.invoice,m.reference,m.kind,m.day,m.item,m.net,
  coalesce(item.student,doc.student) AS student,coalesce(item.title,doc.title) AS title,
  coalesce(c.campus,enrolled.campus,'') AS campus,doc.group_mode IS NOT NULL AND m.item IS NOT NULL AS grouped
FROM billing.settlement_movements m JOIN billing.invoices doc ON (doc.org,doc.id)=(m.org,m.invoice)
LEFT JOIN billing.invoices item ON (item.org,item.id)=(m.org,m.item)
LEFT JOIN LATERAL (SELECT class_id FROM billing.settlement_allocations a WHERE (a.org,a.invoice)=(m.org,m.item)
  ORDER BY version DESC LIMIT 1) alloc ON true
LEFT JOIN billing.fee_occurrences fo ON (fo.org,fo.invoice)=(m.org,m.item)
LEFT JOIN school.classes c ON (c.org,c.id)=(m.org,coalesce(alloc.class_id,fo.class_id))
LEFT JOIN LATERAL (SELECT CASE WHEN count(DISTINCT ec.campus)=1 THEN min(ec.campus) END AS campus
  FROM school.enrollments en JOIN school.classes ec ON (ec.org,ec.id)=(en.org,en.class_id)
  WHERE (en.org,en.student)=(m.org,coalesce(item.student,doc.student)) AND en.starts_on<=m.day
    AND (en.ends_on IS NULL OR m.day<en.ends_on) AND (doc.group_mode IS NULL OR m.item IS NOT NULL)) enrolled ON true;
GRANT SELECT ON school.operating_receipt_items TO staff_app;
