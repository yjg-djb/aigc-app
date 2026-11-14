"""Desktop-only metadata siblings. No rebuild or change to any filesystem layer.

Docker Desktop's reserved label is stripped by container creation even when set
explicitly. Remove only that label from a local test image's config so the
UNCHANGED formal label verifier can run. Never a server image preparation path.
"""
import copy,hashlib,io,json,os,subprocess,sys,tarfile,uuid
from pathlib import Path
ROOT=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
SOURCES={'agent':'sha256:ccd5c05288fbf6dc7cf274af74057398710e5f338529f71572af3f65d4f08a07',
         'api':'sha256:d4df9fab3e00817359dedaf863ae78c11995a3076e7fbc442c44cdb15f3e69c8'}
KEY='desktop.docker.io/ports.scheme'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,separators=(',',':')).encode()
def docker(args):
    return subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True,check=True,timeout=180,
        env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')}).stdout
def main():
    assert sys.platform=='win32'
    context=json.loads(docker(['context','inspect','desktop-linux']))[0]
    assert context['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
    info=json.loads(docker(['info','--format','{{json .}}']))
    assert info['OperatingSystem']=='Docker Desktop' and info['ServerVersion']=='29.6.2'
    token=uuid.uuid4().hex;out=ROOT/'.tmp'/('service-fixture-images-'+token);out.mkdir()
    proof=dict(format='ido-local-service-metadata-siblings-v1',productionImages=False,filesystemLayersChanged=False,
        onlyRemovedLabel=KEY,engine='Docker Desktop 29.6.2',images={})
    for role,image in SOURCES.items():
        before=json.loads(docker(['image','inspect',image]))[0];assert before['Id']==image
        if KEY not in (before['Config'].get('Labels') or {}):
            proof['images'][role]=dict(source=image,image=image,tag=None,labelWasAbsent=True,
                rootfsUnchanged=True,allOtherConfigValuesUnchanged=True)
            continue
        original=out/(role+'-source.tar');docker(['image','save','--output',str(original),image])
        assert original.stat().st_size<512*1024*1024
        tag='ido-local-real-services-'+role+':'+token;archive=out/(role+'-fixture.tar')
        with tarfile.open(original) as source,tarfile.open(archive,'w',format=tarfile.PAX_FORMAT) as target:
            rows=json.load(source.extractfile('manifest.json'));assert len(rows)==1
            row=rows[0];config_raw=source.extractfile(row['Config']).read();config=json.loads(config_raw)
            assert config['config']['Labels'].get(KEY)=='v2'
            changed=copy.deepcopy(config);del changed['config']['Labels'][KEY]
            new=canonical(changed);config_name=sha(new)+'.json'
            def add(name,raw):
                entry=tarfile.TarInfo(name);entry.size=len(raw);entry.mode=0o444;target.addfile(entry,io.BytesIO(raw))
            add(config_name,new)
            # Preserve the saved layer blobs exactly; no extraction, flattening,
            # RUN, provider access, Windows metadata projection or added layer.
            layers={}
            for name in row['Layers']:
                entry=source.getmember(name);assert entry.isfile() and entry.size<512*1024*1024
                raw=source.extractfile(entry).read();layers[name]=sha(raw);add(name,raw)
            add('manifest.json',canonical([dict(Config=config_name,RepoTags=[tag],Layers=row['Layers'])]))
        docker(['image','load','--input',str(archive)])
        after=json.loads(docker(['image','inspect',tag]))[0]
        expected=copy.deepcopy(before['Config']);assert expected['Labels'].pop(KEY)=='v2'
        assert after['Config']==expected and after['RootFS']==before['RootFS']
        assert (after['Os'],after['Architecture'])==(before['Os'],before['Architecture'])==('linux','amd64')
        proof['images'][role]=dict(source=image,image=after['Id'],tag=tag,sourceConfigSha256=sha(config_raw),
            testConfigSha256=sha(new),archiveSha256=sha(archive.read_bytes()),sourceArchiveSha256=sha(original.read_bytes()),
            layers=layers,rootfsUnchanged=True,allOtherConfigValuesUnchanged=True)
    proof['status']='local-metadata-siblings-verified'
    (out/'receipt.json').write_bytes(canonical(proof))
    print(json.dumps(dict(path=str(out/'receipt.json'),images={k:v['image'] for k,v in proof['images'].items()})))
if __name__=='__main__':main()
