from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
root=Path(__file__).resolve().parent
folders=['ui-r7','modules-r7','src-tauri-r7','tests-r7','licenses']
standalone=['bridge-r7.mjs','Verify-R7.ps1','README-R7.md','R7-TESTS.md','Archive-R7.py']
allowed={'.mjs','.js','.css','.html','.txt','.rs','.toml','.lock','.json','.md','.exe','.ps1','.py','.cs','.cpp','.ico','.png'}
sources=[root/name for name in standalone]
for name in folders:
 for p in (root/name).rglob('*'):
  rel=p.relative_to(root)
  if not p.is_file() or p.suffix.lower() not in allowed or p.name=='permissions-oc-probe.mjs': continue
  if len(rel.parts)>2 and name=='tests-r7': continue
  if any(k in rel.parts for k in ('target','node_modules','WebView','gen')):continue
  if name=='tests-r7' and p.suffix not in {'.mjs','.cs','.cpp','.ps1','.py'}:continue
  if p.suffix=='.exe' and p.name not in {'dsh-file-guard.exe','freefall-capture.exe'}:continue
  sources.append(p)
assert all(p.is_file() and not p.is_symlink() for p in sources)
out=root/'Relay-R7-source.zip'
with ZipFile(out,'w',ZIP_DEFLATED,compresslevel=8) as z:
 for p in sorted(sources):
  z.write(p,p.relative_to(root).as_posix())
with ZipFile(out) as z:
 assert z.testzip() is None
 print(len(z.namelist()),out.stat().st_size)
