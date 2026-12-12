import { Application } from 'nsh/desktop'

export function onMacBuildOpen(open: (path: string) => void) {
  return Application.on('openFiles', ({ paths }) => {
    // A native preview has one active build. Open the first .spoe in a batch.
    const path = paths.find(path => path.toLowerCase().endsWith('.spoe'))
    if (path) open(path)
  })
}
