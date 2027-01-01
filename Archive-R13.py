from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
root=Path(__file__).resolve().parent
folders=['ui-r13','modules-r13','src-tauri-r13','tests-r13','licenses']
standalone=['bridge-r13.mjs','Verify-R13.ps1','README-R13.md','R13-TESTS.md','Archive-R13.py','scripts/prepare-google-sans.py','THIRD_PARTY.md',
 'scripts/workspace-editor-vendor/package.json','scripts/workspace-editor-vendor/package-lock.json',
 'scripts/workspace-editor-vendor/entry.mjs','scripts/workspace-editor-vendor/build.mjs','scripts/workspace-editor-vendor/README.md']
allowed={'.mjs','.js','.css','.html','.txt','.rs','.toml','.lock','.json','.md','.exe','.ps1','.py','.cs','.cpp','.ico','.png','.svg','.woff2'}
sources=[root/name for name in standalone]
for name in folders:
 for p in (root/name).rglob('*'):
  rel=p.relative_to(root)
  if not p.is_file() or (p.suffix.lower() not in allowed and p.name != 'LICENSE.freefall') or p.name=='permissions-oc-probe.mjs': continue
  if len(rel.parts)>2 and name=='tests-r13': continue
  if any(k in rel.parts for k in ('target','node_modules','WebView','gen')):continue
  if name=='tests-r13' and p.suffix not in {'.mjs','.cs','.cpp','.ps1','.py'}:continue
  if p.suffix=='.exe' and p.name not in {'dsh-file-guard.exe','freefall-capture.exe'}:continue
  if p.suffix=='.woff2' and rel.as_posix() not in {'ui-r13/fonts/GoogleSans.woff2','ui-r13/fonts/GoogleSans-Italic.woff2'}:continue
  sources.append(p)
assert all(p.is_file() and not p.is_symlink() for p in sources)
out=root/'Relay-R13-source.zip'
with ZipFile(out,'w',ZIP_DEFLATED,compresslevel=8) as z:
 for p in sorted(sources):
  z.write(p,p.relative_to(root).as_posix())
with ZipFile(out) as z:
 assert z.testzip() is None
 print(len(z.namelist()),out.stat().st_size)
