"""Prepare one copy/paste command; this does not contact or mutate the server."""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SQL_FILES = [ROOT / 'scripts/staging-wardrobe' / name for name in ('fix-public-kind.sql', 'fix-market-assets.sql')]
OUTPUT = ROOT / '.tmp/ido-wardrobe-v1/delivery/修复分享和市场.txt'

TEMPLATE = r'''import hashlib,json,os,re,socket,stat,sys,tempfile
from pathlib import Path
code='WARDROBE_REPAIR_TARGET'
attempted=False
try:
    assert sys.platform=='linux' and os.geteuid()==0 and sys.flags.isolated and sys.dont_write_bytecode and socket.gethostname().split('.')[0]=='ido-staging-app-01'
    os.umask(0o077)
    code='WARDROBE_REPAIR_HELPER'
    source=Path('/var/lib/ido-wardrobe-import-f3d201b03cb9e532/import-wardrobe.py')
    for p in [source.parent,*source.parent.parents]:
        s=p.lstat()
        assert stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022
    fd=os.open(source,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        before=os.fstat(f.fileno())
        assert stat.S_ISREG(before.st_mode) and before.st_uid==0 and before.st_nlink==1 and not before.st_mode&0o022 and 0<before.st_size<=32768
        raw=f.read(32769)
        identity=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        assert identity(before)==identity(os.fstat(f.fileno()))==identity(source.lstat())
    assert hashlib.sha256(raw).hexdigest()=='6e45931442505b8899ea7307fd00016577d1ccb52ad9e47292ca3cfc0d3fb289'
    lib={'__name__':'wardrobe_repair_library','__file__':str(source)}
    exec(compile(raw,str(source),'exec'),lib)
    lib['target']()
    code='WARDROBE_REPAIR_IMPORT_RECEIPT'
    receipt_raw,_=lib['read_file'](lib['BACKUP']/'receipt.json',131072,True)
    receipt=json.loads(receipt_raw)
    assert receipt.get('format')=='ido-wardrobe-import-v1' and receipt.get('executionId')==lib['ID'] and receipt.get('status')=='wardrobe-imported' and receipt.get('phase')=='complete' and receipt.get('databaseCommitConfirmed') is True
    assert receipt.get('assetsManifestSha256')==lib['ASSET_MANIFEST_SHA'] and receipt.get('catalogManifestSha256')==lib['CATALOG_MANIFEST_SHA']
    sql=__SQL_LITERAL__
    assert hashlib.sha256(sql).hexdigest()=='__SQL_SHA__'
    code='WARDROBE_REPAIR_DATABASE_IDENTITY'
    with tempfile.TemporaryDirectory(prefix='ido-wardrobe-repair-',dir='/run') as config:
        os.chmod(config,0o700)
        prefix=lib['docker_prefix'](config)
        app=lib['database_container'](prefix,'app-db')
        identity=lib['database_container'](prefix,'identity-db')
        query=("begin read only; select u.id from user_entity u join realm r on r.id=u.realm_id where r.name='"+lib['REALM']+"' and u.username='candidate-a' and u.enabled=true; rollback;").encode('ascii')
        ids=lib['psql'](prefix,identity,'keycloak','keycloak',query).decode('ascii').splitlines()
        assert ids==['e175a6f8-515e-4432-9ff4-036d0d54c3c7']
        assert lib['database_container'](prefix,'app-db')==app and lib['database_container'](prefix,'identity-db')==identity
        code='WARDROBE_REPAIR_TRANSACTION'
        print(json.dumps({'status':'wardrobe-repair-starting','scope':'seven-publication-kinds-and-six-market-image-fields'}),flush=True)
        attempted=True
        lines=lib['psql'](prefix,app,lib['DB'],'postgres',sql,transaction=True).decode('ascii').splitlines()
        assert len(lines)==2
        kinds,market=map(json.loads,lines)
        assert kinds['status']=='wardrobe-public-kind-fixed' and kinds['executionId']==lib['ID'] and kinds['checkedPublications']==7 and type(kinds['changedPublications']) is int and 0<=kinds['changedPublications']<=7 and kinds['otherColumnsChanged'] is False
        assert market['status']=='wardrobe-market-assets-fixed' and market['executionId']==lib['ID'] and market['checkedItems']==5 and type(market['changedItems']) is int and 0<=market['changedItems']<=5 and type(market['changedStores']) is int and 0<=market['changedStores']<=1 and market['otherColumnsChanged'] is False
    result={'status':'wardrobe-main-pages-fixed','executionId':lib['ID'],'changedPublications':kinds['changedPublications'],'changedMarketImages':market['changedItems'],'changedStoreLogos':market['changedStores'],'databaseCommitConfirmed':True,'nginxChanged':False,'existingAccountsReset':False,'publicInternetVerified':False}
    print(json.dumps(result,separators=(',',':')),flush=True)
except Exception as error:
    if isinstance(error,RuntimeError) and re.fullmatch('WARDROBE_[A-Z_]+',str(error)):code=str(error)
    print(json.dumps({'status':'wardrobe-repair-stopped','code':code,'databaseMayHaveChanged':attempted,'stopHere':True}),flush=True)
    sys.exit(1)
'''

def main():
    sql = b'\n'.join(source.read_bytes() for source in SQL_FILES)
    body = TEMPLATE.replace('__SQL_LITERAL__', repr(sql)).replace('__SQL_SHA__', hashlib.sha256(sql).hexdigest())
    compile(body, '<wardrobe-public-repair>', 'exec')
    command = "sudo -n /usr/bin/python3 -I -B - <<'IDO_WARDROBE_REPAIR'\n" + body + "IDO_WARDROBE_REPAIR\n"
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(command, encoding='utf-8', newline='\n')
    print(str(OUTPUT))

if __name__ == '__main__':
    main()
