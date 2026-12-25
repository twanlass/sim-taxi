"""Swift's Linux toolchain out of the official Docker image, for compiling the port's logic where there is
no Xcode (docs/native.md, "Compiling the logic in the cloud"). About 800 MB down, to /opt/swiftroot."""
import hashlib, json, os, tarfile, urllib.request

DEST, TAG = '/opt/swiftroot', '6.0-noble'
REPO = 'https://registry-1.docker.io/v2/library/swift/'
ACCEPT = ','.join('application/vnd.' + k for k in (
    'oci.image.index.v1+json', 'docker.distribution.manifest.list.v2+json',
    'oci.image.manifest.v1+json', 'docker.distribution.manifest.v2+json'))


def get(url, headers={}):
    return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=600)


token = json.load(get('https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/swift:pull'))['token']
auth = {'Authorization': 'Bearer ' + token}
manifest = json.load(get(REPO + 'manifests/' + TAG, {**auth, 'Accept': ACCEPT}))
if 'manifests' in manifest:
    digest = next(m['digest'] for m in manifest['manifests'] if m['platform']['architecture'] == 'amd64')
    manifest = json.load(get(REPO + 'manifests/' + digest, {**auth, 'Accept': ACCEPT}))
# The toolchain is the one big layer; the rest is Ubuntu.
layer = max(manifest['layers'], key=lambda l: l['size'])
os.makedirs(DEST, exist_ok=True)
archive, seen = os.path.join(DEST, 'layer.tgz'), hashlib.sha256()
with get(REPO + 'blobs/' + layer['digest'], auth) as r, open(archive, 'wb') as out:
    while chunk := r.read(1 << 20):
        out.write(chunk)
        seen.update(chunk)
assert 'sha256:' + seen.hexdigest() == layer['digest'], 'the download does not match its digest'
with tarfile.open(archive) as t:
    t.extractall(DEST, filter='tar')
os.remove(archive)
print(DEST + '/usr/bin/swiftc')
