"""Only read the existing designer schema version; never install or restore."""
CHECKSUM = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
PRESENT = "SELECT json_build_object('present',to_regnamespace('designer_generation') IS NOT NULL);"
VERSION = "SELECT json_build_object('versions',json_agg(v ORDER BY version)) FROM designer_generation.schema_version v;"
IDLE = "SELECT json_build_object('pendingIntents',count(*)) FROM designer_generation.intents WHERE state='pending';"


def status(host):
    host.db.allowed[PRESENT] = 'json'
    if host.db.database(PRESENT) != {'present': True}:
        raise ValueError('DESIGNER_SCHEMA_REQUIRED')
    host.db.allowed[VERSION] = 'json'
    if host.db.database(VERSION) != {'versions': [{'version': 1, 'checksum': CHECKSUM}]}:
        raise ValueError('DESIGNER_SCHEMA_CHECKSUM_MISMATCH')
    return True


def idle(host):
    status(host)
    host.db.allowed[IDLE] = 'json'
    if host.db.database(IDLE) != {'pendingIntents': 0}:
        raise ValueError('DESIGNER_GENERATION_NOT_IDLE')
    return True
