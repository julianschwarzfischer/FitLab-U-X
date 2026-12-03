"""Produce a static Pages tree with a permanent, byte-identical legacy entry point."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
LEGACY = '706bf3aac8344ec435e0083bb0eab705a5519e6d'


def runtime(ref=None):
    cmd = ['git', 'ls-tree', '-r', '--name-only', ref] if ref else ['git', 'ls-files']
    names = subprocess.check_output(cmd, cwd=ROOT, text=True).splitlines()
    def included(name):
        return (name.startswith(('media/', 'premium/', 'nutrition/')) or
                ('/' not in name and (name.endswith(('.js', '.css', '.png')) or
                                      name in ('index.html', 'manifest.json')))) and name != 'sw.js'
    return {name: (subprocess.check_output(['git', 'show', ref + ':' + name], cwd=ROOT)
                   if ref else (ROOT / name).read_bytes()) for name in sorted(filter(included, names))}


def manifest(files, version, packaged):
    hashes = {name: 'sha256-' + base64.b64encode(hashlib.sha256(data).digest()).decode()
              for name, data in files.items()}
    digest = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()[:20]
    build = version + '-' + digest
    return {'id': build, 'directory': 'releases/' + build + '/' if packaged else '', 'files': hashes}


def declaration(info):
    return 'const RELEASE=' + json.dumps(info, indent=2, ensure_ascii=False) + ';\n'


def write_tree(directory, files):
    for name, data in files.items():
        dest = directory / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, nargs='?')
    parser.add_argument('--rollback', action='store_true')
    parser.add_argument('--refresh-dev', action='store_true')
    args = parser.parse_args()
    if args.refresh_dev:
        if args.output or args.rollback:
            parser.error('--refresh-dev is a separate operation')
        (ROOT / 'pwa/development-manifest.js').write_text(declaration(manifest(runtime(), '4.0', False)))
        return
    if not args.output or args.output.exists():
        parser.error('specify a new output directory')
    legacy = runtime(LEGACY)
    files = legacy.copy() if args.rollback else runtime()
    # Icons resolve inside the release, while home-screen identity and launch URL stay at the root.
    app_manifest = json.loads(files['manifest.json'])
    app_manifest.update(id='../../', start_url='../../', scope='../../')
    files['manifest.json'] = json.dumps(app_manifest, ensure_ascii=False).encode()
    info = manifest(files, '3.9.1' if args.rollback else '4.0', True)
    if not args.rollback:
        label = ('PWA 10 · ' + info['id'].split('-')[-1][:8]).encode()
        for name in ('index.html', 'personal-dashboard.js'):
            files[name] = files[name].replace(b'PWA 10', label)
        info['files'] = manifest(files, '4.0', True)['files']
    write_tree(args.output, legacy)
    write_tree(args.output / info['directory'], files)
    loader = "importScripts('./pwa/development-manifest.js');"
    worker = (ROOT / 'sw.js').read_text()
    assert worker.count(loader) == 1
    (args.output / 'sw.js').write_text(worker.replace(loader, declaration(info)))
    print(info['id'])


if __name__ == '__main__':
    main()
