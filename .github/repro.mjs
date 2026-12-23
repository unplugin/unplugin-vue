// Minimal Farm reproduction outside of this repo: node repro.mjs <npm|pnpm> <farm version>
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const [pm, version] = process.argv.slice(2)
const dir = path.resolve(process.env.RUNNER_TEMP, 'repro')
fs.mkdirSync(dir, { recursive: true })
const w = (f, c) => fs.writeFileSync(path.join(dir, f), c)
w('package.json', JSON.stringify({ name: 'repro', private: true, type: 'module', dependencies: { vue: '3.5.48', 'is-odd': '3.0.1', '@farmfe/core': version } }))
w('entry.js', "import { ref } from 'vue'\nimport odd from 'is-odd'\nconsole.log(ref(1), odd(1))\n")
w('run.mjs', "import { build } from '@farmfe/core'\nawait build({ configFile: false, compilation: { input: { index: './entry.js' }, progress: false, persistentCache: false } })\n")
const run = (c) => execSync(c, { cwd: dir, stdio: 'inherit' })
run(pm === 'npm' ? 'npm install --ignore-scripts' : 'pnpm install --ignore-workspace --ignore-scripts --no-frozen-lockfile')
console.log('vue is link:', fs.lstatSync(path.join(dir, 'node_modules/vue')).isSymbolicLink(), fs.realpathSync(path.join(dir, 'node_modules/vue')))
run('node run.mjs')
