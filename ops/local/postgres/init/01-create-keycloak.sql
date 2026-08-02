\set keycloak_password `echo "$KEYCLOAK_DB_PASSWORD"`

CREATE USER keycloak WITH PASSWORD :'keycloak_password';
CREATE DATABASE keycloak OWNER keycloak;
