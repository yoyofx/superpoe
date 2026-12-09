"""Publish verified stable installers and platform manifests to Tencent COS."""

import base64
import hashlib
import os
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

import yaml
from qcloud_cos import CosClientError, CosConfig, CosS3Client, CosServiceError

MANIFEST_NAMES = ('latest.yml', 'latest-mac.yml')


def digest(path):
    with path.open('rb') as file:
        return base64.b64encode(hashlib.file_digest(file, 'sha512').digest()).decode('ascii')


def stable_version(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d+\.\d+\.\d+', value):
        raise ValueError('The COS channel requires a stable three-part version')
    return tuple(map(int, value.split('.')))


def prepare_files(directory, version):
    installers = {}
    for path in sorted(directory.iterdir()):
        if path.is_file() and path.suffix.lower() in {'.exe', '.dmg', '.zip'}:
            installers[digest(path)] = path

    manifest_paths = [directory / name for name in MANIFEST_NAMES if (directory / name).is_file()]
    if not manifest_paths:
        raise ValueError('No latest.yml or latest-mac.yml found in the release directory')

    manifests = {}
    objects = {}
    for path in manifest_paths:
        name = path.name
        raw = path.read_bytes()
        manifest = yaml.safe_load(raw)
        if manifest['version'] != version or not manifest.get('files'):
            raise ValueError(f'{name} does not describe release {version}')
        for file in manifest['files']:
            filename, checksum = file['url'], file['sha512']
            if not filename or filename in {'.', '..'} or re.search(r'[:/\\]', filename):
                raise ValueError(f'Invalid installer filename in {name}')
            source = installers.get(checksum)
            if source is None:
                raise ValueError(f'No installer matches the SHA-512 for {filename} in {name}')
            url_hash = checksum.rstrip('=').replace('+', '-').replace('/', '_')
            objects[f'v{version}/{url_hash}/{filename}'] = source
        manifests[name] = raw
    return objects, manifests


def current_version(client, bucket, key):
    try:
        result = client.get_object(Bucket=bucket, Key=key)
    except CosServiceError as error:
        if error.get_status_code() == 404:
            return None
        raise
    return stable_version(yaml.safe_load(result['Body'].get_raw_stream().read())['version'])


def publish(directory, version):
    release = stable_version(version)
    objects, manifests = prepare_files(directory, version)
    base = urlsplit(os.environ['COS_RELEASE_BASE_URL'].strip())
    if base.scheme != 'https' or not base.hostname or base.username or base.password or base.query or base.fragment:
        raise ValueError('COS_RELEASE_BASE_URL must be a public HTTPS base URL')
    prefix = unquote(base.path).strip('/')
    if any(part in {'.', '..'} for part in prefix.split('/')):
        raise ValueError('Invalid COS release prefix')
    prefix = f'{prefix}/' if prefix else ''
    bucket = os.environ['COS_RELEASE_BUCKET'].strip()
    region = os.environ['COS_RELEASE_REGION'].strip()
    secret_id = os.environ['COS_SECRET_ID']
    secret_key = os.environ['COS_SECRET_KEY']
    if not all((bucket, region, secret_id, secret_key)):
        raise ValueError('COS bucket, region and upload credentials are required')
    client = CosS3Client(CosConfig(Region=region, SecretId=secret_id, SecretKey=secret_key))

    for name in manifests:
        current = current_version(client, bucket, prefix + name)
        if current is not None and current > release:
            print(f'Skipping COS update for {version} because {name} already points to a newer release')
            return
    for key, source in objects.items():
        client.upload_file(
            Bucket=bucket,
            Key=prefix + key,
            LocalFilePath=str(source),
            CacheControl='public, max-age=31536000, immutable',
        )
        print(f'Uploaded {source.name}')
    for name, data in manifests.items():
        client.put_object(
            Bucket=bucket,
            Key=prefix + name,
            Body=data,
            ContentType='application/yaml',
            CacheControl='no-cache, max-age=0, must-revalidate',
        )
        print(f'Published {name} for {version}')


if __name__ == '__main__':
    try:
        publish(Path(sys.argv[1]), sys.argv[2])
    except (CosClientError, CosServiceError) as error:
        sys.exit(f'COS release request failed ({type(error).__name__})')
    except (OSError, ValueError, KeyError, yaml.YAMLError) as error:
        sys.exit(f'COS release could not be published: {error}')
