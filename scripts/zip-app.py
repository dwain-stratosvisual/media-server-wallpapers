# Zips a folder or .app bundle, preserving symlinks and executable bits (needed for macOS apps built on Linux).
# Usage: python3 scripts/zip-app.py <folder> <out.zip>
import os, sys, zipfile, stat
src, out = sys.argv[1], sys.argv[2]
base = os.path.dirname(os.path.abspath(src))
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for root, dirs, files in os.walk(src, followlinks=False):
        entries = [(d, True) for d in dirs] + [(f, False) for f in files]
        for name, is_dir in entries:
            full = os.path.join(root, name)
            arc = os.path.relpath(full, base)
            st = os.lstat(full)
            if stat.S_ISLNK(st.st_mode):
                zi = zipfile.ZipInfo(arc)
                zi.create_system = 3
                zi.external_attr = (0o120755 << 16)
                z.writestr(zi, os.readlink(full))
            elif is_dir:
                zi = zipfile.ZipInfo(arc + '/')
                zi.create_system = 3
                zi.external_attr = (0o40755 << 16) | 0x10
                z.writestr(zi, b'')
            else:
                zi = zipfile.ZipInfo.from_file(full, arc)
                zi.create_system = 3
                zi.external_attr = (st.st_mode & 0xFFFF) << 16
                zi.compress_type = zipfile.ZIP_DEFLATED
                with open(full, 'rb') as fh:
                    z.writestr(zi, fh.read(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(root, d))]
