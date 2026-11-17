"""Read-only verification of downloaded rehearsal inputs against returned JSON."""
import argparse,ast,hashlib,json,re,stat,sys,zipfile
from pathlib import Path,PurePosixPath

LIMIT=2*1024**3
def need(ok,code):
 if ok is not True:raise ValueError('REPLICA_RECEIVE_'+code)
def file_sha(p):
 h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1024**2),b''):h.update(b)
 return h.hexdigest()

def verify_returned_receipt(raw,expected):
 v=json.loads(raw)
 if expected.get('format')=='ido-0149-existing-export-observation-v1':
  need(expected.get('status')=='existing-export-files-verified' and expected.get('filesVerified') is True,'RETURN_STATUS')
  need(hashlib.sha256(raw).hexdigest()==expected.get('receiptSha256'),'RETURN_RECEIPT_DIGEST')
 else:need(v==expected,'RECEIPT_BINDING')
 need(v['status']=='exported' and v['format']=='ido-0149-replica-input-export-v1','RECEIPT_FORMAT')
 return v
def verify_sources(p):
 with zipfile.ZipFile(p) as z:
  infos=z.infolist();names=[i.filename for i in infos]
  need(len(names)==len(set(names)) and len(names)<=601,'ZIP_MEMBER_SET')
  need('manifest.json' in names and z.getinfo('manifest.json').file_size<=2*1024**2,'ZIP_MANIFEST_SIZE')
  m=json.loads(z.read('manifest.json'));need(m['format']=='ido-0149-replica-sources-v1' and type(m['files']) is dict,'SOURCE_FORMAT')
  expected={'manifest.json'}
  need(sum(i.file_size for i in infos)<=130*1024**2,'ZIP_TOTAL_SIZE')
  for path,pin in m['files'].items():
   parts=PurePosixPath(path)
   need(path.startswith('/') and not path.startswith('//') and parts.as_posix()==path and '..' not in parts.parts and '\\' not in path and '\0' not in path,'SOURCE_PATH')
   n='files/'+path[1:];expected.add(n)
   need(n in names and set(pin)=={'bytes','sha256','uid','gid','mode'},'SOURCE_PIN')
   need(type(pin['bytes']) is int and 0<=pin['bytes']<=32_000_000 and re.fullmatch('[a-f0-9]{64}',pin['sha256']) is not None,'SOURCE_SIZE')
   need(type(pin['uid']) is int and type(pin['gid']) is int and pin['uid']>=0 and pin['gid']>=0 and re.fullmatch('[0-7]{4}',pin['mode']) is not None,'SOURCE_METADATA')
   info=z.getinfo(n)
   need(not info.is_dir() and not info.flag_bits&1 and not stat.S_ISLNK(info.external_attr>>16) and info.file_size==pin['bytes'],'SOURCE_MEMBER')
   raw=z.read(n);need(len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256'],'SOURCE_DIGEST')
  need(set(names)==expected and z.testzip() is None,'ZIP_CONTENT')
 return m
def verify(directory,expected,ops):
 need(directory.is_dir() and not directory.is_symlink(),'DIRECTORY')
 receipt=directory/'receipt.json';need(receipt.is_file() and not receipt.is_symlink() and receipt.stat().st_size<=131072,'RECEIPT_FILE')
 v=verify_returned_receipt(receipt.read_bytes(),expected)
 # Parse the trusted export's literal specification; importing its Linux-only
 # pwd dependency on the Windows receiver would fail before verification.
 tree=ast.parse(Path(__file__).with_name('export_rehearsal_inputs.py').read_bytes())
 specifications=[ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='IMAGES' for t in n.targets)]
 need(len(specifications)==1,'SPECIFICATION');images=specifications[0]
 need(v['images']==images and set(v['imageBindings'])==set(images),'IMAGE_SET')
 need(v['servicesChanged'] is False and v['databaseWrites']==0 and v['credentialFilesRead']==0 and v['containerFilesystemsExported']==0,'EXPORT_SCOPE')
 need(set(v['files'])=={'authenticated-sources.zip','immutable-images.tar'},'FILE_SET')
 for name,pin in v['files'].items():
  p=directory/name
  need(p.is_file() and not p.is_symlink() and type(pin['bytes']) is int and 0<p.stat().st_size==pin['bytes']<=LIMIT,'FILE_SIZE')
  need(file_sha(p)==pin['sha256'],'FILE_DIGEST')
 m=verify_sources(directory/'authenticated-sources.zip')
 need(len(m['files'])==v['authenticatedSourceFiles'],'SOURCE_COUNT')
 sys.path.insert(0,str(ops));import archive_inspector as A
 for role,binding in v['imageBindings'].items():
  need(binding['imageId']==images[role] and binding['os']=='linux' and binding['architecture']=='amd64','IMAGE_BINDING')
  with (directory/'immutable-images.tar').open('rb') as f:report=A.inspect_archive(f,binding,limits={'archiveBytes':LIMIT})
  need(report.get('allDiffIdsVerified') is True and report.get('configInspectDigestVerified') is True and report.get('allLayerTarScansComplete') is True,'IMAGE_CONTENTS')
 return dict(status='received-material-integrity-verified',files=3,images=5,sourceFiles=len(m['files']),
  extractedFiles=0,imagesLoaded=0,localHostBaselineAuthenticated=False,wholePackageRehearsal=False,deploymentReady=False)
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--directory',type=Path,required=True);p.add_argument('--returned-json',type=Path,required=True)
 a=p.parse_args();need(a.returned_json.stat().st_size<=131072,'RETURN_SIZE')
 print(json.dumps(verify(a.directory,json.loads(a.returned_json.read_bytes()),Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112'))))
