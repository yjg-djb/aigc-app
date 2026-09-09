"""Derive the one-public-image response exception from the sealed v3 edge.

Pure bytes transformation only: no files, network, credentials or services are
touched. The caller owns the new release/template manifest and version root.
"""
import hashlib


SOURCE_BYTES = 9832
SOURCE_SHA256 = 'b18889c55f97da77ad4095b7e73c577d82d005a1b8f4e708e4819e102bd3bb9c'
IMAGE_BYTES = 1447803
IMAGE_SHA256 = '0d6abd2dedba0fe2af86d1f502ab4fed8c063832fb22dec7e594484a552615d8'

REPLACEMENTS = (
    (b'import { request } from "node:http";\n',
     b'import { request } from "node:http";\nimport { createHash } from "node:crypto";\n'),
    (b'      const headers = policy.headers(request$1.headers, configuration.origin);\n',
     b'''      const headers = policy.headers(request$1.headers, configuration.origin);
      const loginImageRequest = route.service === "identity" && ["GET", "HEAD"].includes(request$1.method) &&
        /^\\/mobile-candidate\\/auth\\/resources\\/[A-Za-z0-9_-]{1,128}\\/login\\/ido-consumer\\/img\\/login-reference\\.png$/u.test(route.path);
      if (loginImageRequest) headers["accept-encoding"] = "identity";
'''),
    (b'        }, (incoming) => {\n          const output = [];\n',
     b'''        }, (incoming) => {
          const loginImageResponse = loginImageRequest && incoming.statusCode === 200;
          const responseLimit = loginImageResponse ? 1447803 : 1048576;
          const output = [];
'''),
    (b'            if (size > 1048576) {\n', b'            if (size > responseLimit) {\n'),
    (b'''          incoming.once("end", () => {
            if (settled) return;
            settled = true;
            const outgoing = { ...incoming.headers };
''',
     b'''          incoming.once("end", () => {
            if (settled) return;
            const payload = Buffer.concat(output);
            if (loginImageResponse) {
              const png = String(incoming.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase() === "image/png";
              const plain = [undefined, "identity"].includes(incoming.headers["content-encoding"]);
              const exact = request$1.method === "HEAD"
                ? size === 0 && incoming.headers["content-length"] === "1447803"
                : size === 1447803 && createHash("sha256").update(payload).digest("hex") === "0d6abd2dedba0fe2af86d1f502ab4fed8c063832fb22dec7e594484a552615d8";
              if (!png || !plain || !exact) {
                fail(Error("CANDIDATE_EDGE_PUBLIC_IMAGE_MISMATCH"));
                return;
              }
            }
            settled = true;
            const outgoing = { ...incoming.headers };
'''),
    (b'''            outgoing["content-length"] = String(size);
            response.writeHead(incoming.statusCode ?? 502, outgoing);
            response.end(Buffer.concat(output));
''',
     b'''            outgoing["content-length"] = String(loginImageResponse && request$1.method === "HEAD" ? 1447803 : size);
            response.writeHead(incoming.statusCode ?? 502, outgoing);
            response.end(payload);
'''),
)


def derive(raw: bytes) -> bytes:
    if type(raw) is not bytes or len(raw) != SOURCE_BYTES or hashlib.sha256(raw).hexdigest() != SOURCE_SHA256:
        raise ValueError('EDGE_RESPONSE_SOURCE_MISMATCH')
    result = raw
    for before, after in REPLACEMENTS:
        if result.count(before) != 1:
            raise ValueError('EDGE_RESPONSE_FRAGMENT_MISMATCH')
        result = result.replace(before, after, 1)
    if result.count(b'if (bytes > 1048576)') != 1 or result.count(b'headers["content-length"] ?? 0) > 1048576') != 1:
        raise ValueError('EDGE_REQUEST_LIMIT_CHANGED')
    return result
