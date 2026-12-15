-- Jurnalın cədvəlləri yaradıldıqdan sonra DBA jurnal bazasına qoşularaq işlədər.
CREATE ROLE jurnal_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD '<a-different-long-random-password>';
GRANT CONNECT ON DATABASE jurnal TO jurnal_reader;
GRANT USAGE ON SCHEMA public TO jurnal_reader;
GRANT SELECT ON journal_grades, journal_attendance, journal_students, journal_teachers TO jurnal_reader;
-- app_state və journal_records cədvəllərinə hüquq verilmir.
