-- Oracle PL/SQL script (.plsql)
-- Tests compound BEGIN...END block retention, Oracle q'[...]' quoting,
-- and standalone '/' block terminator handling.

CREATE OR REPLACE PROCEDURE dbstudio_demo_proc IS
BEGIN
  DBMS_OUTPUT.PUT_LINE(q'[Hello from PL/SQL; semicolons stay intact]');
END dbstudio_demo_proc;
/

SELECT q'{Status: OK; Ready}' AS message FROM DUAL;
