// ARCHIVE tab model: generations, /exit, recovery, core reconciliation,
// historical import, argv grammar, resume, places, marks, journal, and the
// resolver contract fixture shared with sessions.py.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const M=await import(path.join(root,'mods/prodsovet/archive-model.js'));
const contract=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/archive-contract.json'),'utf8'));
let n=0;
async function test(name,fn){await fn();console.log(`ok ${++n} - ${name}`);}

const WRAP=['/bin/bash','-ic','"$@"; exec "$0" -i','/bin/bash'];
const HOME='/home/user', CWD='/home/user/project';
// A live terminal as terminals() gives it.
function T({address='t1',pid=100,created=1000,key='shell',agent=false,shell=key==='shell',fg=null,argv=['/bin/bash'],parent=null,labels={'herdr.space':'sp1','herdr.tab':'tb1'},title='',cwd=CWD}={}){
 return {address,pid,created_ms:created,state:'live',program:{key,agent,shell},foreground:fg,argv,parent,labels,title,cwd,template:null};
}
const fgShell=(pid=100,cwd=CWD)=>({pid,name:'bash',argv:['/bin/bash','-i'],cwd});
const fgPlain=(pid=100,cwd=CWD)=>({pid,name:'bash',argv:['/bin/bash'],cwd});
const fgClaude=(pid,argv=['claude'],cwd=CWD)=>({pid,name:'claude',argv,cwd});
const spacesFix=[{id:'sp1',machine:null,tabs:[{id:'tb1',name:'fix login',named:true},{id:'tb2',name:'2',named:false}]}];
function snap(terms,{panes,spaces=spacesFix,machines=[{name:null,layout:'ready'}]}={}){
 const ps=panes??terms.filter(t=>!t.parent).map((t,i)=>({pane:`p${i}`,terminal:t.address,tab:t.labels?.['herdr.tab']??'tb1',cwd:t.foreground?.cwd??t.cwd}));
 return M.snapshot({terminals:terms,panes:ps,spaces,machines});
}
const fresh=()=>({j:M.emptyJournal(),mem:{seen:new Set()}});
const cardsOf=(j,now=1e7,view)=>M.cards(j,now,view);

await test('contract: every valid response accepted, every invalid one rejected', ()=>{
 const reqs=new Map(contract.validRequests.map(r=>[r.request.requestId,r.request]));
 for(const c of contract.validResponses){const req=reqs.get(c.forRequestId);assert.ok(req,c.name);assert.ok(M.validateResponse(req,c.response),c.name);}
 for(const c of contract.invalidResponses){const req=reqs.get(c.forRequestId);assert.ok(req,c.name);assert.equal(M.validateResponse(req,c.response),null,c.name);}
 assert.deepEqual(M.validateResponse(reqs.get('r2'),contract.validResponses[0].response)['/t17/1796716854888/1'],{status:'matched',sessionId:'7d3e1c2a-0f4b-4a5c-8d9e-112233445566',evidence:'metadata'});
 assert.equal(M.parseResolverOutput(reqs.get('r1'),{code:1,stdout:JSON.stringify(contract.validResponses[1].response),stderr:''}),null,'nonzero exit fails the batch');
 assert.equal(M.parseResolverOutput(reqs.get('r1'),{code:0,stdout:'{"version":1,',stderr:''}),null,'broken JSON fails the batch');
});

await test('contract: requests this side accepts match the fixture, invalid ones are never built', ()=>{
 assert.equal(contract.version,M.VERSION);
 assert.deepEqual(contract.limits,M.LIMITS);
 assert.deepEqual(contract.kinds,M.KINDS);
 for(const [k,p] of Object.entries(contract.sessionIdPatterns))assert.equal(M.SESSION_ID[k].source,new RegExp(p).source,k);
 for(const c of contract.validRequests)assert.ok(M.validateRequest(c.request),c.name);
 for(const c of contract.invalidRequests)assert.equal(M.validateRequest(c.request),false,c.name);
 // Entries a request must never carry: shell, relative folder, a profile with a path, remote.
 const {j}=fresh();
 const mk=(key,kind,extra={})=>j.entries[key]={key,tk:key,gen:1,kind,machine:null,state:'closed',launchCwd:HOME,agentCwd:null,createdMs:1,firstSeenMs:null,agentEndedMs:2,terminalClosedMs:2,profile:null,agentPid:null,resolve:{tries:0,next:0},...extra};
 mk('/a/1/1','shell');mk('/b/1/1','claude',{launchCwd:'project'});mk('/c/1/1','hermes',{profile:'../other'});mk('vps/d/1/1','claude',{machine:'vps'});mk('/e/1/1','claude');
 const req=M.buildResolverRequest(j,M.resolveCandidates(j,10),'q1');
 assert.ok(M.validateRequest(req));
 assert.deepEqual(req.entries.map(e=>e.entryId),['/e/1/1']);
 // Size and count limits.
 const {j:big}=fresh();
 for(let i=0;i<60;i++)big.entries[`/t${i}/1/1`]={key:`/t${i}/1/1`,tk:'x',gen:1,kind:'claude',machine:null,state:'closed',launchCwd:'/home/user/'+'deep/'.repeat(40)+i,agentCwd:null,createdMs:1,firstSeenMs:null,agentEndedMs:2,terminalClosedMs:2,profile:null,agentPid:null,resolve:{tries:0,next:0}};
 for(let i=0;i<300;i++)big.entries[`/u${i}/1/1`]={key:`/u${i}/1/1`,kind:'claude',machine:null,state:'closed',sessionId:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,resolve:{final:true}};
 const r2=M.buildResolverRequest(big,M.resolveCandidates(big,10),'q2');
 assert.ok(M.validateRequest(r2));
 assert.ok(r2.entries.length<=25&&r2.taken.length===200&&JSON.stringify(r2).length<=16384);
});

await test('argv grammar: Claude keeps leading long-lived options and drops prompts, one-offs and the tail', ()=>{
 const p=M.parseAgentArgv(['claude','--dangerously-skip-permissions','--model=opus','--add-dir','/a','/b','--permission-mode','plan','fix the bug --model x']);
 assert.deepEqual(p.flags,['--dangerously-skip-permissions','--model','opus','--add-dir','/a','/b','--permission-mode','plan']);
 assert.equal(p.recognized,true);assert.equal(p.dropped,true);
 assert.deepEqual(M.parseAgentArgv(['claude','--resume','0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab','--model','sonnet']).flags,['--model','sonnet'],'resume and its value are passed over');
 assert.deepEqual(M.parseAgentArgv(['claude','-r','--model','sonnet']).flags,['--model','sonnet'],'an optional value that looks like an option is not taken');
 assert.deepEqual(M.parseAgentArgv(['claude','--model','opus','-p','say hi']).flags,['--model','opus'],'print stops parsing');
 assert.deepEqual(M.parseAgentArgv(['claude','--settings','{"apiKeyHelper":"x"}','--system-prompt','secret','--model','opus']).flags,['--model','opus'],'inline config and prompts are never kept');
 assert.deepEqual(M.parseAgentArgv(['claude','--session-id','x','--fork-session','-w','name','--verbose']).flags,['--verbose']);
 const u=M.parseAgentArgv(['claude','--model','opus','--brand-new-flag','--dangerously-skip-permissions']);
 assert.deepEqual(u.flags,['--model','opus']);assert.equal(u.dropped,true,'an unknown option ends parsing');
 assert.deepEqual(M.parseAgentArgv(['claude','--','--model','x']).flags,[]);
 assert.deepEqual(M.parseAgentArgv(['/usr/local/bin/claude','--model','-weird-name']).flags,['--model','-weird-name'],'commander takes a required value as is');
});

await test('argv grammar: Antigravity takes Go-style flags, prompts end it', ()=>{
 assert.deepEqual(M.parseAgentArgv(['agy','-model','gemini-x','--dangerously-skip-permissions','--sandbox=true','--mode','plan']).flags,['--model','gemini-x','--dangerously-skip-permissions','--sandbox=true','--mode','plan']);
 const p=M.parseAgentArgv(['agy','--model','m','-i','BL-04b: do the task']);
 assert.deepEqual(p.flags,['--model','m']);assert.equal(p.dropped,true);
 assert.deepEqual(M.parseAgentArgv(['agy','--prompt=hello','--model','m']).flags,[]);
 assert.deepEqual(M.parseAgentArgv(['agy','--resume','abc','--effort','high']).flags,['--effort','high']);
 assert.equal(M.parseAgentArgv(['antigravity-cli','--model','m']).kind,'antigravity');
});

await test('argv grammar: Hermes profile and flags, subcommands are not restored', ()=>{
 const p=M.parseAgentArgv(['hermes','-p','work','-m','anthropic/claude','--yolo','--in','/tmp','--reasoning','high']);
 assert.deepEqual(p.flags,['--profile','work','--model','anthropic/claude','--yolo','--reasoning','high']);
 assert.equal(p.profile,'work');
 const c=M.parseAgentArgv(['hermes','--yolo','chat','-q','Hello']);
 assert.deepEqual(c.flags,[]);assert.equal(c.recognized,false);
 assert.deepEqual(M.parseAgentArgv(['hermes','-z','prompt']).flags,[]);
 assert.deepEqual(M.parseAgentArgv(['hermes','-m','-x']).flags,[],'argparse never takes an option-looking value');
 assert.deepEqual(M.parseAgentArgv(['hermes','-p','../other','--yolo']).flags,[],'a profile with a path ends parsing');
 assert.deepEqual(M.parseAgentArgv(['hermes','-c','--yolo']).flags,['--yolo']);
});

await test('argv forms: wrapper, direct, shell, unknown wrappers; foreground argv for an agent typed by hand', ()=>{
 assert.deepEqual(M.unwrap([...WRAP,'claude','--model','opus']),{form:'wrapper',command:['claude','--model','opus']});
 assert.equal(M.unwrap(['hermes']).form,'direct');
 assert.equal(M.unwrap(['/bin/bash']).form,'shell');
 assert.equal(M.unwrap(['bash','-c','claude --model x']).form,'unknown');
 assert.equal(M.unwrap(['env','FOO=1','claude']).form,'unknown');
 assert.equal(M.unwrap(['pwsh','-NoLogo','-Command','claude']).form,'unknown');
 const own=M.launchInfo([...WRAP,'claude','--model','opus'],['claude']);
 assert.equal(own.source,'argv');assert.deepEqual(own.flags,['--model','opus']);
 const typed=M.launchInfo(['/bin/bash'],['claude','--dangerously-skip-permissions','what next']);
 assert.equal(typed.source,'foreground');assert.deepEqual(typed.flags,['--dangerously-skip-permissions']);
 const odd=M.launchInfo(['bash','-c','claude --model x'],null);
 assert.equal(odd.source,'none');
});

await test('resume argv: flags, ID, Hermes no-restore-cwd; no ID means a new session; shell has no argv', ()=>{
 const id='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
 assert.deepEqual(M.resumeArgv({kind:'claude',bin:'claude',flags:['--model','opus'],sessionId:id}),['claude','--model','opus','--resume',id]);
 assert.deepEqual(M.resumeArgv({kind:'antigravity',bin:'agy',flags:[],sessionId:id}),['agy','--resume',id]);
 const h='local-'+'a'.repeat(64);
 assert.deepEqual(M.resumeArgv({kind:'hermes',bin:'hermes',flags:['--profile','work','--yolo'],sessionId:h}),['hermes','--profile','work','--yolo','--resume',h,'--no-restore-cwd']);
 assert.deepEqual(M.resumeArgv({kind:'claude',bin:'claude',flags:['--verbose'],sessionId:null}),['claude','--verbose']);
 assert.deepEqual(M.resumeArgv({kind:'claude',bin:'evil;rm',flags:[],sessionId:'--dangerously-skip-permissions'}),['claude'],'a bad bin or ID is never used');
 assert.equal(M.resumeArgv({kind:'shell'}),null);
 assert.equal(M.resumeArgv({kind:'other'}),null);
 assert.deepEqual(M.resumeHints({kind:'claude',sessionId:null,flagSource:'argv',recognized:true,dropped:false}),['new-session']);
 assert.deepEqual(M.resumeHints({kind:'claude',sessionId:id,flagSource:'none'}),['no-flags']);
});

await test('generations: /exit as seen live (report clears, then the wrapper shell) closes with "exit" after 3 s', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude','--model','opus'];
 let t0=1000;
 M.observe(j,snap([T({key:'claude',argv})]),t0,mem); // starting: fg not known yet
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),t0+600,mem);
 const key=Object.keys(j.entries)[0];
 assert.equal(j.entries[key].kind,'claude');assert.equal(j.entries[key].agentPid,200);
 assert.deepEqual(j.entries[key].flags,['--model','opus']);
 // Exit: the report goes first, key and foreground stay for up to a second.
 M.observe(j,snap([T({key:'claude',agent:false,shell:false,fg:fgClaude(200),argv})]),t0+5000,mem);
 assert.equal(j.entries[key].state,'live');
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),t0+6000,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),t0+6500,mem);
 assert.equal(M.confirmExits(j,t0+8000),false,'not yet 3 s');
 assert.equal(M.confirmExits(j,t0+9100),true);
 const e=j.entries[key];
 assert.equal(e.state,'closed');assert.equal(e.reason,'exit');assert.equal(e.agentEndedMs,t0+6000);assert.equal(e.terminalClosedMs,null);
 assert.equal(cardsOf(j).length,1);
 // The leftover shell is no card; closing the tab only stamps the agent card.
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),t0+10000,mem);
 assert.equal(Object.keys(j.entries).length,1);
 M.observe(j,snap([]),t0+20000,mem);
 assert.equal(e.terminalClosedMs,t0+20000);
 assert.equal(Object.keys(j.entries).length,1);
 assert.deepEqual(j.live,{});
});

await test('generations: agent back within 3 s keeps its generation; a tool child under the report is not a new agent', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,mem);
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:{pid:300,name:'git',argv:['git','status'],cwd:CWD},argv})]),500,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),1000,mem);
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),2000,mem);
 assert.equal(M.confirmExits(j,9000),false);
 assert.equal(Object.keys(j.entries).length,1);
 assert.equal(Object.values(j.entries)[0].state,'live');
});

await test('generations: relaunch in the same pane faster than 3 s is a new generation at once', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),10000,mem);
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(201),argv})]),11000,mem);
 const es=Object.values(j.entries).sort((a,b)=>a.gen-b.gen);
 assert.equal(es.length,2);
 assert.equal(es[0].state,'closed');assert.equal(es[0].reason,'exit');assert.equal(es[0].agentEndedMs,10000);
 assert.equal(es[1].state,'live');assert.equal(es[1].agentPid,201);assert.equal(es[1].gen,2);
 assert.ok(es[1].key.endsWith('/2'));
 // Another agent directly over it (no shell seen): neutral reason.
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,fg:{pid:400,name:'hermes',argv:['/x/python3','-I','-c','...'],cwd:CWD},argv})]),12000,mem);
 const g2=Object.values(j.entries).find(e=>e.gen===2);
 assert.equal(g2.reason,'closed');
 assert.equal(Object.values(j.entries).find(e=>e.gen===3).kind,'hermes');
});

await test('generations: a plain shell gets a card; an agent typed into it replaces the shell and keeps its flags', ()=>{
 const {j,mem}=fresh();
 M.observe(j,snap([T({fg:fgPlain()})]),0,mem);
 assert.equal(Object.values(j.entries)[0].kind,'shell');
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(300,['claude','--dangerously-skip-permissions','hello there'])})]),1000,mem);
 const es=Object.values(j.entries);
 assert.equal(es.length,1);
 assert.equal(es[0].kind,'claude');assert.equal(es[0].flagSource,'foreground');
 assert.deepEqual(es[0].flags,['--dangerously-skip-permissions']);
 // A plain shell after the typed agent is not the wrapper: timer does not close it; tab close does.
 M.observe(j,snap([T({fg:fgPlain()})]),2000,mem);
 assert.equal(M.confirmExits(j,6000),false);
 M.observe(j,snap([]),7000,mem);
 assert.equal(es[0].reason,'closed');
 // A bare shell that closes is a shell card.
 const {j:j2,mem:m2}=fresh();
 M.observe(j2,snap([T({address:'t9',fg:fgPlain()})]),0,m2);
 M.observe(j2,snap([]),5000,m2);
 const c=cardsOf(j2);
 assert.equal(c.length,1);assert.equal(c[0].kind,'shell');assert.equal(M.resumeArgv(c[0]),null);
});

await test('generations: direct Hermes (terminal pid is the agent) and a sub-agent under a root of any depth', ()=>{
 const {j,mem}=fresh();
 const fgH={pid:100,name:'hermes',argv:['/x/python3','-I','-c','...'],cwd:CWD};
 const rootT=T({address:'t1',key:'hermes',agent:true,shell:false,fg:fgH,argv:['hermes','--yolo']});
 const kid=T({address:'t2',pid:500,created:2000,key:'claude',agent:true,shell:false,fg:fgClaude(500),argv:['claude'],parent:'t1',labels:{}});
 const grand=T({address:'t3',pid:600,created:3000,key:'claude',agent:true,shell:false,fg:fgClaude(600),argv:['claude'],parent:'t2',labels:{}});
 const loop=T({address:'t4',pid:700,created:4000,parent:'t5',labels:{}}), loop2=T({address:'t5',pid:800,created:5000,parent:'t4',labels:{}});
 M.observe(j,snap([rootT,kid,grand,loop,loop2]),0,mem);
 const es=Object.values(j.entries);
 assert.equal(es.length,3,'cycle without a pane is not taken');
 const r=es.find(e=>e.address==='t1');
 assert.equal(r.kind,'hermes');assert.equal(r.agentPid,100);assert.deepEqual(r.flags,['--yolo']);
 assert.equal(es.find(e=>e.address==='t3').rootKey,r.key);
 // Helpers have no card while their root lives.
 M.observe(j,snap([rootT]),1000,mem);
 assert.equal(cardsOf(j).length,0);
 M.observe(j,snap([]),2000,mem);
 const c=cardsOf(j);
 assert.equal(c.length,1);
 assert.deepEqual(M.helpers(j,c[0].key).map(h=>h.address).sort(),['t2','t3']);
});

await test('recovery: same address and created_ms, new pid; same conversation continues, else the old generation closes as a crash', ()=>{
 const {j,mem}=fresh();
 const id='local-'+'b'.repeat(64);
 const fgH=pid=>({pid,name:'hermes',argv:['/x/python3'],cwd:CWD});
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,pid:100,fg:fgH(100),argv:['hermes']})]),0,mem);
 const e=Object.values(j.entries)[0];e.sessionId=id;
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']})]),5000,mem);
 assert.ok(e.recovery);
 M.settleRecovery(j,e.key,id,6000);
 assert.equal(e.state,'live');assert.equal(e.agentPid,150);assert.equal(Object.keys(j.entries).length,1);
 // Claude after recovery: Herdr gives a shell, the agent generation is over.
 const {j:j2,mem:m2}=fresh();
 M.observe(j2,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv:[...WRAP,'claude']})]),0,m2);
 M.observe(j2,snap([T({pid:900,fg:fgPlain(900),argv:[...WRAP,'claude']})]),5000,m2);
 const c=Object.values(j2.entries)[0];
 assert.equal(c.state,'closed');assert.equal(c.reason,'crash');
 // Hermes back with another conversation (resolver says so): crash, then a new generation.
 const {j:j3,mem:m3}=fresh();
 M.observe(j3,snap([T({key:'hermes',agent:true,shell:false,pid:100,fg:fgH(100),argv:['hermes']})]),0,m3);
 const h=Object.values(j3.entries)[0];h.sessionId=id;
 M.observe(j3,snap([T({key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']})]),1000,m3);
 M.settleRecovery(j3,h.key,'local-'+'c'.repeat(64),2000);
 assert.equal(h.reason,'crash');
 M.observe(j3,snap([T({key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']})]),3000,m3);
 assert.equal(Object.values(j3.entries).filter(x=>x.state==='live').length,1);
 assert.equal(Object.keys(j3.entries).length,2);
});

await test('a terminal from before this session waits for core; a parked one (no pane) is not closed', ()=>{
 const {j,mem}=fresh();
 M.observe(j,snap([T({fg:fgPlain()})]),0,mem);
 const next={seen:new Set()};
 M.observe(j,snap([]),1000,next);
 assert.equal(Object.values(j.entries)[0].state,'live','unseen this session: not closed by its absence');
 const parked=T({address:'t1',fg:fgPlain()});
 M.observe(j,snap([parked],{panes:[]}),2000,mem);
 assert.equal(Object.values(j.entries)[0].state,'live','parked: still live');
 // Offline machine: its terminals are unknown, not closed.
 const {j:jr,mem:mr}=fresh();
 const remote=T({address:'vps/t7',fg:fgPlain()});
 M.observe(jr,snap([remote],{machines:[{name:null,layout:'ready'},{name:'vps',layout:'ready'}]}),0,mr);
 M.observe(jr,snap([],{machines:[{name:null,layout:'ready'},{name:'vps',layout:'unavailable'}]}),1000,mr);
 assert.equal(Object.values(jr.entries)[0].state,'live');
 assert.equal(Object.values(jr.entries)[0].machine,'vps');
});

await test('core: failure, broken or partial output never closes anything', ()=>{
 assert.equal(M.parseCoreList({code:1,stdout:'{"terminals":[]}',stderr:'x'}),null);
 assert.equal(M.parseCoreList({code:0,stdout:'{"terminals":[{"address":"t1"',stderr:''}),null);
 assert.equal(M.parseCoreList({code:0,stdout:'{"hidden_finished":0}',stderr:''}),null);
 assert.equal(M.parseCoreList({code:0,stdout:'{"terminals":[{"address":"t1","state":"weird"}]}',stderr:''}),null);
 assert.deepEqual(M.parseCoreList({code:0,stdout:'{"hidden_finished":0,"terminals":[{"address":"t1","state":"finished","parent":null}]}',stderr:''}),[{address:'t1',state:'finished',parent:null}]);
 assert.equal(M.parseCoreTerminal({code:3,stdout:'{"error":{}}',stderr:''}),null);
 assert.equal(M.parseCoreTerminal({code:0,stdout:'{"address":"t1","state":"finished","argv":[]}',stderr:''}),null,'no created_ms');
});

await test('core: a tracked terminal missing twice from a ready core closes as unknown; seen live since the request, it stays', ()=>{
 const {j,mem}=fresh();
 M.observe(j,snap([T({fg:fgPlain()})]),0,mem);
 const ready=()=>true;
 M.reconcile(j,[],{sentAt:100,now:200,ready,seenSince:()=>true});
 M.reconcile(j,[],{sentAt:300,now:400,ready,seenSince:()=>true});
 assert.equal(Object.values(j.entries)[0].state,'live','seen live after the request: a stale answer');
 M.reconcile(j,[],{sentAt:500,now:600,ready});
 assert.equal(Object.values(j.entries)[0].state,'live','once is not enough');
 M.reconcile(j,[],{sentAt:700,now:800,ready});
 const e=Object.values(j.entries)[0];
 assert.equal(e.state,'closed');assert.equal(e.reason,'unknown');assert.equal(e.terminalClosedMs,600);
 // Offline remote: nothing closes.
 const {j:jr,mem:mr}=fresh();
 M.observe(jr,snap([T({address:'vps/t7',fg:fgPlain()})],{machines:[{name:null,layout:'ready'},{name:'vps',layout:'ready'}]}),0,mr);
 for(let i=0;i<3;i++)M.reconcile(jr,[{address:'t1',state:'live'}],{sentAt:i,now:i,ready:m=>m!=='vps'});
 assert.equal(Object.values(jr.entries)[0].state,'live');
 // A live answer for it keeps it.
 const {j:jl,mem:ml}=fresh();
 M.observe(jl,snap([T({fg:fgPlain()})]),0,ml);
 for(let i=0;i<3;i++)M.reconcile(jl,[{address:'t1',state:'live'}],{sentAt:i,now:i,ready});
 assert.equal(Object.values(jl.entries)[0].state,'live');
});

await test('core: finished details close a tracked terminal with core times; an exited agent keeps its own time', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,mem);
 const r=M.reconcile(j,[{address:'t1',state:'finished'}],{sentAt:10,now:20,ready:()=>true});
 assert.deepEqual(r.need,['t1']);
 M.applyDetails(j,[{address:'t1',state:'finished',created_ms:1000,finished_ms:15,reason:'killed',signal:1,exit_code:null,argv,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},cwd:CWD,parent:null,template:null}],30);
 const e=Object.values(j.entries)[0];
 assert.equal(e.state,'closed');assert.equal(e.terminalClosedMs,15);assert.equal(e.reason,'closed');assert.equal(e.signal,1);
 // Again: no second card.
 M.applyDetails(j,[{address:'t1',state:'finished',created_ms:1000,finished_ms:15,reason:'killed',signal:1,exit_code:null,argv,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},cwd:CWD,parent:null,template:null}],40);
 assert.equal(Object.keys(j.entries).length,1);
 assert.equal(M.coreReason({reason:'holder_lost'}),'crash');
 assert.equal(M.coreReason({reason:'killed',signal:1}),'closed');
});

await test('import: a quick exit before any observation; roots need both labels, templates are skipped, helpers need a known root', ()=>{
 const {j}=fresh();
 const now=1796720000000;
 const d=(over)=>({state:'finished',created_ms:1796716854888,finished_ms:1796719832375,reason:'killed',signal:1,exit_code:null,argv:[...WRAP,'claude','--model','opus'],labels:{'herdr.space':'sp1','herdr.tab':'tb1',where:'project / Claude Code'},cwd:CWD,parent:null,template:null,title:'',...over});
 const list=[{address:'t17',state:'finished'},{address:'t18',state:'finished'},{address:'t19',state:'finished'},{address:'t20',state:'finished'},{address:'t21',state:'finished'},{address:'t22',state:'finished'}];
 const r=M.reconcile(j,list,{sentAt:0,now,ready:()=>true});
 assert.deepEqual(r.need.sort(),['t17','t18','t19','t20','t21','t22']);
 M.applyDetails(j,[
  d({address:'t17'}),
  d({address:'t18',labels:{'herdr.space':'sp1'}}), // one label: not a root
  d({address:'t19',template:'reviewer'}),
  d({address:'t20',parent:'t17',labels:{},argv:['hermes','-p','work']}),
  d({address:'t21',parent:'t99',labels:{}}), // unknown root
  d({address:'t22',parent:'t20',labels:{},argv:['agy']}), // grandchild
 ],now);
 const c=cardsOf(j,now);
 assert.equal(c.length,1);
 assert.equal(c[0].address,'t17');assert.equal(c[0].kind,'claude');assert.deepEqual(c[0].flags,['--model','opus']);
 assert.equal(c[0].launchCwd,CWD);assert.equal(c[0].origin,'imported');assert.equal(c[0].space,'sp1');
 assert.deepEqual(M.helpers(j,c[0].key).map(h=>h.address).sort(),['t20','t22']);
 assert.equal(M.helpers(j,c[0].key).find(h=>h.address==='t20').profile,'work');
 // The next pass does not look at them again.
 assert.deepEqual(M.reconcile(j,list,{sentAt:0,now,ready:()=>true}).need,[]);
 // Older than 90 days: not imported.
 const {j:old}=fresh();
 M.applyDetails(old,[d({address:'t1',finished_ms:now-91*M.DAY})],now);
 assert.equal(Object.keys(old.entries).length,0);
});

await test('import: again after hide or resume keeps the marks, and a terminal seen live is never imported twice', ()=>{
 const {j,mem}=fresh();
 const now=1796720000000;
 const det={address:'t5',state:'finished',created_ms:1796716854888,finished_ms:now-1000,reason:'killed',signal:1,exit_code:null,argv:['/bin/bash'],labels:{'herdr.space':'sp1','herdr.tab':'tb1'},cwd:CWD,parent:null,template:null};
 M.applyDetails(j,[det],now);
 const key=Object.keys(j.entries)[0];
 M.setHidden(j,key,true);
 j.core={};
 M.applyDetails(j,[det],now);
 assert.equal(Object.keys(j.entries).length,1);
 assert.equal(j.marks[key],'hidden');
 assert.equal(cardsOf(j,now).length,0);
 assert.equal(cardsOf(j,now,'hidden').length,1);
 // Observed live first, then core reports it finished: the same card.
 M.observe(j,snap([T({address:'t6',created:5000,fg:fgPlain()})]),now,mem);
 M.applyDetails(j,[{...det,address:'t6',created_ms:5000}],now+10);
 assert.equal(Object.values(j.entries).filter(e=>e.address==='t6').length,1);
});

await test('marks: hide and return, resumed goes to the hidden list, a live conversation hides its old card', ()=>{
 const {j}=fresh();
 const id='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
 const add=(key,over)=>j.entries[key]={key,tk:key,gen:1,machine:null,kind:'claude',state:'closed',agentEndedMs:1000,terminalClosedMs:1000,sessionId:null,profile:null,rootKey:null,...over};
 add('/t1/1/1',{sessionId:id});add('/t2/1/1',{});add('/t3/1/1',{});
 assert.equal(cardsOf(j,2000).length,3);
 add('/t4/1/1',{state:'live',sessionId:id});
 assert.deepEqual(cardsOf(j,2000).map(e=>e.key).sort(),['/t2/1/1','/t3/1/1']);
 j.entries['/t4/1/1'].state='closed';j.entries['/t4/1/1'].agentEndedMs=1500;
 assert.equal(cardsOf(j,2000)[0].key,'/t4/1/1','newest first; the old card is back');
 M.setHidden(j,'/t2/1/1',true);
 j.marks['/t3/1/1']={resumedBy:'t9',at:1800,machine:null};
 assert.deepEqual(cardsOf(j,2000).map(e=>e.key).sort(),['/t1/1/1','/t4/1/1']);
 assert.deepEqual(cardsOf(j,2000,'hidden').map(e=>e.key).sort(),['/t2/1/1','/t3/1/1']);
 M.setHidden(j,'/t2/1/1',false);
 assert.ok(cardsOf(j,2000).some(e=>e.key==='/t2/1/1'));
});

await test('place: original space, then a space of the same checkout on the same machine, then a new space; never by an empty checkout', ()=>{
 const keyOf=(m,p)=>JSON.stringify([m,p]);
 const sp=[{id:'sp1',machine:null},{id:'sp2',machine:null,root:'/r'},{id:'vps/sp3',machine:'vps',root:'/r'}];
 const checkoutOf=s=>s.root??'';
 assert.deepEqual(M.chooseTarget({machine:null,space:'sp1',checkoutRoot:'/r'},sp,{checkoutOf,keyOf}),{command:'tab.new',space:'sp1'});
 assert.deepEqual(M.chooseTarget({machine:null,space:'gone',checkoutRoot:'/r'},sp,{checkoutOf,keyOf}),{command:'tab.new',space:'sp2'});
 assert.deepEqual(M.chooseTarget({machine:'vps',space:'gone',checkoutRoot:'/r'},sp,{checkoutOf,keyOf}),{command:'tab.new',space:'vps/sp3'});
 assert.deepEqual(M.chooseTarget({machine:null,space:'gone',checkoutRoot:''},[{id:'sp1',machine:null,root:''}],{checkoutOf,keyOf}),{command:'space.new',machine:''});
 assert.deepEqual(M.chooseTarget({machine:'vps',space:'sp1',checkoutRoot:null},sp,{checkoutOf,keyOf}),{command:'space.new',machine:'vps'},'a space id of another machine is not reused');
 // Folder: last, then launch, then home with a notice; offline is an error.
 const e={lastCwd:'/a/b',launchCwd:'/a'};
 assert.deepEqual(M.chooseFolder(e,{'/a/b':true,'/a':true},HOME),{folder:'/a/b',fallback:false});
 assert.deepEqual(M.chooseFolder(e,{'/a/b':false,'/a':true},HOME),{folder:'/a',fallback:false});
 assert.deepEqual(M.chooseFolder(e,{},HOME),{folder:HOME,fallback:true});
 assert.deepEqual(M.chooseFolder(e,null,HOME),{error:'offline'});
 // Commands: folder always explicit; shells without argv.
 const [c1,a1]=M.launchArgs({kind:'shell',tabName:'2'},{command:'tab.new',space:'sp1'},'/a',null);
 assert.equal(c1,'tab.new');assert.deepEqual(a1,{space:'sp1',folder:'/a',focus:true});
 const [c2,a2]=M.launchArgs({kind:'claude',bin:'claude',flags:[],sessionId:null,tabName:'fix login'},{command:'space.new',machine:''},'/a/proj','proj');
 assert.equal(c2,'space.new');assert.deepEqual(a2,{name:'proj',folder:'/a/proj',tab:'fix login',argv:['claude'],machine:'',focus:true});
});

await test('launch: launching blocks a second click, confirmed by the expected program, failed after 30 s', ()=>{
 const {j,mem}=fresh();
 const add=(key,kind)=>j.entries[key]={key,tk:key,gen:1,machine:null,kind,state:'closed',agentEndedMs:1,terminalClosedMs:1,lastCwd:CWD,launchCwd:CWD,rootKey:null};
 add('/t1/1/1','claude');add('/t2/1/1','shell');add('/t3/1/1','claude');
 M.setHidden(j,'/t3/1/1',true);
 assert.equal(M.beginLaunch(j,'/t1/1/1',1000),true);
 assert.equal(M.beginLaunch(j,'/t1/1/1',1500),false,'double click');
  assert.deepEqual(M.parseDoResult({code:0,stdout:'{"space":"sp1","tab":"tb9","terminal":"t9"}',stderr:''}),{space:'sp1',tab:'tb9',terminal:'t9'});
 assert.deepEqual(M.parseDoResult({code:1,stdout:'{"error":"cannot start a terminal"}',stderr:''}),{error:'launch-failed'});
 assert.deepEqual(M.parseDoResult({code:0,stdout:'{"space":"sp1"}',stderr:''}),{error:'bad-answer'});
 M.launchStarted(j,'/t1/1/1',{terminal:'t9'});
 // The agent fails fast: the wrapper shell stays, never the agent.
 let s=snap([T({address:'t9',pid:900,created:1100,fg:fgShell(900),argv:[...WRAP,'claude']})]);
 M.observe(j,s,1200,mem);
 assert.deepEqual(M.checkLaunches(j,s.terms,2000),[]);
 assert.deepEqual(M.checkLaunches(j,s.terms,1000+M.LAUNCH_CONFIRM_MS+1),[{key:'/t1/1/1',ok:false}]);
 assert.equal(j.marks['/t1/1/1'],undefined,'available again');
 // Confirmed: the agent shows in the new terminal.
 M.beginLaunch(j,'/t1/1/1',50000);M.launchStarted(j,'/t1/1/1',{terminal:'t9'});
 s=snap([T({address:'t9',pid:900,created:1100,key:'claude',agent:true,shell:false,fg:fgClaude(901),argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,51000),[{key:'/t1/1/1',ok:true,terminal:'t9'}]);
 assert.equal(j.marks['/t1/1/1'].resumedBy,'t9');
 assert.equal(M.beginLaunch(j,'/t1/1/1',52000),false,'resumed once');
 // A shell is confirmed at once; an answer that never came (uncertain) is matched by a unique fresh terminal in that folder.
 M.beginLaunch(j,'/t2/1/1',60000);
 M.launchUncertain(j,'/t2/1/1',60000);
 s=snap([T({address:'tA',pid:950,created:60500,fg:fgPlain(950)})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,61000),[{key:'/t2/1/1',ok:true,terminal:'tA'}]);
 // A failed launch of a hidden card leaves it hidden.
 M.beginLaunch(j,'/t3/1/1',70000);
 M.failLaunch(j,'/t3/1/1');
 assert.equal(j.marks['/t3/1/1'],'hidden');
});

await test('resolver: IDs apply to their own generation, never weakened; unsupported stops, retryable backs off', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),1000,mem);
 const key=Object.keys(j.entries)[0];
 let cand=M.resolveCandidates(j,1000);
 assert.deepEqual(cand.map(e=>e.key),[key],'asked as soon as the agent shows');
 let req=M.buildResolverRequest(j,cand,'a1');
 assert.equal(req.entries[0].state,'live');assert.equal(req.entries[0].pid,200);
 const id='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
 let res=M.validateResponse(req,{version:1,requestId:'a1',results:{[key]:{status:'retryable'}}});
 M.applyResolver(j,req,res,1000);
 assert.equal(j.entries[key].sessionId,null);
 assert.equal(M.resolveCandidates(j,1500).length,0,'backs off');
 assert.equal(M.resolveCandidates(j,12000).length,1);
 res=M.validateResponse(req,{version:1,requestId:'a1',results:{[key]:{status:'matched',sessionId:id,evidence:'process'}}});
 M.applyResolver(j,req,res,12000);
 assert.equal(j.entries[key].sessionId,id);assert.equal(j.entries[key].evidence,'process');
 const other='11111111-2222-4333-8444-555555555555';
 res={[key]:{status:'matched',sessionId:other,evidence:'metadata'}};
 M.applyResolver(j,req,res,13000);
 assert.equal(j.entries[key].sessionId,id,'metadata never replaces a process match');
 M.applyResolver(j,req,{[key]:{status:'unknown'}},14000);
 assert.equal(j.entries[key].sessionId,id,'an empty answer keeps the ID');
 assert.equal(M.resolveCandidates(j,1e9).length,0);
 // A late answer for an earlier generation lands on that generation only.
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),20000,mem);
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(201),argv})]),21000,mem);
 const g2=Object.values(j.entries).find(e=>e.gen===2);
 M.applyResolver(j,req,{[key]:{status:'matched',sessionId:id,evidence:'process'}},22000);
 assert.equal(g2.sessionId,null);
 // Closed and unsupported: asked once more as closed, then never.
 const {j:jc,mem:mc}=fresh();
 M.observe(jc,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,mc);
 M.observe(jc,snap([]),100,mc);
 const ck=Object.keys(jc.entries)[0];
 req=M.buildResolverRequest(jc,M.resolveCandidates(jc,200),'c1');
 assert.equal(req.entries[0].state,'closed');assert.equal(req.entries[0].finishedMs,100);
 M.applyResolver(jc,req,{[ck]:{status:'unsupported'}},200);
 assert.equal(M.resolveCandidates(jc,1e9).length,0);
 // No resolver yet: nothing changes but the next try.
 const {j:jd,mem:md}=fresh();
 M.observe(jd,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,md);
 req=M.buildResolverRequest(jd,M.resolveCandidates(jd,0),'d1');
 M.deferResolver(jd,req,0);
 assert.equal(M.resolveCandidates(jd,1000).length,0);
 assert.equal(Object.values(jd.entries)[0].sessionId,null);
});

await test('journal: versioned, migrated, a newer version left alone, corrupt text recovered; 90-day retention takes marks along', ()=>{
 assert.equal(M.loadJournal(null).status,'new');
 assert.equal(M.loadJournal('{nope').status,'corrupt');
 assert.equal(M.loadJournal('{"version":2,"entries":{}}').journal,null);
 const old=M.loadJournal(JSON.stringify({entries:{'/t1/1/1':{key:'/t1/1/1',state:'closed'}},marks:{'/t1/1/1':'hidden','x':5}}));
 assert.equal(old.status,'migrated');assert.equal(old.journal.marks['/t1/1/1'],'hidden');assert.equal(old.journal.marks.x,undefined);
 const {j,mem}=fresh();
 M.observe(j,snap([T({fg:fgPlain()})]),0,mem);
 const back=M.loadJournal(M.saveJournal(j));
 assert.equal(back.status,'ok');assert.deepEqual(back.journal.entries,j.entries);assert.deepEqual(JSON.parse(M.saveJournal(back.journal)).version,1);
 // Retention.
 const now=200*M.DAY;
 j.entries['/a/1/1']={key:'/a/1/1',tk:'/a/1',state:'closed',agentEndedMs:null,terminalClosedMs:now-91*M.DAY};
 j.entries['/b/1/1']={key:'/b/1/1',tk:'/b/1',state:'closed',agentEndedMs:null,terminalClosedMs:now-89*M.DAY};
 j.marks['/a/1/1']='hidden';j.marks['/b/1/1']='hidden';
 assert.equal(M.prune(j,now),1);
 assert.equal(j.entries['/a/1/1'],undefined);assert.equal(j.marks['/a/1/1'],undefined);
 assert.equal(j.marks['/b/1/1'],'hidden');
 assert.ok(Object.values(j.entries).some(e=>e.state==='live'),'live records stay');
});

await test('limits: 10 000 marks with their records stay a bounded JSON file', ()=>{
 const {j}=fresh();
 for(let i=0;i<10000;i++){const k=`/t${i.toString(36)}/1796716854888/1`;j.entries[k]={key:k,state:'closed'};j.marks[k]=i%2?'hidden':{resumedBy:`t${i}`,at:1796716854888,machine:null};}
 const size=M.saveJournal(j).length;
 assert.ok(size<2*1024*1024,`size ${size}`);
 assert.ok(JSON.stringify(j.marks).length<1024*1024,'marks alone under 1 MiB');
});

await test('journal size: defaults are not written, and trimming drops the oldest unmarked records first', ()=>{
 const {j,mem}=fresh();
 M.observe(j,snap([T({fg:fgPlain()})]),0,mem);
 const saved=JSON.parse(M.saveJournal(j));
 const e=Object.values(saved.entries)[0];
 assert.equal('sessionId' in e,false);assert.equal('flags' in e,false);
 assert.deepEqual(M.loadJournal(M.saveJournal(j)).journal.entries,j.entries);
 const {j:big}=fresh();
 for(let i=0;i<3000;i++){const k=`/t${i}/1/1`;big.entries[k]={key:k,tk:`/t${i}/1`,gen:1,state:'closed',kind:'shell',terminalClosedMs:i,launchCwd:'/home/user/some/long/folder/name',title:'x'.repeat(100)};}
 big.marks['/t0/1/1']='hidden';
 const dropped=M.trim(big,200000);
 assert.ok(dropped>0);
 assert.ok(M.saveJournal(big).length<=200000);
 assert.ok(big.entries['/t0/1/1'],'a hidden record stays');
 assert.ok(big.entries['/t2999/1/1'],'the newest stay');
 assert.equal(big.entries['/t1/1/1'],undefined);
});

await test('display: explicit tab name, else a telling title, else the folder', ()=>{
 assert.equal(M.displayName({tabName:'fix login',title:'x',lastCwd:'/a/b'}),'fix login');
 assert.equal(M.displayName({tabName:'3',title:'Refactor auth',lastCwd:'/a/b'}),'Refactor auth');
 assert.equal(M.displayName({tabName:null,title:'user@host: ~/x',lastCwd:'/a/b'}),'b');
 assert.equal(M.displayName({tabName:null,title:'',lastCwd:null,launchCwd:'/a/c'}),'c');
});

await test('recovery with resolved sessionId: asked by resolver without polluting taken; remote recovery crashes at once', ()=>{
 const {j,mem}=fresh();
 const id='local-'+'d'.repeat(64);
 const otherId='local-'+'e'.repeat(64);
 const fgH=pid=>({pid,name:'hermes',argv:['/x/python3'],cwd:CWD});
 M.observe(j,snap([T({address:'t1',key:'hermes',agent:true,shell:false,pid:100,fg:fgH(100),argv:['hermes']}),T({address:'t2',created:2000,key:'hermes',agent:true,shell:false,pid:200,fg:fgH(200),argv:['hermes']})]),0,mem);
 const k1=Object.values(j.entries).find(e=>e.address==='t1').key;
 const k2=Object.values(j.entries).find(e=>e.address==='t2').key;
 // Simulate both having been resolved previously (final: true).
 M.applyResolver(j,M.buildResolverRequest(j,M.resolveCandidates(j,100),'r0'),{[k1]:{status:'matched',sessionId:id,evidence:'metadata'},[k2]:{status:'matched',sessionId:otherId,evidence:'metadata'}},100);
 assert.equal(j.entries[k1].resolve.final,true);
 // Core recovers t1 with a new pid.
 M.observe(j,snap([T({address:'t1',key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']}),T({address:'t2',created:2000,key:'hermes',agent:true,shell:false,pid:200,fg:fgH(200),argv:['hermes']})]),5000,mem);
 const cand=M.resolveCandidates(j,5000);
 assert.deepEqual(cand.map(e=>e.key),[k1]);
 const req=M.buildResolverRequest(j,cand,'rec1');
 assert.deepEqual(req.taken,[{kind:'hermes',sessionId:otherId}],'recovering entry must not mark its own sessionId as taken');
 M.applyResolver(j,req,{[k1]:{status:'matched',sessionId:id,evidence:'metadata'}},5100);
 assert.equal(j.entries[k1].state,'live');
 assert.equal(j.entries[k1].recovery,undefined);
 // Remote recovery cannot ask local resolver: closes immediately as crash.
 const {j:jr,mem:mr}=fresh();
 M.observe(jr,snap([T({address:'vps/t7',key:'hermes',agent:true,shell:false,pid:100,fg:fgH(100),argv:['hermes']})],{machines:[{name:null,layout:'ready'},{name:'vps',layout:'ready'}]}),0,mr);
 M.observe(jr,snap([T({address:'vps/t7',key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']})],{machines:[{name:null,layout:'ready'},{name:'vps',layout:'ready'}]}),1000,mr);
 assert.equal(Object.values(jr.entries)[0].reason,'crash');
});

await test('relaunch after /exit preserves exit reason across early null-foreground snapshot', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),0,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),10000,mem);
 // Early relaunch frame before foreground process appears (fg=null, agent=false).
 M.observe(j,snap([T({key:'claude',agent:false,shell:false,fg:null,argv})]),10500,mem);
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(201),argv})]),11000,mem);
 const g1=Object.values(j.entries).find(e=>e.gen===1);
 assert.equal(g1.state,'closed');assert.equal(g1.reason,'exit');assert.equal(g1.agentEndedMs,10000);
});

await test('kept child with parked parent becomes a root; child-first details and multi-batch grandchildren attach to root', ()=>{
 const {j,mem}=fresh();
 const rootT=T({address:'t1',fg:fgPlain()});
 const keptKid=T({address:'t2',pid:500,created:2000,key:'claude',agent:true,shell:false,fg:fgClaude(500),argv:['claude'],parent:'t1',labels:{'herdr.space':'sp1','herdr.tab':'tb1'}});
 const s=M.snapshot({terminals:[rootT,keptKid],panes:[{pane:'p2',terminal:'t2',tab:'tb1',cwd:CWD}],spaces:spacesFix,machines:[{name:null,layout:'ready'}]});
 M.observe(j,s,0,mem);
 assert.equal(Object.values(j.entries).find(e=>e.address==='t2').rootKey,null);
 // Historical import: child before parent in details, and grandchild in next batch.
 const {j:jh}=fresh();
 const now=1796720000000;
 const d=(over)=>({state:'finished',created_ms:1796716854888,finished_ms:1796719832375,reason:'killed',signal:1,exit_code:null,argv:[...WRAP,'claude'],labels:{'herdr.space':'sp1','herdr.tab':'tb1'},cwd:CWD,parent:null,template:null,title:'',...over});
 const list=[{address:'t22',state:'finished',parent:'t20'},{address:'t20',state:'finished',parent:'t17'},{address:'t17',state:'finished',parent:null}];
 const r=M.reconcile(jh,list,{sentAt:0,now,ready:()=>true});
 assert.equal(r.need[0],'t17','parents ordered before children');
 M.applyDetails(jh,[d({address:'t20',parent:'t17',labels:{}}),d({address:'t17'})],now);
 M.applyDetails(jh,[d({address:'t22',parent:'t20',labels:{}})],now);
 const root=Object.values(jh.entries).find(e=>e.address==='t17');
 assert.equal(M.helpers(jh,root.key).length,2);
});

await test('launch confirmation waits for real agent start, adopts fallback home on timeout, and live unsupported retries once on close', ()=>{
 const {j,mem}=fresh();
 j.entries['/t1/1/1']={key:'/t1/1/1',tk:'/t1/1',gen:1,machine:null,kind:'claude',state:'closed',agentEndedMs:1,terminalClosedMs:1,lastCwd:'/gone',launchCwd:'/gone',rootKey:null};
 assert.equal(M.beginLaunch(j,'/t1/1/1',1000),true);
 M.touchLaunch(j,'/t1/1/1',1500,HOME);
 M.launchStarted(j,'/t1/1/1',{terminal:'t9'},1600);
 // Terminal exists with program.key=claude, but agent=false and fg=null: not confirmed yet.
 let s=snap([T({address:'t9',pid:900,created:1600,key:'claude',agent:false,shell:false,fg:null,argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,2000),[]);
 s=snap([T({address:'t9',pid:900,created:1600,key:'claude',agent:true,shell:false,fg:fgClaude(901),argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,2500),[{key:'/t1/1/1',ok:true,terminal:'t9'}]);
 // Timeout without do answer adopts terminal opened in fallback home.
 j.entries['/t2/1/1']={key:'/t2/1/1',tk:'/t2/1',gen:1,machine:null,kind:'claude',state:'closed',agentEndedMs:1,terminalClosedMs:1,lastCwd:'/gone',launchCwd:'/gone',rootKey:null};
 M.beginLaunch(j,'/t2/1/1',10000);
 M.touchLaunch(j,'/t2/1/1',11000,HOME);
 M.launchUncertain(j,'/t2/1/1',11000);
 s=snap([T({address:'t10',pid:910,created:11200,key:'claude',agent:true,shell:false,fg:fgClaude(911,HOME),cwd:HOME,argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,12000),[{key:'/t2/1/1',ok:true,terminal:'t10'}]);
 // Live unsupported pauses while live, then asks once when closed.
 const {j:ju,mem:mu}=fresh();
 M.observe(ju,snap([T({key:'antigravity',agent:true,shell:false,fg:{pid:300,name:'agy',argv:['agy'],cwd:CWD},argv:[...WRAP,'agy']})]),0,mu);
 const uk=Object.keys(ju.entries)[0];
 const reqLive=M.buildResolverRequest(ju,M.resolveCandidates(ju,100),'u1');
 M.applyResolver(ju,reqLive,{[uk]:{status:'unsupported'}},100);
 assert.equal(M.resolveCandidates(ju,1e9).length,0);
 M.observe(ju,snap([]),200,mu);
 assert.equal(M.resolveCandidates(ju,200).length,1,'asked once as closed');
});

await test('H2-1: later generations ignore terminal launch argv and take flags from their own foreground.argv', ()=>{
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude','--dangerously-skip-permissions','--model','opus'];
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(200,['claude','--dangerously-skip-permissions']),argv})]),0,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),1000,mem);
 M.observe(j,snap([T({key:'shell',fg:fgShell(),argv})]),2000,mem);
 M.confirmExits(j,5000);
 // Second launch of claude without flags: must NOT inherit --dangerously-skip-permissions.
 M.observe(j,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(201,['claude','fix bug']),argv})]),6000,mem);
 const g2=Object.values(j.entries).find(e=>e.gen===2);
 assert.equal(g2.kind,'claude');
 assert.deepEqual(g2.flags,[],'gen 2 has no inherited flags');
 assert.equal(g2.flagSource,'foreground');
 // Switch kind to hermes -p work: takes profile from foreground despite claude wrapper argv.
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,fg:{pid:300,name:'hermes',argv:['hermes','-p','work','--yolo','--unknown-flag'],cwd:CWD},argv})]),7000,mem);
 const g3=Object.values(j.entries).find(e=>e.gen===3);
 assert.equal(g3.kind,'hermes');
 assert.equal(g3.profile,'work');
 assert.deepEqual(g3.flags,['--profile','work','--yolo']);
});

await test('H2-2: two consecutive resumes of the same conversation keep sessionId without blocking via taken', ()=>{
 const {j,mem}=fresh();
 const id='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
 M.observe(j,snap([T({address:'t1',created:1000,key:'claude',agent:true,shell:false,fg:fgClaude(100),argv:[...WRAP,'claude']})]),1000,mem);
 const k1=Object.keys(j.entries)[0];
 j.entries[k1].sessionId=id;j.entries[k1].evidence='process';
 M.observe(j,snap([]),2000,mem);
 // First resume -> t2.
 assert.equal(M.beginLaunch(j,k1,3000),true);
 M.launchStarted(j,k1,{terminal:'t2'},3000);
 const s2=snap([T({address:'t2',created:3100,key:'claude',agent:true,shell:false,fg:fgClaude(200),argv:[...WRAP,'claude','--resume',id]})]);
 M.observe(j,s2,3200,mem);
 assert.deepEqual(M.checkLaunches(j,s2.terms,3200),[{key:k1,ok:true,terminal:'t2'}]);
 const k2=Object.values(j.entries).find(e=>e.address==='t2').key;
 const req2=M.buildResolverRequest(j,M.resolveCandidates(j,3300),'r2');
 assert.deepEqual(req2.taken,[],'resumed ancestor must not block new terminal in taken');
 M.applyResolver(j,req2,{[k2]:{status:'matched',sessionId:id,evidence:'process'}},3400);
 assert.equal(j.entries[k2].sessionId,id);
 M.observe(j,snap([]),4000,mem);
 // Second resume -> t3.
 assert.equal(M.beginLaunch(j,k2,5000),true);
 M.launchStarted(j,k2,{terminal:'t3'},5000);
 const s3=snap([T({address:'t3',created:5100,key:'claude',agent:true,shell:false,fg:fgClaude(300),argv:[...WRAP,'claude','--resume',id]})]);
 M.observe(j,s3,5200,mem);
 assert.deepEqual(M.checkLaunches(j,s3.terms,5200),[{key:k2,ok:true,terminal:'t3'}]);
 const k3=Object.values(j.entries).find(e=>e.address==='t3').key;
 const req3=M.buildResolverRequest(j,M.resolveCandidates(j,5300),'r3');
 assert.deepEqual(req3.taken,[],'consecutive resume chain must not block t3 in taken');
 M.applyResolver(j,req3,{[k3]:{status:'matched',sessionId:id,evidence:'process'}},5400);
 M.observe(j,snap([]),6000,mem);
 assert.equal(j.entries[k2].state,'closed');assert.equal(j.entries[k2].sessionId,id);
 assert.equal(j.entries[k3].state,'closed');assert.equal(j.entries[k3].sessionId,id);
});

await test('H2-3: fast exit before first snapshot creates unconfirmed agent (not shell); lost report > 3 s never closes agent', ()=>{
 // 1) First snapshot sees wrapper shell with agent launch argv: unconfirmed agent, no duplicate on confirm or close.
 const {j,mem}=fresh();
 const argv=[...WRAP,'claude','--model','opus'];
 M.observe(j,snap([T({address:'t1',created:1000,key:'shell',fg:fgShell(),argv})]),2000,mem);
 assert.equal(Object.keys(j.entries).length,1);
 const e=Object.values(j.entries)[0];
 assert.equal(e.kind,'claude');assert.deepEqual(e.flags,['--model','opus']);assert.equal(e.unconfirmed,true);
 assert.equal(M.confirmExits(j,10000),false,'unconfirmed agent never auto-exits as /exit');
 // Foreground appears -> confirms same generation without creating a second card.
 M.observe(j,snap([T({address:'t1',created:1000,key:'claude',agent:true,shell:false,fg:fgClaude(200),argv})]),11000,mem);
 assert.equal(Object.keys(j.entries).length,1);
 assert.equal(e.unconfirmed,undefined);assert.equal(e.agentPid,200);
 // Unconfirmed that closes via core import details keeps its single card.
 const {j:j2,mem:m2}=fresh();
 M.observe(j2,snap([T({address:'t2',created:1000,key:'shell',fg:fgShell(),argv})]),2000,m2);
 M.applyDetails(j2,[{address:'t2',state:'finished',created_ms:1000,finished_ms:2500,reason:'killed',signal:1,exit_code:null,argv,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},cwd:CWD,parent:null,template:null}],3000);
 assert.equal(Object.keys(j2.entries).length,1);
 assert.equal(Object.values(j2.entries)[0].kind,'claude');
 // 2) Lost report (kind=null / missing data / tool child without report) > 3 s does not close agent.
 const {j:j3,mem:m3}=fresh();
 M.observe(j3,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(300),argv})]),0,m3);
 M.observe(j3,snap([T({key:'program',agent:false,shell:false,fg:null,argv})]),1000,m3);
 M.observe(j3,snap([T({key:'program',agent:false,shell:false,fg:{pid:301,name:'git',argv:['git','status'],cwd:CWD},argv})]),5000,m3);
 assert.equal(M.confirmExits(j3,10000),false);
 assert.equal(Object.values(j3.entries)[0].state,'live');
 // Single wrapper-shell frame followed by report recovery also does not trigger exit.
 M.observe(j3,snap([T({key:'shell',fg:fgShell(),argv})]),11000,m3);
 M.observe(j3,snap([T({key:'claude',agent:true,shell:false,fg:fgClaude(300),argv})]),12000,m3);
 assert.equal(M.confirmExits(j3,20000),false);
 assert.equal(Object.values(j3.entries)[0].state,'live');
});

await test('H2-5: stale resolver response from before recovery/pid epoch is ignored', ()=>{
 const {j,mem}=fresh();
 const id1='local-'+'1'.repeat(64), id2='local-'+'2'.repeat(64);
 const fgH=pid=>({pid,name:'hermes',argv:['/x/python3'],cwd:CWD});
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,pid:100,fg:fgH(100),argv:['hermes']})]),0,mem);
 const k=Object.keys(j.entries)[0];
 const req1=M.buildResolverRequest(j,M.resolveCandidates(j,100),'q1');
 const sent1=M.resolverContext(j,req1);
 j.entries[k].sessionId=id1;
 // Recovery starts while q1 was in flight -> epoch advances.
 M.observe(j,snap([T({key:'hermes',agent:true,shell:false,pid:150,fg:fgH(150),argv:['hermes']})]),2000,mem);
 assert.ok(j.entries[k].recovery);
 M.applyResolver(j,req1,{[k]:{status:'matched',sessionId:id2,evidence:'metadata'}},2500,sent1);
 assert.ok(j.entries[k].recovery,'stale response from pre-recovery epoch must not settle recovery');
 assert.equal(j.entries[k].sessionId,id1);
});

await test('H2-6: confirm only by do terminal, hide/return keep launch lock, short error codes, unique uncertain candidate', ()=>{
 const {j}=fresh();
 j.entries['/t1/1/1']={key:'/t1/1/1',tk:'/t1/1',gen:1,machine:null,kind:'claude',state:'closed',agentEndedMs:1,terminalClosedMs:1,lastCwd:CWD,launchCwd:CWD,rootKey:null};
 assert.equal(M.beginLaunch(j,'/t1/1/1',1000),true);
 // Parallel launch in same folder while `do` is still waiting (not uncertain): must NOT adopt!
 let s=snap([T({address:'tOther',pid:900,created:1100,key:'claude',agent:true,shell:false,fg:fgClaude(901),argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,1500),[]);
 // Hide/return while launching keeps lock intact.
 M.setHidden(j,'/t1/1/1',true);
 assert.ok(j.launching['/t1/1/1']);
 assert.equal(M.beginLaunch(j,'/t1/1/1',1600),false,'still locked after hide');
 M.setHidden(j,'/t1/1/1',false);
 assert.ok(j.launching['/t1/1/1']);
 // After uncertain outcome: 2 matching candidates are ambiguous (not adopted); 1 is adopted.
 M.launchUncertain(j,'/t1/1/1',2000);
 s=snap([
  T({address:'tA',pid:900,created:2100,key:'claude',agent:true,shell:false,fg:fgClaude(901),argv:[...WRAP,'claude']}),
  T({address:'tB',pid:902,created:2100,key:'claude',agent:true,shell:false,fg:fgClaude(903),argv:[...WRAP,'claude']}),
 ]);
 assert.deepEqual(M.checkLaunches(j,s.terms,2200),[],'ambiguous candidates not picked');
 s=snap([T({address:'tA',pid:900,created:2100,key:'claude',agent:true,shell:false,fg:fgClaude(901),argv:[...WRAP,'claude']})]);
 assert.deepEqual(M.checkLaunches(j,s.terms,2300),[{key:'/t1/1/1',ok:true,terminal:'tA'}]);
 assert.equal(j.marks['/t1/1/1'].resumedBy,'tA');
 // Short error codes without raw error text.
 assert.deepEqual(M.parseDoResult({code:1,stdout:'{"error":"cannot start: /secret/path No such file or directory"}',stderr:''}),{error:'no-folder'});
 assert.deepEqual(M.parseDoResult({code:1,stdout:'{"error":"machine vps is unreachable"}',stderr:''}),{error:'offline'});
 assert.deepEqual(M.parseDoResult({code:1,stdout:'{"error":"internal secret arg"}',stderr:''}),{error:'launch-failed'});
});

await test('H2-4: mergeJournals keeps newer entries, preserves sessionId, and unions hidden/resumed marks', ()=>{
 const disk=M.emptyJournal(), local=M.emptyJournal();
 const id='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
 disk.entries['/t1/1/1']={key:'/t1/1/1',tk:'/t1/1',gen:1,state:'closed',updated:100,title:'old',sessionId:id,evidence:'process'};
 local.entries['/t1/1/1']={key:'/t1/1/1',tk:'/t1/1',gen:1,state:'closed',updated:200,title:'new',sessionId:null,evidence:null};
 disk.entries['/t2/1/1']={key:'/t2/1/1',tk:'/t2/2',gen:1,state:'closed',updated:150};
 local.entries['/t3/1/1']={key:'/t3/1/1',tk:'/t3/3',gen:1,state:'closed',updated:250};
 disk.marks['/t2/1/1']='hidden';
 local.marks['/t3/1/1']={resumedBy:'t9',at:250,machine:null};
 disk.gens['/t2/1']=2;local.gens['/t2/1']=1;
 const merged=M.mergeJournals(disk,local);
 assert.equal(merged.entries['/t1/1/1'].title,'new');
 assert.equal(merged.entries['/t1/1/1'].sessionId,id,'preserved confirmed sessionId');
 assert.ok(merged.entries['/t2/1/1']&&merged.entries['/t3/1/1']);
 assert.equal(merged.marks['/t2/1/1'],'hidden');
 assert.equal(merged.marks['/t3/1/1'].resumedBy,'t9');
 assert.equal(merged.gens['/t2/1'],2);
});

await test('H2-7: UTF-8 byte trim drops unmarked, old indexes, then marked; reconcile pre-filters finished before hc get', ()=>{
 const {j}=fresh();
 // Multi-byte Cyrillic titles take 2 bytes per char in UTF-8 vs 1 in UTF-16.
 for(let i=0;i<100;i++){
  const k=`/t${i}/1/1`;
  j.entries[k]={key:k,tk:`/t${i}/1`,gen:1,address:`t${i}`,state:'closed',kind:'shell',terminalClosedMs:i,title:'Привет'.repeat(20)};
  j.core[`t${i}`]=1;j.gens[`/old${i}/1`]=1;
  if(i<20) j.marks[k]='hidden';
 }
 M.trim(j,3000);
 assert.ok(M.byteLength(M.saveJournal(j))<=3000,'UTF-8 byte size must strictly fit under limit');
 // Pre-filtering finished terminals from hc ls --all before hc get.
 const {j:jf}=fresh();
 const now=1796720000000;
 jf.entries['/known/1/1']={key:'/known/1/1',tk:'/known/1',gen:1,address:'knownRoot',state:'closed',terminalClosedMs:now-1000};
 const list=[
  {address:'okRoot',state:'finished',parent:null,finished_ms:now-1000,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},template:null},
  {address:'tooOld',state:'finished',parent:null,finished_ms:now-91*M.DAY,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},template:null},
  {address:'noTab',state:'finished',parent:null,finished_ms:now-1000,labels:{'herdr.space':'sp1'},template:null},
  {address:'tmpl',state:'finished',parent:null,finished_ms:now-1000,labels:{'herdr.space':'sp1','herdr.tab':'tb1'},template:'sub'},
  {address:'kidKnown',state:'finished',parent:'knownRoot',finished_ms:now-1000,labels:{},template:null},
  {address:'kidNewRoot',state:'finished',parent:'okRoot',finished_ms:now-1000,labels:{},template:null},
  {address:'orphanKid',state:'finished',parent:'tooOld',finished_ms:now-1000,labels:{},template:null},
 ];
 const r=M.reconcile(jf,list,{sentAt:0,now,ready:()=>true});
 assert.deepEqual(r.need.sort(),['kidKnown','kidNewRoot','okRoot']);
});

 await test('A6: pre-existing Hermes (gen=1, createdMs < firstSeenMs) anchors at createdMs while gen=2 keeps firstSeenMs', ()=>{
  const {j,mem}=fresh();
  const created=1796718467534, seen=1796814063131;
  const fgH=pid=>({pid,name:'hermes',argv:['/x/python3'],cwd:CWD});
  // Gen 1: terminal existed ~26.5h before archive first observed it -> firstSeenMs omitted in request.
  M.observe(j,snap([T({address:'t18',created,key:'hermes',agent:true,shell:false,pid:413,fg:fgH(413),argv:['hermes']})]),seen,mem);
  const k1=Object.keys(j.entries)[0];
  let req=M.buildResolverRequest(j,M.resolveCandidates(j,seen),'h1');
  assert.equal(req.entries[0].entryId,k1);
  assert.equal(req.entries[0].createdMs,created);
  assert.equal(req.entries[0].firstSeenMs,null,'pre-existing gen=1 Hermes must not pass observation time');
  // Gen 2: terminal started as shell while archive was watching, then user launched Hermes much later -> keeps firstSeenMs.
  const {j:j2,mem:m2}=fresh();
  M.observe(j2,snap([T({address:'t19',created,fg:fgShell(500)})]),created+500,m2);
  M.observe(j2,snap([T({address:'t19',created,key:'hermes',agent:true,shell:false,pid:501,fg:fgH(501),argv:['hermes']})]),seen,m2);
  const k2=Object.keys(j2.entries)[0];
  assert.equal(j2.entries[k2].gen,2);
  req=M.buildResolverRequest(j2,M.resolveCandidates(j2,seen),'h2');
  assert.equal(req.entries[0].createdMs,created);
  assert.equal(req.entries[0].firstSeenMs,seen,'gen=2 Hermes launched in existing shell keeps firstSeenMs');
 });

 await test('A7: resumeBehavior selects card note and button action by kind, sessionId and evidence', ()=>{
  const uuid='0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab';
  const hId='local-'+'a'.repeat(64);
  assert.deepEqual(M.resumeBehavior({kind:'claude',sessionId:uuid,evidence:'process'}),{note:'continues',action:'resume'});
  assert.deepEqual(M.resumeBehavior({kind:'antigravity',sessionId:uuid,evidence:'process'}),{note:'continues',action:'resume'});
  assert.deepEqual(M.resumeBehavior({kind:'hermes',sessionId:hId,evidence:'metadata'}),{note:'continues-approx',action:'resume'});
  assert.deepEqual(M.resumeBehavior({kind:'claude',sessionId:uuid,evidence:null}),{note:'continues-approx',action:'resume'});
  assert.deepEqual(M.resumeBehavior({kind:'hermes',sessionId:null,evidence:null}),{note:'starts-afresh',action:'start-afresh'});
  assert.deepEqual(M.resumeBehavior({kind:'claude',sessionId:'not-a-uuid',evidence:'process'}),{note:'starts-afresh',action:'start-afresh'});
  assert.deepEqual(M.resumeBehavior({kind:'shell',sessionId:null}),{note:null,action:'open-terminal'});
  assert.deepEqual(M.resumeBehavior({kind:'other',sessionId:null}),{note:null,action:'open-terminal'});
  assert.deepEqual(M.resumeBehavior(null),{note:null,action:'open-terminal'});
 });

 await test('custom session name from sessionNames overrides tabName in snapshot and archive displayName', ()=>{
  const s=M.snapshot({
   terminals:[T({address:'t40',created:5000,key:'claude',agent:true,shell:false,pid:900,fg:fgClaude(900),title:'Ignored title'})],
   panes:[{pane:'p40',terminal:'t40',tab:'tb40',cwd:'/tmp/p',program:{key:'codex',agent:true}}],
   spaces:[{id:'sp1',tabs:[{id:'tb40',space:'sp1',name:'2',named:false}]}],
   machines:[{name:null,layout:'ready'}],
   sessionNames:{t40:'Renamed Review'},
  });
  const snapEntry=s.terms.get('t40');
  assert.equal(snapEntry.tabName,'Renamed Review');
  assert.equal(M.displayName({tabName:snapEntry.tabName,title:'Ignored title',lastCwd:'/tmp/p'}),'Renamed Review');
 });

 await test('A46: countCards, cardsPage, and buildHelpersIndex match cards/helpers without sorting hidden set or full list before slice', ()=>{
  const {j}=fresh();
  const now=1_800_000_000_000;
  const uuid=i=>`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
  // 250 main closed cards (with ties every 5 entries), 5 shadowed by live conversations.
  for(let i=0;i<250;i++){
   const k=`/m-${String(i).padStart(3,'0')}/1/1/1`;
   const end=now-Math.floor(i/5)*1000;
   j.entries[k]={key:k,tk:`/m-${i}/1/1`,gen:1,address:`m-${i}`,kind:'claude',state:'closed',machine:null,rootKey:null,sessionId:i<5?uuid(i):null,createdMs:end-500,agentEndedMs:end,terminalClosedMs:end};
  }
  for(let i=0;i<5;i++){
   const k=`/live-${i}/1/1/1`;
   j.entries[k]={key:k,tk:`/live-${i}/1/1`,gen:1,address:`live-${i}`,kind:'claude',state:'live',machine:null,rootKey:null,sessionId:uuid(i),createdMs:now-100};
  }
  // 120 hidden + 30 resumed cards.
  for(let i=0;i<150;i++){
   const k=`/h-${String(i).padStart(3,'0')}/1/1/1`;
   const end=now-i*500;
   j.entries[k]={key:k,tk:`/h-${i}/1/1`,gen:1,address:`h-${i}`,kind:'claude',state:'closed',machine:null,rootKey:null,createdMs:end-500,agentEndedMs:end,terminalClosedMs:end};
   j.marks[k]=i<120?'hidden':{resumedBy:`/r-${i}/1/1/1`,at:now-10};
  }
  // 10 expired cards (> retention).
  for(let i=0;i<10;i++){
   const k=`/old-${i}/1/1/1`;
   const end=now-91*M.DAY-i*1000;
   j.entries[k]={key:k,tk:`/old-${i}/1/1`,gen:1,address:`old-${i}`,kind:'claude',state:'closed',machine:null,rootKey:null,createdMs:end-500,agentEndedMs:end,terminalClosedMs:end};
  }
  // Nested helpers (including closed grandchild under live intermediate) and a cycle.
  const root='/m-010/1/1/1';
  j.entries['/hk-1']={key:'/hk-1',rootKey:root,state:'closed',agentEndedMs:now-200,terminalClosedMs:now-200};
  j.entries['/hk-mid']={key:'/hk-mid',rootKey:root,state:'live',createdMs:now-300};
  j.entries['/hk-2']={key:'/hk-2',rootKey:'/hk-mid',state:'closed',agentEndedMs:now-100,terminalClosedMs:now-100};
  j.entries['/cyc-a']={key:'/cyc-a',rootKey:'/cyc-b',state:'closed',agentEndedMs:now-10,terminalClosedMs:now-10};
  j.entries['/cyc-b']={key:'/cyc-b',rootKey:'/cyc-a',state:'closed',agentEndedMs:now-20,terminalClosedMs:now-20};

  const fullMain=M.cards(j,now,'main');
  const fullHidden=M.cards(j,now,'hidden');
  assert.equal(fullMain.length,245);
  assert.equal(fullHidden.length,150);

  // Spy on Array.prototype.sort to verify countCards never sorts and cardsPage avoids full sort before slice.
  const origSort=Array.prototype.sort;
  let sortCalls=0,maxSortedLen=0;
  Array.prototype.sort=function(...args){
   sortCalls++;
   if(this.length>maxSortedLen)maxSortedLen=this.length;
   return origSort.apply(this,args);
  };
  let mainCount,hiddenCount,pageMain,pageHidden;
  try {
   mainCount=M.countCards(j,now,'main');
   hiddenCount=M.countCards(j,now,'hidden');
   assert.equal(sortCalls,0,'countCards must not call Array.prototype.sort');
   pageMain=M.cardsPage(j,now,'main',20);
   assert.ok(maxSortedLen<=20,`cardsPage(main, 20) must not sort full set (maxSortedLen=${maxSortedLen})`);
   maxSortedLen=0;
   pageHidden=M.cardsPage(j,now,'hidden',15);
   assert.ok(maxSortedLen<=15,`cardsPage(hidden, 15) must not sort full set (maxSortedLen=${maxSortedLen})`);
  } finally {
   Array.prototype.sort=origSort;
  }
  assert.equal(mainCount,245);
  assert.equal(hiddenCount,150);
  assert.equal(pageMain.total,245);
  assert.equal(pageMain.hiddenCount,150);
  assert.deepEqual(pageMain.items.map(e=>e.key),fullMain.slice(0,20).map(e=>e.key));
  assert.equal(pageHidden.total,150);
  assert.equal(pageHidden.hiddenCount,150);
  assert.deepEqual(pageHidden.items.map(e=>e.key),fullHidden.slice(0,15).map(e=>e.key));
  // Helpers index matches standalone helpers() and handles cycles.
  const idx=M.buildHelpersIndex(j);
  assert.deepEqual(M.helpers(j,root,idx).map(e=>e.key),['/hk-2','/hk-1']);
  assert.deepEqual(M.helpers(j,root,pageMain.helpersByRoot).map(e=>e.key),M.helpers(j,root).map(e=>e.key));
  assert.deepEqual(M.helpers(j,'/cyc-a',idx).map(e=>e.key),['/cyc-b']);
 });

console.log(`1..${n}`);
