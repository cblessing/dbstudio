-- PostgreSQL PL/pgSQL script (.pgsql)
-- Tests dollar-quoted function body retention and standard SELECT.

CREATE OR REPLACE FUNCTION dbstudio_add_one(x integer)
RETURNS integer AS $$
BEGIN
  RETURN x + 1;
END;
$$ LANGUAGE plpgsql;

SELECT version();
