import { test } from 'node:test'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopSso } from '../electron/main/desktopSso'

const loadModule = createRequire(__filename)

test('browser SSO checks state, uses PKCE, rejects cancellation and closes its listener', async t => {
  let challenge = ''
  const code = 'a'.repeat(43)
  const server = createServer(async (req,res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const payload = JSON.parse(body)
    assert.equal(req.url, '/api/auth/desktop')
    assert.equal(payload.code, code)
    assert.equal(payload.action, 'exchange')
    assert.equal(createHash('sha256').update(payload.verifier).digest('base64url'), challenge)
    res.end(JSON.stringify({token:'test',userId:'1',email:'a@example.test',name:'Test'}))
  })
  t.after(() => { server.close() })
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  let callback = ''
  const user = await desktopSso(base,true,async url => {
    const u = new URL(url)
    assert.equal(u.pathname, '/zh/desktop-login')
    assert.ok(!u.searchParams.has('verifier'))
    challenge = u.searchParams.get('challenge')!
    callback = 'http://127.0.0.1:' + u.searchParams.get('port') + '/callback?code=' + code + '&state='
    assert.equal((await fetch(callback+'bad')).status,400)
    await fetch(callback + u.searchParams.get('state'))
  }, AbortSignal.timeout(5000))
  assert.equal(user.token,'test')
  await assert.rejects(fetch(callback))
  const controller = new AbortController()
  await assert.rejects(desktopSso(base,false,async () => controller.abort(),controller.signal), /cancelled/)
})

test('startup root stays pinned, scan imports prompts and skills once and never copies agent credentials',async t=>{
  const root = mkdtempSync(join(tmpdir(),'pm-scan-'))
  const prev = { ...process.env }
  process.env.HOME = process.env.USERPROFILE = root
  t.after(()=>{ process.env=prev; rmSync(root,{recursive:true,force:true}) })
  for (const [name,exports] of Object.entries({
    electron:{app:{getAppPath:()=>process.cwd(),getPath:(key:string)=>key==='home'?root:join(root,'data')}},
    '../electron/main/sqlitedb/embedder':{embed:async()=>new Float32Array(384),vecToBuffer:()=>Buffer.alloc(1536),EMBED_DIMENSION:384}
  })) {
    const id = require.resolve(name)
    require.cache[id]={id,loaded:true,exports} as NodeModule
  }
  const paths = loadModule('../electron/main/dataPaths')
  const active = paths.getDataRoot()
  paths.setDataRootMode('homeDotPromptman')
  assert.equal(paths.getDataRoot(),active)
  assert.equal(paths.getResolvedDataPaths().dataRootMode,'homeDotPromptman')
  assert.equal(paths.getResolvedDataPaths().activeMode,'appUserData')
  const db=loadModule('../electron/main/sqlitedb')
  db.initDB()
  t.after(()=>db.closeDB())
  const {store}=loadModule('../electron/main/store')
  const {scanClient,lastScan}=loadModule('../electron/main/clientScan')
  const {startSkillWatcher,stopSkillWatcher}=loadModule('../electron/main/skillWatcher')
  const dir=join(root,'.claude')
  mkdirSync(join(dir,'skills','one'),{recursive:true})
  mkdirSync(join(dir,'rules'))
  writeFileSync(join(dir,'rules','test.md'),'An example prompt')
  writeFileSync(join(dir,'skills','one','SKILL.md'),'---\nname: one\ndescription: sample\n---\nExample skill')
  writeFileSync(join(dir,'settings.json'),'{"secret":"never-return-this"}')
  await store.updateSettings({skills:{watchExternalFolders:false},prompts:{customScanPaths:[join(root,'absent')]}})
  assert.equal((await startSkillWatcher()).length,0)
  const first=await scanClient()
  assert.equal(first,lastScan())
  assert.equal(first.skills.value.imported,1)
  assert.equal(first.prompts.value.imported,1)
  assert.equal(first.prompts.value.errors.length,1)
  assert.ok(!JSON.stringify(first).includes('never-return-this'))
  assert.ok(first.agents.value[0].files.some((f:{status:string})=>f.status==='readable'))
  // Simulate an older index with a missing source association and no content changes.
  const before = await db.getCurrentAgentSkills()
  db.getDB().prepare('UPDATE agent_skills SET source_path = NULL WHERE id = ?').run(before.ids[0])
  writeFileSync(join(root,'.claude.json'),'{}')
  writeFileSync(join(dir,'AGENTS.md'),'# Rules')
  const {skillScanEvents}=loadModule('../electron/main/skillPathSync')
  let completed = 0
  skillScanEvents.once('complete', () => completed++)
  const next=await scanClient()
  assert.equal(completed,1)
  assert.equal(next.skills.value.skippedUnchanged,1)
  const after = await db.getCurrentAgentSkills()
  assert.deepEqual(after.ids,before.ids)
  assert.equal(after.metadatas[0].sourcePath,join(dir,'skills','one','SKILL.md'))
  const {localAgentInventory}=loadModule('../electron/main/clientScan')
  const [claude]=await localAgentInventory()
  assert.ok(claude.configFiles.some((f:{label:string;exists:boolean})=>f.label==='.claude.json' && f.exists))
  assert.ok(claude.configFiles.some((f:{label:string;exists:boolean})=>f.label==='AGENTS.md' && f.exists))
  assert.equal(next.skills.value.imported,0)
  assert.equal(next.prompts.value.imported,0)
  await store.updateSettings({skills:{watchExternalFolders:true}})
  const custom = loadModule('../electron/main/customAgents')
  custom.loadCustomAgents(active)
  const extra = join(root,'another-agent')
  mkdirSync(join(extra,'skills','extra'),{recursive:true})
  writeFileSync(join(extra,'skills','extra','SKILL.md'),'---\nname: extra\ndescription: demo\n---\nAnother skill')
  const id = custom.saveCustomAgent({parent:extra,name:'Another'},[])
  const {syncAgentSkillsFromCustomPaths}=loadModule('../electron/main/skillPathSync')
  const scoped = await syncAgentSkillsFromCustomPaths(join(extra,'skills'))
  assert.equal(scoped.scannedFiles,1)
  assert.equal(scoped.imported,1)
  const {skillActivity}=loadModule('../electron/main/skillActivity')
  assert.ok((await skillActivity()).installed.some((r:{agent:string})=>r.agent===id))
  assert.equal((await skillActivity()).usage.length,0)
  custom.removeCustomAgent(id)
  assert.ok(!(await skillActivity()).installed.some((r:{agent:string})=>r.agent===id))
  // Match the zero-import case with a full library, including plugin cache sources.
  for (let i=0;i<150;i++) {
    const folder=join(dir,'plugins','cache','vendor','skills','sample-'+i)
    mkdirSync(folder,{recursive:true})
    writeFileSync(join(folder,'SKILL.md'),'---\nname: sample-'+i+'\ndescription: test\n---\nSample')
  }
  assert.equal((await scanClient()).skills.value.imported,150)
  const repeat = await scanClient()
  assert.equal(repeat.skills.value.scannedFiles,151)
  assert.equal(repeat.skills.value.imported,0)
  assert.equal(repeat.skills.value.skippedUnchanged,151)
  const library = await db.getCurrentAgentSkills()
  assert.equal(library.metadatas.filter((r:{sourcePath:string})=>r.sourcePath.startsWith(join(dir,'plugins')) || r.sourcePath.startsWith(join(dir,'skills'))).length,151)
  assert.equal((await skillActivity()).installed.filter((a:{agent:string})=>a.agent==='claude').length,1)
  const {saveWebsiteSession}=loadModule('../electron/main/auth')
  await saveWebsiteSession({userId:'1',name:'QA',email:'qa@example.test',token:'website-test'})
  const storePath=require.resolve('../electron/main/store')
  delete require.cache[storePath]
  const restored=loadModule('../electron/main/store').store
  assert.equal((await restored.getAuth()).provider,'sso')
  assert.equal((await restored.getPromptHubAuth()).token,'website-test')
  assert.equal((await restored.getSettings()).skills.watchExternalFolders,true)
  await restored.clearUnifiedSession()
  assert.equal((await restored.getPromptHubAuth()).token,null)
  assert.equal((await restored.getAuth()).user,null)
  t.after(stopSkillWatcher)
  assert.ok((await startSkillWatcher()).length>0)
})

test('custom agents persist, discover config and rules, and detach without deleting files', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pm-custom-'))
  t.after(() => rmSync(root, {recursive:true,force:true}))
  const registry = loadModule('../electron/main/customAgents')
  const {getInstallableAgent, listInstallableAgents} = loadModule('../electron/main/agentInstallPaths')
  const {scanAgentFiles} = loadModule('../electron/main/clientScan')
  const {collectSkillMdPathsFromKnownPlugins} = loadModule('../electron/main/skillPathSync')
  const {existsSync, readFileSync, renameSync} = loadModule('node:fs')
  const parent = join(root,'my-agent')
  const md = join(parent,'skills','example','SKILL.md')
  mkdirSync(join(parent,'skills','example'),{recursive:true})
  writeFileSync(md,'# example')
  writeFileSync(join(parent,'config.yaml'),'model: my-model')
  writeFileSync(join(parent,'auth.json'),'{}')
  writeFileSync(join(parent,'AGENTS.md'),'# Rules')
  registry.loadCustomAgents(root)
  const entry={name:'Local',parent}
  assert.throws(()=>registry.saveCustomAgent(entry,[parent]),/DUPLICATE/)
  assert.throws(()=>registry.saveCustomAgent({...entry,parent:md},[]),/PATH/)
  assert.throws(()=>registry.saveCustomAgent({...entry,parent:root},[]),/ROOT/)
  assert.throws(()=>registry.saveCustomAgent({...entry,parent:'relative'},[]),/PATH/)
  const id=registry.saveCustomAgent(entry,[])
  assert.throws(()=>registry.saveCustomAgent({...entry,parent:parent+'/.'},[]),/DUPLICATE/)
  registry.loadCustomAgents(root)
  assert.equal(getInstallableAgent(id).parentPath,parent)
  assert.equal(getInstallableAgent(id).custom,true)
  assert.ok(collectSkillMdPathsFromKnownPlugins().includes(md))
  const report=(await scanAgentFiles()).find((a:{id:string})=>a.id===id)
  assert.equal(report.files.length,2)
  assert.deepEqual(report.files.map((f:{kind:string})=>f.kind).sort(),['Config','Rule'])
  const moved=parent+' renamed'
  renameSync(parent,moved)
  assert.equal(listInstallableAgents().find((a:{id:string})=>a.id===id).installed,false)
  assert.equal(registry.saveCustomAgent({id,name:'Updated',parent:moved},[]),id)
  assert.equal(getInstallableAgent(id).name,'Updated')
  assert.throws(()=>registry.removeCustomAgent('claude'),/UNKNOWN/)
  registry.removeCustomAgent(id)
  registry.loadCustomAgents(root)
  assert.equal(getInstallableAgent(id),null)
  assert.ok(existsSync(join(moved,'skills','example','SKILL.md')))
  assert.equal(readFileSync(join(moved,'config.yaml'),'utf8'),'model: my-model')
})
