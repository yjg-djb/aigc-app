#!/usr/bin/env bash
# Run: sudo -n bash repair-fcztcx.sh apply
# Re-running apply resumes safely. No staging/default/global configuration is edited.
set -euo pipefail
umask 022
case "${1:-}" in apply|http|https) mode=$1 ;; *) echo 'Usage: sudo -n bash repair-fcztcx.sh apply|http|https'; exit 2 ;; esac
[[ $(id -u) == 0 ]] || { echo 'Run with sudo -n bash.'; exit 2; }
for cmd in nginx curl openssl python3 sha256sum systemctl; do command -v "$cmd" >/dev/null || { echo "Missing command: $cmd"; exit 2; }; done
site=/etc/nginx/sites-available/fcztcx-official
enabled=/etc/nginx/sites-enabled/fcztcx-official
static=/srv/ido-website/releases/ido-20261017-6adbab9adf980a9e/site
webroot=/var/lib/letsencrypt/fcztcx-official
cert=/etc/letsencrypt/live/fcztcx-official
hook=/etc/letsencrypt/renewal-hooks/deploy/50-fcztcx-official-nginx-reload
staging=/etc/nginx/sites-available/ido-staging
tmp=$(mktemp -d /tmp/fcztcx-repair.XXXXXX)
trap 'rm -f -- "$tmp/http" "$tmp/https" "$tmp/hook" "$tmp/previous" "$tmp/routes"; rmdir -- "$tmp"' EXIT
fail() { echo "STOP: $*" >&2; exit 1; }
pending() { echo "HTTP_READY_HTTPS_PENDING: $*"; echo 'After correcting the reported issue, rerun: sudo -n bash repair-fcztcx.sh apply'; exit 20; }

cat >"$tmp/http" <<EOF
# Managed only by repair-fcztcx.sh, 2026-10-17.
server {
    listen 80;
    server_name fcztcx.com www.fcztcx.com;
    root $static;
    index index.html;
    autoindex off;
    disable_symlinks on;
    location ^~ /.well-known/acme-challenge/ {
        root $webroot;
        default_type text/plain;
        try_files \$uri =404;
    }
    location / { try_files \$uri \$uri/ =404; }
}
EOF
cat >"$tmp/https" <<EOF
# Managed only by repair-fcztcx.sh, 2026-10-17.
server {
    listen 80;
    server_name fcztcx.com www.fcztcx.com;
    location ^~ /.well-known/acme-challenge/ {
        root $webroot;
        default_type text/plain;
        try_files \$uri =404;
    }
    location / { return 308 https://fcztcx.com\$request_uri; }
}
server {
    listen 443 ssl;
    server_name fcztcx.com www.fcztcx.com;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    root $static;
    index index.html;
    autoindex off;
    disable_symlinks on;
    location / { try_files \$uri \$uri/ =404; }
}
EOF
cat >"$tmp/hook" <<'EOF'
#!/bin/sh
set -eu
if [ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/fcztcx-official ]; then
    nginx -t && systemctl reload nginx
fi
EOF

[[ -d /etc/nginx/sites-available && -d /etc/nginx/sites-enabled ]] || fail 'Expected sites-available/sites-enabled directories are absent.'
[[ ! -L "$site" && ! -d "$site" ]] || fail 'Reserved site path is not a regular file.'
if [[ -e "$site" ]]; then cmp -s "$site" "$tmp/http" || cmp -s "$site" "$tmp/https" || fail 'Reserved site file exists with different contents; it was not overwritten.'; fi
if [[ -e "$enabled" || -L "$enabled" ]]; then
    [[ -L "$enabled" && $(readlink "$enabled") == "$site" && -f "$site" ]] || fail 'Reserved enabled path is occupied; it was not changed.'
fi
if [[ -e "$hook" || -L "$hook" ]]; then [[ ! -L "$hook" && -f "$hook" ]] && cmp -s "$hook" "$tmp/hook" || fail 'Reserved renewal hook already differs.'; fi
[[ $(sha256sum "$static/index.html" | awk '{print $1}') == a170632fd15f078e33b74db9d5e7ba5bdd72a5deba6205b50fd3911aecf680f2 ]] || fail 'Published static index differs from the verified release.'
nginx -t || fail 'Existing nginx configuration fails validation.'
# Keep only routing directives, never store or print the full nginx configuration.
nginx -T 2>/dev/null | awk -v a="$site:" -v b="$enabled:" '
 /^# configuration file / { skip=($4==a || $4==b); next }
 !skip { sub(/#.*/, ""); print }
' | awk 'BEGIN { RS=";" } /(^|[{}\n])[ \t\r\n]*(include|server_name)[ \t\r\n]/ { print $0 ";" }' >"$tmp/routes"
grep -Eq 'include[[:space:]]+/etc/nginx/sites-enabled/\*;' "$tmp/routes" || fail 'The expected sites-enabled wildcard include was not found.'
if awk 'BEGIN { RS=";" } { n=split(tolower($0),x,/[[:space:]{}]+/); for(i=1;i<=n;i++) if(x[i]=="server_name") for(j=i+1;j<=n;j++) { gsub(/["\047]/,"",x[j]); if(x[j]=="fcztcx.com" || x[j]=="www.fcztcx.com") found=1 } } END { exit !found }' "$tmp/routes"; then fail 'Another nginx configuration already claims fcztcx.com or www.fcztcx.com.'; fi
staging_sha=$(sha256sum "$staging")
staging_status() {
    local path
    for path in / /ido/ /manage/ /auth/ /mobile-candidate/app-api/api/health/ready; do
        curl --noproxy '*' -sS -o /dev/null --max-time 10 --resolve staging.fcztcx.com:443:127.0.0.1 -w "$path %{http_code}\n" "https://staging.fcztcx.com$path" || return 1
    done
}
baseline=$(staging_status) || fail 'Cannot capture existing staging HTTPS status.'
check_page() {
    local scheme=$1 port=$2 domain actual
    for domain in fcztcx.com www.fcztcx.com; do
        actual=$(curl --noproxy '*' -fsS --max-time 10 --resolve "$domain:$port:127.0.0.1" "$scheme://$domain/" | sha256sum | awk '{print $1}') || return 1
        [[ $actual == a170632fd15f078e33b74db9d5e7ba5bdd72a5deba6205b50fd3911aecf680f2 ]] || return 1
    done
    [[ $(sha256sum "$staging") == "$staging_sha" && $(staging_status) == "$baseline" ]]
}
activate() {
    local next=$1 scheme=$2 port=$3 had_file=0 had_link=0 ok=0 attempt staged
    if [[ -f "$site" ]]; then cp -p "$site" "$tmp/previous" || { echo 'BACKUP_FAILED: site untouched.' >&2; return 1; }; had_file=1; fi
    [[ ! -L "$enabled" ]] || had_link=1
    staged=$(mktemp "${site}.new.XXXXXX") || return 1
    if ! install -m 0644 "$next" "$staged" || ! mv -f "$staged" "$site"; then rm -f "$staged"; echo 'INSTALL_FAILED: site replacement did not complete.' >&2; return 1; fi
    if { [[ $had_link == 1 ]] || ln -s "$site" "$enabled"; } && nginx -t && systemctl reload nginx; then
        for attempt in 1 2 3 4; do if check_page "$scheme" "$port"; then ok=1; break; fi; sleep 0.25; done
    fi
    if [[ $ok == 1 ]]; then return 0; fi
    echo 'New configuration failed validation; restoring the previous site state.' >&2
    if [[ $had_link == 0 ]]; then rm -f "$enabled" || { echo 'ROLLBACK_FILE_FAILED: could not remove the new link.' >&2; return 1; }; fi
    if [[ $had_file == 1 ]]; then
        if ! cp -p "$tmp/previous" "$staged" || ! mv -f "$staged" "$site"; then rm -f "$staged"; echo 'ROLLBACK_FILE_FAILED: prior configuration could not be restored; do not reload.' >&2; return 1; fi
    else rm -f "$site" || { echo 'ROLLBACK_FILE_FAILED: could not remove the new site.' >&2; return 1; }; fi
    if ! nginx -t || ! systemctl reload nginx; then echo 'ROLLBACK_RELOAD_FAILED: inspect nginx before further changes.' >&2; return 1; fi
    echo 'ROLLBACK_DONE: prior site configuration restored and nginx reloaded.' >&2
    return 1
}
mkdir -p "$webroot/.well-known/acme-challenge"
if cmp -s "$site" "$tmp/https"; then
    check_page https 443 || fail 'Existing managed HTTPS site is unhealthy; no configuration was overwritten.'
else
    activate "$tmp/http" http 80 || fail 'HTTP activation failed; see the rollback status above.'
    echo 'HTTP_READY: both domains serve the verified IDO page locally.'
fi
[[ $mode != http ]] || exit 0

# No long DNS wait: retain HTTP and let the same command resume after propagation.
if ! python3 - <<'PY'
import socket, sys
ok = True
for domain in ('fcztcx.com', 'www.fcztcx.com'):
    try:
        addresses = sorted({r[4][0] for r in socket.getaddrinfo(domain, 80, type=socket.SOCK_STREAM)})
    except OSError as error:
        print(f'DNS {domain}: {error}'); ok = False; continue
    print(f'DNS {domain}: {", ".join(addresses)}')
    ok = ok and addresses == ['47.115.73.81']
sys.exit(0 if ok else 1)
PY
then pending 'Both domain names must resolve only to 47.115.73.81; correct DNS and wait for propagation.'; fi
certificate_ok() {
    [[ -f "$cert/fullchain.pem" && -f "$cert/privkey.pem" ]] &&
    openssl x509 -in "$cert/fullchain.pem" -noout -checkend 86400 >/dev/null &&
    openssl x509 -in "$cert/fullchain.pem" -noout -checkhost fcztcx.com >/dev/null &&
    openssl x509 -in "$cert/fullchain.pem" -noout -checkhost www.fcztcx.com >/dev/null
}
if ! certificate_ok; then
    command -v certbot >/dev/null || pending 'Certbot is not installed; HTTP remains available.'
    # Existing production ACME account only; never auto-register or accept new terms.
    accounts=(/etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory/*)
    [[ ${#accounts[@]} == 1 && -d "${accounts[0]}" ]] || pending 'Expected one existing production Certbot account; inspect account selection before continuing.'
    if ! certbot certonly --non-interactive --webroot -w "$webroot" --account "${accounts[0]##*/}" --cert-name fcztcx-official -d fcztcx.com -d www.fcztcx.com; then pending 'Certbot did not issue the certificate. Review its error; the HTTP site is retained.'; fi
fi
certificate_ok || pending 'Issued certificate did not validate for both domain names; HTTPS was not enabled.'
mkdir -p "$(dirname "$hook")"
install -m 0755 "$tmp/hook" "$hook"
activate "$tmp/https" https 443 || fail 'HTTPS activation failed; see the rollback status above. Certificates were retained.'
echo 'HTTPS_READY: https://fcztcx.com/ and https://www.fcztcx.com/ serve the verified IDO page.'
echo 'STAGING_UNCHANGED: original config hash and five route statuses match the baseline.'
echo 'Renewal reload hook installed for fcztcx-official only. Check the existing Certbot renewal timer.'
echo 'Public-browser verification is still required. Certificate files were not printed.'
