"""Bound five-test-product field repair and conditional rollback; no schema writes."""
import json


def require(ok):
    if ok is not True:
        raise ValueError('DISPLAY_CATALOG_REFUSED')


def transaction(repair, expected, restore=None):
    repair.validate(expected)
    if restore is not None:
        repair.validate(restore)
        require({r['id'] for r in restore} == {r['id'] for r in expected})
    rows = ["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s';",
        "DO $check$ BEGIN IF (" + repair.snapshot(True) + ") IS DISTINCT FROM "
        + repair.quote(json.dumps(expected)) + "::jsonb THEN RAISE EXCEPTION 'CATALOG_CONCURRENT_CHANGE'; END IF; END $check$;"]
    for row in expected:
        if restore is None:
            if row['catalog_attributes'].get('try_on_slot') == 'outerwear':
                continue
            update = "catalog_attributes=catalog_attributes || '{\"try_on_slot\":\"outerwear\"}'::jsonb,updated_at=clock_timestamp()"
        else:
            before = next(item for item in restore if item['id'] == row['id'])
            update = ('catalog_attributes=' + repair.quote(json.dumps(before['catalog_attributes']))
                      + '::jsonb,updated_at=' + repair.quote(before['updated_at']) + '::timestamptz')
        rows.append('UPDATE products SET ' + update + ' WHERE id=' + repair.quote(row['id']) + '::uuid;')
    return '\n'.join([*rows, repair.snapshot() + ';', 'COMMIT;'])


def check_after(repair, before, after):
    repair.validate(after)
    require(len(after) == len(before))
    for old in before:
        new = next(r for r in after if r['id'] == old['id'])
        expected = {**old, 'catalog_attributes': {**old['catalog_attributes'], 'try_on_slot': 'outerwear'},
                    'updated_at': new['updated_at']}
        require(new == expected)


def apply(host, repair):
    host.guard('finish')
    require(host.health.verify_ready('after', True) is True)
    require(not (host.folder / 'catalog-before.json').exists())
    # Database adapter expects an object, so keep the row array inside an object.
    read_query = "SELECT json_build_object('products',(" + repair.snapshot() + '));'
    host.db.allowed[read_query] = 'json'
    before = host.db.database(read_query)['products']
    repair.validate(before)
    host.record('catalog-before', before)  # fsync occurs before SQL dispatch
    needed = sum(row['catalog_attributes'].get('try_on_slot') != 'outerwear' for row in before)
    host.record('catalog-dispatch', dict(products=5, fields=['catalog_attributes.try_on_slot', 'updated_at']))
    state = host.reader.read()
    bound = host.db.binding(state)
    host.guard('finish')
    raw = host.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-U', 'postgres', '-d', repair.DATABASE,
        '-qAt', '-v', 'ON_ERROR_STOP=1'], transaction(repair, before).encode(), timeout=30, limit=65536)
    require(host.db.binding(host.reader.read()) == bound)
    after = json.loads(raw)
    check_after(repair, before, after)
    host.record('catalog-after', after)
    actual = host.db.database(read_query)['products']
    require(actual == after)
    host.record('catalog-complete', dict(updated=needed, verified=5))
    return dict(updated=needed, verified=5)
