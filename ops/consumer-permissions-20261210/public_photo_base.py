import re
from urllib.parse import urlsplit


def management_photo_base(compose):
    public = compose["services"]["api"]["environment"]
    origin = public["AGENT_APP_MEDIA_ORIGIN"]
    prefix = public["AGENT_APP_MEDIA_PATH_PREFIX"]
    parsed = urlsplit(origin)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or parsed.query or parsed.fragment or parsed.path not in ("", "/")
            or not re.fullmatch(r"(?:/[a-z0-9-]+)*", prefix)):
        raise ValueError("Invalid public product photo base")
    return origin.rstrip("/") + prefix
