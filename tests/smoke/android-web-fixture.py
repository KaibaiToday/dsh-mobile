"""Run the signed APK's protocol stack in a disposable Android shell directory.

Usage (repository root): .toolchain/tools/python/python.exe tests/smoke/android-web-fixture.py
Pass --serial / --apk / --node if needed. Never installs or stops an Android app.
"""
import argparse
import io
import json
import os
import sys
from collections import deque
from pathlib import Path
import queue
import re
import secrets
import shlex
import subprocess
import tempfile
import threading
import time
from urllib.parse import urlsplit
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serial', default='emulator-5554')
    parser.add_argument('--abi', choices=('arm64-v8a', 'x86_64'), default='arm64-v8a')
    parser.add_argument('--apk', type=Path, help='defaults to the selected ABI release APK')
    parser.add_argument('--adb', type=Path, default=ROOT / '.toolchain/android-sdk/platform-tools/adb.exe')
    parser.add_argument('--node', default='node')
    parser.add_argument('--app-fixture', action='store_true', help='use installed com.dshm.harness.fixture ordinary app UID and private storage')
    parser.add_argument('--root-fixture', action='store_true', help='run isolated engine under emulator su without changing SELinux policy')
    parser.add_argument('--diagnose-http', action='store_true', help='log exception stacks from the isolated HTTP adapter without request data')
    parser.add_argument('--deepseek-key-stdin', action='store_true', help='read a temporary DeepSeek key from stdin and require a real model reply')
    args = parser.parse_args()
    if args.apk is None:
        args.apk = ROOT / f'apps/android/out/dshm-harness-{args.abi}.apk'
    api_key = sys.stdin.read().strip() if args.deepseek_key_stdin else None
    if args.deepseek_key_stdin and not api_key:
        parser.error('a key must be supplied on stdin')
    if not re.fullmatch(r'emulator-\d+', args.serial):
        parser.error('fixture supports only Android emulators')
    adb = [str(args.adb.resolve()), '-s', args.serial]
    leaf = 'dshm-web-fixture-' + secrets.token_hex(12)
    if args.app_fixture and args.root_fixture:
        parser.error('app-fixture and root-fixture are mutually exclusive')
    app_id = 'com.dshm.harness.fixture'
    root = ('/data/user/0/' + app_id + '/files/' if args.app_fixture else '/data/local/tmp/') + leaf
    files = root + '/files'
    engine = root + '/tjs'
    image_helper = root + '/libdshm_image.so'
    port = 32000 + secrets.randbelow(17000)
    origin = f'http://127.0.0.1:{port}'
    cleanups = []
    process = None
    pid = None

    def call(*arguments, timeout=30):
        return subprocess.run([*adb, *arguments], check=True, capture_output=True, text=True, timeout=timeout).stdout.strip()

    def app_shell(command, timeout=30):
        return call('shell', 'run-as', app_id, 'sh', '-c', shlex.quote(command), timeout=timeout)

    try:
        if args.app_fixture:
            identity = app_shell('id')
            if not re.search(r'uid=10\d+\(', identity) or 'runas_app' not in identity:
                raise RuntimeError('fixture must run under the test application UID')
            print('runtime identity: application UID via run-as, SELinux runas_app (not root)', flush=True)
            package_path = call('shell', 'pm', 'path', app_id).removeprefix('package:')
            native_dir = {'arm64-v8a': 'arm64', 'x86_64': 'x86_64'}[args.abi]
            native_base = package_path.rsplit('/', 1)[0] + '/lib/' + native_dir
            engine = native_base + '/libtjs.so'
            image_helper = native_base + '/libdshm_image.so'
        if call('get-state') != 'device':
            raise RuntimeError('test emulator is not ready')
        if args.abi not in call('shell', 'getprop', 'ro.product.cpu.abilist').split(','):
            raise RuntimeError('test emulator cannot run selected ABI: ' + args.abi)
        with tempfile.TemporaryDirectory(prefix=leaf + '-') as host, zipfile.ZipFile(io.BytesIO(args.apk.read_bytes())) as apk:
            host = Path(host)
            launch_script = None
            manifest = None
            with zipfile.ZipFile(io.BytesIO(apk.read('assets/layout.zip'))) as inner:
                launch_script = inner.read('boot-app.mjs').decode('utf-8')
                manifest = inner.read('package.json')
                # Avoid trusting a generated archive name outside this fixture's root.
                for entry in inner.namelist():
                    if entry.startswith('/') or '\\' in entry or ':' in entry or '..' in entry.split('/'):
                        raise RuntimeError('invalid APK layout path')
            launch_script, count = re.subn(r'^const PORT = 3080$', f'const PORT = {port}', launch_script, flags=re.M)
            if count != 1 or launch_script.count("'--port', String(PORT)") != 2:
                raise RuntimeError('APK launcher layout changed; update fixture options')
            launch_script = launch_script.replace("'--port', String(PORT)", "'--host', '127.0.0.1', '--port', String(PORT)")
            # On APK installs the replacement contains no /data/local/tmp. In
            # the shell fixture it does; making the branches exclusive avoids
            # re-rewriting a URL we just rebased into the fixture directory.
            prefixes = "    .replace('file:///data/local/tmp/dshm/', 'file://' + BASE + '/')\n    .replace('file:///data/local/tmp/', 'file://' + BASE + '/')"
            if prefixes in launch_script:
                launch_script = launch_script.replace(prefixes,
                    "    .replace(/^file:\\/\\/\\/data\\/local\\/tmp\\/(?:dshm\\/)?/, 'file://' + BASE + '/')", 1)
            if api_key:
                # Secret arrives over stdin, never in command argv, launch URL or test output.
                launch_script = launch_script.replace("const env = { DSH_HOME:", "const env = { DEEPSEEK_API_KEY: JSON.parse(decode(tjsSync.readFileSync(BASE + '/fixture-credential.json'))), DSH_HOME:")
                (host / 'fixture-credential.json').write_text(json.dumps(api_key), encoding='utf-8')
            layout_bytes = apk.read('assets/layout.zip')
            if args.diagnose_http:
                rewritten = io.BytesIO()
                with zipfile.ZipFile(io.BytesIO(layout_bytes)) as source_zip, zipfile.ZipFile(rewritten, 'w', zipfile.ZIP_DEFLATED) as target_zip:
                    for entry in source_zip.infolist():
                        payload = source_zip.read(entry.filename)
                        if entry.filename == 'host/core-http.js':
                            source = payload.decode('utf-8')
                            anchor = 'fetch: (request2, context) => this.#dispatch(request2, context),'
                            if source.count(anchor) != 1:
                                raise RuntimeError('diagnostic HTTP adapter anchor changed')
                            source = source.replace(anchor, 'fetch: async (request2, context) => { try { return await this.#dispatch(request2, context); } catch (error) { console.error("HTTP ADAPTER FAILURE", error.stack); throw error; } },')
                            payload = source.encode('utf-8')
                        if entry.filename == 'node_modules/@deepseek-ai/dsh-host-webserver/lib/index.js':
                            source = payload.decode('utf-8')
                            anchor = 'handle(req, res).catch((err) => {'
                            if source.count(anchor) != 1:
                                raise RuntimeError('diagnostic npm listener anchor changed')
                            source = source.replace(anchor, anchor + '\nconsole.error("HTTP LISTENER FAILURE", err.stack);')
                            payload = source.encode('utf-8')
                        target_zip.writestr(entry, payload)
                layout_bytes = rewritten.getvalue()
            (host / 'layout.zip').write_bytes(layout_bytes)
            (host / 'package.json').write_bytes(manifest)
            (host / 'boot-app.mjs').write_text(launch_script, encoding='utf-8')
            from shutil import copyfileobj
            for library, filename in (('libtjs.so', 'tjs'), ('libdshm_image.so', 'libdshm_image.so')):
                with apk.open(f'lib/{args.abi}/{library}') as source, (host / filename).open('wb') as target:
                    copyfileobj(source, target)

            if args.app_fixture:
                app_shell(f'mkdir -p {root} && mkdir {files}')
                cleanups.append(root)
                staging = '/data/local/tmp/' + leaf + '-upload'
                call('shell', 'mkdir', staging)
                cleanups.append(staging)
                for name in ('layout.zip', 'package.json', 'boot-app.mjs', *(['fixture-credential.json'] if api_key else [])):
                    call('push', str(host / name), staging + '/' + name, timeout=90)
                    call('shell', 'chmod', '644', staging + '/' + name)
                    destination = files if name in ('boot-app.mjs', 'fixture-credential.json') else root
                    app_shell(f'cp {staging}/{name} {destination}/{name}')
                app_shell(f'unzip -oq {root}/layout.zip -d {files}', timeout=90)
                # Copy the overridden launcher after unpacking the archive.
                app_shell(f'cp {staging}/boot-app.mjs {files}/boot-app.mjs')
                if api_key:
                    app_shell(f'chmod 600 {files}/fixture-credential.json')
            else:
                call('shell', f'mkdir {root} && mkdir {files}')
                cleanups.append(root)
                for name in ('layout.zip', 'package.json', 'tjs', 'libdshm_image.so'):
                    call('push', str(host / name), f'{root}/{name}', timeout=90)
                call('shell', f'unzip -oq {root}/layout.zip -d {files}', timeout=90)
                call('push', str(host / 'boot-app.mjs'), files + '/boot-app.mjs')
                if api_key:
                    call('push', str(host / 'fixture-credential.json'), files + '/fixture-credential.json')
                    call('shell', f'chmod 600 {files}/fixture-credential.json')
                call('shell', f'chmod 700 {engine} {image_helper}')
            command = (f'cd {files} && echo "fixture-pid=$$" && '
                       f'exec env -i DSHM_BASE={files} DSHM_ARCH={args.abi} DSHM_IMAGE_HELPER={image_helper} HOME={files}/home '
                       f'TMPDIR={files}/tmp TZ=UTC {engine} run {files}/boot-app.mjs')
            if args.app_fixture:
                # Installed APK paths contain '='; env otherwise treats the executable as an assignment.
                command = command.replace(f'{engine} run {files}/boot-app.mjs', '/system/bin/sh -c ' + shlex.quote(f'exec {engine} run {files}/boot-app.mjs'))
            engine_argv = [*adb, 'shell', 'su', '0', 'sh', '-c', shlex.quote(command)] if args.root_fixture else [*adb, 'shell', command]
            if args.app_fixture:
                engine_argv = [*adb, 'shell', 'run-as', app_id, 'sh', '-c', shlex.quote(command)]
            process = subprocess.Popen(engine_argv, stdout=subprocess.PIPE,
                                       stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
            lines = queue.Queue()
            tail = deque(maxlen=14)

            def capture():
                for line in process.stdout:
                    # Log only bounded fixture output, and omit all URL queries.
                    text = line.strip()
                    if api_key:
                        text = text.replace(api_key, '[redacted]')
                    tail.append(re.sub(r'(https?://[^\s?]+)\?[^\s]+', r'\1?[redacted]', text)[:300])
                    if text.startswith(('fixture-pid=', 'dsh web: ', 'BOOT FAILED:')):
                        lines.put(text)
                lines.put(None)

            threading.Thread(target=capture, daemon=True).start()
            deadline = time.monotonic() + 160
            launch_url = None
            while launch_url is None:
                try:
                    line = lines.get(timeout=max(0.01, deadline - time.monotonic()))
                except queue.Empty:
                    raise RuntimeError('fixture did not publish its launch URL before deadline') from None
                if line is None or line.startswith('BOOT FAILED:'):
                    raise RuntimeError('fixture exited before publishing its launch URL\n' + '\n'.join(tuple(tail)))
                if line.startswith('fixture-pid='):
                    owned = line.removeprefix('fixture-pid=')
                    if re.fullmatch(r'[1-9]\d*', owned):
                        pid = owned
                if line.startswith('dsh web: '):
                    launch_url = line.removeprefix('dsh web: ')
                    u = urlsplit(launch_url)
                    if (u.scheme + '://' + u.netloc) != origin:
                        raise RuntimeError('fixture announced an unexpected listener')
            if pid is None:
                raise RuntimeError('fixture ownership could not be established')
            print(f'fixture {leaf} ready on emulator loopback', flush=True)
            forward = call('forward', 'tcp:0', f'tcp:{port}')
            if not re.fullmatch(r'\d+', forward):
                raise RuntimeError('could not allocate a fixture ADB forward')
            try:
                probe = ROOT / 'tests/smoke/android-web-protocol.mjs'
                probe_env = {**os.environ, 'DSHM_VERIFY_DEEPSEEK': '1' if api_key else '0'}
                result = subprocess.run([args.node, str(probe), forward, str(port)], cwd=ROOT,
                                        input=launch_url, text=True, timeout=240 if api_key else 110, env=probe_env)
                if result.returncode == 0:
                    patch = app_shell(f'cat {files}/home/profiles/web/cordis.patch.yml') if args.app_fixture else call('shell', *(['su', '0'] if args.root_fixture else []), 'cat', files + '/home/profiles/web/cordis.patch.yml')
                    if not re.search(r'^\s*welcomeNoticeVersion:\s*[\'"]?2026-09-28\.1[\'"]?\s*$', patch, re.M):
                        raise RuntimeError('welcome acknowledgement not written to profile YAML')
                    print('welcome acknowledgement: persisted to profile YAML', flush=True)
                else:
                    print('fixture engine tail:\n' + '\n'.join(tuple(tail)), flush=True)
                return result.returncode
            finally:
                call('forward', '--remove', f'tcp:{forward}')
    finally:
        if process is not None:
            if pid is not None:
                # A recycled PID or unrelated tjs must never be signalled.
                stop = (f'current=$(tr "\\000" "\\n" < /proc/{pid}/cmdline | head -n 1); '
                        f'if [ "$current" = {shlex.quote(engine)} ]; then kill -TERM {pid}; fi')
                try:
                    if args.app_fixture:
                        app_shell(stop, timeout=10)
                    elif args.root_fixture:
                        call('shell', 'su', '0', 'sh', '-c', shlex.quote(stop), timeout=10)
                    else:
                        call('shell', stop, timeout=10)
                except (OSError, subprocess.SubprocessError):
                    print('warning: could not signal the isolated fixture')
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)
        for target in cleanups:
            # Delete only a verified, random, fixture-owned absolute directory.
            if args.app_fixture and target == root:
                if app_shell(f'realpath {target}') == target:
                    app_shell(f'rm -rf {target}', timeout=30)
                continue
            if re.fullmatch(r'/data/local/tmp/dshm-web-fixture-[0-9a-f]{24}(?:-upload)?', target):
                try:
                    if call('shell', f'realpath {target}') == target:
                        if args.root_fixture:
                            call('shell', 'su', '0', 'rm', '-rf', target, timeout=20)
                        else:
                            call('shell', f'rm -rf {target}', timeout=20)
                except (OSError, subprocess.SubprocessError):
                    print(f'warning: unable to clean test directory {target}')


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (RuntimeError, OSError, subprocess.SubprocessError, zipfile.BadZipFile, KeyError) as error:
        # CalledProcessError can contain the argv; none contain auth, but keep output narrow.
        print(f'fixture failed: {error}')
        raise SystemExit(1) from None
