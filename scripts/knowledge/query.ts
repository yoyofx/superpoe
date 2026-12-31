import { parseArgs } from 'node:util'
import { extractKnowledge } from '../../src/knowledge/extract.ts'
import { archiveReader, directoryReader, openInputs } from './inputs.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    archive: { type: 'string' }, root: { type: 'string' }, tree: { type: 'string' },
    tag: { type: 'string', multiple: true }, stat: { type: 'string' },
    exact: { type: 'boolean' }, hidden: { type: 'boolean' }, manifest: { type: 'boolean' },
  },
})
if (values.archive && values.root) throw new Error('Choose one input directory or ASAR archive')
const read = values.archive ? await archiveReader(values.archive) : directoryReader(values.root)
const inputs = await openInputs(read, values.tree)
const { catalog, report } = extractKnowledge(inputs)
const query = positionals.join(' ')
const hits = catalog.search(query, {
  exact: values.exact, includeHidden: values.hidden, tags: values.tag, stat: values.stat,
})
const summary = {
  tree: inputs.manifest.treeVersion, fingerprint: inputs.manifest.fingerprint, total: catalog.size,
  ...report, skippedLinks: report.skippedLinks.length,
}
console.log(JSON.stringify({
  summary,
  manifest: values.manifest ? inputs.manifest : undefined,
  unresolved: values.manifest ? report.skippedLinks : undefined,
  matches: hits.length,
  results: hits.slice(0, 10).map(entity => ({
    ...entity, related: catalog.related(entity.ref).map(edge => edge.to.id),
  })),
}, null, 2))
