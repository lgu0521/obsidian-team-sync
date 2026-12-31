const fs=require('fs/promises'),path=require('path'),{execFile}=require('child_process'),{randomUUID}=require('crypto')
const fail=s=>{throw Error(s)}
const blocked=p=>p.split('/').some(x=>!x||x.startsWith('.')||x==='node_modules'||x.includes('\\')||/[\x00-\x1f]/.test(x))
const textFile=p=>/\.(md|txt|csv)$/i.test(p)
const decode=b=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b)
async function read(f){
 try{if(!(await fs.lstat(f)).isFile())fail('일반 파일이 아닙니다. '+f);return await fs.readFile(f)}
 catch(e){if(e.code==='ENOENT')return null;throw e}
}
const equal=(a,b)=>a===null?b===null:b!==null&&a.equals(b)
async function save(f,obj){
 const tmp=f+randomUUID()
 await fs.writeFile(tmp,JSON.stringify(obj),{mode:0o600})
 await fs.rename(tmp,f)
}
class Engine{
 constructor(root,config='.obsidian'){this.root=root;this.config=config;this.pending={};this.index=null}
 git(args,input,allowed=[0]){
  const env={...process.env,PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1',LC_ALL:'C'}
  for(const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE'])delete env[k]
  if(this.index)env.GIT_INDEX_FILE=this.index
  return new Promise((resolve,reject)=>{
   const proc=execFile('/usr/bin/git',args,{cwd:this.root,env,encoding:'buffer',timeout:60000,maxBuffer:64*1024*1024},(e,out,err)=>{
    if(e&&!allowed.includes(e.code)){
     const msg=err.toString()
     reject(Error(/Authentication|Permission denied|username|publickey/i.test(msg)?'GitHub 인증을 확인하세요.':/resolve host|connect to|timed out|network/i.test(msg)?'연결 대기 중 · 로컬 문서는 유지됩니다.':'Git '+args[0]+' 실패 · 저장소와 접근 권한을 확인하세요.'))
    }else resolve({out,code:e?.code||0})
   })
   proc.stdin.on('error',()=>{});proc.stdin.end(input)
  })
 }
 async str(...args){return decode((await this.git(args)).out).trimEnd()}
 async init(){
  if(await this.str('rev-parse','--show-prefix')!=='')fail('보관함 최상위에 Git 저장소가 필요합니다.')
  this.dir=path.join(this.root,'.git','team-sync')
  if(!(await fs.lstat(path.dirname(this.dir))).isDirectory())fail('일반 Git 저장소만 지원합니다.')
  await fs.mkdir(this.dir,{recursive:true,mode:0o700})
  if((await fs.lstat(this.dir)).isSymbolicLink())fail('백업 폴더를 확인하세요.')
  this.state=path.join(this.dir,'pending.json')
  this.journal=path.join(this.dir,'transaction.json')
  this.pending=Object.assign(Object.create(null),JSON.parse(await read(this.state)||'{}'))
 }
 async tree(ref){
  const map=new Map()
  for(const line of (await this.str('ls-tree','-rz',ref)).split('\0').filter(Boolean)){
   const i=line.indexOf('\t'),p=line.slice(i+1),[mode,type,id]=line.slice(0,i).split(' ')
   if(mode==='100644'&&(p==='.gitignore'||p.startsWith(this.config+'/')||path.basename(p)==='.DS_Store'))continue
   if(mode!=='100644'||blocked(p)||p.startsWith(this.config+'/'))fail('동기화 제외 대상이 Git에 등록되어 있습니다. '+p)
   map.set(p,id)
  }
  return map
 }
 async file(p){
  if(blocked(p)||p.startsWith(this.config+'/'))fail('제외된 경로입니다.')
  let f=this.root
  for(const part of p.split('/').slice(0,-1)){
   f=path.join(f,part)
   try{if(!(await fs.lstat(f)).isDirectory())fail('폴더 경로를 확인하세요. '+p)}
   catch(e){if(e.code!=='ENOENT')throw e}
  }
  return path.join(this.root,p)
 }
 async blob(id){return id?(await this.git(['cat-file','blob',id])).out:null}
 async hash(b){return b===null?null:decode((await this.git(['hash-object','-w','--stdin'],b)).out).trim()}
 async backup(tree,parent){
  const id=await this.str('commit-tree',tree,'-p',parent,'-m','팀 문서함 로컬 백업')
  await this.str('update-ref','refs/team-sync/backups/'+randomUUID(),id)
  return id
 }
 async merge(p,a,b,c){
  if(!a||!b||!c||!textFile(p))return null
  const files=[]
  try{
   for(const id of [b,a,c]){
    const data=await this.blob(id)
    if(data.includes(0))return null
    try{decode(data)}catch{return null}
    const f=path.join(this.dir,randomUUID());files.push(f);await fs.writeFile(f,data)
   }
   const r=await this.git(['merge-file','-p',...files],null,Array.from({length:128},(_,i)=>i))
   return r.code?null:await this.hash(r.out)
  }finally{await Promise.all(files.map(f=>fs.unlink(f).catch(()=>{})))}
 }
 async replace(p,before,after){
  const f=await this.file(p),cur=await read(f)
  if(equal(cur,after))return
  if(!equal(cur,before))fail('편집 중이라 적용을 중단했습니다. '+p)
  if(after===null)await fs.unlink(f)
  else{
   await fs.mkdir(path.dirname(f),{recursive:true})
   const tmp=path.join(this.dir,randomUUID());await fs.writeFile(tmp,after)
   if(!equal(await read(f),before))fail('편집 중입니다. '+p)
   await fs.rename(tmp,f)
  }
 }
 async finish(plan){
  const {head,next,changes}=plan,pending=Object.assign(Object.create(null),plan.pending)
  const now=await this.str('rev-parse','HEAD')
  if(now!==head&&now!==next)fail('저장소가 변경되었습니다. 관리자 확인이 필요합니다.')
  for(const [p,b,c] of changes){
   const before=await this.blob(b),after=await this.blob(c)
   const cur=await read(await this.file(p))
   if(!equal(cur,before)&&!equal(cur,after)){
    pending[p]={base:b,remote:c}
   }else await this.replace(p,before,after)
  }
  if(now!==next)await this.str('update-ref','refs/heads/main',next,head)
  await this.str('read-tree',next)
  await save(this.state,pending);this.pending=pending
  await fs.unlink(this.journal)
 }
 async sync(){
  if(this.busy)fail('이미 진행 중입니다.')
  this.busy=true
  try{
   await this.init()
   if(await this.str('branch','--show-current')!=='main')fail('main 브랜치에서만 사용할 수 있습니다.')
   for(const n of ['MERGE_HEAD','rebase-merge','rebase-apply','CHERRY_PICK_HEAD','REVERT_HEAD','index.lock']){
    if(await fs.lstat(path.join(this.root,'.git',n)).catch(()=>null))fail('다른 Git 작업을 먼저 완료하세요.')
   }
   const journal=await read(this.journal)
   if(journal)await this.finish(JSON.parse(journal))
   if(await this.str('diff','--cached','--name-only','-z'))fail('직접 스테이징한 변경이 있어 일시 중지했습니다.')
   for(let i=0;i<4;i++)if(await this.round())return
   fail('팀 변경이 계속 들어와 다음 주기에 재시도합니다.')
  }finally{this.busy=false}
 }
 async round(){
  const head=await this.str('rev-parse','HEAD')
  await this.str('fetch','--no-tags','origin','refs/heads/main:refs/remotes/origin/main')
  const remote=await this.str('rev-parse','refs/remotes/origin/main')
  if(await this.str('merge-base',head,remote)!==head)fail('기존 로컬 커밋을 먼저 공유하거나 병합하세요.')
  if(await this.str('diff','--name-only',head,remote,'--','.gitignore'))fail('.gitignore 변경을 먼저 수동으로 반영하세요.')
  const base=await this.tree(head),team=await this.tree(remote)
  const dirty=(await this.str('ls-files','-z','-m','-d','-o','--exclude-standard')).split('\0').filter(p=>p&&!blocked(p)&&!p.startsWith(this.config+'/'))
  if(!dirty.length&&head===remote&&!Object.keys(this.pending).length)return true
  const tmp=path.join(this.dir,randomUUID())
  let next,changes=[],pending=Object.create(null)
  try{
   this.index=tmp
   await this.str('read-tree',head)
   const mine=new Map(base)
   const update=async(p,id)=>id?this.str('update-index','--add','--cacheinfo','100644',id,p):this.str('update-index','--force-remove','--',p)
   for(const p of new Set(dirty)){
    const data=await read(await this.file(p))
    if(data?.length>50*1024*1024)fail('50MB 초과 파일을 확인하세요. '+p)
    const id=await this.hash(data)
    if(id!==(base.get(p)||null)){await update(p,id);if(id)mine.set(p,id);else mine.delete(p)}
   }
   const keys=new Set([...base.keys(),...mine.keys(),...team.keys(),...Object.keys(this.pending)])
   const names=new Set()
   for(const p of keys){
    const name=p.normalize('NFC').toLowerCase()
    if(names.has(name))fail('대소문자 또는 유니코드가 겹치는 이름입니다. '+p)
    names.add(name)
   }
   const localTree=await this.str('write-tree')
   await this.str('read-tree',remote)
   let count=0
   for(const p of keys){
    const a=base.get(p)||null,b=mine.get(p)||null,c=team.get(p)||null
    let result=b
    if(b===c)continue
    if(Object.hasOwn(this.pending,p)){
     pending[p]={base:this.pending[p].base,remote:c};result=c
    }else if(b===a)result=c
    else if(c!==a){
     result=await this.merge(p,a,b,c)
     if(!result){pending[p]={base:a,remote:c};result=c}
    }
    if(result!==c)await update(p,result)
    if(result!==b){
     if(!pending[p])changes.push([p,b,result])
    }
    if(result!==c)count++
   }
   const tree=await this.str('write-tree')
   next=tree===await this.str('rev-parse',remote+'^{tree}')?remote:await this.str('commit-tree',tree,'-p',remote,'-m','문서 '+count+'개 변경')
   if(next!==head||JSON.stringify(pending)!==JSON.stringify(this.pending))await this.backup(localTree,head)
   for(const [p,b,c] of changes){
    if(b===null&&await read(await this.file(p))!==null)fail('기존 파일과 이름이 겹칩니다. '+p)
   }
  }finally{this.index=null;await fs.unlink(tmp).catch(()=>{})}
  if(await this.str('rev-parse','HEAD')!==head||await this.str('diff','--cached','--name-only','-z'))fail('Git 상태가 변경되었습니다.')
  if(next!==remote){
   const r=await this.git(['push','origin',next+':refs/heads/main'],null,[0,1])
   if(r.code)return false
  }
  if(next!==head||JSON.stringify(pending)!==JSON.stringify(this.pending)){
   const plan={head,next,changes,pending}
   await save(this.journal,plan);await this.finish(plan)
  }
  return true
 }
 async choose(p,original,data,conflict){
  if(this.busy||await read(this.journal))fail('동기화가 끝난 후 다시 시도하세요.')
  if(JSON.stringify(this.pending[p])!==JSON.stringify(conflict))fail('팀 변경이 있습니다. 다시 열어 주세요.')
  const head=await this.str('rev-parse','HEAD')
  if(original!==null){
   const id=await this.hash(original)
   const tmp=path.join(this.dir,randomUUID())
   try{
    this.index=tmp
    await this.str('read-tree',head)
    await this.str('update-index','--add','--cacheinfo','100644',id,p)
    await this.backup(await this.str('write-tree'),head)
   }finally{this.index=null;await fs.unlink(tmp).catch(()=>{})}
  }
  await this.replace(p,original,data)
  delete this.pending[p];await save(this.state,this.pending)
 }
}
const {Plugin,ItemView,Modal,Notice,Setting}=require('obsidian')
const VIEW='team-sync-panel'
const report=e=>new Notice('팀 문서함 · '+e.message,8000)
function button(el,label,fn,cta=false){
 const b=el.createEl('button',{text:label,cls:cta?'mod-cta':''})
 b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){report(e)}finally{b.disabled=false}}
 return b
}
function dialog(app,title){
 const m=new Modal(app);m.titleEl.setText(title);m.contentEl.addClass('team-sync');m.open();return m
}
class Panel extends ItemView{
 getViewType(){return VIEW}
 getDisplayText(){return '팀 문서함'}
 getIcon(){return 'cloud'}
 async onOpen(){this.render()}
 render(){
  const el=this.contentEl,t=this.owner
  el.empty();el.addClass('team-sync')
  el.createEl('h3',{text:'팀 문서함'})
  el.createEl('p',{text:t.message})
  if(t.last)el.createEl('small',{text:'마지막 동기화 '+t.last})
  const row=el.createDiv()
  if(t.enabled)button(row,'지금 동기화',()=>t.run(true),true)
  button(row,t.enabled?'일시 중지':'자동 공유 시작',()=>t.toggle(),!t.enabled)
  const paths=Object.keys(t.engine.pending)
  if(paths.length){
   el.createEl('h4',{text:'확인이 필요한 문서 '+paths.length+'개'})
   for(const p of paths)button(el.createDiv(),p,()=>t.conflict(p))
  }
  el.createEl('hr');button(el,'수정 이력 및 삭제 복구',()=>t.history())
  el.createEl('p',{text:'편집을 멈춘 뒤 15초 후 공유합니다. 팀 변경은 30초마다 확인합니다. 삭제도 공유됩니다.'})
 }
}
module.exports=class TeamSync extends Plugin{
 async onload(){
  if(process.platform!=='darwin'){new Notice('팀 문서함은 macOS 전용입니다.');return}
  const v=this.app.vault
  this.engine=new Engine(v.adapter.getBasePath(),v.configDir)
  this.enabled=(await this.loadData())?.enabled===true
  this.status=this.addStatusBarItem();this.status.onclick=()=>this.show().catch(report)
  this.registerView(VIEW,leaf=>{const panel=new Panel(leaf);panel.owner=this;return panel})
  this.addRibbonIcon('cloud','팀 문서함',()=>this.show().catch(report))
  this.addCommand({id:'open',name:'팀 문서함 열기',callback:()=>this.show().catch(report)})
  this.addCommand({id:'history',name:'현재 문서 수정 이력',callback:()=>this.history(this.app.workspace.getActiveFile()?.path).catch(report)})
  this.registerEvent(this.app.workspace.on('file-menu',(menu,f)=>{if(f.extension)menu.addItem(i=>i.setTitle('문서 수정 이력').setIcon('history').onClick(()=>this.history(f.path).catch(report)))}))
  this.set(this.enabled?'연결 확인 대기':'자동 공유 꺼짐')
  this.app.workspace.onLayoutReady(()=>{
   if(this.unloaded)return
   for(const event of ['create','modify','delete','rename'])this.registerEvent(v.on(event,()=>this.schedule()))
   this.registerInterval(window.setInterval(()=>this.run(),30000))
   this.run()
  })
 }
 onunload(){this.unloaded=true;window.clearTimeout(this.timer)}
 schedule(){
  if(!this.enabled)return
  this.due=Date.now()+15000
  window.clearTimeout(this.timer)
  this.timer=window.setTimeout(()=>this.run(),15050)
  this.set('변경 확인 대기')
 }
 set(msg){
  if(this.unloaded)return
  this.message=msg;this.status.setText('☁ '+msg)
  this.app.workspace.getLeavesOfType(VIEW).forEach(l=>l.view.render?.())
 }
 async show(){
  const w=this.app.workspace
  let leaf=w.getLeavesOfType(VIEW)[0]
  if(!leaf){leaf=w.getRightLeaf(false);await leaf.setViewState({type:VIEW,active:true})}
  await w.revealLeaf(leaf)
 }
 async origin(){
  const e=this.engine
  await e.init()
  const url=await e.str('remote','get-url','origin')
  const m=url.match(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)$/)
  if(!m||await e.str('remote','get-url','--push','--all','origin')!==url)fail('GitHub origin 주소와 푸시 주소를 확인하세요.')
  return m[1]
 }
 async toggle(){
  if(this.enabled){
   this.enabled=false;await this.saveData({enabled:false});this.set(this.lock?'진행 중인 작업 후 중지':'자동 공유 꺼짐');return
  }
  const repo=await this.origin()
  const m=dialog(this.app,'자동 공유 시작')
  m.contentEl.createEl('p',{text:repo+' · main'})
  m.contentEl.createEl('p',{text:'보관함의 기존 변경과 이후 수정·삭제를 팀 전체에 공유합니다. 숨김 파일과 Git에서 무시하는 새 파일은 제외됩니다. 개인 문서가 없는지 먼저 확인하세요.'})
  button(m.contentEl,'이 저장소에 자동 공유',async()=>{
   await this.saveData({enabled:true,repo});this.enabled=true;m.close();await this.run(true)
  },true)
 }
 async run(force=false){
  if(!this.enabled||this.unloaded||this.lock||(!force&&Date.now()<this.due))return
  this.lock=true;this.set('동기화 중…')
  try{
   const before=Object.keys(this.engine.pending).length
   if(await this.origin()!==(await this.loadData()).repo)fail('저장소가 바뀌었습니다. 중지 후 다시 연결하세요.')
   await this.engine.sync()
   const n=Object.keys(this.engine.pending).length
   if(n>before)new Notice('동시에 수정된 문서가 있습니다. 팀 문서함에서 확인하세요.',8000)
   this.last=new Date().toLocaleTimeString('ko-KR')
   this.set(n?'확인 필요 '+n+'개':'동기화 완료')
  }catch(e){this.set(e.message);if(force)report(e)}
  finally{this.lock=false;if(!this.enabled)this.set('자동 공유 꺼짐')}
 }
 async apply(m,p,original,data,conflict){
  if(this.lock)fail('작업 중입니다. 잠시 후 다시 시도하세요.')
  this.lock=true
  try{await this.engine.choose(p,original,data,conflict);m.close();new Notice('내 Mac에 반영했습니다.')}
  finally{this.lock=false}
  if(this.enabled)await this.run(true);else this.set('자동 공유 꺼짐')
 }
 preview(el,p,b){
  if(b===null)return el.createEl('p',{text:'파일 없음'})
  if(textFile(p)&&b.length<500000)return el.createEl('pre',{text:decode(b)})
  el.createEl('p',{text:b.length.toLocaleString()+' 바이트'})
  button(el,'사본 저장',async()=>{
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([b]));a.download=path.basename(p);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  })
 }
 async conflict(p){
  if(this.lock)fail('동기화 완료 후 열어 주세요.')
  const e=this.engine,x=e.pending[p],mine=await read(await e.file(p)),team=await e.blob(x.remote)
  const m=dialog(this.app,p),el=m.contentEl
  for(const [title,b] of [['이전 내용',await e.blob(x.base)],['내 변경',mine],['팀 변경',team]]){
   el.createEl('h4',{text:title});this.preview(el,p,b)
  }
  const use=b=>this.apply(m,p,mine,b,x)
  button(el,mine?'내 파일 사용':'내 삭제 유지',()=>use(mine))
  button(el,team?'팀 파일 사용':'팀 삭제 반영',()=>use(team))
  if(textFile(p)&&Math.max(mine?.length||0,team?.length||0)<500000){
   const area=el.createEl('textarea');area.value=mine?decode(mine):''
   if(mine&&team)button(el,'두 내용 이어 붙이기',()=>{area.value=decode(mine)+'\n\n'+decode(team)})
   button(el,'편집한 내용 적용',()=>use(Buffer.from(area.value)),true)
  }
  button(el,'나중에',()=>m.close())
 }
 async history(p,offset=0){
  if(this.lock)fail('동기화 완료 후 열어 주세요.')
  const e=this.engine;await e.init()
  const m=dialog(this.app,p||'팀 수정 이력'),el=m.contentEl
  const args=['log','--format=%H%x09%as%x09%an','--skip='+offset,'-n','21','HEAD','--']
  if(p)args.push(p)
  const rows=(await e.str(...args)).split('\n').filter(Boolean)
  if(!rows.length)el.createEl('p',{text:'공유 기록이 없습니다.'})
  for(const line of rows.slice(0,20)){
   const [id,date,name]=line.split('\t'),row=el.createDiv()
   button(row,date+' · '+name+' · '+id.slice(0,7),async()=>{
    if(p)return this.version(p,id)
    const list=dialog(this.app,'변경 문서').contentEl
    const files=(await e.str('diff-tree','--root','--no-commit-id','-r','--name-only','-z','--no-renames',id)).split('\0').filter(f=>f&&!blocked(f))
    for(const f of files)button(list.createDiv(),f,()=>this.version(f,id))
   })
  }
  if(rows.length>20)button(el,'이전 기록',()=>{m.close();return this.history(p,offset+20)})
 }
 async version(p,id){
  const e=this.engine
  if(Object.hasOwn(e.pending,p))fail('먼저 충돌을 해결하세요.')
  const current=await read(await e.file(p))
  let obj=await e.str('ls-tree','-z',id,'--',p),deleted=!obj
  if(deleted)obj=await e.str('ls-tree','-z',id+'^','--',p)
  if(!obj.startsWith('100644 blob '))fail('이 버전은 복원할 수 없습니다.')
  const data=await e.blob(obj.split('\t')[0].split(' ')[2])
  const m=dialog(this.app,p),el=m.contentEl
  el.createEl('h4',{text:'현재'});this.preview(el,p,current)
  el.createEl('h4',{text:deleted?'삭제 전':'선택한 버전'});this.preview(el,p,data)
  button(el,'이 버전으로 복원 · 자동 공유 대상',()=>this.apply(m,p,current,data,undefined),true)
 }
}

module.exports.Engine = Engine
