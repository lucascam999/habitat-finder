"""The newest Overture Maps release (OpenStreetMap, monthly) for the scripts here.

Overture deletes a release about two months after it comes out, so a release
written into a script stops working. This asks which ones exist instead.
"""
import re
import pyarrow.fs as pfs

BUCKET = 'overturemaps-us-west-2/release/'


def newest(paths):
    found = [m.group(1) for m in (re.search(r'(\d{4}-\d\d-\d\d\.\d+)/?$', p) for p in paths) if m]
    if not found: raise RuntimeError('Overture Maps lists no release')
    return max(found, key=lambda r: (r[:10], int(r[11:])))


def latest():
    s3 = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    return newest(f.path for f in s3.get_file_info(pfs.FileSelector(BUCKET)))
