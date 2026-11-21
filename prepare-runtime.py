"""Verify the official archive against Electron's installed checksum manifest."""
from pathlib import Path
import hashlib, json, zipfile
root=Path(__file__).parent
archive=root/'test-artifacts/electron-v45.2.3-win32-x64.zip'
expected=json.loads((root/'node_modules/electron/checksums.json').read_text())[archive.name]
actual=hashlib.file_digest(archive.open('rb'),'sha256').hexdigest()
assert actual==expected, 'Electron archive checksum mismatch'
with zipfile.ZipFile(archive) as bundle:
    destination=(root/'node_modules/electron/dist').resolve()
    assert all((destination/name).resolve().is_relative_to(destination) for name in bundle.namelist())
    bundle.extractall(destination)
(root/'node_modules/electron/path.txt').write_text('electron.exe')
print('Electron SHA-256 verified and runtime extracted.')
