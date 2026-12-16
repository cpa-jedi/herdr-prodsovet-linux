import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
let active='PA-Light';
const context=vm.createContext({JSON,Object,Number,Error});
const modules=new Map();
let dark=true,themeDark='',themeLight='';
const host=new vm.SyntheticModule(['shared','settings'],function(){this.setExport('shared',key=>key==='layout'?active:undefined);this.setExport('settings',()=>({dark,theme_dark:themeDark,theme_light:themeLight}))},{context});
async function load(file){
 if(modules.has(file))return modules.get(file);
 const mod=new vm.SourceTextModule(fs.readFileSync(file,'utf8'),{context,identifier:file});modules.set(file,mod);
 await mod.link((s,ref)=>s==='herdr'?host:load(path.resolve(path.dirname(ref.identifier),s)));return mod;
}
const helper=await load(path.join(root,'mods/prodsovet/appearance.js'));await helper.evaluate();
const a=helper.namespace;
const palette=await load(path.join(root,'mods/prodsovet/palette.js'));await palette.evaluate();
const p=palette.namespace;
let count=0;
function test(name,fn){fn();console.log(`ok ${++count} - ${name}`);}
test('unknown layouts keep compatible defaults',()=>{active='main';assert.equal(a.profileName(),'PA-Light');assert.equal(a.fontSize('files.body'),13);});
test('former layout names (0.3) still pick their renamed profile',()=>{
 active='ProdAdvice2';assert.equal(a.profileName(),'PA-Advanced');assert.equal(a.advanced(),true);
 active='ProdAdvice';assert.equal(a.profileName(),'PA-Light');assert.equal(a.advanced(),false);
 active='PA-Advanced';assert.equal(a.advanced(),true);assert.equal(a.appearance().darkThemeName,'PA-Advanced-Night');
 active='PA-Light';
});
test('profiles own independent typography and palette objects',()=>{
 const x=JSON.parse(JSON.stringify(a.appearance('PA-Light'))),y=JSON.parse(JSON.stringify(a.appearance('PA-Advanced')));
 assert.equal(x.lightTheme,'PA-Light-Day');assert.equal(y.lightTheme,'PA-Advanced-Day');
 assert.equal(x.lightPalette.background,'#f7f9f4');assert.notEqual(y.lightPalette.background,x.lightPalette.background);
 assert.notEqual(a.appearance('PA-Light').text,a.appearance('PA-Advanced').text);
});
test('classic profile without a style block keeps the original drawing style',()=>{
 active='PA-Light';assert.equal(a.appearance().style,undefined);
 assert.equal(a.radius(7),7);assert.equal(a.labelFont(),null);assert.equal(a.brandFont(),a.appearance().fonts.ui);
 assert.equal(a.style('brandChip'),false);assert.equal(a.style('selectionBar'),false);
});
test('agent accents follow the profile and the light/dark mode',()=>{
 active='PA-Light';assert.equal(a.agentAccent('claude'),null);assert.equal(a.style('agency'),false);
 active='PA-Advanced';const own=a.appearance().style.agentAccents;
 dark=true;assert.equal(a.agentAccent('claude'),own.claude.dark);assert.equal(a.agentAccent('unknown-kind'),own.other.dark);
 dark=false;assert.equal(a.agentAccent('codex'),own.codex.light);dark=true;
});
test('second profile owns its drawing style without touching classic',()=>{
 active='PA-Advanced';const own=a.appearance().style;
 assert.equal(a.radius(7),7*own.radiusScale);assert.equal(a.labelFont(),own.labelFont==='mono'?a.appearance().fonts.mono:null);
 own.radiusScale=0.5;assert.equal(a.radius(8),4);
 active='PA-Light';assert.equal(a.radius(8),8);
 assert.throws(()=>a.style('missing'),/Unknown appearance style/);
});
test('changing the second profile does not change classic typography or colors',()=>{
 const second=a.appearance('PA-Advanced');second.text.files.body=17;second.brandColors.dark='#123456';
 active='PA-Advanced';assert.equal(a.fontSize('files.body'),17);assert.equal(a.appearance().brandColors.dark,'#123456');
 active='PA-Light';assert.equal(a.fontSize('files.body'),13);assert.equal(a.appearance().brandColors.dark,'#7d9a72');
});
test('changing classic does not change second typography',()=>{
 active='PA-Advanced';const own=a.fontSize('files.meta');
 a.appearance('PA-Light').text.files.meta=22;assert.equal(a.fontSize('files.meta'),own);assert.notEqual(own,22);
});
test('agent tint uses the active profile and respects an overriding theme',()=>{
 active='PA-Advanced';a.appearance().agentPalettes.codex.background='#123456';
 assert.equal(p.paletteFor({app:'codex'}).background,'#123456');
 assert.equal(p.enabled({theme:{dark:'PA-Advanced-Night'}},true),true);
 assert.equal(p.enabled({theme:{dark:'graphite'}},true),false);
 active='PA-Light';assert.equal(p.paletteFor({app:'codex'}).background,'#090b0e');
});
test('disabling second-profile tints leaves classic enabled',()=>{
 active='PA-Advanced';a.appearance().agentTints=false;assert.equal(p.enabled({theme:'PA-Advanced-Night'},true),false);
 active='PA-Light';assert.equal(p.enabled({theme:'PA-Light-Night'},true),true);
});
test('Google pane colors follow focus and theme in both layouts',()=>{
 for(const layout of ['PA-Light','PA-Advanced']){
  active=layout;
  const profile=a.appearance(), google=profile.agentPalettes.google;
  const previous=profile.agentTints;profile.agentTints=true;
  const tree={id:'main',theme:{dark:profile.darkThemeName,light:profile.lightTheme},content:{pane:{background:'background',focus:{width:1,color:'accent'}}}};
  for(const agent of [{program:{key:'antigravity'}},{app:'gemini-cli'},{foreground:{name:'agy.exe'}},{program:{name:'Google Antigravity CLI'}}]){
   assert.equal(p.paletteFor(agent),google);
   const working={...agent,status:'working'};
   const night=p.styledLayout(tree,working,true);
   assert.equal(night.content.pane.focus.color,google.accent);assert.equal(night.content.pane.background,google.background);
   assert.equal(p.styledLayout(night,working,true),null);
   const day=p.styledLayout(night,working,false);
   assert.equal(day.content.pane.focus.color,google.accent);assert.equal(day.content.pane.background,'background');
   assert.equal(p.panePalette(day,working,false).working,google.dayWorking);
   assert.equal(p.styledLayout(day,{...agent,status:'idle'},false).content.pane.focus.color,google.border);
   assert.equal(p.styledLayout(day,{app:'bash'},false).content.pane.focus.color,'accent');
   assert.equal(p.panePalette({theme:'custom'},working,false),null);
  }
  profile.agentTints=previous;
 }
});
test('switching back removes the other profile tint without changing geometry',()=>{
 const tree={id:'root',theme:'PA-Light-Night',children:[{id:'main',content:{pane:{background:'#123456',radius:10,header:{height:30}}}}]};
 active='PA-Light';const result=p.styledLayout(tree,{app:'codex',status:'working'},true);
 assert.equal(result.children[0].content.pane.background,'#090b0e');assert.equal(result.children[0].content.pane.radius,10);
 assert.equal(result.children[0].content.pane.header.height,30);assert.equal(tree.children[0].content.pane.background,'#123456');
});
test('missing typography values fail visibly instead of borrowing another profile',()=>{assert.throws(()=>a.fontSize('missing.value'),/Unknown appearance/);});
test('light mode releases a dark agent background and transparent terminal',()=>{
 active='PA-Light';const tree={id:'root',theme:{dark:'PA-Light-Night',light:'PA-Light-Day'},terminal_opacity:0,children:[{id:'main',content:{pane:{background:'#090b0e',radius:10}}}]};
 const next=p.styledLayout(tree,{app:'codex',status:'working'},false);
 assert.equal(next.children[0].content.pane.background,'background');assert.equal(next.terminal_opacity,undefined);
 assert.equal(p.enabled(tree,false),false);assert.equal(next.children[0].content.pane.radius,10);
});
test('theme picker override in settings disables packaged agent pane tints',()=>{
 active='PA-Advanced';
 const tree={id:'main',theme:{dark:'PA-Advanced-Night',light:'PA-Advanced-Day'},content:{pane:{background:'#04070a',focus:{width:1,color:'accent'}}}};
 themeDark='atom-one-dark';
 try{
  assert.equal(p.enabled(tree,true),false);
  assert.equal(p.panePalette(tree,{app:'codex',status:'working'},true),null);
  const next=p.styledLayout(tree,{app:'codex',status:'working'},true);
  assert.equal(next.content.pane.background,'background');
  assert.equal(next.content.pane.focus.color,'accent');
 }finally{themeDark='';themeLight='';}
});
console.log(`${count} appearance tests passed`);
