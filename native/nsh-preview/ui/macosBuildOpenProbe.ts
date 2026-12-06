import { host } from 'nsh'
import { fromSpoe } from './builds'
import { onMacBuildOpen } from './macosBuildOpen'

onMacBuildOpen(path => {
  void (async () => {
    try {
      const text = await host.call<string>('build.readLaunch', path)
      const build = await fromSpoe(text, new Set())
      try {
        const xml = new TextEncoder().encode(build.session.object.toXml())
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', xml))
        host.post('fixture.buildOpened', {
          name: build.metadata.name,
          xmlBytes: xml.length,
          xmlSha256: Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join(''),
        })
      } finally {
        build.session.dispose()
      }
    } catch {
      host.post('fixture.buildOpened', { rejected: true })
    }
  })()
})
