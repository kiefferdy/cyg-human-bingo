import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

const secret = parseEnv(readFileSync('.dev.vars','utf8')).HOST_SECRET
if (!secret) throw new Error('Set HOST_SECRET in .dev.vars before running the local rehearsal.')
const state = mkdtempSync(join(tmpdir(),'cyg-bingo-e2e-'))
const env = {...process.env,E2E_HOST_SECRET:secret,CYG_TEST_STATE:state,WRANGLER_SEND_METRICS:'false'}
function run(tool,args) {
  const run = spawnSync(process.execPath,[tool,...args],{stdio:'inherit',env})
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error('Local rehearsal command exited with ' + (run.status ?? run.signal))
}
try {
  run('node_modules/wrangler/bin/wrangler.js',['d1','migrations','apply','DB','--local','--persist-to',state])
  run('node_modules/@playwright/test/cli.js',['test',...process.argv.slice(2)])
} finally { rmSync(state,{recursive:true,force:true}) }
