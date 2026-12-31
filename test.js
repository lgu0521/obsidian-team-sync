// Run the production sync engine without opening Obsidian.
const Module = require('node:module')
const load = Module._load
Module._load = function (id, ...args) {
  if (id === 'obsidian') return {Plugin: class {}, ItemView: class {}}
  return load.call(this, id, ...args)
}
const {Engine} = require('./main')
Module._load = load
const fs=require('fs'),assert=require('assert/strict'),{execFileSync}=require('child_process'),path=require('path')
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'team-sync-')),git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
git(root,'init','--bare','-b','main','origin')
function clone(n){git(root,'clone',root+'/origin',n);const d=root+'/'+n;git(d,'config','user.name',n);git(d,'config','user.email',n+'@example.org');return new Engine(d)}
const a=clone('A'),p='프로젝트 기획서.md',write=(e,v,f=p)=>fs.writeFileSync(e.root+'/'+f,v),read=e=>fs.readFileSync(e.root+'/'+p,'utf8')
write(a,'a\nb\nc\n');git(a.root,'add','.');git(a.root,'commit','-m','start');git(a.root,'push','origin','main')
const b=clone('B'),c=clone('C'),d=clone('D')
;(async()=>{
fs.mkdirSync(a.root+'/.obsidian');write(a,'private','.obsidian/test')
write(a,'A\nb\nc\n');write(b,'a\nb\nB\n')
await a.sync();await b.sync();assert.equal(read(b),'A\nb\nB\n')
write(c,'C\nb\nc\n');write(c,'shared','회의록.md');await c.sync()
assert(c.pending[p]);assert.equal(read(c),'C\nb\nc\n')
await d.sync();assert.equal(read(d),read(b));assert(fs.existsSync(d.root+'/회의록.md'));assert(!fs.existsSync(d.root+'/.obsidian/test'))
const restart=new Engine(c.root);await restart.sync();assert(restart.pending[p])
await restart.choose(p,Buffer.from(read(c)),Buffer.from('resolved'),restart.pending[p]);await restart.sync();await a.sync();assert.equal(read(a),'resolved')
fs.unlinkSync(a.root+'/'+p);await a.sync();await d.sync();assert(!fs.existsSync(d.root+'/'+p))
await Promise.all([a,b,c,d].map((e,i)=>{write(e,'x','user'+i+'.md');return e.sync()}))
await a.sync();for(let i=0;i<4;i++)assert(fs.existsSync(a.root+'/user'+i+'.md'))
await b.sync()
write(a,Buffer.from([0,1]),'이미지.png');write(b,Buffer.from([0,2]),'이미지.png')
await a.sync();await b.sync();assert(b.pending['이미지.png'])
assert.deepEqual(await b.blob(b.pending['이미지.png'].remote),Buffer.from([0,1]))
write(a,'changed','user0.md');fs.unlinkSync(b.root+'/user0.md')
await a.sync();await b.sync();assert(b.pending['user0.md']);assert(!fs.existsSync(b.root+'/user0.md'))
write(a,'manual','manual.md');git(a.root,'add','manual.md');await assert.rejects(a.sync(),/스테이징/)
assert.equal(git(a.root,'diff','--cached','--name-only'),'manual.md')
git(d.root,'remote','set-url','origin',root+'/absent');write(d,'offline','offline.md');await assert.rejects(d.sync());assert.equal(fs.readFileSync(d.root+'/offline.md','utf8'),'offline')
console.log('PASS binary, delete/edit, staged, offline')
console.log('PASS four clients, merge, conflict isolation, restart, resolve, deletion, concurrency')
})().catch(e=>{console.error(e,e.stderr);process.exitCode=1})
