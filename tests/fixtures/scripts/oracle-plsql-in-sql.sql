-- Plain .sql file containing Oracle PL/SQL syntax.
-- Expected: Database Studio detects PL/SQL from content and shows a warning
-- when connected to a non-Oracle database (e.g., MS SQL or SQLite).

DECLARE
  v_count NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_count FROM DUAL;
  IF v_count > 0 THEN
    DBMS_OUTPUT.PUT_LINE('Rows found: ' || v_count);
  END IF;
END;
/

SELECT SYSDATE AS current_time FROM DUAL;
