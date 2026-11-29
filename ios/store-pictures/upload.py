#!/usr/bin/env python3
"""Puts the App Store pictures in ios/store-pictures/ on the iOS version that
is being prepared in App Store Connect, in place of the ones there now.

Run by the "App Store pictures" workflow (.github/workflows/store-pictures.yml),
with the same App Store Connect key as "Release to App Store".

  python3 upload.py check     only shows what is there now; changes nothing
  python3 upload.py upload    replaces the pictures

Each folder holds one device's pictures, uploaded in name order (1-…, 2-…).
Apple tells the device by the picture's size, so for each folder the script
tries Apple's screenshot slots for that kind of device, the one already used
first, and keeps the first one that takes the pictures. The English (en-US)
listing gets them; other languages show the English ones unless they have
their own.

Needs: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 in the environment;
pip install pyjwt cryptography.
"""
import hashlib, io, json, os, sys, time, urllib.error, urllib.request, zipfile
from pathlib import Path

import jwt

API = 'https://api.appstoreconnect.apple.com'
BUNDLE = 'com.myquietbible.ios'
LOCALE = 'en-US'
HERE = Path(__file__).resolve().parent
EDITABLE = {'PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'}

# Folder → Apple's slots that can take it, best guess first. The Duo's slot
# names are read from Apple's published API description when it can be
# fetched (any slot with DUO in its name), so new names are found by themselves.
FOLDERS = {
    'iphone-6.3': ['APP_IPHONE_61', 'APP_IPHONE_67'],
    'ipad-13': ['APP_IPAD_PRO_3GEN_129', 'APP_IPAD_PRO_129'],
    'iphone-duo-outside': ['DUO'],
    'iphone-duo-inside': ['DUO'],
}
SPEC = 'https://developer.apple.com/sample-code/app-store-connect/app-store-connect-openapi-specification.zip'


def token():
    now = int(time.time())
    return jwt.encode({'iss': os.environ['ASC_ISSUER_ID'], 'iat': now, 'exp': now + 15 * 60, 'aud': 'appstoreconnect-v1'},
                      os.environ['ASC_KEY_P8'], algorithm='ES256', headers={'kid': os.environ['ASC_KEY_ID'], 'typ': 'JWT'})


class ApiError(Exception):
    pass


def call(method, path, body=None):
    url = path if path.startswith('http') else API + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={'Authorization': 'Bearer ' + token(), 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise ApiError(f'{method} {path}: {e.code} {e.read().decode(errors="replace")[:600]}')


def all_pages(path):
    out = []
    while path:
        r = call('GET', path)
        out += r.get('data', [])
        path = r.get('links', {}).get('next')
    return out


def duo_slots():
    """Apple's screenshot slot names with DUO in them, from its API description."""
    try:
        with urllib.request.urlopen(SPEC, timeout=60) as r:
            z = zipfile.ZipFile(io.BytesIO(r.read()))
        spec = json.loads(z.read(next(n for n in z.namelist() if n.endswith('.json'))))
        names = spec['components']['schemas']['ScreenshotDisplayType']['enum']
        found = [n for n in names if 'DUO' in n]
        print('Duo slots in Apple\'s API description:', ', '.join(found) or 'none')
        return found
    except Exception as e:  # noqa: BLE001
        print(f'Could not read Apple\'s API description ({e}); trying likely Duo slot names.')
        return ['APP_IPHONE_DUO', 'APP_IPHONE_DUO_INNER', 'APP_IPHONE_DUO_OUTER']


def find_version():
    apps = call('GET', f'/v1/apps?filter[bundleId]={BUNDLE}')['data']
    if not apps:
        sys.exit(f'No app with bundle id {BUNDLE} for this key.')
    app = apps[0]['id']
    versions = call('GET', f'/v1/apps/{app}/appStoreVersions?filter[platform]=IOS&limit=20')['data']
    for v in versions:
        a = v['attributes']
        if a.get('appStoreState') in EDITABLE or a.get('appVersionState') in EDITABLE:
            return v
    live = ', '.join(f"{v['attributes']['versionString']} ({v['attributes'].get('appVersionState') or v['attributes'].get('appStoreState')})" for v in versions[:4])
    sys.exit('No iOS version is being prepared. In App Store Connect add the next version (the + next to iOS App), '
             f'then run this again. Versions now: {live}')


def localization(version):
    locs = all_pages(f"/v1/appStoreVersions/{version['id']}/appStoreVersionLocalizations")
    for l in locs:
        if l['attributes']['locale'] == LOCALE:
            return l, locs
    sys.exit(f'Version has no {LOCALE} listing.')


def sets_of(loc_id):
    return all_pages(f'/v1/appStoreVersionLocalizations/{loc_id}/appScreenshotSets?limit=50')


def shots_of(set_id):
    return all_pages(f'/v1/appScreenshotSets/{set_id}/appScreenshots?limit=50')


def upload_one(set_id, f: Path):
    data = f.read_bytes()
    r = call('POST', '/v1/appScreenshots', {'data': {'type': 'appScreenshots',
             'attributes': {'fileName': f.name, 'fileSize': len(data)},
             'relationships': {'appScreenshotSet': {'data': {'type': 'appScreenshotSets', 'id': set_id}}}}})['data']
    for op in r['attributes']['uploadOperations']:
        part = data[op['offset']:op['offset'] + op['length']]
        req = urllib.request.Request(op['url'], data=part, method=op['method'],
                                     headers={h['name']: h['value'] for h in op.get('requestHeaders', [])})
        urllib.request.urlopen(req, timeout=120).read()
    call('PATCH', f"/v1/appScreenshots/{r['id']}", {'data': {'type': 'appScreenshots', 'id': r['id'],
         'attributes': {'uploaded': True, 'sourceFileChecksum': hashlib.md5(data).hexdigest()}}})
    for _ in range(60):
        time.sleep(3)
        s = call('GET', f"/v1/appScreenshots/{r['id']}")['data']['attributes'].get('assetDeliveryState') or {}
        if s.get('state') == 'COMPLETE':
            return r['id'], None
        if s.get('state') == 'FAILED':
            return r['id'], '; '.join(e.get('description') or e.get('code', '') for e in s.get('errors', [])) or 'failed'
    return r['id'], None  # still processing; Apple finishes it on its own


USED = set()  # slots filled in this run, so one folder never replaces another's


def put_folder(loc_id, folder, slots, mode):
    files = sorted(p for p in (HERE / folder).iterdir() if p.suffix.lower() in ('.png', '.jpg', '.jpeg'))
    existing = {s['attributes']['screenshotDisplayType']: s for s in sets_of(loc_id)}
    slots = [s for s in slots if s not in USED]
    order = [s for s in slots if s in existing] + [s for s in slots if s not in existing]
    print(f'\n{folder}: {len(files)} pictures. Slots to try: {", ".join(order)}')
    if mode == 'check':
        for s in order:
            if s in existing:
                print(f'  {s} now holds {len(shots_of(existing[s]["id"]))} pictures')
        return True
    for slot in order:
        try:
            if slot in existing:
                set_id = existing[slot]['id']
            else:
                set_id = call('POST', '/v1/appScreenshotSets', {'data': {'type': 'appScreenshotSets',
                              'attributes': {'screenshotDisplayType': slot},
                              'relationships': {'appStoreVersionLocalization': {'data': {'type': 'appStoreVersionLocalizations', 'id': loc_id}}}}})['data']['id']
        except ApiError as e:
            print(f'  {slot}: Apple did not take this slot ({e})')
            continue
        old = shots_of(set_id)
        if len(old) >= 10:  # a slot holds 10: make room to try the first new one
            call('DELETE', f"/v1/appScreenshots/{old.pop()['id']}")
        # The first new picture goes in beside the old ones; only when Apple
        # takes it (right size for this slot) are the old ones removed.
        first, err = upload_one(set_id, files[0])
        if err:
            print(f'  {slot}: Apple refused {files[0].name}: {err}')
            call('DELETE', f'/v1/appScreenshots/{first}')
            if slot not in existing:
                call('DELETE', f'/v1/appScreenshotSets/{set_id}')
            continue
        print(f'  {slot}: {files[0].name} ✓')
        for o in old:
            call('DELETE', f"/v1/appScreenshots/{o['id']}")
        if old:
            print(f'  {slot}: removed the {len(old)} pictures that were there')
        USED.add(slot)
        ok = True
        for f in files[1:]:
            _, err = upload_one(set_id, f)
            print(f'  {slot}: {f.name} ' + (f'✗ {err}' if err else '✓'))
            ok = ok and not err
        return ok
    print(f'::warning::{folder}: no slot took these pictures. Upload them by hand in App Store Connect.')
    return False


def main():
    mode = (sys.argv[1:] or ['check'])[0]
    if mode not in ('check', 'upload'):
        sys.exit('Use: upload.py check | upload')
    version = find_version()
    print(f"Version {version['attributes']['versionString']} ({version['attributes'].get('appVersionState') or version['attributes'].get('appStoreState')})")
    loc, locs = localization(version)
    others = [l['attributes']['locale'] for l in locs if l['id'] != loc['id'] and sets_of(l['id'])]
    if others:
        print(f"Note: {', '.join(others)} have pictures of their own; they keep those (only {LOCALE} is changed).")
    duo = None
    ok = True
    for folder, slots in FOLDERS.items():
        if not (HERE / folder).is_dir():
            continue
        if slots == ['DUO']:
            duo = duo if duo is not None else duo_slots()
            slots = duo
        ok = put_folder(loc['id'], folder, slots, mode) and ok
    print('\nDone.' if ok else '\nDone, with problems above.')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
