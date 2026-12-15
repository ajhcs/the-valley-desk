"""Publish an approved price release after comparing every staged asset with GitHub's digest."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

REPO = 'ajhcs/the-valley-desk'


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def verify_inventory(directory, release, metadata_name='price-release.json'):
    expected = {}
    inventory = json.loads((directory / 'asset-inventory.json').read_text())
    if inventory['tag'] != release['tag']:
        raise ValueError('Release inventories disagree')
    for path in sorted(directory.iterdir()):
        with path.open('rb') as stream:
            expected[path.name] = {'bytes': path.stat().st_size, 'sha256': hashlib.file_digest(stream, 'sha256').hexdigest()}
    if {k:v for k,v in expected.items() if k not in (metadata_name, 'asset-inventory.json')} != inventory['assets']:
        raise ValueError('Pack files changed after staging')
    return expected


def publish(directory, target, notes, *, metadata_name='price-release.json',
            tag_prefix='hospital-prices', title='Hospital standard-charge data'):
    release = json.loads((directory / metadata_name).read_text())
    if release.get("r2Only") or (directory / "facts-release.json").exists():
        raise ValueError("The price facts release is for the private R2 bucket only")
    tag = release['tag']
    if not re.fullmatch(re.escape(tag_prefix) + r'-[0-9a-f]{24}', tag) or not re.fullmatch(r'[0-9a-f]{40}',target):
        raise ValueError('Expected a content-addressed price release and full source commit')
    expected = verify_inventory(directory, release, metadata_name)
    releases = json.loads(gh('api', '--paginate', '--slurp', f'repos/{REPO}/releases?per_page=100'))
    matches = [r for page in releases for r in page if r['tag_name'] == tag]
    if not matches:
        gh('release','create',tag,'--repo',REPO,'--draft','--latest=false','--target',target,
           '--title',title+' · '+tag[-12:],'--notes-file',str(notes))
    info = json.loads(gh('release','view',tag,'--repo',REPO,'--json','databaseId,isDraft,targetCommitish,url'))
    if info['targetCommitish'] != target:
        raise ValueError('Existing release targets a different commit')
    def assets():
        pages = json.loads(gh('api','--paginate','--slurp',f"repos/{REPO}/releases/{info['databaseId']}/assets?per_page=100"))
        return {item['name']:{'bytes':item['size'],'sha256':item['digest'].removeprefix('sha256:')}
                for page in pages for item in page}
    existing = assets()
    if any(name not in expected or expected[name] != item for name,item in existing.items()):
        raise ValueError('Remote asset differs from its staged digest')
    missing = [str(directory/name) for name in expected if name not in existing]
    if missing:
        if not info['isDraft']:
            raise ValueError('Published release is incomplete')
        gh('release','upload',tag,'--repo',REPO,*missing)
    if assets() != expected:
        raise ValueError('Uploaded release failed size and digest verification')
    if info['isDraft']:
        gh('release','edit',tag,'--repo',REPO,'--draft=false','--latest=false')
    print(gh('release','view',tag,'--repo',REPO,'--json','url,isDraft'))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('directory',type=Path)
    p.add_argument('--target',required=True)
    p.add_argument('--notes-file',type=Path,required=True)
    args = p.parse_args()
    publish(args.directory, args.target, args.notes_file)
