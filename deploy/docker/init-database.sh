#!/bin/sh
set -eu
APP_PASSWORD=$(cat /run/secrets/app_database_password)
export APP_PASSWORD
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv app_password APP_PASSWORD
CREATE ROLE jurnal_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
CREATE DATABASE jurnal OWNER jurnal_app;
CREATE DATABASE jurnal_restore_check OWNER jurnal_app;
SQL
unset APP_PASSWORD
