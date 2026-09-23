"""Real PostgreSQL transaction/rollback rehearsal in an owned disposable container."""
import importlib.util
import json
from pathlib import Path
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def main():
    repair = load(ROOT / 'scripts/experience-catalog/repair-ski-try-on.py')
    catalog = load(ROOT / 'ops/display-repair/catalog.py')
    name = 'ido-display-catalog-test-' + uuid.uuid4().hex[:12]
    def docker(*args, data=None, check=True):
        return subprocess.run(['docker', *args], input=data, capture_output=True, check=check, timeout=45)
    # Existing local image only; no pulls, host ports, bind mounts or persistent volumes.
    docker('image', 'inspect', 'postgres:16')
    cid = docker('run', '--pull=never', '--rm', '-d', '--network=none', '--name', name,
        '--label', 'io.ido.display-rehearsal=' + name, '--tmpfs', '/var/lib/postgresql/data',
        '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:16').stdout.decode().strip()
    try:
        for _ in range(40):
            if docker('exec', cid, 'pg_isready', '-U', 'postgres', check=False).returncode == 0:
                break
            time.sleep(0.25)
        else:
            raise RuntimeError('POSTGRES_NOT_READY')
        def sql(text, check=True):
            return docker('exec', '-i', cid, 'psql', '-X', '-qAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
                          data=text.encode(), check=check)
        sql('CREATE TABLE products (id uuid primary key,sku text,category text,cover_url text,status text,'
            'catalog_attributes jsonb,metadata jsonb,updated_at timestamptz);')
        products = json.loads((ROOT / 'scripts/experience-catalog/catalog-manifest.json').read_bytes())['products']
        for item in products:
            if item['id'] not in repair.IDS:
                continue
            values = [repair.quote(item[k]) for k in ('id','sku','category','cover_url','status')]
            values.extend(repair.quote(json.dumps(item[k])) for k in ('catalog_attributes','metadata'))
            sql('INSERT INTO products VALUES(' + ','.join([*values, "'2026-09-23T00:00:00Z'"]) + ');')
        def snapshot():
            return json.loads(sql(repair.snapshot() + ';').stdout)
        before = snapshot()
        repair.validate(before)
        after = json.loads(sql(catalog.transaction(repair, before)).stdout)
        catalog.check_after(repair, before, after)
        assert snapshot() == after
        restored = json.loads(sql(catalog.transaction(repair, after, before)).stdout)
        assert restored == before and snapshot() == before
        after = json.loads(sql(catalog.transaction(repair, before)).stdout)
        sql('UPDATE products SET catalog_attributes=catalog_attributes || \'{"concurrent":"preserve"}\'::jsonb WHERE id='
            + repair.quote(repair.IDS[0]) + '::uuid;')
        changed = snapshot()
        assert sql(catalog.transaction(repair, after, before), check=False).returncode != 0
        assert snapshot() == changed  # conditional rollback did not overwrite another change
        assert sql(catalog.transaction(repair, before), check=False).returncode != 0
        assert snapshot() == changed  # stale apply snapshot also leaves all rows intact
        print(json.dumps(dict(status='catalog-postgres-rehearsal-passed', products=5,
            applied=True, rollbackExact=True, concurrentRollbackRejected=True, concurrentApplyRejected=True)))
    finally:
        observed = json.loads(docker('inspect', cid).stdout)[0]
        assert observed['Id'] == cid and observed['Config']['Labels']['io.ido.display-rehearsal'] == name
        docker('rm', '-f', cid)


if __name__ == '__main__':
    main()
