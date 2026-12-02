DROP INDEX school.textbook_supplier_recovery_once;
CREATE INDEX textbook_supplier_recovery_by_return ON school.textbook_commands(org,original)
  WHERE kind='supplier-return-receive';

CREATE FUNCTION school.textbook_recovered_quantity(p_org text,p_return uuid)
RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(sum(l.delta),0)
  FROM school.textbook_commands c JOIN school.textbook_lines l ON (l.org,l.command)=(c.org,c.id)
  WHERE c.org=p_org AND c.original=p_return AND c.kind='supplier-return-receive'
$$;
REVOKE ALL ON FUNCTION school.textbook_recovered_quantity(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.textbook_recovered_quantity(text,uuid) TO staff_app;
