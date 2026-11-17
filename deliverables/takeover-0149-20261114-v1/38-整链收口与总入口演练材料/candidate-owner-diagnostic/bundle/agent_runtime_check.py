"""Existing fixed runtime comparison boundaries, without local Docker adapters."""
import collections,json,sqlite3
from agent_image_context import require
def rows(path):
 result={};groups=collections.defaultdict(list)
 with path.open('rb') as source:
  for raw in source:
   require(len(raw)<=16384 and len(result)<250000,'TREE_LIMIT');row=json.loads(raw);name=row['path']
   require(name not in result,'TREE_DUPLICATE');result[name]=row
   if row['kind']=='file':groups[(row.pop('device'),row.pop('inode'))].append(name)
 for names in groups.values():
  for name in names:
   row=result[name];require(row.pop('nlink')==len(names),'NATIVE_NLINK_DIFFERS')
   row.update(hardlinkCount=len(names),hardlinkGroup=min(names) if len(names)>1 else None)
 return result
def differences(before,after):return {p:(before.get(p),after.get(p)) for p in set(before)|set(after) if before.get(p)!=after.get(p)}
def only_mtime(delta):
 for a,b in delta.values():require(a is not None and b is not None and a.keys()==b.keys() and {k for k in a if a[k]!=b[k]}=={'mtimeNs'},'TREE_NON_MTIME_DRIFT')
def compare(tree_module,database,original_file,repeated_file,flat_file):
 db=sqlite3.connect('file:'+database.as_posix()+'?mode=ro',uri=True)
 try:static={r['path']:r for r in tree_module.iter_records(db)}
 finally:db.close()
 first=rows(original_file);second=rows(repeated_file);flat=rows(flat_file)
 skipped={'','dev','etc/hosts','etc/hostname','etc/resolv.conf','.dockerenv','proc','sys'}
 source={p:r for p,r in static.items() if p not in skipped and not p.startswith(('dev/','proc/','sys/'))}
 delta=differences(source,first);repeat=differences(first,second)
 require(set(delta)<= {'etc','etc/mtab'} and set(repeat)<= {'etc','etc/mtab'},'SOURCE_RUNTIME_TREE_DRIFT');only_mtime(repeat)
 if 'etc' in delta:
  only_mtime({'etc':delta['etc']});require('etc' in repeat,'ETC_MTIME_UNEXPLAINED')
 if 'etc/mtab' in delta:
  require('etc/mtab' not in source and first['etc/mtab']['kind']=='symlink' and first['etc/mtab']['target']=='/proc/mounts' and 'etc/mtab' in repeat,'MTAB_UNEXPLAINED')
 after=differences(first,flat);require(set(after)<=set(repeat),'FLAT_RUNTIME_TREE_DRIFT');only_mtime(after)
 return dict(observedPaths=len(first),comparedStaticPaths=len(source),visibleHardlinkGroupsEqual=True,observedNativeNlinkEqualsVisibleAliases=True,runtimeRawTreeEqual=not after,runtimeDifferences=sorted(after),originalRepeatExplainsMtimeVariation=True,rootRuntimeMountMetadataCompared=False,fullFilesystemEquivalenceVerified=False)
