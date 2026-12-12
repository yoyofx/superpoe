// Sign a full NSH preview ZIP; the private Ed25519 PEM stays outside the feed.
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

export async function signPreviewUpdate(platform, [version, archive, keyFile, outputDir]) {
  if (!['windows-x86_64', 'macos-aarch64'].includes(platform)) throw new Error('Unsupported preview platform')
  if (!outputDir || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) || !/^[a-zA-Z0-9.-]+\.zip$/.test(basename(archive))) {
    throw new Error('Expected <version> <update.zip> <Ed25519-private.pem> <feed-directory>')
  }
  const key = createPrivateKey(await readFile(keyFile))
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 private key is required')
  const sha256 = createHash('sha256')
  for await (const chunk of createReadStream(archive)) sha256.update(chunk)
  const manifest = Buffer.from(JSON.stringify({
    id: 'com.yoyofx.superpoe.nshpreview',
    version,
    platforms: {
      [platform]: { url: basename(archive), size: (await stat(archive)).size, sha256: sha256.digest('hex') },
    },
  }) + '\n')
  const signature = sign(null, Buffer.concat([Buffer.from('nsh-updater-manifest\0'), manifest]), key).toString('base64')
  await writeFile(join(outputDir, 'latest.json.sig'), signature + '\n', { flag: 'wx' })
  await writeFile(join(outputDir, 'latest.json'), manifest, { flag: 'wx' })
}
