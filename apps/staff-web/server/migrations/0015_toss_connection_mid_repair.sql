CREATE OR REPLACE FUNCTION billing.bind_toss_mid(target text, academy text, reported text, invoice_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  stored_as_client_key boolean;
BEGIN
  IF reported IS NULL OR btrim(reported)='' THEN RETURN false; END IF;

  SELECT left(c.mid,8)='test_ck_' AND c.mid=c.client_key
    INTO stored_as_client_key
    FROM billing.toss_connections c
    WHERE c.mid=target AND c.org=academy AND c.version=1;
  IF NOT FOUND THEN RETURN false; END IF;

  IF left(target,1)='~' OR stored_as_client_key THEN
    IF reported=target OR NOT EXISTS (
      SELECT FROM billing.invoices i WHERE i.id=invoice_id AND i.org=academy AND i.merchant_mid=target
    ) THEN RETURN false; END IF;
  ELSIF target<>reported THEN
    RETURN false;
  END IF;

  IF stored_as_client_key THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(target,37));
    IF target<>(
      SELECT c.client_key FROM billing.toss_connections c
        WHERE c.mid=target AND c.org=academy ORDER BY c.version DESC LIMIT 1
    ) THEN RETURN false; END IF;
    UPDATE billing.toss_merchant_ids SET provider_mid=reported
      WHERE connection_id=target AND provider_mid=target;
  END IF;
  INSERT INTO billing.toss_merchant_ids(connection_id,provider_mid) VALUES(target,reported)
    ON CONFLICT DO NOTHING;
  RETURN EXISTS (SELECT FROM billing.toss_merchant_ids WHERE connection_id=target AND provider_mid=reported);
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$fn$;
