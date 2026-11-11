"""Read-only routing/TLS inventory; no raw config, keys, reload or ACME calls."""
import hashlib, json, os, re, shutil, socket, ssl, stat, subprocess
from pathlib import Path

def emit(kind, **values):
    print(json.dumps(dict(kind=kind, **values), ensure_ascii=True))

def routing_lines(raw):
    # A projection for review, not a parser or proof of the running master's config.
    rows=[]
    for number, line in enumerate(raw.decode("utf-8").splitlines(), 1):
        if re.fullmatch(r"# configuration file /[A-Za-z0-9_./-]+:", line):
            rows.append([number, line])
        elif re.fullmatch(r"\s*(include|listen|server_name|proxy_pass|proxy_ssl_trusted_certificate|proxy_ssl_verify|proxy_ssl_name|proxy_ssl_server_name)\s+[A-Za-z0-9_./*:; \[\]-]+;\s*(?:#.*)?", line):
            rows.append([number, line.split("#",1)[0].strip()])
    if len(rows)>300: raise ValueError("ROUTING_OUTPUT_LIMIT")
    return rows

def main():
    global phase
    phase="host"
    assert os.geteuid()==0 and socket.gethostname().split(".")[0]=="ido-staging-app-01", "WRONG_HOST_OR_USER"
    nginx=shutil.which("nginx")
    assert nginx and nginx.startswith(("/usr/sbin/","/usr/bin/","/sbin/","/bin/")), "NGINX_PATH_UNEXPECTED"
    phase="nginx-config"
    r=subprocess.run([nginx,"-T"],capture_output=True,timeout=20)
    emit("nginx", binary=nginx, diskConfigTestPassed=r.returncode==0, configSha256=hashlib.sha256(r.stdout).hexdigest(), runningConfigVerified=False)
    assert r.returncode==0 and len(r.stdout)<=4000000, "NGINX_CONFIG_TEST_FAILED_OR_TOO_LARGE"
    for number,line in routing_lines(r.stdout): emit("routing",line=number,value=line)
    phase="paths"
    for name in ("/etc/nginx/conf.d","/etc/nginx/ido-production-api","/etc/nginx/conf.d/ido-production-api.conf","/var/lib/letsencrypt","/var/lib/letsencrypt/ido-production-api","/etc/letsencrypt/live/ido-production-api","/etc/letsencrypt/renewal/ido-production-api.conf"):
        p=Path(name)
        try:
            s=p.lstat(); emit("path",path=name,exists=True,mode=oct(stat.S_IMODE(s.st_mode)),uid=s.st_uid,gid=s.st_gid,symlink=stat.S_ISLNK(s.st_mode),directory=stat.S_ISDIR(s.st_mode))
        except FileNotFoundError: emit("path",path=name,exists=False)
    phase="account-count"
    accounts=Path("/etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory")
    emit("acme", productionAccountCount=sum(p.is_dir() and not p.is_symlink() for p in accounts.iterdir()) if accounts.is_dir() else 0, accountFilesRead=False)
    phase="upstream-ca"
    ca=Path("/etc/nginx/ido-mobile-candidate/authority.pem")
    s=ca.lstat(); assert stat.S_ISREG(s.st_mode) and s.st_size<=65536, "CA_FILE_INVALID"
    raw=ca.read_bytes(); assert b"PRIVATE KEY" not in raw, "CA_NOT_PUBLIC_CERTIFICATE"
    blocks=re.findall(rb"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----",raw,re.S)
    assert 1<=len(blocks)<=10, "CA_BUNDLE_INVALID"
    pins=[hashlib.sha256(ssl.PEM_cert_to_DER_cert(b.decode("ascii"))).hexdigest() for b in blocks]
    emit("upstreamCA",path=str(ca),sha256=hashlib.sha256(raw).hexdigest(),certificatesDerSha256=pins,mode=oct(stat.S_IMODE(s.st_mode)),uid=s.st_uid,gid=s.st_gid)
    phase="upstream-tls"
    context=ssl.create_default_context(cafile=str(ca))
    with socket.create_connection(("127.0.0.1",18443),timeout=8) as connection:
        with context.wrap_socket(connection,server_hostname="staging.fcztcx.com") as tls:
            cert=tls.getpeercert(); emit("upstreamTLS",verified=True,expires=cert.get("notAfter"),peerDerSha256=hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest())
            phase="upstream-health"
            tls.sendall(b"GET /mobile-candidate/app-api/api/health/ready HTTP/1.1\r\nHost: staging.fcztcx.com\r\nConnection: close\r\n\r\n")
            status=tls.makefile("rb").readline(256)
            match=re.fullmatch(rb"HTTP/1\.[01] ([0-9]{3}) [^\r\n]*\r\n",status)
            emit("upstreamHealth",httpStatus=int(match.group(1)) if match else None,bodyRead=False)
    emit("complete",servicesChanged=False,certificateIssued=False,deploymentReady=False)

if __name__=="__main__":
    try: main()
    except Exception as error:
        emit("stopped",phase=globals().get("phase","start"),errorType=type(error).__name__,servicesChanged=False)
        raise SystemExit(1)
