"""Derive paired DB frames from the original fixed job's pinned public programs."""
import hashlib
import json
from pathlib import Path

OWNER = "34bcd68236c945dcaa6c181b1d505867"
WEB_LOGIN = "ido_consumer_web"
AGENT_LOGIN = "ido_python_agent"
PINS = {
    "api-start.mjs": "d91f23a2c62ee55fec3043962d5f26f647d5632769be514f35bc224dedf1878b",
    "linux-ai-credentials.py": "86e415b0a7fed6b6bdb67416e5a962f2e94101ace9b7e162b46e2ac6fe3619ac",
    # The Agent hash is from the local 0149 release. Compare it to the
    # signed host release inventory before permitting a production handover.
    "agent-start.py": "315282b66801248e86c366bba04009c2fa84ac6523f50a504513cbcb381c135b",
}


def replace_once(source, before, after):
    if source.count(before) != 1:
        raise ValueError("SUCCESSOR_PUBLIC_SOURCE_STRUCTURE_CHANGED")
    return source.replace(before, after)


def derive_web_sender(raw):
    """Give the Web a private fixed login while retaining the existing Agent contract."""
    if hashlib.sha256(raw).hexdigest() != PINS["linux-ai-credentials.py"]:
        raise ValueError("SUCCESSOR_PUBLIC_SOURCE_DIGEST_CHANGED")
    s=raw.decode()
    s=replace_once(s,'names |= {"accessKeyId",','names |= {"databaseRole", "accessKeyId",')
    s=replace_once(s,'expected_format = "ido-ai-designer-startup-v1"','expected_format = "ido-ai-designer-startup-v2"')
    s=replace_once(s,'        if role == "api":\n            require(re.fullmatch', '        if role == "api":\n            require(value["databaseRole"] == "'+WEB_LOGIN+'")\n            require(re.fullmatch')
    s=replace_once(s,'def __init__(self, original, raw):','def __init__(self, original, raw, web_login):')
    s=replace_once(s,'        self.values = parse(raw)','''        self.values = parse(raw)
        require(isinstance(web_login, bytearray) and re.fullmatch(rb"[a-f0-9]{64}\\n",web_login))
        for source_role in ("app-db","identity-db"):
            original_login=original.frame(source_role)
            try: require(web_login != original_login)
            finally: original_login[:] = b"\\0" * len(original_login)
        self.web_login=bytearray(web_login)''')
    s=replace_once(s,'password = self.original.frame("app-db")','password = bytearray(self.web_login) if role == "api" else self.original.frame("app-db")')
    s=replace_once(s,'{"format": "ido-ai-designer-startup-v1" if','{"format": "ido-ai-designer-startup-v2" if')
    s=replace_once(s,'value.update(accessKeyId=','value.update(databaseRole="'+WEB_LOGIN+'",accessKeyId=')
    s=replace_once(s,'        for value in self.values.values():','        self.web_login[:] = b"\\0" * len(self.web_login)\n        for value in self.values.values():')
    s=replace_once(s,'original.FILE_LIMITS, "ai": LIMIT}', 'original.FILE_LIMITS, "ai": LIMIT, "web-db": 65}')
    s=replace_once(s,'base, raw = None, bytearray()','base, raw, web_login = None, bytearray(), bytearray()')
    s=replace_once(s,'result = AiCredentials(base, raw)','web_login=original.read_private_credential("web-db")\n        result = AiCredentials(base, raw,web_login)')
    s=replace_once(s,'if base is not None:', 'web_login[:] = b"\\0" * len(web_login)\n        if base is not None:')
    return s.encode()


def derive(name, raw):
    if hashlib.sha256(raw).hexdigest() != PINS[name]:
        raise ValueError("SUCCESSOR_PUBLIC_SOURCE_DIGEST_CHANGED")
    s = raw.decode("utf-8")
    if name == "api-start.mjs":
        s = replace_once(s, '"databasePassword", "executionId"', '"databasePassword", "databaseRole", "executionId"')
        s = replace_once(s, '"ido-ai-designer-startup-v1"', '"ido-ai-designer-startup-v2"')
        s = replace_once(s, 'value.role !== "api"', 'value.role !== "api" || value.databaseRole !== "' + WEB_LOGIN + '"')
        s = replace_once(s, '|| environment.APP_SCHEMA_VERSION', '|| environment.ACCOUNT_DELETION_WEB_ROLE !== "' + WEB_LOGIN + '"\n    || environment.WEB_CONSUMER_IDENTITY_SYNC !== "restricted-v1"\n    || environment.PAYMENT_RUNTIME_MODE !== "external" || environment.ACCOUNT_DELETION_MODE !== "external"\n    || environment.APP_SCHEMA_VERSION')
        s = replace_once(s, 'postgresql://postgres:${value.databasePassword}', 'postgresql://${value.databaseRole}:${value.databasePassword}')
    elif name == "agent-start.py":
        s = replace_once(s, '"postgresql+asyncpg://postgres:" + value["databasePassword"]',
                         '"postgresql+asyncpg://" + value["databaseRole"] + ":" + value["databasePassword"]')
        s = replace_once(s, 'if environment.get("CANDIDATE_DATABASE_NAME") !=',
                         'if value["databaseRole"] != "' + AGENT_LOGIN + '" or environment.get("CANDIDATE_DATABASE_NAME") !=')
    else:
        s = replace_once(s, '"databasePassword", "serviceToken"}', '"databasePassword", "databaseRole", "serviceToken"}')
        s = replace_once(s, '"ido-ai-designer-startup-v1" if role == "api" else "ido-ai-startup-v1"\n',
                         '"ido-ai-designer-startup-v2" if role == "api" else "ido-ai-startup-v2"\n'
                         '        require(value["databaseRole"] == ("' + WEB_LOGIN + '" if role == "api" else "' + AGENT_LOGIN + '"))\n')
        s = replace_once(s, 'def __init__(self, original, raw):','def __init__(self, original, raw, db_logins):')
        s = replace_once(s, 'self.values = parse(raw)', '''self.values = parse(raw)
        require(set(db_logins) == {"api", "agent"})
        require(all(isinstance(v, bytearray) and re.fullmatch(rb"[a-f0-9]{64}\\n", v) for v in db_logins.values()))
        originals = [original.frame("app-db"), original.frame("identity-db")]
        try:
            require(db_logins["api"] != db_logins["agent"])
            require(all(value != old for value in db_logins.values() for old in originals))
            self.db_logins = {k: bytearray(v) for k, v in db_logins.items()}
        finally:
            for old in originals: old[:] = b"\\0" * len(old)''')
        s = replace_once(s, 'password = self.original.frame("app-db")','password = bytearray(self.db_logins[role])')
        s = replace_once(s, '"ido-ai-designer-startup-v1" if role == "api" else "ido-ai-startup-v1",',
                         '"ido-ai-designer-startup-v2" if role == "api" else "ido-ai-startup-v2",\n                     "databaseRole": "' + WEB_LOGIN + '" if role == "api" else "' + AGENT_LOGIN + '",')
        s = replace_once(s, 'for value in self.values.values():',
                         'for value in (*self.values.values(), *self.db_logins.values()):')
        s = replace_once(s, 'original.FILE_LIMITS, "ai": LIMIT}', 'original.FILE_LIMITS, "ai": LIMIT, "web-db": 65, "agent-db": 65}')
        s = replace_once(s, 'base, raw = None, bytearray()', 'base, raw, logins = None, bytearray(), {}')
        s = replace_once(s, 'result = AiCredentials(base, raw)',
                         'logins["api"] = original.read_private_credential("web-db")\n        logins["agent"] = original.read_private_credential("agent-db")\n        result = AiCredentials(base, raw, logins)')
        s = replace_once(s, 'if base is not None:', 'for value in logins.values(): value[:] = b"\\0" * len(value)\n        if base is not None:')
    return s.encode("utf-8")


def main():
    import argparse
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--api", required=True, type=Path)
    p.add_argument("--agent", required=True, type=Path)
    p.add_argument("--credentials", required=True, type=Path)
    p.add_argument("--output", required=True, type=Path)
    args = p.parse_args()
    inputs = {"api-start.mjs": args.api, "agent-start.py": args.agent, "linux-ai-credentials.py": args.credentials}
    files = {name: derive(name, path.read_bytes()) for name, path in inputs.items()}
    args.output.mkdir(exist_ok=False)
    for name, content in files.items():
        (args.output / name).write_bytes(content)
    print(json.dumps({name: hashlib.sha256(content).hexdigest() for name, content in files.items()}))


if __name__ == "__main__":
    main()

