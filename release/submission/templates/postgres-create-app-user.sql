-- DBA nümunəsi: parolu dəyişin və PostgreSQL administratoru ilə psql-də işlədin.
-- Tətbiq hesabı superuser deyil və başqa bazaları/rolları yarada bilmir.
CREATE ROLE jurnal_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD '<a-long-random-password>';
CREATE DATABASE jurnal OWNER jurnal_app ENCODING 'UTF8' TEMPLATE template0;
CREATE DATABASE jurnal_restore_check OWNER jurnal_app ENCODING 'UTF8' TEMPLATE template0;
\connect jurnal
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO jurnal_app;
\connect jurnal_restore_check
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO jurnal_app;
-- İlk hesabı SQL ilə deyil, backend dayandırılmış halda db:create-admin ilə yaradın.
