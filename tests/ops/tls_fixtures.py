"""Generate disposable synthetic PKI to a caller-owned pipe; never save private keys."""
import datetime
import hashlib
import json
import sys


def generate():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec, rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    now = datetime.datetime.now(datetime.timezone.utc)
    rsa_key = lambda bits=2048: rsa.generate_private_key(public_exponent=65537, key_size=bits)
    name = lambda text: x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, text)])
    pem = lambda cert: cert.public_bytes(serialization.Encoding.PEM).decode("ascii")
    private = lambda key: key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                            serialization.NoEncryption()).decode("ascii")
    root_key, leaf_key, other_key = rsa_key(), rsa_key(), rsa_key()

    def certificate(key, subject, issuer, issuer_key, *, ca=False, path_length=None, sans=None,
                    before=-60, after=30*86400, client_only=False):
        value = (x509.CertificateBuilder().subject_name(subject).issuer_name(issuer).public_key(key.public_key())
                 .serial_number(x509.random_serial_number()).not_valid_before(now + datetime.timedelta(seconds=before))
                 .not_valid_after(now + datetime.timedelta(seconds=after))
                 .add_extension(x509.BasicConstraints(ca=ca, path_length=path_length), critical=True)
                 .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
                 .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer_key.public_key()), critical=False)
                 .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=not ca,
                     data_encipherment=False, key_agreement=False, key_cert_sign=ca, crl_sign=ca,
                     encipher_only=False, decipher_only=False), critical=True))
        if not ca:
            value = value.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH if client_only else ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        if sans is not None:
            value = value.add_extension(x509.SubjectAlternativeName([x509.DNSName(item) for item in sans]), critical=False)
        return value.sign(issuer_key, hashes.SHA256())

    root_subject = name("IDO disposable test root")
    root = certificate(root_key, root_subject, root_subject, root_key, ca=True, path_length=1, before=-86400, after=365*86400)
    authority = pem(root)
    root_pin = hashlib.sha256(root.public_bytes(serialization.Encoding.DER)).hexdigest()
    def item(key=leaf_key, issuer=root_subject, issuer_key=root_key, **options):
        options.setdefault("sans", ["staging.fcztcx.com"])
        leaf = certificate(key, name("staging.fcztcx.com"), issuer, issuer_key, **options)
        return {"format": "ido-linux-tls-credentials-v1", "executionId": "a" * 32,
                "keyPem": private(key), "certificatePem": pem(leaf), "authorityPem": authority}
    cases = {"good": item(), "wrong_san": item(sans=["other.invalid"]), "cn_only": item(sans=None),
             "wildcard": item(sans=["*.fcztcx.com"]), "expired": item(before=-3600, after=-60),
             "future": item(before=86400), "near_expiry": item(after=3*86400), "client_only": item(client_only=True),
             "weak_key": item(key=rsa_key(1024)), "ecdsa": item(key=ec.generate_private_key(ec.SECP256R1()))}
    cases["wrong_key"] = {**cases["good"], "keyPem": private(other_key)}
    other_root = name("Other disposable CA")
    cases["wrong_issuer"] = item(issuer=other_root, issuer_key=other_key)
    intermediate_key = rsa_key()
    intermediate_subject = name("IDO disposable intermediate")
    intermediate = certificate(intermediate_key, intermediate_subject, root_subject, root_key, ca=True, path_length=0)
    cases["chain"] = item(issuer=intermediate_subject, issuer_key=intermediate_key)
    cases["chain"]["certificatePem"] += pem(intermediate)
    return {"authorityPin": root_pin, "cases": cases}


if __name__ == "__main__":
    try:
        sys.stdout.write(json.dumps(generate()))
    except Exception:
        sys.stderr.write("TLS_SYNTHETIC_FIXTURE_GENERATION_FAILED\n")
        sys.exit(1)
