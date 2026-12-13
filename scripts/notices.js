import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const notices = new Map()
async function include(name) {
  if (name.startsWith('@types/') || notices.has(name)) return
  const path = resolve('node_modules', name)
  const { version, dependencies } = JSON.parse(await readFile(resolve(path, 'package.json'), 'utf8'))
  const file = (await readdir(path)).find((f) => /^licen[cs]e(\..+)?$/i.test(f))
  if (!file) throw Error('Missing license for ' + name)
  notices.set(name, name + ' ' + version + '\n\n' + (await readFile(resolve(path, file), 'utf8')).trim())
  for (const dep of Object.keys(dependencies || {})) await include(dep)
}
for (const dep of [
  'react',
  'react-dom',
  '@fontsource-variable/inter',
  'lucide-react',
  'fflate',
  'semver',
  '@xyflow/react',
])
  await include(dep)
await writeFile(
  'dist/assets/licenses.txt',
  [...notices.values()].join('\n\n-----------------\n\n') + '\n',
)
