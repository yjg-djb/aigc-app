"""Local test certificate only. Private input stays in memory; stdout contains only the certificate."""
import datetime
import ipaddress
import re
import sys

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"[a-f0-9]{32}", sys.argv[1]):
        raise ValueError("invalid owner")
    pem = sys.stdin.buffer.read(4097)
    if len(pem) > 4096:
        raise ValueError("input too large")
    key = serialization.load_pem_private_key(pem, password=None)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "IDO local candidate " + sys.argv[1])])
    now = datetime.datetime.now(datetime.timezone.utc)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(seconds=5))
        .not_valid_after(now + datetime.timedelta(days=1))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), critical=False)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False,
                                    data_encipherment=False, key_agreement=False, key_cert_sign=False,
                                    crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
        .sign(key, hashes.SHA256())
    )
    sys.stdout.buffer.write(certificate.public_bytes(serialization.Encoding.PEM))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.stderr.write("CANDIDATE_CERTIFICATE_GENERATION_FAILED\n")
        sys.exit(1)
