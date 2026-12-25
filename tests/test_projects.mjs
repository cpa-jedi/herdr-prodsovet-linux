import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'herdr-projects-'));
const plain=x=>JSON.parse(JSON.stringify(x));
const state=new Map([['layout','PA-Advanced'],['ui.lang','ru']]);
const storage=new Map(), calls=[], pending=[];
let sp=[], ps=[], ts=[], ag=[], pr={role:'projects'}, width=341, order=[], machineList=[{name:null,layout:'ready'}], agentHosts=[], picker=async()=>null;
let execFixture=null, knownAgentsFixture=null, themeFixture=null, rendering=false;
let focusNow=()=>({space:'main',agent:'a1'});
let rolesStorageOn=false, rolesFailWrite=false, rolesReadHook=null, rolesWriteHook=null, setSharedHook=null, hostCallHook=null;
let settingsNow=()=>({dark:true}), windowNow=()=>({active:true,visible:true,platform:process.platform==='win32'?'windows':'macos'}), layoutNow=()=>({id:'sidebar',size:{px:width}});
const rolesDisk=new Map();
function element(type='div') {
 const node={type,_children:[],events:{},attrs:{}};
 const proxy=new Proxy(node,{get(target,key){
   if(key in target)return target[key];
   if(key==='then')return undefined;
   return (...args)=>{
     if(key==='when'){if(args[0])args[1](proxy);}
     else if(key==='child')node._children.push(args[0]);
     else if(key==='children')node._children.push(...args[0]);
     else if(String(key).startsWith('on_')){
       node.events[key]=args.at(-1);
       if(key==='on_mouse_down')node.events[key+'_'+args[0]]=args.at(-1);
     }
     else node.attrs[key]=args.length===1?args[0]:args;
     return proxy;
   };
 }});return proxy;
}
const theme=()=>themeFixture??new Proxy({}, {get:()=> '#777777'});
const host={
 spaces:()=>{if(hostCallHook)hostCallHook('spaces');return sp;},panes:()=>{if(hostCallHook)hostCallHook('panes');return ps;},terminals:()=>{if(hostCallHook)hostCallHook('terminals');return ts;},agents:()=>{if(hostCallHook)hostCallHook('agents');return ag.map(a=>({...a}));},props:()=>pr,
 machines:()=>{if(hostCallHook)hostCallHook('machines');return machineList;},focused:()=>focusNow(),
 shared:k=>{if(hostCallHook)hostCallHook('shared',k);return state.get(k);},setShared:(k,v)=>{if(setSharedHook)setSharedHook(k,v);state.set(k,v);},home:()=>'/home/test',appHome:()=>rolesStorageOn?path.join(temp,'app'):root,
 checking:()=>!rolesStorageOn,
 readTextFile:async p=>{if(rolesReadHook)await rolesReadHook(p);return rolesDisk.has(p)?rolesDisk.get(p):null;},
 writeTextFile:async(p,text,expected)=>{
   if(rolesWriteHook)await rolesWriteHook(p,text,expected);
   calls.push({write:p,text,expected});
   if(rolesFailWrite)throw Error('CAS write failed');
   const cur=rolesDisk.has(p)?rolesDisk.get(p):null;
   if(cur!==expected)throw Error('CAS conflict');
   rolesDisk.set(p,text);return null;
 },
 settings:()=>settingsNow(),window:()=>windowNow(),theme,
 layout:()=>{if(hostCallHook)hostCallHook('layout');return layoutNow();},setAgentOrder:x=>order=x,
 run:(name,args)=>calls.push({name,args}),notify:n=>calls.push({notify:n}),playSound:x=>calls.push({sound:x}),openOverlay:p=>calls.push({overlay:p}),closeOverlay:id=>calls.push({close:id}),
 knownAgents:async({on})=>{agentHosts.push(on);return knownAgentsFixture?knownAgentsFixture(on):[{key:'codex',name:'Codex',run:['codex'],installed:true}];},pickFolder:()=>picker(),keys:()=>[],
 hc:args=>host.exec('hc',args),watchFolder:()=>Object.assign(new Promise(()=>{}),{cancel(){}}),
 exec:async(cmd,args,opts)=>{
   if(execFixture)return execFixture(cmd,args,opts);
   if(cmd==='hc'&&args[0]==='get'){
     const found=ts.find(t=>t.address===args[1]);
     if(!found)return {code:1,stdout:'',stderr:'not found'};
     return {code:0,stdout:JSON.stringify({address:found.address,state:found.state??'live',created_ms:found.created_ms??1000,cwd:found.cwd,argv:found.argv??[],labels:found.labels??{}}),stderr:''};
   }
   if(cmd==='pwd'&&opts?.cwd==='/home/test'&&!opts?.on)return {code:0,stdout:'/home/test\n',stderr:''};
   if(cmd==='test')return {code:0,stdout:'',stderr:''};
   if(['py','python','python3'].includes(cmd)){const r=spawnSync(cmd,args,{encoding:'utf8'});return {code:r.status??1,stdout:r.stdout??'',stderr:r.stderr??String(r.error??'')};}
   if(opts?.cwd?.startsWith(temp)) {const r=spawnSync(cmd,args,{cwd:opts.cwd,encoding:'utf8'});return {code:r.status??1,stdout:r.stdout??'',stderr:r.stderr??String(r.error??'')};}
   return {code:1,stdout:'',stderr:'unavailable'};
 }
};
const ctx=vm.createContext({console,Date,JSON,Object,String,Number,Set,Map,Error,Boolean,Math,TextEncoder,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}});
const cache=new Map();
function synth(name,exports){const m=new vm.SyntheticModule(Object.keys(exports),function(){for(const[k,v]of Object.entries(exports))this.setExport(k,v)},{context:ctx,identifier:name});cache.set(name,m);}
synth('herdr',host);
synth('gpui-kit',{View:class {},div:()=>element(),svg:p=>element('svg').path(p),image:p=>element('image').path(p)});
synth('gpui-base',{v_flex:()=>element('v'),h_flex:()=>element('h'),Popup:{new:(id,trigger)=>{const el=element('popup').id(id);if(trigger)el.child(trigger);return el;}},ScrollHandle:{new:()=>({scroll_to_item(){}})},InputState:{new:({value})=>{if(rendering)throw Error('InputState.new(...) cannot run during render; create state in init() or in an event handler and keep it on the view');return {text:value,events:{},value(){return this.text;},set_value(v){this.text=v;},on(name,fn){this.events[name]=fn;},focus(){}};}},Input:{new:()=>element('input')}});
const loading=new Map();
async function load(name){if(cache.has(name))return cache.get(name);if(loading.has(name))return loading.get(name);const p=(async()=>{const m=new vm.SourceTextModule(fs.readFileSync(name,'utf8'),{context:ctx,identifier:name});await m.link((s,ref)=>load(s.startsWith('.')?path.resolve(path.dirname(ref.identifier),s):s));cache.set(name,m);return m;})();loading.set(name,p);return p;}
const model=await load(path.join(root,'mods/prodsovet/project-model.js'));await model.evaluate();
const {inspectCheckout,projectGroups,pathKey}=model.namespace;
const mod=await load(path.join(root,'mods/prodsovet/agents.js'));await mod.evaluate();
const menu=await load(path.join(root,'mods/prodsovet/file-new-menu.js'));await menu.evaluate();
const tabsModule=await load(path.join(root,'mods/prodsovet/file-tabs.js'));await tabsModule.evaluate();
const openerModule=await load(path.join(root,'mods/prodsovet/open-project.js'));await openerModule.evaluate();
const OpenProjectView=openerModule.namespace.default;
const openProjectRender=OpenProjectView.prototype.render;
OpenProjectView.prototype.render=function(...args){rendering=true;try{return openProjectRender.apply(this,args);}finally{rendering=false;}};
const subMenuModule=await load(path.join(root,'mods/prodsovet/sub-menu.js'));await subMenuModule.evaluate();
const projectMenuModule=await load(path.join(root,'mods/prodsovet/project-menu.js'));await projectMenuModule.evaluate();
const tabMenuModule=await load(path.join(root,'mods/prodsovet/file-tab-menu.js'));await tabMenuModule.evaluate();
const renameModule=await load(path.join(root,'mods/prodsovet/session-rename.js'));await renameModule.evaluate();
const contextModule=await load(path.join(root,'mods/prodsovet/project-context.js'));await contextModule.evaluate();
const archiveModule=await load(path.join(root,'mods/prodsovet/archive.js'));await archiveModule.evaluate();
const spacesModule=await load(path.join(root,'mods/prodsovet/spaces.js'));await spacesModule.evaluate();
const creaturesModule=await load(path.join(root,'mods/prodsovet/creatures.js'));await creaturesModule.evaluate();
const agencyModule=await load(path.join(root,'mods/prodsovet/agency.js'));await agencyModule.evaluate();
const projectUiModule=await load(path.join(root,'mods/prodsovet/project-ui.js'));await projectUiModule.evaluate();
const pickerModule=await load(path.join(root,'mods/prodsovet/picker.js'));await pickerModule.evaluate();
const allViewTasks=[];
const spawnWithCancel=(fn,opts,viewTasks=null)=>{
 let done=false,cancelled=false,resolveFlush;
 const flushHandle=new Promise(r=>{resolveFlush=r;});
 const task={cancel(){cancelled=true;done=true;resolveFlush();},is_done:()=>done};
 allViewTasks.push(task);
 if(opts?.owner!==null&&viewTasks)viewTasks.push(task);
 Promise.resolve(fn(makeAsyncCx(viewTasks))).then(r=>cancelled?new Promise(()=>{}):r).finally(()=>{done=true;resolveFlush();});
 pending.push(flushHandle);
 return {cancel:task.cancel,is_done:task.is_done};
};
const makeAsyncCx=(viewTasks=null)=>({notify(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn,opts)=>spawnWithCancel(fn,opts,viewTasks)});
const makeViewCx=()=>{
 const viewTasks=[];
 let closed=false;
 return {
   notify(){if(closed)throw Error('View closed');},
   stop_propagation(){},
   timer:{every(){},after(){}},
   focus_handle:()=>({focus(){}}),
   spawn:(fn,opts)=>spawnWithCancel(fn,opts,viewTasks),
   closeView({forceCancelAll=false}={}){closed=true;for(const t of forceCancelAll?allViewTasks:viewTasks)t.cancel();},
   get viewTasks(){return viewTasks;},
 };
};
const cx={notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn,opts)=>spawnWithCancel(fn,opts,null)};
function findPath(node,id){
 if(!node||typeof node!=='object')return null;
 if(node.attrs?.id===id)return [node];
 for(const ch of node._children??[]){const p=findPath(ch,id);if(p)return [node,...p];}
 return null;
}
function dispatch(tree,id,eventName,arg={}){
 const chain=findPath(tree,id);
 assert.ok(chain,'target not found: '+id);
 let stopped=false,stops=0;
 for(let i=chain.length-1;i>=0&&!stopped;i--){
   const fn=chain[i].events?.[eventName];
   if(!fn)continue;
   const evCx={...cx,stop_propagation(){stopped=true;stops++;}};
   fn(arg,evCx);
 }
 return {stopped,stops};
}
async function flush(){while(pending.length)await Promise.all(pending.splice(0));}
const nodes=n=>typeof n==='object'&&n?[n,...n._children.flatMap(nodes)]:[];
const byId=(tree,id)=>nodes(tree).find(n=>n.attrs.id===id);
const text=n=>typeof n==='string'||typeof n==='number'?String(n):n?._children?.map(text).join(' ')??'';
const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
let n=0;
async function test(name,fn){await fn();console.log(`ok ${++n} - ${name}`);}
try {
 const repo=path.join(temp,'project'),wt=path.join(temp,'feature');fs.mkdirSync(repo);
 git(repo,'init','-q');git(repo,'-c','user.name=Test','-c','user.email=test@example.test','commit','--allow-empty','-qm','initial');
 git(repo,'worktree','add','-qb','feature/dashboard',wt);
 const main=await inspectCheckout(host.exec,repo,null),linked=await inspectCheckout(host.exec,wt,null);
 await test('real Git links checkout to its main repository, not its folder name',()=>{
   assert.equal(main.repo,linked.repo);assert.equal(main.linked,false);assert.equal(linked.linked,true);assert.equal(linked.branch,undefined);
 });
 await test('unavailable checkout keeps its last verified identity',async()=>{
   const fail=async()=>{throw Error('offline');};const result=await inspectCheckout(fail,wt,null,linked);
   assert.equal(result.repo,main.repo);assert.equal(result.unavailable,true);
 });
 const entry=(id,cwd,meta,machine=null)=>({space:{id,machine,tabs:[]},cwd,meta,label:id,members:[]});
 await test('Windows drive and UNC aliases share project and checkout identities',async()=>{
   for(const [first,second] of [['C:/Work/Project','c:\\work\\project'],['//Server/Share/Project','\\\\server\\share\\project']]) {
     const inspect=async(folder,common)=>inspectCheckout(async(_cmd,args)=>({code:0,stdout:args.includes('--show-toplevel')?folder:args.includes('--git-common-dir')?common:'main'}),folder,null);
     const a=await inspect(first,second+'/.git'),b=await inspect(second,first+'/.git');
     assert.equal(a.linked,false);assert.equal(b.linked,false);
     const groups=projectGroups([entry('a',first,a),entry('b',second,b)]);
     assert.equal(groups.length,1);assert.equal(groups[0].checkouts.length,1);assert.equal(groups[0].checkouts[0].spaces.length,2);
     assert.equal(pathKey(null,first+'/'),pathKey(null,second));
     assert.notEqual(pathKey(null,first),pathKey('server',second));
   }
   assert.notEqual(pathKey(null,'/Work/Project'),pathKey(null,'/work/project'));
 });
 await test('opening a Windows path alias reuses its existing Space and tabs',async()=>{
   const savedSpaces=sp,savedState=new Map(state),savedProps=pr;
   const existing='C:\\Work\\Project',typed='c:/work/project';
   sp=[{id:'win',active:true,folder:existing,machine:null,tabs:[{id:'win-tab',active:true}]},
       {id:'alias',folder:typed,machine:null,tabs:[{id:'alias-tab'}]}];
   state.set('files.workspace-roots',{win:existing,alias:typed});
   execFixture=(cmd,args,opts)=>{
     if(['py','python','python3'].includes(cmd)) return {code:0,stdout:args.includes('-c')?'3':JSON.stringify({path:typed})};
     if(cmd==='pwd')return {code:0,stdout:typed};
     if(cmd==='git')return {code:0,stdout:args.includes('--show-toplevel')?opts.cwd:args.includes('--git-common-dir')?opts.cwd+'/.git':'main'};
     throw Error('Unexpected command: '+cmd);
   };
   try {
     assert.deepEqual(plain(contextModule.namespace.checkoutContext().tabs.map(t=>t.id)),['win-tab','alias-tab']);
     pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
     dialog.path=typed;calls.length=0;dialog.submit(cx);await flush();
     assert.ok(!dialog.error,dialog.error);assert.ok(!calls.some(c=>c.name==='space.new'));
     assert.equal(calls.find(c=>c.name==='space.select')?.args.id,'win');
   } finally {execFixture=null;sp=savedSpaces;pr=savedProps;state.clear();for(const [k,v] of savedState)state.set(k,v);calls.length=0;}
 });
 await test('worktree stays in its repository group after the main space closes',()=>{
   const groups=projectGroups([entry('wt',wt,linked)]);assert.equal(groups[0].name,'project');assert.equal(groups[0].checkouts[0].meta.linked,true);
 });
 await test('same paths on another machine and equal repo names do not merge',()=>{
   const groups=projectGroups([entry('main',repo,main),entry('wt',wt,linked),entry('remote',repo,main,'server'),entry('clone','/other/project',{...main,repo:'/other/project/.git',main:'/other/project',root:'/other/project'})]);assert.equal(groups.length,3);
 });
 await test('duplicate spaces share one checkout and pins stay inside it',()=>{
   const a=entry('main',repo,main),b=entry('second',repo,main),c=entry('wt',wt,linked);
   a.members=[{address:'a'}];b.members=[{address:'b',pinned:true}];c.members=[{address:'c',pinned:true}];
   const g=projectGroups([c,a,b])[0];assert.equal(g.checkouts.length,2);assert.deepEqual(plain(g.checkouts[0].members.map(a=>a.address)),['b','a']);
 });
 sp=[{id:'main',name:'~',machine:null,folder:'/home/test',active:true,tabs:[{id:'shell',name:'1'},{id:'agent',name:'2'},{id:'doc',name:'notes.md'}]},
     {id:'wt',name:'feature',machine:null,folder:wt,tabs:[{id:'feature',name:'1'},{id:'child',name:'2'}]}];
 ps=[{pane:'p0',tab:'shell',terminal:'shell',cwd:'/home/test',program:{shell:true,name:'zsh',key:'zsh'}},
     {pane:'p1',tab:'agent',terminal:'a1',cwd:repo,program:{agent:true,name:'Codex',key:'codex'},title:'Task'},
     {pane:'p2',tab:'feature',terminal:'a2',cwd:wt,branch:'feature/dashboard',program:{agent:true,name:'Codex',key:'codex'}},
     {pane:'p3',tab:'child',terminal:'a3',cwd:wt,branch:'feature/dashboard',program:{agent:true,name:'Claude',key:'claude-code'}},
     {pane:'pd',tab:'doc',mod:'file-tab'}];
 ts=ps.filter(p=>p.terminal).map(p=>({address:p.terminal,state:'live',program:p.program,parent:p.terminal==='a3'?'a2':null}));
 ag=ps.filter(p=>p.program?.agent).map(p=>({...p,address:p.terminal,space:p.tab==='agent'?'main':'wt',space_name:'~',status:p.terminal==='a3'?'blocked':'idle',pinned:false}));
 state.set('files.workspace-roots',{main:repo,wt});state.set('projects.checkouts.v1',{[pathKey(null,repo)]:main,[pathKey(null,wt)]:linked});
 const owner=new mod.namespace.Agents();owner.init({},cx);await flush();
 let tree=owner.render(cx);await flush();
 const pid=`project-${pathKey(null,main.repo)}`,cid=`checkout-${pathKey(null,linked.root)}`;
 await test('unified view groups with stable roots even when first terminal is at home',()=>{
   assert.ok(byId(tree,pid));assert.ok(byId(tree,cid));assert.ok(!text(tree).includes('МАСТЕРСКАЯ'));assert.ok(text(tree).includes('ПРОЕКТЫ'));
   assert.ok(!byId(tree,'ag-shell'));assert.ok(!byId(tree,'project-tab-doc'));assert.ok(byId(tree,'ag-a1'));
 });
 await test('adopted sub-agent appears exactly once beneath its parent and navigation includes it',()=>{
   assert.equal(nodes(tree).filter(n=>n.attrs.id==='sub-a3').length,1);assert.equal(nodes(tree).filter(n=>n.attrs.id==='ag-a3').length,0);
   assert.deepEqual(plain(order),['a1','a2','a3']);
 });
 await test('an idle or finished sub-agent has no status marker beside its name',()=>{
   const child=ag.find(a=>a.address==='a3'),saved=child.status;
   try {
     for(const status of ['idle','done']){
       child.status=status;
       const row=byId(owner.render(cx),'sub-a3');
       assert.equal(text(row._children.at(-1)),'Claude');
     }
     child.status='blocked';
     assert.match(text(byId(owner.render(cx),'sub-a3')),/Ждёт тебя/);
   } finally {child.status=saved;tree=owner.render(cx);}
 });
 await test('a Google worker keeps the same green spinner in the tree, a detached tab and a split tab',()=>{
   const saved=[sp,ps,ts,ag];
   const spinner=row=>nodes(row).find(n=>n.attrs.spin===900);
   const check=row=>{
     const icon=spinner(row);
     assert.equal(icon?.attrs.path,'mods/workspace-chrome/spinner.svg');
     assert.equal(icon.attrs.text_color,'#82d49b');
   };
   try {
     sp=plain(sp);ps=plain(ps);ts=plain(ts);ag=plain(ag);
     sp[0].active=false;sp[1].active=true;
     sp[1].tabs.forEach(tab=>tab.status='working');
     ts.find(t=>t.address==='a2').program={key:'agy',agent:true};
     ts.push({address:'worker',state:'live',parent:'a2',program:{key:'shell'}});
     ts.find(t=>t.address==='a3').parent='worker';
     const child=ag.find(a=>a.address==='a3');child.status='working';
     const pane=ps.find(p=>p.terminal==='a3');pane.status='working';
     check(byId(owner.render(cx),'sub-a3'));
     const tabs=new tabsModule.namespace.default();tabs.init();
     check(byId(tabs.render(),'tab-child'));
     // A Codex pane is first in the split, but only the Google worker is busy.
     ps.unshift({...ps.find(p=>p.terminal==='a1'),tab:'child',status:'idle'});
     check(byId(tabs.render(),'tab-child'));
     ts.find(t=>t.address==='a3').parent=null;
     const plainSpinner=spinner(byId(tabs.render(),'tab-child'));
     assert.equal(plainSpinner.attrs.path,'mods/workspace-chrome/spinner.svg');
     assert.notEqual(plainSpinner.attrs.text_color,'#82d49b');
   } finally {
     [sp,ps,ts,ag]=saved;tree=owner.render(cx);
   }
 });
 await test('a bare core terminal id in title falls back to the program name instead of showing t119',()=>{
   const saved=[sp,ps,ts,ag];
   try {
     sp=plain(sp);ps=plain(ps);ts=plain(ts);ag=plain(ag);
     const agy={agent:true,name:'Antigravity',key:'antigravity'};
     sp[1].tabs=[{id:'feature',name:'1',named:false},{id:'extra',name:'2',named:false}];
     ps=ps.filter(p=>p.tab!=='feature'&&p.tab!=='child');
     ps.push({pane:'p2',tab:'feature',terminal:'t119',cwd:wt,program:agy,title:'t119'});
     ts=ts.filter(t=>t.address!=='a2'&&t.address!=='a3');
     ts.push({address:'t119',state:'live',program:agy,parent:null});
     ag=ag.filter(a=>a.address!=='a2'&&a.address!=='a3');
     ag.push({address:'t119',pane:'p2',tab:'feature',space:'wt',space_name:'feature',status:'idle',program:agy,title:'t119',pinned:false});
     let row=byId(owner.render(cx),'ag-t119');
     assert.ok(text(row).includes('Antigravity'));assert.ok(!text(row).includes('t119'));
     // Two unnamed tabs in one space show program + number, never bare digits or terminal ids.
     ps.push({pane:'p4',tab:'extra',terminal:'t120',cwd:wt,program:agy,title:'t120'});
     ts.push({address:'t120',state:'live',program:agy,parent:null});
     ag.push({address:'t120',pane:'p4',tab:'extra',space:'wt',space_name:'feature',status:'idle',program:agy,title:'t120',pinned:false});
     const r1=byId(owner.render(cx),'ag-t119'),r2=byId(owner.render(cx),'ag-t120');
     assert.ok(text(r1).includes('Antigravity 1'));assert.ok(text(r2).includes('Antigravity 2'));
     // Once the agent sets a real OSC title, the card shows it.
     ps.find(p=>p.terminal==='t119').title='Фикс заголовков';
     ag.find(a=>a.address==='t119').title='Фикс заголовков';
     assert.ok(text(byId(owner.render(cx),'ag-t119')).includes('Фикс заголовков'));
   } finally {
     [sp,ps,ts,ag]=saved;tree=owner.render(cx);
   }
 });
 await test('new Antigravity sessions pick up their own assigned title in both the sidebar and tab',()=>{
   const saved=[sp,ps,ts,ag];
   const key='prodsovet.antigravityTitles';
   try {
     sp=plain(sp);ps=plain(ps);ts=plain(ts);ag=plain(ag);
     const terminal=ts.find(t=>t.address==='a1'), pane=ps.find(p=>p.terminal==='a1'), agent=ag.find(a=>a.address==='a1');
     const tab=sp[0].tabs.find(t=>t.id===pane.tab);
     terminal.foreground={pid:123};
     terminal.program=pane.program=agent.program={agent:true,key:'antigravity',name:'Antigravity'};
     pane.title=agent.title='Antigravity';
     const tabs=new tabsModule.namespace.default();tabs.init();
     const check=name=>{
       assert.ok(text(byId(owner.render(cx),'ag-a1')).includes(name));
       assert.ok(text(byId(tabs.render(),'tab-agent')).includes(name));
     };
     check('Antigravity');
     state.set(key,{123:'Обновить ссылку',456:'Другой диалог'});
     check('Обновить ссылку');
     tab.named=true;tab.name='Мой диалог';check('Мой диалог');
     tab.named=false;tab.name='2';
     terminal.foreground.pid=789;check('Antigravity');
     pane.title=agent.title='Заголовок из терминала';check('Заголовок из терминала');
   } finally {
     state.delete(key);[sp,ps,ts,ag]=saved;tree=owner.render(cx);
   }
 });
 await test('a finished Antigravity mascot loops continuously on the sprite clock',()=>{
   const agent=ag.find(a=>a.address==='a1');
   const {program,status}=agent;
   const savedTick=owner.tick;
   const frame=()=>{
     const row=byId(owner.render(cx),'ag-a1');
     const sprite=nodes(row).find(n=>n.attrs.path?.endsWith('antigravity-done.png'));
     return Math.abs(sprite.attrs.left)/44;
   };
   try {
     agent.program={...program,key:'agy'};
     agent.status='done';
     const f0=frame();
     owner.tick=savedTick+1;assert.equal(frame(),(f0+1)%16);
     owner.tick=savedTick+15;assert.equal(frame(),(f0+15)%16);
     owner.tick=savedTick+16;assert.equal(frame(),f0);
   } finally {
     owner.tick=savedTick;Object.assign(agent,{program,status});tree=owner.render(cx);
   }
 });
 await test('a finished Codex mascot loops continuously on the sprite clock',()=>{
   const agent=ag.find(a=>a.address==='a1');
   const {program,status}=agent;
   const savedTick=owner.tick;
   const frame=()=>{
     const row=byId(owner.render(cx),'ag-a1');
     const sprite=nodes(row).find(n=>n.attrs.path?.endsWith('codex-done.png'));
     return Math.abs(sprite.attrs.left)/44;
   };
   try {
     agent.program={...program,key:'codex'};
     agent.status='done';
     const f0=frame();
     owner.tick=savedTick+1;assert.equal(frame(),(f0+1)%16);
     owner.tick=savedTick+15;assert.equal(frame(),(f0+15)%16);
     owner.tick=savedTick+16;assert.equal(frame(),f0);
   } finally {
     owner.tick=savedTick;Object.assign(agent,{program,status});tree=owner.render(cx);
   }
 });
 await test('a sub-agent row offers detach, send back and a guarded stop',()=>{
   calls.length=0;byId(tree,'sub-a3').events.on_mouse_down({},cx);
   assert.equal(calls[0].overlay.props.role,'sub-menu');assert.equal(calls[0].overlay.props.terminal,'a3');
   byId(tree,'sub-a3').events.on_hover(true,cx);tree=owner.render(cx);
   assert.ok(!byId(tree,'sub-park-a3'));assert.ok(!byId(tree,'sub-detach-a3'));
   calls.length=0;byId(tree,'sub-a3').events.on_click();assert.deepEqual(plain(calls),[{name:'pane.focus',args:{terminal:'a3'}}]);
   calls.length=0;byId(tree,'sub-more-a3').events.on_click({},cx);
   pr={...calls[0].overlay.props,overlay:'o1'};
   const keptMenu=new subMenuModule.namespace.default();keptMenu.init({},cx);
   assert.ok(!byId(keptMenu.render(),'sub-menu-show'));
   calls.length=0;byId(keptMenu.render(),'sub-menu-park').events.on_click({},cx);
   assert.deepEqual(plain(calls),[{close:'o1'},{name:'terminal.park',args:{terminal:'a3'}}]);
   pr={role:'projects'};
   const savedPanes=ps,savedAgents=ag;ps=ps.filter(p=>p.terminal!=='a3');ag=ag.filter(a=>a.address!=='a3');
   tree=owner.render(cx);assert.ok(!byId(tree,'sub-detach-a3'));calls.length=0;
   byId(tree,'sub-a3').events.on_click();assert.deepEqual(plain(calls),[{name:'terminal.peek',args:{terminal:'a3'}}]);calls.length=0;
   byId(tree,'sub-more-a3').events.on_click({},cx);
   pr={...calls[0].overlay.props,overlay:'o1'};
   const more=new subMenuModule.namespace.default();more.init({},cx);
   assert.ok(!byId(more.render(),'sub-menu-peek'));
   for(const place of ['tab','right','down']){
     calls.length=0;byId(more.render(),'sub-menu-'+place).events.on_click({},cx);
     assert.deepEqual(plain(calls),[{close:'o1'},{name:'pane.focus',args:{pane:'p2'}},{name:'terminal.keep',args:{terminal:'a3',place}}]);
   }
   ps=savedPanes;ag=savedAgents;
   pr={role:'sub-menu',terminal:'a3',overlay:'o1'};const m=new subMenuModule.namespace.default();m.init({},cx);
   calls.length=0;byId(m.render(),'sub-menu-kill').events.on_click({},cx);assert.equal(calls.length,0);assert.ok(m.arming);
   byId(m.render(),'sub-menu-kill').events.on_click({},cx);assert.deepEqual(plain(calls),[{close:'o1'},{name:'terminal.kill',args:{terminal:'a3'}}]);
   pr={role:'projects'};byId(tree,'sub-a3')?.events.on_hover(false,cx);owner.hoveredSub=null;tree=owner.render(cx);
 });
 await test('a finished turn with background shells is done and announced once, then idle once seen',async()=>{
   const agency=await load(path.join(root,'mods/prodsovet/agency.js'));const {watchBackground}=agency.namespace;
   const a1=ag.find(a=>a.address==='a1'),t1=ts.find(t=>t.address==='a1'),was=a1.status;
   // A real turn keeps working.
   a1.status='working';t1.turn=3;t1.report={app:'claude-code',state:'working',msg:'Running npm test'};
   calls.length=0;watchBackground();owner.render(cx);assert.equal(owner.listed.get('a1'),'working');assert.equal(calls.length,0);
   // The turn ends with shells left while the person looks elsewhere (focused agent is a1 in this harness, so blur it).
   const saved=focusNow;focusNow=()=>({space:'main',agent:'a2',terminal:'a2'});
   t1.report={app:'claude-code',state:'working',msg:'2 shells still running'};
   watchBackground();watchBackground();owner.render(cx);assert.equal(owner.listed.get('a1'),'done');
   assert.equal(calls.filter(c=>c.notify).length,1);assert.equal(calls.filter(c=>c.sound==='done').length,1);
   assert.deepEqual(plain(calls.find(c=>c.notify).notify.action),{name:'agent.focus',args:{terminal:'a1'}});
   // Looking at it settles it; a message count change in the same turn stays quiet.
   focusNow=()=>({space:'main',agent:'a1',terminal:'a1'});watchBackground();owner.render(cx);assert.equal(owner.listed.get('a1'),'idle');
   t1.report.msg='1 shell still running';calls.length=0;watchBackground();assert.equal(calls.length,0);
   focusNow=saved;a1.status=was;delete t1.report;delete t1.turn;state.delete('prodsovet.backgroundTurns.v1');tree=owner.render(cx);
 });
 await test('checkout fold is persistent and keeps project and other sessions visible',()=>{
   byId(tree,`${cid}-fold`).events.on_click({},cx);tree=owner.render(cx);
   assert.ok(!byId(tree,'ag-a2'));assert.ok(byId(tree,'ag-a1'));assert.ok(state.get('projects.folded.v1').includes(cid));
   byId(tree,`${cid}-fold`).events.on_click({},cx);tree=owner.render(cx);
 });
 await test('session and project clicks address the correct existing pane and space',()=>{
   calls.length=0;byId(tree,'ag-a2').events.on_click();byId(tree,pid).events.on_click();
   assert.deepEqual(plain(calls),[{name:'pane.focus',args:{pane:'p2'}},{name:'space.select',args:{id:'main'}}]);
 });
 await test('plus targets the clicked checkout without changing active space',async()=>{
   calls.length=0;byId(tree,`${cid}-add`).events.on_click({},cx);assert.equal(calls[0].overlay.props.space,'wt');
   pr=calls[0].overlay.props;const m=new menu.namespace.default();m.init({},cx);await flush();const mt=m.render();
   byId(mt,'worktree').events.on_click();assert.equal(calls.at(-1).overlay.props.folder,wt);
   calls.length=0;byId(mt,'codex').events.on_click();assert.equal(calls.at(-1).args.space,'wt');assert.equal(calls.at(-1).args.folder,wt);pr={role:'projects'};
 });
 await test('cross-checkout adopted child remains under its own worktree',()=>{
   ts.find(t=>t.address==='a2').parent='a1';tree=owner.render(cx);assert.ok(byId(tree,'ag-a2'));assert.ok(!byId(tree,'sub-a2'));ts.find(t=>t.address==='a2').parent=null;
 });
 await test('a detached worker in another space can return from its card or tab menu',()=>{
   const worker=ts.find(t=>t.address==='a2');worker.parent='a1';
   try {
     calls.length=0;byId(owner.render(cx),'ag-a2').events.on_mouse_down_right({},cx);
     pr={...calls[0].overlay.props,overlay:'menu'};
     const menu=new subMenuModule.namespace.default();menu.init({},cx);
     const park=byId(menu.render(),'sub-menu-park');assert.match(text(park),/Codex a1/);
     calls.length=0;park.events.on_click({},cx);
     assert.deepEqual(plain(calls),[{close:'menu'},{name:'terminal.park',args:{terminal:'a2'}}]);
     pr={role:'tab-menu',target:{id:'feature',space:'wt'},overlay:'menu'};
     const tabMenu=new tabMenuModule.namespace.default();tabMenu.init({},cx);
     calls.length=0;byId(tabMenu.render(),'item-park-a2').events.on_click({},cx);
     assert.deepEqual(plain(calls),[{close:'menu'},{name:'terminal.park',args:{terminal:'a2'}}]);
     worker.parent='missing';assert.ok(!byId(tabMenu.render(),'item-park-a2'));
   } finally {worker.parent=null;pr={role:'projects'};tree=owner.render(cx);}
 });
 await test('pinning an adopted sub-agent never duplicates it in the project tree',()=>{
   ag.find(a=>a.address==='a3').pinned=true;tree=owner.render(cx);
   assert.equal(nodes(tree).filter(n=>n.attrs.id==='sub-a3').length,1);assert.ok(!byId(tree,'ag-a3'));
   ag.find(a=>a.address==='a3').pinned=false;
 });
 await test('newly opened worktree is discovered and persisted without a layout reload',async()=>{
   const second=path.join(temp,'another');git(repo,'worktree','add','-qb','second',second);
   sp.push({id:'new',name:'second',machine:null,folder:second,tabs:[]});
   owner.render(cx);await flush();tree=owner.render(cx);
   const metadata=state.get('projects.checkouts.v1')[pathKey(null,second)];
   assert.equal(metadata.repo,main.repo);assert.ok(byId(tree,`checkout-${pathKey(null,metadata.root)}`));
   sp.pop();
 });
 await test('legacy missing managed checkout is grouped once and retains provenance',async()=>{
   const missing='/home/test/.herdr/worktrees/project/old';
   sp.push({id:'old',name:'old',machine:null,folder:missing,tabs:[]});
   owner.projects.cache[pathKey(null,missing)]={cwd:missing,on:null,unavailable:true,retryAt:Date.now()+60000};
   tree=owner.render(cx);assert.ok(byId(tree,`checkout-${pathKey(null,missing)}`));
   assert.ok(text(tree).includes('Папка недоступна'));
   await flush();
   assert.equal(state.get('projects.checkouts.v1')[pathKey(null,missing)].inferred,true);
   sp.pop();
 });
 await test('narrow sidebar retains navigation for projects without agents',()=>{
   width=76;tree=owner.render(cx);assert.ok(byId(tree,pid));assert.ok(!byId(tree,'ag-shell'));width=341;
 });
 await test('one global project action opens a chooser, machine headers have no duplicate plus',()=>{
   tree=owner.render(cx);calls.length=0;
   byId(tree,'project-new').events.on_click({},cx);
   assert.equal(calls.at(-1).overlay.props.role,'open-project');
   assert.equal(nodes(tree).filter(n=>String(n.attrs.id).startsWith('projects-machine-add-')).length,0);
 });
 await test('project session menu cannot create an unrelated blank project',async()=>{
   pr={role:'new-menu',space:'main'};const m=new menu.namespace.default();m.init({},cx);await flush();
   const mt=m.render();assert.ok(!byId(mt,'space'));assert.ok(byId(mt,'terminal'));assert.ok(text(mt).includes(repo));pr={role:'projects'};
 });
 await test('duplicate native Spaces expose all checkout tabs, with exactly one active tab',()=>{
   sp[0].tabs.find(t=>t.id==='agent').active=true;
   sp.push({id:'duplicate',name:'project',folder:repo,machine:null,tabs:[{id:'extra-shell',name:'1',active:true}]});
   const context=contextModule.namespace.checkoutContext();
   assert.deepEqual(plain(context.tabs.map(t=>t.id)),['shell','agent','doc','extra-shell']);
   assert.equal(context.tabs.filter(t=>t.active).length,1);assert.ok(!context.tabs.some(t=>t.id==='feature'));
   const tabs=new tabsModule.namespace.default();tabs.init();const bar=tabs.render();
   assert.ok(byId(bar,'tab-extra-shell'));assert.ok(byId(bar,'tab-shell'));assert.ok(byId(bar,'tab-doc'));
   calls.length=0;byId(bar,'tab-extra-shell').events.on_mouse_up();
   assert.deepEqual(plain(calls),[{name:'space.select',args:{id:'duplicate'}},{name:'tab.select',args:{id:'extra-shell'}}]);
   calls.length=0;contextModule.namespace.nextProjectTab(1);assert.equal(calls.at(-1).args.id,'doc');
   sp[0].active=false;sp.at(-1).active=true;calls.length=0;contextModule.namespace.nextProjectTab(1);
   assert.deepEqual(plain(calls),[{name:'space.select',args:{id:'main'}},{name:'tab.select',args:{id:'shell'}}]);
   sp[0].active=true;sp.pop();
 });
 await test('opening an already open project switches to it without creating a Space or terminal',async()=>{
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   dialog.path=repo;calls.length=0;dialog.submit(cx);await flush();
   assert.equal(calls.filter(c=>c.name==='space.new').length,0);assert.equal(calls.find(c=>c.name==='space.select').args.id,'main');
   dialog.render();pr={role:'projects'};
 });
 await test('a subfolder of an open repository gets its own tab, which never stands in for the root',async()=>{
   const savedSpaces=sp,savedState=new Map(state),sub=path.join(repo,'notes');fs.mkdirSync(sub);
   try {
     pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
     const open=async folder=>{dialog.path=folder;calls.length=0;dialog.submit(cx);await flush();assert.ok(!dialog.error,dialog.error);return plain(calls.find(c=>c.name==='space.new'||c.name==='space.select'));};
     const created=await open(sub);
     assert.equal(created.name,'space.new');assert.equal(created.args.name,'notes');assert.equal(created.args.folder,fs.realpathSync(sub));
     const tab={id:'sub',name:'notes',named:true,folder:fs.realpathSync(sub),machine:null,tabs:[]};
     sp=[...savedSpaces,tab];assert.deepEqual(await open(sub),{name:'space.select',args:{id:'sub'}});
     sp=[tab];const rootTab=await open(repo);
     assert.equal(rootTab.name,'space.new');assert.equal(rootTab.args.folder,fs.realpathSync(repo));
   } finally {sp=savedSpaces;state.clear();for(const [k,v] of savedState)state.set(k,v);fs.rmdirSync(sub);pr={role:'projects'};calls.length=0;}
 });
 const withSubTab=(run,{active=false,alone=false}={})=>{
   const saved=[sp,ps,ts,ag],savedState=new Map(state),sub=path.join(repo,'notes'),program={agent:true,name:'Claude Code',key:'claude-code'};
   const tab={id:'sub',name:'notes',named:true,folder:sub,machine:null,active,tabs:[{id:'sub-tab',name:'1'}]};
   const pane={pane:'ps',tab:'sub-tab',terminal:'s1',cwd:sub,program};
   sp=[tab,...(alone?[]:saved[0].map(s=>({...s,active:!active&&s.active})))];ps=[...saved[1],pane];
   ts=[...saved[2],{address:'s1',state:'live',program}];ag=[...saved[3],{...pane,address:'s1',space:'sub',status:'idle'}];
   state.set('files.workspace-roots',{...state.get('files.workspace-roots'),sub});owner.projects.cache[pathKey(null,sub)]={...main,cwd:sub};
   try {run();} finally {delete owner.projects.cache[pathKey(null,sub)];[sp,ps,ts,ag]=saved;state.clear();for(const [k,v] of savedState)state.set(k,v);tree=owner.render(cx);calls.length=0;}
 };
 await test('only the cards of a subfolder tab name that folder, on PROJECTS and SESSIONS',()=>withSubTab(()=>{
   let view=owner.render(cx);
   assert.ok(text(byId(view,'ag-s1')).includes('notes · '));assert.ok(!text(byId(view,'ag-a1')).includes('notes'));
   state.set('projects.view.v1','sessions');view=owner.render(cx);
   assert.ok(text(byId(view,'ag-s1')).includes('notes'));assert.ok(!text(byId(view,'ag-a1')).includes('notes'));
 }));
 await test('a repository group never takes its name from a subfolder tab',()=>{
   const named=entry('notes',path.join(repo,'notes'),main);Object.assign(named.space,{named:true,name:'notes'});
   assert.equal(projectGroups([named,entry('main',repo,main)])[0].name,'project');assert.equal(projectGroups([named])[0].name,'project');
 });
 await test('the group row and its plus prefer the root tab; plus stays in an active subfolder tab',()=>{
   const press=()=>{
     const view=owner.render(cx);calls.length=0;
     byId(view,pid).events.on_click();byId(view,`${pid}-add`).events.on_click({},cx);
     return [calls.find(c=>c.name==='space.select').args.id,calls.find(c=>c.overlay).overlay.props.space];
   };
   withSubTab(()=>assert.deepEqual(press(),['main','main']));
   withSubTab(()=>assert.deepEqual(press(),['main','sub']),{active:true});
   withSubTab(()=>assert.deepEqual(press(),['sub','sub']),{alone:true});
 });
 await test('new project starts the chosen agent directly with explicit folder and machine',async()=>{
   const newFolder=path.join(temp,'new project');fs.mkdirSync(newFolder);
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   dialog.path=newFolder;dialog.choice='codex';calls.length=0;dialog.submit(cx);await flush();
   const create=calls.find(c=>c.name==='space.new');assert.ok(create);assert.equal(create.args.machine,'');
   assert.equal(create.args.folder,fs.realpathSync(newFolder));assert.deepEqual(plain(create.args.argv),['codex']);
   assert.equal(create.args.tab,'Codex');pr={role:'projects'};
 });
 await test('terminal is the default, the home folder is prefilled, and Finder fills the path without opening',async()=>{
   const folder=path.join(temp,'finder-default');fs.mkdirSync(folder);
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);
   assert.equal(dialog.choice,'terminal');await flush();assert.equal(dialog.choice,'terminal');
   assert.equal(dialog.path,'/home/test');assert.equal(dialog.input.value(),'/home/test');
   const ui=dialog.render();assert.ok(byId(ui,'project-open'));
   assert.ok(text(byId(ui,'project-open')).includes('Начать проект'));
   dialog.busy=true;assert.ok(text(byId(dialog.render(),'project-open')).includes('Запускаю…'));dialog.busy=false;
   state.set('ui.lang','en');
   assert.ok(text(byId(dialog.render(),'project-open')).includes('Start project'));
   dialog.busy=true;assert.ok(text(byId(dialog.render(),'project-open')).includes('Starting…'));dialog.busy=false;
   state.set('ui.lang','ru');
   const ids=nodes(ui).map(n=>n.attrs.id);assert.ok(ids.indexOf('project-agent-terminal')<ids.indexOf('project-browse'));
   picker=async()=>folder;calls.length=0;dialog.chooseFolder(cx);await flush();
   assert.equal(dialog.path,folder);assert.equal(dialog.input.value(),folder);
   assert.ok(!dialog.closed);
   assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'||'close' in c),false);
   byId(dialog.render(),'project-open').events.on_click({},cx);await flush();
   const create=calls.find(c=>c.name==='space.new');assert.ok(create);assert.equal(create.args.argv,undefined);
   assert.equal(create.args.folder,fs.realpathSync(folder));assert.ok(calls.some(c=>'close' in c));
   picker=async()=>null;pr={role:'projects'};
 });
 await test('Finder fills the folder and keeps the chosen agent until Start project is clicked',async()=>{
   const folder=path.join(temp,'finder-agent');fs.mkdirSync(folder);
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   byId(dialog.render(),'project-agent-codex').events.on_click({},cx);
   picker=async()=>folder;calls.length=0;byId(dialog.render(),'project-browse').events.on_click({},cx);await flush();
   assert.equal(dialog.path,folder);assert.equal(dialog.input.value(),folder);
   assert.ok(!dialog.closed);
   assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'||'close' in c),false);
   byId(dialog.render(),'project-open').events.on_click({},cx);await flush();
   assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['codex']);
   assert.ok(calls.some(c=>'close' in c));picker=async()=>null;pr={role:'projects'};
 });
 await test('canceling Finder neither opens nor closes the project chooser',async()=>{
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   picker=async()=>null;calls.length=0;dialog.chooseFolder(cx);await flush();
   assert.equal(calls.length,0);assert.equal(dialog.picking,false);pr={role:'projects'};
 });
 await test('a pending Finder selection cannot launch after closing the dialog or open twice',async()=>{
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   let resolve,count=0;picker=()=>{count++;return new Promise(r=>resolve=r);};calls.length=0;
   dialog.chooseFolder(cx);dialog.chooseFolder(cx);assert.equal(count,1);dialog.close();resolve(repo);await flush();
   assert.equal(calls.length,0);picker=async()=>null;pr={role:'projects'};
 });
 await test('default terminal launch does not wait for agent discovery',async()=>{
   const folder=path.join(temp,'finder-before-discovery');fs.mkdirSync(folder);
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   dialog.loading=true;picker=async()=>folder;calls.length=0;dialog.chooseFolder(cx);await flush();
   assert.equal(dialog.path,folder);assert.equal(calls.some(c=>c.name==='space.new'||'close' in c),false);
   dialog.input.events.submit({},cx);await flush();
   assert.ok(calls.find(c=>c.name==='space.new'));assert.ok(calls.some(c=>'close' in c));picker=async()=>null;pr={role:'projects'};
 });
 await test('terminal-only first session is explicit and never inherits agent argv',async()=>{
   const folder=path.join(temp,'terminal-project');fs.mkdirSync(folder);
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
   dialog.path=folder;dialog.choice='terminal';calls.length=0;dialog.submit(cx);await flush();
   const create=calls.find(c=>c.name==='space.new');assert.ok(create);assert.equal(create.args.argv,undefined);assert.equal(create.args.tab,'Терминал');pr={role:'projects'};
 });
 await test('blank or invalid project paths never inherit the focused folder',async()=>{
   pr={role:'open-project'};const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();calls.length=0;
   dialog.path='';dialog.submit(cx);await flush();assert.ok(dialog.error);assert.ok(!calls.some(c=>c.name==='space.new'));
   dialog.path=path.join(temp,'missing');dialog.submit(cx);await flush();assert.ok(dialog.error);assert.ok(!calls.some(c=>c.name==='space.new'));pr={role:'projects'};
 });
 await test('remote selection loads remote agents, prefills the remote home and hides local folder chooser',async()=>{
   pr={role:'open-project'};machineList.push({name:'server',layout:'ready'});
   const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();dialog.path='/local/folder';
   execFixture=async(cmd,args,opts)=>cmd==='pwd'&&opts?.on==='server'&&!opts.cwd?{code:0,stdout:'/home/remote\n',stderr:''}:{code:1,stdout:'',stderr:'unavailable'};
   dialog.choice='codex';dialog.machine('server',cx);await flush();execFixture=null;assert.equal(dialog.choice,'terminal');assert.equal(dialog.path,'/home/remote');assert.equal(agentHosts.at(-1),'server');
   const remote=dialog.render();assert.ok(!byId(remote,'project-browse'));assert.ok(byId(remote,'project-open'));machineList.pop();pr={role:'projects'};
 });
 await test('PA-Advanced cards offer no pinning and old pins do not reorder a checkout',()=>{
   ag.find(a=>a.address==='a2').pinned=true;tree=owner.render(cx);
   byId(tree,'ag-a1').events.on_hover(true,cx);tree=owner.render(cx);
   assert.equal(nodes(tree).filter(n=>String(n.attrs.id).startsWith('pin-')).length,0);
   assert.ok(!nodes(tree).some(n=>n.type==='svg'&&/pin(-off)?\.svg$/.test(String(n.attrs.path))));
   assert.deepEqual(plain(order),['a1','a2','a3']);ag.find(a=>a.address==='a2').pinned=false;owner.hovered=null;
 });
 await test('Sessions tab lists every agent flat, says its project and keeps navigation in that order',()=>{
   pr={role:'projects'};tree=owner.render(cx);calls.length=0;
   byId(tree,'projects-view-sessions').events.on_click({},cx);assert.equal(state.get('projects.view.v1'),'sessions');
   tree=owner.render(cx);
   assert.ok(!byId(tree,pid));assert.ok(!byId(tree,cid));assert.ok(byId(tree,'ag-a1'));assert.ok(byId(tree,'ag-a2'));
   assert.equal(nodes(tree).filter(n=>n.attrs.id==='sub-a3').length,1);assert.ok(!byId(tree,'ag-shell'));
   assert.ok(text(byId(tree,'ag-a1')).includes('project'));assert.ok(text(byId(tree,'ag-a2')).includes('feature/dashboard'));
   assert.deepEqual(plain(order),['a2','a3','a1']);
   calls.length=0;byId(tree,'ag-a2').events.on_click();assert.deepEqual(plain(calls),[{name:'pane.focus',args:{pane:'p2'}}]);
   assert.ok(byId(tree,'project-new'));
   byId(tree,'projects-view-projects').events.on_click({},cx);assert.equal(state.get('projects.view.v1'),'projects');tree=owner.render(cx);assert.ok(byId(tree,pid));
 });
 await test('dragging a session in Sessions sets a hand order, a click does not, and urgency order can return',()=>{
   state.set('projects.view.v1','sessions');tree=owner.render(cx);assert.deepEqual(plain(order),['a2','a3','a1']);
   const press=(id)=>byId(owner.render(cx),id).events.on_mouse_down();
   press('ag-a1');byId(owner.render(cx),'ag-a1').events.on_mouse_up({},cx);assert.equal(state.get('projects.sessionsManual.v1'),undefined);
   press('ag-a1');byId(owner.render(cx),'ag-a2').events.on_mouse_move({},cx);byId(owner.render(cx),'ag-a2').events.on_mouse_up({},cx);
   assert.equal(state.get('projects.sessionsManual.v1'),true);assert.deepEqual(plain(state.get('projects.sessionOrder.v1').slice(0,2)),['a1','a2']);
   tree=owner.render(cx);assert.deepEqual(plain(order),['a1','a2','a3']);
   assert.ok(!nodes(tree).some(n=>String(n.attrs.id).startsWith('sessions-sec-')));
   byId(tree,'sessions-sort-status').events.on_click({},cx);tree=owner.render(cx);assert.deepEqual(plain(order),['a2','a3','a1']);assert.equal(state.get('projects.sessionsManual.v1'),false);
   byId(tree,'sessions-sort-manual').events.on_click({},cx);tree=owner.render(cx);assert.deepEqual(plain(order),['a1','a2','a3']);
   byId(tree,'sessions-sort-status').events.on_click({},cx);tree=owner.render(cx);
   state.set('projects.view.v1','projects');state.delete('projects.sessionOrder.v1');state.delete('projects.sessionsManual.v1');tree=owner.render(cx);
 });
 await test('Sessions by status shows Workshop sections that fold their cards',()=>{
   state.set('projects.view.v1','sessions');tree=owner.render(cx);
   const secs=nodes(tree).filter(n=>String(n.attrs.id).startsWith('sessions-sec-')).map(n=>n.attrs.id);
   assert.ok(secs.length>=2);assert.equal(new Set(secs).size,secs.length);
   const last=secs.at(-1);assert.ok(text(byId(tree,last)).length>0);
   assert.ok(byId(tree,'ag-a1'));byId(tree,last).events.on_click({},cx);tree=owner.render(cx);
   assert.ok(!byId(tree,'ag-a1'));assert.ok(byId(tree,'ag-a2'));
   byId(tree,last).events.on_click({},cx);tree=owner.render(cx);assert.ok(byId(tree,'ag-a1'));
   state.set('projects.view.v1','projects');tree=owner.render(cx);
 });
 await test('in Projects a session cannot be dragged into another checkout',()=>{
   tree=owner.render(cx);byId(tree,'ag-a1').events.on_mouse_down();byId(owner.render(cx),'ag-a2').events.on_mouse_move({},cx);byId(owner.render(cx),'ag-a2').events.on_mouse_up({},cx);
   assert.equal(state.get('projects.sessionOrder.v1'),undefined);owner.render(cx);assert.deepEqual(plain(order),['a1','a2','a3']);
 });
 await test('dragging a project header reorders projects on its machine and persists',async()=>{
   const plainDir=path.join(temp,'plain');fs.mkdirSync(plainDir);sp.push({id:'plain',name:'plain',machine:null,folder:plainDir,tabs:[]});
   owner.render(cx);await flush();tree=owner.render(cx);
   const heads=()=>nodes(owner.render(cx)).map(n=>String(n.attrs.id)).filter(id=>/^project-\[/.test(id)&&!/-(fold|add)$/.test(id));
   const [first,second]=heads();assert.ok(first&&second);
   byId(owner.render(cx),second).events.on_mouse_down();byId(owner.render(cx),first).events.on_mouse_move({},cx);byId(owner.render(cx),first).events.on_mouse_up({},cx);
   assert.deepEqual(heads().slice(0,2),[second,first]);assert.ok(state.get('projects.order.v1').length>=2);
   sp.pop();state.delete('projects.order.v1');tree=owner.render(cx);
 });
 await test('a press released on a header button is not a drag: hovering another project later moves nothing',async()=>{
   const plainDir=path.join(temp,'plain2');fs.mkdirSync(plainDir);sp.push({id:'plain2',name:'plain2',machine:null,folder:plainDir,tabs:[]});
   owner.render(cx);await flush();tree=owner.render(cx);
   const heads=()=>nodes(owner.render(cx)).map(n=>String(n.attrs.id)).filter(id=>/^project-\[/.test(id)&&!/-(fold|add)$/.test(id));
   const [first,second]=heads();
   byId(owner.render(cx),second).events.on_mouse_down();byId(owner.render(cx),`${second}-fold`).events.on_click({},cx);
   byId(owner.render(cx),first).events.on_mouse_move({},cx);byId(owner.render(cx),first).events.on_mouse_up({},cx);
   assert.deepEqual(heads().slice(0,2),[first,second]);assert.equal(state.get('projects.order.v1'),undefined);
   byId(owner.render(cx),`${second}-fold`).events.on_click({},cx);sp.pop();tree=owner.render(cx);
 });
 await test('only the window-focused session is current; hovering it never changes its look; project rows have no fill',()=>{
   ag.find(a=>a.address==='a2').focused=true;tree=owner.render(cx);
   const a1=byId(tree,'ag-a1'),a2=byId(tree,'ag-a2');
   assert.equal(a1.attrs.bg,'#7777771a');assert.equal(a1.attrs.hover,undefined);
   assert.notEqual(a2.attrs.bg,'#7777771a');assert.equal(typeof a2.attrs.hover,'function');
   assert.notEqual(byId(tree,pid).attrs.bg,'#7777771a');
   // PROJECTS lights the project rail beside the card; SESSIONS keeps the bar on the card.
   const bar=n=>n._children.find(c=>c.attrs.absolute!==undefined&&c.attrs.w!==undefined);
   assert.equal(bar(a1).attrs.left,-5);
   state.set('projects.view.v1','sessions');tree=owner.render(cx);assert.equal(bar(byId(tree,'ag-a1')).attrs.left,0);
   state.set('projects.view.v1','projects');tree=owner.render(cx);ag.find(a=>a.address==='a2').focused=false;
 });
 await test('classic workshop retains its grouping and does not list shell-only sessions',async()=>{
   pr={role:'agents'};state.set('layout','PA-Light');const old=new mod.namespace.Agents();old.init({},cx);await flush();tree=old.render(cx);
   assert.equal(old.projects,undefined);assert.ok(text(tree).includes('МАСТЕРСКАЯ'));assert.ok(!byId(tree,'project-list'));assert.ok(!byId(tree,'ag-shell'));
 });
 await test('project scans cap concurrent checkouts at two and deduplicate overlapping refreshes',async()=>{
   const tree=new (await load(path.join(root,'mods/prodsovet/projects.js'))).namespace.ProjectTree();
   const entries=Array.from({length:14},(_,i)=>({space:{},cwd:'/project/'+i}));
   tree.entries=()=>entries;
   const starts=[], releases=[];
   execFixture=async (_cmd,args,opts)=>{
     if(args.includes('--show-toplevel')){
       starts.push(opts.cwd);
       await new Promise(resolve=>releases.push(resolve));
     }
     return {code:1,stdout:'',stderr:'not a git repository'};
   };
   try {
     tree.init(cx);tree.sync(cx);assert.equal(starts.length,0);
     await new Promise(resolve=>setImmediate(resolve));assert.equal(starts.length,2);
     while(starts.length<entries.length){
       releases.shift()();await new Promise(resolve=>setImmediate(resolve));tree.sync(cx);
       assert.ok(releases.length<=2);
     }
     releases.splice(0).forEach(resolve=>resolve());await flush();
     assert.equal(new Set(starts).size,14);assert.equal(starts.length,14);
   } finally {execFixture=null;}
 });
 await test('A49: render queues new paths without exec, reuses cached identities and checks a folder once when Herdr reports a branch',async()=>{
   const saved=[sp,ps,ts,ag,pr], savedState=new Map(state);
   const originalNow=Date.now;
   const ProjectTree=(await load(path.join(root,'mods/prodsovet/projects.js'))).namespace.ProjectTree;
   const proj=new ProjectTree(), starts=[];
   const fakeOwner={tree:()=>[],status:()=>element(),folded:new Set(),since:()=>0};
   let now=originalNow(), inRender=false, isRepo=false;
   const folder='/check/new', key=pathKey(null,folder);
   try {
     Date.now=()=>now;
     sp=[];ps=[];ts=[];ag=[];pr={role:'projects'};
     state.set('projects.checkouts.v1',{});
     state.set('projects.view.v1','projects');
     execFixture=async(cmd,args,opts)=>{
       assert.equal(inRender,false,'exec must start after render');
       assert.equal(cmd,'git');
       assert.ok(!args.includes('symbolic-ref'));
       if(args.includes('--show-toplevel'))starts.push(opts.cwd);
       return isRepo
         ? {code:0,stdout:args.includes('--show-toplevel')?folder:folder+'/.git',stderr:''}
         : {code:128,stdout:'',stderr:'not a git repository'};
     };
     proj.init(cx);
     sp=[{id:'fresh',folder,name:'new',machine:null,tabs:[]}];
     state.set('files.workspace-roots',{fresh:folder});
     const render=()=>{
       inRender=true;
       try {proj.render(cx,fakeOwner,[],()=>[],false,theme(),[]);}
       finally {inRender=false;}
     };
     render();render();
     assert.equal(starts.length,0);
     await flush();
     assert.deepEqual(starts,[folder]);
     assert.equal(proj.cache[key].kind,'folder');
     now+=24*60*60000;
     render();proj.sync(cx);await flush();
     assert.equal(starts.length,1);
     // A new tree after reload trusts the persisted successful folder result.
     const reopened=new ProjectTree();
     reopened.init(cx);await flush();
     assert.equal(starts.length,1);
     isRepo=true;sp[0].branch='feature/new';
     render();render();await flush();
     assert.deepEqual(starts,[folder,folder]);
     assert.equal(proj.cache[key].kind,'git');
     now+=24*60*60000;sp[0].branch='feature/next';
     render();proj.sync(cx);await flush();
     assert.equal(starts.length,2);
     assert.equal(proj.entries()[0].branch,'feature/next');
   } finally {
     Date.now=originalNow;execFixture=null;[sp,ps,ts,ag,pr]=saved;
     state.clear();for(const [k,v] of savedState)state.set(k,v);
   }
 });
 await test('A49: unavailable checkout retries after 1, 5, 15 and 15 minutes; success clears backoff',async()=>{
   const savedState=new Map(state), originalNow=Date.now;
   const ProjectTree=(await load(path.join(root,'mods/prodsovet/projects.js'))).namespace.ProjectTree;
   let now=originalNow(), starts=0, available=false;
   const folder='/check/offline', key=pathKey('remote',folder);
   const proj=new ProjectTree();
   proj.entries=()=>[{space:{machine:'remote'},cwd:folder,branch:'remote-branch'}];
   try {
     Date.now=()=>now;state.set('projects.checkouts.v1',{});
     execFixture=async(cmd,args)=>{
       assert.equal(cmd,'git');
       if(args.includes('--show-toplevel'))starts++;
       if(!available)throw Error('timeout');
       return {code:0,stdout:args.includes('--show-toplevel')?folder:folder+'/.git'};
     };
     proj.init(cx);await flush();
     assert.equal(starts,1);
     for(const [i,minutes] of [1,5,15,15].entries()){
       const delay=minutes*60000;
       assert.equal(proj.cache[key].retryAt,now+delay);
       now+=delay-1;proj.sync(cx);await flush();assert.equal(starts,i+1);
       now++;available=i===3;proj.sync(cx);proj.sync(cx);await flush();
       assert.equal(starts,i+2);
     }
     assert.equal(proj.cache[key].kind,'git');
     assert.equal(proj.cache[key].retryAt,undefined);
     now+=24*60*60000;proj.sync(cx);await flush();
     assert.equal(starts,5);
   } finally {
     Date.now=originalNow;execFixture=null;
     state.clear();for(const [k,v] of savedState)state.set(k,v);
   }
 });
 await test('invalid saved values recover independently while valid panel preferences survive',async()=>{
   storage.set('panels','{"keep":"files"}');storage.set('changed','{');storage.set('pins','null');
   const agents=new mod.namespace.Agents();agents.init({},cx);await flush();
   assert.deepEqual(plain(agents.changed),{});assert.deepEqual(plain(agents.pendingPins),[]);
   const tabs=new tabsModule.namespace.default();tabs.init();assert.equal(tabs.panels.keep,'files');
   storage.set('panels','[]');tabs.init();assert.deepEqual(plain(tabs.panels),{});
 });

 // ── Agent roles UI tests ──
 const rolesModule=await load(path.join(root,'mods/prodsovet/roles.js'));await rolesModule.evaluate();
 const rolesSvc=rolesModule.namespace.roles;
 const rolesJsonPath=()=>path.join(temp,'app/data/prodsovet/roles.json');

 await test('Sessions role badge appears only in Sessions, uses two-repo initial cwd, cycles 5 states with bubbling isolation, and queues rapid clicks',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedTs=ts,savedPs=ps,savedAg=ag,savedSp=sp,savedView=state.get('projects.view.v1');
   const repo2=path.join(temp,'second-project');fs.mkdirSync(repo2);
   git(repo2,'init','-q');git(repo2,'-c','user.name=Test','-c','user.email=test@example.test','commit','--allow-empty','-qm','init2');
   try {
     // Two distinct repos: a1 terminal started in repo2 while its pane/space is in repo.
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{codex:'helper'},projects:{}})+'\n');
     ts=ts.map(t=>({...t,created_ms:t.created_ms??1000,cwd:t.address==='a1'?repo2:t.address==='a2'?wt:t.cwd}));
     ps=ps.map(p=>p.terminal==='a1'?{...p,cwd:repo}:p);

     // Before rolesSvc is loaded, badge renders disabled and does not write on click
     rolesSvc.loaded=false;
     state.set('projects.view.v1','sessions');
     tree=owner.render(cx);
     const preLoadBadge=byId(tree,'role-a1');
     if(preLoadBadge){
       assert.equal(preLoadBadge.attrs.opacity,0.5);
       dispatch(tree,'role-a1','on_click');
       assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo2)],undefined);
     }
     await rolesSvc.refresh(cx,{force:true});

     // Projects view has no role badge
     state.set('projects.view.v1','projects');
     tree=owner.render(cx);await flush();
     assert.equal(byId(tree,'role-a1'),undefined);

     // Sessions view shows role badge pointing to repo2 (actual write target), not repo
     state.set('projects.view.v1','sessions');
     tree=owner.render(cx);await flush();
     tree=owner.render(cx);
     const badge=byId(tree,'role-a1');
     assert.ok(badge);
     assert.equal(text(badge),'ПОМ');
     assert.ok(badge.attrs.tooltip.includes('по умолчанию для codex'));
     assert.ok(badge.attrs.tooltip.includes(fs.realpathSync(repo2)));

     // Dispatch through bubbling tree: clicking role-a1 must NOT reach parent ag-a1 (no focus, no drag)
     calls.length=0;
     const dDown=dispatch(tree,'role-a1','on_mouse_down');
     assert.equal(dDown.stopped,true);
     assert.equal(owner.projects.pressed,null);
     const dUp=dispatch(tree,'role-a1','on_mouse_up');
     assert.equal(dUp.stopped,true);
     const dClick=dispatch(tree,'role-a1','on_click');
     assert.equal(dClick.stopped,true);
     await flush();
     assert.equal(calls.some(c=>c.name==='pane.focus'),false);
     assert.notEqual(state.get('projects.sessionsManual.v1'),true);

     // State 1 -> orchestrator written to repo2 (never repo)
     tree=owner.render(cx);
     assert.equal(text(byId(tree,'role-a1')),'ОРК');
     assert.ok(byId(tree,'role-a1').attrs.tooltip.includes(`для проекта ${fs.realpathSync(repo2)}`));
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo2)].codex,'orchestrator');
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo)],undefined);

     // Two rapid clicks before flush advance state sequentially: orchestrator -> helper -> reviewer
     dispatch(tree,'role-a1','on_click');
     dispatch(tree,'role-a1','on_click');
     await flush();
     tree=owner.render(cx);
     assert.equal(text(byId(tree,'role-a1')),'РЕВ');
     assert.ok(byId(tree,'role-a1').attrs.tooltip.includes('Ревьюер'));
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo2)].codex,'reviewer');

     // State 4 -> explicit null ("—")
     dispatch(tree,'role-a1','on_click');await flush();
     tree=owner.render(cx);
     assert.equal(text(byId(tree,'role-a1')),'—');
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo2)].codex,null);

     // State 5 -> back to inherit default (helper)
     dispatch(tree,'role-a1','on_click');await flush();
     tree=owner.render(cx);
     assert.equal(text(byId(tree,'role-a1')),'ПОМ');
     assert.ok(byId(tree,'role-a1').attrs.tooltip.includes('по умолчанию для codex'));
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(repo2)],undefined);

     // Ordinary row click and drag still bubble and work when targeting ag-a1 directly
     calls.length=0;
     dispatch(tree,'ag-a1','on_click');
     assert.deepEqual(plain(calls.filter(c=>c.name==='pane.focus')),[{name:'pane.focus',args:{pane:'p1'}}]);
     dispatch(tree,'ag-a1','on_mouse_down');
     dispatch(tree,'ag-a2','on_mouse_move');
     dispatch(tree,'ag-a2','on_mouse_up');
     assert.equal(state.get('projects.sessionsManual.v1'),true);
   } finally {
     rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     ts=savedTs;ps=savedPs;ag=savedAg;sp=savedSp;
     state.set('projects.view.v1',savedView??'projects');
     state.delete('projects.sessionOrder.v1');state.delete('projects.sessionsManual.v1');
   }
 });

 await test('Sessions excludes HOME, remote cards (neutral state, even with matching local path), and generic keys without app',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedTs=ts,savedPs=ps,savedAg=ag,savedSp=sp,savedView=state.get('projects.view.v1'),savedMachines=machineList;
   try {
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{codex:'helper'},projects:{}})+'\n');
     await rolesSvc.refresh(cx,{force:true});
     machineList=[{name:null,layout:'ready'},{name:'vps',layout:'ready'}];
     sp=[
       {id:'homeSp',name:'~',machine:null,folder:'/home/test',active:true,tabs:[{id:'th',name:'1'}]},
       {id:'remSp',name:'project',machine:'vps',folder:repo,active:false,tabs:[{id:'tr',name:'1'}]},
       {id:'genSp',name:'gen',machine:null,folder:repo,active:false,tabs:[{id:'tg',name:'1'}]},
     ];
     ps=[
       {pane:'ph',tab:'th',terminal:'tHome',cwd:'/home/test',program:{agent:true,name:'Codex',key:'codex'}},
       {pane:'pr',tab:'tr',terminal:'vps/tRem',cwd:repo,program:{agent:true,name:'Codex',key:'codex'}},
       {pane:'pg',tab:'tg',terminal:'tGen',cwd:repo,program:{agent:true,name:'Agent',key:'agent'},app:null},
     ];
     ts=[
       {address:'tHome',state:'live',cwd:'/home/test',program:ps[0].program},
       {address:'vps/tRem',state:'live',cwd:repo,program:ps[1].program},
       {address:'tGen',state:'live',cwd:repo,program:ps[2].program,app:null},
     ];
     ag=[
       {address:'tHome',pane:'ph',space:'homeSp',space_name:'~',tab:'th',status:'idle',program:ps[0].program},
       {address:'vps/tRem',pane:'pr',space:'remSp',space_name:'project',tab:'tr',status:'idle',program:ps[1].program},
       {address:'tGen',pane:'pg',space:'genSp',space_name:'gen',tab:'tg',status:'idle',program:ps[2].program,app:null},
     ];
     state.set('projects.view.v1','sessions');
     tree=owner.render(cx);await flush();
     tree=owner.render(cx);

     // Generic agent without app gets no role badge
     assert.equal(byId(tree,'role-tGen'),undefined);

     // Remote card shows neutral "—" (never local default) and local-only tooltip
     const remBadge=byId(tree,'role-vps/tRem');
     assert.equal(text(remBadge),'—');
     assert.ok(remBadge.attrs.tooltip.includes('Удалённая машина'));

     // HOME and remote cards render disabled badges that do not write to roles.json on click
     const before=rolesDisk.get(rolesJsonPath());
     dispatch(tree,'role-tHome','on_click');await flush();
     dispatch(tree,'role-vps/tRem','on_click');await flush();
     assert.equal(rolesDisk.get(rolesJsonPath()),before);
     assert.equal(byId(tree,'role-tHome').attrs.opacity,0.5);
     assert.equal(remBadge.attrs.opacity,0.5);
   } finally {
     rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     ts=savedTs;ps=savedPs;ag=savedAg;sp=savedSp;machineList=savedMachines;
     state.set('projects.view.v1',savedView??'projects');
   }
 });

 await test('OPEN PROJECT orders 01..04 (04 kept on remote), separates scope from role, saves before space.new/select, and handles errors/close',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedMachines=machineList;
   const targetDir=path.join(temp,'open-proj-roles');fs.mkdirSync(targetDir);
   try {
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{codex:'helper'},projects:{}})+'\n');
     pr={role:'open-project'};
     const dialog=new openerModule.namespace.default();dialog.init({},cx);await flush();
     const ui=dialog.render();
     // Section order by explicit labels and container IDs
     const body=byId(ui,'open-project-body');
     const flatText=body._children.map(c=>c.attrs?.id?`#${c.attrs.id}`:text(c)).filter(Boolean);
     const idx01=flatText.findIndex(s=>s.includes('01')&&s.includes('КОМПЬЮТЕР'));
     const idx02=flatText.findIndex(s=>s.includes('02')&&s.includes('ПЕРВАЯ СЕССИЯ'));
     const idx03=flatText.findIndex(s=>s.includes('03')&&s.includes('РОЛИ'));
     const idxRoles=flatText.indexOf('#open-project-roles');
     const idx04=flatText.findIndex(s=>s.includes('04')&&s.includes('ПАПКА'));
     assert.ok(idx01>=0&&idx02>idx01&&idx03>idx02&&idxRoles>idx03&&idx04>idxRoles);

     // Untouched row shows default as info text, not highlighted as chosen; toggling Default checkbox alone creates no role change
     assert.equal(dialog.roleDraft.size,0);
     assert.ok(text(byId(ui,'open-project-role-codex')).includes('по умолчанию: Помощник'));
     byId(ui,'open-project-role-codex-default').events.on_click({},cx);
     assert.deepEqual(plain(dialog.roleDraft.get('codex').roles),[]);
     assert.equal(dialog.roleDraft.get('codex').none,false);
     byId(dialog.render(),'open-project-role-codex-default').events.on_click({},cx);
     assert.equal(dialog.roleDraft.size,0);

     // Choose reviewer for codex in this project, verify saved BEFORE space.new
     assert.ok(byId(dialog.render(),'open-project-role-codex-reviewer'));
     byId(dialog.render(),'open-project-role-codex-reviewer').events.on_click({},cx);
     dialog.path=targetDir;calls.length=0;dialog.submit(cx);await flush();
     const writeIdx=calls.findIndex(c=>c.write===rolesJsonPath());
     const openIdx=calls.findIndex(c=>c.name==='space.new');
     assert.ok(writeIdx>=0 && openIdx>writeIdx);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(targetDir)].codex,'reviewer');
     assert.ok(calls.some(c=>'close' in c));

     // Write error keeps dialog open with draft preserved and never calls space.new/select
     const dialogErr=new openerModule.namespace.default();dialogErr.init({},cx);await flush();
     byId(dialogErr.render(),'open-project-role-codex-helper').events.on_click({},cx);
     rolesFailWrite=true;
     dialogErr.path=targetDir;calls.length=0;dialogErr.submit(cx);await flush();
     rolesFailWrite=false;
     assert.ok(dialogErr.error);
     assert.deepEqual(plain(dialogErr.roleDraft.get('codex').roles),['helper']);
     assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'||'close' in c),false);

     // Project-scoped draft for HOME is rejected
     execFixture=async(cmd,args,opts)=>{
       if(cmd==='pwd'&&!opts?.on)return {code:0,stdout:'/home/test\n',stderr:''};
       if(cmd==='git'&&!opts?.on)return {code:1,stdout:'',stderr:'not a git repository'};
       return {code:1,stdout:'',stderr:'unavailable'};
     };
     dialogErr.path='/home/test';calls.length=0;dialogErr.submit(cx);await flush();
     assert.ok(dialogErr.error);
     assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'||'close' in c),false);

     // Remote machine hides 03 ROLES, keeps section 04 for FOLDER ON THE SERVER, and skips saving even when local draft existed
     machineList=[{name:null,layout:'ready'},{name:'server',layout:'ready'}];
     execFixture=async(cmd,args,opts)=>{
       if(cmd==='pwd'&&opts?.on==='server'&&!opts.cwd)return {code:0,stdout:'/home/remote\n',stderr:''};
       if(cmd==='pwd'&&opts?.on==='server')return {code:0,stdout:'/srv/app\n',stderr:''};
       if(cmd==='git'&&opts?.on==='server')return {code:1,stdout:'',stderr:'not a git repository'};
       return {code:1,stdout:'',stderr:'unavailable'};
     };
     dialogErr.machine('server',cx);await flush();
     const remoteUi=dialogErr.render();
     assert.equal(byId(remoteUi,'open-project-roles'),undefined);
     const remBody=byId(remoteUi,'open-project-body')._children.map(c=>text(c));
     assert.ok(remBody.some(s=>s.includes('04')&&s.includes('ПАПКА НА СЕРВЕРЕ')));
     const beforeRemote=rolesDisk.get(rolesJsonPath());
     dialogErr.path='/srv/app';calls.length=0;dialogErr.submit(cx);await flush();
     assert.equal(rolesDisk.get(rolesJsonPath()),beforeRemote);
     assert.ok(calls.some(c=>c.name==='space.new'));

     // Switching back to local and selecting an already open project saves default before space.select
     execFixture=null;
     dialogErr.machine(null,cx);await flush();
     byId(dialogErr.render(),'open-project-role-codex-helper').events.on_click({},cx);
     byId(dialogErr.render(),'open-project-role-codex-orchestrator').events.on_click({},cx);
     byId(dialogErr.render(),'open-project-role-codex-default').events.on_click({},cx);
     dialogErr.path=repo;calls.length=0;dialogErr.submit(cx);await flush();
     const w2=calls.findIndex(c=>c.write===rolesJsonPath());
     const s2=calls.findIndex(c=>c.name==='space.select');
     assert.ok(w2>=0&&s2>w2);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).defaults.codex,'orchestrator');

     // External close before roles.commit aborts without writing or opening
     const dialogClosed=new openerModule.namespace.default();dialogClosed.init({},cx);await flush();
     byId(dialogClosed.render(),'open-project-role-codex-orchestrator').events.on_click({},cx);
     dialogClosed.path=targetDir;
     const beforeClosed=rolesDisk.get(rolesJsonPath());
     let releaseResolve;
     execFixture=async(cmd,args,opts)=>{
       if(cmd==='pwd')return new Promise(r=>{releaseResolve=()=>r({code:0,stdout:targetDir+'\n',stderr:''});});
       return {code:1,stdout:'',stderr:'unavailable'};
     };
     calls.length=0;dialogClosed.submit(cx);
     await new Promise(r=>setTimeout(r,5));
     dialogClosed.close();
     releaseResolve();
     await flush();
     assert.equal(rolesDisk.get(rolesJsonPath()),beforeClosed);
     assert.equal(calls.length,0);
   } finally {
     execFixture=null;rolesFailWrite=false;rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;machineList=savedMachines;calls.length=0;
   }
 });

 await test('OPEN PROJECT close -> reopen during pending read and write never wedges shared service, and SESSIONS click aborts stale symlink target',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedTs=ts,savedPs=ps,savedAg=ag,savedSp=sp,savedView=state.get('projects.view.v1');
   const dirA=path.join(temp,'cancel-open-a'),dirB=path.join(temp,'cancel-open-b'),symClick=path.join(temp,'cancel-sym');
   fs.mkdirSync(dirA);fs.mkdirSync(dirB);
   git(dirA,'init','-q');git(dirA,'-c','user.name=T','-c','user.email=t@e','commit','--allow-empty','-qm','a');
   git(dirB,'init','-q');git(dirB,'-c','user.name=T','-c','user.email=t@e','commit','--allow-empty','-qm','b');
   fs.symlinkSync(dirA,symClick);
   try {
     pr={role:'open-project'};
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{codex:'helper'},projects:{}})+'\n');

     // 1) Close dialog1 while initial readTextFile is pending -> reopen dialog2 cleanly
     let releaseRead;
     rolesReadHook=async p=>{if(p===rolesJsonPath()&&!releaseRead)await new Promise(r=>{releaseRead=r;});};
     const d1Cx=makeViewCx();
     const d1=new openerModule.namespace.default();d1.init({},d1Cx);
     await new Promise(r=>setTimeout(r,5));
     d1.close();d1Cx.closeView();
     rolesReadHook=null;releaseRead();
     const d2Cx=makeViewCx();
     const d2=new openerModule.namespace.default();d2.init({},d2Cx);await flush();
     assert.equal(rolesSvc.loaded,true);

     // 2) Close dialog2 while writeTextFile is pending -> no space.new/select for d2; dialog3 writes cleanly
     let releaseWrite;
     rolesWriteHook=async p=>{if(p===rolesJsonPath()&&!releaseWrite)await new Promise(r=>{releaseWrite=r;});};
     byId(d2.render(),'open-project-role-codex-orchestrator').events.on_click({},d2Cx);
     d2.path=dirA;calls.length=0;d2.submit(d2Cx);
     await new Promise(r=>setTimeout(r,15));
     d2.close();d2Cx.closeView();
     rolesWriteHook=null;releaseWrite();
     await flush();
     assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'),false);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirA)].codex,'orchestrator');

     const d3Cx=makeViewCx();
     const d3=new openerModule.namespace.default();d3.init({},d3Cx);await flush();
     byId(d3.render(),'open-project-role-codex-helper').events.on_click({},d3Cx);
     d3.path=dirB;calls.length=0;d3.submit(d3Cx);await flush();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirB)].codex,'helper');
     assert.ok(calls.some(c=>c.name==='space.new'));

     // 2b) Forced task cancellation of d4's active write unblocks ALREADY-QUEUED d5 dialog (d5 does not hang)
     let stuckD4=false;
     rolesWriteHook=async p=>{if(p===rolesJsonPath()&&!stuckD4){stuckD4=true;await new Promise(()=>{});}};
     const d4Cx=makeViewCx(),d5Cx=makeViewCx();
     const d4=new openerModule.namespace.default();d4.init({},d4Cx);
     const d5=new openerModule.namespace.default();d5.init({},d5Cx);
     await flush();
     byId(d4.render(),'open-project-role-codex-none').events.on_click({},d4Cx);
     byId(d5.render(),'open-project-role-codex-orchestrator').events.on_click({},d5Cx);
     d4.path=dirA;d5.path=dirB;
     calls.length=0;
     allViewTasks.length=0;
     d4.submit(d4Cx);
     await new Promise(r=>setTimeout(r,15));
     const d4Tasks=allViewTasks.splice(0);
     d5.submit(d5Cx); // queued behind d4 BEFORE d4 is cancelled
     rolesWriteHook=null;
     d4.close();for(const t of d4Tasks)t.cancel();rolesSvc.detach(d4Cx);
     await flush();
     assert.equal(d4.closed,true);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirA)].codex,'orchestrator');
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirB)].codex,'orchestrator');
     assert.equal(calls.filter(c=>c.name==='space.new').length,1);
     assert.equal(calls.find(c=>c.name==='space.new').args.folder,fs.realpathSync(dirB));

     // 3) SESSIONS click: terminal replacement after render AND symlink A -> B during queue wait both abort stale write
     pr={role:'projects'};
     sp=[{id:'symSp',name:'sym',machine:null,folder:symClick,active:true,tabs:[{id:'tsym',name:'1'}]}];
     ps=[{pane:'psym',tab:'tsym',terminal:'aSym',cwd:symClick,program:{agent:true,name:'Codex',key:'codex'}}];
     ts=[{address:'aSym',state:'live',cwd:symClick,created_ms:777,program:ps[0].program}];
     ag=[{address:'aSym',pane:'psym',space:'symSp',space_name:'sym',tab:'tsym',status:'idle',program:ps[0].program}];
     state.set('projects.view.v1','sessions');
     tree=owner.render(cx);await flush();
     tree=owner.render(cx);
     assert.ok(byId(tree,'role-aSym').attrs.tooltip.includes(fs.realpathSync(dirA)));

     // 3a) Terminal generation changed after render -> click rejected without writing to dirA
     ts=[{address:'aSym',state:'live',cwd:symClick,created_ms:888,program:ps[0].program}];
     dispatch(tree,'role-aSym','on_click');await flush();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirA)].codex,'orchestrator');

     // Re-render for generation 888
     tree=owner.render(cx);await flush();tree=owner.render(cx);
     assert.ok(byId(tree,'role-aSym').attrs.tooltip.includes(fs.realpathSync(dirA)));

     // 3b) Symlink A -> B redirected WHILE click is queued behind a slow write -> aborts stale write to dirA, updates to dirB
     let releaseQueued;
     let blockQueued=false;
     rolesWriteHook=async p=>{if(p===rolesJsonPath()&&!blockQueued){blockQueued=true;await new Promise(r=>{releaseQueued=r;});}};
     const bgSave=rolesSvc.commit([{scope:'default',agentType:'hermes',value:'helper'}],cx);
     await new Promise(r=>setTimeout(r,5));
     dispatch(tree,'role-aSym','on_click'); // queued behind bgSave
     fs.unlinkSync(symClick);fs.symlinkSync(dirB,symClick);
     rolesWriteHook=null;releaseQueued();
     await bgSave;
     await flush();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirA)].codex,'orchestrator');
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirB)].codex,'orchestrator');
     tree=owner.render(cx);
     assert.ok(byId(tree,'role-aSym').attrs.tooltip.includes(fs.realpathSync(dirB)));

     // 3c) hc get error or invalid JSON when terminals() is empty -> rejected, card invalidated, no write
     ts=[];
     execFixture=async(cmd,args)=>cmd==='hc'&&args[0]==='get'?{code:1,stdout:'',stderr:'not found'}:{code:1,stdout:'',stderr:'unavailable'};
     dispatch(tree,'role-aSym','on_click');await flush();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirB)].codex,'orchestrator');
     assert.equal(rolesSvc.termProjects.has('aSym'),false);

     rolesSvc.termProjects.set('aSym',{createdMs:888,rawCwd:symClick,status:'ready',projectKey:fs.realpathSync(dirB),checkedAt:Date.now()});
     execFixture=async(cmd,args)=>cmd==='hc'&&args[0]==='get'?{code:0,stdout:'{broken json',stderr:''}:{code:1,stdout:'',stderr:'unavailable'};
     dispatch(tree,'role-aSym','on_click');await flush();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dirB)].codex,'orchestrator');
     assert.equal(rolesSvc.termProjects.has('aSym'),false);
     execFixture=null;
   } finally {
     rolesReadHook=null;rolesWriteHook=null;rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;ts=savedTs;ps=savedPs;ag=savedAg;sp=savedSp;
     state.set('projects.view.v1',savedView??'projects');calls.length=0;
   }
 });

 await test('tab bar click, double-click rename, and argumentless release keep working alongside drag state',()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedLayout=state.get('layout');
   try {
     state.set('layout','PA-Advanced');
     sp=[
       {id:'main',active:true,folder:repo,machine:null,tabs:[{id:'t1',name:'1',active:true},{id:'t2',name:'2',active:false},{id:'t3',name:'3',active:false}]},
       {id:'wt-dup',active:false,folder:repo,machine:null,tabs:[{id:'f1',name:'4',active:false}]},
     ];
     ps=[];ts=[];ag=[];pr={role:'tabs'};
     const tabs=new tabsModule.namespace.default();tabs.init();
     let bar=tabs.render();
     const noOpTimers=[];
     const dcx={...cx,timer:{every(){},after(ms,fn){const e={ms,fn,cancelled:false};noOpTimers.push(e);return{cancel(){e.cancelled=true;}};}}};

     // Small <5 px jitter does not start drag and releases as normal click
     byId(bar,'tab-t2').events.on_mouse_down_left({position:{x:120,y:12},click_count:1},dcx);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:124,y:12},local_position:{x:124,y:12},bounds:{x:0,y:0,width:500,height:34},pressed_button:'left'},dcx);
     bar=tabs.render();
     assert.equal(byId(bar,'tab-drag-ghost'),undefined);
     calls.length=0;
     byId(bar,'tab-t2').events.on_mouse_up({button:'left'},dcx);
     assert.deepEqual(plain(calls),[{name:'tab.select',args:{id:'t2'}}]);

     // Direct call without (e, cx) matches host test contracts
     calls.length=0;
     byId(bar,'tab-t3').events.on_mouse_up();
     assert.deepEqual(plain(calls),[{name:'tab.select',args:{id:'t3'}}]);

     // Double-click renames without entering drag
     calls.length=0;
     byId(bar,'tab-t2').events.on_mouse_down_left({position:{x:120,y:12},click_count:2},dcx);
     assert.deepEqual(plain(calls),[{name:'tab.rename',args:{id:'t2'}}]);
     assert.equal(tabs.drag,null);
   } finally {
     state.set('layout',savedLayout);sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;calls.length=0;
   }
 });

 await test('tab bar drag smoothly slides same-space neighbors, settles on release, blocks foreign spaces, and cancels cleanly',()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedLayout=state.get('layout');
   try {
     state.set('layout','PA-Advanced');
     sp=[
       {id:'main',active:true,folder:repo,machine:null,tabs:[{id:'t1',name:'1',active:true},{id:'t2',name:'2',active:false},{id:'t3',name:'3',active:false}]},
       {id:'other',active:false,folder:repo,machine:null,tabs:[{id:'f1',name:'4',active:false}]},
     ];
     ps=[];ts=[];ag=[];pr={role:'tabs'};
     const tabs=new tabsModule.namespace.default();tabs.init();
     let bar=tabs.render();
     const timers=[];
     const dcx={...cx,timer:{every(){},after(ms,fn){const t={ms,fn,cancelled:false};timers.push(t);return{cancel(){t.cancelled=true;}};}}};
     const flushTimers=()=>{while(timers.length){const t=timers.shift();if(!t.cancelled)t.fn(dcx);}};
     const bounds={x:0,y:0,width:500,height:34};

     // Seed measured widths: t1=60, t2=100, t3=80, f1=90 (starts: 0, 63, 166, 249)
     byId(bar,'tab-t1').events.on_size_change({width:60,height:28},dcx);
     byId(bar,'tab-t2').events.on_size_change({width:100,height:28},dcx);
     byId(bar,'tab-t3').events.on_size_change({width:80,height:28},dcx);
     byId(bar,'tab-f1').events.on_size_change({width:90,height:28},dcx);

     // 1) Drag t1 right across both t2 and t3, even extending past foreign tab f1
     calls.length=0;
     byId(bar,'tab-t1').events.on_mouse_down_left({position:{x:30,y:14},click_count:1},dcx);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:220,y:14},local_position:{x:220,y:14},bounds,pressed_button:'left'},dcx);
     bar=tabs.render();
     assert.equal(byId(bar,'tab-drag-ghost').attrs.left,190);
     assert.equal(byId(bar,'tab-t1').attrs.opacity,0);
     assert.equal(byId(bar,'tab-t2').attrs.left,-63);
     assert.equal(byId(bar,'tab-t2').attrs.spring[0],'left');
     assert.equal(byId(bar,'tab-t3').attrs.left,-63);
     assert.equal(byId(bar,'tab-f1').attrs.left,undefined);

     // Pointer far right over f1 never crosses into foreign space
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:340,y:14},local_position:{x:340,y:14},bounds,pressed_button:'left'},dcx);
     bar=tabs.render();
     assert.equal(byId(bar,'tab-f1').attrs.left,undefined);

     // Release starts settling transition at target X (166 + 80 - 60 = 186) before tab.move runs
     byId(bar,'tab-strip').events.on_window_mouse_up({button:'left'},dcx);
     bar=tabs.render();
     assert.equal(calls.filter(c=>c.name==='tab.move').length,0);
     assert.equal(byId(bar,'tab-drag-ghost').attrs.left,186);
     assert.equal(byId(bar,'tab-drag-ghost').attrs.transition[1].duration,150);

     // Flush settling timer commits tab.move to index 3 and clears motion attributes (no double-bounce)
     flushTimers();
     assert.deepEqual(plain(calls),[{name:'tab.move',args:{id:'t1',index:3}}]);
     sp[0].tabs=[{id:'t2',name:'2',active:false},{id:'t3',name:'3',active:false},{id:'t1',name:'1',active:true}];
     bar=tabs.render();
     assert.equal(byId(bar,'tab-drag-ghost'),undefined);
     assert.equal(byId(bar,'tab-t2').attrs.left,undefined);
     assert.equal(byId(bar,'tab-t2').attrs.spring,undefined);

     // 2) Drag t1 left from index 2 back to index 0
     calls.length=0;
     byId(bar,'tab-t1').events.on_mouse_down_left({position:{x:210,y:14},click_count:1},dcx);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:20,y:14},local_position:{x:20,y:14},bounds,pressed_button:'left'},dcx);
     bar=tabs.render();
     assert.equal(byId(bar,'tab-t2').attrs.left,63);
     assert.equal(byId(bar,'tab-t3').attrs.left,63);
     byId(bar,'tab-t1').events.on_mouse_up({button:'left'},dcx);
     bar=tabs.render();
     assert.equal(byId(bar,'tab-drag-ghost').attrs.left,0);
     flushTimers();
     assert.deepEqual(plain(calls),[{name:'tab.move',args:{id:'t1',index:1}}]);
     sp[0].tabs=[{id:'t1',name:'1',active:true},{id:'t2',name:'2',active:false},{id:'t3',name:'3',active:false}];

     // 3) Cancel by moving outside strip vertically -> neighbors return cleanly, ghost settles to 0, no tab.move
     calls.length=0;
     byId(bar,'tab-t1').events.on_mouse_down_left({position:{x:30,y:14},click_count:1},dcx);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:130,y:14},local_position:{x:130,y:14},bounds,pressed_button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-t2').attrs.left,-63);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:130,y:90},local_position:{x:130,y:90},bounds,pressed_button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-t2').attrs.left,0);
     byId(bar,'tab-strip').events.on_window_mouse_up({button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-drag-ghost').attrs.left,0);
     flushTimers();
     assert.deepEqual(plain(calls),[]);

     // 4) Cancel by dragging past neighbor then sliding back to own slot before release
     byId(bar,'tab-t1').events.on_mouse_down_left({position:{x:30,y:14},click_count:1},dcx);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:130,y:14},local_position:{x:130,y:14},bounds,pressed_button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-t2').attrs.left,-63);
     byId(bar,'tab-strip').events.on_window_mouse_move({position:{x:40,y:14},local_position:{x:40,y:14},bounds,pressed_button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-t2').attrs.left,0);
     byId(bar,'tab-strip').events.on_window_mouse_up({button:'left'},dcx);
     assert.equal(byId(tabs.render(),'tab-drag-ghost').attrs.left,0);
     flushTimers();
     assert.deepEqual(plain(calls),[]);
   } finally {
     state.set('layout',savedLayout);sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;calls.length=0;
   }
 });

 await test('session rename unifies PROJECTS/SESSIONS cards, Tabs, tooltips, TabMenu, SubAgentMenu, and split tabs cleanly',()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedView=state.get('projects.view.v1'),savedLayout=state.get('layout'),savedNames=state.get('prodsovet.sessionNames.v1');
   try {
     state.set('layout','PA-Advanced');
     state.delete('prodsovet.sessionNames.v1');
     sp=plain(sp);ps=plain(ps);ts=plain(ts);ag=plain(ag);
     const tabsView=new tabsModule.namespace.default();tabsView.init();

     // 1) Right-click main card ag-a1 opens session-menu without focusing pane or starting drag
     calls.length=0;
     state.set('projects.view.v1','projects');
     let tree=owner.render(cx);
     const dRight=dispatch(tree,'ag-a1','on_mouse_down_right');
     assert.equal(dRight.stopped,true);
     assert.equal(calls.some(c=>c.name==='pane.focus'),false);
     const menuOverlay=calls.find(c=>c.overlay)?.overlay;
     assert.equal(menuOverlay.props.role,'session-menu');
     assert.equal(menuOverlay.props.address,'a1');

     // Render SessionMenu (no custom name yet -> only item-rename, no item-reset-name)
     pr=menuOverlay.props;
     const sessMenu=new renameModule.namespace.SessionMenu();sessMenu.init({},cx);
     let smTree=sessMenu.render();
     assert.ok(byId(smTree,'item-rename'));
     assert.equal(byId(smTree,'item-reset-name'),undefined);

     // Click Rename -> opens rename-session dialog pre-focused; submit saves unified name
     calls.length=0;
     byId(smTree,'item-rename').events.on_click({},cx);
     const dlgOverlay=calls.find(c=>c.overlay)?.overlay;
     assert.equal(dlgOverlay.props.role,'rename-session');
     pr=dlgOverlay.props;
     const dlg=new renameModule.namespace.RenameSession();dlg.init({},cx);
     dlg.input.set_value('  Lead Architect  ');
     dlg.input.events.change({},cx);
     calls.length=0;
     dlg.input.events.submit({},cx);
     assert.equal(state.get('prodsovet.sessionNames.v1').a1,'Lead Architect');
     assert.ok(calls.some(c=>'close' in c));

     // Card (PROJECTS + SESSIONS), tooltip, and Tab all display "Lead Architect" identically
     pr={role:'projects'};
     tree=owner.render(cx);
     assert.ok(text(byId(tree,'ag-a1')).includes('Lead Architect'));
     state.set('projects.view.v1','sessions');
     tree=owner.render(cx);
     assert.ok(text(byId(tree,'ag-a1')).includes('Lead Architect'));
     let tabBar=tabsView.render();
     assert.ok(text(byId(tabBar,'tab-agent')).includes('Lead Architect'));

     // Re-opening SessionMenu now offers Reset name, which reverts to automatic name cleanly
     calls.length=0;
     dispatch(tree,'ag-a1','on_mouse_down_right');
     pr=calls.find(c=>c.overlay).overlay.props;
     smTree=sessMenu.render();
     assert.ok(byId(smTree,'item-reset-name'));
     byId(smTree,'item-reset-name').events.on_click({},cx);
     assert.equal(state.get('prodsovet.sessionNames.v1').a1,undefined);
     pr={role:'projects'};
     assert.ok(!text(byId(owner.render(cx),'ag-a1')).includes('Lead Architect'));
     assert.ok(!text(byId(tabsView.render(),'tab-agent')).includes('Lead Architect'));

     // 2) Tab double-click & TabMenu "Rename" edit the tab's lead session (not tab.rename)
     calls.length=0;
     byId(tabsView.render(),'tab-agent').events.on_mouse_down_left({position:{x:120,y:12},click_count:2},cx);
     const tabDlgProps=calls.find(c=>c.overlay)?.overlay.props;
     assert.equal(tabDlgProps.role,'rename-session');
     assert.equal(tabDlgProps.address,'a1');
     assert.equal(tabDlgProps.tabId,'agent');
     assert.equal(calls.some(c=>c.name==='tab.rename'),false);

     pr={role:'tab-menu',target:{id:'agent',space:'main'},overlay:'menu'};
     const tMenu=new tabMenuModule.namespace.default();tMenu.init({},cx);
     calls.length=0;
     byId(tMenu.render(),'item-rename').events.on_click({},cx);
     assert.equal(calls.find(c=>c.overlay)?.overlay.props.role,'rename-session');
     assert.equal(calls.find(c=>c.overlay)?.overlay.props.address,'a1');

     // 3) Split tab: renaming second agent updates its card without overriding lead tab name
     ps.push({pane:'p1b',terminal:'a1b',tab:'agent',cwd:repo,focused:false,program:{key:'claude',name:'Claude Code',agent:true},status:'idle',title:'Claude'});
     ts.push({address:'a1b',state:'live',cwd:repo,created_ms:2000,program:{key:'claude',name:'Claude Code',agent:true}});
     ag.push({address:'a1b',pane:'p1b',space:'main',tab:'agent',status:'idle',title:'Claude',program:{key:'claude',name:'Claude Code',agent:true},focused:false});
     state.set('prodsovet.sessionNames.v1',{a1:'Main Lead',a1b:'Side Helper'});
     pr={role:'projects'};
     tree=owner.render(cx);
     assert.ok(text(byId(tree,'ag-a1')).includes('Main Lead'));
     assert.ok(text(byId(tree,'ag-a1b')).includes('Side Helper'));
     assert.ok(text(byId(tabsView.render(),'tab-agent')).includes('Main Lead'));
     assert.ok(!text(byId(tabsView.render(),'tab-agent')).includes('Side Helper'));

     // 4) Sub-agent (child) row menu exposes Rename and Reset name and updates subRow title
     calls.length=0;
     dispatch(owner.render(cx),'sub-a3','on_mouse_down_right');
     const subProps=calls.find(c=>c.overlay)?.overlay.props;
     assert.equal(subProps.role,'sub-menu');
     pr=subProps;
     const subMenu=new subMenuModule.namespace.default();subMenu.init({},cx);
     assert.ok(byId(subMenu.render(),'sub-menu-rename'));
     state.set('prodsovet.sessionNames.v1',{...state.get('prodsovet.sessionNames.v1'),a3:'API Worker'});
     assert.ok(byId(subMenu.render(),'sub-menu-reset-name'));
     pr={role:'projects'};
     assert.ok(text(byId(owner.render(cx),'sub-a3')).includes('API Worker'));
   } finally {
     state.set('layout',savedLayout);
     state.set('projects.view.v1',savedView??'projects');
     if(savedNames===undefined)state.delete('prodsovet.sessionNames.v1');else state.set('prodsovet.sessionNames.v1',savedNames);
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;calls.length=0;
   }
 });

 await test('file-tab and non-agent tabs keep highlight in the current space and never jump to the first project',async()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedFocus=focusNow;
   const savedView=state.get('projects.view.v1'),savedLayout=state.get('layout'),savedFilesAgents=state.get('files.agents');
   const dirA=path.join(temp,'hl-a'),dirB=path.join(temp,'hl-b'),dirC=path.join(temp,'hl-c');
   fs.mkdirSync(dirA);fs.mkdirSync(dirB);fs.mkdirSync(dirC);
   const claude={agent:true,key:'claude',name:'Claude Code'};
   const zsh={shell:true,key:'zsh',name:'zsh'};
   const isCurrent=row=>row?.attrs?.bg==='#7777771a';
   const allRowIds=['ag-agA1','ag-agB1','ag-agB2','ag-agB3','sub-subB2'];
   try {
     state.set('layout','PA-Advanced');
     state.delete('files.agents');
     pr={role:'projects'};
     sp=[
       {id:'spA',name:'projA',machine:null,folder:dirA,active:false,tabs:[{id:'tA1',name:'Claude',active:true}]},
       {id:'spB',name:'projB',machine:null,folder:dirB,active:true,tabs:[{id:'tB1',name:'Claude 1',active:false},{id:'tB2',name:'Claude 2',active:false},{id:'tBSub',name:'Helper',active:false},{id:'tBFile',name:'README.md',active:true},{id:'tBShell',name:'zsh',active:false},{id:'tBSplit',name:'Split',active:false}]},
       {id:'spC',name:'projC',machine:null,folder:dirC,active:false,tabs:[{id:'tCFile',name:'NOTES.md',active:true}]},
     ];
     ps=[
       {pane:'pA1',tab:'tA1',terminal:'agA1',cwd:dirA,focused:true,program:claude,status:'idle',title:'Site dev'},
       {pane:'pB1',tab:'tB1',terminal:'agB1',cwd:dirB,focused:false,program:claude,status:'idle',title:'First B'},
       {pane:'pB2',tab:'tB2',terminal:'agB2',cwd:dirB,focused:false,program:claude,status:'idle',title:'VPN session'},
       {pane:'pSubB2',tab:'tBSub',terminal:'subB2',cwd:dirB,focused:false,program:claude,status:'working',title:'Helper'},
       {pane:'pBFile',tab:'tBFile',mod:'file-tab',focused:true},
       {pane:'pBShell',tab:'tBShell',terminal:'shB',cwd:dirB,focused:false,program:zsh,status:null,title:'zsh'},
       {pane:'pBSplitAg',tab:'tBSplit',terminal:'agB3',cwd:dirB,focused:false,program:claude,status:'idle',title:'Split B3'},
       {pane:'pBSplitFile',tab:'tBSplit',mod:'file-tab',focused:true},
       {pane:'pCFile',tab:'tCFile',mod:'file-tab',focused:true},
     ];
     ts=[
       {address:'agA1',state:'live',cwd:dirA,program:claude},
       {address:'agB1',state:'live',cwd:dirB,program:claude},
       {address:'agB2',state:'live',cwd:dirB,program:claude},
       {address:'agB3',state:'live',cwd:dirB,program:claude},
       {address:'subB2',state:'live',parent:'agB2',cwd:dirB,program:claude},
       {address:'shB',state:'live',cwd:dirB,program:zsh},
     ];
     ag=[
       {address:'agA1',pane:'pA1',space:'spA',space_name:'projA',tab:'tA1',status:'idle',program:claude,focused:true,pinned:false},
       {address:'agB1',pane:'pB1',space:'spB',space_name:'projB',tab:'tB1',status:'idle',program:claude,focused:false,pinned:false},
       {address:'agB2',pane:'pB2',space:'spB',space_name:'projB',tab:'tB2',status:'idle',program:claude,focused:false,pinned:false},
       {address:'agB3',pane:'pBSplitAg',space:'spB',space_name:'projB',tab:'tBSplit',status:'idle',program:claude,focused:false,pinned:false},
       {address:'subB2',pane:'pSubB2',space:'spB',space_name:'projB',tab:'tBSub',status:'working',program:claude,focused:false,pinned:false},
     ];
     const checkBoth=(inst,expectedId)=>{
       for (const view of ['projects','sessions']){
         state.set('projects.view.v1',view);
         const rendered=inst.render(cx);
         for (const id of allRowIds){
           const node=byId(rendered,id);
           if (!node){assert.notEqual(id,expectedId,`${view}: expected ${expectedId} to be rendered`);continue;}
           assert.equal(isCurrent(node),id===expectedId,`${view}: expected ${expectedId}, got ${id}=${isCurrent(node)}`);
         }
       }
     };

     // 1) Cold start without history: file-tab or empty pane/terminal/shown highlights NOTHING (never picks first agent)
     const fresh=new mod.namespace.Agents();fresh.init({},cx);await flush();
     for (const f of [
       {space:'spB',tab:'tBFile',pane:'pBFile',terminal:null,shown:null,agent:'agA1'},
       {space:'spB',tab:'tBFile',pane:null,terminal:null,shown:null,agent:'agB1'},
       {space:'spB',tab:'tBShell',pane:'pBShell',terminal:'shB',shown:null,agent:'agA1'},
     ]){
       focusNow=()=>f;
       checkBoth(fresh,null);
     }

     // 2) Cold start on a split tab (file-tab focused alongside agB3) highlights the split tab's agent
     focusNow=()=>({space:'spB',tab:'tBSplit',pane:'pBSplitFile',terminal:null,shown:null,agent:'agA1'});
     checkBoth(fresh,'ag-agB3');

     // 3) Confirmed space history (shared files.agents) takes priority over the split tab's own agent
     state.set('files.agents',{spB:'agB2'});
     checkBoth(fresh,'ag-agB2');
     state.delete('files.agents');

     // 4) Focusing agB2 remembers it as spB's last agent; switching to file-tab, shell, or split file-tab keeps agB2
     focusNow=()=>({space:'spB',tab:'tB2',pane:'pB2',terminal:'agB2',shown:null,agent:'agB2'});
     checkBoth(owner,'ag-agB2');
     for (const f of [
       {space:'spB',tab:'tBFile',pane:'pBFile',terminal:null,shown:null,agent:'agA1'},
       {space:'spB',tab:'tBShell',pane:'pBShell',terminal:'shB',shown:null,agent:'agA1'},
       {space:'spB',tab:'tBSplit',pane:'pBSplitFile',terminal:null,shown:null,agent:'agA1'},
     ]){
       focusNow=()=>f;
       checkBoth(owner,'ag-agB2');
     }

     // 5) Direct focus on sub-agent highlights subRow when unfolded and hides highlight (never moves to parent) when folded
     focusNow=()=>({space:'spB',tab:'tBSub',pane:'pSubB2',terminal:'subB2',shown:null,agent:'subB2'});
     checkBoth(owner,'sub-subB2');
     owner.folded.add('agB2');
     for (const view of ['projects','sessions']){
       state.set('projects.view.v1',view);
       const rendered=owner.render(cx);
       assert.equal(byId(rendered,'sub-subB2'),undefined);
       assert.equal(isCurrent(byId(rendered,'ag-agB2')),false);
     }
     owner.folded.delete('agB2');
     checkBoth(owner,'sub-subB2');

     // 6) Classic role: agents keeps subRow following focused().agent unchanged
     pr={role:'agents'};state.set('layout','PA-Light');
     const classic=new mod.namespace.Agents();classic.init({},cx);await flush();
     focusNow=()=>({space:'spB',tab:'tBFile',pane:'pBFile',terminal:null,shown:null,agent:'subB2'});
     assert.equal(byId(classic.render(cx),'sub-subB2').attrs.bg,'#777777');
     pr={role:'projects'};state.set('layout','PA-Advanced');

     // 7) Space with no agents at all (file-tab / empty pane / null focus) highlights nothing
     sp[1].active=false;sp[2].active=true;
     for (const f of [
       {space:'spC',tab:'tCFile',pane:'pCFile',terminal:null,shown:null,agent:'agA1'},
       {space:'spC',tab:'tCFile',pane:null,terminal:null,shown:null,agent:'agA1'},
       null,
     ]){
       focusNow=()=>f;
       checkBoth(owner,null);
     }
   } finally {
     owner.folded.delete('agB2');
     state.set('layout',savedLayout);
     state.set('projects.view.v1',savedView??'projects');
     if(savedFilesAgents===undefined)state.delete('files.agents');else state.set('files.agents',savedFilesAgents);
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;focusNow=savedFocus;calls.length=0;
   }
 });

 await test('A45: render never calls cx.notify or setShared across views and batches pending shared updates',async()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedView=state.get('projects.view.v1');
   const savedRoots=state.get('files.workspace-roots'),savedColors=state.get('space.colors'),savedCheckouts=state.get('projects.checkouts.v1');
   const savedChecking=rolesStorageOn;
   const missing='/home/test/.herdr/worktrees/project/render-old';
   const dirA=path.join(temp,'render-a'),dirB=path.join(temp,'render-b');
   fs.mkdirSync(dirA,{recursive:true});fs.mkdirSync(dirB,{recursive:true});
   let inRender=false;
   const sharedWrites=[];
   const renderCx={
     notify(){if(inRender)throw Error('cx.notify called during render');},
     stop_propagation(){},
     timer:{every(){},after(){}},
     focus_handle:()=>({focus(){}}),
     spawn:(fn,opts)=>spawnWithCancel(fn,opts,null),
   };
   const guardRender=fn=>{inRender=true;try{return fn();}finally{inRender=false;}};
   let inst,spacesView,pickerView,newMenuView;
   try {
     rolesStorageOn=true;
     state.delete('files.workspace-roots');
     state.delete('space.colors');
     state.set('projects.checkouts.v1',{[pathKey(null,repo)]:main});
     sp=[
       {id:'rMain',name:'main',machine:null,folder:repo,active:true,tabs:[{id:'tMain',name:'1'}]},
       {id:'rCold',name:'cold',machine:null,folder:'/home/test',active:false,tabs:[{id:'tCold',name:'1'}]},
     ];
     ps=[
       {pane:'pMain',tab:'tMain',terminal:'aMain',cwd:repo,program:{agent:true,key:'claude',name:'Claude'}},
       {pane:'pCold',tab:'tCold',terminal:'aCold',cwd:dirA,program:{agent:true,key:'codex',name:'Codex'}},
     ];
     ts=[
       {address:'aMain',state:'live',cwd:repo,program:{agent:true,key:'claude',name:'Claude'}},
       {address:'aCold',state:'live',cwd:dirA,program:{agent:true,key:'codex',name:'Codex'}},
     ];
     ag=[
       {address:'aMain',pane:'pMain',space:'rMain',space_name:'main',tab:'tMain',status:'idle',program:{agent:true,key:'claude',name:'Claude'},pinned:false},
       {address:'aCold',pane:'pCold',space:'rCold',space_name:'cold',tab:'tCold',status:'idle',program:{agent:true,key:'codex',name:'Codex'},pinned:false},
     ];
     pr={role:'projects'};
     inst=new mod.namespace.Agents();inst.init({},renderCx);await flush();
     spacesView=new spacesModule.namespace.Spaces();spacesView.init({},renderCx);
     pickerView=new pickerModule.namespace.Picker();pickerView.init({},renderCx);
     pr={role:'new-menu',space:'rMain'};
     newMenuView=new menu.namespace.default();newMenuView.init({},renderCx);
     pr={role:'projects'};

     // Introduce a new cold space + stale space color + missing managed worktree after init.
     sp.push({id:'rLate',name:'late',machine:null,folder:'/home/test',active:false,tabs:[{id:'tLate',name:'1'}]});
     sp.push({id:'rMiss',name:'old',machine:null,folder:missing,active:false,tabs:[]});
     ps.push({pane:'pLate',tab:'tLate',terminal:'aLate',cwd:dirB,program:{agent:true,key:'codex',name:'Codex'}});
     ts.push({address:'aLate',state:'live',cwd:dirB,program:{agent:true,key:'codex',name:'Codex'}});
     ag.push({address:'aLate',pane:'pLate',space:'rLate',space_name:'late',tab:'tLate',status:'idle',program:{agent:true,key:'codex',name:'Codex'},pinned:false});
     inst.projects.cache[pathKey(null,dirB)]={cwd:dirB,on:null,kind:'folder'};
     inst.projects.cache[pathKey(null,missing)]={cwd:missing,on:null,unavailable:true,retryAt:Date.now()+60000};
     state.set('space.colors',{stale:'ansi1'});

     setSharedHook=(k,v)=>{
       if(inRender)throw Error(`setShared(${k}) called during render`);
       sharedWrites.push(k);
     };
     for (const view of ['projects','sessions','archive']) {
       state.set('projects.view.v1',view);
       guardRender(()=>inst.render(renderCx));
     }
     guardRender(()=>spacesView.render(renderCx));
     guardRender(()=>pickerView.render(renderCx));
     pr={role:'new-menu',space:'rLate'};
     guardRender(()=>newMenuView.render(renderCx));
     pr={role:'projects'};

     // Before async flush: nothing written to shared during render.
     assert.deepEqual(sharedWrites,[]);
     await flush();

     // Batched updates: at most once per dirty key, and second render emits none.
     assert.equal(sharedWrites.filter(k=>k==='files.workspace-roots').length,1);
     assert.equal(sharedWrites.filter(k=>k==='space.colors').length,1);
     assert.equal(sharedWrites.filter(k=>k==='projects.checkouts.v1').length,1);
     assert.equal(state.get('files.workspace-roots').rLate,dirB);
     assert.ok(state.get('space.colors').rLate && !state.get('space.colors').stale);
     assert.equal(state.get('projects.checkouts.v1')[pathKey(null,missing)].inferred,true);

     sharedWrites.length=0;
     for (const view of ['projects','sessions','archive']) {
       state.set('projects.view.v1',view);
       guardRender(()=>inst.render(renderCx));
     }
     await flush();
     assert.deepEqual(sharedWrites,[]);
   } finally {
     const arc=archiveModule.namespace.archive;
     arc.disabled=true;arc.owner=null;arc.loaded=false;arc.journal=null;
     arc.copies.clear();arc.lastObservedTerms.clear();arc.pendingRenderSnapshots.length=0;arc.urgentObservePending=false;
     arc.loadState=null;arc.coreTask=null;arc.resolveTask=null;arc.writeState=null;arc.observeState=null;
     rolesStorageOn=savedChecking;
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedColors===undefined)state.delete('space.colors');else state.set('space.colors',savedColors);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     calls.length=0;
   }
 });

 await test('A45: archive observes and updates journal only from owner timer, notifying only on real changes',async()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedView=state.get('projects.view.v1');
   const savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1');
   const savedChecking=rolesStorageOn;
   const arc=archiveModule.namespace.archive;
   let inRender=false;
   const resetArc=()=>{
     arc.owner=null;arc.loaded=false;arc.loading=false;arc.journal=null;arc.text=null;arc.readOnly=false;arc.note=null;arc.dirty=false;arc.urgent=false;
     arc.writing=false;arc.writingPromise=null;arc.lastObserve=0;arc.mem={seen:new Set()};arc.lastSeen=new Map();arc.coreAt=Infinity;
     arc.copies.clear();arc.lastObservedTerms.clear();arc.pendingRenderSnapshots.length=0;arc.urgentObservePending=false;
     arc.loadState=null;arc.coreTask=null;arc.resolveTask=null;arc.writeState=null;arc.observeState=null;
   };
   const makeObsCx=()=>{
     const timers=[];
     const viewTasks=[];
     let notifyCount=0,closed=false;
     const c={
       get notifyCount(){return notifyCount;},
       resetNotify(){notifyCount=0;},
       get timers(){return timers;},
       notify(){if(inRender)throw Error('cx.notify called during render');if(closed)throw Error('View closed');notifyCount++;},
       stop_propagation(){},
       timer:{every:(ms,fn)=>{const entry={ms,fn};timers.push(entry);return {cancel(){}};},after(){}},
       focus_handle:()=>({focus(){}}),
       spawn:(fn,opts)=>{
         let done=false,cancelled=false,resolveFlush;
         const flushHandle=new Promise(r=>{resolveFlush=r;});
         const task={cancel(){cancelled=true;done=true;resolveFlush();},is_done:()=>done};
         if(opts?.owner!==null)viewTasks.push(task);
         Promise.resolve(fn(c)).then(r=>cancelled?new Promise(()=>{}):r).finally(()=>{done=true;resolveFlush();});
         pending.push(flushHandle);
         return task;
       },
       closeView(){closed=true;for(const t of viewTasks)t.cancel();},
     };
     return c;
   };
   const cx1=makeObsCx(),cx2=makeObsCx();
   let copy1,copy2;
   try {
     rolesStorageOn=true;
     resetArc();
     const arcDir=path.join(temp,'arc-proj');
     fs.mkdirSync(arcDir,{recursive:true});
     git(arcDir,'init','-q');
     git(arcDir,'-c','user.name=Test','-c','user.email=test@example.test','commit','--allow-empty','-qm','init');
     git(arcDir,'checkout','-qb','feat/a45');
     sp=[{id:'spArc',name:'arc-proj',machine:null,folder:arcDir,active:true,tabs:[{id:'tbArc',name:'Claude task',named:true}]}];
     ps=[{pane:'pArc',tab:'tbArc',terminal:'tArc',cwd:arcDir,branch:'feat/a45',program:{agent:true,key:'claude',name:'Claude'}}];
     ts=[{address:'tArc',pid:501,created_ms:1000,state:'live',cwd:arcDir,program:{key:'claude',agent:true,shell:false},foreground:{pid:502,name:'claude',argv:['claude'],cwd:arcDir},argv:['claude'],labels:{'herdr.space':'spArc','herdr.tab':'tbArc'},title:'Claude task'}];
     ag=[{address:'tArc',pane:'pArc',space:'spArc',space_name:'arc-proj',tab:'tbArc',status:'idle',program:{key:'claude',agent:true,name:'Claude'},pinned:false}];
     state.set('files.workspace-roots',{spArc:arcDir});
     state.delete('projects.checkouts.v1');
     pr={role:'projects'};
     setSharedHook=(k)=>{if(inRender)throw Error(`setShared(${k}) during render`);};

     copy1=new mod.namespace.Agents();copy1.init({},cx1);
     copy2=new mod.namespace.Agents();copy2.init({},cx2);
     await flush();
     assert.equal(arc.owner,copy1);
     assert.equal(arc.loaded,true);
     const timer1=cx1.timers.find(t=>t.ms===200);
     const timer2=cx2.timers.find(t=>t.ms===200);
     assert.ok(timer1&&timer2);

     // Initial core check settles coreState; steady-state owner timer tick does not notify when nothing changed.
     timer1.fn(cx1);await flush();
     cx1.resetNotify();cx2.resetNotify();
     timer1.fn(cx1);await flush();
     assert.equal(cx1.notifyCount,0);

     // Terminal vanishes: render on projects/archive MUST NOT observe, close, or notify.
     ps=[];ts=[];ag=[];
     for (const view of ['projects','archive']) {
       state.set('projects.view.v1',view);
       inRender=true;
       const rendered=copy1.render(cx1);
       inRender=false;
       assert.equal(nodes(rendered).filter(n=>String(n.attrs.id).startsWith('arc-tArc')).length,0);
     }
     assert.equal(cx1.notifyCount,0);

     // Owner timer observes vanished terminal, closes and enriches entry, and notifies.
     timer1.fn(cx1);await flush();
     assert.equal(cx1.notifyCount,1);
     const closedEntry=Object.values(arc.journal.entries).find(e=>e.address==='tArc');
     assert.equal(closedEntry?.state,'closed');
     assert.equal(closedEntry?.project,'arc-proj');
     assert.equal(closedEntry?.branch,'feat/a45');
     inRender=true;
     const arcTree=copy1.render(cx1);
     inRender=false;
     assert.ok(byId(arcTree,`arc-${closedEntry.key}`));

     // Non-owner copy's timer stays idle while owner lives, then takes over after owner closes.
     ts=[{address:'tArc2',pid:601,created_ms:2000,state:'live',cwd:arcDir,program:{key:'claude',agent:true,shell:false},foreground:{pid:602,name:'claude',argv:['claude'],cwd:arcDir},argv:['claude'],labels:{'herdr.space':'spArc','herdr.tab':'tbArc'},title:'Second'}];
     ps=[{pane:'pArc2',tab:'tbArc',terminal:'tArc2',cwd:arcDir,program:{agent:true,key:'claude',name:'Claude'}}];
     cx2.resetNotify();
     timer2.fn(cx2);await flush();
     assert.equal(cx2.notifyCount,0);
     assert.equal(Object.values(arc.journal.entries).some(e=>e.address==='tArc2'),false);

     await copy1.close(cx1);
     assert.equal(arc.owner,null);
     timer2.fn(cx2);await flush();
     assert.equal(arc.owner,copy2);
     assert.equal(cx2.notifyCount,1);
     assert.equal(Object.values(arc.journal.entries).some(e=>e.address==='tArc2'),true);
   } finally {
     setSharedHook=null;
     if(copy1)await copy1.close(cx1);
     if(copy2)await copy2.close(cx2);
     arc.disabled=true;resetArc();
     rolesStorageOn=savedChecking;
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     calls.length=0;
   }
 });

 await test('V46: ProjectTree.sync batches staggered Git checkouts across renders, preserves plain-folder unavailable, and protects verified cache from inferred',async()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr;
   const savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1');
   const projectsMod=await load(path.join(root,'mods/prodsovet/projects.js'));
   const proj=new projectsMod.namespace.ProjectTree();
   let notifyCount=0;
   const sharedWrites=[];
   const batchCx={
     notify(){notifyCount++;},
     timer:{every(){},after(){}},
     spawn:(fn)=>{
       let done=false,resolveFlush;
       const flushHandle=new Promise(r=>{resolveFlush=r;});
       Promise.resolve(fn(batchCx)).finally(()=>{done=true;resolveFlush();});
       pending.push(flushHandle);
       return {cancel(){},is_done:()=>done};
     },
   };
   const d1=path.join(temp,'batch-1'),d2=path.join(temp,'batch-2'),d3=path.join(temp,'batch-3'),dPlain=path.join(temp,'batch-plain');
   for (const d of [d1,d2,d3]) {
     fs.mkdirSync(d,{recursive:true});
     git(d,'init','-q');
     git(d,'-c','user.name=Test','-c','user.email=test@example.test','commit','--allow-empty','-qm','init');
   }
   fs.mkdirSync(dPlain,{recursive:true});
   try {
     state.delete('projects.checkouts.v1');
     state.set('files.workspace-roots',{b1:d1,b2:d2,b3:d3});
     sp=[
       {id:'b1',name:'b1',machine:null,folder:d1,tabs:[]},
       {id:'b2',name:'b2',machine:null,folder:d2,tabs:[]},
       {id:'b3',name:'b3',machine:null,folder:d3,tabs:[]},
     ];
     ps=[];ts=[];ag=[];
     const resolvers=new Map();
     execFixture=async (_cmd,args,opts)=>{
       if(args.includes('--show-toplevel')){
         await new Promise(resolve=>resolvers.set(opts.cwd,resolve));
       }
       const r=spawnSync('git',args,{cwd:opts.cwd,encoding:'utf8'});
       return {code:r.status??1,stdout:r.stdout??'',stderr:r.stderr??''};
     };
     setSharedHook=(k)=>{if(k==='projects.checkouts.v1')sharedWrites.push(k);};
     proj.init(batchCx);
     const fakeOwner={tree:()=>[],status:()=>element(),folded:new Set(),since:()=>0};
     const waitUntil=async(pred)=>{for(let i=0;i<20&&!pred();i++)await new Promise(r=>setImmediate(r));assert.ok(pred());};
     await waitUntil(()=>resolvers.size===2);

     // Staggered worker responses with render() + publishShared() in between must NOT split the Git batch.
     resolvers.get(d1)();
     await waitUntil(()=>Boolean(proj.cache[pathKey(null,d1)]?.repo) && resolvers.has(d3));
     proj.render(batchCx,fakeOwner,[],()=>[],false,theme(),[]);
     await Promise.resolve();
     assert.equal(sharedWrites.length,0,'worker 1 alone must not publish while worker 2 and 3 run');
     assert.equal(notifyCount,0);

     resolvers.get(d2)();
     await waitUntil(()=>Boolean(proj.cache[pathKey(null,d2)]?.repo));
     proj.render(batchCx,fakeOwner,[],()=>[],false,theme(),[]);
     await Promise.resolve();
     assert.equal(sharedWrites.length,0,'worker 2 + intermediate render must still hold batch');
     assert.equal(notifyCount,0);

     resolvers.get(d3)();
     await flush();
     assert.equal(sharedWrites.length,1,'all 3 staggered checkouts publish in a single batched setShared');
     assert.equal(notifyCount,1,'batch notifies once on completion');

     // 4a) Plain folder transitioning from kind:"folder" to unavailable while another worker is still in flight
     // + intermediate render() calling inferManaged() must keep unavailable immediately and after flush.
     const plainKey=pathKey(null,dPlain);
     const dOther=path.join(temp,'batch-other');
     fs.mkdirSync(dOther,{recursive:true});
     const otherKey=pathKey(null,dOther);
     sp.push({id:'bPlain',name:'plain',machine:null,folder:dPlain,branch:'new-branch',tabs:[]});
     sp.push({id:'bOther',name:'other',machine:null,folder:dOther,tabs:[]});
     state.set('files.workspace-roots',{...state.get('files.workspace-roots'),bPlain:dPlain,bOther:dOther});
     state.set('projects.checkouts.v1',{...state.get('projects.checkouts.v1'),[plainKey]:{cwd:dPlain,on:null,kind:'folder'}});
     proj.cache[plainKey]={cwd:dPlain,on:null,kind:'folder'};
     const twoResolvers=new Map();
     execFixture=async (_cmd,args,opts)=>{
       if(args.includes('--show-toplevel')){
         await new Promise(resolve=>twoResolvers.set(opts.cwd,resolve));
       }
       return {code:1,stdout:'',stderr:'permission denied'};
     };
     sharedWrites.length=0;
     proj.sync(batchCx);
     await waitUntil(()=>twoResolvers.size===2);
     // Worker 1 (plain folder) finishes with unavailable while worker 2 is still running.
     twoResolvers.get(dPlain)();
     await waitUntil(()=>proj.pendingSyncCache.has(plainKey));
     const midTree=proj.render(batchCx,fakeOwner,[],()=>[],false,theme(),[]);
     await Promise.resolve();
     assert.equal(proj.cache[plainKey].unavailable,true,'intermediate render/inferManaged must not overwrite fresh unavailable with old shared kind:folder');
     assert.ok(text(midTree).includes('Папка недоступна'),'unavailable badge must show immediately before second worker finishes');
     assert.equal(sharedWrites.length,0,'batch must still wait for second worker');

     // Worker 2 finishes: batch flushes both and keeps unavailable.
     twoResolvers.get(dOther)();
     await flush();
     assert.equal(sharedWrites.length,1);
     assert.equal(proj.cache[plainKey].unavailable,true);
     assert.equal(state.get('projects.checkouts.v1')[plainKey].unavailable,true);
     const plainTree=proj.render(batchCx,fakeOwner,[],()=>[],false,theme(),[]);
     assert.ok(text(plainTree).includes('Папка недоступна'));
     sp.pop();
     sp.pop();

     // Race: render stages inferred metadata, but verified Git identity arrives in shared before publish runs.
     execFixture=null;
     const missing='/home/test/.herdr/worktrees/batch-1/feat-x';
     const missingKey=pathKey(null,missing);
     sp.push({id:'bMiss',name:'feat-x',machine:null,folder:missing,tabs:[]});
     proj.cache[missingKey]={cwd:missing,on:null,unavailable:true,retryAt:Date.now()+60000};
     proj.render(batchCx,fakeOwner,[],()=>[],false,theme(),[]);
     assert.equal(proj.cache[missingKey].inferred,true);

     const verified={cwd:missing,on:null,root:missing,repo:d1+'/.git',main:d1,kind:'git',linked:true,branch:'real-verified'};
     state.set('projects.checkouts.v1',{...state.get('projects.checkouts.v1'),[missingKey]:verified});
     sharedWrites.length=0;
     await flush();
     assert.equal(sharedWrites.length,0,'stale inferred write must be cancelled when shared already holds verified identity');
     assert.equal(state.get('projects.checkouts.v1')[missingKey].branch,'real-verified');
     assert.equal(state.get('projects.checkouts.v1')[missingKey].inferred,undefined);
     assert.equal(proj.cache[missingKey].branch,'real-verified');
   } finally {
     execFixture=null;setSharedHook=null;
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     calls.length=0;
   }
 });

 await test('V46: fast session open/close between ticks, non-owner resume observe, stale resolver epoch, and cancelled write handoff',async()=>{
   const savedSp=sp,savedPs=ps,savedTs=ts,savedAg=ag,savedPr=pr,savedView=state.get('projects.view.v1');
   const savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1');
   const savedChecking=rolesStorageOn;
   const arc=archiveModule.namespace.archive;
   const A=await load(path.join(root,'mods/prodsovet/archive-model.js'));
   let inRender=false;
   const resetArc=()=>{
     arc.owner=null;arc.loaded=false;arc.loading=false;arc.journal=null;arc.text=null;arc.readOnly=false;arc.note=null;arc.dirty=false;arc.urgent=false;
     arc.writing=false;arc.writingPromise=null;arc.lastObserve=0;arc.mem={seen:new Set()};arc.lastSeen=new Map();arc.coreAt=Infinity;
     arc.copies.clear();arc.lastObservedTerms.clear();arc.pendingRenderSnapshots.length=0;arc.urgentObservePending=false;
     arc.loadState=null;arc.coreTask=null;arc.resolveTask=null;arc.writeState=null;arc.observeState=null;
     arc.resolving=false;arc.coreBusy=false;arc.resolverMissing=false;arc.resolverCheckedAt=0;
   };
   const makeObsCx=()=>{
     const timers=[];
     const viewTasks=[];
     let notifyCount=0,closed=false;
     const c={
       get notifyCount(){return notifyCount;},
       resetNotify(){notifyCount=0;},
       get timers(){return timers;},
       notify(){if(inRender)throw Error('cx.notify called during render');if(closed)throw Error('View closed');notifyCount++;},
       stop_propagation(){},
       timer:{every:(ms,fn)=>{timers.push({ms,fn});return {cancel(){}};},after(){}},
       focus_handle:()=>({focus(){}}),
       spawn:(fn,opts)=>{
         let done=false,cancelled=false,resolveFlush;
         const flushHandle=new Promise(r=>{resolveFlush=r;});
         const task={cancel(){cancelled=true;done=true;resolveFlush();},is_done:()=>done};
         if(opts?.owner!==null)viewTasks.push(task);
         Promise.resolve(fn(c)).then(r=>cancelled?new Promise(()=>{}):r).finally(()=>{done=true;resolveFlush();});
         pending.push(flushHandle);
         return task;
       },
       closeView(){closed=true;for(const t of viewTasks)t.cancel();},
     };
     return c;
   };
   const cx1=makeObsCx(),cx2=makeObsCx();
   let copy1,copy2;
   try {
     rolesStorageOn=true;
     resetArc();
     const fastDir=path.join(temp,'arc-fast');
     fs.mkdirSync(fastDir,{recursive:true});
     sp=[{id:'spFast',name:'arc-fast',machine:null,folder:fastDir,active:true,tabs:[{id:'tbFast',name:'Fast task',named:true}]}];
     ps=[];ts=[];ag=[];
     state.set('files.workspace-roots',{spFast:fastDir});
     state.set('projects.checkouts.v1',{[pathKey(null,fastDir)]:{cwd:fastDir,on:null,kind:'folder'}});
     pr={role:'projects'};
     setSharedHook=(k)=>{if(inRender)throw Error(`setShared(${k}) during render`);};

     copy1=new mod.namespace.Agents();copy1.init({},cx1);
     copy2=new mod.namespace.Agents();copy2.init({},cx2);
     await flush();
     const timer2=cx2.timers.find(t=>t.ms===200);

     // 1) Fast session opens during render and closes immediately BEFORE any timer tick runs.
     ps=[{pane:'pFast',tab:'tbFast',terminal:'tFast',cwd:fastDir,program:{agent:true,key:'claude',name:'Claude'}}];
     ts=[{address:'tFast',pid:701,created_ms:1000,state:'live',cwd:fastDir,program:{key:'claude',agent:true,shell:false},foreground:{pid:702,name:'claude',argv:['claude'],cwd:fastDir},argv:['claude'],labels:{'herdr.space':'spFast','herdr.tab':'tbFast'},title:'Fast task'}];
     ag=[{address:'tFast',pane:'pFast',space:'spFast',space_name:'arc-fast',tab:'tbFast',status:'idle',program:{key:'claude',agent:true,name:'Claude'},pinned:false}];
     cx1.resetNotify();cx2.resetNotify();
     inRender=true;
     copy1.render(cx1);
     inRender=false;
     assert.equal(cx1.notifyCount,0);
     // Session closes right after render, with zero timer ticks fired!
     ps=[];ts=[];ag=[];
     await flush();
     const fastClosed=Object.values(arc.journal.entries).find(e=>e.address==='tFast');
     assert.equal(fastClosed?.state,'closed');
     assert.ok(cx1.notifyCount>=1);
     assert.equal(cx2.notifyCount,0,'non-owner must not observe or notify');

     // 2) Stale resolver matched response (epoch bumped while awaiting resolver) must NOT trigger notify or flush.
     // Isolate liveKey as the sole resolver candidate so validateResponse accepts the response.
     const savedFastResolve={...fastClosed.resolve};
     fastClosed.resolve.final=true;
     const liveTk='/tEpoch/1000/1';
     const liveKey='/tEpoch/1000/1/1';
     arc.journal.entries[liveKey]={
       key:liveKey,tk:liveTk,gen:1,kind:'claude',address:'tEpoch',machine:null,state:'live',
       launchCwd:fastDir,agentCwd:fastDir,createdMs:1000,firstSeenMs:1000,agentEndedMs:null,terminalClosedMs:null,
       profile:null,agentPid:801,epoch:0,resolve:{tries:0,next:0,closedTried:false,final:false},
     };
     const resolverPath=path.join(temp,'app','mods','prodsovet','sessions.py');
     rolesDisk.set(resolverPath,'# stub');
     arc.resolverMissing=false;arc.resolverCheckedAt=0;
     let resolvedArgs=null;
     execFixture=async(cmd,args)=>{
       if(cmd==='python3'&&args[0]===resolverPath){
         const req=JSON.parse(args[1]);
         resolvedArgs=req;
         assert.deepEqual(req.entries.map(e=>e.entryId),[liveKey],'liveKey must be the sole candidate in resolver request');
         const response={version:req.version,requestId:req.requestId,results:{[liveKey]:{status:'matched',sessionId:'0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab',evidence:'process'}}};
         assert.ok(A.namespace.validateResponse(req,response),'resolver response must pass contract validation');
         // Epoch bumps while resolver process is running.
         arc.journal.entries[liveKey].epoch=1;
         return {code:0,stdout:JSON.stringify(response),stderr:''};
       }
       return {code:0,stdout:'',stderr:''};
     };
     const writesBefore=calls.filter(c=>c.write).length;
     cx1.resetNotify();
     arc.resolve(cx1,Date.now());
     await flush();
     assert.ok(resolvedArgs,'resolver must have run');
     assert.equal(arc.journal.entries[liveKey].resolve.next,0,'validated response must reach applyResolver rather than deferResolver');
     assert.equal(cx1.notifyCount,0,'stale matched response rejected by epoch must not notify');
     assert.equal(calls.filter(c=>c.write).length,writesBefore,'stale matched response must not flush');
     assert.equal(arc.journal.entries[liveKey].sessionId,undefined);
     fastClosed.resolve=savedFastResolve;

     // 3) Urgent observe from resume() on a non-owner copy routes to owner (copy1), not copy2.
     execFixture=async(cmd,args)=>{
       if(cmd==='herdr-app'){
         ps=[{pane:'pRes',tab:'tbFast',terminal:'tResumed',cwd:fastDir,program:{agent:true,key:'claude',name:'Claude'}}];
         ts=[{address:'tResumed',pid:851,created_ms:Date.now(),state:'live',cwd:fastDir,program:{key:'claude',agent:true,shell:false},foreground:{pid:852,name:'claude',argv:['claude'],cwd:fastDir},argv:['claude'],labels:{'herdr.space':'spFast','herdr.tab':'tbFast'},title:'Resumed'}];
         return {code:0,stdout:'',stderr:'bad-answer'};
       }
       return {code:0,stdout:'',stderr:''};
     };
     cx1.resetNotify();cx2.resetNotify();
     const urgentKey=fastClosed.key;
     arc.resume(urgentKey,cx2);
     await flush();
     assert.equal(cx1.notifyCount>=1,true,'owner executed urgent observe');
     assert.ok(arc.journal.marks[urgentKey]?.resumedBy,'owner urgent observe confirmed uncertain launch');

     // 4) Cancelled write during owner close releases ownership immediately and lets copy2 recover & flush.
     execFixture=null;
     let releaseHungWrite;
     const hungWriteStarted=new Promise(r=>{releaseHungWrite=r;});
     rolesWriteHook=async(p)=>{if(p.endsWith('archive.json'))await new Promise(()=>{});};
     arc.mark(true);
     arc.flush(cx1);
     await Promise.resolve();
     assert.equal(arc.writing,true);
     assert.ok(arc.writeState);

     // Simulate Herdr closing copy1 and cancelling copy1's tasks after 250ms while writeTextFile hangs.
     const closePromise=copy1.close(cx1);
     assert.equal(arc.owner,null,'owner must be released before awaiting hung writingPromise');
     await closePromise;
     cx1.closeView();
     assert.equal(arc.writeState.task.is_done(),true);

     // copy2 takes over, recovers cancelled writing state, observes a new terminal, and writes cleanly.
     rolesWriteHook=null;
     ts=[{address:'tAfter',pid:901,created_ms:3000,state:'live',cwd:fastDir,program:{key:'claude',agent:true,shell:false},foreground:{pid:902,name:'claude',argv:['claude'],cwd:fastDir},argv:['claude'],labels:{'herdr.space':'spFast','herdr.tab':'tbFast'},title:'After cancel'}];
     ps=[{pane:'pAfter',tab:'tbFast',terminal:'tAfter',cwd:fastDir,program:{agent:true,key:'claude',name:'Claude'}}];
     cx2.resetNotify();
     timer2.fn(cx2);
     await flush();
     assert.equal(arc.owner,copy2);
     assert.equal(arc.writing,false);
     assert.equal(Object.values(arc.journal.entries).some(e=>e.address==='tAfter'),true);
     assert.ok(rolesDisk.has(path.join(temp,'app','data','prodsovet','archive.json')));
     releaseHungWrite?.();

     // 5) Last copy closing while write is in flight and new dirty changes exist: bounded ~200ms final flush attempt.
     const afterTimers=[];
     const cxLast={
       ...cx2,
       timer:{every:cx2.timer.every,after:(ms,fn)=>{afterTimers.push({ms,fn});return {cancel(){}};}}
     };
     // Scenario A: first write finishes in time -> second dirty change is flushed before close resolves.
     let releaseFirstWrite;
     let writePhase=0;
     rolesWriteHook=async(p)=>{
       if(!p.endsWith('archive.json'))return;
       if(++writePhase===1)await new Promise(r=>{releaseFirstWrite=r;});
     };
     arc.mark(true);
     arc.flush(cxLast);
     await new Promise(r=>setImmediate(r));
     assert.equal(arc.writing,true);
     arc.setHidden(urgentKey,true,cxLast);
     assert.equal(arc.dirty,true);
     const lastCloseA=copy2.close(cxLast);
     assert.equal(arc.owner,null);
     releaseFirstWrite();
     await lastCloseA;
     const savedJson=JSON.parse(rolesDisk.get(path.join(temp,'app','data','prodsovet','archive.json')));
     assert.equal(savedJson.marks[urgentKey],'hidden','dirty change during in-flight write saved by last copy');

     // Scenario B: hung write never resolves -> ~200ms timer bounds close() without hanging.
     resetArc();
     rolesWriteHook=null;
     copy2=new mod.namespace.Agents();copy2.init({},cxLast);
     await flush();
     rolesWriteHook=async(p)=>{if(p.endsWith('archive.json'))await new Promise(()=>{});};
     arc.mark(true);
     arc.flush(cxLast);
     await new Promise(r=>setImmediate(r));
     arc.mark(true);
     afterTimers.length=0;
     let closedDone=false;
     const lastCloseB=copy2.close(cxLast).then(()=>{closedDone=true;});
     await new Promise(r=>setImmediate(r));
     assert.equal(closedDone,false);
     const deadline=afterTimers.find(t=>t.ms===200);
     assert.ok(deadline,'last copy close must schedule ~200ms deadline');
     deadline.fn();
     await lastCloseB;
     assert.equal(closedDone,true);
     copy2=null;
   } finally {
     execFixture=null;rolesWriteHook=null;setSharedHook=null;
     if(copy1)await copy1.close(cx1);
     if(copy2)await copy2.close(cx2);
     arc.disabled=true;resetArc();
     rolesStorageOn=savedChecking;
     sp=savedSp;ps=savedPs;ts=savedTs;ag=savedAg;pr=savedPr;
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     calls.length=0;
   }
 });

 await test('A46: indexed tree matches legacy tree across shapes and cross-space boundaries, and terminates on cycles',()=>{
   const {buildChildrenIndex}=mod.namespace;
   const legacyTree=(all,addr,lead=[],origin=null,projectSpaces=null)=>{
     const kids=all.filter(k=>k.parent===addr&&k.state==='live'&&(!projectSpaces||!projectSpaces.has(k.address)||projectSpaces.get(k.address)===origin));
     return kids.flatMap((k,i)=>{
       const last=i===kids.length-1;
       return [{t:k,lines:[...lead,last?'└':'├']},...legacyTree(all,k.address,[...lead,last?'':'│'],origin,projectSpaces)];
     });
   };
   const shape=rows=>plain(rows.map(r=>({addr:r.t.address,lines:r.lines})));
   const a=new mod.namespace.Agents();
   const shapes=[
     // Leaf / empty
     [{address:'r',state:'live',parent:null}],
     // Flat siblings + dead child ignored
     [{address:'r',state:'live',parent:null},{address:'c1',state:'live',parent:'r'},{address:'dead',state:'finished',parent:'r'},{address:'c2',state:'live',parent:'r'}],
     // Multi-branch deep tree
     [{address:'r',state:'live',parent:null},{address:'a',state:'live',parent:'r'},{address:'b',state:'live',parent:'r'},{address:'a1',state:'live',parent:'a'},{address:'a2',state:'live',parent:'a'},{address:'a2x',state:'live',parent:'a2'},{address:'b1',state:'live',parent:'b'}],
   ];
   for(const list of shapes){
     assert.deepEqual(shape(a.tree(list,'r')),shape(legacyTree(list,'r')));
   }
   // Cross-space boundary respected when projects mode is active.
   const cross=[{address:'r',state:'live',parent:null},{address:'same',state:'live',parent:'r'},{address:'other',state:'live',parent:'r'},{address:'unlisted',state:'live',parent:'r'}];
   a.projects={};
   a.projectSpaces=new Map([['r','sp1'],['same','sp1'],['other','sp2']]);
   assert.deepEqual(shape(a.tree(cross,'r')),shape(legacyTree(cross,'r',[],'sp1',a.projectSpaces)));
   assert.equal(buildChildrenIndex(cross).get('r').length,3);
   // Self-loop, 2-cycle, and 3-cycle terminate without duplicating nodes or dangling connectors.
   a.projects=null;a.projectSpaces=null;
   assert.deepEqual(shape(a.tree([{address:'s',state:'live',parent:'s'}],'s')),[]);
   assert.deepEqual(shape(a.tree([{address:'x',state:'live',parent:'y'},{address:'y',state:'live',parent:'x'}],'x')),[{addr:'y',lines:['└']}]);
   const tri=[{address:'r',state:'live',parent:null},{address:'a',state:'live',parent:'r'},{address:'b',state:'live',parent:'a'},{address:'c',state:'live',parent:'b'},{address:'d',state:'live',parent:'r'}];
   tri[1].parent='c'; // cycle a -> b -> c -> a detached from r; test starting from a
   assert.deepEqual(shape(a.tree(tri,'a')),[{addr:'b',lines:['└']},{addr:'c',lines:['','└']}]);
   // Per-render cache is cleared after render() so in-place mutation of `ts` is visible on next render.
   assert.equal(owner._childrenIndex,null);
   assert.equal(owner._treeCache,null);
 });

 await test('A46: render reads spaces, panes, terminals, and sessionNames at most once across PROJECTS, SESSIONS, and ARCHIVE',async()=>{
   const saved=[sp,ps,ts,ag,pr];
   const savedView=state.get('projects.view.v1'),savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1');
   const arc=archiveModule.namespace.archive;
   const A=await load(path.join(root,'mods/prodsovet/archive-model.js'));await A.evaluate();
   const savedArcDisabled=arc.disabled,savedArcLoaded=arc.loaded,savedArcJournal=arc.journal;
   try {
     sp=[];ps=[];ts=[];ag=[];pr={role:'projects'};
     const checkouts={};
     for(let p=0;p<5;p++){
       const sid=`snap-sp-${p}`,folder=`/snap/proj-${p}`,tabs=[];
       checkouts[pathKey(null,folder)]={repo:`${folder}/.git`,main:folder,root:folder,linked:false,branch:`b-${p}`};
       for(let i=0;i<3;i++){
         const tid=`snap-t-${p}-${i}`,addr=`snap-a-${p}-${i}`,pid=`snap-p-${p}-${i}`;
         const prog={agent:true,key:i%2?'codex':'claude',name:i%2?'Codex':'Claude'};
         const status=i===0?'working':i===1?'idle':'done';
         tabs.push({id:tid,name:`S${i}`,named:true,index:i});
         ps.push({pane:pid,tab:tid,terminal:addr,cwd:folder,program:prog,status,title:`T${i}`});
         ts.push({address:addr,state:'live',program:prog,parent:null,status,cwd:folder,created_ms:1000+p*10+i});
         ag.push({address:addr,pane:pid,space:sid,space_name:`proj-${p}`,tab:tid,status,program:prog,title:`T${i}`,pinned:false,seq:p*10+i});
         for(let h=0;h<2;h++){
           ts.push({address:`${addr}-h${h}`,state:'live',program:{agent:true,key:'claude',name:'Claude'},parent:addr,status:h===0?'working':'idle',cwd:folder,created_ms:2000});
         }
       }
       sp.push({id:sid,name:`proj-${p}`,named:false,machine:null,folder,active:p===0,tabs});
     }
     state.set('projects.checkouts.v1',checkouts);
     state.set('prodsovet.sessionNames.v1',{'snap-a-0-0':'Custom Zero'});
     const inst=new mod.namespace.Agents();inst.init({},cx);
     const now=Date.now();
     arc.disabled=false;arc.loaded=true;arc.journal=A.namespace.emptyJournal();
     for(let i=0;i<15;i++){
       const k=`/arc-${i}/1000/1/1`;
       arc.journal.entries[k]={key:k,tk:`/arc-${i}/1000/1`,gen:1,address:`arc-${i}`,kind:'claude',state:'closed',machine:null,rootKey:null,launchCwd:'/snap/proj-0',lastCwd:'/snap/proj-0',createdMs:now-5000-i,agentEndedMs:now-100-i,terminalClosedMs:now-100-i,tabName:`Closed ${i}`,reason:'exit'};
       if(i>=10)arc.journal.marks[k]='hidden';
     }
     const measure=(view,withRoots)=>{
       if(withRoots)state.set('files.workspace-roots',Object.fromEntries(sp.map(s=>[s.id,s.folder])));
       else state.delete('files.workspace-roots');
       state.set('projects.view.v1',view);
       const counts={spaces:0,panes:0,terminals:0,agents:0,machines:0,sessionNames:0,setShared:0};
       hostCallHook=(fn,arg)=>{
         if(fn in counts)counts[fn]++;
         else if(fn==='shared'&&arg==='prodsovet.sessionNames.v1')counts.sessionNames++;
       };
       setSharedHook=()=>{counts.setShared++;};
       try { inst.render(cx); } finally { hostCallHook=null;setSharedHook=null; }
       return counts;
     };
     for(const withNames of [true,false]){
       if(withNames)state.set('prodsovet.sessionNames.v1',{'snap-a-0-0':'Custom Zero'});
       else state.delete('prodsovet.sessionNames.v1');
       for(const withRoots of [true,false]){
         for(const view of ['projects','sessions','archive']){
           const c=measure(view,withRoots);
           assert.equal(c.spaces,1,`${view} (roots=${withRoots}, names=${withNames}) spaces`);
           assert.equal(c.panes,1,`${view} (roots=${withRoots}, names=${withNames}) panes`);
           assert.equal(c.terminals,1,`${view} (roots=${withRoots}, names=${withNames}) terminals`);
           assert.equal(c.agents,1,`${view} (roots=${withRoots}, names=${withNames}) agents`);
           assert.ok(c.machines<=(view==='projects'?1:0),`${view} (roots=${withRoots}, names=${withNames}) machines`);
           assert.equal(c.sessionNames,1,`${view} (roots=${withRoots}, names=${withNames}) sessionNames`);
           assert.equal(c.setShared,0,`${view} (roots=${withRoots}, names=${withNames}) setShared in render`);
         }
       }
     }
     await inst.close(cx);
   } finally {
     hostCallHook=null;setSharedHook=null;
     arc.disabled=savedArcDisabled;arc.loaded=savedArcLoaded;arc.journal=savedArcJournal;
     [sp,ps,ts,ag,pr]=saved;
     state.delete('prodsovet.sessionNames.v1');
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     tree=owner.render(cx);
   }
 });

 await test('A46: mascot sprite clock runs at <= 4 fps, pauses when hidden/archive/reduced-motion/folded, and limits animation on large lists',async()=>{
   const {SPRITE_INTERVAL_MS,SPRITE_ACTIVE_ONLY_THRESHOLD}=mod.namespace;
   assert.ok(SPRITE_INTERVAL_MS>=250,'sprite clock must not exceed 4 fps');
   const saved=[sp,ps,ts,ag,pr,width];
   const savedSettings=settingsNow,savedWindow=windowNow,savedLayout=layoutNow,savedFocus=focusNow;
   const savedView=state.get('projects.view.v1'),savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1');
   try {
     pr={role:'projects'};
     const timers=[];
     let notifies=0;
     const tcx={notify(){notifies++;},stop_propagation(){},timer:{every(ms,fn){timers.push({ms,fn});},after(){}},focus_handle:()=>({focus(){}}),spawn:cx.spawn};
     // 1) Visible, working card -> advances every tick.
     sp=[{id:'m1',name:'m1',named:true,machine:null,folder:'/m1',active:true,tabs:[{id:'mt1',name:'1',named:false,index:0}]}];
     ps=[{pane:'mp1',tab:'mt1',terminal:'ma1',cwd:'/m1',program:{agent:true,key:'codex',name:'Codex'},status:'working',focused:true}];
     ts=[{address:'ma1',state:'live',program:{agent:true,key:'codex',name:'Codex'},parent:null,status:'working',cwd:'/m1'}];
     ag=[{address:'ma1',pane:'mp1',space:'m1',space_name:'m1',tab:'mt1',status:'working',program:{agent:true,key:'codex',name:'Codex'},pinned:false,focused:true}];
     state.set('files.workspace-roots',{m1:'/m1'});
     state.set('projects.checkouts.v1',{[pathKey(null,'/m1')]:{repo:'/m1/.git',main:'/m1',root:'/m1',linked:false}});
     state.set('projects.view.v1','projects');
     const inst=new mod.namespace.Agents();inst.init({},tcx);
     assert.ok(!timers.some(t=>t.ms===100),'legacy 100 ms sprite timer must be gone');
     const spriteTimer=timers.find(t=>t.ms===SPRITE_INTERVAL_MS);
     assert.ok(spriteTimer,'250 ms sprite timer registered');
     inst.hasArt=true;
     focusNow=()=>({space:'m1',terminal:'ma1',agent:'ma1'});
     inst.render(tcx);
     notifies=0;const t0=inst.tick;
     spriteTimer.fn(tcx);
     assert.equal(notifies,1);assert.equal(inst.tick,t0+2,'working advances 2 frames on first 250 ms tick (2.5 avg)');
     spriteTimer.fn(tcx);
     assert.equal(notifies,2);assert.equal(inst.tick,t0+5,'working alternates +2/+3 frames');
     // Full working cycle preserves 1600 ms per 16 frames (32 ticks * 250 ms = 8000 ms = 5 * 16 = 80 frames).
     inst.tick=0;inst.spriteAcc=0;
     for(let i=0;i<32;i++)spriteTimer.fn(tcx);
     assert.equal(inst.tick,80,'working covers 80 frames (5 cycles) in 8000 ms => 1600 ms/cycle');
     // 2) Hidden window, hidden/missing sidebar, narrow sidebar, reduced motion -> no notify.
     windowNow=()=>({active:true,visible:false,platform:'linux'});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'hidden window');
     windowNow=()=>({active:true,visible:true,platform:'linux'});
     layoutNow=()=>({id:'root',children:[]});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'missing sidebar node');
     layoutNow=()=>null;
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'null layout');
     layoutNow=()=>({id:'sidebar',size:{px:340},visible:false});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'hidden sidebar');
     layoutNow=()=>({id:'sidebar',size:{px:100}});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'narrow sidebar');
     layoutNow=()=>({id:'sidebar',size:{px:340}});
     settingsNow=()=>({dark:true,reduced_motion:true});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'reduced_motion');
     settingsNow=()=>({dark:true,animations:false});
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'animations:false');
     settingsNow=()=>({dark:true});
     // 3) ARCHIVE tab -> no notify.
     state.set('projects.view.v1','archive');
     inst.render(tcx);
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'archive tab');
     state.set('projects.view.v1','projects');
     // 4) All projects folded -> no notify.
     inst.projects.folded.add(`project-${pathKey(null,'/m1/.git')}`);
     inst.render(tcx);
     notifies=0;spriteTimer.fn(tcx);assert.equal(notifies,0,'all projects folded');
     inst.projects.folded.clear();
     // 5) Idle-only -> 1/3 redraw rate and preserves 4800 ms per 16 frames (96 ticks * 250 ms = 24000 ms = 5 * 16 = 80 frames).
     ag[0].status='idle';ps[0].status='idle';ts[0].status='idle';
     inst.render(tcx);
     inst.beat=0;inst.tick=0;inst.spriteAcc=0;notifies=0;
     for(let i=0;i<96;i++)spriteTimer.fn(tcx);
     assert.equal(notifies,32,'idle breathes at 1/3 rate (32 redraws per 96 ticks)');
     assert.equal(inst.tick,80,'idle covers 80 frames (5 cycles) in 24000 ms => 4800 ms/cycle');
     // 6) Large list (> threshold): active/working animate, unfocused idle/done stay static.
     const total=SPRITE_ACTIVE_ONLY_THRESHOLD+4;
     sp=[];ps=[];ts=[];ag=[];
     const checkouts={},roots={};
     for(let i=0;i<total;i++){
       const sid=`big-${i}`,folder=`/big/${i}`,tid=`bt-${i}`,addr=`ba-${i}`,pid=`bp-${i}`;
       const status=i===1?'working':i===2?'done':'idle';
       sp.push({id:sid,name:`big-${i}`,named:true,machine:null,folder,active:i===0,tabs:[{id:tid,name:'1',named:false,index:0}]});
       ps.push({pane:pid,tab:tid,terminal:addr,cwd:folder,program:{agent:true,key:'codex',name:'Codex'},status,focused:i===0});
       ts.push({address:addr,state:'live',program:{agent:true,key:'codex',name:'Codex'},parent:null,status,cwd:folder});
       ag.push({address:addr,pane:pid,space:sid,space_name:`big-${i}`,tab:tid,status,program:{agent:true,key:'codex',name:'Codex'},pinned:false,focused:i===0});
       roots[sid]=folder;checkouts[pathKey(null,folder)]={repo:`${folder}/.git`,main:folder,root:folder,linked:false};
     }
     state.set('files.workspace-roots',roots);
     state.set('projects.checkouts.v1',checkouts);
     inst.projects.cache={...checkouts};
     focusNow=()=>({space:'big-0',terminal:'ba-0',agent:'ba-0'});
     const leftOf=(rendered,id)=>nodes(byId(rendered,id)).find(n=>n.attrs.path?.includes('codex-')).attrs.left;
     inst.tick=0;const r0=inst.render(tcx);
     inst.tick=3;const r3=inst.render(tcx);
     assert.notEqual(leftOf(r0,'ag-ba-0'),leftOf(r3,'ag-ba-0'),'focused card animates on large list');
     assert.notEqual(leftOf(r0,'ag-ba-1'),leftOf(r3,'ag-ba-1'),'working card animates on large list');
     assert.equal(leftOf(r0,'ag-ba-2'),leftOf(r3,'ag-ba-2'),'unfocused done card stays static on large list');
     assert.equal(leftOf(r0,'ag-ba-5'),leftOf(r3,'ag-ba-5'),'unfocused idle card stays static on large list');
     // Reduced motion freezes even the focused card.
     settingsNow=()=>({dark:true,reduced_motion:true});
     inst.tick=0;const rm0=inst.render(tcx);
     inst.tick=4;const rm4=inst.render(tcx);
     assert.equal(leftOf(rm0,'ag-ba-0'),leftOf(rm4,'ag-ba-0'),'reduced_motion freezes focused card');
     await inst.close(tcx);
   } finally {
     settingsNow=savedSettings;windowNow=savedWindow;layoutNow=savedLayout;focusNow=savedFocus;
     [sp,ps,ts,ag,pr,width]=saved;
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     tree=owner.render(cx);
   }
 });

 await test('A46: ARCHIVE updates lastAgentBySpace on real agent focus so returning to PROJECTS on a file tab highlights the focused agent',async()=>{
   const saved=[sp,ps,ts,ag,pr];
   const savedFocus=focusNow,savedView=state.get('projects.view.v1'),savedLayout=state.get('layout'),savedRoots=state.get('files.workspace-roots'),savedCheckouts=state.get('projects.checkouts.v1'),savedFilesAgents=state.get('files.agents');
   const isCurrent=row=>row?.attrs?.bg==='#7777771a';
   try {
     state.set('layout','PA-Advanced');
     pr={role:'projects'};
     sp=[{id:'hs',name:'proj',named:true,machine:null,folder:'/hs',active:true,tabs:[{id:'ta',name:'A',named:true,index:0},{id:'tb',name:'B',named:true,index:1},{id:'tf',name:'notes.md',named:true,index:2}]}];
     ps=[
       {pane:'pa',tab:'ta',terminal:'aa',cwd:'/hs',program:{agent:true,key:'codex',name:'Codex'},status:'idle'},
       {pane:'pb',tab:'tb',terminal:'ab',cwd:'/hs',program:{agent:true,key:'claude',name:'Claude'},status:'idle'},
       {pane:'pf',tab:'tf',mod:'file-tab'},
     ];
     ts=[
       {address:'aa',state:'live',program:{agent:true,key:'codex',name:'Codex'},parent:null,status:'idle',cwd:'/hs'},
       {address:'ab',state:'live',program:{agent:true,key:'claude',name:'Claude'},parent:null,status:'idle',cwd:'/hs'},
     ];
     ag=[
       {address:'aa',pane:'pa',space:'hs',space_name:'proj',tab:'ta',status:'idle',program:{agent:true,key:'codex',name:'Codex'},pinned:false},
       {address:'ab',pane:'pb',space:'hs',space_name:'proj',tab:'tb',status:'idle',program:{agent:true,key:'claude',name:'Claude'},pinned:false},
     ];
     state.set('files.workspace-roots',{hs:'/hs'});
     state.set('projects.checkouts.v1',{[pathKey(null,'/hs')]:{repo:'/hs/.git',main:'/hs',root:'/hs',linked:false}});
     state.delete('files.agents');
     const inst=new mod.namespace.Agents();inst.init({},cx);
     // 1) PROJECTS focused on A -> remembers A.
     state.set('projects.view.v1','projects');
     focusNow=()=>({space:'hs',terminal:'aa',pane:'pa',tab:'ta',agent:'aa'});
     inst.render(cx);
     assert.equal(inst.lastAgentBySpace.get('hs'),'aa');
     // 2) Switch to ARCHIVE and focus B (even while stale agent:'aa') -> updates lastAgentBySpace to B.
     state.set('projects.view.v1','archive');
     focusNow=()=>({space:'hs',terminal:'ab',pane:'pb',tab:'tb',agent:'aa'});
     inst.render(cx);
     assert.equal(inst.lastAgentBySpace.get('hs'),'ab');
     // 3) Switch back to PROJECTS while focusing file-tab (Herdr reports focused().agent as first item 'aa') -> B stays highlighted.
     state.set('projects.view.v1','projects');
     focusNow=()=>({space:'hs',pane:'pf',tab:'tf',agent:'aa'});
     const rendered=inst.render(cx);
     assert.equal(isCurrent(byId(rendered,'ag-aa')),false,'stale agent A must not be highlighted');
     assert.equal(isCurrent(byId(rendered,'ag-ab')),true,'agent B focused during ARCHIVE must be highlighted');
     await inst.close(cx);
   } finally {
     focusNow=savedFocus;[sp,ps,ts,ag,pr]=saved;
     if(savedLayout===undefined)state.delete('layout');else state.set('layout',savedLayout);
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     if(savedRoots===undefined)state.delete('files.workspace-roots');else state.set('files.workspace-roots',savedRoots);
     if(savedCheckouts===undefined)state.delete('projects.checkouts.v1');else state.set('projects.checkouts.v1',savedCheckouts);
     if(savedFilesAgents===undefined)state.delete('files.agents');else state.set('files.agents',savedFilesAgents);
     tree=owner.render(cx);
   }
 });

 await test('A47: git project header uses main checkout space.named, keeps tooltip and worktree intact, and resets to folder name',()=>{
   const namedEntry=(id,cwd,meta,{named=false,name='',label=id}={})=>({space:{id,machine:null,named,name,tabs:[]},cwd,meta,label,members:[]});
   // Unnamed git project falls back to folder name.
   assert.equal(projectGroups([namedEntry('m',repo,main,{named:false,name:'~'})])[0].name,'project');
   assert.equal(projectGroups([entry('m',repo,main)])[0].name,'project');
   // Named main checkout overrides folder name, regardless of entry order relative to worktree.
   assert.equal(projectGroups([namedEntry('m',repo,main,{named:true,name:'My Project'})])[0].name,'My Project');
   assert.equal(projectGroups([namedEntry('w',wt,linked,{named:true,name:'WT Label'}),namedEntry('m',repo,main,{named:true,name:'My Project'})])[0].name,'My Project');
   // Multiple spaces in main checkout: skips unnamed, picks first named deterministically.
   assert.equal(projectGroups([namedEntry('m1',repo,main,{named:false,name:'project'}),namedEntry('m2',repo,main,{named:true,name:'Second'})])[0].name,'Second');
   assert.equal(projectGroups([namedEntry('m1',repo,main,{named:true,name:'First'}),namedEntry('m2',repo,main,{named:true,name:'Second'})])[0].name,'First');
   // Reset (named: false or empty/whitespace name) restores folder name.
   assert.equal(projectGroups([namedEntry('m',repo,main,{named:false,name:'My Project'})])[0].name,'project');
   assert.equal(projectGroups([namedEntry('m',repo,main,{named:true,name:''})])[0].name,'project');
   assert.equal(projectGroups([namedEntry('m',repo,main,{named:true,name:'   '})])[0].name,'project');
   assert.equal(projectGroups([namedEntry('m1',repo,main,{named:true,name:'   '}),namedEntry('m2',repo,main,{named:true,name:'Real'})])[0].name,'Real');
   // Worktree space name never overrides the git project name (with or without main checkout).
   assert.equal(projectGroups([namedEntry('m',repo,main),namedEntry('w',wt,linked,{named:true,name:'WT Only'})])[0].name,'project');
   assert.equal(projectGroups([namedEntry('w',wt,linked,{named:true,name:'WT Only'})])[0].name,'project');
   // Non-git folder keeps e.label unchanged.
   const folderMeta={cwd:'/tmp/notes',on:null,kind:'folder'};
   assert.equal(projectGroups([namedEntry('f','/tmp/notes',folderMeta,{named:false,name:'notes',label:'notes'})])[0].name,'notes');
   assert.equal(projectGroups([namedEntry('f','/tmp/notes',folderMeta,{named:true,name:'Custom Notes',label:'Custom Notes'})])[0].name,'Custom Notes');
   assert.equal(projectGroups([namedEntry('f','/tmp/notes',undefined,{named:false,name:'~',label:'~'})])[0].name,'~');
   // Rendered tree: header reflects renamed main space, tooltip keeps folder path, worktree header keeps branch.
   const savedMain={named:sp[0].named,name:sp[0].name};
   const savedWt={named:sp[1].named,name:sp[1].name};
   const savedView=state.get('projects.view.v1');
   const savedBranches=ps.map(p=>p.branch);
   try {
     state.set('projects.view.v1','projects');
     sp[0].named=true;sp[0].name='Renamed Project';
     sp[1].named=true;sp[1].name='Renamed Worktree';
     const rendered=owner.render(cx);
     const projRow=byId(rendered,pid);
     assert.ok(projRow);
     assert.ok(text(projRow).includes('Renamed Project'));
     const titleNode=nodes(projRow).find(n=>n.attrs.tooltip&&text(n)==='Renamed Project');
     assert.ok(titleNode,'project title node with tooltip should exist');
     assert.ok(String(titleNode.attrs.tooltip).includes(repo),'project header tooltip must still include folder path');
     const wtRow=byId(rendered,cid);
     assert.ok(wtRow);
     assert.ok(text(wtRow).includes('feature/dashboard'));
     assert.ok(!text(wtRow).includes('Renamed Worktree'));
     assert.ok(!text(wtRow).includes('Renamed Project'));
     const mainPane=ps.find(p=>p.cwd===repo), worktreePanes=ps.filter(p=>p.cwd===wt);
     mainPane.branch='live-main';
     worktreePanes.forEach(p=>p.branch='(detached)');
     const liveTree=owner.render(cx);
     assert.ok(nodes(byId(liveTree,pid)).some(n=>String(n.attrs.tooltip).includes('live-main')));
     assert.ok(text(byId(liveTree,cid)).includes('(detached)'));
     worktreePanes.forEach(p=>p.branch=null);
     assert.ok(text(byId(owner.render(cx),cid)).includes(path.basename(wt)));
     // Reset via named=false restores folder name in rendered header.
     sp[0].named=false;sp[0].name='~';
     const resetTree=owner.render(cx);
     const resetRow=byId(resetTree,pid);
     assert.ok(text(resetRow).includes('project'));
     assert.ok(!text(resetRow).includes('Renamed Project'));
   } finally {
     sp[0].named=savedMain.named;sp[0].name=savedMain.name;
     sp[1].named=savedWt.named;sp[1].name=savedWt.name;
     ps.forEach((p,i)=>p.branch=savedBranches[i]);
     if(savedView===undefined)state.delete('projects.view.v1');else state.set('projects.view.v1',savedView);
     tree=owner.render(cx);
   }
 });

 await test('OPEN PROJECT lists Pi alongside other agents with Herdr icon, and Pi uses ansi2 across agency and project-ui without claiming a mascot',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture,savedTheme=themeFixture,savedSettings=settingsNow,savedLayout=state.get('layout');
   state.set('layout','PA-Advanced');
   const nightTheme={
     background:'#050705',foreground:'#f3f4ef',muted:'#969b92',dim:'#767f7a',border:'#292a29',
     surface:'#0a0c0a',popover:'#0a0c0a',raised:'#141813',hover:'#0d100d',input:'#464745',
     accent:'#f3f4ef',solid:'#f3f4ef',solid_foreground:'#000000',working:'#ffad55',blocked:'#ff8176',done:'#7ee7ad',
     ansi2:'#7ee7ad',ansi3:'#ffad55',ansi4:'#a6bbff',ansi5:'#cc9bfa',ansi6:'#85dee7',
   };
   const dayTheme={
     ...nightTheme,background:'#f3f4ef',foreground:'#0b0d0b',
     ansi2:'#13705a',ansi3:'#9a5300',ansi4:'#2c5fc8',ansi5:'#7a3fb8',ansi6:'#16707c',
   };
   try {
     // Keep AGENT_ANSI identical in agency.js and project-ui.js.
     const agencySrc=fs.readFileSync(path.join(root,'mods/prodsovet/agency.js'),'utf8');
     const uiSrc=fs.readFileSync(path.join(root,'mods/prodsovet/project-ui.js'),'utf8');
     const ansiRe=/const AGENT_ANSI = \{[^}]+\};/;
     assert.equal(agencySrc.match(ansiRe)?.[0],uiSrc.match(ansiRe)?.[0]);

     const {artKind,accentKind}=creaturesModule.namespace;
     const {accentOf}=agencyModule.namespace;
     const {tint,hasMascot}=projectUiModule.namespace;
     assert.equal(artKind('pi'),'other');
     assert.equal(hasMascot('pi'),false);
     assert.equal(accentKind('pi'),'pi');
     assert.equal(accentKind('PI'),'pi');
     assert.equal(accentKind('pi-coding-agent'),'pi');
     assert.equal(accentKind('agy'),'gemini');
     assert.equal(accentKind('antigravity'),'gemini');
     assert.equal(accentKind('antigravity-cli'),'gemini');
     assert.equal(accentKind('unknown'),'other');
     assert.equal(accentKind('constructor'),'other');

     // Own dark theme (PA-Advanced-Night): Pi uses ansi2 instead of falling back to agentAccents.other.
     themeFixture=nightTheme;
     settingsNow=()=>({dark:true,theme_dark:'PA-Advanced-Night',theme_light:'PA-Advanced-Day'});
     assert.equal(accentOf({key:'pi'},nightTheme),nightTheme.ansi2);
     assert.equal(accentOf({key:'pi-coding-agent'},nightTheme),nightTheme.ansi2);
     assert.equal(tint(nightTheme,'pi'),nightTheme.ansi2);
     assert.equal(tint(nightTheme,'pi-coding-agent'),nightTheme.ansi2);
     for (const other of ['claude','codex','gemini','hermes','other']) {
       assert.notEqual(tint(nightTheme,'pi'),tint(nightTheme,other),`pi color must differ from ${other} on dark theme`);
     }

     // Own light theme (PA-Advanced-Day): Pi uses light ansi2.
     themeFixture=dayTheme;
     settingsNow=()=>({dark:false,theme_dark:'PA-Advanced-Night',theme_light:'PA-Advanced-Day'});
     assert.equal(accentOf({key:'pi'},dayTheme),dayTheme.ansi2);
     assert.equal(tint(dayTheme,'pi'),dayTheme.ansi2);

     // External theme: Pi still uses theme ansi2.
     const extTheme={...nightTheme,ansi2:'#a6e3a1',ansi3:'#f9e2af',ansi4:'#89b4fa',ansi5:'#f5c2e7',ansi6:'#94e2d5'};
     themeFixture=extTheme;
     settingsNow=()=>({dark:true,theme_dark:'Catppuccin-Mocha',theme_light:'Catppuccin-Latte'});
     assert.equal(accentOf({key:'pi'},extTheme),extTheme.ansi2);
     assert.equal(tint(extTheme,'pi'),extTheme.ansi2);

     // OPEN PROJECT 03 ROLES includes Pi from knownAgents() with icons/pi.svg and ansi2 color.
     // Use a local task list so stale never-resolving promises left in global `pending` by earlier archive tests cannot block here.
     const localPending=[];
     const localCx={
       notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),
       spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done};},
     };
     const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};

     themeFixture=nightTheme;
     settingsNow=()=>({dark:true,theme_dark:'PA-Advanced-Night',theme_light:'PA-Advanced-Day'});
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{pi:'helper'},projects:{}})+'\n');
     knownAgentsFixture=()=>[
       {key:'claude',name:'Claude Code',icon:'icons/claude.svg',tint:false,run:['claude'],installed:true},
       {key:'codex',name:'Codex',icon:'icons/codex.svg',tint:true,run:['codex'],installed:true},
       {key:'agy',name:'Antigravity',icon:'icons/antigravity.svg',tint:false,run:['agy'],installed:true},
       {key:'hermes',name:'Hermes',icon:'icons/hermes.svg',tint:true,run:['hermes'],installed:true},
       {key:'pi',name:'Pi',icon:'icons/pi.svg',tint:true,run:['pi'],installed:true},
     ];
     pr={role:'open-project'};
     const dialog=new openerModule.namespace.default();dialog.init({},localCx);await flushLocal();
     const ui=dialog.render();
     for (const key of ['claude','codex','agy','hermes','pi']) {
       assert.ok(byId(ui,`open-project-role-${key}`),`missing role row for ${key}`);
     }
     const piRow=byId(ui,'open-project-role-pi');
     assert.ok(text(piRow).includes('Pi'));
     assert.ok(text(piRow).includes('по умолчанию: Помощник'));
     const piIcon=nodes(piRow).find(el=>el.attrs.path==='icons/pi.svg');
     assert.ok(piIcon,'expected icons/pi.svg in Pi role row');
     assert.equal(piIcon.attrs.text_color,nightTheme.ansi2);
     dialog.close();

     // Also appears from defaults even if knownAgents() omits Pi, and alias pi-coding-agent maps to open-project-role-pi.
     knownAgentsFixture=()=>[];
     const dDefaults=new openerModule.namespace.default();dDefaults.init({},localCx);await flushLocal();
     assert.ok(byId(dDefaults.render(),'open-project-role-pi'));
     dDefaults.close();

     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:1,defaults:{},projects:{}})+'\n');
     knownAgentsFixture=()=>[{key:'pi-coding-agent',name:'Pi',icon:'icons/pi.svg',tint:true,run:['pi'],installed:true}];
     const dAlias=new openerModule.namespace.default();dAlias.init({},localCx);await flushLocal();
     assert.ok(byId(dAlias.render(),'open-project-role-pi'));
     dAlias.close();
   } finally {
     rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;knownAgentsFixture=savedKnown;themeFixture=savedTheme;settingsNow=savedSettings;
     if(savedLayout===undefined)state.delete('layout');else state.set('layout',savedLayout);
   }
 });

 await test('HPS-A56: OPEN PROJECT multi-role toggles, model/effort/suggestions, validation, launch argv & caption',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture,savedMachines=machineList;
   const localPending=[];
   const localCx={
     notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),
     spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done};},
   };
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const projDir=path.join(temp,'a56-proj');
   const plainDir=path.join(temp,'a56-single');
   const prefillDir=path.join(temp,'a56-prefill');
   fs.mkdirSync(projDir);fs.mkdirSync(plainDir);fs.mkdirSync(prefillDir);
   const realProj=fs.realpathSync(projDir);
   const realPlain=fs.realpathSync(plainDir);
   const realPrefill=fs.realpathSync(prefillDir);
   try {
     knownAgentsFixture=()=>[
       {key:'claude',name:'Claude',run:['claude'],installed:true},
       {key:'hermes',name:'Hermes',run:['hermes'],installed:true},
     ];
     machineList=[{name:null,layout:'ready'},{name:'vps',layout:'ready'}];
     rolesDisk.set(rolesJsonPath(),JSON.stringify({
       version:2,
       defaults:{},
       projects:{
         [realPrefill]:{
           claude:{
             roles:['orchestrator','helper'],
             models:{orchestrator:{model:'claude-opus-5-6',effort:'high'}},
           },
         },
       },
     })+'\n');
     pr={role:'open-project'};

     // 1) Multi-role toggles, suggestion chip fills input, effort toggles off on second click,
     //    hermes shows no effort buttons, and caption previews primary role model + effort.
     const d=new openerModule.namespace.default();d.init({},localCx);await flushLocal();
     byId(d.render(),'open-project-role-claude-orchestrator').events.on_click({},localCx);
     byId(d.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     let ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-orchestrator-config'));
     assert.ok(byId(ui,'open-project-role-claude-helper-config'));
     assert.equal(byId(ui,'open-project-role-claude-reviewer-config'),undefined);

     // Suggestions limited to <= 5 and clicking one fills the input state
     assert.ok(byId(ui,'open-project-role-claude-orchestrator-suggest-0'));
     assert.equal(byId(ui,'open-project-role-claude-orchestrator-suggest-5'),undefined);
     byId(ui,'open-project-role-claude-orchestrator-suggest-0').events.on_click({},localCx);
     assert.equal(d.ensureRoleInput('claude','orchestrator').value(),'claude-opus-5-6');

     // Effort selects then clears on second click
     byId(d.render(),'open-project-role-claude-orchestrator-effort-high').events.on_click({},localCx);
     assert.equal(d.roleDraft.get('claude').models.orchestrator.effort,'high');
     byId(d.render(),'open-project-role-claude-orchestrator-effort-high').events.on_click({},localCx);
     assert.equal(d.roleDraft.get('claude').models.orchestrator.effort,undefined);
     byId(d.render(),'open-project-role-claude-orchestrator-effort-high').events.on_click({},localCx);

     // Helper gets a secondary model (launchSpec/caption still pick primaryRole = orchestrator)
     byId(d.render(),'open-project-role-claude-helper-suggest-1').events.on_click({},localCx);
     assert.equal(d.ensureRoleInput('claude','helper').value(),'claude-sonnet-5-6');

     // Caption shows selected agent + primary model + effort
     byId(d.render(),'project-agent-claude').events.on_click({},localCx);
     assert.ok(text(d.render()).includes('Откроется с: Claude · claude-opus-5-6 · high'));

     // Hermes has no effort buttons
     byId(d.render(),'open-project-role-hermes-helper').events.on_click({},localCx);
     ui=d.render();
     assert.ok(byId(ui,'open-project-role-hermes-helper-config'));
     assert.equal(nodes(ui).some(el=>String(el.attrs.id).startsWith('open-project-role-hermes-helper-effort-')),false);

     // "Unassigned" clears all roles and collapses model sub-rows
     byId(ui,'open-project-role-hermes-none').events.on_click({},localCx);
     ui=d.render();
     assert.equal(byId(ui,'open-project-role-hermes-helper-config'),undefined);
     assert.deepEqual(plain(d.roleDraft.get('hermes').roles),[]);
     assert.equal(d.roleDraft.get('hermes').none,true);

     // Save project + launch first session with model/effort flags
     d.path=projDir;calls.length=0;d.submit(localCx);await flushLocal();
     const savedProj=JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realProj];
     assert.deepEqual(savedProj.claude,{
       roles:['orchestrator','helper'],
       models:{
         orchestrator:{model:'claude-opus-5-6',effort:'high'},
         helper:{model:'claude-sonnet-5-6'},
       },
     });
     assert.equal(savedProj.hermes,null);
     const create=calls.find(c=>c.name==='space.new');
     assert.ok(create);
     assert.deepEqual(plain(create.args.argv),['claude','--model','claude-opus-5-6','--effort','high']);
     d.close();

     // 2) Single role without model saves as string and launches without flags; caption omits model
     const d2=new openerModule.namespace.default();d2.init({},localCx);await flushLocal();
     byId(d2.render(),'open-project-role-claude-reviewer').events.on_click({},localCx);
     byId(d2.render(),'project-agent-claude').events.on_click({},localCx);
     const cap2=text(d2.render());
     assert.ok(cap2.includes('Откроется с: Claude;'));
     assert.ok(!cap2.includes('Claude ·'));
     d2.path=plainDir;calls.length=0;d2.submit(localCx);await flushLocal();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realPlain].claude,'reviewer');
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude']);
     d2.close();

     // 3) Invalid model shows error under the form, writes nothing, and never opens a space
     const d3=new openerModule.namespace.default();d3.init({},localCx);await flushLocal();
     byId(d3.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     const badInput=d3.ensureRoleInput('claude','helper');
     badInput.set_value('bad;rm');badInput.events.change({},localCx);
     byId(d3.render(),'open-project-role-hermes-helper').events.on_click({},localCx);
     const beforeBad=rolesDisk.get(rolesJsonPath());
     d3.path=plainDir;calls.length=0;d3.submit(localCx);await flushLocal();
     assert.ok(d3.error);
     assert.equal(rolesDisk.get(rolesJsonPath()),beforeBad);
     assert.equal(calls.some(c=>c.write||c.name==='space.new'||c.name==='space.select'||'close' in c),false);
     d3.close();

     // 4) Choosing an existing configured folder prefills roles/models/inputs and previews model in caption
     const d4=new openerModule.namespace.default();d4.init({},localCx);await flushLocal();
     d4.input.set_value(prefillDir);d4.input.events.change({},localCx);await flushLocal();
     const ui4=d4.render();
     assert.ok(byId(ui4,'open-project-role-claude-orchestrator-config'));
     assert.ok(byId(ui4,'open-project-role-claude-helper-config'));
     assert.equal(d4.ensureRoleInput('claude','orchestrator').value(),'claude-opus-5-6');
     assert.equal(d4.roleDraft.get('claude').models.orchestrator.effort,'high');
     byId(ui4,'project-agent-claude').events.on_click({},localCx);
     assert.ok(text(d4.render()).includes('Откроется с: Claude · claude-opus-5-6 · high'));

     // Remote machine ignores local model/effort in caption and launch argv
     execFixture=async(cmd,args,opts)=>{
       if(cmd==='pwd'&&opts?.on==='vps'&&!opts.cwd)return {code:0,stdout:'/home/remote\n',stderr:''};
       if(cmd==='pwd'&&opts?.on==='vps')return {code:0,stdout:'/srv/remote-app\n',stderr:''};
       if(cmd==='git'&&opts?.on==='vps')return {code:1,stdout:'',stderr:'not a git repository'};
       return {code:1,stdout:'',stderr:'unavailable'};
     };
     d4.machine('vps',localCx);await flushLocal();
     byId(d4.render(),'project-agent-claude').events.on_click({},localCx);
     assert.ok(!text(d4.render()).includes('claude-opus-5-6'));
     d4.path='/srv/remote-app';calls.length=0;d4.submit(localCx);await flushLocal();
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude']);
     execFixture=null;d4.close();

     // 5) Draft edited before selecting a folder is NOT overwritten when folder loads
     const d5=new openerModule.namespace.default();d5.init({},localCx);await flushLocal();
     byId(d5.render(),'open-project-role-claude-reviewer').events.on_click({},localCx);
     d5.input.set_value(prefillDir);d5.input.events.change({},localCx);await flushLocal();
     assert.deepEqual(plain(d5.roleDraft.get('claude').roles),['reviewer']);
     d5.close();

     // 6) Toggling off the only saved role deletes the project override on submit
     const d6=new openerModule.namespace.default();d6.init({},localCx);await flushLocal();
     d6.input.set_value(plainDir);d6.input.events.change({},localCx);await flushLocal();
     assert.deepEqual(plain(d6.roleDraft.get('claude').roles),['reviewer']);
     byId(d6.render(),'open-project-role-claude-reviewer').events.on_click({},localCx);
     calls.length=0;d6.submit(localCx);await flushLocal();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realPlain],undefined);
     d6.close();
   } finally {
     execFixture=null;rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;knownAgentsFixture=savedKnown;machineList=savedMachines;calls.length=0;
   }
 });

 await test('HPS-A56: sidebar shows +N with models tooltip, picks single non-orchestrator role for parented terminal, and skips click on multi',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedTs=ts,savedPs=ps,savedAg=ag,savedSp=sp,savedView=state.get('projects.view.v1');
   const localPending=[];
   const localCx={
     notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),
     spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done};},
   };
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const multiDir=path.join(temp,'a56-multi-side');
   const triDir=path.join(temp,'a56-tri-side');
   fs.mkdirSync(multiDir);fs.mkdirSync(triDir);
   const realMulti=fs.realpathSync(multiDir);
   const realTri=fs.realpathSync(triDir);
   try {
     const claude={agent:true,name:'Claude',key:'claude'};
     rolesDisk.set(rolesJsonPath(),JSON.stringify({
       version:2,
       defaults:{},
       projects:{
         [realMulti]:{
           claude:{
             roles:['orchestrator','helper'],
             models:{
               orchestrator:{model:'claude-opus-5-6',effort:'high'},
               helper:{model:'claude-sonnet-5-6'},
             },
           },
         },
         [realTri]:{
           claude:{
             roles:['orchestrator','helper','reviewer'],
             models:{orchestrator:{model:'claude-opus-5-6'}},
           },
         },
       },
     })+'\n');
     await rolesSvc.refresh(localCx,{force:true});
     sp=[
       {id:'sm',name:'multi',machine:null,folder:multiDir,active:true,tabs:[{id:'tm1',name:'1'},{id:'tm2',name:'2'}]},
       {id:'st',name:'tri',machine:null,folder:triDir,active:false,tabs:[{id:'tt1',name:'1'}]},
     ];
     ps=[
       {pane:'pm1',tab:'tm1',terminal:'mSolo',cwd:multiDir,program:claude},
       {pane:'pm2',tab:'tm2',terminal:'mKid',cwd:multiDir,program:claude},
       {pane:'pt1',tab:'tt1',terminal:'tKid',cwd:triDir,program:claude},
     ];
     ts=[
       {address:'mSolo',state:'live',cwd:multiDir,created_ms:1001,parent:null,program:claude},
       {address:'mKid',state:'live',cwd:multiDir,created_ms:1002,parent:'tLead',program:claude},
       {address:'tKid',state:'live',cwd:triDir,created_ms:1003,parent:'tLead',program:claude},
     ];
     ag=[
       {address:'mSolo',pane:'pm1',space:'sm',space_name:'multi',tab:'tm1',status:'idle',program:claude},
       {address:'mKid',pane:'pm2',space:'sm',space_name:'multi',tab:'tm2',status:'idle',program:claude},
       {address:'tKid',pane:'pt1',space:'st',space_name:'tri',tab:'tt1',status:'idle',program:claude},
     ];
     state.set('projects.view.v1','sessions');
     owner.render(localCx);await flushLocal();
     const rendered=owner.render(localCx);

     // User-opened multi-role agent shows primary role + "+1", full models tooltip, and multi notice
     const soloBadge=byId(rendered,'role-mSolo');
     assert.equal(text(soloBadge),'ОРК +1');
     assert.ok(soloBadge.attrs.tooltip.includes('Оркестратор (claude-opus-5-6 · high)'));
     assert.ok(soloBadge.attrs.tooltip.includes('Помощник (claude-sonnet-5-6)'));
     assert.ok(soloBadge.attrs.tooltip.includes('Несколько ролей — меняются в OPEN PROJECT'));
     assert.equal(soloBadge.attrs.opacity,0.5);

     // Parented terminal with exactly one non-orchestrator role shows that role without "+N"
     const kidBadge=byId(rendered,'role-mKid');
     assert.equal(text(kidBadge),'ПОМ');
     assert.ok(kidBadge.attrs.tooltip.includes('Оркестратор (claude-opus-5-6 · high)'));
     assert.ok(kidBadge.attrs.tooltip.includes('Помощник (claude-sonnet-5-6)'));
     assert.ok(kidBadge.attrs.tooltip.includes('Несколько ролей — меняются в OPEN PROJECT'));

     // Parented terminal with two non-orchestrator roles keeps primary role + "+2"
     const triBadge=byId(rendered,'role-tKid');
     assert.equal(text(triBadge),'ОРК +2');

     // Clicking multi badge does NOT write to roles.json (both via UI click and direct service call)
     const before=rolesDisk.get(rolesJsonPath());
     calls.length=0;
     const multiClick=(node)=>{const evCx={...localCx,stop_propagation(){}};node.events.on_click({},evCx);};
     multiClick(soloBadge);await flushLocal();
     multiClick(kidBadge);await flushLocal();
     assert.equal(rolesDisk.get(rolesJsonPath()),before);
     const directOutcome=await rolesSvc.verifyAndCycleProjectRole({
       address:'mSolo',rawCwd:multiDir,machine:null,createdMs:1001,expectedKey:realMulti,agentType:'claude',
     },localCx);
     assert.deepEqual(plain(directOutcome),{ok:false,reason:'multi'});
     assert.equal(rolesDisk.get(rolesJsonPath()),before);
   } finally {
     rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     ts=savedTs;ps=savedPs;ag=savedAg;sp=savedSp;
     state.set('projects.view.v1',savedView??'projects');calls.length=0;
   }
 });

 await test('HPS-A56-R2: input cache reset/reuse, A->B draft isolation, effective preview, pending roles wait, and caption truncation',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture,savedMachines=machineList;
   const localPending=[];
   const localCx={
     notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),
     spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done};},
   };
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const waitTicks=async(count=6)=>{for(let i=0;i<count;i++)await new Promise(r=>setImmediate(r));};
   const dirReset=path.join(temp,'a56r2-reset');
   const dirA=path.join(temp,'a56r2-proj-a');
   const dirB=path.join(temp,'a56r2-proj-b');
   const dirDelA=path.join(temp,'a56r2-del-a');
   const dirDelB=path.join(temp,'a56r2-del-b');
   const dirWait=path.join(temp,'a56r2-wait');
   const dirTerm=path.join(temp,'a56r2-term');
   for (const d of [dirReset,dirA,dirB,dirDelA,dirDelB,dirWait,dirTerm]) fs.mkdirSync(d);
   const realReset=fs.realpathSync(dirReset);
   const realA=fs.realpathSync(dirA);
   const realB=fs.realpathSync(dirB);
   const realDelA=fs.realpathSync(dirDelA);
   const realDelB=fs.realpathSync(dirDelB);
   const realWait=fs.realpathSync(dirWait);
   try {
     knownAgentsFixture=()=>[{key:'claude',name:'Claude',run:['claude'],installed:true}];
     machineList=[{name:null,layout:'ready'},{name:'vps',layout:'ready'}];
     pr={role:'open-project'};
     rolesDisk.set(rolesJsonPath(),JSON.stringify({
       version:2,
       defaults:{claude:{roles:['helper'],models:{helper:{model:'model-d'}}}},
       projects:{
         [realA]:{claude:{roles:['helper'],models:{helper:{model:'model-a'}}}},
         [realB]:{claude:{roles:['reviewer'],models:{reviewer:{model:'model-b'}}}},
         [realDelA]:{claude:'helper'},
         [realDelB]:{claude:'reviewer'},
         [realWait]:{claude:{roles:['helper'],models:{helper:{model:'claude-sonnet-5-6',effort:'medium'}}}},
       },
     })+'\n');

     // 1) InputState resets on Unassigned and on toggling off the sole role, and reuses the same instance
     const d1=new openerModule.namespace.default();d1.init({},localCx);await flushLocal();
     byId(d1.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     const helperInput=d1.ensureRoleInput('claude','helper');
     byId(d1.render(),'open-project-role-claude-helper-suggest-0').events.on_click({},localCx);
     assert.equal(helperInput.value(),'claude-opus-5-6');

     byId(d1.render(),'open-project-role-claude-none').events.on_click({},localCx);
     assert.equal(helperInput.value(),'');
     byId(d1.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     assert.equal(d1.ensureRoleInput('claude','helper'),helperInput);
     assert.equal(helperInput.value(),'');

     // Also verify toggling off the sole role clears InputState and persists plain string without flags
     byId(d1.render(),'open-project-role-claude-helper-suggest-0').events.on_click({},localCx);
     assert.equal(helperInput.value(),'claude-opus-5-6');
     byId(d1.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     assert.equal(d1.roleDraft.get('claude'),undefined);
     assert.equal(helperInput.value(),'');
     byId(d1.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     assert.equal(d1.ensureRoleInput('claude','helper'),helperInput);
     assert.equal(helperInput.value(),'');
     byId(d1.render(),'project-agent-claude').events.on_click({},localCx);
     d1.path=dirReset;calls.length=0;d1.submit(localCx);await flushLocal();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realReset].claude,'helper');
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude']);
     d1.close();

     // 2) Draft isolation across A -> B (edit and delete variants) + fast Open + InputState reuse
     const d2=new openerModule.namespace.default();d2.init({},localCx);await flushLocal();
     d2.input.set_value(dirA);d2.input.events.change({},localCx);await flushLocal();
     const aHelperInput=d2.ensureRoleInput('claude','helper');
     assert.equal(aHelperInput.value(),'model-a');
     aHelperInput.set_value('model-a2');aHelperInput.events.change({},localCx);
     assert.equal(d2.roleDraft.get('claude').models.helper.model,'model-a2');

     // Switch to B: UI switches to B's reviewer/model-b, A's draft does not leak into B
     d2.input.set_value(dirB);d2.input.events.change({},localCx);await flushLocal();
     const bRevInput=d2.ensureRoleInput('claude','reviewer');
     assert.deepEqual(plain(d2.roleDraft.get('claude').roles),['reviewer']);
     assert.equal(bRevInput.value(),'model-b');
     assert.equal(aHelperInput.value(),'');
     assert.equal(d2.ensureRoleInput('claude','helper'),aHelperInput);
     const beforeOpenB=rolesDisk.get(rolesJsonPath());
     calls.length=0;d2.submit(localCx);await flushLocal();
     assert.equal(rolesDisk.get(rolesJsonPath()),beforeOpenB);
     assert.deepEqual(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realB].claude,{
       roles:['reviewer'],models:{reviewer:{model:'model-b'}},
     });
     assert.deepEqual(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realA].claude,{
       roles:['helper'],models:{helper:{model:'model-a'}},
     });

     // Switch back to A -> A's edited draft 'model-a2' is preserved; fast Open on B still leaves B intact
     d2.input.set_value(dirA);d2.input.events.change({},localCx);await flushLocal();
     assert.equal(d2.ensureRoleInput('claude','helper'),aHelperInput);
     assert.equal(aHelperInput.value(),'model-a2');
     assert.equal(d2.ensureRoleInput('claude','reviewer'),bRevInput);
     assert.equal(bRevInput.value(),'');
     assert.equal(d2.roleInputs.size,3);
     d2.input.set_value(dirB);d2.input.events.change({},localCx);
     // Fast Open before flushLocal completes syncProjectRoles(dirB)
     calls.length=0;d2.submit(localCx);await flushLocal();
     assert.equal(rolesDisk.get(rolesJsonPath()),beforeOpenB);
     d2.close();

     // Delete variant: clearing sole role in A then switching to B never deletes B's override
     const dDel=new openerModule.namespace.default();dDel.init({},localCx);await flushLocal();
     dDel.input.set_value(dirDelA);dDel.input.events.change({},localCx);await flushLocal();
     assert.deepEqual(plain(dDel.roleDraft.get('claude').roles),['helper']);
     byId(dDel.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     assert.equal(dDel.roleDraft.get('claude'),undefined);
     dDel.input.set_value(dirDelB);dDel.input.events.change({},localCx);await flushLocal();
     assert.deepEqual(plain(dDel.roleDraft.get('claude').roles),['reviewer']);
     calls.length=0;dDel.submit(localCx);await flushLocal();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realDelB].claude,'reviewer');
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realDelA].claude,'helper');
     // Returning to dirDelA still shows cleared state and deletes only dirDelA on Open
     dDel.input.set_value(dirDelA);dDel.input.events.change({},localCx);await flushLocal();
     assert.equal(dDel.roleDraft.get('claude'),undefined);
     calls.length=0;dDel.submit(localCx);await flushLocal();
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realDelA],undefined);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[realDelB].claude,'reviewer');
     dDel.close();

     // 3) Preview caption and launchSpec both honor asDefault + project override priority
     const d3=new openerModule.namespace.default();d3.init({},localCx);await flushLocal();
     d3.input.set_value(dirA);d3.input.events.change({},localCx);await flushLocal();
     const inp3=d3.ensureRoleInput('claude','helper');
     inp3.set_value('model-y');inp3.events.change({},localCx);
     byId(d3.render(),'open-project-role-claude-default').events.on_click({},localCx);
     byId(d3.render(),'project-agent-claude').events.on_click({},localCx);
     const prev3=byId(d3.render(),'open-project-session-preview');
     assert.equal(text(prev3),'Откроется с: Claude · model-a');
     calls.length=0;d3.submit(localCx);await flushLocal();
     const saved3=JSON.parse(rolesDisk.get(rolesJsonPath()));
     assert.deepEqual(saved3.defaults.claude,{roles:['helper'],models:{helper:{model:'model-y'}}});
     assert.deepEqual(saved3.projects[realA].claude,{roles:['helper'],models:{helper:{model:'model-a'}}});
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude','--model','model-a']);
     d3.close();

     // Unassigned + Default deletes default while keeping project override model in both preview and argv
     const d3b=new openerModule.namespace.default();d3b.init({},localCx);await flushLocal();
     d3b.input.set_value(dirA);d3b.input.events.change({},localCx);await flushLocal();
     byId(d3b.render(),'open-project-role-claude-none').events.on_click({},localCx);
     byId(d3b.render(),'open-project-role-claude-default').events.on_click({},localCx);
     byId(d3b.render(),'project-agent-claude').events.on_click({},localCx);
     assert.equal(text(byId(d3b.render(),'open-project-session-preview')),'Откроется с: Claude · model-a');
     calls.length=0;d3b.submit(localCx);await flushLocal();
     const saved3b=JSON.parse(rolesDisk.get(rolesJsonPath()));
     assert.equal(saved3b.defaults.claude,undefined);
     assert.deepEqual(saved3b.projects[realA].claude,{roles:['helper'],models:{helper:{model:'model-a'}}});
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude','--model','model-a']);
     d3b.close();

     // 4) Local agent launch awaits delayed roles.refresh(); plain terminal & remote do NOT wait
     rolesSvc.resetCache();rolesSvc.loaded=false;rolesSvc.data={version:2,defaults:{},projects:{}};
     let releaseRead;
     rolesReadHook=async p=>{if(p===rolesJsonPath()&&!releaseRead)await new Promise(r=>{releaseRead=r;});};
     const dWait=new openerModule.namespace.default();dWait.init({},localCx);
     await waitTicks();
     assert.equal(rolesSvc.loaded,false);
     assert.ok(releaseRead);
     // Pick Claude while roles.json is still blocked
     dWait.agents=[{key:'claude',name:'Claude',run:['claude'],installed:true}];
     dWait.loading=false;dWait.choice='claude';dWait.path=dirWait;
     calls.length=0;dWait.submit(localCx);
     await waitTicks();
     assert.equal(calls.some(c=>c.name==='space.new'),false,'local agent must wait for roles.refresh');
     rolesReadHook=null;releaseRead();
     await flushLocal();
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude','--model','claude-sonnet-5-6','--effort','medium']);
     dWait.close();

     // Terminal without agent does NOT wait for delayed roles.refresh
     rolesSvc.resetCache();rolesSvc.loaded=false;rolesSvc.data={version:2,defaults:{},projects:{}};
     let releaseTermRead;
     rolesReadHook=async p=>{if(p===rolesJsonPath()&&!releaseTermRead)await new Promise(r=>{releaseTermRead=r;});};
     const dTerm=new openerModule.namespace.default();dTerm.init({},localCx);
     await waitTicks();
     assert.ok(releaseTermRead);
     dTerm.choice='terminal';dTerm.path=dirTerm;calls.length=0;
     dTerm.submit(localCx);
     await waitTicks(12);
     assert.ok(calls.some(c=>c.name==='space.new'),'terminal without agent must not wait for roles.refresh');
     // Remote launch also does NOT wait for delayed roles.refresh
     const dRem=new openerModule.namespace.default();dRem.init({},localCx);
     await waitTicks();
     execFixture=async(cmd,args,opts)=>{
       if(cmd==='pwd'&&opts?.on==='vps'&&!opts.cwd)return {code:0,stdout:'/home/remote\n',stderr:''};
       if(cmd==='pwd'&&opts?.on==='vps')return {code:0,stdout:'/srv/rem-wait\n',stderr:''};
       if(cmd==='git'&&opts?.on==='vps')return {code:1,stdout:'',stderr:'not a git repository'};
       return {code:1,stdout:'',stderr:'unavailable'};
     };
     dRem.on='vps';dRem.agents=[{key:'claude',name:'Claude',run:['claude'],installed:true}];
     dRem.loading=false;dRem.choice='claude';dRem.path='/srv/rem-wait';calls.length=0;
     dRem.submit(localCx);
     await waitTicks(12);
     assert.deepEqual(plain(calls.find(c=>c.name==='space.new').args.argv),['claude']);
     execFixture=null;rolesReadHook=null;releaseTermRead();
     await flushLocal();
     dTerm.close();dRem.close();

     // 5) Long spaceless model name truncates in the preview caption under folder and keeps full tooltip
     const longModel='m'.repeat(100);
     const d5=new openerModule.namespace.default();d5.init({},localCx);await flushLocal();
     byId(d5.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     const longInput=d5.ensureRoleInput('claude','helper');
     longInput.set_value(longModel);longInput.events.change({},localCx);
     byId(d5.render(),'project-agent-claude').events.on_click({},localCx);
     const prev5=byId(d5.render(),'open-project-session-preview');
     assert.ok(prev5);
     assert.equal(prev5.attrs.min_w,0);
     assert.equal(prev5.attrs.tooltip,`Claude · ${longModel}`);
     const inner5=prev5._children[0];
     assert.equal(inner5.attrs.min_w,0);
     assert.ok('truncate' in inner5.attrs);
     d5.close();
   } finally {
     execFixture=null;rolesReadHook=null;rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;knownAgentsFixture=savedKnown;machineList=savedMachines;calls.length=0;
   }
 });

 await test('HPS-A57: OPEN PROJECT creates model inputs outside render',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture,savedMachines=machineList;
   const localPending=[];
   const localCx={
     notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),
     spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done};},
   };
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const dirMulti=path.join(temp,'a57-multi');
   const dirOther=path.join(temp,'a57-other');
   fs.mkdirSync(dirMulti);fs.mkdirSync(dirOther);
   const realMulti=fs.realpathSync(dirMulti);
   const realOther=fs.realpathSync(dirOther);
   try {
     knownAgentsFixture=()=>[
       {key:'claude',name:'Claude',run:['claude'],installed:true},
       {key:'hermes',name:'Hermes',run:['hermes'],installed:true},
     ];
     machineList=[{name:null,layout:'ready'}];
     pr={role:'open-project'};
     rolesDisk.set(rolesJsonPath(),JSON.stringify({
       version:2,
       defaults:{pi:{roles:['helper'],models:{helper:{model:'pi-model'}}}},
       projects:{
         [realMulti]:{
           claude:{
             roles:['orchestrator','helper'],
             models:{
               orchestrator:{model:'claude-opus-5-6',effort:'high'},
               helper:{model:'claude-sonnet-5-6'},
             },
           },
         },
         [realOther]:{claude:{roles:['reviewer'],models:{reviewer:{model:'model-b'}}}},
       },
     })+'\n');

     // Opening a saved multi-role project renders without creating InputState during render
     const d=new openerModule.namespace.default();d.init({},localCx);await flushLocal();
     d.input.set_value(dirMulti);d.input.events.change({},localCx);await flushLocal();
     let ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-orchestrator-config'));
     assert.ok(byId(ui,'open-project-role-claude-helper-config'));
     for (const type of ['claude','hermes','pi']) {
       for (const role of ['orchestrator','helper','reviewer']) {
         assert.ok(d.roleInputs.has(`${type}:${role}`),`missing ${type}:${role}`);
       }
     }
     assert.equal(d.roleInputs.get('claude:orchestrator').value(),'claude-opus-5-6');
     assert.equal(d.roleInputs.get('claude:helper').value(),'claude-sonnet-5-6');

     // Select role by click
     byId(ui,'open-project-role-claude-reviewer').events.on_click({},localCx);
     ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-reviewer-config'));
     assert.equal(d.roleInputs.get('claude:reviewer').value(),'');

     // Unassigned clears role fields
     byId(ui,'open-project-role-claude-none').events.on_click({},localCx);
     ui=d.render();
     assert.equal(byId(ui,'open-project-role-claude-orchestrator-config'),undefined);
     assert.equal(byId(ui,'open-project-role-claude-helper-config'),undefined);
     for (const role of ['orchestrator','helper','reviewer']) {
       assert.equal(d.roleInputs.get(`claude:${role}`).value(),'');
     }

     // Select role again
     byId(ui,'open-project-role-claude-helper').events.on_click({},localCx);
     ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-helper-config'));
     assert.equal(d.roleInputs.get('claude:helper').value(),'');

     // Folder change prefills the other project's saved roles/models
     d.input.set_value(dirOther);d.input.events.change({},localCx);await flushLocal();
     ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-reviewer-config'));
     assert.equal(byId(ui,'open-project-role-claude-helper-config'),undefined);
     assert.equal(d.roleInputs.get('claude:reviewer').value(),'model-b');
     assert.equal(d.roleInputs.get('claude:helper').value(),'');

     // Render without state draws a placeholder without calling InputState.new
     d.roleInputs.clear();
     ui=d.render();
     assert.ok(byId(ui,'open-project-role-claude-reviewer-config'));
     assert.ok(byId(ui,'open-project-role-claude-reviewer-model'));
     assert.equal(d.roleInputs.size,0);
     d.close();
   } finally {
     rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();
     pr=savedProps;knownAgentsFixture=savedKnown;machineList=savedMachines;calls.length=0;
   }
 });

 await test('HPS-A81: project menu opens for the clicked project with old items plus roles, remote has no roles',async()=>{
   const savedProps=pr,savedSpaces=sp;
   const localPending=[];
   const localCx={notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done}}};
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   pr={role:'projects'};tree=owner.render(cx);
   calls.length=0;byId(tree,pid).events.on_mouse_down_right({},cx);
   const ov=calls.find(c=>c.overlay)?.overlay;
   assert.equal(ov?.props?.role,'project-menu');assert.equal(ov?.props?.space,'main');
   pr={...ov.props,overlay:'pm'};
   const menuView=new projectMenuModule.namespace.default();menuView.init({},localCx);await flushLocal();
   let ui=menuView.render();
   for(const id of ['roles','rename','worktree-new','worktree-open','close']) assert.ok(byId(ui,`project-menu-${id}`),`missing ${id}`);
   assert.equal(byId(ui,'project-menu-worktree-remove'),undefined);
   assert.ok(text(byId(ui,'project-menu-roles')).includes('Роли агентов'));
   pr={role:'project-menu',space:'wt',overlay:'pm2'};
   const linkedMenu=new projectMenuModule.namespace.default();linkedMenu.init({},localCx);await flushLocal();ui=linkedMenu.render();
   assert.ok(byId(ui,'project-menu-worktree-remove'));assert.ok(byId(ui,'project-menu-worktree-open'));
   calls.length=0;byId(ui,'project-menu-worktree-open').events.on_click({},localCx);
   assert.deepEqual(plain(calls),[{close:'pm2'},{overlay:{mod:'worktree',kind:'dialog',width:560,height:480,props:{space:'wt',action:'open'}}}]);
   calls.length=0;byId(ui,'project-menu-rename').events.on_click({},localCx);
   assert.deepEqual(plain(calls),[{close:'pm2'},{name:'space.rename',args:{id:'wt'}}]);
   calls.length=0;byId(ui,'project-menu-roles').events.on_click({},localCx);
   assert.equal(calls[0].close,'pm2');assert.equal(calls[1].overlay.props.role,'project-roles');
   assert.equal(calls[1].overlay.props.path,linked.root);assert.equal(calls[1].overlay.props.name,'feature');
   calls.length=0;byId(ui,'project-menu').events.on_key_down({key:'escape'},localCx);assert.deepEqual(plain(calls),[{close:'pm2'}]);
   calls.length=0;byId(ui,'project-menu').events.on_key_down({key:'down'},localCx);assert.equal(linkedMenu.at,1);
   byId(linkedMenu.render(),'project-menu').events.on_key_down({key:'enter'},localCx);
   assert.ok(calls.some(c=>c.name==='space.rename'));
   sp=[...savedSpaces,{id:'rem',name:'remote',machine:'server',folder:'/srv/other',tabs:[]}];
   execFixture=async(cmd,args)=>cmd==='git'?{code:0,stdout:args.includes('--show-toplevel')?'/srv/other':args.includes('--git-common-dir')?'/srv/other/.git':'false',stderr:''}:{code:1,stdout:'',stderr:'unavailable'};
   pr={role:'project-menu',space:'rem',overlay:'pm3'};
   const remote=new projectMenuModule.namespace.default();remote.init({},localCx);await flushLocal();ui=remote.render();
   assert.equal(byId(ui,'project-menu-roles'),undefined);assert.ok(byId(ui,'project-menu-rename'));assert.ok(byId(ui,'project-menu-close'));assert.ok(byId(ui,'project-menu-worktree-new'));
   execFixture=null;sp=savedSpaces;pr=savedProps;calls.length=0;
 });

 await test('HPS-A81: roles dialog shows saved roles and saves only edited agents without creating a space',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture;
   const localPending=[];
   const localCx={notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done}}};
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const dir=fs.realpathSync(repo);
   knownAgentsFixture=()=>[{key:'claude',name:'Claude',run:['claude'],installed:true},{key:'codex',name:'Codex',run:['codex'],installed:true},{key:'hermes',name:'Hermes',run:['hermes'],installed:true}];
   rolesDisk.set(rolesJsonPath(),JSON.stringify({version:2,defaults:{pi:'helper'},projects:{[dir]:{
     claude:{roles:['orchestrator'],models:{orchestrator:{model:'claude-opus-5-6',effort:'high'}}},
     codex:'helper',hermes:'reviewer',
   }}})+'\n');
   try {
     pr={role:'project-roles',path:dir,name:'project',overlay:'roles1'};
     const d=new openerModule.namespace.default();d.init({},localCx);await flushLocal();
     let ui=d.render();
     assert.ok(text(byId(ui,'project-roles')).includes('РОЛИ · project'));
     for(const type of ['claude','codex','hermes']) assert.ok(byId(ui,`open-project-role-${type}`));
     assert.equal(byId(ui,'project-roles-save').events.on_click,undefined);
     assert.ok(text(ui).includes('Уже запущенные агенты возьмут новую роль со следующей задачи, модель — при следующем запуске'));
     for(const id of ['project-machine-local','project-agent-claude','open-project-skills','project-open','project-browse']) assert.equal(byId(ui,id),undefined);
     byId(d.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     byId(d.render(),'open-project-role-codex-helper').events.on_click({},localCx);
     byId(d.render(),'open-project-role-codex-reviewer').events.on_click({},localCx);
     calls.length=0;byId(d.render(),'project-roles-save').events.on_click({},localCx);await flushLocal();
     assert.ok(calls.some(c=>c.close==='roles1'));
     assert.equal(calls.some(c=>c.name==='space.new'||c.name==='space.select'),false);
     const saved=JSON.parse(rolesDisk.get(rolesJsonPath()));
     assert.deepEqual(saved.projects[dir].claude,{roles:['orchestrator','helper'],models:{orchestrator:{model:'claude-opus-5-6',effort:'high'}}});
     assert.equal(saved.projects[dir].codex,'reviewer');assert.equal(saved.projects[dir].hermes,'reviewer');assert.equal(saved.defaults.pi,'helper');
     d.close();
     rolesFailWrite=true;
     pr={role:'project-roles',path:dir,name:'project',overlay:'roles2'};
     const dErr=new openerModule.namespace.default();dErr.init({},localCx);await flushLocal();
     byId(dErr.render(),'open-project-role-codex-helper').events.on_click({},localCx);
     calls.length=0;byId(dErr.render(),'project-roles-save').events.on_click({},localCx);await flushLocal();
     rolesFailWrite=false;
     assert.ok(dErr.error);assert.ok(byId(dErr.render(),'project-roles-error'));
     assert.equal(calls.some(c=>'close' in c||c.name==='space.new'||c.name==='space.select'),false);
     dErr.close();
   } finally {rolesFailWrite=false;rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();pr=savedProps;knownAgentsFixture=savedKnown;calls.length=0;}
 });

 await test('HPS-A81: external roles.json change shows in open roles dialog, unsaved edits stay and both survive Save',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture;
   const localPending=[],timers=[];
   const localCx={notify(){},stop_propagation(){},timer:{every(ms,fn){const t={ms,fn,cancelled:false};timers.push(t);return {cancel(){t.cancelled=true;}};},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done}}};
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const dir=fs.realpathSync(repo);
   knownAgentsFixture=()=>[{key:'claude',name:'Claude',run:['claude'],installed:true},{key:'codex',name:'Codex',run:['codex'],installed:true}];
   rolesDisk.set(rolesJsonPath(),JSON.stringify({version:2,defaults:{},projects:{[dir]:{claude:'orchestrator',codex:'helper'}}})+'\n');
   try {
     pr={role:'project-roles',path:dir,name:'project',overlay:'roles3'};
     const d=new openerModule.namespace.default();d.init({},localCx);await flushLocal();
     const timer=timers.find(t=>t.ms===2000);assert.ok(timer);
     byId(d.render(),'open-project-role-claude-helper').events.on_click({},localCx);
     rolesDisk.set(rolesJsonPath(),JSON.stringify({version:2,defaults:{},projects:{[dir]:{claude:'reviewer',codex:'reviewer',hermes:'helper'}}})+'\n');
     await d.pollRoles(localCx);await flushLocal();
     assert.deepEqual(plain(d.roleDraft.get('claude').roles),['orchestrator','helper']);
     assert.deepEqual(plain(d.roleDraft.get('codex').roles),['reviewer']);
     assert.deepEqual(plain(d.roleDraft.get('hermes')?.roles),['helper']);
     assert.ok(byId(d.render(),'open-project-role-hermes'));
     calls.length=0;byId(d.render(),'project-roles-save').events.on_click({},localCx);await flushLocal();
     const saved=JSON.parse(rolesDisk.get(rolesJsonPath()));
     assert.deepEqual(saved.projects[dir].claude,{roles:['orchestrator','helper']});
     assert.equal(saved.projects[dir].codex,'reviewer');assert.equal(saved.projects[dir].hermes,'helper');
     d.close();assert.equal(timer.cancelled,true);
   } finally {rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();pr=savedProps;knownAgentsFixture=savedKnown;calls.length=0;}
 });

 await test('HPS-A81: normal OPEN PROJECT still saves roles and opens the project',async()=>{
   rolesStorageOn=true;rolesDisk.clear();rolesSvc.resetCache();
   const savedProps=pr,savedKnown=knownAgentsFixture;
   const localPending=[];
   const localCx={notify(){},stop_propagation(){},timer:{every(){},after(){}},focus_handle:()=>({focus(){}}),spawn:(fn)=>{let done=false;const p=Promise.resolve().then(()=>fn(localCx)).finally(()=>{done=true;});localPending.push(p);return {cancel(){done=true;},is_done:()=>done}}};
   const flushLocal=async()=>{while(localPending.length)await Promise.all(localPending.splice(0));};
   const dir=path.join(temp,'a81-open');fs.mkdirSync(dir);
   knownAgentsFixture=()=>[{key:'codex',name:'Codex',run:['codex'],installed:true}];
   rolesDisk.set(rolesJsonPath(),JSON.stringify({version:2,defaults:{},projects:{}})+'\n');
   try {
     pr={role:'open-project'};
     const d=new openerModule.namespace.default();d.init({},localCx);await flushLocal();
     byId(d.render(),'open-project-role-codex-reviewer').events.on_click({},localCx);
     d.path=dir;calls.length=0;d.submit(localCx);await flushLocal();
     assert.ok(!d.error,d.error);
     assert.equal(JSON.parse(rolesDisk.get(rolesJsonPath())).projects[fs.realpathSync(dir)].codex,'reviewer');
     assert.ok(calls.some(c=>c.name==='space.new'));
     d.close();
   } finally {rolesStorageOn=false;rolesDisk.clear();rolesSvc.resetCache();pr=savedProps;knownAgentsFixture=savedKnown;calls.length=0;}
 });

 console.log(`${n} project tree tests passed`);
} finally {fs.rmSync(temp,{recursive:true,force:true});}
